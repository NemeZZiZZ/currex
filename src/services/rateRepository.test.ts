import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CRYPTO_RATES_URL,
  FIAT_RATES_URL,
  fetchCryptoSnapshot,
  fetchFiatSnapshot,
  loadCryptoSnapshot,
  loadFiatSnapshot,
  migrateWorkboxSnapshots,
  saveCryptoSnapshot,
  saveFiatSnapshot,
} from "./rateRepository";
import type { CryptoEntry } from "@/domain/currency";
import type {
  CryptoRatesSnapshot,
  FiatRatesSnapshot,
} from "./rateRepository";

function fiatSnapshot(
  rates: Record<string, number> = { USD: 1, EUR: 0.9 },
  fetchedAt = 1,
): FiatRatesSnapshot {
  return { version: 1, base: "USD", rates, fetchedAt };
}

function cryptoEntry(price = 50_000): CryptoEntry {
  return {
    id: "bitcoin",
    name: "Bitcoin",
    image: "https://example.com/btc.png",
    price,
  };
}

function cryptoSnapshot(
  coins: Record<string, CryptoEntry> = { BTC: cryptoEntry() },
  fetchedAt = 1,
): CryptoRatesSnapshot {
  return { version: 1, coins, fetchedAt };
}

function cachedResponse(data: unknown, status = 200, date?: string) {
  return {
    status,
    clone: () => ({ json: async () => data }),
    headers: new Headers(date ? { Date: date } : {}),
  };
}

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  localStorage.clear();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("local rate snapshots", () => {
  it("loads valid fiat and crypto snapshots regardless of age", () => {
    localStorage.setItem("fiatRates:v1", JSON.stringify(fiatSnapshot({ USD: 1, EUR: 0.9 }, 0)));
    localStorage.setItem(
      "cryptoRates:v1",
      JSON.stringify(cryptoSnapshot({ BTC: cryptoEntry() }, 1)),
    );

    expect(loadFiatSnapshot()).toEqual(fiatSnapshot({ USD: 1, EUR: 0.9 }, 0));
    expect(loadCryptoSnapshot()).toEqual(cryptoSnapshot());
  });

  it("loads the legacy crypto list at any age", () => {
    localStorage.setItem("cryptoList", JSON.stringify({ BTC: cryptoEntry() }));
    localStorage.setItem("cryptoListTime", "1");

    expect(loadCryptoSnapshot()).toEqual(cryptoSnapshot({ BTC: cryptoEntry() }, 1));
  });

  it("uses zero for legacy crypto data without a valid timestamp", () => {
    localStorage.setItem("cryptoList", JSON.stringify({ BTC: cryptoEntry() }));

    expect(loadCryptoSnapshot()).toEqual(cryptoSnapshot({ BTC: cryptoEntry() }, 0));
  });

  it.each([
    ["NaN rate", fiatSnapshot({ USD: 1, EUR: Number.NaN })],
    ["non-positive rate", fiatSnapshot({ USD: 1, EUR: 0 })],
    ["negative timestamp", fiatSnapshot(undefined, -1)],
    ["NaN timestamp", fiatSnapshot(undefined, Number.NaN)],
    ["wrong version", { ...fiatSnapshot(), version: 2 }],
    ["wrong base", { ...fiatSnapshot(), base: "EUR" }],
  ])("rejects a malformed fiat snapshot: %s", (_name, snapshot) => {
    localStorage.setItem("fiatRates:v1", JSON.stringify(snapshot));

    expect(loadFiatSnapshot()).toBeNull();
  });

  it("rejects malformed crypto records", () => {
    localStorage.setItem(
      "cryptoRates:v1",
      JSON.stringify(cryptoSnapshot({ BTC: { ...cryptoEntry(), price: 0 } })),
    );

    expect(loadCryptoSnapshot()).toBeNull();
  });

  it("round-trips validated snapshots", () => {
    const fiat = fiatSnapshot();
    const crypto = cryptoSnapshot();

    saveFiatSnapshot(fiat);
    saveCryptoSnapshot(crypto);

    expect(loadFiatSnapshot()).toEqual(fiat);
    expect(loadCryptoSnapshot()).toEqual(crypto);
  });
});

