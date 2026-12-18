import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import UpdateInfo from "@/components/UpdateInfo";
import {
  getCurrentLanguage,
  setLanguage,
  translations,
  type Translations,
} from "@/i18n/translations";

const t = (): Translations => {
  const result = translations[getCurrentLanguage()];
  if (!result) throw new Error("current language has no translations");
  return result;
};

// Testing Library queries are typed as nullable; the refresh button is the
// single element under test, so a missing one is a test failure by itself.
function refreshButton(): HTMLButtonElement {
  const button = screen.getByRole("button", { name: t().refresh });
  if (!button) throw new Error("refresh button not rendered");
  return button as HTMLButtonElement;
}

describe("UpdateInfo rate status", () => {
  it("shows a failure message instead of claiming rates are loading", () => {
    render(
      <UpdateInfo
        lastUpdate={null}
        hasError
        onRefresh={vi.fn()}
      />,
    );

    expect(refreshButton()).toHaveTextContent(t().ratesUpdateFailed);
    expect(refreshButton()).not.toHaveTextContent(t().loadingRates);
  });

  it("shows loading only while rates have never been received", () => {
    render(<UpdateInfo lastUpdate={null} onRefresh={vi.fn()} />);

    expect(refreshButton()).toHaveTextContent(t().loadingRates);
  });

  it("shows the last successful update time", () => {
    const lastUpdate = new Date(Date.now() - 30_000);

    render(<UpdateInfo lastUpdate={lastUpdate} onRefresh={vi.fn()} />);

    expect(refreshButton()).toHaveTextContent(t().updatedJustNow);
  });

  it("formats an old update time in the in-app language", () => {
    const lastUpdate = new Date(Date.now() - 30 * 60 * 60 * 1000);
    setLanguage("de");
    try {
      render(<UpdateInfo lastUpdate={lastUpdate} onRefresh={vi.fn()} />);

      expect(refreshButton()).toHaveTextContent(lastUpdate.toLocaleString("de"));
    } finally {
      setLanguage("en");
    }
  });
});
