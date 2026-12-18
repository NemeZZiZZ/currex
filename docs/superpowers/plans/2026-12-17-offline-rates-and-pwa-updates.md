# Offline Rates and PWA Updates Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Preserve validated fiat/crypto rates for offline use, recalculate safely from the last input, update all libraries, and provide reliable prompt-based PWA updates in Settings.

**Architecture:** A rate repository owns validation, versioned local snapshots, legacy migration, and network boundaries. A stable refresh queue serializes automatic and forced requests while `useCurrencyApp` derives all rows from one persisted conversion anchor. A separate singleton PWA store owns service-worker registration/update state and feeds both the toast and Settings menu.

**Tech Stack:** React 19, TypeScript 7, Vite 8, vite-plugin-pwa 2, Workbox, Vitest, jsdom, Testing Library, pnpm 10.33.0.

**Spec:** `docs/superpowers/specs/2026-12-17-offline-rates-and-pwa-updates-design.md`

## Global Constraints

- Preserve `/currex/`, `generateSW`, both existing rate providers, Node 22.21.1, and pnpm 10.33.0.
- Cached rates never expire for display; one hour is only an automatic-revalidation freshness window.
- Write a source snapshot only after validated network success, except validated preservation of an already downloaded legacy Workbox response.
- Failed conversion returns `null`, never zero; unavailable rows are omitted from `currentValues`.
- Manual refresh always forces both providers and uses the queue semantics in the spec.
- PWA activation is explicit; closing its toast must not remove the waiting-update menu action.
- Add every translation key to all 15 locales; never reuse `refresh` for app updates.
- Use Vite 8's default Oxc minifier; do not add a direct esbuild dependency.
- Do not touch unrelated workspace changes or `feat/beui-migration`.
- Run `pnpm test` and `pnpm build` before every task commit; commit only files owned by that task.

## Review Focus

1. **Same-currency conversion with no downloaded rates:** preserve the entered amount; Task 2 adds `convert(100, "USD", "USD", {}, {}) === 100`.
2. **Unavailable/corrupt Cache Storage or local storage:** ignore it without blocking startup; Task 3 adds throwing `caches.open` and malformed snapshot tests.
3. **Legacy data without a trustworthy timestamp:** treat timestamp `0` as stale and do not show 1970; Tasks 3 and 5 pin migration and `lastUpdate === null` behavior.
4. **Automatic refresh rejects while a manual refresh is queued:** still execute exactly one forced pass; Task 4 adds the rejection/queue test.
5. **Waiting PWA update whose toast is dismissed or checked without a registration:** retain install state and expose a retryable error respectively; Task 7 adds both store tests.

---

### Task 1: Upgrade the toolchain and establish the test harness

**Files:**
- Modify: `package.json`, `pnpm-lock.yaml`, `vite.config.ts`
- Modify if required by major upgrades: `tsconfig.app.json`, `tsconfig.node.json`, existing source files only for upgrade errors
- Create: `src/test/setup.ts`, `src/utils/storage.test.ts`
- Add docs: the approved spec and this plan

**Interfaces:**
- Produces: `pnpm test` (`vitest run`), `pnpm test:watch`, jsdom with Testing Library cleanup, and the existing `@` alias in tests.
- Consumes: current Vite/PWA configuration; later tasks extend the same config.

- [ ] **Step 1: Update every direct package and add test dependencies**

Run:

```bash
pnpm up --latest
pnpm add -D vitest@latest jsdom@latest @testing-library/react@latest @testing-library/jest-dom@latest @testing-library/user-event@latest
```

Check current documentation for any upgrade error before changing APIs. Keep Vite/plugin-react/PWA peer versions aligned.

- [ ] **Step 2: Adapt Vite and TypeScript configuration**

Import `defineConfig` from `vitest/config`, add `test: { environment: "jsdom", setupFiles: ["./src/test/setup.ts"] }`, and remove `build.minify: "esbuild"`. Keep PWA plugins in the config so virtual PWA modules resolve in later tests. Resolve only concrete TypeScript 7/Vite 8 diagnostics.

