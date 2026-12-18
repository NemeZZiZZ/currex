import { isRecord, isValidRate } from "@/domain/validation";
import type { CryptoEntry } from "@/domain/currency";
import { loadJSON, saveJSON } from "@/utils/storage";

export interface FiatRatesSnapshot {
  version: 1;
  base: "USD";
  rates: Record<string, number>;
  fetchedAt: number;
}

export interface CryptoRatesSnapshot {
  version: 1;
  coins: Record<string, CryptoEntry>;
  fetchedAt: number;
}

export interface LegacySnapshots {
  fiat: FiatRatesSnapshot | null;
  crypto: CryptoRatesSnapshot | null;
}

export const FIAT_RATES_URL = "https://api.exchangerate-api.com/v4/latest/USD";
export const CRYPTO_RATES_URL =
  "https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=1000&page=1";

const FIAT_SNAPSHOT_KEY = "fiatRates:v1";
const CRYPTO_SNAPSHOT_KEY = "cryptoRates:v1";

/** Largest value `new Date()` can represent; anything above it is corrupt data. */
const MAX_TIMESTAMP_MS = 8_640_000_000_000_000;

function isValidTimestamp(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= MAX_TIMESTAMP_MS
  );
}

function isValidCryptoEntry(value: unknown): value is CryptoEntry {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === "string" &&
    value.id.trim().length > 0 &&
    typeof value.name === "string" &&
    value.name.trim().length > 0 &&
    typeof value.image === "string" &&
    value.image.trim().length > 0 &&
    isValidRate(value.price)
  );
}

function fiatSnapshotFromPayload(
  data: unknown,
  fetchedAt: number,
): FiatRatesSnapshot | null {
  if (!isRecord(data) || !isRecord(data.rates)) return null;

  const rates: Record<string, number> = {};
  for (const [code, value] of Object.entries(data.rates)) {
    if (code.trim().length === 0 || !isValidRate(value)) return null;
    rates[code] = value;
  }
  if (Object.keys(rates).length === 0) return null;

  rates.USD = 1;
  return { version: 1, base: "USD", rates, fetchedAt };
}

interface CoinPayload {
  id: string;
  symbol: string;
  name: string;
  image: string;
  current_price: number;
}

function isCoinPayload(value: unknown): value is CoinPayload {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    value.id.trim().length > 0 &&
    typeof value.symbol === "string" &&
    value.symbol.trim().length > 0 &&
    typeof value.name === "string" &&
    value.name.trim().length > 0 &&
    typeof value.image === "string" &&
    value.image.trim().length > 0 &&
    isValidRate(value.current_price)
  );
}

function cryptoSnapshotFromPayload(
  data: unknown,
  fetchedAt: number,
): CryptoRatesSnapshot | null {
  if (!Array.isArray(data)) return null;

  const coins: Record<string, CryptoEntry> = {};
  for (const value of data) {
    if (!isCoinPayload(value)) continue;
    const symbol = value.symbol.toUpperCase();
    if (symbol.length === 0 || coins[symbol]) continue;
    coins[symbol] = {
      id: value.id,
      name: value.name,
      image: value.image,
      price: value.current_price,
    };
  }

  return Object.keys(coins).length > 0 ? { version: 1, coins, fetchedAt } : null;
}

function validFiatSnapshot(value: unknown): FiatRatesSnapshot | null {
  if (
    !isRecord(value) ||
    value.version !== 1 ||
    value.base !== "USD" ||
    !isRecord(value.rates) ||
    !isValidTimestamp(value.fetchedAt)
  ) {
    return null;
  }

  const rates: Record<string, number> = {};
  for (const [code, rate] of Object.entries(value.rates)) {
    if (code.trim().length === 0 || !isValidRate(rate)) return null;
    rates[code] = rate;
  }
  if (Object.keys(rates).length === 0 || rates.USD !== 1) return null;

  return { version: 1, base: "USD", rates, fetchedAt: value.fetchedAt };
}

