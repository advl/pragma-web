import { act } from "@testing-library/react";
import type { ReactElement } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import MarkdownEditor from "./MarkdownEditor.js";

/**
 * Render as a server does. jsdom defines `window`, so code that asks for it
 * would otherwise take the browser's path and hide a hydration mismatch.
 */
const renderOnServer = (ui: ReactElement): string => {
  vi.stubGlobal("window", undefined);
  try {
    return renderToString(ui);
  } finally {
    vi.unstubAllGlobals();
  }
};

describe("MarkdownEditor (hydration)", () => {
  const container = document.createElement("div");
  let root: Root | undefined;

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it("keeps the server's toolbar and shows a Mac's shortcuts once hydrated", () => {
    container.innerHTML = renderOnServer(<MarkdownEditor />);
    document.body.appendChild(container);
    const toolbar = container.querySelector('[role="toolbar"]');
    const bold = container.querySelector('[aria-label="Bold"]');
    expect(bold?.getAttribute("data-tooltip-content")).toBe("Bold (^ B)");

    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    const onRecoverableError = vi.fn();
    act(() => {
      root = hydrateRoot(container, <MarkdownEditor />, { onRecoverableError });
    });

    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(container.querySelector('[role="toolbar"]')).toBe(toolbar);
    expect(bold?.getAttribute("data-tooltip-content")).toBe("Bold (⌘ B)");
  });
});
