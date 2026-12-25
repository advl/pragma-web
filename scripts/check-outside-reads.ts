#!/usr/bin/env bun
/**
 * Outside-read guard
 *
 * Fails when a workspace package's tests read a file outside the package that
 * its Nx task does not know about, when a package declares such a file and it no
 * longer exists, or when a package's manifest repeats a key.
 *
 * Why this exists
 * ---------------
 * Nx decides which tasks a change affects, and whether a cached result still
 * holds, from the files of the package and of its workspace dependencies. A
 * test that reads any other file of the repository is invisible to it: change
 * that file, and the test is neither scheduled nor rerun, so CI goes green on a
 * result computed from the old content. The remedy is to declare the file on
 * the task that reads it, in the package's `package.json`:
 *
 *   "nx": {
 *     "targets": {
 *       "test": {
 *         "inputs": ["default", "^default", "...", "{workspaceRoot}/data/a.ttl"]
 *       }
 *     }
 *   }
 *
 * A package's `inputs` replace the inherited ones. `"..."` spreads those back
 * in, and `"default"` and `"^default"` keep the package's own files and its
 * dependencies' when nothing is inherited.
 *
 * What counts as a read
 * ---------------------
 * 1. A quoted literal starting with `../` in a test file (`*.test.*`,
 *    `*.tests.*`, `*.test-d.*`) or in a file under `testing/`, `tests/` or
 *    `test/`, when it resolves from that file to an existing path outside the
 *    package. An import may name a TypeScript source by its emitted name
 *    (`index.js` for `index.ts`) or without its extension: when nothing has the
 *    name as written, the source it stands for is the file read. All of these
 *    are held against the `test` target.
 * 2. A `../` path in the package's `check` or `test` script, resolved from the
 *    package directory and held against the target of that name.
 *
 * A read passes when it lies in a workspace dependency, direct or transitive,
 * since Nx hashes those already, or when a `{workspaceRoot}/` input of the same
 * target matches it.
 *
 * Repeated keys
 * -------------
 * JSON keeps the last value of a repeated key and drops the others silently.
 * When two branches each add an `nx` block at a different place in a manifest,
 * Git merges both without a conflict, and the inputs of the first are lost.
 *
 * What it does not see
 * --------------------
 * - Paths joined from separate `".."` segments, and paths in the files a script
 *   runs. `packages/semantics/ds-implementations/scripts/validate-ttl.ts` reads
 *   `data/` that way: only the package's own declaration covers it.
 * - What a file read outside the package imports in turn.
 * - Glob literals, such as `"../../other/src/*.ts"`: they name no path on disk.
 * - Which files of a directory are read. A directory literal passes as soon as
 *   one input lies beneath it, whatever that input selects.
 * - Reads made by builds, and by any script other than `check` and `test`.
 * - Inputs shared through `nx.json`: only the package's own are read.
 *
 * It does not run Nx or read `node_modules` / `bun.lock`; it is a pure function
 * of the manifests and sources, so it needs no install.
 *
 * Usage:
 *   bun scripts/check-outside-reads.ts            # check the repo, exit 1 on violations
 *   bun scripts/check-outside-reads.ts --help
 */

import { readFile, stat } from "node:fs/promises";
import { join, posix, resolve } from "node:path";

// -------------------------------------------------------------------
// Types
// -------------------------------------------------------------------

/** A path outside a package that one of its tasks reads. */
export interface OutsideRead {
	/** The Nx target whose task reads the path. */
	target: string;
	/** Package-relative POSIX path of the file that names the path. */
	from: string;
	/** Repo-relative POSIX path read, empty for the repository root. */
	path: string;
	isDirectory: boolean;
}

/** A `{workspaceRoot}/` input a package declares on one of its targets. */
export interface DeclaredInput {
	target: string;
	/** The input as written, `{workspaceRoot}/` included. */
	pattern: string;
	/** Whether the pattern matches at least one file on disk. */
	matchesFile: boolean;
}