function validCryptoSnapshot(value: unknown): CryptoRatesSnapshot | null {
  if (
    !isRecord(value) ||
    value.version !== 1 ||
    !isRecord(value.coins) ||
    !isValidTimestamp(value.fetchedAt)
  ) {
    return null;
  }

  const coins: Record<string, CryptoEntry> = {};
  for (const [symbol, coin] of Object.entries(value.coins)) {
    if (symbol.length === 0 || !isValidCryptoEntry(coin)) return null;
    coins[symbol] = {
      id: coin.id,
      name: coin.name,
      image: coin.image,
      price: coin.price,
    };
  }

  return Object.keys(coins).length > 0
    ? { version: 1, coins, fetchedAt: value.fetchedAt }
    : null;
}

function legacyCryptoTimestamp(): number {
  try {
    const raw = localStorage.getItem("cryptoListTime");
    if (raw === null) return 0;
    const timestamp = Number(raw);
    return isValidTimestamp(timestamp) ? timestamp : 0;
  } catch {
    return 0;
  }
}

export function loadFiatSnapshot(): FiatRatesSnapshot | null {
  return validFiatSnapshot(loadJSON<unknown>(FIAT_SNAPSHOT_KEY, null));
}

export function loadCryptoSnapshot(): CryptoRatesSnapshot | null {
  const current = validCryptoSnapshot(
    loadJSON<unknown>(CRYPTO_SNAPSHOT_KEY, null),
  );
  if (current) return current;

  const legacyCoins = loadJSON<unknown>("cryptoList", null);
  if (!isRecord(legacyCoins)) return null;

  const coins: Record<string, CryptoEntry> = {};
  for (const [symbol, coin] of Object.entries(legacyCoins)) {
    if (symbol.length === 0 || !isValidCryptoEntry(coin)) return null;
    coins[symbol] = {
      id: coin.id,
      name: coin.name,
      image: coin.image,
      price: coin.price,
    };
  }
  if (Object.keys(coins).length === 0) return null;

  return {
    version: 1,
    coins,
    fetchedAt: legacyCryptoTimestamp(),
  };
}

export function saveFiatSnapshot(snapshot: FiatRatesSnapshot): void {
  saveJSON(FIAT_SNAPSHOT_KEY, snapshot);
}

export function saveCryptoSnapshot(snapshot: CryptoRatesSnapshot): void {
  saveJSON(CRYPTO_SNAPSHOT_KEY, snapshot);
}

/**
 * Copies snapshots that were read from the old storage under the keys the app
 * owns now, so that the old copies can be removed. Saved data is never replaced.
 */
export function persistLoadedSnapshots(
  fiat: FiatRatesSnapshot | null,
  crypto: CryptoRatesSnapshot | null,
): void {
  if (fiat && loadJSON<unknown>(FIAT_SNAPSHOT_KEY, null) === null) {
    saveFiatSnapshot(fiat);
  }
  if (crypto && loadJSON<unknown>(CRYPTO_SNAPSHOT_KEY, null) === null) {
    saveCryptoSnapshot(crypto);
  }
}

/** Parts of the storage that were written by earlier app versions. */
export interface LegacyRateData {
  fiatCache?: boolean;
  cryptoCache?: boolean;
  cryptoList?: boolean;
  currentValues?: boolean;
}

/**
 * Removes data written by earlier app versions once it has been migrated.
 * Every step is best effort: leftover data is harmless, a failing cleanup is not.
 */
export async function removeLegacyRateData(what: LegacyRateData): Promise<void> {
  const legacyCaches: [boolean | undefined, string][] = [
    [what.fiatCache, "exchange-rates-cache"],
    [what.cryptoCache, "crypto-cache"],
  ];
  if (typeof caches !== "undefined") {
    for (const [requested, name] of legacyCaches) {
      if (!requested) continue;
      try {
        await caches.delete(name);
      } catch {
        // Cache storage can be unavailable; the leftover cache is harmless.
      }
    }
  }

  const keys = [
    ...(what.cryptoList ? ["cryptoList", "cryptoListTime"] : []),
    ...(what.currentValues ? ["currentValues"] : []),
  ];
  for (const key of keys) {
    try {
      localStorage.removeItem(key);
    } catch {
      // Storage can be unavailable; the leftover key is harmless.
    }
  }
}

/** A rate request that neither answers nor fails is given up after this long. */
export const RATE_FETCH_TIMEOUT_MS = 15_000;

