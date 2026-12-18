import { isRecord } from "@/domain/validation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { convert, parseLocalNumber } from "@/domain/currency";
import type { CryptoEntry } from "@/domain/currency";
import { getCurrencyName } from "@/utils/currencyNames";
import { currencyToFlag } from "@/utils/flags";
import { loadJSON, saveJSON } from "@/utils/storage";
import { useLanguage } from "@/hooks/useLanguage";
import { createRefreshQueue } from "@/services/refreshQueue";
import {
  fetchCryptoSnapshot,
  fetchFiatSnapshot,
  loadCryptoSnapshot,
  loadFiatSnapshot,
  migrateWorkboxSnapshots,
  persistLoadedSnapshots,
  removeLegacyRateData,
  saveCryptoSnapshot,
  saveFiatSnapshot,
} from "@/services/rateRepository";
import type {
  CryptoRatesSnapshot,
  FiatRatesSnapshot,
} from "@/services/rateRepository";

export type { CryptoEntry };

export interface AvailableCurrency {
  icon: string;
  name: string;
  isCrypto: boolean;
}

export interface CurrencyAppState {
  selectedCurrencies: string[];
  currentValues: Record<string, number>;
  availableCurrencies: Record<string, AvailableCurrency>;
  lastUpdate: Date | null;
  activeTab: string;
  isRefreshing: boolean;
  hasError: boolean;
  favorites: string[];
  handleInput: (code: string, value: string) => void;
  addCurrency: (code: string) => void;
  replaceCurrency: (index: number, newCode: string) => void;
  removeCurrency: (index: number) => void;
  reorderCurrency: (from: number, to: number) => void;
  resetCurrencies: () => void;
  setActiveTab: (tab: string) => void;
  refreshRates: () => Promise<void>;
  toggleFavorite: (code: string) => void;
  cryptoList: Record<string, CryptoEntry>;
}

interface ConversionInput {
  version: 1;
  code: string;
  value: number;
}

const CONVERSION_INPUT_KEY = "conversionInput:v1";
const REVALIDATE_AFTER_MS = 60 * 60 * 1000;
const DEFAULT_CURRENCIES = ["USD", "EUR"];

function initialSelectedCurrencies(): string[] {
  const saved = loadJSON<unknown>("selectedCurrencies", null);
  return Array.isArray(saved) &&
    saved.length > 0 &&
    saved.every((code) => typeof code === "string" && code.length > 0)
    ? saved
    : DEFAULT_CURRENCIES;
}

function initialConversionInput(selected: string[]): ConversionInput {
  const saved = loadJSON<unknown>(CONVERSION_INPUT_KEY, null);
  if (
    isRecord(saved) &&
    saved.version === 1 &&
    typeof saved.code === "string" &&
    saved.code.length > 0 &&
    typeof saved.value === "number" &&
    Number.isFinite(saved.value)
  ) {
    return {
      version: 1,
      code: saved.code,
      value: saved.value,
    };
  }

  const legacy = loadJSON<unknown>("currentValues", {});
  const valueFor = (code: string): unknown =>
    isRecord(legacy) ? legacy[code] : undefined;
  const nonZero = selected.find(
    (code) =>
      typeof valueFor(code) === "number" &&
      Number.isFinite(valueFor(code)) &&
      valueFor(code) !== 0,
  );
  const zero = selected.find((code) => valueFor(code) === 0);
  const code = nonZero ?? zero ?? selected[0] ?? "USD";
  const value = valueFor(code);

  return {
    version: 1,
    code,
    value: typeof value === "number" && Number.isFinite(value) ? value : 0,
  };
}

function isFresh(snapshot: { fetchedAt: number } | null): boolean {
  if (!snapshot) return false;
  const age = Date.now() - snapshot.fetchedAt;
  return age >= 0 && age < REVALIDATE_AFTER_MS;
}

