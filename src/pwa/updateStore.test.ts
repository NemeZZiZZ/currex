import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RegisterSWOptions } from "virtual:pwa-register";

import {
  createPWAUpdateStore,
  type PWAUpdateState,
  type PWAUpdateStore,
  type RegisterSWLike,
  UPDATE_CHECK_INTERVAL_MS,
} from "./updateStore";

const INTERVAL_MS = 1000;

type UpdateServiceWorker = (reloadPage?: boolean) => Promise<void>;

function setup() {
  const updateServiceWorker = vi.fn<UpdateServiceWorker>();
  updateServiceWorker.mockResolvedValue(undefined);
  const register = vi.fn<RegisterSWLike>();
  register.mockReturnValue(updateServiceWorker);
  const log = vi.fn();
  const store = createPWAUpdateStore({
    register,
    checkIntervalMs: INTERVAL_MS,
    log,
  });
  return { store, register, updateServiceWorker, log };
}

function registrationOptions(register: RegisterSWLike): RegisterSWOptions {
  const calls = vi.mocked(register).mock.calls;
  const options = calls[0]?.[0];
  if (!options) throw new Error("registerSW was not called");
  return options;
}

function makeRegistration() {
  return {
    update: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    installing: null as ServiceWorker | null,
    waiting: null as ServiceWorker | null,
  };
}

type Registration = ReturnType<typeof makeRegistration>;

/** Registers the worker and hands the store its registration, like vite-plugin-pwa does. */
async function registerWith(
  store: PWAUpdateStore,
  register: RegisterSWLike,
  registration: Registration,
) {
  store.initialize();
  registrationOptions(register).onRegisteredSW?.(
    "/currex/sw.js",
    registration as unknown as ServiceWorkerRegistration,
  );
  // Registration triggers one automatic startup check; let it settle.
  await vi.advanceTimersByTimeAsync(0);
}

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => state,
  });
}

