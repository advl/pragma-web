import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
	findOutsideReads,
	formatFindings,
	loadPackageReads,
	type OutsideReadFindings,
} from "./check-outside-reads";

/** A manifest of a temporary workspace package, named after its directory. */
function manifest(name: string, fields: Record<string, unknown> = {}): string {
	return JSON.stringify({ name: `@canonical/${name}`, ...fields });
}

/** The `nx` field declaring `inputs` on `target`. */
function declares(target: string, ...inputs: string[]) {
	return {
		nx: {
			targets: {
				[target]: { inputs: ["default", "^default", "...", ...inputs] },
			},
		},
	};
}

/** Write `files` as a temporary workspace and run the guard on it. */
async function check(
	files: Record<string, string>,
): Promise<OutsideReadFindings> {
	const root = await mkdtemp(join(tmpdir(), "outside-reads-"));
	try {
		const tree = {
			"package.json": JSON.stringify({ workspaces: ["packages/*"] }),
			...files,
		};
		for (const [path, content] of Object.entries(tree)) {
			await mkdir(dirname(join(root, path)), { recursive: true });
			await writeFile(join(root, path), content);
		}
		return findOutsideReads(await loadPackageReads(root));
	} finally {
		await rm(root, { recursive: true, force: true });
	}
}

const none: OutsideReadFindings = { repeated: [], undeclared: [], stale: [] };

describe("a file read outside the package", () => {
	const files = {
		"packages/a/src/a.test.ts": 'readFileSync(new URL("../../b/README.md"));',
		"packages/b/package.json": manifest("b"),
		"packages/b/README.md": "",
	};
	const read = {
		file: "packages/a/package.json",
		name: "@canonical/a",
		target: "test",
		from: "src/a.test.ts",
		path: "packages/b/README.md",
		isDirectory: false,
	};

	test("is reported when undeclared", async () => {
		expect(
			await check({ ...files, "packages/a/package.json": manifest("a") }),
		).toEqual({ ...none, undeclared: [read] });
	});

	test.each([
		"{workspaceRoot}/packages/b/README.md",
		"{workspaceRoot}/packages/b/**/*.md",
	])("is cleared by declaring %s", async (input) => {
		expect(
			await check({
				...files,
				"packages/a/package.json": manifest("a", declares("test", input)),
			}),
		).toEqual(none);
	});

	test("is not cleared by an input of another target", async () => {
		const findings = await check({
			...files,
			"packages/a/package.json": manifest(
				"a",
				declares("check", "{workspaceRoot}/packages/b/README.md"),
			),
		});
		expect(findings).toEqual({ ...none, undeclared: [read] });
	});

	test("is reported once per reading file, whatever its import suffix", async () => {
		const findings = await check({
			...files,
			"packages/a/package.json": manifest("a"),
			"packages/a/src/a.test.ts":
				"import raw from '../../b/README.md?raw';\nimport inline from `../../b/README.md?inline`;",
		});
		expect(findings.undeclared).toEqual([read]);
	});
});

describe("an import that does not spell the file's name on disk", () => {
	test.each([
		["../../b/src/index.js", "index.ts"],
		["../../b/src/Frame.js", "Frame.tsx"],
		["../../b/src/types.js", "types.d.ts"],
		["../../b/src/Frame.jsx", "Frame.tsx"],
		["../../b/src/run.mjs", "run.mts"],
		["../../b/src/run.cjs", "run.cts"],
		["../../b/src/state.svelte.js", "state.svelte.ts"],
		["../../b/src/state.svelte", "state.svelte.ts"],
		["../../b/src/run", "run.ts"],
		["../../b/src/Frame", "Frame.tsx"],
		["../../b/src/run", "run.js"],
	])("%s is reported as %s", async (specifier, file) => {
		const findings = await check({
			"packages/a/package.json": manifest("a"),
			"packages/a/src/a.test.ts": `import "${specifier}";`,
			"packages/b/package.json": manifest("b"),
			[`packages/b/src/${file}`]: "",
		});
		expect(findings.undeclared.map((read) => read.path)).toEqual([
			`packages/b/src/${file}`,
		]);
	});

	test("is cleared by declaring the file on disk", async () => {
		expect(
			await check({
				"packages/a/package.json": manifest(
					"a",
					declares("test", "{workspaceRoot}/packages/b/src/index.ts"),
				),
				"packages/a/src/a.test.ts": 'import "../../b/src/index.js";',
				"packages/b/package.json": manifest("b"),
				"packages/b/src/index.ts": "",
			}),
		).toEqual(none);
	});

	test("yields to the file that has the name as written", async () => {
		const findings = await check({
			"packages/a/package.json": manifest("a"),
			"packages/a/src/a.test.ts": 'import "../../b/run.js";',
			"packages/b/package.json": manifest("b"),
			"packages/b/run.js": "",
			"packages/b/run.ts": "",
		});
		expect(findings.undeclared.map((read) => read.path)).toEqual([
			"packages/b/run.js",
		]);
	});
});

