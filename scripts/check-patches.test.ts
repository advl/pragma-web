import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
	findDroppedPatches,
	formatDroppedPatches,
	loadPatches,
} from "./check-patches";

const DECLARED = {
	"react-relay@21.0.1": "patches/react-relay@21.0.1.patch",
	"relay-runtime@21.0.1": "patches/relay-runtime@21.0.1.patch",
	"sigstore@5.0.1": "patches/sigstore@5.0.1.patch",
};

/** Write a package.json and a bun.lock to a temporary directory and load them. */
async function loadFrom(manifest: string, lockfile?: string) {
	const root = await mkdtemp(join(tmpdir(), "check-patches-"));
	try {
		await writeFile(join(root, "package.json"), manifest);
		if (lockfile !== undefined) {
			await writeFile(join(root, "bun.lock"), lockfile);
		}
		return await loadPatches(root);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
}

describe("findDroppedPatches", () => {
	test("nothing is reported when bun.lock records every patch, in any order", () => {
		const locked = Object.fromEntries(Object.entries(DECLARED).reverse());
		expect(findDroppedPatches(DECLARED, locked)).toEqual([]);
	});

	test("a dropped patch is reported while another one is still recorded", () => {
		const { "react-relay@21.0.1": _dropped, ...locked } = DECLARED;
		expect(findDroppedPatches(DECLARED, locked)).toEqual([
			{
				dependency: "react-relay@21.0.1",
				path: "patches/react-relay@21.0.1.patch",
				lockedPath: undefined,
			},
		]);
	});

	test("every dropped patch is reported, not only the first", () => {
		const dropped = findDroppedPatches(DECLARED, {
			"sigstore@5.0.1": DECLARED["sigstore@5.0.1"],
		});
		expect(dropped.map((patch) => patch.dependency)).toEqual([
			"react-relay@21.0.1",
			"relay-runtime@21.0.1",
		]);
	});

	test("a patch recorded under a different path is reported", () => {
		expect(
			findDroppedPatches(DECLARED, {
				...DECLARED,
				"sigstore@5.0.1": "patches/old.patch",
			}),
		).toEqual([
			{
				dependency: "sigstore@5.0.1",
				path: "patches/sigstore@5.0.1.patch",
				lockedPath: "patches/old.patch",
			},
		]);
	});

	test("a declared path that does not follow the package name is compared as written", () => {
		const custom = { "sigstore@5.0.1": "patches/signing.patch" };
		expect(findDroppedPatches(custom, custom)).toEqual([]);
	});

	test("every declared patch is reported when bun.lock records none", () => {
		expect(
			findDroppedPatches(DECLARED, {}).map((patch) => patch.dependency),
		).toEqual(Object.keys(DECLARED));
	});
});

describe("formatDroppedPatches", () => {
	test("names every dropped patch and says what to do", () => {
		const message = formatDroppedPatches([
			{
				dependency: "react-relay@21.0.1",
				path: "patches/react-relay@21.0.1.patch",
				lockedPath: undefined,
			},
			{
				dependency: "sigstore@5.0.1",
				path: "patches/sigstore@5.0.1.patch",
				lockedPath: "patches/old.patch",
			},
		]);
		expect(message).toContain("2 dependency patches");
		expect(message).toContain("react-relay@21.0.1");
		expect(message).toContain("sigstore@5.0.1");
		expect(message).toContain("patches/old.patch");
		expect(message).toContain("patchedDependencies");
	});
});

describe("loadPatches", () => {
	test("reads a bun.lock with trailing commas", async () => {
		const patches = await loadFrom(
			JSON.stringify({ patchedDependencies: DECLARED }),
			'{\n  "lockfileVersion": 1,\n  "patchedDependencies": {\n    "sigstore@5.0.1": "patches/sigstore@5.0.1.patch",\n  },\n}\n',
		);
		expect(patches).toEqual({
			declared: DECLARED,
			locked: { "sigstore@5.0.1": "patches/sigstore@5.0.1.patch" },
		});
	});

	test("a missing patchedDependencies counts as empty", async () => {
		expect(await loadFrom("{}", "{}")).toEqual({ declared: {}, locked: {} });
	});

	test.each([
		["a missing bun.lock", "{}", undefined],
		["an empty bun.lock", "{}", ""],
		["a truncated bun.lock", "{}", '{ "patchedDependencies": {'],
		["a bun.lock that is not an object", "{}", "null"],
		["a truncated package.json", "{", "{}"],
		["a patchedDependencies that is a list", '{"patchedDependencies":[]}', "{}"],
		[
			"a patch path that is not a string",
			'{"patchedDependencies":{"sigstore@5.0.1":true}}',
			"{}",
		],
	])("%s throws instead of passing", async (_name, manifest, lockfile) => {
		await expect(loadFrom(manifest, lockfile)).rejects.toThrow();
	});
});

describe("against the real repository", () => {
	test("bun.lock records every declared patch", async () => {
		const { declared, locked } = await loadPatches(`${import.meta.dir}/..`);

		// A loader that reads nothing would otherwise pass vacuously.
		expect(Object.keys(declared)).not.toEqual([]);
		const dropped = findDroppedPatches(declared, locked);
		expect(dropped, formatDroppedPatches(dropped)).toEqual([]);
	});
});
