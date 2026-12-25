#!/usr/bin/env bun
/**
 * Custom property name guard
 *
 * Fails when a stylesheet reads a custom property that nothing declares and
 * gives no fallback, or when an exception listed here is no longer needed.
 *
 * Why this exists
 * ---------------
 * `gap: var(--spacing-small)` is valid CSS whether or not `--spacing-small`
 * exists. When it does not, the browser drops the whole declaration and says
 * nothing: no build, lint or type check fails, and the component renders with
 * no gap. A renamed design token therefore leaves every old reader silently
 * broken, and a misspelt name is broken from the start.
 *
 * What counts as declared
 * -----------------------
 * For a package: `--x:` and `@property --x` in its stylesheets, and "--x"
 * strings, inline `--x:` text and Svelte `style:--x` directives in its scripts
 * and components; the same in its workspace `dependencies` and
 * `peerDependencies`, transitively; and the stylesheets of the @canonical
 * packages any of those installs from the registry. @canonical/styles, and
 * through it @canonical/design-tokens, always counts, since every page loads
 * it. `devDependencies` do not count: a consumer never receives them.
 *
 * What it deliberately does NOT do
 * --------------------------------
 * - It does not work out whether a declaration's selector reaches the reader:
 *   a property declared under `.a` and read under `.b` passes.
 * - It does not check that the file holding a declaration is imported.
 * - It does not report a read that has a fallback, even to a name that no
 *   longer exists: the fallback says what happens then.
 * - It does not look for reads in scripts, and it takes any "--x" string there
 *   as a declaration, even one that is only read.
 * - It ignores generated, template, fixture, example and test files: a name
 *   that only an example declares is missing for everyone else.
 *
 * It reads the installed token package, so it needs `bun install` first.
 *
 * Usage:
 *   bun scripts/check-token-names.ts            # check the repo, exit 1 on violations
 *   bun scripts/check-token-names.ts --help
 */

