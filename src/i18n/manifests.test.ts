import { describe, expect, it } from "vitest";

import { translations } from "./translations";

interface LocalizedManifest {
  name: string;
  description: string;
  lang: string;
  dir: string;
  start_url: string;
  display: string;
  orientation?: string;
  theme_color: string;
  background_color: string;
  icons: { src: string; sizes: string; type: string; purpose?: string }[];
}

/** Raw text of every localized manifest, keyed by its path relative to this file. */
const MANIFESTS = import.meta.glob<string>(
  "../../public/manifest.*.webmanifest",
  { eager: true, query: "?raw", import: "default" },
);

const LOCALES = Object.keys(translations).filter((code) => code !== "en");

function manifestPath(code: string): string {
  return `../../public/manifest.${code}.webmanifest`;
}

function readManifest(code: string): LocalizedManifest {
  const raw = MANIFESTS[manifestPath(code)];
  if (raw === undefined) throw new Error(`missing manifest for ${code}`);
  return JSON.parse(raw) as LocalizedManifest;
}

/** Everything that must not differ between languages. */
function structure(manifest: LocalizedManifest): string {
  return JSON.stringify({
    start_url: manifest.start_url,
    display: manifest.display,
    orientation: manifest.orientation,
    theme_color: manifest.theme_color,
    background_color: manifest.background_color,
    icons: manifest.icons,
  });
}

describe("localized web app manifests", () => {
  it("ships one manifest for every language besides English", () => {
    const files = Object.keys(MANIFESTS);

    for (const code of LOCALES) {
      expect(files, code).toContain(manifestPath(code));
    }
  });

  it("uses the translated name and description and the right text direction", () => {
    for (const code of LOCALES) {
      const manifest = readManifest(code);

      expect(manifest.name, code).toBe(translations[code]?.appTitle);
      expect(manifest.description, code).toBe(
        translations[code]?.appDescription,
      );
      expect(manifest.lang, code).toBe(code);
      expect(manifest.dir, code).toBe(code === "ar" ? "rtl" : "ltr");
    }
  });

  it("keeps icons, start URL and colors identical in every language", () => {
    const structures = LOCALES.map((code) => structure(readManifest(code)));
    const reference = structures[0];

    expect(reference).toBeDefined();
    expect(structures.every((value) => value === reference)).toBe(true);

    const manifest = readManifest(LOCALES[0] ?? "ru");
    expect(manifest.start_url).toBe("/currex/");
    expect(manifest.icons).toHaveLength(3);
  });
});
