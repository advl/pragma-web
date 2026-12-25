import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
	findPrivateLinks,
	formatPrivateLinks,
	loadFiles,
	PRIVATE_HOSTS,
} from "./check-private-links";

/**
 * This file is scanned by the guard like any other, so no host is typed here:
 * every fixture takes its hosts from PRIVATE_HOSTS.
 */
const [FIRST_HOST] = PRIVATE_HOSTS;

describe("each private host", () => {
	test("the list is not empty and holds bare lower-case hosts", () => {
		expect(PRIVATE_HOSTS.length).toBeGreaterThan(0);
		for (const host of PRIVATE_HOSTS) {
			expect(host).toMatch(/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/);
		}
	});

	test.each([...PRIVATE_HOSTS])(
		"host %# is reported in HTML, CSS and Markdown",
		(host) => {
			const links = findPrivateLinks([
				{
					file: "src/Button.svelte",
					text: `<button>\n  <!--\n    # see https://${host}/a/1\n  -->\n</button>\n`,
				},
				{
					file: "src/styles.css",
					text: `.ds {\n\t/* https://${host}/a/1*/\n}\n`,
				},
				{ file: "docs/GUIDE.md", text: `[why](https://${host}/a/1)\n` },
			]);
			expect(links).toEqual([
				{ file: "src/Button.svelte", line: 3, host },
				{ file: "src/styles.css", line: 2, host },
				{ file: "docs/GUIDE.md", line: 1, host },
			]);
		},
	);
});

describe("forms of an address", () => {
	test("an upper-case host is reported", () => {
		expect(
			findPrivateLinks([
				{ file: "a.md", text: `HTTPS://${FIRST_HOST.toUpperCase()}/A` },
			]),
		).toEqual([{ file: "a.md", line: 1, host: FIRST_HOST }]);
	});

	test("a host without a scheme is reported", () => {
		expect(
			findPrivateLinks([{ file: "a.md", text: `see ${FIRST_HOST}/a` }]),
		).toEqual([{ file: "a.md", line: 1, host: FIRST_HOST }]);
	});

	test("two links in one file give two results", () => {
		expect(
			findPrivateLinks([
				{
					file: "a.md",
					text: `https://${FIRST_HOST}/a\r\n\r\nhttps://${FIRST_HOST}/b\r\n`,
				},
			]),
		).toEqual([
			{ file: "a.md", line: 1, host: FIRST_HOST },
			{ file: "a.md", line: 3, host: FIRST_HOST },
		]);
	});

	test("public addresses and the names of the tools are not reported", () => {
		expect(
			findPrivateLinks([
				{
					file: "a.md",
					text: [
						"https://github.com/canonical/pragma-web/pull/959",
						"https://ds.canonical.com/",
						"https://bugs.launchpad.net/",
						"Jira and Mattermost",
					].join("\n"),
				},
			]),
		).toEqual([]);
	});
});

describe("loadFiles", () => {
	let root: string;

	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), "private-links-"));
	});

	afterEach(async () => {
		await rm(root, { recursive: true, force: true });
	});

	function git(...args: string[]): void {
		const result = Bun.spawnSync(["git", ...args], { cwd: root });
		if (!result.success) throw new Error(result.stderr.toString());
	}

	async function write(file: string, content: string): Promise<void> {
		await mkdir(dirname(join(root, file)), { recursive: true });
		await writeFile(join(root, file), content);
	}

	test("reads tracked and untracked files, each once", async () => {
		git("init");
		await write("tracked.md", "tracked");
		git("add", "tracked.md");
		await write("docs/new file.md", "untracked");

		const files = await loadFiles(root);

		expect(files.toSorted((a, b) => (a.file < b.file ? -1 : 1))).toEqual([
			{ file: "docs/new file.md", text: "untracked" },
			{ file: "tracked.md", text: "tracked" },
		]);
	});

	test("leaves out ignored files, changelogs, binary files and the list itself", async () => {
		git("init");
		await write(".gitignore", "dist\n");
		await write("dist/index.js", "ignored");
		await write("CHANGELOG.md", "generated");
		await write("packages/a/CHANGELOG.md", "generated");
		await write("image.png", "PNG\0binary");
		await write("scripts/check-private-links.ts", "the list");
		await write("scripts/check-private-links.test.ts", "kept");

		const files = await loadFiles(root);

		expect(files.map(({ file }) => file).sort()).toEqual([
			".gitignore",
			"scripts/check-private-links.test.ts",
		]);
	});

	test("survives a tracked file that is deleted from disk", async () => {
		git("init");
		await write("kept.md", "kept");
		await write("deleted.md", "deleted");
		git("add", ".");
		await rm(join(root, "deleted.md"));

		expect(await loadFiles(root)).toEqual([{ file: "kept.md", text: "kept" }]);
	});

	test("throws outside a git repository", async () => {
		await write("a.md", "a");
		await expect(loadFiles(root)).rejects.toThrow("git ls-files failed");
	});

	test("throws when the repository lists no files", async () => {
		git("init");
		await expect(loadFiles(root)).rejects.toThrow("listed no files");
	});
});

describe("formatPrivateLinks", () => {
	test("names the file, line and host, and never repeats the address", () => {
		const report = formatPrivateLinks(
			findPrivateLinks([
				{ file: "docs/GUIDE.md", text: `\nhttps://${FIRST_HOST}/secret-topic` },
			]),
		);
		expect(report).toContain("docs/GUIDE.md:2");
		expect(report).toContain(FIRST_HOST);
		expect(report).not.toContain("secret-topic");
	});
});