describe("rate downloads", () => {
  it("downloads fiat rates without a cache and adds the USD base", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ rates: { EUR: 0.9, USD: 7 } })),
    );
    const setItem = vi.spyOn(localStorage, "setItem");

    const result = await fetchFiatSnapshot();

    expect(fetchMock).toHaveBeenCalledWith(FIAT_RATES_URL, { cache: "no-store" });
    expect(result).toEqual({
      version: 1,
      base: "USD",
      rates: { EUR: 0.9, USD: 1 },
      fetchedAt: expect.any(Number),
    });
    expect(setItem).not.toHaveBeenCalled();
  });

  it("downloads crypto and keeps the first valid entry for a symbol", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify([
          { id: "first", symbol: "btc", name: "First", image: "1.png", current_price: 50_000 },
          { id: "second", symbol: "BTC", name: "Second", image: "2.png", current_price: 60_000 },
          { id: "bad", symbol: "BAD", name: "Bad", image: "3.png", current_price: 0 },
        ]),
      ),
    );
    const setItem = vi.spyOn(localStorage, "setItem");

    const result = await fetchCryptoSnapshot();

    expect(fetchMock).toHaveBeenCalledWith(CRYPTO_RATES_URL, { cache: "no-store" });
    expect(result.coins).toEqual({
      BTC: {
        id: "first",
        name: "First",
        image: "1.png",
        price: 50_000,
      },
    });
    expect(setItem).not.toHaveBeenCalled();
  });

  it.each([
    ["non-OK fiat response", () => fetchFiatSnapshot(), new Response("", { status: 500 })],
    ["malformed fiat JSON", () => fetchFiatSnapshot(), new Response("{")],
    ["empty fiat rates", () => fetchFiatSnapshot(), new Response('{"rates":{}}')],
    [
      "no valid crypto coin",
      () => fetchCryptoSnapshot(),
      new Response(JSON.stringify([{ id: "bad", symbol: "BAD", name: "Bad", image: "", current_price: 0 }])),
    ],
    ["non-OK crypto response", () => fetchCryptoSnapshot(), new Response("", { status: 503 })],
  ])("rejects %s without writing storage", async (_name, download, response) => {
    fetchMock.mockResolvedValue(response);
    const setItem = vi.spyOn(localStorage, "setItem");

    await expect(download()).rejects.toThrow();
    expect(setItem).not.toHaveBeenCalled();
  });
});