describe("which files are scanned", () => {
	const reads = 'import "../../../b/file.ts";';
	const workspace = {
		"packages/a/package.json": manifest("a"),
		"packages/b/package.json": manifest("b"),
		"packages/b/file.ts": "",
	};

	test.each([
		"src/lib/a.test.ts",
		"src/lib/a.tests.tsx",
		"src/lib/a.test-d.ts",
		"src/testing/pages.ts",
		"src/tests/pages.ts",
		"src/test/pages.ts",
	])("%s is", async (from) => {
		const findings = await check({
			...workspace,
			[`packages/a/${from}`]: reads,
		});
		expect(findings.undeclared.map((read) => read.from)).toEqual([from]);
	});

	test.each([
		"src/lib/a.ts",
		"dist/lib/a.test.ts",
		"src/templates/a.test.ts",
		"src/__fixtures__/a.test.ts",
		"node_modules/lib/a.test.ts",
	])("%s is not", async (from) => {
		expect(
			await check({ ...workspace, [`packages/a/${from}`]: reads }),
		).toEqual(none);
	});
});

describe("a read in a workspace dependency", () => {
	const files = {
		"packages/a/tests/pages.ts": 'import css from "../../c/src/frame.css";',
		"packages/b/package.json": manifest("b", {
			dependencies: { "@canonical/c": "^1.0.0" },
		}),
		"packages/c/package.json": manifest("c", {
			dependencies: { "@canonical/b": "^1.0.0" },
		}),
		"packages/c/src/frame.css": "",
	};

	test.each([
		"dependencies",
		"devDependencies",
		"peerDependencies",
		"optionalDependencies",
	])("passes when the dependency is direct, in %s", async (field) => {
		expect(
			await check({
				...files,
				"packages/a/package.json": manifest("a", {
					[field]: { "@canonical/c": "^1.0.0" },
				}),
			}),
		).toEqual(none);
	});

	test("passes when the dependency is transitive", async () => {
		expect(
			await check({
				...files,
				"packages/a/package.json": manifest("a", {
					devDependencies: { "@canonical/b": "^1.0.0" },
				}),
			}),
		).toEqual(none);
	});

	test("does not cover a sibling whose directory shares the prefix", async () => {
		const findings = await check({
			"packages/a/package.json": manifest("a", {
				dependencies: { "@canonical/c": "^1.0.0" },
			}),
			"packages/a/tests/pages.ts": 'import css from "../../c-extra/frame.css";',
			"packages/c/package.json": manifest("c"),
			"packages/c-extra/package.json": manifest("c-extra"),
			"packages/c-extra/frame.css": "",
		});
		expect(findings.undeclared.map((read) => read.path)).toEqual([
			"packages/c-extra/frame.css",
		]);
	});
});

describe("a directory read outside the package", () => {
	const files = {
		"packages/a/src/a.test.ts": 'new URL("../../b/src/", import.meta.url);',
		"packages/b/package.json": manifest("b"),
		"packages/b/README.md": "",
		"packages/b/src/b.stories.tsx": "",
	};

	test("passes with an input beneath it", async () => {
		expect(
			await check({
				...files,
				"packages/a/package.json": manifest(
					"a",
					declares("test", "{workspaceRoot}/packages/b/src/**/*.stories.tsx"),
				),
			}),
		).toEqual(none);
	});

	test("is reported with inputs beside it only", async () => {
		const findings = await check({
			...files,
			"packages/a/package.json": manifest(
				"a",
				declares("test", "{workspaceRoot}/packages/b/README.md"),
			),
		});
		expect(findings.undeclared).toEqual([
			{
				file: "packages/a/package.json",
				name: "@canonical/a",
				target: "test",
				from: "src/a.test.ts",
				path: "packages/b/src",
				isDirectory: true,
			},
		]);
	});
});

