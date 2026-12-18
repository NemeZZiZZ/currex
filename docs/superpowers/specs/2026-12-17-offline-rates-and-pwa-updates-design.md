# Offline Rates and PWA Updates Design

Date: 2026-12-17
Status: Approved

## Intent

Currex must remain useful without a network connection after rates have been downloaded at least once. A failed refresh must never replace known-good rates or derived amounts with empty/zero values. The installed application must also detect new deployments and offer a reliable, user-initiated update action next to **About**.

The user selected the following combination:

- persistent local fiat and crypto snapshots;
- background revalidation with cache replacement only after a validated successful response;
- PWA update notification plus an explicit install/restart action, rather than an unexpected automatic reload;
- all direct libraries updated to their latest compatible releases, including major upgrades;
- regression tests and focused fixes for confirmed correctness and rendering problems.

## Goals

1. Restore the last valid fiat and crypto data immediately at startup, regardless of snapshot age.
2. Refresh stale data in the background; manual refresh must force both sources to bypass freshness checks.
3. Commit each source independently and only after HTTP success, parsing, and semantic validation.
4. Preserve the previous source snapshot and displayed values when its refresh fails.
5. Recalculate displayed amounts automatically when valid new rates arrive, using the last user-entered amount as the conversion anchor.
6. Make update detection and activation work in a live PWA session, with one shared update state for the toast and Settings menu.
7. Update all direct dependencies, regenerate the lockfile, and adapt code/configuration for breaking changes.
8. Add automated regression coverage for the offline, conversion, and update-state behavior.

## Non-goals and anti-goals

- No backend, user accounts, new rate provider, or historical-rate database.
- No automatic page reload while the user may be entering an amount.
- No broad visual redesign or migration away from the current React/Tailwind/Base UI stack.
- No currency-modal virtualization or pull-to-refresh animation rewrite unless required by a dependency upgrade.
- No deployment-platform migration, Vercel cleanup, or `deploy.sh` redesign.
- No silent replacement of valid cached data with zeros, empty objects, partial invalid payloads, or an HTTP error response.
- A service-worker cache must not compete with the application-owned rate snapshots or create misleading freshness.

## Constraints

- Preserve the GitHub Pages base path `/currex/` and the existing `generateSW` PWA strategy.
- Preserve the existing exchangerate-api and CoinGecko data sources.
- Support the current Node 22.21.1 and pnpm 10.33.0 toolchain.
- Add every new user-visible translation key to all 15 locale objects. The existing `refresh` key means **Refresh rates** and cannot be reused for application updates.
- Keep direct dependency versions aligned with their peers, especially Vite 8, `@vitejs/plugin-react` 6, and `vite-plugin-pwa` 2.
- Do not touch unrelated user/agent work or the separate `feat/beui-migration` branch.

## Approaches considered

### 1. Application-owned local snapshots + prompt PWA update — selected

Store validated fiat and crypto payloads in local storage, render them synchronously, and revalidate in the background. Use PWA `prompt` registration, periodic `registration.update()` checks, a toast, and a persistent Settings action.

Trade-offs: a small amount of explicit cache/schema code is required, but freshness, validation, migration, and recalculation are deterministic and testable. Update activation is reliable without interrupting input.

### 2. Workbox-only rate cache

Rely on `NetworkFirst`/runtime caching for offline API responses.

Rejected because response freshness and recalculation remain split between Workbox and React state. It is harder to guarantee that only semantically valid data replaces the last snapshot, and a cached response can be presented as freshly downloaded.

### 3. Fully automatic PWA activation

Activate a waiting service worker immediately and reload all controlled clients.

Rejected by the user because an unexpected reload can interrupt amount entry. The same local-snapshot design could be used, but it does not meet the preferred update UX.

## Part A: Offline-first rates and conversion state

### Snapshot format and migration

Introduce a small storage/domain module with explicit TypeScript types and validation. Use separate versioned keys for the two sources, for example:

```ts
interface FiatRatesSnapshot {
  version: 1;
  base: "USD";
  rates: Record<string, number>;
  fetchedAt: number;
}

interface CryptoRatesSnapshot {
  version: 1;
  coins: Record<string, CryptoListEntry>;
  fetchedAt: number;
}
```

Separate keys allow one source to commit without rewriting or deleting the other. The displayed update time is derived conservatively from the oldest loaded source timestamp when both exist; failed responses never advance a timestamp. The UI must distinguish refresh failure from the initial loading state.

Initialization is synchronous through lazy React state initialization:

1. Read and validate the new-format snapshots. Any age is acceptable for display.
2. If no new crypto snapshot exists, read the legacy `cryptoList` plus `cryptoListTime` as an in-memory fallback after validation.
3. For upgrades from the current release, if either new snapshot is absent, asynchronously attempt a one-time migration from the old named Workbox runtime caches (`exchange-rates-cache` and `crypto-cache`). Read the matching GET response through Cache Storage, parse a clone, and apply the same semantic validation as a network response. This preserves previously downloaded fiat data as well as crypto data for the first offline launch after the app update.
4. A validated Workbox migration may populate the new snapshot without a new network request because it preserves an already downloaded payload rather than refreshing it. Browsers keep only CORS-safelisted headers on cross-origin responses, and neither provider exposes `Date` (verified in Chrome against both APIs: only `cache-control`, `content-type`, `content-length`, `per-page` and `total` survive in Cache Storage), so a migrated fiat snapshot normally has no trustworthy time and is refreshed on the first launch with a connection. Use a valid response `Date` header for `fetchedAt` when a provider does expose one; for crypto, fall back to a valid legacy `cryptoListTime`. If neither exists, store timestamp `0`, treat the snapshot as stale, and do not display a fabricated update time. *(Amended at final review: the original wording assumed `Date` would be available.)*
5. All other new-format snapshots are written only after validated network success. Legacy data is never treated as a fresh network response.
6. Corrupt, unreadable, opaque, or semantically invalid legacy cache entries are ignored and can be replaced by a later successful download. A migration failure never blocks rendering or background revalidation.

### Fetch and commit rules

- A cached source younger than one hour may be reused during automatic startup revalidation. This is a freshness check, not an expiration limit: older data remains displayed and is refreshed in the background.
- Manual refresh always fetches both sources.
- Fetch requests use application-level network semantics (`cache: "no-store"`). Remove the exchangerate-api and CoinGecko `runtimeCaching` entries from Workbox so there is one authoritative rate cache.
- Serialize refreshes through one single-flight manager. An automatic call during an active refresh joins it. A manual call during an active forced refresh also joins it; a manual call during an active automatic refresh schedules exactly one forced refresh to run after the current attempt settles. Repeated manual clicks while that forced refresh is queued join the same queued request. This guarantees that every manual action either joins an actual forced request or queues one, prevents out-of-order commits, and avoids a request storm.
- Fiat success requires an OK response, a non-empty rates object, and finite positive numeric rates. Normalize the USD base rate to `1` without mutating a shared cached object.
- Crypto success requires an OK response and a non-empty array containing valid entries. Ignore malformed individual records; reject a payload with no usable records. A usable record has valid id/symbol/name data and a finite positive `current_price`.
- Set React state, write the source snapshot, and record `fetchedAt` only after validation succeeds.
- On network, HTTP, parse, or validation failure, do not write that source and do not clear its current state.
- A partial refresh may commit the successful source while retaining the failed source. Keep an error indicator until a subsequent refresh succeeds for both sources.
- Cached values remain visible during refresh and after failure; the existing spinner may indicate activity but must not replace the data with a loading/empty view.

### Conversion anchor instead of persisted derived values

Persist a small conversion anchor, for example:

```ts
interface ConversionInput {
  version: 1;
  code: string;
  value: number;
}
```

`currentValues` becomes a memoized projection of the anchor, selected currencies, fiat rates, and crypto rates. The conversion helper returns `number | null` for unavailable/invalid conversions; missing rates must not be converted into zero. Legitimate zero input remains zero.

This removes the destructive write path where failed conversion persisted zeros over all saved amounts. It also makes successful rate updates recalculate values automatically without an effect that rewrites derived state.

Migration from legacy `currentValues`:

- use the selected-currency order to find the first finite non-zero saved value and make it the anchor;
- if none is non-zero, use the first finite saved zero;
- otherwise use the first selected currency with value zero;
- leave legacy data untouched as a read-only fallback.

The anchor may reference a currency that was later removed or replaced. That hidden anchor is still sufficient to calculate all selected rows and avoids losing the amount during list edits. The next user edit establishes a new visible anchor.

Additional state corrections:

- initialize selected currencies and the anchor lazily to avoid the initial empty-list flash;
- derive `availableCurrencies` with `useMemo` rather than state plus an effect;
- remove side effects from `setSelectedCurrencies` updater functions;
- adding, replacing, reordering, and removing currencies no longer need to persist derived `currentValues`;
- input while rates are unavailable updates only the anchor and available rows, then recalculates when valid rates arrive.

### Focused correctness and performance fixes

- Extract and test number parsing and conversion as pure functions.
- Treat repeated `,` or `.` separators as thousands separators so `1,234,567` and `1.234.567` parse as `1234567`; preserve the existing single-decimal-separator behavior unless locale-aware handling is needed by a test.
- Reformat a focused field on blur even if its numeric value did not change.
- Cache `Intl.DisplayNames` instances per locale instead of constructing one per currency row.
- Keep formatting and precision behavior otherwise unchanged unless a dependency upgrade or regression test exposes a concrete defect.

## Part B: Reliable PWA updates

### Configuration and shared ownership

- Change `registerType` from `autoUpdate` to `prompt`; retain manual registration and the `/currex/` scope.
- Use one application-owned PWA update module/store. It registers the service worker once, exposes state through `useSyncExternalStore` or an equivalent single shared hook, and supplies check/install actions to both `App` consumers.
- `PWAUpdatePrompt` becomes presentational. It no longer owns a private registration.
- The store keeps `needRefresh` separate from toast dismissal: dismissing the toast must not discard the waiting-update action in Settings.