- [ ] **Step 3: Add harness verification tests**

`src/test/setup.ts` imports `@testing-library/jest-dom/vitest` and explicitly runs Testing Library `cleanup`, `localStorage.clear()`, and mock restoration after each test (Vitest globals remain disabled).

Add `src/utils/storage.test.ts` proving corrupted JSON returns the fallback and a throwing storage write does not escape `saveJSON`:

```ts
expect(loadJSON("broken", { ok: true })).toEqual({ ok: true });
expect(() => saveJSON("value", 1)).not.toThrow();
```

- [ ] **Step 4: Verify the upgraded baseline**

Run `pnpm test` and `pnpm build`. Expect tests PASS and a production build with no esbuild-minifier deprecation. Record any library adaptation in the commit message.

- [ ] **Step 5: Commit**

```bash
git add package.json pnpm-lock.yaml vite.config.ts tsconfig*.json src/test/setup.ts src/utils/storage.test.ts docs/superpowers
git commit -m "build: upgrade toolchain and add test harness"
```

### Task 2: Extract safe number parsing and conversion

**Files:**
- Create: `src/domain/currency.ts`, `src/domain/currency.test.ts`
- Modify later in Task 5: `src/hooks/useCurrencyApp.ts`

**Interfaces:**
- Produces:

```ts
export interface CryptoEntry { id: string; name: string; image: string; price: number }
export function parseLocalNumber(value: string): number;
export function convert(
  amount: number,
  fromCurrency: string,
  toCurrency: string,
  exchangeRates: Record<string, number>,
  cryptoList: Record<string, CryptoEntry>,
): number | null;
```

- [ ] **Step 1: Write failing parser/converter tests**

Cover exact cases:

```ts
expect(parseLocalNumber("1,234,567")).toBe(1234567);
expect(parseLocalNumber("1.234.567")).toBe(1234567);
expect(parseLocalNumber("1,234,567.89")).toBe(1234567.89);
expect(parseLocalNumber("1.234.567,89")).toBe(1234567.89);
expect(parseLocalNumber("100,5")).toBe(100.5);
expect(convert(100, "USD", "USD", {}, {})).toBe(100);
expect(convert(100, "USD", "EUR", { USD: 1, EUR: 0.9 }, {})).toBe(90);
expect(convert(1, "BTC", "USD", { USD: 1 }, { BTC: crypto(50_000) })).toBe(50_000);
expect(convert(100, "USD", "EUR", {}, {})).toBeNull();
expect(convert(0, "USD", "EUR", { USD: 1, EUR: 0.9 }, {})).toBe(0);
```

Use a local `crypto(price)` test helper with valid id/name/image fields.

- [ ] **Step 2: Run tests and confirm the failure**

Run `pnpm test src/domain/currency.test.ts`. Expect module-not-found FAIL before implementation.

- [ ] **Step 3: Implement the pure functions**

Remove whitespace including NBSP/narrow NBSP. With both separator types, the last is decimal; with repeated copies of the only separator, treat all as grouping. Preserve the current single-separator decimal behavior. Reject non-finite amounts/rates and non-positive rates with `null`; handle identical codes before lookup.

- [ ] **Step 4: Verify and commit**

Run `pnpm test src/domain/currency.test.ts`, then the global checks. Commit only the new domain files:

```bash
git commit -m "fix: preserve conversion inputs without valid rates"
```

### Task 3: Add validated snapshots, downloads, and legacy migration

**Files:**
- Create: `src/services/rateRepository.ts`, `src/services/rateRepository.test.ts`
- Consume: `src/domain/currency.ts`, `src/utils/storage.ts`

**Interfaces:**
- Produces:

```ts
export interface FiatRatesSnapshot { version: 1; base: "USD"; rates: Record<string, number>; fetchedAt: number }
export interface CryptoRatesSnapshot { version: 1; coins: Record<string, CryptoEntry>; fetchedAt: number }
export interface LegacySnapshots { fiat: FiatRatesSnapshot | null; crypto: CryptoRatesSnapshot | null }
export const FIAT_RATES_URL: string;
export const CRYPTO_RATES_URL: string;
export function loadFiatSnapshot(): FiatRatesSnapshot | null;
export function loadCryptoSnapshot(): CryptoRatesSnapshot | null;
export function saveFiatSnapshot(snapshot: FiatRatesSnapshot): void;
export function saveCryptoSnapshot(snapshot: CryptoRatesSnapshot): void;
export function fetchFiatSnapshot(): Promise<FiatRatesSnapshot>;
export function fetchCryptoSnapshot(): Promise<CryptoRatesSnapshot>;
export function migrateWorkboxSnapshots(): Promise<LegacySnapshots>;
```

- [ ] **Step 1: Write failing validation and migration tests**

Use local storage, mocked `fetch`, and mocked Cache Storage to pin:

- any-age valid snapshots load; NaN/non-positive rates, negative/NaN timestamps, and malformed records return `null` (timestamp `0` remains valid for legacy-unknown freshness);
- legacy `cryptoList`/`cryptoListTime` loads at any age;
- non-OK, malformed JSON, empty rates, and no-valid-coin downloads reject without calling `localStorage.setItem`;
- valid fiat download adds `USD: 1`; valid crypto download keeps the first entry for duplicate symbols;
- old caches are exactly `exchange-rates-cache` and `crypto-cache`, matched with the exported provider URLs;
- a valid cached response uses its `Date` header; absent fiat date produces `fetchedAt: 0`; crypto falls back to legacy `cryptoListTime`;
- opaque/non-200 responses, `caches === undefined`, and throwing `caches.open()` produce null migration entries and never reject startup.

- [ ] **Step 2: Run the repository suite and confirm FAIL**

Run `pnpm test src/services/rateRepository.test.ts`; expect module-not-found.

- [ ] **Step 3: Implement the repository boundary**

Use keys `fiatRates:v1` and `cryptoRates:v1`. Fetch with `cache: "no-store"`, require `response.ok`, parse unknown data, normalize/validate before returning a snapshot with `Date.now()`. Keep fetch functions side-effect-free; callers explicitly save validated snapshots.

For migration, guard Cache Storage access, open only the two old cache names, clone and validate matching responses, and return data without writing or deleting legacy caches. Use timestamp `0` when no trustworthy date exists.

- [ ] **Step 4: Verify and commit**

Run the repository suite and global checks. Commit:

```bash
git commit -m "feat: add validated offline rate snapshots"
```

### Task 4: Serialize automatic and forced refreshes

**Files:**
- Create: `src/services/refreshQueue.ts`, `src/services/refreshQueue.test.ts`

**Interfaces:**

```ts
export function createRefreshQueue(
  run: (force: boolean) => Promise<void>,
): (force?: boolean) => Promise<void>;
```

- [ ] **Step 1: Write deferred-promise queue tests**

Pin the exact sequence of `force` arguments:

```ts
// auto + two manual calls while auto is pending, after auto settles
expect(calls).toEqual([false, true]);

// manual while a forced pass is active joins it
expect(calls).toEqual([true]);

// auto rejects with one manual pass queued
await expect(manual).resolves.toBeUndefined();
expect(calls).toEqual([false, true]);
```

Also prove an automatic call during any active pass adds no request and that the next call after all promises settle starts normally.

- [ ] **Step 2: Confirm FAIL, then implement the queue**

Run `pnpm test src/services/refreshQueue.test.ts`. Implement one active promise, its `force` flag, and at most one queued forced promise. The queued pass must start after the active attempt settles even when it rejects; subsequent callers join the active forced pass.

