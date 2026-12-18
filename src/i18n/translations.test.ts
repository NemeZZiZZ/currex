import { afterEach, describe, expect, it } from "vitest";

import { setLanguage, translations } from "./translations";

const LOCALES = Object.keys(translations);

function english() {
  const value = translations.en;
  if (!value) throw new Error("English translations are missing");
  return value;
}

describe("translations", () => {
  afterEach(() => {
    setLanguage("en");
  });

  it("defines every English key in every locale as a non-empty string or a function", () => {
    const expectedKeys = Object.keys(english()).sort();

    for (const code of LOCALES) {
      const locale = translations[code];
      if (!locale) throw new Error(`Locale ${code} is missing`);

      expect(Object.keys(locale).sort(), code).toEqual(expectedKeys);
      for (const [key, value] of Object.entries(locale)) {
        if (typeof value === "string") {
          expect(value.trim().length, `${code}.${key}`).toBeGreaterThan(0);
        } else {
          expect(value, `${code}.${key}`).toBeTypeOf("function");
        }
      }
    }
  });

  it("titles the document in the selected language", () => {
    for (const code of LOCALES) {
      setLanguage(code);

      expect(document.title, code).toBe(translations[code]?.appTitle);
    }
  });

  it("points the manifest link and description at the selected language", () => {
    const link = document.createElement("link");
    link.rel = "manifest";
    link.href = "/manifest.webmanifest";
    const description = document.createElement("meta");
    description.name = "description";
    document.head.append(link, description);

    try {
      setLanguage("de");
      expect(link.getAttribute("href")).toBe("/manifest.de.webmanifest");
      expect(description.content).toBe(translations.de?.appDescription);

      setLanguage("en");
      expect(link.getAttribute("href")).toBe("/manifest.webmanifest");
      expect(description.content).toBe(english().appDescription);
    } finally {
      link.remove();
      description.remove();
    }
  });
});