### Detection

- Register at application startup.
- On registration, retain the `ServiceWorkerRegistration` for update checks.
- Check automatically right after registration at startup, then every 30 minutes, when the document becomes visible, and when the browser comes back online. *(Startup check added at final review: it matches the approved approach and the README; registration alone only makes the browser re-check a script that is over 24 hours old.)*
- Automatic check failures preserve current state and may be logged; they must not interrupt the user.
- Manual check failures produce an explicit menu error state.
- Avoid duplicate timers/listeners in React StrictMode.

### Menu and toast behavior

Place one application-update item immediately before **About** in `SettingsFab`:

- normal: **Check for updates**;
- while checking: disabled checking label;
- no update found: **App is up to date** (a later check remains possible);
- check failed: **Could not check for updates** (retry remains possible);
- waiting update: **Install update and restart**.

A waiting update also opens the existing toast using `newVersionAvailable`. Its action installs the update; its close action only dismisses the toast. The Settings item remains available.

Installation sends the plugin's `SKIP_WAITING` request through `updateServiceWorker`. The waiting worker activates and the plugin reloads the controlled page. There is no separate download API: installation/precaching of the waiting worker is the download.

The offline-ready toast remains independent of update availability.

## Dependency and tooling upgrade

1. Update every direct dependency and devDependency to the latest release reported by pnpm, preserving the existing semver-range style and peer compatibility.
2. Expected majors include React 19.3, Base UI 1.9, Tailwind 4.3, Vite 8.4, TypeScript 7, `@vitejs/plugin-react` 6, and `vite-plugin-pwa` 2.
3. Use Vite 8's default Oxc minifier; remove the deprecated `build.minify: "esbuild"` override rather than adding a direct esbuild dependency.
4. Resolve all TypeScript, Base UI, PWA virtual-module, and generated-config changes required by the upgrades. Consult current library documentation before implementation changes.
5. Add current Vitest, jsdom, and Testing Library packages needed for unit/hook/component regression tests, plus `test`/`test:watch` scripts.
6. Run the tests in the deployment workflow before the production build.
7. Regenerate `pnpm-lock.yaml`; verify with frozen lockfile installation/build semantics.
8. Run `pnpm audit` after the upgrade. Fix remaining actionable vulnerabilities through compatible updates or narrowly justified overrides; report any residual upstream-only advisories rather than hiding them.

## Test and verification plan

### Automated regression tests

- Valid cached fiat and crypto snapshots of any age render at initialization.
- Legacy crypto cache remains usable offline even when older than one hour.
- Valid old Workbox fiat/crypto responses migrate when no new snapshot exists; invalid or opaque responses are ignored without blocking startup.
- Rejected, non-OK, malformed, and semantically invalid responses leave the previous snapshot and values unchanged.
- Successful fiat-only and crypto-only refreshes commit independently.
- Manual refresh forces both network requests even when cache is fresh.
- A manual refresh during an automatic refresh queues one forced pass; concurrent repeated manual calls do not create additional passes or out-of-order commits.
- New valid rates recalculate from the persisted conversion anchor.
- Missing conversion data yields unavailable/blank rows, never persisted zeros.
- Legacy `currentValues` migrates to the correct anchor.
- Repeated thousand separators parse correctly; normal decimal comma/dot input remains supported.
- Add/replace/remove/reorder operations do not perform StrictMode-unsafe side effects or lose the conversion anchor.
- PWA store tests with a mocked registration cover waiting update, toast dismissal, manual check success/failure, and install action.

### Build and browser verification

- Run the complete unit test suite and TypeScript production build.
- Inspect the generated service worker: prompt/SKIP_WAITING behavior exists and API runtime rate caches do not.
- Verify production-preview behavior with previously populated storage and blocked network: values and currency choices remain populated.
- Verify a successful mocked/network refresh changes the snapshot and derived values; a failed subsequent refresh leaves both intact.
- Verify update UI state in Settings next to About and ensure dismissing its toast does not remove the install action.
- Run a final dependency audit and summarize remaining non-actionable advisories, if any.

## Acceptance criteria

- After one successful download, disconnecting and reloading still shows usable fiat and crypto conversions, regardless of cache age.
- No failed request can clear or overwrite known-good rates or turn all derived values into zeros.
- Fresh successful data updates the relevant cache and recalculates all visible values from the last user input.
- Manual refresh actually contacts both providers.
- A deployed waiting worker produces a reachable update notification and an install/restart action next to About without requiring all app tabs to close.
- All direct libraries are current, lockfile and build are reproducible, regression tests pass, and any remaining audit limitations are explicitly reported.

## Builder discretion

Exact module/file names, cache-key strings, internal store implementation, and test-file layout may be chosen to match the existing code style. The observable behavior, validation/commit boundaries, migration semantics, prompt-based activation, and verification requirements above are not discretionary.