/** A workspace package, its declared inputs and what it reads outside itself. */
export interface PackageReads {
	/** Repo-relative package directory (POSIX separators). */
	dir: string;
	/** Repo-relative path to `package.json`. */
	file: string;
	name: string;
	/** Paths of the keys the manifest repeats, such as `nx.targets.test`. */
	repeatedKeys: string[];
	/** Names of every direct dependency, workspace sibling or not. */
	dependencies: string[];
	inputs: DeclaredInput[];
	reads: OutsideRead[];
}

/** A key that a manifest gives more than once in the same object. */
export interface RepeatedKey {
	file: string;
	name: string;
	/** Path of the key, such as `nx.targets.test`. */
	key: string;
}

/** An outside read that no input of its target covers. */
export interface UndeclaredRead extends OutsideRead {
	file: string;
	name: string;
}

/** A declared input that matches no file. */
export interface StaleInput {
	file: string;
	name: string;
	target: string;
	pattern: string;
}

/** Everything the guard reports. */
export interface OutsideReadFindings {
	repeated: RepeatedKey[];
	undeclared: UndeclaredRead[];
	stale: StaleInput[];
}

/** The prefix of an Nx input that names files from the repository root. */
const WORKSPACE_ROOT = "{workspaceRoot}/";

/** The targets whose script strings are searched for `../` paths. */
const SCRIPT_TARGETS = ["check", "test"];

/** Matches a test file, or a file in a directory of test support. */
const TEST_SOURCE = /\.(?:tests?|test-d)\.[^/]+$|(?:^|\/)(?:testing|tests?)\//;

