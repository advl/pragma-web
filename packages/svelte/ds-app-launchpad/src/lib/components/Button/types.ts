import type { ModifierFamily } from "@canonical/ds-types";
import type { Snippet } from "svelte";
import type { ButtonPrimitiveProps } from "../common/ButtonPrimitive/index.js";

export type ButtonProps = ButtonPrimitiveProps & {
  iconLeft?: Snippet;
  iconRight?: Snippet;
  /**
   * Whether the button is in a loading (busy) state. Overlays a Spinner,
   * marks the button `aria-disabled` and blocks activation, so the action
   * cannot be triggered again while it is in flight. The button stays
   * focusable. A button rendered as a link is disabled instead.
   */
  loading?: boolean;
  importance?: ModifierFamily<"importance">;
  anticipation?: ModifierFamily<"anticipation">;
  emphasis?: Extract<ModifierFamily<"emphasis">, "branded">;
  /** The global Density family, and `compact`, which only Launchpad has. */
  density?: ModifierFamily<"density"> | "compact";
};
