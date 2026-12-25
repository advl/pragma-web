#!/usr/bin/env bun
/**
 * Svelte floor guard
 *
 * Fails when a workspace package that declares a Svelte peer range publishes
 * a component or module that the LOWEST version of that range cannot compile.
 *
 * Why this exists
 * ---------------
 * A Svelte package ships its `.svelte` files uncompiled, so the consumer's own
 * Svelte compiles them. The lockfile installs one recent Svelte, and every
 * check, test and Storybook here runs on that one: syntax that only a newer
 * compiler accepts passes all of them. The consumer on an older version the
 * peer range admits gets no warning at install time, and then a build error
 * inside a file that is not theirs.
 *
 * Two kinds of fault have shipped that way. A `//` comment between two
 * attributes is rejected by the older compiler. An optional parameter in a
 * snippet, `{#snippet icon(label?: string)}`, is worse: the older compiler
 * accepts it and prints JavaScript with the `?` left in. So this guard parses
 * the output as well as compiling the source.
 *
 * What it deliberately does NOT do
 * --------------------------------
 * - It does not render, hydrate or type-check anything at the floor. A runtime
 *   function that the floor lacks is not caught here.
 * - It does not try the versions between the floor and the locked one, nor the
 *   upper end of the range.
 * - It does not check the floor of any other peer dependency.
 * - It does not build: it reads `src/lib`, which `svelte-package` copies into
 *   `dist` with the markup as written.
 *
 * It downloads the floor from the npm registry into a temporary folder and
 * removes it afterwards. It needs no install of the workspace. The download
 * takes the newest `esrap` and `acorn` the old Svelte accepts, as a new
 * consumer's install does, so a release of either can change the verdict with
 * no change in this repository.
 *
 * Usage:
 *   bun scripts/check-svelte-floor.ts            # check the repo, exit 1 on violations
 *   bun scripts/check-svelte-floor.ts --help
 */

import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, posix, resolve } from "node:path";

import {
	compareVersions,
	loadWorkspacePackages,
	parseRange,
} from "./check-workspace-ranges";

// -------------------------------------------------------------------
// Types
// -------------------------------------------------------------------

const TARGETS = ["client", "server"] as const;

type Target = (typeof TARGETS)[number];

/** A workspace package that declares a Svelte peer range. */
export interface SveltePackage {
	/** Repo-relative path to the package.json, for error messages. */
	file: string;
	name: string;
	/** The `peerDependencies.svelte` range, as declared. */
	range: string;
	/** Repo-relative paths of the components and modules it publishes. */
	components: string[];
}

/** The part of `svelte/compiler` this guard calls. */
export interface SvelteCompiler {
	VERSION: string;
	compile(source: string, options: CompileOptions): CompileOutput;
	compileModule(source: string, options: CompileOptions): CompileOutput;
}

interface CompileOptions {
	filename: string;
	generate: Target;
}

interface CompileOutput {
	js: { code: string };
}

/** One target for which one file does not compile. */
export interface CompileFailure {
	target: Target;
	/** The line in the source, when the compiler names one. */
	line?: number;
	message: string;
}

export interface Violation extends Partial<CompileFailure> {
	name: string;
	/** Repo-relative path of the component, or of the manifest at fault. */
	file: string;
	/** The Svelte version compiled with; absent when the range names none. */
	version?: string;
	message: string;
}

// -------------------------------------------------------------------
// Pure core
// -------------------------------------------------------------------

/**
 * The lowest version a range admits. Returns null when the range names none
 * (`*`, `<6.0.0`, `>5.0.0`) or has a form `parseRange` does not model, so the
 * caller reports it instead of passing it.
 */
export function findFloor(range: string): string | null {
	const floors = (parseRange(range) ?? []).map((comparators) => {
		// `>` excludes the version it names, so the lowest one is unknown.
		if (comparators.some(({ op }) => op === ">")) return undefined;
		// All of an alternative's bounds hold at once: the highest one decides.
		return comparators
			.filter(({ op }) => op === ">=" || op === "=")
			.map(({ version }) => version)
			.sort(compareVersions)
			.at(-1);
	});
	// An alternative without a lower bound leaves the whole range without one.
	if (floors.includes(undefined)) return null;
	const [lowest] = floors.flatMap((floor) => floor ?? []).sort(compareVersions);
	if (!lowest) return null;
	const { major, minor, patch, pre } = lowest;
	return [`${major}.${minor}.${patch}`, pre.join(".")]
		.filter(Boolean)
		.join("-");
}