/** Matches a quoted literal that starts with `../`. */
const PARENT_LITERAL = /(["'`])((?:\.\.\/)+[^"'`\s]*)\1/g;

/** Matches a JSON key, with its name; a string value; or a brace. */
const JSON_TOKEN = /("(?:[^"\\]|\\.)*")\s*:|"(?:[^"\\]|\\.)*"|[{}]/g;

/** The extensions of the sources that an emitted extension stands for. */
const SOURCE_EXTENSIONS: Record<string, string[]> = {
	".js": [".ts", ".tsx", ".d.ts"],
	".jsx": [".tsx"],
	".mjs": [".mts"],
	".cjs": [".cts"],
};

/** The extensions an import may leave out. */
const IMPLIED_EXTENSIONS = [".ts", ".tsx", ".js"];

/** Directory segments skipped when scanning a package for test sources. */
const SKIP_SEGMENTS = new Set([
	"node_modules",
	"dist",
	"build",
	".svelte-kit",
	".nx",
	"storybook-static",
	"templates",
	"__fixtures__",
]);

// -------------------------------------------------------------------
// Pure core
// -------------------------------------------------------------------

/** Whether `path` is `dir` or lies beneath it. */
function isWithin(path: string, dir: string): boolean {
	return path === dir || path.startsWith(`${dir}/`);
}

/** The paths of the keys given more than once in the same object of `json`. */
function findRepeatedKeys(json: string): string[] {
	const repeated = new Set<string>();
	const open: { path: string; keys: Set<string> }[] = [];
	let path = "";
	for (const [token, key] of json.matchAll(JSON_TOKEN)) {
		const object = open.at(-1);
		if (token === "{") {
			open.push({ path, keys: new Set() });
		} else if (token === "}") {
			path = open.pop()?.path ?? "";
		} else if (key && object) {
			const name: string = JSON.parse(key);
			path = object.path ? `${object.path}.${name}` : name;
			if (object.keys.has(name)) repeated.add(path);
			object.keys.add(name);
		}
	}
	return [...repeated];
}

/** The directories of a package's workspace dependencies, transitive included. */
function dependencyDirs(
	pkg: PackageReads,
	byName: ReadonlyMap<string, PackageReads>,
): string[] {
	const seen = new Set<PackageReads>([pkg]);
	// A Set visits what is added while it is iterated, so this walks the graph.
	for (const { dependencies } of seen) {
		for (const name of dependencies) {
			const dependency = byName.get(name);
			if (dependency) seen.add(dependency);
		}
	}
	seen.delete(pkg);
	return [...seen].map(({ dir }) => dir);
}

/** Whether a declared input covers a read of the same target. */
function covers(input: DeclaredInput, read: OutsideRead): boolean {
	if (input.target !== read.target) return false;
	const pattern = input.pattern.slice(WORKSPACE_ROOT.length);
	if (read.isDirectory) {
		return read.path === "" || pattern.startsWith(`${read.path}/`);
	}
	return new Bun.Glob(pattern).match(read.path);
}

/**
 * Pure core: given each package's manifest keys, dependencies, inputs and outside
 * reads, return the reads Nx does not know about, the inputs that match no file
 * and the keys the manifests repeat.
 */
export function findOutsideReads(
	packages: readonly PackageReads[],
): OutsideReadFindings {
	const byName = new Map(packages.map((pkg) => [pkg.name, pkg]));
	const repeated: RepeatedKey[] = [];
	const undeclared: UndeclaredRead[] = [];
	const stale: StaleInput[] = [];
	for (const pkg of packages) {
		const { file, name } = pkg;
		for (const key of pkg.repeatedKeys) repeated.push({ file, name, key });
		const dirs = dependencyDirs(pkg, byName);
		for (const read of pkg.reads) {
			if (dirs.some((dir) => isWithin(read.path, dir))) continue;
			if (pkg.inputs.some((input) => covers(input, read))) continue;
			undeclared.push({ file, name, ...read });
		}
		for (const { target, pattern, matchesFile } of pkg.inputs) {
			if (!matchesFile) stale.push({ file, name, target, pattern });
		}
	}
	return { repeated, undeclared, stale };
}

// -------------------------------------------------------------------
// Filesystem loader
// -------------------------------------------------------------------

/** The parts of a workspace `package.json` this guard reads. */
interface Manifest {
	name?: string;
	scripts?: Record<string, string>;
	dependencies?: Record<string, string>;
	devDependencies?: Record<string, string>;
	peerDependencies?: Record<string, string>;
	optionalDependencies?: Record<string, string>;
	nx?: { targets?: Record<string, { inputs?: unknown[] }> };
}

/** Whether a repo-relative glob matches at least one file. */
async function matchesAnyFile(
	rootDir: string,
	pattern: string,
): Promise<boolean> {
	const glob = new Bun.Glob(pattern);
	for await (const _ of glob.scan({ cwd: rootDir, dot: true })) return true;
	return false;
}

/** The `{workspaceRoot}/` inputs a manifest declares, per target. */
async function readInputs(
	rootDir: string,
	manifest: Manifest,
): Promise<DeclaredInput[]> {
	const inputs: DeclaredInput[] = [];
	for (const [target, config] of Object.entries(manifest.nx?.targets ?? {})) {
		for (const pattern of config.inputs ?? []) {
			if (typeof pattern !== "string") continue;
			if (!pattern.startsWith(WORKSPACE_ROOT)) continue;
			const matchesFile = await matchesAnyFile(
				rootDir,
				pattern.slice(WORKSPACE_ROOT.length),
			);
			inputs.push({ target, pattern, matchesFile });
		}
	}
	return inputs;
}

/** The paths a literal can stand for, in the order they are tried. */
function toCandidates(path: string): string[] {
	const extension = posix.extname(path);
	const sources = SOURCE_EXTENSIONS[extension];
	if (!sources) return [path, ...IMPLIED_EXTENSIONS.map((ext) => path + ext)];
	const stem = path.slice(0, -extension.length);
	return [path, ...sources.map((ext) => stem + ext)];
}

/**
 * Resolve a `../` literal found in `fromDir`, and return the path it stands for
 * when that exists in the repository, outside the package and outside
 * `node_modules`.
 */
async function resolveOutside(
	rootDir: string,
	pkgDir: string,
	fromDir: string,
	literal: string,
): Promise<Pick<OutsideRead, "path" | "isDirectory"> | undefined> {
	// `?raw` and `?inline` tell the bundler how to import the file.
	const joined = posix.join(fromDir, literal.replace(/\?.*$/, ""));
	const path = joined.replace(/\/$/, "").replace(/^\.$/, "");
	if (isWithin(path, "..") || isWithin(path, pkgDir)) return undefined;
	if (path.split("/").includes("node_modules")) return undefined;
	for (const candidate of toCandidates(path)) {
		const stats = await stat(join(rootDir, candidate)).catch(() => undefined);
		if (stats) return { path: candidate, isDirectory: stats.isDirectory() };
	}
	return undefined;
}

/** Every path outside the package that its scripts and test sources name. */
async function readOutsideReads(
	rootDir: string,
	dir: string,
	manifest: Manifest,
): Promise<OutsideRead[]> {
	const reads = new Map<string, OutsideRead>();
	const add = async (
		target: string,
		from: string,
		literal: string,
	): Promise<void> => {
		const fromDir = posix.dirname(`${dir}/${from}`);
		const outside = await resolveOutside(rootDir, dir, fromDir, literal);
		if (!outside) return;
		reads.set([target, from, outside.path].join("\n"), {
			target,
			from,
			...outside,
		});
	};

	for (const target of SCRIPT_TARGETS) {
		for (const word of (manifest.scripts?.[target] ?? "").split(/[\s"']+/)) {
			if (word.startsWith("../")) await add(target, "package.json", word);
		}
	}

	const sources: string[] = [];
	for await (const match of new Bun.Glob(
		"**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs,svelte}",
	).scan({ cwd: join(rootDir, dir) })) {
		const from = match.replace(/\\/g, "/");
		if (from.split("/").some((segment) => SKIP_SEGMENTS.has(segment))) continue;
		if (TEST_SOURCE.test(from)) sources.push(from);
	}
	for (const from of sources.sort()) {
		const source = await readFile(join(rootDir, dir, from), "utf8");
		for (const [, , literal] of source.matchAll(PARENT_LITERAL)) {
			if (literal) await add("test", from, literal);
		}
	}
	return [...reads.values()];
}

/**
 * Read every workspace package's manifest and test sources, driven by the root
 * `package.json` `workspaces` globs.
 */
export async function loadPackageReads(
	rootDir: string,
): Promise<PackageReads[]> {
	const rootManifest = JSON.parse(
		await readFile(join(rootDir, "package.json"), "utf8"),
	);
	const globs: string[] = Array.isArray(rootManifest.workspaces)
		? rootManifest.workspaces
		: (rootManifest.workspaces?.packages ?? []);
	if (globs.length === 0) {
		throw new Error(
			`No workspace globs found in ${join(rootDir, "package.json")}.`,
		);
	}

	const manifestFiles = new Set<string>();
	for (const pattern of globs) {
		const glob = new Bun.Glob(`${pattern}/package.json`);
		for await (const match of glob.scan({ cwd: rootDir })) {
			if (match.includes("node_modules")) continue;
			manifestFiles.add(match.replace(/\\/g, "/"));
		}
	}

	const packages: PackageReads[] = [];
	for (const file of [...manifestFiles].sort()) {
		const source = await readFile(join(rootDir, file), "utf8");
		const manifest: Manifest = JSON.parse(source);
		if (!manifest.name) continue;

		const dir = posix.dirname(file);
		packages.push({
			dir,
			file,
			name: manifest.name,
			repeatedKeys: findRepeatedKeys(source),
			dependencies: Object.keys({
				...manifest.dependencies,
				...manifest.devDependencies,
				...manifest.peerDependencies,
				...manifest.optionalDependencies,
			}),
			inputs: await readInputs(rootDir, manifest),
			reads: await readOutsideReads(rootDir, dir, manifest),
		});
	}
	return packages;
}

// -------------------------------------------------------------------
// Reporting
// -------------------------------------------------------------------

/** The input that declares a read; a directory's is to be narrowed by hand. */
function toInput({ path, isDirectory }: OutsideRead): string {
	const pattern = isDirectory ? posix.join(path, "**/*") : path;
	return `${WORKSPACE_ROOT}${pattern}`;
}

/** Human-readable report. */
export function formatFindings({
	repeated,
	undeclared,
	stale,
}: OutsideReadFindings): string {
	const lines: string[] = [];
	if (repeated.length > 0) {
		lines.push("✗ Manifests repeat a key, so only its last value counts.", "");
		for (const { file, name, key } of repeated) {
			lines.push(
				`  ${file} (${name})`,
				`    - ${key}`,
				"      Merge the values into one, keeping what each declares.",
				"",
			);
		}
	}
	if (undeclared.length > 0) {
		lines.push(
			"✗ Tasks read files outside their package that Nx does not know about,",
			"  so changing those files neither schedules the task nor renews its cached result.",
			"",
		);
		const byTask = Map.groupBy(
			undeclared,
			({ file, target }) => `${file}#${target}`,
		);
		for (const reads of byTask.values()) {
			const [{ file, name, target }] = reads as [UndeclaredRead];
			lines.push(`  ${file} (${name})`);
			for (const { from, path, isDirectory } of reads) {
				const what = isDirectory ? `the directory ${path || "/"}` : path;
				lines.push(`    - ${target}: ${from} reads ${what}`);
			}
			const inputs = ["default", "^default", "...", ...reads.map(toInput)];
			const list = [...new Set(inputs)]
				.map((input) => JSON.stringify(input))
				.join(", ");
			lines.push(
				`      Add to nx.targets.${target}, keeping the inputs already there:`,
				`      "inputs": [${list}]`,
			);
			if (reads.some(({ isDirectory }) => isDirectory)) {
				lines.push("      Narrow a directory to the files the test reads.");
			}
			lines.push("");
		}
	}
	if (stale.length > 0) {
		lines.push("✗ Declared inputs match no file.", "");
		for (const { file, name, target, pattern } of stale) {
			lines.push(
				`  ${file} (${name})`,
				`    - ${target}: ${pattern}`,
				"      Point it at the file's new path, or remove it with the read.",
				"",
			);
		}
	}
	return lines.join("\n").trimEnd();
}

// -------------------------------------------------------------------
// CLI
// -------------------------------------------------------------------

async function findRepoRoot(start: string): Promise<string> {
	let dir = start;
	for (;;) {
		try {
			const manifest = JSON.parse(
				await readFile(join(dir, "package.json"), "utf8"),
			);
			if (manifest.workspaces) return dir;
		} catch {
			// keep walking
		}
		const parent = resolve(dir, "..");
		if (parent === dir) {
			throw new Error(`No workspace root found above ${start}`);
		}
		dir = parent;
	}
}

async function main(): Promise<number> {
	if (process.argv.includes("--help") || process.argv.includes("-h")) {
		console.log(
			[
				"Usage: bun scripts/check-outside-reads.ts",
				"",
				"Fails when a workspace package's tests, or its check or test script,",
				"read a file outside the package and its workspace dependencies that",
				"nx.targets.<target>.inputs in its package.json does not declare,",
				"when a declared {workspaceRoot}/ input matches no file, or when a",
				"package.json repeats a key.",
				"",
				"Exit codes: 0 = none of these was found, 1 = at least one was.",
			].join("\n"),
		);
		return 0;
	}

	const rootDir = await findRepoRoot(resolve(import.meta.dir, ".."));
	const packages = await loadPackageReads(rootDir);
	const findings = findOutsideReads(packages);

	if (Object.values(findings).every((found) => found.length === 0)) {
		console.log(
			`✓ ${packages.length} workspace packages: every file found read outside a package is declared.`,
		);
		return 0;
	}

	console.error(formatFindings(findings));
	return 1;
}

// Only run the CLI when invoked directly, so the test can import the module.
if (import.meta.main) {
	process.exit(await main());
}
