import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import CurrencyItem from "@/components/CurrencyItem";
import { setLanguage } from "@/i18n/translations";

const locale = navigator.language || "ru-RU";
const expectedFor = (value: number) =>
  value.toLocaleString(locale, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
const expected = expectedFor(100.5);

function renderItem(value = 100.5) {
  const onInput = vi.fn();
  const user = userEvent.setup();
  const view = render(
    <CurrencyItem
      code="USD"
      value={value}
      onInput={onInput}
      onCurrencyClick={vi.fn()}
    />,
  );
  const input = screen.getByRole("textbox", { name: "USD" });
  return { ...view, input, onInput, user };
}

describe("CurrencyItem display formatting", () => {
  it("replaces raw editing text with the locale-formatted value on blur", async () => {
    const { input, onInput, user } = renderItem();

    await user.click(input);
    await user.clear(input);
    await user.type(input, "00100,5");

    expect(input).toHaveValue("00100,5");
    expect(onInput).toHaveBeenLastCalledWith("00100,5");

    await user.tab();

    expect(input).toHaveValue(expected);
  });

  it("does not overwrite a focused field when the numeric value changes", async () => {
    const { input, user, rerender } = renderItem();
    const onInput = vi.fn();

    await user.click(input);
    await user.clear(input);
    await user.type(input, "12,");
    rerender(
      <CurrencyItem
        code="USD"
        value={200}
        onInput={onInput}
        onCurrencyClick={vi.fn()}
      />,
    );

    expect(input).toHaveValue("12,");
  });

  it("shows small crypto amounts instead of rounding them to zero", () => {
    const { input } = renderItem(0.002);

    expect(input).toHaveValue("0.002");
    expect(input).toHaveValue((0.002).toLocaleString(locale, { maximumSignificantDigits: 3 }));
  });

  it("keeps two-decimal precision from one cent upward", () => {
    const { input } = renderItem(0.0123);

    expect(input).toHaveValue(expectedFor(0.01));
  });

  it("formats amounts in the in-app language rather than the browser language", async () => {
    setLanguage("de");
    try {
      const { input, user } = renderItem(1234.5);

      expect(input).toHaveValue("1.234,5");

      await user.click(input);
      await user.clear(input);
      await user.type(input, "001234,5");
      await user.tab();

      expect(input).toHaveValue("1.234,5");
    } finally {
      setLanguage("en");
    }
  });
});
