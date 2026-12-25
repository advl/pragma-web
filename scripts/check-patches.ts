#!/usr/bin/env bun
/**
 * Dependency patch guard
 *
 * Fails when bun.lock no longer records a patch that the root package.json
 * declares in `patchedDependencies`.
 *
 * Why this exists
 * ---------------
 * A patch is declared for one exact version of a dependency. When a bump moves
 * the dependency to another version, `bun install` prints one warning ("no
 * longer applies"), drops the patch from bun.lock, installs the package
 * unpatched and exits 0, with `--frozen-lockfile` too. The loss then shows far
 * from the bump: an import that fails, or a release that cannot sign.
 *
 * The declared patches are read from package.json rather than listed here, so
 * a new patch is covered as soon as it is declared.
 *
 * What it deliberately does NOT do
 * --------------------------------
 * - It does not look at node_modules, so it needs no install and does not
 *   prove that the installed files carry the patch.
 * - It does not notice a second, unpatched copy. When one workspace package
 *   moves to another version while a second one stays on the patched version,
 *   Bun keeps the patch in bun.lock and prints no warning.
 * - It does not judge whether a patch is still needed.
 *
 * Usage:
 *   bun scripts/check-patches.ts            # check the repo, exit 1 on dropped patches
 *   bun scripts/check-patches.ts --help
 */

import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

// -------------------------------------------------------------------
// Types
// -------------------------------------------------------------------

/** A `patchedDependencies` map: `name@version` to the path of its patch. */
export type PatchedDependencies = Record<string, string>;

/** A declared patch that bun.lock does not record as declared. */
export interface DroppedPatch {
	/** The patched dependency, as `name@version`. */
	dependency: string;
	/** The patch path package.json declares. */
	path: string;
	/** The path bun.lock records instead, undefined when it records none. */
	lockedPath: string | undefined;
}

// -------------------------------------------------------------------
// Pure core
// -------------------------------------------------------------------

/**
 * Pure core: given the `patchedDependencies` of package.json and of bun.lock,
 * return every declared patch the lockfile lacks or records with another path.
 */
export function findDroppedPatches(
	declared: PatchedDependencies,
	locked: PatchedDependencies,
): DroppedPatch[] {
	return Object.entries(declared)
		.filter(([dependency, path]) => locked[dependency] !== path)
		.map(([dependency, path]) => ({
			dependency,
			path,
			lockedPath: locked[dependency],
		}));
}

// -------------------------------------------------------------------
// Filesystem loader
// -------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Read `patchedDependencies` from a parsed file; a missing map is empty. */
function readPatchedDependencies(
	content: unknown,
	file: string,
): PatchedDependencies {
	if (!isRecord(content)) throw new Error(`${file} is not an object.`);

	const patches = content.patchedDependencies ?? {};
	if (!isRecord(patches)) {
		throw new Error(`patchedDependencies in ${file} is not an object.`);
	}
	return Object.fromEntries(
		Object.entries(patches).map(([dependency, path]) => {
			if (typeof path !== "string") {
				throw new Error(
					`patchedDependencies in ${file} has no path for ${dependency}.`,
				);
			}
			return [dependency, path];
		}),
	);
}

/**
 * Read the patches the root package.json declares and those bun.lock records.
 * An unreadable or invalid file throws rather than counting as empty.
 */
export async function loadPatches(rootDir: string): Promise<{
	declared: PatchedDependencies;
	locked: PatchedDependencies;
}> {
	const manifestFile = join(rootDir, "package.json");
	const lockFile = join(rootDir, "bun.lock");
	return {
		declared: readPatchedDependencies(
			JSON.parse(await readFile(manifestFile, "utf8")),
			manifestFile,
		),
		// bun.lock is JSONC: Bun writes it with trailing commas.
		locked: readPatchedDependencies(
			Bun.JSONC.parse(await readFile(lockFile, "utf8")),
			lockFile,
		),
	};
}

// -------------------------------------------------------------------
// Reporting
// -------------------------------------------------------------------

/** Human-readable report. */
export function formatDroppedPatches(dropped: DroppedPatch[]): string {
	const one = dropped.length === 1;
	const lines = [
		`✗ ${dropped.length} dependency patch${one ? "" : "es"} no longer appl${one ? "ies" : "y"}: ` +
			`bun.lock does not record ${one ? "it" : "them"} as package.json declares.`,
		"",
	];
	for (const { dependency, path, lockedPath } of dropped) {
		lines.push(`  ${dependency} (${path})`);
		if (lockedPath !== undefined) {
			lines.push(`    bun.lock records ${lockedPath} instead.`);
		}
	}
	lines.push("");
	lines.push("Re-create the patch for the version now installed and update");
	lines.push("patchedDependencies in package.json, or delete the patch file and its");
	lines.push("entry if it is no longer needed. Then run bun install.");
	return lines.join("\n");
}

// -------------------------------------------------------------------
// CLI
// -------------------------------------------------------------------

async function main(): Promise<number> {
	if (process.argv.includes("--help") || process.argv.includes("-h")) {
		console.log(
			[
				"Usage: bun scripts/check-patches.ts",
				"",
				"Fails when bun.lock does not record a patch that patchedDependencies",
				"in the root package.json declares, or records it with another path.",
				"",
				"Exit codes: 0 = bun.lock records every declared patch, 1 = at least",
				"one patch no longer applies.",
			].join("\n"),
		);
		return 0;
	}

	const { declared, locked } = await loadPatches(
		resolve(import.meta.dir, ".."),
	);
	const dropped = findDroppedPatches(declared, locked);

	if (dropped.length === 0) {
		const count = Object.keys(declared).length;
		console.log(
			`✓ ${count} dependency patch${count === 1 ? "" : "es"}: bun.lock records every one.`,
		);
		return 0;
	}

	console.error(formatDroppedPatches(dropped));
	return 1;
}

// Only run the CLI when invoked directly, so the test can import the module.
if (import.meta.main) {
	process.exit(await main());
}
