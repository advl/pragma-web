#!/usr/bin/env bun
/**
 * Private link guard
 *
 * Fails when any file of the repository links to a host whose pages an
 * outsider cannot open, such as a private issue tracker, a team chat or a
 * document workspace.
 *
 * Why this exists
 * ---------------
 * This repository is public and its packages ship their source comments to
 * npm. A comment that gives its reason as a link to a private page tells the
 * reader nothing: they meet a sign-in form, and once the page moves the reason
 * is lost to the team as well. Three published packages carried such links.
 * No other check reads for them: the link checker covers Markdown only.
 *
 * What it deliberately does NOT do
 * --------------------------------
 * - It does not discover private hosts. PRIVATE_HOSTS is written by hand, so
 *   a link to another private service passes until its host is added there.
 * - It does not open any address. It is a pure function of the files git
 *   lists, so it needs no install and no network.
 * - It does not look for ticket keys or for the names of the tools. A key such
 *   as "ABC-123" has the shape of ordinary fixture data.
 * - It does not read `CHANGELOG.md` files or this file; EXCLUDED says why.
 * - It does not read binary files, which are those that contain a NUL byte.
 *
 * Usage:
 *   bun scripts/check-private-links.ts            # check the repo, exit 1 on any link
 *   bun scripts/check-private-links.ts --help
 */

import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

// -------------------------------------------------------------------
// Types
// -------------------------------------------------------------------

/** One text file of the repository. */
export interface RepositoryFile {
	/** Repo-relative path (POSIX separators). */
	file: string;
	text: string;
}

/** One line that names a private host. */
export interface PrivateLink {
	file: string;
	/** Line number, starting at 1. */
	line: number;
	/** The entry of the host list that matched. */
	host: string;
}

/**
 * The private hosts, lower-case and without a scheme or path. Add a host when
 * its pages need an account that people outside the organization cannot get. A
 * public site that merely offers a sign-in does not belong here.
 */
export const PRIVATE_HOSTS: readonly string[] = [
	// Issue tracker and team chat.
	"warthogs.atlassian.net",
	"chat.canonical.com",
	// The document workspace the design system is written in, which answers under
	// both names. lychee.toml skips coda.io as auth-walled.
	"docs.superhuman.com",
	"coda.io",
];

/** Files the guard does not read. Each pattern leads with its reason. */
const EXCLUDED: readonly RegExp[] = [
	// Generated from commit subjects at release and never edited by hand, so a
	// finding in one could not be repaired.
	/(?:^|\/)CHANGELOG\.md$/,
	// Holds the host list itself. Its test file is read like any other.
	/^scripts\/check-private-links\.ts$/,
];

// -------------------------------------------------------------------
// Pure core
// -------------------------------------------------------------------

/**
 * Pure core: return every line that names one of the hosts, in any letter
 * case, with or without a scheme.
 */
export function findPrivateLinks(
	files: readonly RepositoryFile[],
	hosts: readonly string[] = PRIVATE_HOSTS,
): PrivateLink[] {
	const links: PrivateLink[] = [];
	for (const { file, text } of files) {
		for (const [index, content] of text.toLowerCase().split("\n").entries()) {
			for (const host of hosts) {
				if (content.includes(host)) {
					links.push({ file, line: index + 1, host });
				}
			}
		}
	}
	return links;
}

// -------------------------------------------------------------------
// Filesystem loader
// -------------------------------------------------------------------

/**
 * Read every text file git tracks, and every untracked file it does not
 * ignore, so that a new file is covered before it is staged.
 *
 * Throws when git fails or lists nothing: a guard that read no files must not
 * report success.
 */
export async function loadFiles(rootDir: string): Promise<RepositoryFile[]> {
	const listing = Bun.spawnSync(
		["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
		{ cwd: rootDir },
	);
	if (!listing.success) {
		throw new Error(
			`git ls-files failed in ${rootDir}: ${listing.stderr.toString().trim()}`,
		);
	}
	// A file with a merge conflict is listed once per side, hence the Set.
	const paths = new Set(listing.stdout.toString().split("\0").filter(Boolean));
	if (paths.size === 0) {
		throw new Error(`git ls-files listed no files in ${rootDir}.`);
	}

	const files: RepositoryFile[] = [];
	for (const file of paths) {
		if (EXCLUDED.some((pattern) => pattern.test(file))) continue;
		const path = join(rootDir, file);
		// A tracked file deleted from disk is still listed.
		if (!(await Bun.file(path).exists())) continue;
		const content = await readFile(path);
		// A NUL byte marks a binary file, as it does for git.
		if (content.includes(0)) continue;
		files.push({ file, text: content.toString("utf8") });
	}
	return files;
}

// -------------------------------------------------------------------
// Reporting
// -------------------------------------------------------------------

/**
 * Human-readable report. It names the host but never quotes the line: CI logs
 * are public, and the rest of the address may name a private discussion.
 */
export function formatPrivateLinks(links: readonly PrivateLink[]): string {
	const lines: string[] = [];
	const one = links.length === 1;
	lines.push(
		`✗ ${links.length} line${one ? "" : "s"} link${one ? "s" : ""} to a private host.`,
	);
	lines.push("");
	for (const { file, line, host } of links) {
		lines.push(`  ${file}:${line} (${host})`);
	}
	lines.push("");
	lines.push("Readers of this repository cannot open these pages. Give the");
	lines.push("reason in words instead, or link to a public issue.");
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
				"Usage: bun scripts/check-private-links.ts",
				"",
				"Fails when a tracked file, or an untracked file git does not ignore,",
				"links to a host in PRIVATE_HOSTS. Changelogs and binary files are not",
				"read.",
				"",
				"Exit codes: 0 = no file links to a private host, 1 = at least one",
				"does, or the files could not be listed.",
			].join("\n"),
		);
		return 0;
	}

	const rootDir = await findRepoRoot(resolve(import.meta.dir, ".."));
	const files = await loadFiles(rootDir);
	const links = findPrivateLinks(files);

	if (links.length === 0) {
		console.log(`✓ ${files.length} files: none links to a private host.`);
		return 0;
	}

	console.error(formatPrivateLinks(links));
	return 1;
}

// Only run the CLI when invoked directly, so the test can import the module.
if (import.meta.main) {
	process.exit(await main());
}