describe("pwaUpdateStore", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("registers once with immediate registration and one interval and listener set", () => {
    const { store, register } = setup();
    const addEventListener = vi.spyOn(window, "addEventListener");
    const documentAddEventListener = vi.spyOn(document, "addEventListener");

    store.initialize();
    store.initialize();

    expect(register).toHaveBeenCalledTimes(1);
    expect(registrationOptions(register).immediate).toBe(true);
    expect(addEventListener.mock.calls.filter(([type]) => type === "online")).toHaveLength(1);
    expect(documentAddEventListener.mock.calls.filter(([type]) => type === "visibilitychange")).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("keeps the default automatic check interval at 30 minutes", () => {
    expect(UPDATE_CHECK_INTERVAL_MS).toBe(30 * 60 * 1000);
  });

  it("checks for an update as soon as the service worker is registered", async () => {
    const { store, register } = setup();
    const registration = makeRegistration();

    store.initialize();
    registrationOptions(register).onRegisteredSW?.(
      "/currex/sw.js",
      registration as unknown as ServiceWorkerRegistration,
    );
    expect(registration.update).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(0);

    expect(registration.update).toHaveBeenCalledTimes(1);
    // Automatic checks are quiet: the Settings item keeps its normal label.
    expect(store.getState().checkStatus).toBe("idle");
  });

  it("does not check at registration when an update is already waiting", async () => {
    const { store, register } = setup();
    const registration = makeRegistration();
    registration.waiting = {} as ServiceWorker;

    await registerWith(store, register, registration);

    expect(registration.update).not.toHaveBeenCalled();
    expect(store.getState().needRefresh).toBe(true);
  });

  it("onNeedRefresh exposes the update and dismissing hides prompts while keeping the update", () => {
    const { store, register } = setup();
    store.initialize();

    registrationOptions(register).onNeedRefresh?.();

    expect(store.getState().needRefresh).toBe(true);
    expect(store.getState().updateToastDismissed).toBe(false);

    store.dismissPrompt();

    expect(store.getState()).toMatchObject({
      needRefresh: true,
      updateToastDismissed: true,
      offlineReady: false,
    });
  });

  it("dismissing the offline-ready toast does not suppress a later update toast", () => {
    const { store, register } = setup();
    store.initialize();
    const options = registrationOptions(register);

    options.onOfflineReady?.();
    expect(store.getState().offlineReady).toBe(true);

    store.dismissPrompt();
    expect(store.getState().offlineReady).toBe(false);

    options.onNeedRefresh?.();
    expect(store.getState()).toMatchObject({
      needRefresh: true,
      updateToastDismissed: false,
    });
  });

  it("a manual check without a new version resolves to up-to-date", async () => {
    const { store, register } = setup();
    registerWith(store, register, makeRegistration());

    await store.checkForUpdates();

    expect(store.getState().checkStatus).toBe("up-to-date");
  });

  it("a failed manual check resolves to a retryable error and a later check recovers", async () => {
    const { store, log, register } = setup();
    const registration = makeRegistration();
    await registerWith(store, register, registration);
    registration.update.mockRejectedValueOnce(new Error("offline"));

    await store.checkForUpdates();

    expect(store.getState().checkStatus).toBe("error");
    expect(log).toHaveBeenCalledWith("PWA update check failed", expect.any(Error));

    await store.checkForUpdates();

    expect(store.getState().checkStatus).toBe("up-to-date");
    expect(registration.update).toHaveBeenCalledTimes(3);
  });

  it("a manual check without a registration resolves to error instead of throwing", async () => {
    const { store, register } = setup();
    store.initialize();
    registrationOptions(register).onRegisterError?.(new Error("no worker"));

    await expect(store.checkForUpdates()).resolves.toBeUndefined();

    expect(store.getState().checkStatus).toBe("error");
  });

  it("a registration error on its own preserves the idle state", () => {
    const { store, register, log } = setup();
    store.initialize();

    registrationOptions(register).onRegisterError?.(new Error("no worker"));

    expect(store.getState().checkStatus).toBe("idle");
    expect(log).toHaveBeenCalledWith("PWA registration error", expect.any(Error));
  });

  it("a still-installing worker does not claim up-to-date", async () => {
    const { store, register } = setup();
    const registration = makeRegistration();
    await registerWith(store, register, registration);
    registration.update.mockImplementationOnce(async () => {
      registration.installing = {} as ServiceWorker;
    });

    await store.checkForUpdates();

    expect(store.getState().checkStatus).toBe("idle");
    expect(store.getState().needRefresh).toBe(false);
  });

  it("a waiting worker found by a manual check exposes the update", async () => {
    const { store, register } = setup();
    const registration = makeRegistration();
    await registerWith(store, register, registration);
    registration.update.mockImplementationOnce(async () => {
      registration.waiting = {} as ServiceWorker;
    });

    await store.checkForUpdates();

    expect(store.getState().needRefresh).toBe(true);
    expect(store.getState().checkStatus).toBe("idle");
  });

  it("a registration that already has a waiting worker exposes the update", async () => {
    const { store, register } = setup();
    const registration = makeRegistration();
    registration.waiting = {} as ServiceWorker;

    await registerWith(store, register, registration);

    expect(store.getState().needRefresh).toBe(true);
  });

  it("joins a second manual check to the active one and skips automatic checks meanwhile", async () => {
    const { store, register } = setup();
    const registration = makeRegistration();
    await registerWith(store, register, registration);
    let release!: () => void;
    registration.update.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );

    const first = store.checkForUpdates();
    const second = store.checkForUpdates();
    expect(store.getState().checkStatus).toBe("checking");
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    window.dispatchEvent(new Event("online"));

    // The startup check plus the one joined manual check.
    expect(registration.update).toHaveBeenCalledTimes(2);

    release();
    await Promise.all([first, second]);

    expect(registration.update).toHaveBeenCalledTimes(2);
    expect(store.getState().checkStatus).toBe("up-to-date");
  });

  it("skips every check while an update is waiting", async () => {
    const { store, register } = setup();
    const registration = makeRegistration();
    await registerWith(store, register, registration);
    registrationOptions(register).onNeedRefresh?.();

    await store.checkForUpdates();
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);

    // Only the startup check ran, before the update was reported.
    expect(registration.update).toHaveBeenCalledTimes(1);
  });

  it("installUpdate asks the service worker to skip waiting and reload", async () => {
    const { store, updateServiceWorker } = setup();

    store.initialize();
    await store.installUpdate();

    expect(updateServiceWorker).toHaveBeenCalledTimes(1);
    expect(updateServiceWorker).toHaveBeenCalledWith(true);
  });

  it("automatic checks run on the interval, when visible, and when online", async () => {
    const { store, register } = setup();
    const registration = makeRegistration();
    await registerWith(store, register, registration);

    // Counts include the automatic check that ran at registration.
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    expect(registration.update).toHaveBeenCalledTimes(2);

    setVisibility("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    expect(registration.update).toHaveBeenCalledTimes(2);

    setVisibility("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    expect(registration.update).toHaveBeenCalledTimes(3);

    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);
    expect(registration.update).toHaveBeenCalledTimes(4);

    expect(store.getState().checkStatus).toBe("idle");
  });

  it("automatic check failures preserve the current state", async () => {
    const { store, log, register } = setup();
    const registration = makeRegistration();
    await registerWith(store, register, registration);
    registration.update.mockRejectedValue(new Error("offline"));

    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);

    expect(log).toHaveBeenCalledWith("PWA update check failed", expect.any(Error));
    expect(store.getState().checkStatus).toBe("idle");
  });

  it("dispose removes the interval and the automatic check listeners", async () => {
    const { store, register } = setup();
    const registration = makeRegistration();
    await registerWith(store, register, registration);

    store.dispose();

    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 2);
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("online"));

    // Only the startup check ran, before dispose.
    expect(registration.update).toHaveBeenCalledTimes(1);
  });

  it("notifies subscribers on every state change", () => {
    const { store, register } = setup();
    store.initialize();
    const states: PWAUpdateState[] = [];
    const unsubscribe = store.subscribe(() => states.push(store.getState()));

    registrationOptions(register).onOfflineReady?.();
    store.dismissPrompt();
    unsubscribe();
    registrationOptions(register).onNeedRefresh?.();

    expect(states.map((state) => [state.offlineReady, state.updateToastDismissed])).toEqual([
      [true, false],
      [false, true],
    ]);
  });
});