import { readFile, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";

// -------------------------------------------------------------------
// Types
// -------------------------------------------------------------------

/** One `var(--x)` without a fallback. */
export interface PropertyRead {
	/** Repo-relative path of the stylesheet or Svelte component. */
	file: string;
	line: number;
	name: string;
}

/** The custom properties a stylesheet declares, and those it reads. */
export interface ScannedStylesheet {
	declared: Set<string>;
	reads: Omit<PropertyRead, "file">[];
}

/** A workspace package's custom properties. */
export interface StylePackage {
	name: string;
	/** The names in its `dependencies` and `peerDependencies`. */
	dependencies: string[];
	/** Declared by the package or by an @canonical package it installs. */
	declared: Set<string>;
	reads: PropertyRead[];
}

/** A group of justified exceptions to the guard. */
export interface AllowlistEntry {
	/** Why these properties are read although nothing declares them. */
	reason: string;
	/** The repo-relative file or folder the reads are in. */
	path: string;
	/** The exact property names the reason covers. */
	names: readonly string[];
}

/** An allowlisted name with no undeclared read left under its path. */
export interface StaleException {
	path: string;
	name: string;
}

export interface TokenNameReport {
	undeclared: PropertyRead[];
	stale: StaleException[];
}

/** The package whose stylesheets, and whose dependencies', every page loads. */
const SHARED_STYLES = "@canonical/styles";

/** The package that declares the design tokens. */
const DESIGN_TOKENS = "@canonical/design-tokens";

/** Directory segments skipped when scanning a package. */
const SKIP_SEGMENTS = new Set([
	"node_modules",
	"dist",
	"build",
	"storybook-static",
	"templates",
	"fixtures",
	"__fixtures__",
	"example",
	"examples",
	"test",
	"tests",
	"testing",
]);

/** Matches a story or test file, whose declarations no consumer receives. */
const STORY_OR_TEST_FILE = /\.(?:stories|tests?|test-d)\.[^/]*$/;

/**
 * The allowlist. Each entry leads with the REASON its reads may legitimately
 * have no declaration, so the entry still explains itself after the file is
 * moved. A name that no longer needs its exception fails the guard.
 */
export const ALLOWLIST: readonly AllowlistEntry[] = [
	...["anbox", "landscape", "lxd", "portal"].map((app) => ({
		reason:
			"A placeholder Button whose size, margin and state-border properties were never given values.",
		path: `packages/react/ds-app-${app}/src/lib/Button/styles.css`,
		names: [
			"--button-font-size",
			"--button-line-height",
			"--button-margin-bottom",
			"--button-margin-left",
			"--button-padding-vertical",
			"--button-padding-horizontal",
			"--button-color-border-hover",
			"--button-color-border-active",
		],
	})),
	{
		reason:
			"A deliberate extension point, stated in the file: until a consumer sets it, the item has no side borders.",
		path: "packages/react/ds-global/src/lib/component/Accordion/common/Item/styles.css",
		names: ["--accordion-item-border-inline-color"],
	},
	{
		reason: "An input the consumer sets, documented in the package's README.",
		path: "packages/styles/typography/src",
		names: ["--line-height-multiplier"],
	},
	{
		reason:
			"An input the consumer sets, documented in the README of @canonical/styles-typography.",
		path: "packages/styles/vanilla-adapter/src/elements.css",
		names: ["--line-height-multiplier"],
	},
	{
		reason:
			"Declared by the React Tooltip that renders the preview; this shared stylesheet package does not depend on it.",
		path: "packages/styles/ds-global-form/src/subcomponent/FileUploadInput/styles.css",
		names: ["--tooltip-max-width", "--tooltip-padding-horizontal"],
	},
	{
		reason:
			"The prototype is written throughout against an older token set and has to move to the current one as a whole.",
		path: "packages/lit/ds-prototype/src",
		names: [
			"--color-background-default",
			"--color-border-high-contrast",
			"--color-background-positive-default",
			"--color-background-positive-text",
			"--color-background-positive-hover",
			"--color-background-positive-active",
			"--font-size-default",
			"--font-weight-default",
			"--line-height-default",
			"--spacing-border-width",
			"--spacing-input-margin-bottom",
			"--spacing-input-padding-vertical",
			"--spacing-horizontal-large",
			"--spacing-horizontal-xlarge",
			"--spacing-vertical-small",
			"--spacing-vertical-large",
			"--spacing-vertical-xlarge",
			"--spacing-vertical-xxlarge",
			"--spacing-vertical-xxxlarge",
			"--tmp-color-text-link-default",
		],
	},
	{
		reason:
			"The page frame that declared this width is gone, and the right width is not known.",
		path: "apps/react/pragma-docs/src/domains/components/EntityAside/styles.css",
		names: ["--aside-w"],
	},
];

// -------------------------------------------------------------------
// CSS: a deliberately small scanner
// -------------------------------------------------------------------
//
// No CSS parser is a direct dependency of the repository root, and finding two
// token shapes does not justify adding one. Comments and strings are blanked
// first, newlines kept, so what is left can be matched by pattern and an
// offset still gives the true line.

/** A CSS string or comment. An unclosed comment runs to the end, as in CSS. */
const CSS_STRING_OR_COMMENT =
	/"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|\/\*[\s\S]*?(?:\*\/|$)/g;

/**
 * A declaration starts a block or follows a semicolon or a nested rule. That
 * is what tells `--x: 1px` from the selector `.a--x:hover` and from the
 * container query `style(--x: 1px)`.
 */
const DECLARATION = /(?:^|[{};])\s*(--[\w-]+)\s*:/g;

const PROPERTY_RULE = /@property\s+(--[\w-]+)/gi;

/** A `var()` that closes straight after the name, so it has no fallback. */
const READ_WITHOUT_FALLBACK = /(?<![\w-])var\(\s*(--[\w-]+)\s*\)/gi;

/** A script string (captured, to be kept) or a script or markup comment. */
const SCRIPT_STRING_OR_COMMENT =
	/("(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*|<!--[\s\S]*?-->/g;

/** A string that is exactly a custom property name: `"--x"`. */
const NAME_STRING = /(["'`])(--[\w-]+)\1/g;

const STYLE_DIRECTIVE = /\bstyle:(--[\w-]+)/g;

/** A declaration in CSS text a script builds: `style={`--x: ${value}`}`. */
const INLINE_DECLARATION = /[\s;"'`{](--[\w-]+)\s*:/g;

const MARKUP_COMMENT = /<!--[\s\S]*?-->/g;

const STYLE_BLOCK = /(<style[^>]*>)([\s\S]*?)(<\/style>)/g;

/** Replace everything but newlines with spaces, so that offsets still hold. */
function blank(text: string): string {
	return text.replace(/[^\n]/g, " ");
}

/** Find the custom properties a stylesheet declares and reads. */
export function scanStylesheet(source: string): ScannedStylesheet {
	const css = source.replace(CSS_STRING_OR_COMMENT, blank);
	const declared = new Set<string>();
	for (const pattern of [DECLARATION, PROPERTY_RULE]) {
		for (const match of css.matchAll(pattern)) declared.add(match[1]);
	}
	const reads = [...css.matchAll(READ_WITHOUT_FALLBACK)].map((match) => ({
		line: css.slice(0, match.index).split("\n").length,
		name: match[1],
	}));
	return { declared, reads };
}

/** Find the custom properties a script or a component's markup may set. */
function scanScript(source: string): Set<string> {
	const code = source.replace(
		SCRIPT_STRING_OR_COMMENT,
		(match, string?: string) => string ?? blank(match),
	);
	const declared = new Set<string>();
	for (const match of code.matchAll(NAME_STRING)) declared.add(match[2]);
	for (const pattern of [STYLE_DIRECTIVE, INLINE_DECLARATION]) {
		for (const match of code.matchAll(pattern)) declared.add(match[1]);
	}
	return declared;
}

/** Split a Svelte component into its styles and the rest, lines unmoved. */
function splitComponent(source: string): { styles: string; rest: string } {
	const markup = source.replace(MARKUP_COMMENT, blank);
	let styles = "";
	let end = 0;
	for (const match of markup.matchAll(STYLE_BLOCK)) {
		const start = match.index + match[1].length;
		styles += blank(markup.slice(end, start)) + match[2];
		end = start + match[2].length;
	}
	const rest = markup.replace(
		STYLE_BLOCK,
		(_, open: string, css: string, close: string) => open + blank(css) + close,
	);
	return { styles, rest };
}

// -------------------------------------------------------------------
// Pure core
// -------------------------------------------------------------------

/** The given packages and every workspace package they depend on. */
function collectDependencies(
	names: readonly string[],
	packages: ReadonlyMap<string, StylePackage>,
): Set<StylePackage> {
	const found = new Set<StylePackage>();
	const queue = [...names];
	for (let name = queue.pop(); name !== undefined; name = queue.pop()) {
		const pkg = packages.get(name);
		if (!pkg || found.has(pkg)) continue;
		found.add(pkg);
		queue.push(...pkg.dependencies);
	}
	return found;
}

function isUnder(file: string, path: string): boolean {
	return file === path || file.startsWith(`${path}/`);
}

/**
 * Pure core: given each package's declarations and reads, return every read
 * nothing declares and no exception covers, and every exception not needed.
 */
export function findUndeclaredReads(
	packages: readonly StylePackage[],
	allowlist: readonly AllowlistEntry[] = ALLOWLIST,
): TokenNameReport {
	const byName = new Map(packages.map((pkg) => [pkg.name, pkg]));

	const unresolved: PropertyRead[] = [];
	for (const pkg of packages) {
		if (pkg.reads.length === 0) continue;
		const sources = collectDependencies([pkg.name, SHARED_STYLES], byName);
		for (const read of pkg.reads) {
			if ([...sources].some((source) => source.declared.has(read.name))) {
				continue;
			}
			unresolved.push(read);
		}
	}

	// An exception covers a name under a path, never a whole file, so it cannot
	// quietly absorb the next misspelt name.
	const undeclared = unresolved.filter(
		(read) =>
			!allowlist.some(
				(entry) =>
					isUnder(read.file, entry.path) && entry.names.includes(read.name),
			),
	);
	const stale = allowlist.flatMap(({ path, names }) =>
		names
			.filter(
				(name) =>
					!unresolved.some(
						(read) => read.name === name && isUnder(read.file, path),
					),
			)
			.map((name) => ({ path, name })),
	);
	return { undeclared, stale };
}

// -------------------------------------------------------------------
// Filesystem loader
// -------------------------------------------------------------------

function isSkippedPath(relPath: string): boolean {
	return (
		STORY_OR_TEST_FILE.test(relPath) ||
		relPath.split("/").some((segment) => SKIP_SEGMENTS.has(segment))
	);
}

/** Find an installed package as Node does: the nearest node_modules wins. */
async function findInstalled(
	fromDir: string,
	name: string,
): Promise<string | undefined> {
	for (let dir = fromDir; ; dir = resolve(dir, "..")) {
		try {
			return await realpath(join(dir, "node_modules", name));
		} catch {
			// keep walking
		}
		if (dir === resolve(dir, "..")) return undefined;
	}
}

/** Read the properties an installed package's stylesheets declare. */
async function loadInstalled(dir: string): Promise<Set<string>> {
	const declared = new Set<string>();
	for await (const rel of new Bun.Glob("**/*.css").scan({ cwd: dir })) {
		if (rel.split(/[\\/]/).includes("node_modules")) continue;
		const css = scanStylesheet(await readFile(join(dir, rel), "utf8"));
		for (const name of css.declared) declared.add(name);
	}
	return declared;
}

/**
 * Read every workspace package's custom properties, driven by the root
 * `package.json` `workspaces` globs. Throws where the guard would otherwise
 * pass, or fail, for want of input.
 */
export async function loadStylePackages(
	rootDir: string,
): Promise<StylePackage[]> {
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

	const manifests = new Map<string, Record<string, unknown>>();
	for (const pattern of globs) {
		const glob = new Bun.Glob(`${pattern}/package.json`);
		for await (const match of glob.scan({ cwd: rootDir })) {
			if (match.includes("node_modules")) continue;
			const file = match.replace(/\\/g, "/");
			const manifest = JSON.parse(await readFile(join(rootDir, file), "utf8"));
			if (!manifest.name) continue;
			manifests.set(file.slice(0, -"/package.json".length), manifest);
		}
	}
	const workspaceNames = new Set(
		[...manifests.values()].map((manifest) => manifest.name),
	);

	const installed = new Map<string, Set<string>>();
	let tokenCount = 0;
	const packages: StylePackage[] = [];
	for (const [dir, manifest] of [...manifests].sort(([a], [b]) =>
		a < b ? -1 : 1,
	)) {
		const pkgDir = join(rootDir, dir);
		const declared = new Set<string>();
		const reads: PropertyRead[] = [];

		// Dot folders are left out by the glob itself.
		const files: string[] = [];
		for await (const rel of new Bun.Glob(
			"**/*.{css,js,jsx,svelte,ts,tsx}",
		).scan({ cwd: pkgDir })) {
			const normalized = rel.replace(/\\/g, "/");
			if (!isSkippedPath(normalized)) files.push(normalized);
		}
		for (const rel of files.sort()) {
			const source = await readFile(join(pkgDir, rel), "utf8");
			let styles = "";
			let script = "";
			if (rel.endsWith(".css")) styles = source;
			else if (rel.endsWith(".svelte")) {
				({ styles, rest: script } = splitComponent(source));
			} else script = source;

			const css = scanStylesheet(styles);
			for (const name of css.declared) declared.add(name);
			for (const name of scanScript(script)) declared.add(name);
			for (const read of css.reads) {
				reads.push({ file: `${dir}/${rel}`, ...read });
			}
		}

		const dependencies = Object.keys({
			...(manifest.dependencies as object | undefined),
			...(manifest.peerDependencies as object | undefined),
		});
		for (const name of dependencies) {
			if (!name.startsWith("@canonical/") || workspaceNames.has(name)) continue;
			const installedDir = await findInstalled(pkgDir, name);
			if (installedDir === undefined) continue;
			const names =
				installed.get(installedDir) ?? (await loadInstalled(installedDir));
			installed.set(installedDir, names);
			if (name === DESIGN_TOKENS) tokenCount += names.size;
			for (const property of names) declared.add(property);
		}

		packages.push({
			name: manifest.name as string,
			dependencies,
			declared,
			reads,
		});
	}

	if (tokenCount === 0) {
		throw new Error(
			`No stylesheet of ${DESIGN_TOKENS} found; run bun install first.`,
		);
	}
	if (packages.every((pkg) => pkg.reads.length === 0)) {
		throw new Error(`No var() read found in any package of ${rootDir}.`);
	}
	return packages;
}

// -------------------------------------------------------------------
// Reporting
// -------------------------------------------------------------------

/** Human-readable report. */
export function formatReport({ undeclared, stale }: TokenNameReport): string {
	const lines: string[] = [];
	if (undeclared.length > 0) {
		const one = undeclared.length === 1;
		lines.push(
			`✗ ${undeclared.length} custom property read${one ? " has" : "s have"} ` +
				"no declaration and no fallback.",
		);
		lines.push("");
		for (const { file, line, name } of undeclared) {
			lines.push(`  ${file}:${line}  ${name}`);
		}
		lines.push("");
		lines.push(
			"Correct the name, declare the property, or give var() a fallback.",
		);
		lines.push("If an exception is genuinely required, add an entry to");
		lines.push("scripts/check-token-names.ts ALLOWLIST that states the reason");
		lines.push("and names the path and the exact properties it covers.");
	}
	if (stale.length > 0) {
		if (lines.length > 0) lines.push("");
		const one = stale.length === 1;
		lines.push(
			`✗ ${stale.length} exception${one ? " is" : "s are"} stale: ` +
				"no undeclared read is left under the path.",
		);
		lines.push("");
		for (const { path, name } of stale) {
			lines.push(`  ${path}  ${name}: remove it from ALLOWLIST`);
		}
	}
	return lines.join("\n");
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
				"Usage: bun scripts/check-token-names.ts",
				"",
				"Fails when a stylesheet reads a custom property that nothing declares",
				"and gives no fallback, or when an entry of ALLOWLIST is no longer",
				"needed. Reads the installed design tokens, so run bun install first.",
				"",
				"Exit codes: 0 = every read is declared or a stated exception, 1 = at",
				"least one read is undeclared or one exception is stale.",
			].join("\n"),
		);
		return 0;
	}

	const rootDir = await findRepoRoot(resolve(import.meta.dir, ".."));
	const packages = await loadStylePackages(rootDir);
	const report = findUndeclaredReads(packages);

	if (report.undeclared.length === 0 && report.stale.length === 0) {
		const reads = packages.reduce((sum, pkg) => sum + pkg.reads.length, 0);
		console.log(
			`✓ ${reads} custom property reads without a fallback: every one is declared or a stated exception.`,
		);
		return 0;
	}

	console.error(formatReport(report));
	return 1;
}

// Only run the CLI when invoked directly, so the test can import the module.
if (import.meta.main) {
	process.exit(await main());
}
