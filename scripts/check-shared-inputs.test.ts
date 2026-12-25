import { beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";

import manifest from "../package.json";

const ROOT = join(import.meta.dir, "..");

/** A query starts Nx afresh and can outlast the five seconds Bun allows. */
const TIMEOUT = 60_000;

/** The names of the projects `nx show projects` selects, sorted. */
function showProjects(...args: string[]): string[] {
	const { exitCode, stdout, stderr } = Bun.spawnSync(
		["bunx", "nx", "show", "projects", ...args, "--json"],
		{ cwd: ROOT },
	);
	if (exitCode !== 0) {
		throw new Error(`nx show projects failed: ${stderr}${stdout}`);
	}
	return JSON.parse(stdout.toString()).sort();
}

// Every task depends on these files, yet none lies inside a project, so Nx
// sees a change to one only through `sharedGlobals` in nx.json. Without it a
// new Bun pin or patch selects no project and reuses results cached under the
// old one.
describe("a file every task depends on affects every project", () => {
	let everyProject: string[] = [];

	beforeAll(() => {
		everyProject = showProjects();
		// An empty list would equal an empty selection and hide the fault.
		expect(everyProject).not.toBeEmpty();
	}, TIMEOUT);

	// One query per file: a joined list would hide a file that selects nothing.
	test.each([".bun-version", ...Object.values(manifest.patchedDependencies)])(
		"%s",
		(file) => {
			expect(showProjects("--affected", `--files=${file}`)).toEqual(
				everyProject,
			);
		},
		TIMEOUT,
	);
});