async function fetchJSON(
  url: string,
): Promise<{ response: Response; data: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RATE_FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Rate request failed with status ${response.status}`);
    }
    return { response, data: await response.json() };
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error("Rate request timed out");
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function downloadJSON(url: string): Promise<unknown> {
  return (await fetchJSON(url)).data;
}

/** Number of coins one refresh aims to collect. */
const CRYPTO_PAGE_TARGET = 1000;
/** Upper bound on requests per refresh, whatever page size the provider uses. */
const CRYPTO_MAX_PAGES = 10;

/**
 * CoinGecko may clamp `per_page` (observed: 100 whatever is requested) and then
 * ignore `page` for that request, so the first response decides how the rest is
 * fetched: its `per-page` header carries the effective page size. A failure on
 * any page rejects the whole download, so a partial list never replaces a good
 * saved snapshot.
 */
async function downloadCryptoMarkets(): Promise<unknown> {
  const first = await fetchJSON(CRYPTO_RATES_URL);
  if (!Array.isArray(first.data)) return first.data;

  const rows: unknown[] = [...first.data];
  const headerPageSize = Number(first.response.headers.get("per-page"));
  const pageSize =
    Number.isInteger(headerPageSize) && headerPageSize > 0 ? headerPageSize : 0;
  // Without a page size there is no safe way to request the next page; a page
  // shorter than the page size was already the last one.
  if (pageSize === 0 || rows.length < pageSize) return rows;

  const pageCount = Math.min(
    Math.ceil(CRYPTO_PAGE_TARGET / pageSize),
    CRYPTO_MAX_PAGES,
  );
  for (
    let page = 2;
    page <= pageCount && rows.length < CRYPTO_PAGE_TARGET;
    page++
  ) {
    const url = new URL(CRYPTO_RATES_URL);
    url.searchParams.set("per_page", String(pageSize));
    url.searchParams.set("page", String(page));
    const data = await downloadJSON(url.toString());
    if (!Array.isArray(data)) {
      throw new Error("Crypto markets response is invalid");
    }
    rows.push(...data);
    if (data.length < pageSize) break;
  }
  return rows.slice(0, CRYPTO_PAGE_TARGET);
}

export async function fetchFiatSnapshot(): Promise<FiatRatesSnapshot> {
  const snapshot = fiatSnapshotFromPayload(
    await downloadJSON(FIAT_RATES_URL),
    Date.now(),
  );
  if (!snapshot) throw new Error("Exchange rates response is invalid");
  return snapshot;
}

export async function fetchCryptoSnapshot(): Promise<CryptoRatesSnapshot> {
  const snapshot = cryptoSnapshotFromPayload(
    await downloadCryptoMarkets(),
    Date.now(),
  );
  if (!snapshot) throw new Error("Crypto markets response is invalid");
  return snapshot;
}

interface LegacyResponse {
  data: unknown;
  fetchedAt: number | null;
}

async function readLegacyResponse(
  cacheName: string,
  url: string,
): Promise<LegacyResponse | null> {
  try {
    if (typeof caches === "undefined") return null;
    // Opening a cache creates it, so look before opening: a user who never had
    // the old app must not end up with two empty legacy caches.
    if (typeof caches.has === "function" && !(await caches.has(cacheName))) {
      return null;
    }
    const cache = await caches.open(cacheName);
    const response = await cache.match(url);
    if (!response || response.status !== 200) return null;

    const date = Date.parse(response.headers.get("Date") ?? "");
    return {
      data: await response.clone().json(),
      fetchedAt: isValidTimestamp(date) ? date : null,
    };
  } catch {
    return null;
  }
}

export async function migrateWorkboxSnapshots(): Promise<LegacySnapshots> {
  const [fiatResponse, cryptoResponse] = await Promise.all([
    readLegacyResponse("exchange-rates-cache", FIAT_RATES_URL),
    readLegacyResponse("crypto-cache", CRYPTO_RATES_URL),
  ]);

  return {
    fiat: fiatResponse
      ? fiatSnapshotFromPayload(fiatResponse.data, fiatResponse.fetchedAt ?? 0)
      : null,
    crypto: cryptoResponse
      ? cryptoSnapshotFromPayload(
          cryptoResponse.data,
          cryptoResponse.fetchedAt ?? legacyCryptoTimestamp(),
        )
      : null,
  };
}