- [ ] **Step 3: Verify and commit**

Run the queue suite and global checks:

```bash
git commit -m "fix: serialize automatic and manual rate refreshes"
```

### Task 5: Make `useCurrencyApp` offline-first

**Files:**
- Modify: `src/hooks/useCurrencyApp.ts`, `vite.config.ts`
- Create: `src/hooks/useCurrencyApp.test.tsx`
- Consume: Tasks 2–4 interfaces

**Interfaces:**
- Preserve `CurrencyAppState` and `refreshRates(): Promise<void>` for `App`.
- Re-export `CryptoEntry` from its new domain location for existing components.
- `currentValues` remains `Record<string, number>` but omits unavailable conversions.
- Add internal persisted `ConversionInput { version: 1; code: string; value: number }` under `conversionInput:v1`.

- [ ] **Step 1: Write failing hook integration tests**

Use `renderHook`, `act`, `waitFor`, controlled fetch responses, and real local storage. Pin at least:

```ts
// stale fiat EUR=0.9, BTC=$50k, anchor USD=100, both fetches reject
expect(result.current.currentValues).toEqual({ USD: 100, EUR: 90, BTC: 0.002 });
expect(loadFiatSnapshot()?.rates.EUR).toBe(0.9); // unchanged after failure

// successful arrival after input before rates
expect(result.current.currentValues).toEqual({ USD: 100, EUR: 90, BTC: 0.002 });

// fresh cache + one manual refresh
expect(fiatFetchCount).toBe(1);
expect(cryptoFetchCount).toBe(1);

// fiat succeeds while crypto fails
expect(loadFiatSnapshot()?.rates.EUR).toBe(0.8);
expect(loadCryptoSnapshot()?.coins.BTC?.price).toBe(50_000);

// migrated snapshots with fetchedAt=0
expect(result.current.lastUpdate).toBeNull();
```

Also test legacy `currentValues` chooses the first finite non-zero value in selected order, zero fallback works, no failed conversion writes legacy zeros, and add/replace/remove/reorder preserve the anchor. Wrap a mutation test in `StrictMode` and assert one selected-list storage write per action.

- [ ] **Step 2: Run the hook suite against the old hook and confirm failures**

Run `pnpm test src/hooks/useCurrencyApp.test.tsx`; expected failures include absent fiat restoration, zero overwrites, and missing recalculation.

- [ ] **Step 3: Refactor initialization and derived state**

Lazy-load selected currencies (`["USD", "EUR"]` fallback) and both snapshots. Initialize the anchor from `conversionInput:v1`, then legacy `currentValues` using the spec's ordering. Derive `currentValues` and `availableCurrencies` with `useMemo`; derive `lastUpdate` from the oldest positive source timestamp, returning `null` when no positive timestamp exists.

Keep latest snapshots in refs for freshness/commit decisions. `handleInput` saves only the anchor. Selected-list updaters contain no storage or other React side effects; resetting stores USD/0. A hidden anchor remains valid after list edits.

- [ ] **Step 4: Integrate migration and the stable refresh queue**

On mount, await legacy Workbox migration only for absent sources, save/set valid migrated snapshots, then request an automatic refresh. Keep one queue in a ref whose callback invokes the latest refresh implementation. Automatic refresh skips sources newer than one hour; forced refresh downloads both. Commit each fulfilled source independently, save it, update its ref/state, and set `hasError` if either source failed. Track joined/queued calls with a pending counter so `isRefreshing` remains accurate.

- [ ] **Step 5: Remove competing Workbox API caching**

Delete both API `runtimeCaching` entries from `vite.config.ts`; retain asset precaching and leave registration mode unchanged until Task 8.

- [ ] **Step 6: Verify and commit**

Run the hook suite, full tests, and build. Inspect `dist/sw.js` for absence of both provider hosts. Commit:

```bash
git commit -m "fix: keep downloaded rates usable offline"
```

