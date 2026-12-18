import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CurrencyItem from "@/components/CurrencyItem";
import { setLanguage } from "@/i18n/translations";

function renderItem(value = 100.5, code = "USD") {
  const onInput = vi.fn();
  const user = userEvent.setup();
  const view = render(
    <CurrencyItem
      code={code}
      value={value}
      onInput={onInput}
      onCurrencyClick={vi.fn()}
    />,
  );
  const input = screen.getByRole("textbox", { name: code });
  return { ...view, input, onInput, user };
}

describe("CurrencyItem display formatting", () => {
  // Expected strings are written out by hand so the tests do not repeat the
  // formatting code they are supposed to check.
  beforeEach(() => setLanguage("en"));
  afterEach(() => setLanguage("en"));

  it("replaces raw editing text with the locale-formatted value on blur", async () => {
    const { input, onInput, user } = renderItem();

    await user.click(input);
    await user.clear(input);
    await user.type(input, "00100,5");

    expect(input).toHaveValue("00100,5");
    expect(onInput).toHaveBeenLastCalledWith("00100,5");

    await user.tab();

    expect(input).toHaveValue("100.5");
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
    expect(renderItem(0.002).input).toHaveValue("0.002");
  });

  it("drops trailing zeros from sub-cent amounts", () => {
    expect(renderItem(0.00999, "EUR").input).toHaveValue("0.00999");
    expect(renderItem(0.009999, "GBP").input).toHaveValue("0.01");
    expect(renderItem(0.0049999, "BTC").input).toHaveValue("0.005");
  });

  it("keeps two-decimal precision from one cent upward", () => {
    expect(renderItem(0.0101, "EUR").input).toHaveValue("0.01");
    expect(renderItem(0.0123, "BTC").input).toHaveValue("0.01");
    expect(renderItem(1234.5, "CHF").input).toHaveValue("1,234.5");
  });

  it("formats amounts in the in-app language rather than the browser language", async () => {
    setLanguage("de");
    try {
      const { input, user } = renderItem(1234.5);

      expect(input).toHaveValue("1.234,5");
      expect(renderItem(0.009999, "EUR").input).toHaveValue("0,01");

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
