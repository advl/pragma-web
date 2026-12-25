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
 * Adds attributes that only Svelte draws on the server to an element of
 * React's markup. Fails when React draws one itself: the difference is then
 * gone or has changed, and overwriting React's value would hide that.
 */
function addMissingAttributes(
  element: Element,
  attributes: Record<string, string>,
) {
  for (const [name, value] of Object.entries(attributes)) {
    expect(
      element.getAttribute(name),
      `React now draws ${name} on .${element.classList[0]}: update the documented differences`,
    ).toBeNull();
    element.setAttribute(name, value);
  }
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
 *
 * Each difference is checked before it is applied, so one that React no longer
 * has fails the test.
 */
function applyDifferences(root: Element, key: string) {
  const entry = root.querySelector(".combobox-input .entry");
  const list = root.querySelector(".combobox-popover .list");
  if (!entry || !list) return;
  const { props, value } = goldenCases[key];
  const listId = "list";

  addMissingAttributes(entry, {
    role: "combobox",
    autocomplete: "off",
    "aria-autocomplete": "list",
    "aria-expanded": "false",
    "aria-controls": listId,
    "aria-activedescendant": "",
  });
  addMissingAttributes(list, {
    id: listId,
    role: "listbox",
    ...(props.multiple ? { "aria-multiselectable": "true" } : {}),
  });

  const options = props.options as { value: string }[];
  const selectedValues = [value].flat();
  for (const [index, element] of list.querySelectorAll(".option").entries()) {
    const option = options[index].value;
    addMissingAttributes(element, {
      id: `${listId}-option-${option}`,
      role: "option",
      "aria-selected": String(selectedValues.includes(option)),
    });
  }

  const status = root.querySelector(
    '.combobox-input > .status[role="status"]:empty',
  );
  expect(
    status,
    "React no longer draws the empty status element: update the documented differences",
  ).not.toBeNull();
  status?.remove();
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
