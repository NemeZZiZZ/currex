import { registerSW } from "virtual:pwa-register";
import type { RegisterSWOptions } from "virtual:pwa-register";

export type UpdateCheckStatus = "idle" | "checking" | "up-to-date" | "error";

/** `updateServiceWorker` returned by `registerSW`; `true` asks for a page reload once the new worker controls the page. */
export type UpdateServiceWorker = (reloadPage?: boolean) => Promise<void>;

/** Structurally identical to `registerSW` from `virtual:pwa-register`, so tests can inject a mock. */
export type RegisterSWLike = (options?: RegisterSWOptions) => UpdateServiceWorker;

export interface PWAUpdateState {
  /** A new service worker is installed and waiting; the Settings item offers installation. */
  needRefresh: boolean;
  /** The app has been cached and works offline; shown once per session. */
  offlineReady: boolean;
  /** The toast was closed. Never clears `needRefresh`. */
  updateToastDismissed: boolean;
  checkStatus: UpdateCheckStatus;
}

export interface PWAUpdateController extends PWAUpdateState {
  checkForUpdates: () => Promise<void>;
  installUpdate: () => Promise<void>;
  dismissPrompt: () => void;
}

export interface PWAUpdateStore {
  getState(): PWAUpdateState;
  subscribe(listener: () => void): () => void;
  /** Idempotent: registers the service worker and starts automatic checks once. */
  initialize(): void;
  dispose(): void;
  checkForUpdates(): Promise<void>;
  installUpdate(): Promise<void>;
  dismissPrompt(): void;
}

export interface PWAUpdateStoreOptions {
  register?: RegisterSWLike;
  checkIntervalMs?: number;
  log?: (message: string, error?: unknown) => void;
  /** Loads the version that is already active; tests inject a mock. */
  reload?: () => void;
}

export const UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000;

/** Session storage keeps the toast closed across reloads of this tab while the same update waits. */
const TOAST_DISMISSED_KEY = "pwaUpdateToastDismissed";

type CheckResult = "no-registration" | "failed" | "installing" | "waiting" | "current";

const INITIAL_STATE: PWAUpdateState = {
  needRefresh: false,
  offlineReady: false,
  updateToastDismissed: false,
  checkStatus: "idle",
};

function readToastDismissed(): boolean {
  try {
    return sessionStorage.getItem(TOAST_DISMISSED_KEY) === "1";
  } catch {
    // Storage can be blocked (private mode): the choice then lasts for this page only.
    return false;
  }
}

function writeToastDismissed(dismissed: boolean): void {
  try {
    if (dismissed) sessionStorage.setItem(TOAST_DISMISSED_KEY, "1");
    else sessionStorage.removeItem(TOAST_DISMISSED_KEY);
  } catch {
    // See readToastDismissed.
  }
}

export function createPWAUpdateStore(options: PWAUpdateStoreOptions = {}): PWAUpdateStore {
  const register = options.register ?? registerSW;
  const checkIntervalMs = options.checkIntervalMs ?? UPDATE_CHECK_INTERVAL_MS;
  const log = options.log ?? ((message, error) => console.error(message, error));
  const reload = options.reload ?? (() => window.location.reload());

  let state = INITIAL_STATE;
  const listeners = new Set<() => void>();
  let registration: ServiceWorkerRegistration | undefined;
  let updateServiceWorker: UpdateServiceWorker | undefined;
  let initialized = false;
  let interval: ReturnType<typeof setInterval> | undefined;
  let activeCheck: Promise<CheckResult> | undefined;

  const set = (patch: Partial<PWAUpdateState>) => {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
  };

  /** Every waiting update gets its toast unless the user already closed it for that worker. */
  const offerUpdate = () => set({ needRefresh: true, updateToastDismissed: readToastDismissed() });

  /** The waiting update is gone (installed elsewhere, rolled back or evicted). */
  const dropUpdate = () => {
    writeToastDismissed(false);
    set({ needRefresh: false });
  };

  const performCheck = async (): Promise<CheckResult> => {
    const current = registration;
    if (!current) return "no-registration";
    try {
      await current.update();
    } catch (error) {
      log("PWA update check failed", error);
      return "failed";
    }
    // The plugin reports a waiting worker through `onNeedRefresh`; this covers a worker that
    // finished waiting between the update check and the plugin's event.
    if (current.waiting) {
      offerUpdate();
      return "waiting";
    }
    return current.installing ? "installing" : "current";
  };

  const runCheck = (): Promise<CheckResult> => {
    if (!activeCheck) {
      const check = performCheck().finally(() => {
        activeCheck = undefined;
      });
      activeCheck = check;
    }
    return activeCheck;
  };

  const automaticCheck = async (): Promise<void> => {
    if (state.needRefresh || activeCheck) return;
    await runCheck();
  };

  const onOnline = () => void automaticCheck();
  const onVisibilityChange = () => {
    if (document.visibilityState === "visible") void automaticCheck();
  };

  const checkForUpdates = async (): Promise<void> => {
    if (state.needRefresh || state.checkStatus === "checking") return;
    set({ checkStatus: "checking" });
    const result = await runCheck();
    set({
      checkStatus:
        result === "no-registration" || result === "failed"
          ? "error"
          : result === "current"
            ? "up-to-date"
            : "idle",
    });
  };

  const installUpdate = async (): Promise<void> => {
    const current = registration;
    // Another tab already installed the update: this page still runs the previous worker,
    // so loading the page again is all that is left to do.
    const controller = navigator.serviceWorker?.controller ?? null;
    if (current?.active && !current.waiting && current.active !== controller) {
      dropUpdate();
      reload();
      return;
    }
    if (!current?.waiting) {
      if (!current) {
        // No registration yet: let the plugin decide whether anything is waiting.
        writeToastDismissed(false);
        await askServiceWorker();
        return;
      }
      // The waiting worker disappeared; offer a fresh check instead of a button that does nothing.
      dropUpdate();
      await checkForUpdates();
      return;
    }
    writeToastDismissed(false);
    await askServiceWorker();
  };

  const askServiceWorker = async () => {
    if (!updateServiceWorker) return;
    try {
      await updateServiceWorker(true);
    } catch (error) {
      log("PWA update installation failed", error);
    }
  };

  const dismissPrompt = () => {
    if (state.needRefresh) writeToastDismissed(true);
    set({ updateToastDismissed: true, offlineReady: false });
  };

  const initialize = () => {
    if (initialized) return;
    initialized = true;

    const registerOptions: RegisterSWOptions = {
      immediate: true,
      onRegisteredSW: (_swScriptUrl, registered) => {
        registration = registered;
        if (registered?.waiting) offerUpdate();
        // Registering only makes the browser re-check an old script; ask for updates explicitly.
        void automaticCheck();
      },
      onNeedRefresh: offerUpdate,
      onOfflineReady: () => set({ offlineReady: true }),
      onRegisterError: (error) => log("PWA registration error", error),
    };
    updateServiceWorker = register(registerOptions);

    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisibilityChange);
    interval = setInterval(() => void automaticCheck(), checkIntervalMs);
  };

  const dispose = () => {
    if (interval !== undefined) clearInterval(interval);
    interval = undefined;
    window.removeEventListener("online", onOnline);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    listeners.clear();
    initialized = false;
  };

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    initialize,
    dispose,
    checkForUpdates,
    installUpdate,
    dismissPrompt,
  };
}

export const pwaUpdateStore = createPWAUpdateStore();
