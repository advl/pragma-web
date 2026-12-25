import { render } from "@canonical/svelte-ssr-test";
import { describe, expect, it } from "vitest";
import Field from "../../lib/pattern/Field/Field.svelte";
import { goldenCases } from "../fixtures.goldenCases.js";
import { reactGolden } from "../fixtures.reactGolden.js";
import normalizeMarkup from "../normalizeMarkup.js";

/** React prop names that Svelte spells as the native attribute. */
const SVELTE_PROP_NAMES: Record<string, string> = {
  autoComplete: "autocomplete",
};

/** Maps a golden case to the props of the Svelte Field. */
function createSvelteProps(key: string) {
  const { props, error, value } = goldenCases[key];
  return Object.fromEntries([
    ...Object.entries(props).map(([name, propValue]) => [
      SVELTE_PROP_NAMES[name] ?? name,
      propValue,
    ]),
    ...(error ? [["error", error]] : []),
    ...(value === undefined ? [] : [["value", value]]),
  ]);
}

/**
 * The documented differences from React, applied to React's markup. All are in
 * the combobox, whose ARIA React draws only once scripts run and Svelte draws
 * on the server too:
 *
 * - the input: `role="combobox"`, `autocomplete="off"`,
 *   `aria-autocomplete="list"`, `aria-expanded="false"`, `aria-controls` with
 *   the list's id, and an empty `aria-activedescendant`;
 * - the list: its id, `role="listbox"` and, when several options can be
 *   chosen, `aria-multiselectable="true"`;
 * - each option: its id, `role="option"` and `aria-selected`, true for the
 *   case's value;
 * - the status: React keeps an empty `role="status"` element that later
 *   announces the number of matches; Svelte has none.
 */
function applyDifferences(root: Element, key: string) {
  const entry = root.querySelector(".combobox-input .entry");
  const list = root.querySelector(".combobox-popover .list");
  if (!entry || !list) return;
  const { props, value } = goldenCases[key];
  const listId = "list";

  entry.setAttribute("role", "combobox");
  entry.setAttribute("autocomplete", "off");
  entry.setAttribute("aria-autocomplete", "list");
  entry.setAttribute("aria-expanded", "false");
  entry.setAttribute("aria-controls", listId);
  entry.setAttribute("aria-activedescendant", "");

  list.setAttribute("id", listId);
  list.setAttribute("role", "listbox");
  if (props.multiple) list.setAttribute("aria-multiselectable", "true");

  const options = props.options as { value: string }[];
  const selectedValues = [value].flat();
  for (const [index, element] of list.querySelectorAll(".option").entries()) {
    const option = options[index].value;
    element.setAttribute("id", `${listId}-option-${option}`);
    element.setAttribute("role", "option");
    element.setAttribute(
      "aria-selected",
      String(selectedValues.includes(option)),
    );
  }

  root.querySelector(".combobox-input > .status:empty")?.remove();
}

const caseKeys = Object.keys(goldenCases);

describe("React markup parity", () => {
  const { window } = render(Field, {
    props: { inputType: "text", name: "probe" },
  });

  it.each(caseKeys)("renders the %s markup", (key) => {
    const svelte = render(Field, {
      // biome-ignore lint/suspicious/noExplicitAny: golden props are data
      props: createSvelteProps(key) as any,
    });
    const react = window.document.createElement("div");
    react.innerHTML = reactGolden[key];
    applyDifferences(react, key);
    expect(normalizeMarkup(svelte.container)).toBe(normalizeMarkup(react));
  });

  it("covers every shipped input type", () => {
    const covered = new Set(
      Object.values(goldenCases).map(({ props }) => props.inputType),
    );
    expect([...covered].sort()).toEqual(
      [
        "checkbox",
        "choices",
        "color",
        "combobox",
        "date",
        "datetime",
        "email",
        "file",
        "hidden",
        "number",
        "password",
        "phone",
        "range",
        "rating",
        "rich-choices",
        "select",
        "switch",
        "tel",
        "text",
        "textarea",
        "time",
        "url",
      ].sort(),
    );
  });

  it("has a captured React rendering for every case", () => {
    expect(Object.keys(reactGolden).sort()).toEqual(
      Object.keys(goldenCases).sort(),
    );
  });
});
