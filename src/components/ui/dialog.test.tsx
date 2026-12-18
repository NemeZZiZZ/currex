import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { setLanguage, translations } from "@/i18n/translations";

import { Dialog, DialogContent, DialogFooter } from "./dialog";

function closeLabel(code: string) {
  const value = translations[code]?.close;
  if (!value) throw new Error(`Translation ${code}.close is missing`);
  return value;
}

describe("dialog close labels", () => {
  afterEach(() => {
    setLanguage("en");
  });

  it("names the header close button in the current language", () => {
    for (const code of ["en", "ru", "de"]) {
      setLanguage(code);
      const { unmount } = render(
        <Dialog open>
          <DialogContent>
            <span>body</span>
          </DialogContent>
        </Dialog>,
      );

      expect(
        screen.getByRole("button", { name: closeLabel(code) }),
        code,
      ).toBeInTheDocument();

      unmount();
    }
  });

  it("names the footer close button in the current language", () => {
    setLanguage("ru");
    render(
      <Dialog open>
        <DialogContent>
          <DialogFooter showCloseButton>
            <span>body</span>
          </DialogFooter>
        </DialogContent>
      </Dialog>,
    );

    expect(screen.getAllByRole("button", { name: "Закрыть" })).toHaveLength(2);
  });
});