describe("a path in a script", () => {
	const files = { "scripts/collect.test.ts": "" };
	const run = "bun run lint && bun test ../../scripts/collect.test.ts";

	test.each(["check", "test"])(
		"is reported on the %s target",
		async (target) => {
			const findings = await check({
				...files,
				"packages/a/package.json": manifest("a", {
					scripts: { [target]: run },
				}),
			});
			expect(findings.undeclared).toEqual([
				{
					file: "packages/a/package.json",
					name: "@canonical/a",
					target,
					from: "package.json",
					path: "scripts/collect.test.ts",
					isDirectory: false,
				},
			]);
		},
	);

	test("is cleared by an input of the same target", async () => {
		expect(
			await check({
				...files,
				"packages/a/package.json": manifest("a", {
					scripts: { test: run },
					...declares("test", "{workspaceRoot}/scripts/collect.test.ts"),
				}),
			}),
		).toEqual(none);
	});

	test("is ignored in a script that neither checks nor tests", async () => {
		expect(
			await check({
				...files,
				"packages/a/package.json": manifest("a", { scripts: { prepack: run } }),
			}),
		).toEqual(none);
	});
});

describe("a literal that is not an outside read", () => {
	test.each([
		["stays inside the package", "../b.ts"],
		["names the package itself", "../../a"],
		["names nothing on disk", "../../b/missing.ts"],
		["leaves the repository", "../../../../"],
		["names an installed dependency", "../../../node_modules/x/index.js"],
	])("is ignored when it %s", async (_, literal) => {
		expect(
			await check({
				"node_modules/x/index.js": "",
				"packages/a/package.json": manifest("a"),
				"packages/a/b.ts": "",
				"packages/a/src/a.test.ts": `read("${literal}");`,
				"packages/b/package.json": manifest("b"),
			}),
		).toEqual(none);
	});
});

describe("a declared input", () => {
	test("that matches no file is reported", async () => {
		const pattern = "{workspaceRoot}/packages/b/OLD.md";
		expect(
			await check({
				"packages/a/package.json": manifest("a", declares("test", pattern)),
				"packages/b/package.json": manifest("b"),
			}),
		).toEqual({
			...none,
			stale: [
				{
					file: "packages/a/package.json",
					name: "@canonical/a",
					target: "test",
					pattern,
				},
			],
		});
	});
});

describe("a key repeated in a manifest", () => {
	const a = {
		file: "packages/a/package.json",
		name: "@canonical/a",
	};

	test("is reported when it hides declared inputs", async () => {
		const block = (input: string) =>
			`"nx": ${JSON.stringify(declares("check", input).nx)}`;
		const findings = await check({
			"packages/a/package.json": `{
				"name": "@canonical/a",
				${block("{workspaceRoot}/data/a.ttl")},
				"devDependencies": {},
				${block("{workspaceRoot}/data/b.ttl")}
			}`,
			"data/a.ttl": "",
			"data/b.ttl": "",
		});
		expect(findings).toEqual({ ...none, repeated: [{ ...a, key: "nx" }] });
	});

	test("is reported with its path when it is nested", async () => {
		const findings = await check({
			"packages/a/package.json":
				'{ "name": "@canonical/a", "nx": { "targets": { "test": {}, "check": {}, "test": {} } } }',
		});
		expect(findings.repeated).toEqual([{ ...a, key: "nx.targets.test" }]);
	});

	test.each([
		["in sibling objects", '"nx": { "test": {} }, "scripts": { "test": "" }'],
		["in the objects of a list", '"nx": [{ "input": 1 }, { "input": 2 }]'],
		["as a value", '"files": ["files", "files"], "main": "main"'],
		["inside a string", '"main": "{ \\"main\\": 1, \\"main\\": 2 }"'],
	])("is not reported when the name recurs %s", async (_, fields) => {
		expect(
			await check({
				"packages/a/package.json": `{ "name": "@canonical/a", ${fields} }`,
			}),
		).toEqual(none);
	});
});

describe("formatFindings", () => {
	test("names the manifest and the repeated key", () => {
		const report = formatFindings({
			...none,
			repeated: [
				{ file: "packages/a/package.json", name: "@canonical/a", key: "nx" },
			],
		});
		expect(report).toContain("packages/a/package.json (@canonical/a)");
		expect(report).toContain("- nx");
	});

	test("names the package, target, reader and file, and the line to add", () => {
		const report = formatFindings({
			...none,
			undeclared: [
				{
					file: "packages/a/package.json",
					name: "@canonical/a",
					target: "test",
					from: "src/a.test.ts",
					path: "packages/b/README.md",
					isDirectory: false,
				},
			],
		});
		expect(report).toContain("packages/a/package.json (@canonical/a)");
		expect(report).toContain("test: src/a.test.ts reads packages/b/README.md");
		expect(report).toContain(
			'"inputs": ["default", "^default", "...", "{workspaceRoot}/packages/b/README.md"]',
		);
	});
});
