import { afterEach, describe, expect, it, vi } from "vitest";
import { getCurrencyName } from "@/utils/currencyNames";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("getCurrencyName", () => {
  it("constructs one Intl.DisplayNames instance per locale", () => {
    const constructor = vi.spyOn(Intl, "DisplayNames");

    expect(getCurrencyName("USD", "en")).toBe("US Dollar");
    expect(getCurrencyName("EUR", "en")).toBe("Euro");
    expect(constructor).toHaveBeenCalledTimes(1);

    expect(getCurrencyName("USD", "fr")).not.toBe("USD");
    expect(constructor).toHaveBeenCalledTimes(2);
  });

  it("falls back to the currency code when the locale is unavailable", () => {
    vi.spyOn(Intl, "DisplayNames").mockImplementation(() => {
      throw new RangeError("unsupported locale");
    });

    expect(getCurrencyName("USD", "broken")).toBe("USD");
  });

  it("falls back to the currency code for an unknown code", () => {
    expect(getCurrencyName("NOTACODE", "en")).toBe("NOTACODE");
  });
});
