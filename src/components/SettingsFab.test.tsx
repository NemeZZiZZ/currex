import { render, screen } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import SettingsFab from "@/components/SettingsFab";
import type { PWAUpdateController } from "@/hooks/usePWAUpdates";
import type { PWAUpdateState } from "@/pwa/updateStore";
import {
  getCurrentLanguage,
  translations,
  type Translations,
} from "@/i18n/translations";

const t = (): Translations => {
  const result = translations[getCurrentLanguage()];
  if (!result) throw new Error("current language has no translations");
  return result;
};

// Testing Library queries are typed as nullable; a missing control under
// test is a failure by itself.
function button(name: string): HTMLButtonElement {
  const element = screen.getByRole("button", { name });
  if (!element) throw new Error(`button "${name}" not rendered`);
  return element as HTMLButtonElement;
}

async function findItem(name: string | undefined): Promise<HTMLElement> {
  if (!name) throw new Error("update translation key is missing");
  return screen.findByRole("menuitem", { name });
}

function makeController(state: Partial<PWAUpdateState> = {}): PWAUpdateController {
  return {
    needRefresh: false,
    offlineReady: false,
    updateToastDismissed: false,
    checkStatus: "idle",
    checkForUpdates: vi.fn(async () => {}),
    installUpdate: vi.fn(async () => {}),
    dismissPrompt: vi.fn(),
    ...state,
  };
}

async function openMenu(user: UserEvent, controller: PWAUpdateController) {
  render(
    <SettingsFab
      theme="system"
      onThemeChange={vi.fn()}
      onReset={vi.fn()}
      updates={controller}
    />,
  );
  await user.click(button(t().settings));
}

describe("SettingsFab application updates", () => {
  it("places the update action immediately before About", async () => {
    const user = userEvent.setup();
    await openMenu(user, makeController());

    const items = await screen.findAllByRole("menuitem");
    const updateItem = await findItem(t().checkForUpdates);
    const aboutItem = await findItem(t().about);
    const updateIndex = items.indexOf(updateItem);
    const aboutIndex = items.indexOf(aboutItem);

    expect(updateIndex).toBeGreaterThanOrEqual(0);
    expect(aboutIndex).toBe(updateIndex + 1);
  });

  it("checks for updates and keeps the menu open to show the result", async () => {
    const user = userEvent.setup();
    const controller = makeController();
    await openMenu(user, controller);

    await user.click(await findItem(t().checkForUpdates));

    expect(controller.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(controller.installUpdate).not.toHaveBeenCalled();
    expect(await findItem(t().checkForUpdates)).toBeInTheDocument();
  });

  it("retries after a failed check", async () => {
    const user = userEvent.setup();
    const controller = makeController({ checkStatus: "error" });
    await openMenu(user, controller);

    const failedItem = await findItem(t().appUpdateCheckFailed);
    expect(failedItem).not.toHaveAttribute("aria-disabled", "true");
    await user.click(failedItem);

    expect(controller.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(controller.installUpdate).not.toHaveBeenCalled();
  });

  it("labels and disables the action only while checking", async () => {
    const user = userEvent.setup();
    const controller = makeController({ checkStatus: "checking" });
    await openMenu(user, controller);

    const checkingItem = await findItem(t().checkingForUpdates);
    expect(checkingItem).toHaveAttribute("aria-disabled", "true");
    await user.click(checkingItem);

    expect(controller.checkForUpdates).not.toHaveBeenCalled();
    expect(controller.installUpdate).not.toHaveBeenCalled();
  });

  it("keeps the up-to-date state clickable for another check", async () => {
    const user = userEvent.setup();
    const controller = makeController({ checkStatus: "up-to-date" });
    await openMenu(user, controller);

    const upToDateItem = await findItem(t().appUpToDate);
    expect(upToDateItem).not.toHaveAttribute("aria-disabled", "true");
    await user.click(upToDateItem);

    expect(controller.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(controller.installUpdate).not.toHaveBeenCalled();
  });

  it("installs a waiting update instead of checking again", async () => {
    const user = userEvent.setup();
    const controller = makeController({ needRefresh: true });
    await openMenu(user, controller);

    await user.click(await findItem(t().installUpdate));

    expect(controller.installUpdate).toHaveBeenCalledTimes(1);
    expect(controller.checkForUpdates).not.toHaveBeenCalled();
  });

  it("announces the result of an update check to assistive technology", () => {
    render(
      <SettingsFab
        theme="system"
        onThemeChange={vi.fn()}
        onReset={vi.fn()}
        updates={makeController({ checkStatus: "up-to-date" })}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(t().appUpToDate);
  });

});
