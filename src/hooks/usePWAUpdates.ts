import { useEffect, useMemo, useSyncExternalStore } from "react";

import { pwaUpdateStore, type PWAUpdateController } from "@/pwa/updateStore";

export type { PWAUpdateController, UpdateCheckStatus } from "@/pwa/updateStore";

const { getState, subscribe, initialize, checkForUpdates, installUpdate, dismissPrompt } =
  pwaUpdateStore;

/**
 * Shared PWA update state for the toast and the Settings menu.
 *
 * One service-worker registration lives in the module store; every consumer reads the
 * same snapshot. `initialize` is idempotent, so a StrictMode double effect is harmless.
 */
export function usePWAUpdates(): PWAUpdateController {
  const state = useSyncExternalStore(subscribe, getState, getState);

  useEffect(() => {
    initialize();
  }, []);

  return useMemo(
    () => ({ ...state, checkForUpdates, installUpdate, dismissPrompt }),
    [state],
  );
}
