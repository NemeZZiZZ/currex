# currex — Multi-currency Calculator

A free, ad-free currency and crypto converter. Built as an installable PWA
that works offline.

I made it for my own needs when I got tired of seeing ads in every other
converter.

## Features

- **Fiat currencies** — 160+ currencies, live rates
- **Cryptocurrencies** — the top 1000 coins from CoinGecko, fetched
  page by page when the provider caps the page size
- **Favorites** — star currencies for quick access
- **Drag-and-drop** — reorder currencies by dragging the handle
- **Offline-first PWA** — installable; the last successfully downloaded rates
  stay available without a network and are refreshed in the background
- **15 languages** — English, Русский, 中文, हिन्दी, Español, Français, العربية,
  বাংলা, Português, 日本語, Deutsch, 한국어, Türkçe, Italiano, Indonesia
- **Theme switcher** — System / Light / Dark
- **App updates** — the app checks for new versions automatically and lets you
  install them from the settings menu
- **Responsive** — mobile-first, adapts to desktop

## Tech Stack

- **React 19** + **TypeScript**
- **Vite 8** + **vite-plugin-pwa**
- **Tailwind CSS v4** + **shadcn/ui** (base-ui)
- **@dnd-kit** (drag-and-drop)
- **Rubik** variable font
- **Vitest** + **Testing Library** (jsdom)

## Prerequisites

- **Node.js** 22.12+ (required by Vite 8)
- **pnpm** (`npm i -g pnpm`)

## Installation

```bash
pnpm install
```

## Development

```bash
pnpm dev              # PWA dev server at http://localhost:5173
```

## Testing

```bash
pnpm test             # run the suite once
pnpm test:watch       # re-run on changes
```

The suite covers number parsing and conversion, the validated rate snapshots,
the refresh queue, the offline-first app hook, and the PWA update state and UI.

## Production Build

```bash
pnpm build            # type-check + PWA build → dist/
```

The PWA build outputs an optimized bundle with a service worker, web app
manifest, and offline caching.

## Offline Behavior

- Every successfully downloaded (and validated) fiat and crypto response is
  saved locally together with its timestamp.
- On start the app shows the saved rates immediately, whatever their age, and
  refreshes them in the background. A source is refreshed automatically at most
  once an hour; **Refresh** in the app forces both sources.
- A failed or invalid response never replaces the saved rates — you keep the
  last good values and see a "couldn't update rates" notice.
- Currencies whose rate is not available yet are shown empty and are filled in
  as soon as a valid rate arrives; nothing is stored as a fake zero.
- Rates cached by earlier versions of the app are migrated on first launch. Their age
  is unknown (browsers do not keep the response date), so they are treated as stale
  and refreshed on the first launch with a connection; no update time is shown for
  them until then.

## App Updates

The app checks for a new version at startup, every 30 minutes, when the
browser comes back online, and when the tab becomes visible again. Once a new
version has been downloaded, a toast offers **Install update and restart**,
and the same action appears in the settings menu right above **About** — where
you can also run a check yourself. You decide when the new version is
activated; the app does not reload on its own.

## Deployment

### PWA (GitHub Pages)

Push to `main` — the `Deploy to GitHub Pages` workflow runs the tests, builds
and deploys automatically.

```bash
git push origin main
```

## APIs Used

| API                                                         | Purpose                 | Stored                                                                                                    |
| ----------------------------------------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------------- |
| [exchangerate-api.com](https://www.exchangerate-api.com/)   | Fiat currency rates     | Locally after each successful download; refreshed in the background at app start once older than 1 hour   |
| [CoinGecko](https://www.coingecko.com/)                     | Cryptocurrency prices   | Locally after each successful download; refreshed in the background at app start once older than 1 hour   |
| [CoinGecko](https://www.coingecko.com/)                   | Cryptocurrency prices | Locally after each successful download; refreshed automatically after 1 hour |

Currency flags are generated locally from currency codes (regional indicator
symbols) — no external request needed.

## Project Structure

```
src/
├── components/        # UI components (CurrencyList, CurrencyModal, etc.)
│   └── ui/            # shadcn/ui primitives
├── domain/            # pure logic: number parsing, conversion
├── services/          # rate snapshots (validation, storage, download), refresh queue
├── pwa/               # service-worker update state
├── hooks/             # useCurrencyApp, useTheme, usePullToRefresh, etc.
├── i18n/              # translations (15 languages)
├── utils/             # storage, flags, currencyNames
└── index.css          # Royal Sapphire theme (Tailwind v4)

.github/workflows/     # CI: deploy.yml (tests + build, GitHub Pages)
```

## License

MIT
