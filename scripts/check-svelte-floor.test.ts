import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
	findCompileFailures,
	findFloor,
	formatViolations,
	installSvelteCompiler,
	loadSveltePackages,
	type SvelteCompiler,
} from "./check-svelte-floor";

const FLOOR = "5.47.1";

describe("the lowest version of a range", () => {
	test("a caret range starts at its own version", () => {
		expect(findFloor("^5.47.1")).toBe("5.47.1");
	});

	test("the lowest alternative wins, whatever the order", () => {
		expect(findFloor("^5.50.0 || ^5.47.1")).toBe("5.47.1");
		expect(findFloor("^5.47.1 || ^5.50.0")).toBe("5.47.1");
	});

	test("an exact pin and a prerelease are their own floor", () => {
		expect(findFloor("5.47.1")).toBe("5.47.1");
		expect(findFloor("^6.0.0-next.2")).toBe("6.0.0-next.2");
	});

	test("inside one alternative, every lower bound must hold", () => {
		expect(findFloor(">=5.0.0 >=5.47.1 <6.0.0")).toBe("5.47.1");
	});

	test("a range with no lowest version is null, never a guess", () => {
		expect(findFloor("*")).toBeNull();
		expect(findFloor("^5.47.1 || *")).toBeNull();
		expect(findFloor(">5.47.1")).toBeNull();
		expect(findFloor("<6.0.0")).toBeNull();
		expect(findFloor("5.47.1 - 5.60.0")).toBeNull();
	});
});

