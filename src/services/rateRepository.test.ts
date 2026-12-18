import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CRYPTO_RATES_URL,
  FIAT_RATES_URL,
  fetchCryptoSnapshot,
  fetchFiatSnapshot,
  RATE_FETCH_TIMEOUT_MS,
  removeLegacyRateData,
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

    expect(fetchMock).toHaveBeenCalledWith(FIAT_RATES_URL, expect.objectContaining({ cache: "no-store" }));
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

    expect(fetchMock).toHaveBeenCalledWith(CRYPTO_RATES_URL, expect.objectContaining({ cache: "no-store" }));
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

describe("crypto pagination", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function pageRows(from: number, count: number) {
    return Array.from({ length: count }, (_, index) => {
      const n = from + index;
      return {
        id: `coin-${n}`,
        symbol: `c${n}`,
        name: `Coin ${n}`,
        image: `https://example.com/${n}.png`,
        current_price: n,
      };
    });
  }

  function pageResponse(rows: unknown[], pageSize: number) {
    return new Response(JSON.stringify(rows), {
      status: 200,
      headers: {
        "content-type": "application/json",
        "per-page": String(pageSize),
      },
    });
  }

  /** Serves `pageSize` rows per page; `overrides[page]` replaces page `page`. */
  function servePages(
    pageSize: number,
    overrides: Record<number, Response | unknown[]> = {},
  ) {
    return vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      const page = Number(url.searchParams.get("page") ?? "1");
      const override = overrides[page];
      if (override instanceof Response) return override;
      const rows = Array.isArray(override)
        ? override
        : pageRows((page - 1) * pageSize + 1, pageSize);
      return pageResponse(rows, pageSize);
    });
  }

  function install(fetchMock: ReturnType<typeof servePages>) {
    vi.stubGlobal("fetch", fetchMock);
  }

  /** "per_page/page" of every request, in order. */
  function requestedPages(fetchMock: ReturnType<typeof servePages>) {
    return fetchMock.mock.calls.map(([input]) => {
      const url = new URL(String(input));
      return `${url.searchParams.get("per_page")}/${url.searchParams.get("page")}`;
    });
  }

  it("fetches the remaining pages when the provider clamps the page size", async () => {
    const fetchMock = servePages(100);
    install(fetchMock);

    const snapshot = await fetchCryptoSnapshot();

    expect(Object.keys(snapshot.coins)).toHaveLength(1000);
    expect(snapshot.coins.C1?.price).toBe(1);
    expect(snapshot.coins.C1000?.price).toBe(1000);
    expect(requestedPages(fetchMock)).toEqual([
      "1000/1",
      "100/2",
      "100/3",
      "100/4",
      "100/5",
      "100/6",
      "100/7",
      "100/8",
      "100/9",
      "100/10",
    ]);
    expect(fetchMock).toHaveBeenNthCalledWith(1, CRYPTO_RATES_URL, expect.objectContaining({ cache: "no-store" }));
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("per_page=100&page=2"),
      expect.objectContaining({ cache: "no-store" }),
    );
  });

  it("uses a single request when the first page already holds the target", async () => {
    const fetchMock = servePages(1000);
    install(fetchMock);

    const snapshot = await fetchCryptoSnapshot();

    expect(Object.keys(snapshot.coins)).toHaveLength(1000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("stops at a page shorter than the page size", async () => {
    const fetchMock = servePages(100, { 2: pageRows(101, 40) });
    install(fetchMock);

    const snapshot = await fetchCryptoSnapshot();

    expect(Object.keys(snapshot.coins)).toHaveLength(140);
    expect(requestedPages(fetchMock)).toEqual(["1000/1", "100/2"]);
  });

  it("rejects the whole refresh when a later page fails and keeps the saved snapshot", async () => {
    saveCryptoSnapshot(cryptoSnapshot());
    const fetchMock = servePages(100, {
      3: new Response("", { status: 503 }),
    });
    install(fetchMock);

    await expect(fetchCryptoSnapshot()).rejects.toThrow("503");

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(loadCryptoSnapshot()?.coins).toEqual({ BTC: cryptoEntry() });
  });

  it("caps the refresh at ten requests", async () => {
    const fetchMock = servePages(30);
    install(fetchMock);

    const snapshot = await fetchCryptoSnapshot();

    expect(fetchMock).toHaveBeenCalledTimes(10);
    expect(Object.keys(snapshot.coins)).toHaveLength(300);
  });

  it("does not paginate when the provider sends no page size header", async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify(pageRows(1, 100)), { status: 200 }),
    );
    install(fetchMock);

    const snapshot = await fetchCryptoSnapshot();

    expect(Object.keys(snapshot.coins)).toHaveLength(100);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("rate repository hardening", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("gives up on a request that hangs", async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal(
        "fetch",
        vi.fn((_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(new DOMException("Aborted", "AbortError"));
            });
          }),
        ),
      );

      const request = expect(fetchFiatSnapshot()).rejects.toThrow(
      "Rate request timed out",
    );
    await vi.advanceTimersByTimeAsync(RATE_FETCH_TIMEOUT_MS);
    await request;
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not create legacy caches when none exist", async () => {
    const open = vi.fn();
    const has = vi.fn(async () => false);
    vi.stubGlobal("caches", { has, open });

    const legacy = await migrateWorkboxSnapshots();

    expect(legacy).toEqual({ fiat: null, crypto: null });
    expect(open).not.toHaveBeenCalled();
    expect(has.mock.calls).toEqual([["exchange-rates-cache"], ["crypto-cache"]]);
  });

  it("ignores a saved snapshot with a timestamp no Date can hold", () => {
    saveFiatSnapshot(fiatSnapshot({ USD: 1, EUR: 0.9 }, 1e20));

    expect(loadFiatSnapshot()).toBeNull();
  });

  it("removes the data written by earlier app versions", async () => {
    localStorage.setItem("cryptoList", "{}");
    localStorage.setItem("cryptoListTime", "1234");
    localStorage.setItem("currentValues", "{}");
    const remove = vi.fn(async () => true);
    vi.stubGlobal("caches", { delete: remove });

    await removeLegacyRateData({
      fiatCache: true,
      cryptoCache: true,
      cryptoList: true,
      currentValues: true,
    });

    expect(localStorage.getItem("cryptoList")).toBeNull();
    expect(localStorage.getItem("cryptoListTime")).toBeNull();
    expect(localStorage.getItem("currentValues")).toBeNull();
    expect(remove.mock.calls).toEqual([["exchange-rates-cache"], ["crypto-cache"]]);
  });

  it("keeps going when legacy caches cannot be removed", async () => {
    localStorage.setItem("cryptoList", "{}");
    vi.stubGlobal("caches", {
      delete: async () => {
        throw new Error("blocked");
      },
    });

    await expect(
      removeLegacyRateData({ cryptoCache: true, cryptoList: true }),
    ).resolves.toBeUndefined();

    expect(localStorage.getItem("cryptoList")).toBeNull();
  });
});