describe("legacy Workbox migration", () => {
  // Browsers hide `Date` on cross-origin CORS responses and neither provider exposes
  // it (verified in Chrome), so this branch only runs if a provider starts exposing it.
  it("reads only the two old caches and their provider URLs when a Date header is exposed", async () => {
    const fiatDate = "Wed, 16 Dec 2026 12:00:00 GMT";
    const cryptoDate = "Wed, 16 Dec 2026 13:00:00 GMT";
    const open = vi.fn(async (name: string) => ({
      match: vi.fn(async (url: string) => {
        if (name === "exchange-rates-cache" && url === FIAT_RATES_URL) {
          return cachedResponse({ rates: { EUR: 0.9 } }, 200, fiatDate);
        }
        if (name === "crypto-cache" && url === CRYPTO_RATES_URL) {
          return cachedResponse(
            [{ id: "bitcoin", symbol: "btc", name: "Bitcoin", image: "btc.png", current_price: 50_000 }],
            200,
            cryptoDate,
          );
        }
        return undefined;
      }),
      put: vi.fn(),
      delete: vi.fn(),
    }));
    vi.stubGlobal("caches", { open });

    const result = await migrateWorkboxSnapshots();

    expect(open.mock.calls).toEqual([
      ["exchange-rates-cache"],
      ["crypto-cache"],
    ]);
    expect(result.fiat).toEqual({
      version: 1,
      base: "USD",
      rates: { EUR: 0.9, USD: 1 },
      fetchedAt: Date.parse(fiatDate),
    });
    expect(result.crypto?.fetchedAt).toBe(Date.parse(cryptoDate));
    expect(result.crypto?.coins.BTC).toEqual({
      ...cryptoEntry(),
      image: "btc.png",
    });
    for (const result of open.mock.results) {
      const cache = await result.value;
      expect(cache.put).not.toHaveBeenCalled();
      expect(cache.delete).not.toHaveBeenCalled();
    }
  });

  it("migrates real cached CORS responses, which carry no Date header, without a fiat time", async () => {
    // This is the path real browsers take: the stored responses only keep
    // CORS-safelisted headers, so fiat has no trustworthy timestamp.
    localStorage.setItem("cryptoListTime", "1234");
    const open = vi.fn(async (name: string) => ({
      match: vi.fn(async (url: string) => {
        if (name === "exchange-rates-cache" && url === FIAT_RATES_URL) {
          return cachedResponse({ rates: { EUR: 0.9 } });
        }
        if (name === "crypto-cache" && url === CRYPTO_RATES_URL) {
          return cachedResponse([
            { id: "bitcoin", symbol: "btc", name: "Bitcoin", image: "btc.png", current_price: 50_000 },
          ]);
        }
        return undefined;
      }),
      put: vi.fn(),
      delete: vi.fn(),
    }));
    vi.stubGlobal("caches", { open });

    const result = await migrateWorkboxSnapshots();

    expect(result.fiat).toEqual({
      version: 1,
      base: "USD",
      rates: { EUR: 0.9, USD: 1 },
      fetchedAt: 0,
    });
    expect(result.crypto?.fetchedAt).toBe(1234);
    expect(result.crypto?.coins.BTC?.price).toBe(50_000);
    for (const opened of open.mock.results) {
      const cache = await opened.value;
      expect(cache.put).not.toHaveBeenCalled();
      expect(cache.delete).not.toHaveBeenCalled();
    }
  });

  it("uses timestamp zero when fiat has no trustworthy date", async () => {
    vi.stubGlobal("caches", {
      open: async () => ({
        match: async () => cachedResponse({ rates: { EUR: 0.9 } }),
      }),
    });

    const result = await migrateWorkboxSnapshots();

    expect(result.fiat?.fetchedAt).toBe(0);
  });

  it("falls back to the legacy crypto timestamp", async () => {
    localStorage.setItem("cryptoListTime", "1234");
    vi.stubGlobal("caches", {
      open: async () => ({
        match: async () =>
          cachedResponse([
            { id: "bitcoin", symbol: "btc", name: "Bitcoin", image: "btc.png", current_price: 50_000 },
          ]),
      }),
    });

    const result = await migrateWorkboxSnapshots();

    expect(result.crypto?.fetchedAt).toBe(1234);
  });

  it("returns null entries when Cache Storage is unavailable", async () => {
    vi.stubGlobal("caches", undefined);

    await expect(migrateWorkboxSnapshots()).resolves.toEqual({
      fiat: null,
      crypto: null,
    });
  });

  it("does not reject when opening a legacy cache throws", async () => {
    vi.stubGlobal("caches", {
      open: async () => {
        throw new Error("denied");
      },
    });

    await expect(migrateWorkboxSnapshots()).resolves.toEqual({
      fiat: null,
      crypto: null,
    });
  });

  it("ignores opaque and non-200 cached responses", async () => {
    vi.stubGlobal("caches", {
      open: async () => ({
        match: async () => cachedResponse({ rates: { EUR: 0.9 } }, 0),
      }),
    });

    const result = await migrateWorkboxSnapshots();

    expect(result).toEqual({ fiat: null, crypto: null });
  });

  it("ignores a cached payload that fails validation", async () => {
    vi.stubGlobal("caches", {
      open: async () => ({
        match: async () => cachedResponse({ rates: { EUR: 0 } }),
      }),
    });

    const result = await migrateWorkboxSnapshots();

    expect(result.fiat).toBeNull();
  });
});