/**
 * Whether the manifest's `files` array publishes a file of `src/lib`. The
 * array names built files, so the path is compared as `dist` will hold it.
 */
function isPublished(relPath: string, files: readonly string[]): boolean {
	const built = `dist/${relPath.replace(/\.ts$/, ".js")}`;
	return !files.some(
		(entry) =>
			entry.startsWith("!") && new Bun.Glob(entry.slice(1)).match(built),
	);
}

/** The first error Bun's parser reports for `code`, or null when it parses. */
function findSyntaxError(code: string): string | null {
	try {
		new Bun.Transpiler({ loader: "js" }).scan(code);
		return null;
	} catch (error) {
		const first = error instanceof AggregateError ? error.errors[0] : error;
		const lineText = first.position?.lineText?.trim();
		return lineText ? `${first.message} in \`${lineText}\`` : first.message;
	}
}

/**
 * Compile one file for the client and for the server, and parse each output.
 *
 * @param filename - Decides how the source is compiled: `.svelte` as a
 * component, `.svelte.js` and `.svelte.ts` as a module.
 */
export function findCompileFailures(
	source: string,
	filename: string,
	compiler: SvelteCompiler,
): CompileFailure[] {
	const failures: CompileFailure[] = [];
	const isComponent = filename.endsWith(".svelte");
	for (const target of TARGETS) {
		const options: CompileOptions = { filename, generate: target };
		try {
			const { js } = isComponent
				? compiler.compile(source, options)
				: compiler.compileModule(stripTypes(source, filename), options);
			const syntaxError = findSyntaxError(js.code);
			if (syntaxError !== null) {
				failures.push({
					target,
					message: `the compiled output does not parse: ${syntaxError}`,
				});
			}
		} catch (error) {
			const { message, start } = error as Error & { start?: { line: number } };
			failures.push({
				target,
				// Stripping types moves lines, so a module's line would mislead.
				line: isComponent ? start?.line : undefined,
				// The lines after the first only link to Svelte's documentation.
				message: message.split("\n")[0],
			});
		}
	}
	return failures;
}

/** `compileModule` takes JavaScript, which is what `svelte-package` ships. */
function stripTypes(source: string, filename: string): string {
	if (!filename.endsWith(".ts")) return source;
	return new Bun.Transpiler({ loader: "ts" }).transformSync(source);
}

// -------------------------------------------------------------------
// Filesystem loader
// -------------------------------------------------------------------

/**
 * Read every workspace package that declares a Svelte peer range, with the
 * components and modules it publishes. A package without a `src/lib` has none.
 */
export async function loadSveltePackages(
	rootDir: string,
): Promise<SveltePackage[]> {
	const packages: SveltePackage[] = [];
	for (const { file, name, deps } of await loadWorkspacePackages(rootDir)) {
		const range = deps.peerDependencies?.svelte;
		if (range === undefined) continue;

		const manifest = JSON.parse(await readFile(join(rootDir, file), "utf8"));
		const files: string[] = manifest.files ?? [];
		const libDir = posix.join(
			posix.dirname(file.replace(/\\/g, "/")),
			"src/lib",
		);

		const components: string[] = [];
		// Scanning a folder that does not exist throws.
		if (existsSync(join(rootDir, libDir))) {
			const glob = new Bun.Glob("**/*.{svelte,svelte.ts,svelte.js}");
			for await (const match of glob.scan({ cwd: join(rootDir, libDir) })) {
				const relPath = match.replace(/\\/g, "/");
				if (!isPublished(relPath, files)) continue;
				components.push(`${libDir}/${relPath}`);
			}
		}
		packages.push({ file, name, range, components: components.sort() });
	}

	if (packages.every(({ components }) => components.length === 0)) {
		throw new Error(
			"No Svelte component found in any workspace package. With nothing to " +
				"compile this guard would vacuously pass, which is worse than failing.",
		);
	}
	return packages;
}

/**
 * Install one exact Svelte version into `dir` and load its compiler. A failed
 * install throws with Bun's own output.
 *
 * @note Impure: writes to `dir` and downloads from the npm registry.
 */
