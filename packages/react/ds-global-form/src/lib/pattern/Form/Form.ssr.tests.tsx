import { act, fireEvent } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import {
  type FieldValues,
  type UseFormProps,
  type UseFormReturn,
  useFieldArray,
  useForm,
  useFormContext,
} from "react-hook-form";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Field } from "../Field/index.js";
import { Form } from "./index.js";

const options = [
  { value: "a", label: "A" },
  { value: "b", label: "B" },
  { value: "c", label: "C" },
];

const defaultValues = {
  text: "Ada",
  email: "ada@example.com",
  url: "https://example.com",
  tel: "5551234",
  textarea: "one\ntwo",
  password: "secret",
  number: 0,
  date: "2026-01-02",
  time: "10:30",
  datetime: "2026-01-02T10:30",
  range: 40,
  hidden: "record-1",
  select: "b",
  multiple: ["a", "c"],
  checkbox: true,
  unticked: false,
  switch: true,
  toppings: ["y"],
  choices: "b",
};

const fields = (
  <>
    <Field inputType="text" name="text" label="Text" />
    <Field inputType="email" name="email" label="Email" />
    <Field inputType="url" name="url" label="URL" />
    <Field inputType="tel" name="tel" label="Tel" />
    <Field inputType="textarea" name="textarea" label="Textarea" />
    <Field inputType="password" name="password" label="Password" />
    <Field inputType="number" name="number" label="Number" />
    <Field inputType="date" name="date" label="Date" />
    <Field inputType="time" name="time" label="Time" />
    <Field inputType="datetime" name="datetime" label="Date and time" />
    <Field inputType="range" name="range" label="Range" min={0} max={100} />
    <Field inputType="hidden" name="hidden" />
    <Field
      inputType="hidden"
      name="registered"
      registerProps={{ value: "from-register" }}
    />
    <Field inputType="select" name="select" label="Select" options={options} />
    <Field
      inputType="select"
      name="multiple"
      label="Multiple"
      options={options}
      multiple
    />
    <Field inputType="checkbox" name="checkbox" label="Checkbox" />
    <Field inputType="checkbox" name="unticked" label="Unticked" />
    <Field inputType="switch" name="switch" label="Switch" />
    <Field inputType="checkbox" name="toppings" label="X" value="x" />
    <Field inputType="checkbox" name="toppings" label="Y" value="y" />
    {/* Bound through useController, which renders its value itself. */}
    <Field
      inputType="choices"
      name="choices"
      label="Choices"
      options={options}
    />
  </>
);

/** What a browser sends for the whole form when it holds `defaultValues`. */
const entries = [
  ["text", "Ada"],
  ["email", "ada@example.com"],
  ["url", "https://example.com"],
  ["tel", "5551234"],
  ["textarea", "one\ntwo"],
  ["password", "secret"],
  ["number", "0"],
  ["date", "2026-01-02"],
  ["time", "10:30"],
  ["datetime", "2026-01-02T10:30"],
  ["range", "40"],
  ["hidden", "record-1"],
  ["registered", "from-register"],
  ["select", "b"],
  ["multiple", "a"],
  ["multiple", "c"],
  ["checkbox", "on"],
  ["switch", "on"],
  ["toppings", "y"],
  ["choices", "b"],
];

let methods: UseFormReturn;

function Host({
  children,
  formProps,
}: {
  children: ReactNode;
  formProps?: UseFormProps<FieldValues>;
}): ReactElement {
  methods = useForm(formProps);
  return (
    <Form methods={methods} onSubmit={() => {}}>
      {children}
    </Form>
  );
}

const renderServer = (ui: ReactElement): HTMLDivElement => {
  const container = document.createElement("div");
  container.innerHTML = renderToString(ui);
  return container;
};

/** The control called `name`; the nth one when several share the name. */
const control = (container: HTMLElement, name: string, nth = 0) =>
  container.querySelectorAll<HTMLInputElement>(`[name="${name}"]`)[nth];

const readEntries = (container: HTMLElement) => [
  ...new FormData(container.querySelector("form") ?? undefined),
];

