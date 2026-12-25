import { describe, expect, it } from "vitest";
import parseGitDiff from "./parseGitDiff.js";

const sqlDiff = `diff --git a/query.sql b/query.sql
index 5ba2948..452fbef 100644
--- a/query.sql
+++ b/query.sql
@@ -1,4 +1,4 @@
 SELECT 1;
--- drop the old rows
+++ counter
 DELETE FROM t;
-SELECT 2;
+SELECT 3;
diff --git a/notes.txt b/notes.txt
new file mode 100644
index 0000000..8ba3a16
--- /dev/null
+++ b/notes.txt
@@ -0,0 +1 @@
+first note`;

describe("parseGitDiff", () => {
  it("keeps changed lines whose content starts with two dashes or two pluses", () => {
    const [file] = parseGitDiff(sqlDiff);

    expect(file.hunks[0].lines).toEqual([
      { type: "context", content: "SELECT 1;" },
      { type: "remove", content: "-- drop the old rows" },
      { type: "add", content: "++ counter" },
      { type: "context", content: "DELETE FROM t;" },
      { type: "remove", content: "SELECT 2;" },
      { type: "add", content: "SELECT 3;" },
    ]);
    expect(file.hunks[0].positions.diff).toEqual({ start: 6, end: 12 });
  });

  it("does not read the file change state from the content of a hunk", () => {
    const [file] = parseGitDiff(`diff --git a/query.sql b/query.sql
index 5ba2948..452fbef 100644
--- a/query.sql
+++ b/query.sql
@@ -1,2 +1 @@
 SELECT 1;
--- copy to /dev/null`);

    expect(file.fileChangeState).toBe("modified");
  });

  it("reads the file headers of every file, not as changed lines", () => {
    const files = parseGitDiff(sqlDiff);

    expect(files.map((file) => file.fileChangeState)).toEqual([
      "modified",
      "added",
    ]);
    expect(files[1].hunks[0].lines).toEqual([
      { type: "add", content: "first note" },
    ]);
  });
});