export default function useCurrencyApp(): CurrencyAppState {
  const [selectedCurrencies, setSelectedCurrencies] = useState<string[]>(
    initialSelectedCurrencies,
  );
  const [fiatRates, setFiatRates] = useState<FiatRatesSnapshot | null>(
    loadFiatSnapshot,
  );
  const [cryptoSnapshot, setCryptoSnapshot] = useState<CryptoRatesSnapshot | null>(
    loadCryptoSnapshot,
  );
  const [conversionInput, setConversionInput] = useState<ConversionInput>(() =>
    initialConversionInput(initialSelectedCurrencies()),
  );
  const [activeTab, setActiveTab] = useState("fiat");
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [favorites, setFavorites] = useState<string[]>(() =>
    loadJSON<string[]>("favorites", []),
  );
  const fiatRef = useRef(fiatRates);
  const cryptoRef = useRef(cryptoSnapshot);
  const activeFetches = useRef(0);
  // The spinner follows requests that are actually in flight, so a refresh that
  // only reuses fresh snapshots does not make it flash.
  const trackFetch = useCallback(<T>(request: Promise<T>): Promise<T> => {
    activeFetches.current += 1;
    setIsRefreshing(true);
    return request.finally(() => {
      activeFetches.current -= 1;
      if (activeFetches.current === 0) setIsRefreshing(false);
    });
  }, []);
  const initialized = useRef(false);
  const locale = useLanguage();

  const commitFiat = useCallback((snapshot: FiatRatesSnapshot) => {
    fiatRef.current = snapshot;
    saveFiatSnapshot(snapshot);
    setFiatRates(snapshot);
  }, []);

  const commitCrypto = useCallback((snapshot: CryptoRatesSnapshot) => {
    cryptoRef.current = snapshot;
    saveCryptoSnapshot(snapshot);
    setCryptoSnapshot(snapshot);
  }, []);

  const runRefresh = useCallback(
    async (force: boolean) => {
      const fiatRequest =
        force || !isFresh(fiatRef.current)
          ? trackFetch(fetchFiatSnapshot()).then(commitFiat)
          : Promise.resolve();
      const cryptoRequest =
        force || !isFresh(cryptoRef.current)
          ? trackFetch(fetchCryptoSnapshot()).then(commitCrypto)
          : Promise.resolve();

      const results = await Promise.allSettled([fiatRequest, cryptoRequest]);
      setHasError(results.some((result) => result.status === "rejected"));
    },
    [commitCrypto, commitFiat],
  );
  const runRefreshRef = useRef(runRefresh);
  runRefreshRef.current = runRefresh;

  const refreshQueue = useRef<((force?: boolean) => Promise<void>) | null>(null);
  if (refreshQueue.current === null) {
    refreshQueue.current = createRefreshQueue((force) =>
      runRefreshRef.current(force),
    );
  }

  const requestRefresh = useCallback(
    (force = false) => refreshQueue.current?.(force) ?? Promise.resolve(),
    [],
  );

  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;

    void (async () => {
      try {
        if (!fiatRef.current || !cryptoRef.current) {
          const legacy = await migrateWorkboxSnapshots();
          if (!fiatRef.current && legacy.fiat) commitFiat(legacy.fiat);
          if (!cryptoRef.current && legacy.crypto) commitCrypto(legacy.crypto);
        }
      } catch {
        // Legacy cache migration is optional and must never block startup.
      } finally {
        // Whatever was read from the old storage now lives under the keys this
        // app owns, so the old copies can go.
        persistLoadedSnapshots(fiatRef.current, cryptoRef.current);
        if (loadJSON<unknown>(CONVERSION_INPUT_KEY, null) === null) {
          saveJSON(
            CONVERSION_INPUT_KEY,
            initialConversionInput(initialSelectedCurrencies()),
          );
        }
        await removeLegacyRateData({
          fiatCache: true,
          cryptoCache: true,
          cryptoList: true,
          currentValues: true,
        });
        await requestRefresh(false);
      }
    })();
  }, [commitCrypto, commitFiat, requestRefresh]);

  const currentValues = useMemo(() => {
    const values: Record<string, number> = {};
    selectedCurrencies.forEach((code) => {
      const value = convert(
        conversionInput.value,
        conversionInput.code,
        code,
        fiatRates?.rates ?? {},
        cryptoSnapshot?.coins ?? {},
      );
      if (value !== null) values[code] = value;
    });
    return values;
  }, [conversionInput, cryptoSnapshot, fiatRates, selectedCurrencies]);

  const lastUpdate = useMemo(() => {
    const timestamps = [fiatRates?.fetchedAt, cryptoSnapshot?.fetchedAt].filter(
      (timestamp): timestamp is number =>
        typeof timestamp === "number" && timestamp > 0,
    );
    return timestamps.length > 0
      ? new Date(Math.min(...timestamps))
      : null;
  }, [cryptoSnapshot, fiatRates]);

  const availableCurrencies = useMemo(() => {
    const available: Record<string, AvailableCurrency> = {};
    Object.keys(fiatRates?.rates ?? {}).forEach((code) => {
      available[code] = {
        icon: currencyToFlag(code) || "💱",
        name: getCurrencyName(code, locale) || code,
        isCrypto: false,
      };
    });
    Object.entries(cryptoSnapshot?.coins ?? {}).forEach(([code, crypto]) => {
      // A coin whose symbol equals a fiat code (e.g. MNT) stays behind the fiat
      // currency, mirroring `convert`.
      if (available[code]) return;
      available[code] = {
        icon: crypto.image || "◈",
        name: crypto.name,
        isCrypto: true,
      };
    });
    return available;
  }, [cryptoSnapshot, fiatRates, locale]);

  const handleInput = useCallback((code: string, value: string) => {
    const next = { version: 1 as const, code, value: parseLocalNumber(value) };
    setConversionInput(next);
    saveJSON(CONVERSION_INPUT_KEY, next);
  }, []);

  const commitSelectedCurrencies = useCallback((next: string[]) => {
    saveJSON("selectedCurrencies", next);
    setSelectedCurrencies(next);
  }, []);

  const addCurrency = useCallback(
    (code: string) => {
      if (selectedCurrencies.includes(code)) return;
      commitSelectedCurrencies([...selectedCurrencies, code]);
    },
    [commitSelectedCurrencies, selectedCurrencies],
  );

  const replaceCurrency = useCallback(
    (index: number, newCode: string) => {
      if (
        index < 0 ||
        index >= selectedCurrencies.length ||
        (newCode !== selectedCurrencies[index] &&
          selectedCurrencies.includes(newCode))
      ) {
        return;
      }
      const next = [...selectedCurrencies];
      next[index] = newCode;
      commitSelectedCurrencies(next);
    },
    [commitSelectedCurrencies, selectedCurrencies],
  );

  const removeCurrency = useCallback(
    (index: number) => {
      if (index < 0 || index >= selectedCurrencies.length) return;
      commitSelectedCurrencies(
        selectedCurrencies.filter((_, itemIndex) => itemIndex !== index),
      );
    },
    [commitSelectedCurrencies, selectedCurrencies],
  );

  const resetCurrencies = useCallback(() => {
    commitSelectedCurrencies(DEFAULT_CURRENCIES);
    const next = { version: 1 as const, code: "USD", value: 0 };
    setConversionInput(next);
    saveJSON(CONVERSION_INPUT_KEY, next);
  }, [commitSelectedCurrencies]);

  const reorderCurrency = useCallback(
    (from: number, to: number) => {
      if (
        from < 0 ||
        to < 0 ||
        from >= selectedCurrencies.length ||
        to >= selectedCurrencies.length ||
        from === to
      ) {
        return;
      }
      const next = [...selectedCurrencies];
      const [moved] = next.splice(from, 1);
      if (!moved) return;
      next.splice(to, 0, moved);
      commitSelectedCurrencies(next);
    },
    [commitSelectedCurrencies, selectedCurrencies],
  );

  const toggleFavorite = useCallback((code: string) => {
    // Storage is written outside the state updater: React may run an updater twice.
    const next = favorites.includes(code)
      ? favorites.filter((favorite) => favorite !== code)
      : [...favorites, code];
    saveJSON("favorites", next);
    setFavorites(next);
  }, [favorites]);

  const refreshRates = useCallback(async () => {
    await requestRefresh(true);
  }, [requestRefresh]);

  return {
    selectedCurrencies,
    currentValues,
    availableCurrencies,
    lastUpdate,
    activeTab,
    isRefreshing,
    hasError,
    favorites,
    handleInput,
    addCurrency,
    replaceCurrency,
    removeCurrency,
    reorderCurrency,
    resetCurrencies,
    setActiveTab,
    refreshRates,
    toggleFavorite,
    cryptoList: cryptoSnapshot?.coins ?? {},
  };
}
