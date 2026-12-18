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
});
