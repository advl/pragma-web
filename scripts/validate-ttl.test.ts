import { describe, expect, test } from "bun:test";

import {
	type ImplementationRecord,
	type KnownGap,
	findBlockFaults,
} from "../packages/semantics/ds-implementations/scripts/validate-ttl";

/** Build the record of one library's implementation of a block. */
function record(block: string, library = "react-ds-global"): ImplementationRecord {
	return {
		name: `ds:implementation.${library}.${block.replace("ds:", "")}`,
		block,
	};
}

function gap(block: string): KnownGap {
	return { block, reason: "The graph has no block of this name." };
}

const graph = new Set(["ds:global.component.button", "ds:global.component.link"]);

describe("the blocks the implementation records name", () => {
	test("a block the graph has passes", () => {
		const records = [record("ds:global.component.button")];

		expect(findBlockFaults(records, graph, [])).toEqual({
			unknown: [],
			stale: [],
		});
	});

	test("a block the graph lacks is reported with every record that names it", () => {
		const records = [
			record("ds:global.component.buton"),
			record("ds:global.component.link"),
			record("ds:global.component.buton", "svelte-ds-global"),
			record("ds:global.component.lnk"),
		];

		expect(findBlockFaults(records, graph, []).unknown).toEqual([
			{
				block: "ds:global.component.buton",
				records: [
					"ds:implementation.react-ds-global.global.component.buton",
					"ds:implementation.svelte-ds-global.global.component.buton",
				],
			},
			{
				block: "ds:global.component.lnk",
				records: ["ds:implementation.react-ds-global.global.component.lnk"],
			},
		]);
	});
});

describe("the known gaps", () => {
	test("a listed gap passes", () => {
		const records = [record("ds:global.component.label")];

		expect(
			findBlockFaults(records, graph, [gap("ds:global.component.label")]),
		).toEqual({ unknown: [], stale: [] });
	});

	test("a listed gap is stale once the graph has the block", () => {
		const records = [record("ds:global.component.button")];

		expect(
			findBlockFaults(records, graph, [gap("ds:global.component.button")]),
		).toEqual({
			unknown: [],
			stale: [{ block: "ds:global.component.button", cause: "in-graph" }],
		});
	});

	test("a listed gap is stale once no record names it", () => {
		const records = [record("ds:global.component.button")];

		expect(
			findBlockFaults(records, graph, [gap("ds:global.component.label")]),
		).toEqual({
			unknown: [],
			stale: [{ block: "ds:global.component.label", cause: "unused" }],
		});
	});
});