describe("Form SSR", () => {
  it("writes every starting value into the server HTML", () => {
    const container = renderServer(
      <Host formProps={{ defaultValues }}>{fields}</Host>,
    );
    expect(readEntries(container)).toEqual(entries);
  });

  it("writes the starting values that a form takes from `values`", () => {
    const container = renderServer(
      <Host formProps={{ values: defaultValues }}>{fields}</Host>,
    );
    expect(readEntries(container)).toEqual(entries);
  });

  it("writes nothing for a field with no starting value", () => {
    const container = renderServer(
      <Host>
        <Field inputType="text" name="text" label="Text" />
        <Field inputType="checkbox" name="checkbox" label="Checkbox" />
      </Host>,
    );
    expect(control(container, "text")).not.toHaveAttribute("value");
    expect(control(container, "checkbox")).not.toHaveAttribute("checked");
  });
});

describe("Form hydration", () => {
  let root: Root | undefined;
  const onRecoverableError = vi.fn();
  const consoleError = vi.spyOn(console, "error");

  const hydrate = (ui: ReactElement): HTMLDivElement => {
    const container = renderServer(ui);
    document.body.appendChild(container);
    act(() => {
      root = hydrateRoot(container, ui, { onRecoverableError });
    });
    return container;
  };

  beforeEach(() => {
    onRecoverableError.mockClear();
    consoleError.mockClear();
  });

  afterEach(() => {
    act(() => root?.unmount());
    document.body.replaceChildren();
    // Neither a hydration mismatch nor a React warning, in any case below.
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("keeps the values of the server HTML", () => {
    const container = hydrate(
      <Host formProps={{ defaultValues }}>{fields}</Host>,
    );
    expect(readEntries(container)).toEqual(entries);
    expect(methods.getValues()).toEqual({
      ...defaultValues,
      registered: "from-register",
    });
  });

  it.each([
    ["reset()", () => methods.reset(), true],
    ["reset(values)", () => methods.reset({ ...defaultValues }), true],
    [
      "reset(values) with the boxes off",
      () => methods.reset({ ...defaultValues, checkbox: false, switch: false }),
      false,
    ],
  ])("puts edited fields back on %s", (_, reset, isTicked) => {
    const container = hydrate(
      <Host formProps={{ defaultValues }}>{fields}</Host>,
    );
    fireEvent.click(control(container, "checkbox"));
    fireEvent.click(control(container, "switch"));
    fireEvent.click(control(container, "toppings", 0));
    fireEvent.click(control(container, "toppings", 1));
    fireEvent.change(control(container, "text"), {
      target: { value: "Grace" },
    });
    fireEvent.change(control(container, "select"), { target: { value: "c" } });
    expect(methods.getValues()).toMatchObject({
      checkbox: false,
      switch: false,
      toppings: ["x"],
      text: "Grace",
      select: "c",
    });

    act(reset);

    expect(control(container, "checkbox").checked).toBe(isTicked);
    expect(control(container, "switch").checked).toBe(isTicked);
    expect(control(container, "toppings", 0).checked).toBe(false);
    expect(control(container, "toppings", 1).checked).toBe(true);
    expect(control(container, "text").value).toBe("Ada");
    expect(control(container, "select").value).toBe("b");
    expect(methods.getValues()).toMatchObject({
      checkbox: isTicked,
      switch: isTicked,
      toppings: ["y"],
      text: "Ada",
      select: "b",
    });
  });

  it("puts every input back on a native reset", () => {
    const container = hydrate(
      <Host formProps={{ defaultValues }}>{fields}</Host>,
    );
    fireEvent.change(control(container, "text"), {
      target: { value: "Grace" },
    });
    fireEvent.change(control(container, "select"), { target: { value: "c" } });
    // The switch and the ticked topping stay untouched.
    fireEvent.click(control(container, "checkbox"));
    fireEvent.click(control(container, "unticked"));

    container.querySelector("form")?.reset();

    // `choices` is bound through useController, so React controls its inputs.
    const isNative = ([name]: [string, unknown] | string[]) =>
      name !== "choices";
    expect(readEntries(container).filter(isNative)).toEqual(
      entries.filter(isNative),
    );
  });

  describe("when the starting values change", () => {
    const names = ["text", "note", "number", "on", "plan", "plans"];
    const inputs = (
      <>
        <Field inputType="text" name="text" label="Text" />
        <Field inputType="textarea" name="note" label="Note" />
        <Field inputType="number" name="number" label="Number" />
        <Field inputType="checkbox" name="on" label="On" />
        <Field inputType="select" name="plan" label="Plan" options={options} />
        <Field
          inputType="select"
          name="plans"
          label="Plans"
          options={options}
          multiple
        />
      </>
    );
    const one = {
      text: "one",
      note: "one",
      number: 1,
      on: false,
      plan: "b",
      plans: ["a", "b"],
    };
    const two = {
      text: "two",
      note: "two",
      number: 2,
      on: true,
      plan: "c",
      plans: ["c"],
    };
    const blank = [
      ["text", ""],
      ["note", ""],
      ["number", ""],
      ["plan", "a"],
    ];
    const toEntries = (record: FieldValues) =>
      names.flatMap((name) => {
        const value = record[name];
        if (typeof value === "boolean") return value ? [[name, "on"]] : [];
        return [value].flat().map((item) => [name, String(item)]);
      });
    const nativeReset = (container: HTMLElement) =>
      container.querySelector("form")?.reset();

    it("keeps untouched fields blank on reset(values, { keepValues })", () => {
      const container = hydrate(<Host>{inputs}</Host>);
      const held = methods.getValues();
      act(() => methods.reset(two, { keepValues: true }));
      expect(readEntries(container)).toEqual(blank);
      expect(methods.getValues()).toEqual(held);

      nativeReset(container);
      expect(readEntries(container)).toEqual(toEntries(two));
    });

    it("keeps what a native reset shows on reset(values, { keepValues })", () => {
      const container = hydrate(
        <Host formProps={{ defaultValues: one }}>{inputs}</Host>,
      );
      nativeReset(container);
      act(() => methods.reset(two, { keepValues: true }));
      expect(readEntries(container)).toEqual(toEntries(one));
      expect(methods.getValues()).toEqual(one);
    });

    it.each([
      ["reset(values)", () => methods.reset(two)],
      [
        "`values`",
        () => root?.render(<Host formProps={{ values: two }}>{inputs}</Host>),
      ],
    ])(
      "returns every input to the new ones of %s on a native reset",
      (_, change) => {
        const container = hydrate(
          <Host formProps={{ values: one }}>{inputs}</Host>,
        );
        act(change);
        expect(readEntries(container)).toEqual(toEntries(two));
        act(() => {
          methods.setValue("plan", "a");
          methods.setValue("plans", ["a", "b"]);
        });
        expect(control(container, "plan").value).toBe("a");

        nativeReset(container);
        expect(readEntries(container)).toEqual(toEntries(two));
      },
    );

    it.each(["number", "range"] as const)(
      "returns a focused %s field to the new one of reset(values) on a native reset",
      (inputType) => {
        const container = hydrate(
          <Host formProps={{ defaultValues: { amount: 1 } }}>
            <Field
              inputType={inputType}
              name="amount"
              label="Amount"
              min={0}
              max={10}
            />
          </Host>,
        );
        const amount = control(container, "amount");
        act(() => amount.focus());
        fireEvent.change(amount, { target: { value: "2" } });
        act(() => methods.reset(methods.getValues()));
        expect(amount).toHaveFocus();
        expect(amount.value).toBe("2");

        act(() => amount.blur());
        nativeReset(container);
        expect(amount.value).toBe("2");
        expect(methods.getValues("amount")).toBe(2);
      },
    );

    it("returns every input to those of an async function on a native reset", async () => {
      const container = hydrate(
        <Host formProps={{ defaultValues: async () => two }}>{inputs}</Host>,
      );
      await act(async () => {});
      nativeReset(container);
      expect(readEntries(container)).toEqual(toEntries(two));
    });

    it("leaves a select on its first option once reset(values) drops its value", () => {
      const container = hydrate(
        <Host formProps={{ defaultValues: one }}>{inputs}</Host>,
      );
      act(() => methods.reset({ text: "two" }));
      act(() => methods.reset());
      expect(control(container, "plan").value).toBe("a");
      expect(methods.getValues("plan")).toBe("a");
    });

    it("leaves a box unticked once reset(values) drops its value", () => {
      const container = hydrate(
        <Host formProps={{ defaultValues: { text: "one", on: true } }}>
          {inputs}
        </Host>,
      );
      fireEvent.click(control(container, "on"));
      act(() => methods.reset({ text: "two" }));
      act(() => methods.reset());
      expect(control(container, "on").checked).toBe(false);
      expect(methods.getValues("on")).toBe(false);

      nativeReset(container);
      expect(control(container, "on").checked).toBe(false);
    });

    it("writes reset(values, { keepDefaultValues }) to a box that lost its starting value", () => {
      const container = hydrate(
        <Host formProps={{ defaultValues: { text: "one", on: true } }}>
          {inputs}
        </Host>,
      );
      act(() => methods.reset({ text: "two" }));
      act(() =>
        methods.reset({ text: "two", on: false }, { keepDefaultValues: true }),
      );
      expect(control(container, "on").checked).toBe(false);
      expect(methods.getValues("on")).toBe(false);
    });

    it("selects the starting value among options that arrive later", () => {
      const ui = (isLoaded: boolean) => (
        <Host formProps={{ defaultValues: { plan: "b" } }}>
          <Field
            inputType="select"
            name="plan"
            label="Plan"
            options={isLoaded ? options : []}
          />
        </Host>
      );
      const container = hydrate(ui(false));
      act(() => root?.render(ui(true)));
      nativeReset(container);
      expect(control(container, "plan").value).toBe("b");
    });
  });

  it("follows `values` as they change, in a disabled box too", () => {
    const ui = (isTicked: boolean) => (
      <Host
        formProps={{
          values: { text: isTicked ? "Ada" : "Grace", on: isTicked, off: true },
        }}
      >
        <Field inputType="text" name="text" label="Text" />
        <Field inputType="checkbox" name="on" label="On" disabled />
        <Field inputType="switch" name="off" label="Off" disabled />
      </Host>
    );
    const container = hydrate(ui(true));
    expect(control(container, "on").checked).toBe(true);

    act(() => root?.render(ui(false)));
    expect(control(container, "text").value).toBe("Grace");
    expect(control(container, "on").checked).toBe(false);
    expect(control(container, "off").checked).toBe(true);

    act(() => methods.setValue("off", false));
    expect(control(container, "off").checked).toBe(false);
    expect(methods.getValues()).toEqual({
      text: "Grace",
      on: false,
      off: false,
    });
  });

  it("keeps boxes ticked by a native reset when they are disabled and enabled again", () => {
    const ui = (isDisabled: boolean) => (
      <Host formProps={{ defaultValues: { on: true, switch: true } }}>
        <Field
          inputType="checkbox"
          name="on"
          label="On"
          disabled={isDisabled}
        />
        <Field
          inputType="switch"
          name="switch"
          label="Switch"
          disabled={isDisabled}
        />
      </Host>
    );
    const container = hydrate(ui(false));
    container.querySelector("form")?.reset();
    for (const isDisabled of [true, false]) {
      act(() => root?.render(ui(isDisabled)));
      expect(control(container, "on").checked).toBe(true);
      expect(control(container, "switch").checked).toBe(true);
      expect(methods.getValues()).toEqual({ on: true, switch: true });
    }
  });

  it("sends an explicit value of a hidden field from the server", () => {
    const ui = (
      <Host formProps={{ defaultValues: { hidden: "record-1" } }}>
        <Field inputType="hidden" name="hidden" value="explicit" />
      </Host>
    );
    expect(readEntries(renderServer(ui))).toEqual([["hidden", "explicit"]]);
    hydrate(ui);
  });

  it("keeps a value set on a hidden field when the form renders again", () => {
    // Reading `isDirty` from the form renders every field again on the change.
    const Unsaved = () =>
      useFormContext().formState.isDirty && <p>Unsaved changes</p>;
    const container = hydrate(
      <Host formProps={{ defaultValues: { hidden: "record-1" } }}>
        <Field inputType="hidden" name="hidden" />
        <Unsaved />
      </Host>,
    );
    act(() => {
      methods.setValue("hidden", "record-2", { shouldDirty: true });
    });
    expect(container).toHaveTextContent("Unsaved changes");
    expect(readEntries(container)).toEqual([["hidden", "record-2"]]);
    expect(methods.getValues("hidden")).toBe("record-2");

    act(() => methods.reset());
    expect(readEntries(container)).toEqual([["hidden", "record-1"]]);
  });

  it("keeps the values of a row when the row before it is removed", () => {
    let remove: (index: number) => void = () => {};
    const Rows = () => {
      const rows = useFieldArray({ name: "rows" });
      remove = rows.remove;
      return rows.fields.map(({ id }, index) => (
        <div key={id}>
          <Field inputType="hidden" name={`rows.${index}.key`} />
          <Field inputType="text" name={`rows.${index}.text`} label="Text" />
          <Field inputType="checkbox" name={`rows.${index}.on`} label="On" />
        </div>
      ));
    };
    const container = hydrate(
      <Host
        formProps={{
          defaultValues: {
            rows: [
              { key: "k1", text: "one", on: true },
              { key: "k2", text: "two", on: false },
              { key: "k3", text: "three", on: true },
            ],
          },
        }}
      >
        <Rows />
      </Host>,
    );
    act(() => remove(0));
    expect(readEntries(container)).toEqual([
      ["rows.0.key", "k2"],
      ["rows.0.text", "two"],
      ["rows.1.key", "k3"],
      ["rows.1.text", "three"],
      ["rows.1.on", "on"],
    ]);
    expect(methods.getValues("rows")).toEqual([
      { key: "k2", text: "two", on: false },
      { key: "k3", text: "three", on: true },
    ]);
  });

  it("blanks a whole row, its box too, on a second reset()", () => {
    const Rows = () =>
      useFieldArray({ name: "rows" }).fields.map(({ id }, index) => (
        <div key={id}>
          <Field inputType="text" name={`rows.${index}.text`} label="Text" />
          <Field inputType="checkbox" name={`rows.${index}.on`} label="On" />
        </div>
      ));
    const container = hydrate(
      <Host
        formProps={{ defaultValues: { rows: [{ text: "one", on: true }] } }}
      >
        <Rows />
      </Host>,
    );
    act(() => methods.reset());
    // The rows of the first reset() unregistered, which dropped their values.
    act(() => methods.reset());
    expect(readEntries(container)).toEqual([["rows.0.text", ""]]);
    expect(methods.getValues("rows")).toEqual([{ text: "", on: false }]);
  });

  it("keeps the ticked box of a caller's `defaultChecked`", () => {
    const container = hydrate(
      <Host formProps={{ defaultValues: { checkbox: false } }}>
        <Field
          inputType="checkbox"
          name="checkbox"
          label="Checkbox"
          defaultChecked
        />
      </Host>,
    );
    expect(control(container, "checkbox").checked).toBe(true);
    expect(methods.getValues("checkbox")).toBe(true);
  });

  it("accepts the NaN of a blank number field in reset(values)", () => {
    const container = hydrate(
      <Host formProps={{ defaultValues: { number: 4 } }}>
        <Field inputType="number" name="number" label="Number" />
      </Host>,
    );
    fireEvent.change(control(container, "number"), { target: { value: "" } });
    act(() => methods.reset(methods.getValues()));
    expect(control(container, "number").value).toBe("");
  });

  it("fills the fields once an async function returns the starting values", async () => {
    const ui = (
      <Host
        formProps={{
          defaultValues: async () => ({ text: "Ada", checkbox: true }),
        }}
      >
        <Field inputType="text" name="text" label="Text" />
        <Field inputType="checkbox" name="checkbox" label="Checkbox" />
      </Host>
    );
    const container = hydrate(ui);
    await act(async () => {});
    expect(readEntries(container)).toEqual([
      ["text", "Ada"],
      ["checkbox", "on"],
    ]);
    expect(methods.getValues()).toEqual({ text: "Ada", checkbox: true });
  });

  it.each([
    ["the edited values", false, "Grace", false],
    ["no values once they are dropped", true, "", false],
  ])(
    "shows a hidden-by-condition field again with %s",
    (_, unregisterOnUnmount, text, isTicked) => {
      const shared = {
        condition: (values: FieldValues) => values.shown,
        unregisterOnUnmount,
      };
      const container = hydrate(
        <Host
          formProps={{
            defaultValues: { shown: true, text: "Ada", checkbox: true },
          }}
        >
          <Field inputType="checkbox" name="shown" label="Shown" />
          <Field inputType="text" name="text" label="Text" {...shared} />
          <Field
            inputType="checkbox"
            name="checkbox"
            label="Checkbox"
            {...shared}
          />
        </Host>,
      );
      fireEvent.change(control(container, "text"), {
        target: { value: "Grace" },
      });
      fireEvent.click(control(container, "checkbox"));

      fireEvent.click(control(container, "shown"));
      expect(control(container, "text")).toBeUndefined();
      expect(control(container, "checkbox")).toBeUndefined();

      fireEvent.click(control(container, "shown"));
      expect(control(container, "text").value).toBe(text);
      expect(control(container, "checkbox").checked).toBe(isTicked);
      expect(methods.getValues()).toEqual({
        shown: true,
        text,
        checkbox: isTicked,
      });
    },
  );
});
