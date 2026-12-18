import { StrictMode, type ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import useCurrencyApp, {
  type CurrencyAppState,
} from "@/hooks/useCurrencyApp";
import {
  loadCryptoSnapshot,
  loadFiatSnapshot,
} from "@/services/rateRepository";
import type { CryptoRatesSnapshot } from "@/services/rateRepository";

const fiatSnapshot = (rates: Record<string, number>, fetchedAt = 1) => ({
  version: 1 as const,
  base: "USD" as const,
  rates,
  fetchedAt,
});

const cryptoSnapshot = (
  price = 50_000,
  fetchedAt = 1,
): CryptoRatesSnapshot => ({
  version: 1,
  coins: {
    BTC: {
      id: "bitcoin",
      name: "Bitcoin",
      image: "https://example.com/btc.png",
      price,
    },
  },
  fetchedAt,
});

const cryptoPayload = (price = 50_000) => [
  {
    id: "bitcoin",
    symbol: "btc",
    name: "Bitcoin",
    image: "https://example.com/btc.png",
    current_price: price,
  },
];

function seedRates(options?: {
  fiat?: ReturnType<typeof fiatSnapshot>;
  crypto?: CryptoRatesSnapshot;
  selected?: string[];
  anchor?: { code: string; value: number };
}) {
  localStorage.setItem(
    "fiatRates:v1",
    JSON.stringify(options?.fiat ?? fiatSnapshot({ USD: 1, EUR: 0.9 })),
  );
  localStorage.setItem(
    "cryptoRates:v1",
    JSON.stringify(options?.crypto ?? cryptoSnapshot()),
  );
  localStorage.setItem(
    "selectedCurrencies",
    JSON.stringify(options?.selected ?? ["USD", "EUR", "BTC"]),
  );
  localStorage.setItem(
    "conversionInput:v1",
    JSON.stringify({
      version: 1,
      code: options?.anchor?.code ?? "USD",
      value: options?.anchor?.value ?? 100,
    }),
  );
}

function mockSuccess(price = 50_000, eur = 0.9) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    return {
      ok: true,
      headers: new Headers(),
      json: async () =>
        url.includes("exchangerate-api")
          ? { rates: { USD: 1, EUR: eur } }
          : cryptoPayload(price),
    };
  });
}

function mockFailure() {
  return vi.fn(async () => {
    throw new Error("offline");
  });
}

/** Every call answers through its own gate, so a test controls when each source replies. */
function mockGatedFetch() {
  const calls: { fiat: boolean; resolve: (value: unknown) => void }[] = [];
  const fetchMock = vi.fn((input: RequestInfo | URL) => {
    const gate = deferred<unknown>();
    calls.push({
      fiat: String(input).includes("exchangerate-api"),
      resolve: gate.resolve,
    });
    return Promise.resolve({ ok: true, headers: new Headers(), json: () => gate.promise });
  });
  return { fetchMock, calls };
}

