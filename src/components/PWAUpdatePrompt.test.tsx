import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import PWAUpdatePrompt from "@/components/PWAUpdatePrompt";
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

describe("PWAUpdatePrompt", () => {
  it("offers to install a waiting update and installs on click", async () => {
    const user = userEvent.setup();
    const controller = makeController({ needRefresh: true });
    render(<PWAUpdatePrompt updates={controller} />);

    expect(screen.getByText(t().newVersionAvailable)).toBeInTheDocument();

    await user.click(button(t().installUpdate));

    expect(controller.installUpdate).toHaveBeenCalledTimes(1);
    expect(controller.checkForUpdates).not.toHaveBeenCalled();
  });

  it("only dismisses the toast when a waiting-update toast is closed", async () => {
    const user = userEvent.setup();
    const controller = makeController({ needRefresh: true });
    render(<PWAUpdatePrompt updates={controller} />);

    await user.click(button(t().close));

    expect(controller.dismissPrompt).toHaveBeenCalledTimes(1);
    expect(controller.installUpdate).not.toHaveBeenCalled();
  });

  it("stays silent once the update toast was dismissed", () => {
    const { container } = render(
      <PWAUpdatePrompt
        updates={makeController({
          needRefresh: true,
          updateToastDismissed: true,
        })}
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("shows offline-ready independently of a dismissed update", async () => {
    const user = userEvent.setup();
    const controller = makeController({
      needRefresh: true,
      updateToastDismissed: true,
      offlineReady: true,
    });
    render(<PWAUpdatePrompt updates={controller} />);

    expect(screen.getByText(t().readyOffline)).toBeInTheDocument();
    expect(screen.queryByText(t().newVersionAvailable)).not.toBeInTheDocument();

    // The offline-ready toast has two controls named "Close"; both must only
    // dismiss it — never install or reload anything.
    const closeButtons = screen.getAllByRole("button", { name: t().close });
    expect(closeButtons).toHaveLength(2);
    for (const closeButton of closeButtons) {
      await user.click(closeButton as HTMLButtonElement);
    }

    expect(controller.dismissPrompt).toHaveBeenCalledTimes(2);
    expect(controller.installUpdate).not.toHaveBeenCalled();
  });

  it("lets a long localized button label wrap onto its own row", () => {
    const { container } = render(
      <PWAUpdatePrompt updates={makeController({ needRefresh: true })} />,
    );
    const toast = container.firstElementChild;
    const message = screen.getByText(t().newVersionAvailable).parentElement;
    if (!(toast instanceof HTMLElement) || !(message instanceof HTMLElement)) {
      throw new Error("toast message not rendered");
    }

    // On a narrow screen a long label must not squeeze the message out of
    // its row: the row wraps, and the message keeps a usable width.
    expect(toast).toHaveClass("flex-wrap");
    expect(message).toHaveClass("min-w-0", "flex-[1_1_10rem]");
  });

  it("renders nothing when there is nothing to announce", () => {
    const { container } = render(<PWAUpdatePrompt updates={makeController()} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("announces the update toast to assistive technology", () => {
    render(<PWAUpdatePrompt updates={makeController({ needRefresh: true })} />);

    expect(screen.getByRole("status")).toHaveTextContent(t().newVersionAvailable);
  });

});
