import { StrictMode, type PropsWithChildren, type ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PWAUpdateState } from "@/pwa/updateStore";

import { usePWAUpdates } from "./usePWAUpdates";

const fake = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let state: PWAUpdateState = {
    needRefresh: false,
    offlineReady: false,
    updateToastDismissed: false,
    checkStatus: "idle",
  };
  const store = {
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    initialize: vi.fn(),
    checkForUpdates: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    installUpdate: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    dismissPrompt: vi.fn(),
  };
  return {
    store,
    listeners,
    setState(patch: Partial<PWAUpdateState>) {
      state = { ...state, ...patch };
      listeners.forEach((listener) => listener());
    },
    subscriberCount: () => listeners.size,
  };
});

vi.mock("@/pwa/updateStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/pwa/updateStore")>();
  return { ...actual, pwaUpdateStore: fake.store };
});

function wrapper({ children }: PropsWithChildren) {
  return <StrictMode>{children as ReactNode}</StrictMode>;
}

describe("usePWAUpdates", () => {
  beforeEach(() => {
    fake.setState({
      needRefresh: false,
      offlineReady: false,
      updateToastDismissed: false,
      checkStatus: "idle",
    });
    vi.clearAllMocks();
  });

  it("returns the current snapshot with the store actions", async () => {
    const { result } = renderHook(() => usePWAUpdates());

    expect(result.current).toMatchObject({ needRefresh: false, checkStatus: "idle" });
    expect(result.current.checkForUpdates).toBe(fake.store.checkForUpdates);
    expect(result.current.installUpdate).toBe(fake.store.installUpdate);
    expect(result.current.dismissPrompt).toBe(fake.store.dismissPrompt);

    await act(() => result.current.checkForUpdates());
    act(() => result.current.dismissPrompt());

    expect(fake.store.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(fake.store.dismissPrompt).toHaveBeenCalledTimes(1);
  });

  it("re-renders with the new snapshot when the store changes and unsubscribes on unmount", () => {
    const { result, unmount } = renderHook(() => usePWAUpdates());

    expect(fake.subscriberCount()).toBe(1);

    act(() => fake.setState({ needRefresh: true, checkStatus: "error" }));

    expect(result.current.needRefresh).toBe(true);
    expect(result.current.checkStatus).toBe("error");

    unmount();
    expect(fake.subscriberCount()).toBe(0);
  });

  it("initializes the shared store once under StrictMode", () => {
    const { result, rerender } = renderHook(() => usePWAUpdates(), { wrapper });

    rerender();

    expect(fake.store.initialize).toHaveBeenCalledTimes(1);
    expect(fake.subscriberCount()).toBe(1);
    expect(result.current.checkForUpdates).toBe(fake.store.checkForUpdates);
  });
});
