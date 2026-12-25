// Ported from @canonical/react-ds-app SideNavigation CollapseToggle

import { render } from "@canonical/svelte-ssr-test";
import { describe, expect, it } from "vitest";
import CollapseToggle from "./CollapseToggle.svelte";

describe("CollapseToggle SSR", () => {
  it("renders without throwing", () => {
    const page = render(CollapseToggle, { props: { expanded: true } });
    expect(page.container.innerHTML).toContain("ds collapse-toggle");
    expect(page.container.innerHTML).toContain('aria-expanded="true"');
  });

  it("renders the tooltip text as a hidden description", () => {
    const page = render(CollapseToggle, { props: { expanded: false } });
    const target = page.container.querySelector(".target") as HTMLElement;
    const description = page.document.getElementById(
      target.getAttribute("aria-describedby") ?? "",
    );
    expect(description?.hidden).toBe(true);
    expect(description?.textContent).toBe("Expand");
  });

  it("describes the button itself with the hidden description", () => {
    const page = render(CollapseToggle, { props: { expanded: false } });
    const button = page.container.querySelector("button") as HTMLElement;
    const description = page.document.getElementById(
      button.getAttribute("aria-describedby") ?? "",
    );
    expect(description?.hidden).toBe(true);
    expect(description?.textContent).toBe("Expand");
  });

  it("keeps the caller's own description before the hidden one", () => {
    const page = render(CollapseToggle, {
      props: { "aria-describedby": "own-description" },
    });
    const button = page.container.querySelector("button") as HTMLElement;
    const target = page.container.querySelector(".target") as HTMLElement;
    expect(button.getAttribute("aria-describedby")).toBe(
      `own-description ${target.getAttribute("aria-describedby")}`,
    );
  });
});
