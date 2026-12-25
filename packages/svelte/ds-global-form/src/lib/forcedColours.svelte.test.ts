import "@canonical/styles/tokens.css";
import "@canonical/styles/elements.css";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
} from "vitest";
import { commands, page, server, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "./index.css";
import { Choices } from "./component/ChoicesField/index.js";
import { RichChoices } from "./component/RichChoicesField/index.js";
import { CheckboxInput } from "./subcomponent/CheckboxInput/index.js";
import { RadioInput } from "./subcomponent/RadioInput/index.js";
import { SelectInput } from "./subcomponent/SelectInput/index.js";
import { SwitchInput } from "./subcomponent/SwitchInput/index.js";

/** What a picture needs of a rendered control. */
type RenderedControl = {
  container: HTMLElement;
  unmount: () => Promise<void>;
};

/** Renders a control in one state. */
type RenderControl = () => PromiseLike<RenderedControl>;

const options = [
  { value: "a", label: "A" },
  { value: "b", label: "B" },
];
const group = { name: "group", options, isMultiple: true };

/** Reaches the control with the keyboard. */
async function focusByTab(container: HTMLElement): Promise<void> {
  await userEvent.tab();
  expect(container.contains(document.activeElement)).toBe(true);
}

/**
 * Pictures a control, with room around it for an outline, and removes it.
 * `act` puts the rendered control in the state to picture.
 */
async function takePicture(
  renderControl: RenderControl,
  act?: (container: HTMLElement) => Promise<void>,
): Promise<string> {
  const { container, unmount } = await renderControl();
  container.style.padding = "16px";
  await act?.(container);
  const picture = await page.screenshot({ element: container, save: false });
  await unmount();
  return picture;
}

// Forced colours are a matter of what is painted: the computed style keeps
// the colours and shadows that the browser then replaces or drops, so these
// tests compare pictures. Playwright does not emulate forced colours alike in
// the three engines, so they run in Chromium only.
describe.runIf(server.browser === "chromium")("in forced colours", () => {
  beforeEach(async () => {
    await commands.emulateMedia({
      forcedColors: "active",
      reducedMotion: "reduce",
    });
    expect(matchMedia("(forced-colors: active)").matches).toBe(true);
  });

  // The emulation outlives a test and applies to every test file sharing the
  // page, so restore Playwright's defaults.
  afterEach(() =>
    commands.emulateMedia({
      forcedColors: "none",
      reducedMotion: "no-preference",
    }),
  );

  it.each<[string, RenderControl, RenderControl]>([
    [
      "a checkbox off from on",
      () => render(CheckboxInput, {}),
      () => render(CheckboxInput, { checked: true }),
    ],
    [
      "a checkbox on from mixed",
      () => render(CheckboxInput, { checked: true }),
      () => render(CheckboxInput, { indeterminate: true }),
    ],
    [
      "a disabled checkbox off from on",
      () => render(CheckboxInput, { disabled: true }),
      () => render(CheckboxInput, { disabled: true, checked: true }),
    ],
    [
      "a checkbox enabled from disabled",
      () => render(CheckboxInput, {}),
      () => render(CheckboxInput, { disabled: true }),
    ],
    [
      "a radio off from on",
      () => render(RadioInput, {}),
      () => render(RadioInput, { checked: true }),
    ],
    [
      "a radio enabled from disabled",
      () => render(RadioInput, {}),
      () => render(RadioInput, { disabled: true }),
    ],
    [
      "a switch off from on",
      () => render(SwitchInput, {}),
      () => render(SwitchInput, { checked: true }),
    ],
    [
      "a disabled switch off from on",
      () => render(SwitchInput, { disabled: true }),
      () => render(SwitchInput, { disabled: true, checked: true }),
    ],
    [
      "a switch enabled from disabled",
      () => render(SwitchInput, {}),
      () => render(SwitchInput, { disabled: true }),
    ],
    [
      "a checkbox group's option off from on",
      () => render(Choices, { ...group, value: [] }),
      () => render(Choices, { ...group, value: ["a"] }),
    ],
    [
      "a rich choice card off from on",
      () => render(RichChoices, { ...group, value: [] }),
      () => render(RichChoices, { ...group, value: ["a"] }),
    ],
    [
      "a disabled rich choice card off from on",
      () => render(RichChoices, { ...group, disabled: true, value: [] }),
      () => render(RichChoices, { ...group, disabled: true, value: ["a"] }),
    ],
    [
      "a rich choice card that is off enabled from disabled",
      () => render(RichChoices, { ...group, value: [] }),
      () => render(RichChoices, { ...group, disabled: true, value: [] }),
    ],
    [
      "a rich choice card that is on enabled from disabled",
      () => render(RichChoices, { ...group, value: ["a"] }),
      () => render(RichChoices, { ...group, disabled: true, value: ["a"] }),
    ],
  ])("tells %s", async (_, renderOne, renderOther) => {
    const picture = await takePicture(renderOne);
    expect(
      (await takePicture(renderOne)) === picture,
      "the same state looks the same twice",
    ).toBe(true);
    expect(
      (await takePicture(renderOther)) === picture,
      "the two states look the same",
    ).toBe(false);
  });

  it("keeps the look of a switch that is on under the pointer", async () => {
    // The pointer stays where it is for the tests that follow.
    onTestFinished(() => userEvent.unhover(document.body));
    const renderSwitch = () => render(SwitchInput, { checked: true });
    const hover = (container: HTMLElement) =>
      userEvent.hover(page.elementLocator(container).getByRole("switch"));
    expect(
      (await takePicture(renderSwitch, hover)) ===
        (await takePicture(renderSwitch)),
      "hovered and at rest look the same",
    ).toBe(true);
  });

  it.each<[string, RenderControl]>([
    ["a checkbox that is on", () => render(CheckboxInput, { checked: true })],
    ["a radio", () => render(RadioInput, {})],
    ["a switch", () => render(SwitchInput, {})],
    ["a select", () => render(SelectInput, { options })],
    [
      "a checkbox group's option that is on",
      () => render(Choices, { ...group, value: ["a"] }),
    ],
    [
      "a rich choice card that is off",
      () => render(RichChoices, { ...group, value: [] }),
    ],
    [
      "a rich choice card that is on",
      () => render(RichChoices, { ...group, value: ["a"] }),
    ],
  ])("shows keyboard focus on %s", async (_, renderControl) => {
    const picture = await takePicture(renderControl);
    expect(
      (await takePicture(renderControl)) === picture,
      "the same state looks the same twice",
    ).toBe(true);
    expect(
      (await takePicture(renderControl, focusByTab)) === picture,
      "focused and unfocused look the same",
    ).toBe(false);
  });
});