describe("compiling at the floor", () => {
	let dir: string;
	let compiler: SvelteCompiler;

	// Bun's default hook timeout is shorter than a slow install.
	beforeAll(async () => {
		dir = await mkdtemp(join(tmpdir(), "svelte-floor-test-"));
		compiler = await installSvelteCompiler(FLOOR, dir);
	}, 60_000);

	afterAll(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	test("the compiler is the floor's, not the one the lockfile installs", () => {
		expect(compiler.VERSION).toBe(FLOOR);
	});

	test("a // comment between two attributes fails to compile", () => {
		const failures = findCompileFailures(
			'<div\n\tclass="a"\n\t// a note\n\tid="b"\n></div>\n',
			"Commented.svelte",
			compiler,
		);
		expect(failures.map((f) => f.target)).toEqual(["client", "server"]);
		for (const failure of failures) {
			expect(failure.line).toBe(3);
			expect(failure.message).toContain("Expected token >");
		}
	});

	// Svelte accepts this source and prints invalid JavaScript for it. Only the
	// ES module entry of the compiler does so, so this test also fails when the
	// guard loads the bundled CommonJS entry instead.
	test("an optional snippet parameter compiles to output that does not parse", () => {
		const failures = findCompileFailures(
			'<script lang="ts"></script>\n{#snippet icon(label?: string)}{label}{/snippet}\n{@render icon()}\n',
			"Optional.svelte",
			compiler,
		);
		expect(failures.map((f) => f.target)).toEqual(["client", "server"]);
		for (const failure of failures) {
			expect(failure.message).toContain("compiled output does not parse");
		}
	});

	test("the forms the floor accepts are not reported", () => {
		expect(
			findCompileFailures(
				'<!-- a note -->\n<div\n\tclass="a"\n\tid="b"\n></div>\n',
				"Commented.svelte",
				compiler,
			),
		).toEqual([]);
		expect(
			findCompileFailures(
				'<script lang="ts"></script>\n{#snippet icon(label: string | undefined)}{label}{/snippet}\n{@render icon(undefined)}\n',
				"Optional.svelte",
				compiler,
			),
		).toEqual([]);
	});

	test("a TypeScript module with runes is not reported", () => {
		expect(
			findCompileFailures(
				"export default function useCount(start: number): { readonly n: number } {\n\tlet n: number = $state(start);\n\treturn { get n() { return n; } };\n}\n",
				"useCount.svelte.ts",
				compiler,
			),
		).toEqual([]);
	});

	test("a module the floor rejects is reported for both targets", () => {
		const failures = findCompileFailures(
			"export const n: number = $state.unknown(0);\n",
			"broken.svelte.ts",
			compiler,
		);
		expect(failures.map((f) => f.target)).toEqual(["client", "server"]);
	});
});

describe("loading packages from a repository tree", () => {
	async function withTree(
		files: Record<string, string>,
		run: (root: string) => Promise<void>,
	): Promise<void> {
		const root = await mkdtemp(join(tmpdir(), "svelte-floor-tree-"));
		try {
			for (const [path, text] of Object.entries(files)) {
				await mkdir(dirname(join(root, path)), { recursive: true });
				await writeFile(join(root, path), text);
			}
			await run(root);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	}

	const rootManifest = JSON.stringify({ workspaces: ["packages/*"] });

	test("only what the manifest publishes is compiled", async () => {
		await withTree(
			{
				"package.json": rootManifest,
				"packages/a/package.json": JSON.stringify({
					name: "@canonical/a",
					version: "1.0.0",
					files: ["dist", "!dist/**/*.test.*", "!dist/**/*.stories.*"],
					peerDependencies: { svelte: "^5.47.1" },
				}),
				"packages/a/src/lib/Tile/Tile.svelte": "",
				"packages/a/src/lib/Tile/Tile.stories.svelte": "",
				"packages/a/src/lib/Tile/Tile.svelte.test.ts": "",
				"packages/a/src/lib/Tile/Tile.test.svelte": "",
				// This manifest does not exclude fixtures, so they ship.
				"packages/a/src/lib/Tile/Tile.fixtures.svelte": "",
				"packages/a/src/lib/useTile.svelte.ts": "",
				"packages/a/src/lib/useOther.svelte.js": "",
				"packages/a/src/lib/index.ts": "",
				"packages/a/src/Outside.svelte": "",
				// No Svelte peer: none of this guard's business.
				"packages/b/package.json": JSON.stringify({
					name: "@canonical/b",
					version: "1.0.0",
					devDependencies: { svelte: "^5.47.1" },
				}),
				"packages/b/src/lib/B.svelte": "",
				// A Svelte peer but no src/lib.
				"packages/c/package.json": JSON.stringify({
					name: "@canonical/c",
					version: "1.0.0",
					peerDependencies: { svelte: "^5.0.0" },
				}),
			},
			async (root) => {
				expect(await loadSveltePackages(root)).toEqual([
					{
						file: "packages/a/package.json",
						name: "@canonical/a",
						range: "^5.47.1",
						components: [
							"packages/a/src/lib/Tile/Tile.fixtures.svelte",
							"packages/a/src/lib/Tile/Tile.svelte",
							"packages/a/src/lib/useOther.svelte.js",
							"packages/a/src/lib/useTile.svelte.ts",
						],
					},
					{
						file: "packages/c/package.json",
						name: "@canonical/c",
						range: "^5.0.0",
						components: [],
					},
				]);
			},
		);
	});

	test("a repository with no component at all is an error, not a pass", async () => {
		await withTree(
			{
				"package.json": rootManifest,
				"packages/c/package.json": JSON.stringify({
					name: "@canonical/c",
					version: "1.0.0",
					peerDependencies: { svelte: "^5.0.0" },
				}),
			},
			async (root) => {
				await expect(loadSveltePackages(root)).rejects.toThrow(
					"No Svelte component",
				);
			},
		);
	});
});

describe("the report", () => {
	const report = formatViolations([
		{
			name: "@canonical/a",
			file: "packages/a/src/lib/Tile.svelte",
			line: 30,
			target: "client",
			version: "5.47.1",
			message: "Expected token >",
		},
		{
			name: "@canonical/b",
			file: "packages/b/package.json",
			message: 'peerDependencies.svelte is "*".',
		},
	]);

	test("names the package, file, line, target and version", () => {
		expect(report).toContain("packages/a/src/lib/Tile.svelte:30");
		expect(report).toContain("@canonical/a");
		expect(report).toContain("client, svelte 5.47.1: Expected token >");
	});

	test("lists every failure, not only the first", () => {
		expect(report).toContain("2 failures");
		expect(report).toContain("packages/b/package.json");
	});
});