### Task 6: Fix focused display issues and rate-error copy

**Files:**
- Modify: `src/components/CurrencyItem.tsx`, `src/components/UpdateInfo.tsx`, `src/utils/currencyNames.ts`, `src/i18n/translations.ts`
- Create: `src/components/CurrencyItem.test.tsx`, `src/components/UpdateInfo.test.tsx`, `src/utils/currencyNames.test.ts`

- [ ] **Step 1: Write failing UI and memoization tests**

- Enter `00100,5` into a `CurrencyItem` whose numeric value is `100.5`, blur, and assert the raw editing text is replaced by the expected locale-formatted value.
- Render `UpdateInfo` with `hasError` and assert `ratesUpdateFailed` appears and `loadingRates` does not.
- Spy on `Intl.DisplayNames` construction, call `getCurrencyName` repeatedly for one locale, change locale, and assert one construction per locale.

- [ ] **Step 2: Confirm failures and implement focused changes**

Extract one formatter used by the existing effect and a new blur handler; do not overwrite a field while it remains focused. Add `ratesUpdateFailed` to `Translations` and every locale, using it for `hasError`. Cache `Intl.DisplayNames` instances in a `Map<string, Intl.DisplayNames>` while preserving fallback-to-code behavior.

- [ ] **Step 3: Verify and commit**

Run component/util suites and global checks:

```bash
git commit -m "fix: restore field formatting and rate error status"
```

### Task 7: Implement a shared PWA update store

**Files:**
- Create: `src/pwa/updateStore.ts`, `src/pwa/updateStore.test.ts`, `src/hooks/usePWAUpdates.ts`, `src/vite-env.d.ts`

**Interfaces:**

```ts
export type UpdateCheckStatus = "idle" | "checking" | "up-to-date" | "error";
export interface PWAUpdateController {
  needRefresh: boolean;
  offlineReady: boolean;
  updateToastDismissed: boolean;
  checkStatus: UpdateCheckStatus;
  checkForUpdates(): Promise<void>;
  installUpdate(): Promise<void>;
  dismissPrompt(): void;
}
export function usePWAUpdates(): PWAUpdateController;
```

`updateStore.ts` exports `UpdateCheckStatus`, `PWAUpdateController`, the singleton store, and a factory accepting a `registerSW`-compatible function so tests do not depend on a real service worker. `usePWAUpdates.ts` re-exports the controller type and the React hook.

- [ ] **Step 1: Write failing store tests**

Capture registration callbacks from an injected mock and verify:

- repeated initialization registers once and creates one interval/listener set;
- `onNeedRefresh` sets `needRefresh`; `dismissPrompt` hides both prompt kinds but leaves `needRefresh === true`;
- manual no-update resolves to `up-to-date`; rejection or absent registration resolves to retryable `error` rather than throwing into UI;
- a still-installing registration does not claim `up-to-date`;
- install calls the returned update function with `true`;
- 30 minutes, a visible `visibilitychange`, and `online` each trigger `registration.update()`; failures from automatic checks preserve state;
- dispose removes listeners/timers for isolated tests.

- [ ] **Step 2: Confirm FAIL and implement the singleton/factory**

Use immutable snapshots and `useSyncExternalStore`. Register through `virtual:pwa-register` with `immediate: true`, `onRegisteredSW`, `onNeedRefresh`, `onOfflineReady`, and `onRegisterError`. Separate manual `checking` status from quiet automatic checks. Skip checks while one is active or an update is already waiting. After `registration.update()`, report `up-to-date` only when neither `installing` nor `waiting` exists.

Add `src/vite-env.d.ts` references for `vite/client` and `vite-plugin-pwa/client`.

- [ ] **Step 3: Implement the React adapter and verify**

`usePWAUpdates` initializes in an effect, subscribes to the singleton, and returns stable store actions with the current snapshot. Run store tests and global checks.

- [ ] **Step 4: Commit**

