import type { Locator } from "@vitest/browser/context";
import type { ComponentProps, Snippet } from "svelte";
import { createRawSnippet } from "svelte";
import { describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import type { RenderResult } from "vitest-browser-svelte";
import { render } from "vitest-browser-svelte";
import Component from "./Button.svelte";

describe("Button component", () => {
  const baseProps = {
    children: createRawSnippet(() => ({
      render: () => `<span>Button</span>`,
    })),
    "data-testid": "button",
  } satisfies ComponentProps<typeof Component>;

  it("renders", async () => {
    const page = await render(Component, { ...baseProps });
    await expect.element(componentLocator(page)).toBeInTheDocument();
    await expect.element(page.getByText("Button")).toBeVisible();
  });

  describe("attributes", () => {
    it.each([
      ["id", "test-id"],
      ["aria-label", "test-aria-label"],
    ])("applies %s", async (attribute, expected) => {
      const page = await render(Component, {
        ...baseProps,
        [attribute]: expected,
      });
      await expect
        .element(componentLocator(page))
        .toHaveAttribute(attribute, expected);
    });

    it("applies classes", async () => {
      const page = await render(Component, {
        ...baseProps,
        class: "test-class",
      });
      await expect.element(componentLocator(page)).toHaveClass("test-class");
      await expect.element(componentLocator(page)).toHaveClass("ds");
      await expect.element(componentLocator(page)).toHaveClass("button");
    });

    it("applies style", async () => {
      const page = await render(Component, {
        ...baseProps,
        style: "color: orange;",
      });
      await expect
        .element(componentLocator(page))
        .toHaveStyle({ color: "orange" });
    });
  });

  describe("rendering", () => {
    it("renders as a button by default", async () => {
      const page = await render(Component, { ...baseProps });
      await expect.element(page.getByRole("button")).toBeInTheDocument();
    });

    it("renders as an anchor when href is provided", async () => {
      const page = await render(Component, {
        ...baseProps,
        href: "https://example.com",
      });
      await expect.element(page.getByRole("link")).toBeInTheDocument();
      await expect
        .element(page.getByRole("link"))
        .toHaveAttribute("href", "https://example.com");
    });

    it("renders with icons", async () => {
      const iconLeft: Snippet = createRawSnippet(() => ({
        render: () => `<span data-testid="icon-left">L</span>`,
      }));
      const iconRight: Snippet = createRawSnippet(() => ({
        render: () => `<span data-testid="icon-right">R</span>`,
      }));
      const page = await render(Component, {
        ...baseProps,
        iconLeft,
        iconRight,
      });
      await expect.element(page.getByTestId("icon-left")).toBeInTheDocument();
      await expect.element(page.getByTestId("icon-right")).toBeInTheDocument();
    });
  });

  describe("modifiers", () => {
    it("applies the default importance class", async () => {
      const page = await render(Component, { ...baseProps });
      await expect.element(componentLocator(page)).toHaveClass("secondary");
    });

    it("applies importance class", async () => {
      const page = await render(Component, {
        ...baseProps,
        importance: "primary",
      });
      await expect.element(componentLocator(page)).toHaveClass("primary");
    });

    it("applies anticipation class", async () => {
      const page = await render(Component, {
        ...baseProps,
        anticipation: "destructive",
      });
      await expect.element(componentLocator(page)).toHaveClass("destructive");
    });

    it("applies emphasis class", async () => {
      const page = await render(Component, {
        ...baseProps,
        emphasis: "branded",
      });
      await expect.element(componentLocator(page)).toHaveClass("branded");
    });

    it("applies density class", async () => {
      const page = await render(Component, {
        ...baseProps,
        density: "dense",
      });
      await expect.element(componentLocator(page)).toHaveClass("dense");
    });
  });

  describe("disabled state", () => {
    it("disables the button when disabled", async () => {
      const page = await render(Component, {
        ...baseProps,
        disabled: true,
      });
      await expect.element(page.getByRole("button")).toBeDisabled();
      await expect
        .element(componentLocator(page))
        .toHaveClass("explicit-disabled");
    });

    it("marks the button aria-disabled, not natively disabled, when loading", async () => {
      const page = await render(Component, {
        ...baseProps,
        loading: true,
      });
      await expect
        .element(componentLocator(page))
        .toHaveAttribute("aria-disabled", "true");
      await expect
        .element(componentLocator(page))
        .toHaveProperty("disabled", false);
      await expect.element(componentLocator(page)).toHaveClass("loading");
    });

    it("stays natively disabled when loading and disabled", async () => {
      const page = await render(Component, {
        ...baseProps,
        loading: true,
        disabled: true,
      });
      await expect
        .element(componentLocator(page))
        .toHaveProperty("disabled", true);
      await expect
        .element(componentLocator(page))
        .not.toHaveAttribute("aria-disabled");
    });

    it.each(["loading", "disabled"])(
      "disables the link when %s",
      async (state) => {
        const page = await render(Component, {
          ...baseProps,
          href: "https://example.com",
          [state]: true,
        });
        await expect
          .element(componentLocator(page))
          .toHaveAttribute("aria-disabled", "true");
        await expect
          .element(componentLocator(page))
          .not.toHaveAttribute("href");
      },
    );

    it("does not apply explicit-disabled class when loading", async () => {
      const page = await render(Component, {
        ...baseProps,
        loading: true,
      });
      await expect
        .element(componentLocator(page))
        .not.toHaveClass("explicit-disabled");
    });
  });

  describe("interactions", () => {
    it("handles click events", async () => {
      const onclick = vi.fn();
      const page = await render(Component, { ...baseProps, onclick });
      await page.getByRole("button").click();
      expect(onclick).toHaveBeenCalled();
    });

    it("keeps focus and ignores a second press while loading", async () => {
      const onclick = vi.fn();
      const page = await render(Component, { ...baseProps, onclick });
      const button = componentLocator(page).element() as HTMLButtonElement;
      button.focus();
      await userEvent.keyboard("{Enter}");
      expect(onclick).toHaveBeenCalledTimes(1);

      await page.rerender({ loading: true });
      await userEvent.keyboard("{Enter}");
      await userEvent.keyboard("{Space}");
      // Read after the key presses: a browser can drop the focus of a disabled
      // button some time after the attribute is set.
      expect(document.activeElement).toBe(button);
      expect(onclick).toHaveBeenCalledTimes(1);

      await page.rerender({ loading: false });
      await userEvent.keyboard("{Enter}");
      expect(onclick).toHaveBeenCalledTimes(2);
    });

    it("does not submit its form while loading", async () => {
      const onsubmit = vi.fn((event: SubmitEvent) => event.preventDefault());
      const form = document.createElement("form");
      form.addEventListener("submit", onsubmit);
      document.body.append(form);
      const page = await render(Component, {
        target: form,
        props: { ...baseProps, type: "submit", loading: true },
      });
      const button = componentLocator(page).element() as HTMLButtonElement;
      button.click();
      expect(onsubmit).not.toHaveBeenCalled();

      await page.rerender({ loading: false });
      button.click();
      expect(onsubmit).toHaveBeenCalledOnce();
      form.remove();
    });

    it("submits its form once when the press itself starts loading", async () => {
      const onsubmit = vi.fn((event: SubmitEvent) => event.preventDefault());
      const form = document.createElement("form");
      form.addEventListener("submit", onsubmit);
      document.body.append(form);
      const page = await render(Component, {
        target: form,
        props: {
          ...baseProps,
          onclick: () => void page.rerender({ loading: true }),
        },
      });
      const button = componentLocator(page);
      // Real presses: `element.click()` would submit before Svelte re-renders.
      await userEvent.click(button);
      await expect.element(button).toHaveClass("loading");
      expect(onsubmit).toHaveBeenCalledOnce();

      await userEvent.keyboard("{Enter}");
      expect(onsubmit).toHaveBeenCalledOnce();
      form.remove();
    });
  });
});

function componentLocator(page: RenderResult<typeof Component>): Locator {
  return page.getByTestId("button");
}
