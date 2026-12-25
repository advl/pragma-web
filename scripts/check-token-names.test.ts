import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
	type AllowlistEntry,
	findUndeclaredReads,
	formatReport,
	loadStylePackages,
	scanStylesheet,
} from "./check-token-names";

const roots: string[] = [];

afterEach(async () => {
	for (const root of roots.splice(0)) {
		await rm(root, { recursive: true, force: true });
	}
});

/** Write a repository from a map of repo-relative paths to file contents. */
async function writeRepo(files: Record<string, string>): Promise<string> {
	const root = await mkdtemp(join(tmpdir(), "token-names-"));
	roots.push(root);
	for (const [file, contents] of Object.entries(files)) {
		await mkdir(dirname(join(root, file)), { recursive: true });
		await writeFile(join(root, file), contents);
	}
	return root;
}

function manifest(name: string, fields: Record<string, unknown> = {}): string {
	return JSON.stringify({ name, ...fields });
}

/**
 * A repository whose shared stylesheet package installs the design tokens, and
 * a component package that depends on neither.
 */
const BASE: Record<string, string> = {
	"package.json": JSON.stringify({ workspaces: ["packages/*"] }),
	"packages/styles/package.json": manifest("@canonical/styles", {
		dependencies: { "@canonical/design-tokens": "1.0.0" },
	}),
	"packages/styles/src/index.css": ":root { --shared-gap: 1px; }",
	"node_modules/@canonical/design-tokens/dist/tokens.css":
		":root { --color-text: black; }",
	"packages/a/package.json": manifest("@canonical/a"),
};

const SHEET = "packages/a/src/styles.css";

/** Load `BASE` with `files` on top of it and run the guard over the result. */
async function check(
	files: Record<string, string>,
	allowlist: readonly AllowlistEntry[] = [],
) {
	const root = await writeRepo({ ...BASE, ...files });
	return findUndeclaredReads(await loadStylePackages(root), allowlist);
}

describe("undeclared reads", () => {
	test("a read nothing declares is reported with its file, line and name", async () => {
		const report = await check({
			[SHEET]: ".a {\n  color: red;\n  gap: var(--gap);\n}\n",
		});
		expect(report).toEqual({
			undeclared: [{ file: SHEET, line: 3, name: "--gap" }],
			stale: [],
		});
		expect(formatReport(report)).toContain(`${SHEET}:3  --gap`);
	});

	test("a read with a fallback passes", async () => {
		const { undeclared } = await check({
			[SHEET]: ".a { color: var(--gone, red); gap: var(--color-text); }",
		});
		expect(undeclared).toEqual([]);
	});

	test("an undeclared name inside a fallback is reported", async () => {
		const { undeclared } = await check({
			[SHEET]: ".a {\n  color: var(--gone,\n    var(--also-gone));\n}",
		});
		expect(undeclared).toEqual([{ file: SHEET, line: 3, name: "--also-gone" }]);
	});

	test("a read in a Svelte style block has its line in the whole file", async () => {
		const file = "packages/a/src/A.svelte";
		const { undeclared } = await check({
			[file]:
				"<script>\n  const a = 1;\n</script>\n\n<p>var(--text)</p>\n\n" +
				"<style>\n  p {\n    gap: var(--gap);\n  }\n</style>\n",
		});
		expect(undeclared).toEqual([{ file, line: 9, name: "--gap" }]);
	});
});

describe("where a property may be declared", () => {
	const read = { [SHEET]: ".a { gap: var(--gap); }" };
	const dependsOn = (field: string) => ({
		"packages/a/package.json": manifest("@canonical/a", {
			[field]: { "@canonical/b": "1.0.0" },
		}),
	});

	test.each<[string, Record<string, string>]>([
		["another stylesheet", { "packages/a/src/b.css": ".b { --gap: 1px; }" }],
		[
			"an @property rule",
			{ "packages/a/src/b.css": '@property --gap { syntax: "*"; }' },
		],
		[
			"a TSX string",
			{ "packages/a/src/A.tsx": 'const a = <p style={{ "--gap": 1 }} />;' },
		],
		[
			"a Svelte style directive",
			{ "packages/a/src/A.svelte": "<p style:--gap={gap}>text</p>" },
		],
		[
			"an inline style written as text",
			{
				"packages/a/src/A.svelte":
					"<p style={`top: 0; --gap: ${gap}`}>text</p>",
			},
		],
		[
			"a Svelte style block",
			{ "packages/a/src/A.svelte": "<style>\n  p { --gap: 1px; }\n</style>" },
		],
	])("%s of the package counts", async (_, files) => {
		expect((await check({ ...read, ...files })).undeclared).toEqual([]);
	});

	test("the shared stylesheets and the design tokens always count", async () => {
		const { undeclared } = await check({
			[SHEET]: ".a { gap: var(--shared-gap); color: var(--color-text); }",
		});
		expect(undeclared).toEqual([]);
	});

	test.each(["dependencies", "peerDependencies"])(
		"a workspace package in %s counts, and so do its own dependencies",
		async (field) => {
			const { undeclared } = await check({
				...dependsOn(field),
				"packages/b/package.json": manifest("@canonical/b", {
					dependencies: { "@canonical/c": "1.0.0" },
				}),
				"packages/b/src/b.css": ".b { --gap: 1px; }",
				"packages/c/package.json": manifest("@canonical/c"),
				"packages/c/src/c.css": ".c { --deep-gap: 1px; }",
				[SHEET]: ".a { gap: var(--gap); margin: var(--deep-gap); }",
			});
			expect(undeclared).toEqual([]);
		},
	);

	test("an installed @canonical dependency counts", async () => {
		const { undeclared } = await check({
			...read,
			...dependsOn("dependencies"),
			"packages/a/node_modules/@canonical/b/dist/b.css": ".b { --gap: 1px; }",
		});
		expect(undeclared).toEqual([]);
	});

	test.each<[string, Record<string, string>]>([
		[
			"an unrelated package",
			{
				"packages/b/package.json": manifest("@canonical/b"),
				"packages/b/src/b.css": ".b { --gap: 1px; }",
			},
		],
		[
			"a devDependency",
			{
				...dependsOn("devDependencies"),
				"packages/b/package.json": manifest("@canonical/b"),
				"packages/b/src/b.css": ".b { --gap: 1px; }",
			},
		],
		["a story", { "packages/a/src/A.stories.tsx": 'const a = "--gap";' }],
		["a test", { "packages/a/src/A.tests.tsx": 'const a = "--gap";' }],
		["a type test", { "packages/a/src/A.test-d.ts": 'const a = "--gap";' }],
		["an example folder", { "packages/a/example/a.css": ".a { --gap: 1px; }" }],
		["build output", { "packages/a/dist/a.css": ".a { --gap: 1px; }" }],
		["a dot folder", { "packages/a/.cache/a.css": ".a { --gap: 1px; }" }],
		["a script comment", { "packages/a/src/a.ts": '// sets "--gap"\n' }],
	])("%s does not count", async (_, files) => {
		expect((await check({ ...read, ...files })).undeclared).toEqual([
			{ file: SHEET, line: 1, name: "--gap" },
		]);
	});
});