```bash
git commit -m "feat: add shared PWA update state"
```

### Task 8: Wire prompt-based updates into Settings and the toast

**Files:**
- Modify: `vite.config.ts`, `src/App.tsx`, `src/components/PWAUpdatePrompt.tsx`, `src/components/SettingsFab.tsx`, `src/i18n/translations.ts`
- Create: `src/components/PWAUpdatePrompt.test.tsx`, `src/components/SettingsFab.test.tsx`

**Interfaces:**
- Consume `PWAUpdateController` from Task 7; pass one controller from `App` into both consumers.

- [ ] **Step 1: Write failing component tests**

Using a mocked controller, assert:

- waiting update renders `newVersionAvailable` and `installUpdate`; clicking calls `installUpdate`, closing calls `dismissPrompt`;
- Settings places the update item immediately before About; normal/checking/up-to-date/error labels match `checkStatus`;
- clicking normal/error calls `checkForUpdates`; checking is disabled; waiting calls `installUpdate`;
- offline-ready rendering remains independent of update availability.

- [ ] **Step 2: Confirm failures, then wire the UI**

Make `PWAUpdatePrompt` presentational and remove its private `useRegisterSW`. Show update only when `needRefresh && !updateToastDismissed`; keep offline-ready visibility separate. Replace its update button copy with `installUpdate`.

Add the Settings item directly before About, with download/refresh icons and this action:

```ts
needRefresh ? void installUpdate() : void checkForUpdates()
```

Only `checking` disables the item; up-to-date and error remain clickable for a new check.

- [ ] **Step 3: Add all copy and enable prompt registration**

Add `checkForUpdates`, `checkingForUpdates`, `appUpToDate`, `appUpdateCheckFailed`, and `installUpdate` to the interface and all 15 locale objects. Set `registerType: "prompt"` and retain `injectRegister: false`.

- [ ] **Step 4: Verify UI and generated worker**

Run the new suites, all tests, and build. Inspect `dist/sw.js` for a `SKIP_WAITING` message listener and no unconditional automatic skip-waiting behavior. Commit:

```bash
git commit -m "feat: offer PWA updates from settings"
```

### Task 9: CI, documentation, and full release verification

**Files:**
- Modify: `.github/workflows/deploy.yml`, `README.md`
- Modify only if needed: dependency overrides/lockfile for actionable audit findings

- [ ] **Step 1: Gate deployment with regression tests**

Add `pnpm test` after frozen-lockfile installation and before `pnpm build`. Update README offline/update descriptions to match persistent snapshots and user-initiated install/restart; do not claim fully automatic activation.

- [ ] **Step 2: Run reproducibility and static checks**

Run:

```bash
pnpm install --frozen-lockfile
pnpm test
pnpm build
git diff --check
pnpm outdated
```

Expect no outdated direct packages (a newer release published during work may be updated and re-verified). Confirm the generated worker has prompt activation and no API runtime caches.

- [ ] **Step 3: Verify real offline behavior in production preview**

Serve `dist` locally, use a browser automation session at `/currex/`, seed valid old snapshots plus `conversionInput:v1`, block both provider hosts, and reload. Assert populated fiat/crypto values and currency choices, visible refresh-failure copy, and no zeroed snapshot. Then allow successful controlled responses and assert recalculation; fail a later refresh and assert the successful values/snapshot remain unchanged.

- [ ] **Step 4: Audit dependencies and review the final diff**

Run `pnpm audit --json`, summarize counts by severity, and apply only compatible updates or narrow overrides for actionable issues. Re-run tests/build after any change. Do not hide residual upstream-only advisories; report them explicitly. Review the complete diff against the spec and ensure no unrelated files are staged.

- [ ] **Step 5: Commit and report**

```bash
git commit -m "ci: test offline and update behavior before deploy"
```

Report test/build/audit results, changed dependency majors, offline and PWA behavior, and any verification that could not be exercised against a real second deployment.
