import { describe, expect, it } from "vitest";
import { convert, parseLocalNumber, type CryptoEntry } from "./currency";

function crypto(price: number): CryptoEntry {
  return { id: "bitcoin", name: "Bitcoin", image: "btc.png", price };
}

describe("parseLocalNumber", () => {
  it.each([
    ["1,234,567", 1_234_567],
    ["1.234.567", 1_234_567],
    ["1,234,567.89", 1_234_567.89],
    ["1.234.567,89", 1_234_567.89],
    ["100,5", 100.5],
    ["100.5", 100.5],
    ["1 234 567", 1_234_567],
    ["1\u00A0234\u202F567", 1_234_567],
    ["not a number", 0],
  ])("parses %j as %p", (input, expected) => {
    expect(parseLocalNumber(input)).toBe(expected);
  });
});

describe("convert", () => {
  it("preserves an amount for the same currency without rates", () => {
    expect(convert(100, "USD", "USD", {}, {})).toBe(100);
  });

  it("converts between fiat currencies through their USD rates", () => {
    expect(convert(100, "USD", "EUR", { USD: 1, EUR: 0.9 }, {})).toBe(90);
  });

  it("converts crypto to fiat", () => {
    expect(convert(1, "BTC", "USD", { USD: 1 }, { BTC: crypto(50_000) })).toBe(
      50_000,
    );
  });

  it("converts fiat to crypto", () => {
    expect(convert(100, "USD", "BTC", { USD: 1 }, { BTC: crypto(50_000) })).toBe(
      0.002,
    );
  });

  it("converts between crypto currencies", () => {
    expect(
      convert(
        1,
        "BTC",
        "ETH",
        {},
        { BTC: crypto(50_000), ETH: crypto(2_500) },
      ),
    ).toBe(20);
  });

  it("returns null instead of zero when rates are unavailable", () => {
    expect(convert(100, "USD", "EUR", {}, {})).toBeNull();
    expect(
      convert(1, "BTC", "USD", {}, { BTC: crypto(50_000) }),
    ).toBeNull();
    expect(convert(100, "USD", "BTC", { USD: 1 }, {})).toBeNull();
  });

  it("returns a valid zero conversion", () => {
    expect(convert(0, "USD", "EUR", { USD: 1, EUR: 0.9 }, {})).toBe(0);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects a non-finite amount (%p)",
    (amount) => {
      expect(
        convert(amount, "USD", "EUR", { USD: 1, EUR: 0.9 }, {}),
      ).toBeNull();
    },
  );

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects invalid fiat rates (%p)",
    (rate) => {
      expect(convert(100, "USD", "EUR", { USD: 1, EUR: rate }, {})).toBeNull();
      expect(convert(100, "USD", "EUR", { USD: rate, EUR: 0.9 }, {})).toBeNull();
    },
  );

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects invalid crypto prices (%p)",
    (price) => {
      expect(convert(1, "BTC", "USD", { USD: 1 }, { BTC: crypto(price) })).toBeNull();
      expect(convert(100, "USD", "BTC", { USD: 1 }, { BTC: crypto(price) })).toBeNull();
    },
  );

  it("prefers the fiat rate when a coin shares the currency code", () => {
    const rates = { USD: 1, MNT: 3400 };
    const coins = { MNT: crypto(0.2) };

    expect(convert(100, "MNT", "USD", rates, coins)).toBeCloseTo(100 / 3400, 12);
    expect(convert(1, "USD", "MNT", rates, coins)).toBe(3400);
  });

  it("falls back to the coin only when the fiat rate is missing", () => {
    expect(convert(1, "MNT", "USD", { USD: 1 }, { MNT: crypto(0.2) })).toBe(0.2);
  });
});

describe("signed amounts", () => {
  it("ignores a minus sign typed into an amount", () => {
    expect(parseLocalNumber("-5")).toBe(5);
    expect(parseLocalNumber("-1,5")).toBe(1.5);
  });
});
