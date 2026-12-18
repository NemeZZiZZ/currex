import { isValidRate } from "@/domain/validation";
export interface CryptoEntry {
  id: string;
  name: string;
  image: string;
  price: number;
}

/**
 * Parses a locale-formatted number. When both separators are present, the
 * last one is decimal; repeated copies of one separator are grouping marks.
 */
/** Parses user input; a typed minus sign is ignored, amounts are never negative. */
export function parseLocalNumber(value: string): number {
  return Math.abs(parseSignedLocalNumber(value));
}

function parseSignedLocalNumber(value: string): number {
  const normalized = value.replace(/[\s\u00A0\u202F]/g, "");
  const lastComma = normalized.lastIndexOf(",");
  const lastDot = normalized.lastIndexOf(".");

  let parsable = normalized;
  if (lastComma !== -1 && lastDot !== -1) {
    const decimalSeparator = lastComma > lastDot ? "," : ".";
    const groupingSeparator = decimalSeparator === "," ? "." : ",";
    parsable = normalized
      .replace(new RegExp(`\\${groupingSeparator}`, "g"), "")
      .replace(new RegExp(`\\${decimalSeparator}`, "g"), ".");
  } else if (lastComma !== -1) {
    parsable =
      normalized.indexOf(",") === lastComma
        ? normalized.replace(",", ".")
        : normalized.replace(/,/g, "");
  } else if (lastDot !== -1) {
    parsable =
      normalized.indexOf(".") === lastDot
        ? normalized
        : normalized.replace(/\./g, "");
  }

  const parsed = Number.parseFloat(parsable);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Converts through USD; null means the needed valid rates are unavailable. */
export function convert(
  amount: number,
  fromCurrency: string,
  toCurrency: string,
  exchangeRates: Record<string, number>,
  cryptoList: Record<string, CryptoEntry>,
): number | null {
  if (!Number.isFinite(amount)) return null;
  if (fromCurrency === toCurrency) return amount;

  const hasFromCrypto = Object.prototype.hasOwnProperty.call(
    cryptoList,
    fromCurrency,
  );
  const hasToCrypto = Object.prototype.hasOwnProperty.call(
    cryptoList,
    toCurrency,
  );
  const fromRate = exchangeRates[fromCurrency];
  const toRate = exchangeRates[toCurrency];
  // A coin whose symbol equals a fiat code (e.g. MNT: Mantle vs the Mongolian
  // tugrik) must not shadow the fiat currency; the coin is only a fallback.
  const fromCrypto =
    !isValidRate(fromRate) && hasFromCrypto ? cryptoList[fromCurrency] : undefined;
  const toCrypto = !isValidRate(toRate) && hasToCrypto ? cryptoList[toCurrency] : undefined;

  let amountInUsd: number;
  if (fromCrypto) {
    if (!isValidRate(fromCrypto.price)) return null;
    amountInUsd = amount * fromCrypto.price;
  } else {
    if (!isValidRate(fromRate)) return null;
    amountInUsd = amount / fromRate;
  }

  let result: number;
  if (toCrypto) {
    if (!isValidRate(toCrypto.price)) return null;
    result = amountInUsd / toCrypto.price;
  } else {
    if (!isValidRate(toRate)) return null;
    result = amountInUsd * toRate;
  }

  return Number.isFinite(result) ? result : null;
}
