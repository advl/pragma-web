#!/usr/bin/env bun
/**
 * Validates the implementation graph data this package ships: every file is
 * well-formed Turtle, and every block an implementation names exists in the
 * `@canonical/design-system` graph. Runs against the canonical monorepo root
 * data/ directory (the prepack snapshot source).
 */

import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { Parser, type Quad } from "n3";
import { glob } from "tinyglobby";

/** The namespace of the design-system graph. */
const DS_NAMESPACE = "https://ds.canonical.com/";

/** The predicate that ties an implementation record to the block it implements. */
const IMPLEMENTS_BLOCK = `${DS_NAMESPACE}implementsBlock`;

/** An implementation record and the block it names, both as `ds:` names. */
export interface ImplementationRecord {
	name: string;
	block: string;
}

/** A block that implementations name although the graph does not have it. */
export interface KnownGap {
	/** The exact `ds:` name; patterns are not supported. */
	block: string;
	reason: string;
}

/** What is wrong between the records, the graph and the known gaps. */
export interface BlockFaults {
	/** Blocks that are neither in the graph nor a known gap. */
	unknown: { block: string; records: string[] }[];
	/** Known gaps that are closed: the graph has the block, or no record names it. */
	stale: { block: string; cause: "in-graph" | "unused" }[];
}

/**
 * The blocks that implementations name and the design system does not have
 * yet. An entry whose gap has closed fails the check until it is removed.
 */
export const KNOWN_GAPS: readonly KnownGap[] = [
	{
		block: "ds:apps.subcomponent.side_navigation-collapse_toggle",
		reason: "The graph has no block of this name.",
	},
	{
		block: "ds:apps.subcomponent.side_navigation-group_header",
		reason: "The graph has no block of this name.",
	},
	{
		block: "ds:apps.subcomponent.side_navigation-item_button",
		reason: "The graph has no block of this name.",
	},
	{
		block: "ds:apps.subcomponent.side_navigation-item_expandable",
		reason: "The graph has no block of this name.",
	},
	{
		block: "ds:global.component.label",
		reason: "The graph has no block of this name.",
	},
	{
		block: "ds:global.pattern.skip_link",
		reason:
			"The graph has a skip link only as ds:sites.pattern.skip_link and ds:apps_workplace.component.skip_link, not a global one.",
	},
	{
		block: "ds:global.subcomponent.combobox_popover",
		reason: "The graph has no block of this name.",
	},
];

/** Compare the blocks the records name with the graph's and the known gaps. */
export function findBlockFaults(
	records: readonly ImplementationRecord[],
	graphBlocks: ReadonlySet<string>,
	knownGaps: readonly KnownGap[],
): BlockFaults {
	const gaps = new Set(knownGaps.map((gap) => gap.block));
	const recordsByBlock = new Map<string, string[]>();
	for (const { name, block } of records) {
		recordsByBlock.set(block, [...(recordsByBlock.get(block) ?? []), name]);
	}

	const unknown: BlockFaults["unknown"] = [];
	for (const [block, names] of recordsByBlock) {
		if (graphBlocks.has(block) || gaps.has(block)) continue;
		unknown.push({ block, records: names });
	}

	const stale: BlockFaults["stale"] = [];
	for (const block of gaps) {
		if (graphBlocks.has(block)) stale.push({ block, cause: "in-graph" });
		else if (!recordsByBlock.has(block)) stale.push({ block, cause: "unused" });
	}
	return { unknown, stale };
}

/** Shorten an IRI of the design-system namespace to its `ds:` name. */
function toName(iri: string): string {
	return iri.startsWith(DS_NAMESPACE)
		? `ds:${iri.slice(DS_NAMESPACE.length)}`
		: iri;
}

/** Parse Turtle files, or return undefined once every malformed one is reported. */
async function parseFiles(
	files: readonly string[],
): Promise<Quad[] | undefined> {
	const quads: Quad[] = [];
	let failed = false;
	for (const file of [...files].sort()) {
		try {
			for (const quad of new Parser().parse(await readFile(file, "utf-8"))) {
				quads.push(quad);
			}
		} catch (error) {
			console.error(`FAIL ${file}: ${(error as Error).message}`);
			failed = true;
		}
	}
	return failed ? undefined : quads;
}

async function main(): Promise<number> {
	const dataDir = join(import.meta.dir, "..", "..", "..", "..", "data");
	const files = await glob("**/*.ttl", { cwd: dataDir, absolute: true });
	if (files.length === 0) {
		console.error(
			`No .ttl files found in ${dataDir} — run \`bun run collect\` from the repo root.`,
		);
		return 1;
	}

	const graphDir = join(
		dirname(
			createRequire(import.meta.url).resolve(
				"@canonical/design-system/package.json",
			),
		),
		"data",
	);
	const graphFiles = await glob("**/*.ttl", { cwd: graphDir, absolute: true });
	const quads = await parseFiles(files);
	const graph = await parseFiles(graphFiles);
	if (!quads || !graph) return 1;
	if (graph.length === 0) {
		console.error(
			`No design-system graph found in ${graphDir} — run \`bun install\` from the repository root.`,
		);
		return 1;
	}

	const records = quads
		.filter((quad) => quad.predicate.value === IMPLEMENTS_BLOCK)
		.map((quad) => ({
			name: toName(quad.subject.value),
			block: toName(quad.object.value),
		}));
	const graphBlocks = new Set(graph.map((quad) => toName(quad.subject.value)));
	const { unknown, stale } = findBlockFaults(records, graphBlocks, KNOWN_GAPS);

	for (const { block, records: names } of unknown) {
		console.error(
			`FAIL ${block} is not in @canonical/design-system, named by ${names.join(", ")} — correct the @implements tag and run \`bun run collect\` from the repository root.`,
		);
	}
	for (const { block, cause } of stale) {
		const why =
			cause === "in-graph"
				? "@canonical/design-system now has the block"
				: "no implementation names the block any more";
		console.error(
			`FAIL the known gap ${block} is stale: ${why} — remove it from KNOWN_GAPS in scripts/validate-ttl.ts.`,
		);
	}
	if (unknown.length > 0 || stale.length > 0) return 1;

	console.log(
		`OK: ${files.length} file(s), ${quads.length} quad(s), ${records.length} implementation(s), ${KNOWN_GAPS.length} known gap(s)`,
	);
	return 0;
}

// Only run the CLI when invoked directly, so the test can import the module.
if (import.meta.main) {
	process.exit(await main());
}