export async function installSvelteCompiler(
	version: string,
	dir: string,
): Promise<SvelteCompiler> {
	await writeFile(join(dir, "package.json"), '{ "private": true }\n');
	const install = Bun.spawnSync(
		[process.execPath, "add", "--exact", `svelte@${version}`],
		{ cwd: dir, stdout: "pipe", stderr: "pipe" },
	);
	if (!install.success) {
		throw new Error(
			`Could not install svelte@${version}:\n${install.stdout}${install.stderr}`,
		);
	}
	// `import`, never `require`: the CommonJS entry is a bundle with its own copy
	// of the printer, and it hides output that the ES module entry, which bundlers
	// load, prints as invalid JavaScript.
	return await import(Bun.resolveSync("svelte/compiler", dir));
}

/** Compile every package's components at the floor of its own range. */
async function findViolations(
	rootDir: string,
	packages: readonly SveltePackage[],
): Promise<Violation[]> {
	const violations: Violation[] = [];
	const byFloor = new Map<string, SveltePackage[]>();
	for (const pkg of packages) {
		const floor = findFloor(pkg.range);
		if (floor === null) {
			violations.push({
				name: pkg.name,
				file: pkg.file,
				message:
					`peerDependencies.svelte is "${pkg.range}", which names no lowest ` +
					"version this guard can find. Use ^x.y.z or >=x.y.z.",
			});
		} else if (pkg.components.length > 0) {
			byFloor.set(floor, [...(byFloor.get(floor) ?? []), pkg]);
		}
	}

	for (const [version, group] of byFloor) {
		const dir = await mkdtemp(join(tmpdir(), "svelte-floor-"));
		try {
			const compiler = await installSvelteCompiler(version, dir);
			for (const { name, components } of group) {
				for (const file of components) {
					const source = await readFile(join(rootDir, file), "utf8");
					for (const failure of findCompileFailures(source, file, compiler)) {
						violations.push({ name, file, version, ...failure });
					}
				}
			}
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	}
	return violations;
}

// -------------------------------------------------------------------
// Reporting
// -------------------------------------------------------------------

/** Human-readable report. */
export function formatViolations(violations: readonly Violation[]): string {
	const lines: string[] = [];
	lines.push(
		`✗ ${violations.length} failure${violations.length === 1 ? "" : "s"} at the ` +
			"lowest Svelte version a package accepts.",
	);
	lines.push("");
	for (const { name, file, line, target, version, message } of violations) {
		lines.push(`  ${line === undefined ? file : `${file}:${line}`} (${name})`);
		lines.push(
			target === undefined
				? `    ${message}`
				: `    ${target}, svelte ${version}: ${message}`,
		);
		lines.push("");
	}
	lines.push(
		"A consumer on that version installs the package without a warning and",
	);
	lines.push("then cannot build. There are two ways out:");
	lines.push("  - write the code in a form the lowest version accepts, or");
	lines.push("  - raise peerDependencies.svelte, which is a breaking change.");
	return lines.join("\n");
}

/** One line per package: how many files were compiled, and at which version. */
function formatPackages(packages: readonly SveltePackage[]): string {
	return packages
		.map(({ name, range, components }) =>
			components.length === 0
				? `  ${name}: no components`
				: `  ${name}: ${components.length} files at svelte ${findFloor(range)}`,
		)
		.join("\n");
}

// -------------------------------------------------------------------
// CLI
// -------------------------------------------------------------------

async function main(): Promise<number> {
	if (process.argv.includes("--help") || process.argv.includes("-h")) {
		console.log(
			[
				"Usage: bun scripts/check-svelte-floor.ts",
				"",
				"Fails when a workspace package that declares a Svelte peer range",
				"publishes a component or module that the lowest version of the range",
				"cannot compile for the client and the server. Downloads that version",
				"from the npm registry into a temporary folder.",
				"",
				"Exit codes: 0 = every file compiles at its package's lowest version,",
				"1 = at least one does not, or a range names no lowest version.",
			].join("\n"),
		);
		return 0;
	}

	const rootDir = resolve(import.meta.dir, "..");
	const packages = await loadSveltePackages(rootDir);
	const violations = await findViolations(rootDir, packages);

	if (violations.length === 0) {
		console.log(
			`✓ ${packages.length} workspace packages accept a range of Svelte: every ` +
				"published component compiles at the lowest version.",
		);
		console.log(formatPackages(packages));
		return 0;
	}

	console.error(formatViolations(violations));
	return 1;
}

// Only run the CLI when invoked directly, so the test can import the module.
if (import.meta.main) {
	process.exit(await main());
}
