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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidRate(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function isValidTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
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

async function downloadJSON(url: string): Promise<unknown> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`Rate request failed with status ${response.status}`);
  }
  return response.json() as Promise<unknown>;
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
    await downloadJSON(CRYPTO_RATES_URL),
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
