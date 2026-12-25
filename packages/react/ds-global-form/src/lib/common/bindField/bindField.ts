import { type ComponentType, createElement, type FC, useRef } from "react";
import {
  get,
  type RegisterOptions,
  useController,
  useFormContext,
  useWatch,
} from "react-hook-form";
import type { BindFieldOptions, BindMode, FieldBindingProps } from "./types.js";

/**
 * The props that make React render a native input's starting value, so that the
 * server HTML carries it. There are none when the form has no value to start
 * from, or when the caller controls the input.
 */
const getStartProps = (
  start: unknown,
  props: Record<string, unknown>,
  isCheckable: boolean | undefined,
): { defaultValue?: unknown; defaultChecked?: boolean } => {
  // A blank number field holds NaN, which React warns about in an attribute.
  if (start === undefined || Number.isNaN(start)) return {};
  if (!isCheckable) {
    return props.value === undefined ? { defaultValue: start } : {};
  }
  // Unlike a `defaultValue`, a `defaultChecked` of the caller wins over the form.
  if (props.checked !== undefined || props.defaultChecked !== undefined) {
    return {};
  }
  // As react-hook-form ticks a box: an array holds the values of the ticked
  // boxes that share the name, and a box with no `value` has the value "on".
  return {
    defaultChecked: Array.isArray(start)
      ? start.includes(String(props.value ?? "on"))
      : !!start,
  };
};

const isSelect = (
  node: HTMLInputElement | HTMLSelectElement,
): node is HTMLSelectElement => node.tagName === "SELECT";

/**
 * Fixes what an input shows before React rewrites its starting value: an input
 * that nothing has written to since it mounted, or since a native reset, would
 * otherwise show the new one, which the form may not hold.
 */
const keepShownValue = (
  input: HTMLInputElement,
  isCheckable: boolean | undefined,
): void => {
  // biome-ignore lint/correctness/noSelfAssign: assigning detaches the shown state from the attribute.
  if (isCheckable) input.checked = input.checked;
  // Half-typed input, such as "-" in a number field, reads as an empty value.
  // biome-ignore lint/correctness/noSelfAssign: as above.
  else if (!input.validity.badInput) input.value = input.value;
};

/**
 * Marks the options that a native reset selects. React does so only when the
 * select mounts, so later starting values or options would leave them behind.
 * The current selection stays.
 */
const markStartOptions = (select: HTMLSelectElement, start: unknown): void => {
  const starts = [start ?? []].flat().map(String);
  const options = [...select.options];
  const isStart = (option: HTMLOptionElement) => starts.includes(option.value);
  if (options.every((option) => option.defaultSelected === isStart(option))) {
    return;
  }
  const { selectedIndex } = select;
  const selected = options.map((option) => option.selected);
  for (const option of options) option.defaultSelected = isStart(option);
  if (select.multiple) {
    options.forEach((option, index) => {
      option.selected = selected[index];
    });
  } else {
    select.selectedIndex = selectedIndex;
  }
};

/**
 * Adapts a presentational input (which knows nothing about react-hook-form)
 * into the field tier by performing the RHF binding. It consumes the
 * `name`/`registerProps` (and aria) props that `Wrapper` already injects, so it
 * does not re-run `useFieldWrapper`.
 *
 * - `native` — spreads `register(name, registerProps)` onto the input
 *   (uncontrolled; preserves RHF's native-input performance path), with the
 *   form's starting value as `defaultValue`/`defaultChecked`.
 * - `controlled` — lifts `useController` out of the leaf and passes
 *   `value`/`onChange`/`onBlur`/`ref`.
 *
 * The binding mode is resolved once at factory time, so each returned component
 * calls its hooks unconditionally.
 *
 * @note Authored with `React.createElement` (no JSX) so this is a plain `.ts`
 * module; behaviour is identical to the JSX form.
 */