describe("scanStylesheet", () => {
	test("a var() split over lines is placed on the line it starts on", () => {
		const { reads } = scanStylesheet(".a {\n  gap: var(\n    --gap\n  );\n}");
		expect(reads).toEqual([{ line: 2, name: "--gap" }]);
	});

	test("commented-out reads and declarations count for nothing", () => {
		const { declared, reads } = scanStylesheet(
			"/* --a: 1px;\n gap: var(--b); */\n.a { gap: var(--c /* why */); }",
		);
		expect([...declared]).toEqual([]);
		expect(reads).toEqual([{ line: 3, name: "--c" }]);
	});

	test("a comment opener inside a string does not hide what follows", () => {
		const { declared, reads } = scanStylesheet(
			'.a { content: "/*"; --a: 1px; gap: var(--b); }\n/* end */',
		);
		expect([...declared]).toEqual(["--a"]);
		expect(reads).toEqual([{ line: 1, name: "--b" }]);
	});

	test("text inside a string is neither a read nor a declaration", () => {
		const { declared, reads } = scanStylesheet(
			'.a { content: "; --a: var(--b)"; }',
		);
		expect([...declared]).toEqual([]);
		expect(reads).toEqual([]);
	});

	test.each([
		".a--b:hover { gap: 0; }",
		"@container style(--b: 1) { .a { gap: 0; } }",
		"@container style((--b: 1) and ( --c: 2)) { .a { gap: 0; } }",
	])("%s declares nothing", (source) => {
		expect([...scanStylesheet(source).declared]).toEqual([]);
	});

	test("declarations after a brace, a semicolon or a nested rule are found", () => {
		const { declared } = scanStylesheet(
			".a { --a: 1;--b : 2; & b { gap: 0; } --c: 3 }",
		);
		expect([...declared]).toEqual(["--a", "--b", "--c"]);
	});
});

describe("the allowlist", () => {
	const files = { [SHEET]: ".a { gap: var(--gap); }" };
	const entry = {
		reason: "set by the consumer",
		path: SHEET,
		names: ["--gap"],
	};

	test.each([SHEET, "packages/a/src"])(
		"an entry for %s lets the read pass",
		async (path) => {
			expect(await check(files, [{ ...entry, path }])).toEqual({
				undeclared: [],
				stale: [],
			});
		},
	);

	test("another name in the same file is still reported", async () => {
		const { undeclared } = await check(
			{ [SHEET]: ".a { gap: var(--gap); margin: var(--other); }" },
			[entry],
		);
		expect(undeclared).toEqual([{ file: SHEET, line: 1, name: "--other" }]);
	});

	test("the same name in another path is still reported", async () => {
		const file = "packages/a/src-other/styles.css";
		const { undeclared } = await check(
			{ ...files, [file]: ".b { gap: var(--gap); }" },
			[{ ...entry, path: "packages/a/src" }],
		);
		expect(undeclared).toEqual([{ file, line: 1, name: "--gap" }]);
	});

	test("a name that is no longer needed is reported as stale", async () => {
		const report = await check(
			{ [SHEET]: ".a { --gap: 1px; gap: var(--gap); margin: var(--other); }" },
			[{ ...entry, names: ["--gap", "--other"] }],
		);
		expect(report).toEqual({
			undeclared: [],
			stale: [{ path: SHEET, name: "--gap" }],
		});
		expect(formatReport(report)).toContain(
			`${SHEET}  --gap: remove it from ALLOWLIST`,
		);
	});
});

describe("loadStylePackages", () => {
	test("throws when the root manifest has no workspace globs", async () => {
		const root = await writeRepo({ ...BASE, "package.json": "{}" });
		await expect(loadStylePackages(root)).rejects.toThrow("workspace globs");
	});

	test("throws when the design tokens are not installed", async () => {
		const files: Record<string, string> = {
			...BASE,
			[SHEET]: ".a { gap: var(--shared-gap); }",
		};
		delete files["node_modules/@canonical/design-tokens/dist/tokens.css"];
		const root = await writeRepo(files);
		await expect(loadStylePackages(root)).rejects.toThrow(
			"@canonical/design-tokens",
		);
	});

	test("throws when no stylesheet reads a custom property", async () => {
		const root = await writeRepo(BASE);
		await expect(loadStylePackages(root)).rejects.toThrow("var()");
	});
});
