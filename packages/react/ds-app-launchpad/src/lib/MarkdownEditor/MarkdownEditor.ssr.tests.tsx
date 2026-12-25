import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import MarkdownEditor from "./MarkdownEditor.js";

describe("MarkdownEditor (SSR)", () => {
  it("renders the toolbar with its buttons", () => {
    const html = renderToString(<MarkdownEditor />);

    expect(html).toContain('role="toolbar"');
    expect(html).toContain('data-tooltip-content="Bold (^ B)"');
  });

  it("leaves the toolbar out when hideToolbar is true", () => {
    const html = renderToString(<MarkdownEditor hideToolbar />);

    expect(html).not.toContain('role="toolbar"');
  });
});
