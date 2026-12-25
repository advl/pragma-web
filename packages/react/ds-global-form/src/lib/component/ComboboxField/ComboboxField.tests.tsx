import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithForm } from "../../../testing/renderWithForm.js";
import { Field } from "../../pattern/Field/index.js";
import { Form } from "../../pattern/Form/index.js";
import type { ComboboxItem } from "../../subcomponent/ComboboxPopover/index.js";
import { ComboboxField } from "./index.js";

const options: ComboboxItem[] = [
  { value: "apple", label: "Apple", count: 5 },
  { value: "banana", label: "Banana", count: 12 },
  { value: "cherry", label: "Cherry", count: 8 },
];

describe("ComboboxField", () => {
  it("renders a labelled combobox bound to react-hook-form and submits a single value", async () => {
    const onSubmit = vi.fn();
    render(
      <Form onSubmit={onSubmit} defaultValues={{ fruit: "apple" }}>
        <ComboboxField
          name="fruit"
          label="Fruit"
          description="Choose one"
          options={options}
        />
        <button type="submit">Submit</button>
      </Form>,
    );

    const input = screen.getByRole("combobox", { name: "Fruit" });
    expect(input).toHaveValue("Apple");

    fireEvent.click(input);
    fireEvent.click(
      screen.getByRole("option", { name: /Banana/, hidden: true }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls.at(0)?.at(0)).toEqual({ fruit: "banana" });
  });

  it("submits multiple values selected via chips and popover footer actions", async () => {
    const onSubmit = vi.fn();
    render(
      <Form onSubmit={onSubmit} defaultValues={{ fruits: ["apple"] }}>
        <ComboboxField
          name="fruits"
          label="Fruits"
          multiple
          showFooter
          options={options}
        />
        <button type="submit">Submit</button>
      </Form>,
    );

    const input = screen.getByRole("combobox", { name: "Fruits" });
    fireEvent.click(input);
    fireEvent.click(
      screen.getByRole("option", { name: /Cherry/, hidden: true }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls.at(0)?.at(0)).toEqual({
      fruits: ["apple", "cherry"],
    });
  });

  it("renders validation errors with danger styling and aria-invalid", () => {
    const { container } = renderWithForm(
      <ComboboxField name="fruit" label="Fruit" options={options} />,
      {
        formProps: {
          errors: { fruit: { type: "manual", message: "Fruit is required" } },
        },
      },
    );

    expect(container.querySelector(".ds.field.danger")).not.toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("Fruit is required");
    expect(screen.getByRole("combobox", { name: "Fruit" })).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  it("routes through the Field pattern with inputType='combobox'", async () => {
    const onSubmit = vi.fn();
    render(
      <Form onSubmit={onSubmit} defaultValues={{ picked: "cherry" }}>
        <Field
          inputType="combobox"
          name="picked"
          label="Picked"
          options={options}
        />
        <button type="submit">Send</button>
      </Form>,
    );

    const input = screen.getByRole("combobox", { name: "Picked" });
    expect(input).toHaveValue("Cherry");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls.at(0)?.at(0)).toEqual({ picked: "cherry" });
  });

  it.each([
    {
      name: "Escape",
      empty: () =>
        fireEvent.keyDown(screen.getByRole("combobox", { name: "Fruit" }), {
          key: "Escape",
        }),
    },
    {
      name: "the footer's Clear",
      empty: () =>
        fireEvent.click(
          screen.getByRole("button", { name: "Clear", hidden: true }),
        ),
    },
  ])("stays empty when $name removes the default value", async ({ empty }) => {
    const onSubmit = vi.fn();
    const { container } = render(
      <Form onSubmit={onSubmit} defaultValues={{ fruit: "apple" }}>
        <ComboboxField
          name="fruit"
          label="Fruit"
          isOptional
          showFooter
          options={options}
        />
        <button type="submit">Submit</button>
      </Form>,
    );

    empty();

    expect(screen.getByRole("combobox", { name: "Fruit" })).toHaveValue("");
    const form = container.querySelector("form") as HTMLFormElement;
    expect(new FormData(form).getAll("fruit")).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls.at(0)?.at(0)).toEqual({ fruit: "" });
  });

  it("refuses a required field emptied of its default value, and shows it empty", async () => {
    const onSubmit = vi.fn();
    render(
      <Form onSubmit={onSubmit} defaultValues={{ fruit: "apple" }}>
        <ComboboxField name="fruit" label="Fruit" options={options} />
        <button type="submit">Submit</button>
      </Form>,
    );

    const input = screen.getByRole("combobox", { name: "Fruit" });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input).toHaveValue("");

    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(input).toHaveValue("");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("submits an empty string once a choice is made and removed, with no default value", async () => {
    const onSubmit = vi.fn();
    render(
      <Form onSubmit={onSubmit}>
        <ComboboxField
          name="fruit"
          label="Fruit"
          isOptional
          options={options}
        />
        <button type="submit">Submit</button>
      </Form>,
    );

    const input = screen.getByRole("combobox", { name: "Fruit" });
    fireEvent.click(input);
    fireEvent.click(
      screen.getByRole("option", { name: /Banana/, hidden: true }),
    );
    expect(input).toHaveValue("Banana");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input).toHaveValue("");

    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls.at(0)?.at(0)).toEqual({ fruit: "" });
  });
});