function succeed(
  calls: { fiat: boolean; resolve: (value: unknown) => void }[],
  price = 50_000,
  eur = 0.9,
) {
  for (const call of calls) {
    call.resolve(call.fiat ? { rates: { USD: 1, EUR: eur } } : cryptoPayload(price));
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

async function flushAsyncWork() {
  await act(async () => {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  });
}

function expectOfflineValues(result: { current: CurrencyAppState }) {
  expect(result.current.currentValues).toEqual({
    USD: 100,
    EUR: 90,
    BTC: 0.002,
  });
}

const wrapper = ({ children }: { children: ReactNode }) => (
  <StrictMode>{children}</StrictMode>
);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useCurrencyApp offline rates", () => {
  it("restores stale snapshots and keeps them after both requests fail", async () => {
    seedRates();
    const fetchMock = mockFailure();
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useCurrencyApp());
    expectOfflineValues(result);
    expect(result.current.lastUpdate).toEqual(new Date(1));

    await waitFor(() => expect(result.current.hasError).toBe(true));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expectOfflineValues(result);
    expect(loadFiatSnapshot()?.rates.EUR).toBe(0.9);
    expect(loadCryptoSnapshot()?.coins.BTC?.price).toBe(50_000);
    expect(localStorage.getItem("currentValues")).toBeNull();
  });

  it("recalculates an anchor saved before rates become available", async () => {
    localStorage.setItem(
      "selectedCurrencies",
      JSON.stringify(["USD", "EUR", "BTC"]),
    );
    const fiat = deferred<{ rates: Record<string, number> }>();
    const crypto = deferred<ReturnType<typeof cryptoPayload>>();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => ({
      ok: true,
      headers: new Headers(),
      json: async () =>
        String(input).includes("exchangerate-api")
          ? fiat.promise
          : crypto.promise,
    }));
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useCurrencyApp());
    act(() => result.current.handleInput("USD", "100"));

    expect(result.current.currentValues).toEqual({ USD: 100 });
    expect(localStorage.getItem("currentValues")).toBeNull();

    fiat.resolve({ rates: { USD: 1, EUR: 0.9 } });
    crypto.resolve(cryptoPayload());

    await waitFor(() => expectOfflineValues(result));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(loadFiatSnapshot()?.rates.EUR).toBe(0.9);
  });

  it("reuses fresh snapshots automatically but forces both on manual refresh", async () => {
    const now = Date.now();
    seedRates({
      fiat: fiatSnapshot({ USD: 1, EUR: 0.9 }, now),
      crypto: cryptoSnapshot(50_000, now),
    });
    const fetchMock = mockSuccess(60_000, 0.8);
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useCurrencyApp());
    await flushAsyncWork();
    expect(fetchMock).not.toHaveBeenCalled();
    expectOfflineValues(result);

    await act(async () => {
      await result.current.refreshRates();
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.current.currentValues.EUR).toBe(80);
    expect(result.current.currentValues.BTC).toBeCloseTo(100 / 60_000);
    expect(loadFiatSnapshot()?.rates.EUR).toBe(0.8);
    expect(loadCryptoSnapshot()?.coins.BTC?.price).toBe(60_000);
  });

  it("commits fiat success independently while preserving failed crypto", async () => {
    seedRates();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes("exchangerate-api")) {
        return { ok: true, json: async () => ({ rates: { USD: 1, EUR: 0.8 } }) };
      }
      throw new Error("crypto offline");
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useCurrencyApp());

    await waitFor(() => expect(result.current.hasError).toBe(true));
    expect(result.current.currentValues.EUR).toBe(80);
    expect(result.current.currentValues.BTC).toBe(0.002);
    expect(loadFiatSnapshot()?.rates.EUR).toBe(0.8);
    expect(loadCryptoSnapshot()?.coins.BTC?.price).toBe(50_000);
  });

  it("migrates downloaded Workbox data with no fabricated update time", async () => {
    localStorage.setItem(
      "selectedCurrencies",
      JSON.stringify(["USD", "EUR", "BTC"]),
    );
    localStorage.setItem(
      "conversionInput:v1",
      JSON.stringify({ version: 1, code: "USD", value: 100 }),
    );
    const cache = {
      match: vi.fn(async (url: string) => ({
        status: 200,
        headers: { get: () => null },
        clone: () => ({
          json: async () =>
            url.includes("exchangerate-api")
              ? { rates: { USD: 1, EUR: 0.9 } }
              : cryptoPayload(),
        }),
      })),
    };
    vi.stubGlobal("caches", { open: async () => cache });
    const fetchMock = mockFailure();
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useCurrencyApp());

    await waitFor(() => expectOfflineValues(result));
    expect(result.current.lastUpdate).toBeNull();
    expect(loadFiatSnapshot()?.fetchedAt).toBe(0);
    expect(loadCryptoSnapshot()?.fetchedAt).toBe(0);
    await waitFor(() => expect(result.current.hasError).toBe(true));
  });

  it("migrates the first finite non-zero legacy value as the anchor", async () => {
    seedRates({
      selected: ["USD", "EUR"],
      fiat: fiatSnapshot({ USD: 1, EUR: 0.9 }),
    });
    localStorage.removeItem("conversionInput:v1");
    localStorage.removeItem("cryptoRates:v1");
    localStorage.setItem(
      "currentValues",
      JSON.stringify({ USD: 0, EUR: 50, BTC: 999 }),
    );
    vi.stubGlobal("fetch", mockFailure());

    const { result } = renderHook(() => useCurrencyApp());

    expect(result.current.currentValues).toEqual({
      USD: 50 / 0.9,
      EUR: 50,
    });
    expect(localStorage.getItem("conversionInput:v1")).toBeNull();
  });

  it("uses finite zero or the first selected row when legacy values have no amount", async () => {
    seedRates({ selected: ["USD", "EUR"] });
    localStorage.removeItem("conversionInput:v1");
    localStorage.setItem(
      "currentValues",
      JSON.stringify({ USD: 0, EUR: "invalid" }),
    );
    vi.stubGlobal("fetch", mockFailure());

    const first = renderHook(() => useCurrencyApp());
    expect(first.result.current.currentValues).toEqual({ USD: 0, EUR: 0 });

    first.unmount();
    localStorage.setItem(
      "currentValues",
      JSON.stringify({ USD: "invalid", EUR: "invalid" }),
    );
    const second = renderHook(() => useCurrencyApp());
    expect(second.result.current.currentValues).toEqual({ USD: 0, EUR: 0 });
  });

  it("keeps the anchor through add, replace, remove, and reorder", async () => {
    seedRates({
      fiat: fiatSnapshot({ USD: 1, EUR: 0.9, GBP: 0.8, CHF: 0.9 }),
    });
    vi.stubGlobal("fetch", mockFailure());
    const { result } = renderHook(() => useCurrencyApp());
    await waitFor(() => expect(result.current.hasError).toBe(true));

    act(() => result.current.removeCurrency(0));
    expect(result.current.currentValues).toEqual({ EUR: 90, BTC: 0.002 });

    act(() => result.current.replaceCurrency(0, "USD"));
    expect(result.current.currentValues).toEqual({
      USD: 100,
      BTC: 0.002,
    });

    act(() => result.current.addCurrency("GBP"));
    expect(result.current.currentValues.GBP).toBe(80);

    act(() => result.current.reorderCurrency(0, 1));
    expect(result.current.selectedCurrencies).toEqual(["BTC", "USD", "GBP"]);
    expect(result.current.currentValues).toEqual({
      USD: 100,
      BTC: 0.002,
      GBP: 80,
    });
    expect(localStorage.getItem("conversionInput:v1")).toBe(
      JSON.stringify({ version: 1, code: "USD", value: 100 }),
    );
  });

  it("writes selected currencies once per action in StrictMode", async () => {
    seedRates();
    vi.stubGlobal("fetch", mockFailure());
    const { result } = renderHook(() => useCurrencyApp(), { wrapper });
    await waitFor(() => expect(result.current.hasError).toBe(true));
    const setItem = vi.spyOn(Storage.prototype, "setItem");

    act(() => result.current.addCurrency("GBP"));
    expect(
      setItem.mock.calls.filter(([key]) => key === "selectedCurrencies"),
    ).toHaveLength(1);

    setItem.mockClear();
    act(() => result.current.replaceCurrency(0, "CHF"));
    expect(
      setItem.mock.calls.filter(([key]) => key === "selectedCurrencies"),
    ).toHaveLength(1);

    setItem.mockClear();
    act(() => result.current.removeCurrency(0));
    expect(
      setItem.mock.calls.filter(([key]) => key === "selectedCurrencies"),
    ).toHaveLength(1);

    setItem.mockClear();
    act(() => result.current.reorderCurrency(0, 1));
    expect(
      setItem.mock.calls.filter(([key]) => key === "selectedCurrencies"),
    ).toHaveLength(1);

    setItem.mockClear();
    act(() => result.current.resetCurrencies());
    expect(
      setItem.mock.calls.filter(([key]) => key === "selectedCurrencies"),
    ).toHaveLength(1);
    expect(result.current.currentValues).toEqual({ USD: 0, EUR: 0 });
    expect(JSON.parse(localStorage.getItem("conversionInput:v1") ?? "null")).toEqual({
      version: 1,
      code: "USD",
      value: 0,
    });
  });

  it("keeps refreshing through a joined and a queued refresh, then settles", async () => {
    const { fetchMock, calls } = mockGatedFetch();
    seedRates();
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useCurrencyApp(), { wrapper });

    // Automatic startup revalidation: one request per source, cached values still shown.
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(result.current.isRefreshing).toBe(true);
    expectOfflineValues(result);

    // A manual refresh during the automatic pass joins it and queues one forced pass.
    let manual!: Promise<void>;
    act(() => {
      manual = result.current.refreshRates();
    });
    expect(result.current.isRefreshing).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // The automatic pass succeeds with unchanged data; the forced pass starts at once.
    await act(async () => {
      succeed(calls.slice(0, 2));
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    expect(result.current.isRefreshing).toBe(true);
    expectOfflineValues(result);

    // The forced pass succeeds with new prices: values recalculate and the spinner stops.
    await act(async () => {
      succeed(calls.slice(2), 100_000, 0.8);
      await manual;
    });
    await waitFor(() => expect(result.current.isRefreshing).toBe(false));
    expect(result.current.currentValues).toEqual({ USD: 100, EUR: 80, BTC: 0.001 });
    expect(result.current.hasError).toBe(false);
  });

  it("finishes an in-flight refresh after unmount without errors", async () => {
    const { fetchMock, calls } = mockGatedFetch();
    seedRates();
    vi.stubGlobal("fetch", fetchMock);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const { unmount } = renderHook(() => useCurrencyApp(), { wrapper });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    unmount();
    await act(async () => {
      succeed(calls, 100_000, 0.8);
      await flushAsyncWork();
    });

    expect(consoleError).not.toHaveBeenCalled();
    // Valid data that arrives late is still kept for the next launch.
    expect(loadFiatSnapshot()?.rates.EUR).toBe(0.8);
    expect(loadCryptoSnapshot()?.coins.BTC?.price).toBe(100_000);
  });

  it("keeps the fiat currency when a coin shares its code", async () => {
    const coinImage = "https://example.com/mnt.png";
    seedRates({
      fiat: fiatSnapshot({ USD: 1, EUR: 0.9, MNT: 3400 }),
      crypto: {
        version: 1,
        coins: {
          MNT: { id: "mantle", name: "Mantle", image: coinImage, price: 0.2 },
        },
        fetchedAt: 1,
      },
      selected: ["USD", "EUR", "BTC", "MNT"],
    });
    vi.stubGlobal("fetch", mockFailure());

    const { result } = renderHook(() => useCurrencyApp());

    expect(result.current.currentValues.MNT).toBe(340_000);
    expect(result.current.availableCurrencies.MNT).toMatchObject({ isCrypto: false });
    expect(result.current.availableCurrencies.MNT?.icon).not.toBe(coinImage);
    await waitFor(() => expect(result.current.hasError).toBe(true));
    expect(result.current.currentValues.MNT).toBe(340_000);
  });
  it("moves legacy data into the new storage and removes the legacy copies", async () => {
    localStorage.setItem(
      "selectedCurrencies",
      JSON.stringify(["USD", "EUR", "BTC"]),
    );
    localStorage.setItem("currentValues", JSON.stringify({ USD: 100, EUR: 90 }));
    localStorage.setItem(
      "cryptoList",
      JSON.stringify({
        BTC: {
          id: "bitcoin",
          name: "Bitcoin",
          image: "https://example.com/btc.png",
          price: 50_000,
        },
      }),
    );
    localStorage.setItem("cryptoListTime", "1234");
    localStorage.setItem(
      "fiatRates:v1",
      JSON.stringify(fiatSnapshot({ USD: 1, EUR: 0.9 })),
    );
    const remove = vi.fn(async () => true);
    vi.stubGlobal("caches", { has: async () => false, delete: remove });
    vi.stubGlobal("fetch", mockFailure());

    const { result } = renderHook(() => useCurrencyApp());

    await waitFor(() => expect(result.current.hasError).toBe(true));
    expectOfflineValues(result);
    expect(
      JSON.parse(localStorage.getItem("conversionInput:v1") ?? "null"),
    ).toEqual({ version: 1, code: "USD", value: 100 });
    expect(loadCryptoSnapshot()?.coins.BTC?.price).toBe(50_000);
    expect(localStorage.getItem("cryptoRates:v1")).not.toBeNull();
    expect(localStorage.getItem("currentValues")).toBeNull();
    expect(localStorage.getItem("cryptoList")).toBeNull();
    expect(localStorage.getItem("cryptoListTime")).toBeNull();
    expect(remove.mock.calls).toEqual([["exchange-rates-cache"], ["crypto-cache"]]);
  });


  it("does not show a spinner when every cached source is fresh", async () => {
    seedRates({
      fiat: fiatSnapshot({ USD: 1, EUR: 0.9 }, Date.now()),
      crypto: cryptoSnapshot(50_000, Date.now()),
    });
    const fetchMock = mockSuccess();
    vi.stubGlobal("fetch", fetchMock);
    const refreshing: boolean[] = [];

    const { result } = renderHook(() => {
      const state = useCurrencyApp();
      refreshing.push(state.isRefreshing);
      return state;
    });

    await flushAsyncWork();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(refreshing).not.toContain(true);
    expect(result.current.isRefreshing).toBe(false);
  });

  it("writes favorites once per toggle, outside the state updater", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    vi.stubGlobal("fetch", mockFailure());

    const { result } = renderHook(() => useCurrencyApp(), { wrapper });

    act(() => {
      result.current.toggleFavorite("BTC");
    });

    const writes = setItem.mock.calls.filter(([key]) => key === "favorites");
    expect(writes).toHaveLength(1);
    expect(result.current.favorites).toEqual(["BTC"]);
  });
});
