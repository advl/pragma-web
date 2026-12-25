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

/** The state of a control that a reader has to see. */
type ControlState = {
  value: "off" | "on" | "mixed";
  isDisabled: boolean;
  isFocused: boolean;
};

/** A picture of a control in one state, hovered or not. */
type StatePicture = ControlState & { isHovered: boolean; pixels: ImageData };

const options = [
  { value: "a", label: "A" },
  { value: "b", label: "B" },
];

/** The props of a group whose first option is on or off, for several choices. */
const readGroupProps = ({ value, isDisabled }: ControlState) => ({
  name: "group",
  options,
  isMultiple: true,
  disabled: isDisabled,
  value: value === "on" ? ["a"] : [],
});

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

/** Reads the pixels of a picture. */
async function readPixels(picture: string): Promise<ImageData> {
  const image = new Image();
  image.src = `data:image/png;base64,${picture}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("no 2d context to read a picture with");
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

/** Whether two colours, each at an offset in its picture, are clearly apart. */
const isApart = (
  one: ImageData,
  oneOffset: number,
  other: ImageData,
  otherOffset: number,
): boolean =>
  [0, 1, 2].some(
    (channel) =>
      Math.abs(
        one.data[oneOffset + channel] - other.data[otherOffset + channel],
      ) > 64,
  );

/** Counts the pixels whose colour is clearly apart in two pictures. */
function countRecoloured(one: ImageData, other: ImageData): number {
  let count = 0;
  for (let offset = 0; offset < one.data.length; offset += 4) {
    if (isApart(one, offset, other, offset)) count += 1;
  }
  return count;
}

/**
 * Counts the pixels that one picture draws and the other leaves as page
 * background, whose colour is that of the first pixel.
 */
function countRedrawn(one: ImageData, other: ImageData): number {
  let count = 0;
  for (let offset = 0; offset < one.data.length; offset += 4) {
    if (isApart(one, offset, one, 0) !== isApart(other, offset, other, 0)) {
      count += 1;
    }
  }
  return count;
}

/** Fewer pixels than this are taken for smoothed edges, not for a cue. */
const cuePixelCount = 16;

/** Names a picture in a failure. */
const describePicture = ({
  value,
  isDisabled,
  isFocused,
  isHovered,
}: StatePicture): string =>
  [
    value,
    isDisabled && "disabled",
    isFocused && "focused",
    isHovered && "hovered",
  ]
    .filter(Boolean)
    .join(" ");

/**
 * Lists the pairs of pictures that show different states and look alike.
 * Value and focus must change what is drawn, because a reader's palette may
 * hold colours that are hard to tell apart. Disabling alone may only recolour:
 * the palette has a colour for disabled text.
 */
function listLookalikes(pictures: StatePicture[]): string[] {
  return pictures.flatMap((one, index) =>
    pictures.slice(index + 1).flatMap((other) => {
      const isRedrawn =
        one.value !== other.value || one.isFocused !== other.isFocused;
      if (!isRedrawn && one.isDisabled === other.isDisabled) return [];
      const count = (isRedrawn ? countRedrawn : countRecoloured)(
        one.pixels,
        other.pixels,
      );
      return count < cuePixelCount
        ? [`${describePicture(one)} / ${describePicture(other)}: ${count}px`]
        : [];
    }),
  );
}

// Two states have to look different, and the browser's own checkbox and radio
// draw theirs where no computed style shows it, so these tests compare
// pictures. Playwright does not emulate forced colours alike in the three
// engines, so they run in Chromium only.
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

  it.each<
    [
      string,
      ControlState["value"][],
      string,
      (state: ControlState) => ReturnType<RenderControl>,
    ]
  >([
    [
      "checkbox",
      ["off", "on", "mixed"],
      "input",
      ({ value, isDisabled }) =>
        render(CheckboxInput, {
          checked: value === "on",
          indeterminate: value === "mixed",
          disabled: isDisabled,
        }),
    ],
    [
      "radio",
      ["off", "on"],
      "input",
      ({ value, isDisabled }) =>
        render(RadioInput, { checked: value === "on", disabled: isDisabled }),
    ],
    [
      "switch",
      ["off", "on"],
      "input",
      ({ value, isDisabled }) =>
        render(SwitchInput, { checked: value === "on", disabled: isDisabled }),
    ],
    [
      "checkbox group's option",
      ["off", "on"],
      "input",
      (state) => render(Choices, readGroupProps(state)),
    ],
    [
      "rich choice card that is a checkbox",
      ["off", "on"],
      "label",
      (state) => render(RichChoices, readGroupProps(state)),
    ],
    [
      "rich choice card that is a radio",
      ["off", "on"],
      "label",
      (state) =>
        render(RichChoices, {
          ...readGroupProps(state),
          isMultiple: false,
          value: state.value === "on" ? "a" : undefined,
        }),
    ],
  ])(
    "tells every state of a %s from every other, hovered or not",
    { timeout: 60_000 },
    async (_, values, surface, renderControl) => {
      // The pointer stays where it is for the tests that follow.
      onTestFinished(() => userEvent.unhover(document.body));
      const pictures: StatePicture[] = [];
      // A disabled control takes no focus.
      const conditions = [
        { isDisabled: false, isFocused: false },
        { isDisabled: false, isFocused: true },
        { isDisabled: true, isFocused: false },
      ];
      for (const isHovered of [false, true]) {
        for (const value of values) {
          for (const condition of conditions) {
            const state = { value, ...condition };
            const picture = await takePicture(
              () => renderControl(state),
              async (container) => {
                const target = container.querySelector(surface);
                if (!target) throw new Error(`no ${surface} was rendered`);
                if (state.isFocused) await focusByTab(container);
                await (isHovered
                  ? userEvent.hover(target)
                  : userEvent.unhover(target));
                expect(target.matches(":hover")).toBe(isHovered);
              },
            );
            pictures.push({
              ...state,
              isHovered,
              pixels: await readPixels(picture),
            });
          }
        }
      }
      expect(listLookalikes(pictures)).toEqual([]);
    },
  );

  it("keeps the look of a switch that is on under the pointer", async () => {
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

  it("shows keyboard focus on a select", async () => {
    const renderSelect = () => render(SelectInput, { options });
    expect(
      countRedrawn(
        await readPixels(await takePicture(renderSelect)),
        await readPixels(await takePicture(renderSelect, focusByTab)),
      ),
    ).toBeGreaterThanOrEqual(cuePixelCount);
  });
});