export default function bindField<P extends FieldBindingProps>(
  // biome-ignore lint/suspicious/noExplicitAny: presentational prop shapes vary per input
  Presentational: ComponentType<any>,
  mode: BindMode,
  options: BindFieldOptions = {},
): FC<P> {
  const label =
    (Presentational as { displayName?: string }).displayName ||
    Presentational.name ||
    "Input";

  // Merge the field's `additionalRegisterProps` UNDER the consumer's
  // registerProps (consumer always wins). `additionalRegisterProps` may be a
  // static object or a function of the component's own props; resolve it per
  // render against `props`. Cast once: RHF's RegisterOptions is a discriminated
  // union (e.g. `valueAsNumber` excludes `pattern`), which an object spread
  // cannot satisfy structurally even though the merged value is valid at runtime.
  const mergeRegister = (
    registerProps: RegisterOptions | undefined,
    props: Record<string, unknown>,
  ): RegisterOptions => {
    const extra =
      typeof options.additionalRegisterProps === "function"
        ? options.additionalRegisterProps(props)
        : options.additionalRegisterProps;
    return { ...extra, ...registerProps } as RegisterOptions;
  };

  let Bound: FC<P>;

  if (mode === "controlled") {
    Bound = ({ name, registerProps, ...rest }: P) => {
      const { field } = useController({
        name,
        rules: mergeRegister(registerProps, rest),
        ...(options.defaultValue !== undefined
          ? { defaultValue: options.defaultValue }
          : {}),
      });
      return createElement(Presentational, {
        ...rest,
        name,
        value: field.value,
        onChange: field.onChange,
        onBlur: field.onBlur,
        ref: field.ref,
      });
    };
  } else if (options.injectValue) {
    Bound = ({ name, registerProps, ...rest }: P) => {
      const { register } = useFormContext();
      const value = useWatch({ name });
      return createElement(Presentational, {
        ...rest,
        value,
        ...register(name, mergeRegister(registerProps, rest)),
      });
    };
  } else {
    Bound = ({ name, registerProps, ...rest }: P) => {
      const { register, control } = useFormContext();
      const inputRef = useRef<HTMLInputElement | HTMLSelectElement | null>(
        null,
      );
      const rules = mergeRegister(registerProps, rest);
      const registered = register(name, rules);
      // A hidden input has no value apart from its `value` attribute, which
      // React writes from `defaultValue` on every render. Once mounted, hand
      // back what the input holds, so that a render leaves it alone.
      // The form's own `_defaultValues`, as in useController: on the server,
      // `formState.defaultValues` lacks a record given as `values`.
      const start =
        inputRef.current?.type === "hidden"
          ? inputRef.current.value
          : get(control._defaultValues, name, rules.value);
      const startProps = getStartProps(start, rest, options.checkable);
      const { checked, defaultChecked }: Record<string, unknown> = rest;
      const isFormBox =
        options.checkable &&
        checked === undefined &&
        defaultChecked === undefined;
      const props: Record<string, unknown> = { ...rest, ...startProps };
      const rendered = startProps.defaultChecked ?? startProps.defaultValue;
      const renderedRef = useRef(rendered);
      if (rendered !== renderedRef.current) {
        renderedRef.current = rendered;
        if (inputRef.current && !isSelect(inputRef.current)) {
          keepShownValue(inputRef.current, options.checkable);
        }
      }
      return createElement(Presentational, {
        ...props,
        ...registered,
        ref: (node: HTMLInputElement | HTMLSelectElement | null) => {
          if (node) inputRef.current = node;
          if (node && isSelect(node)) {
            if (props.value === undefined) {
              markStartOptions(node, props.defaultValue);
            }
            registered.ref(node);
            return;
          }
          if (!node || !isFormBox) {
            // React does not write a changed starting value to a number input
            // that has focus, nor once it loses it.
            const { defaultValue } = startProps;
            if (
              node?.type === "number" &&
              defaultValue != null &&
              node.defaultValue !== String(defaultValue)
            ) {
              node.defaultValue = String(defaultValue);
            }
            registered.ref(node);
            return;
          }
          // Below, a disabled box loses the `defaultChecked` that a native reset
          // may have ticked it by.
          if (node.disabled && node.defaultChecked) keepShownValue(node, true);
          // While a box has `defaultChecked`, RHF reads the box instead of
          // writing the form's value to it, so `reset(values)` would leave it
          // as the user left it. React leaves `defaultChecked` on a box that
          // no longer has a starting value, so clear it there too.
          node.defaultChecked = false;
          registered.ref(node);
          // A native reset ticks the box again. RHF never writes to a disabled
          // box that has `defaultChecked`, so that one goes without.
          if (startProps.defaultChecked && !node.disabled) {
            node.defaultChecked = true;
          }
        },
      });
    };
  }

  Bound.displayName = `bindField(${label})`;
  return Bound;
}
