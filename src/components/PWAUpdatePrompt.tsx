import type { PWAUpdateController } from "@/hooks/usePWAUpdates";
import { t } from "@/i18n/translations";

interface PWAUpdatePromptProps {
  updates: PWAUpdateController;
}

/**
 * PWA update toast.
 *
 * Pure presentation of the shared update state: the Settings menu reads the
 * same state, so closing this toast only hides it — a waiting update keeps
 * its install action next to "About".
 */
export default function PWAUpdatePrompt({ updates }: PWAUpdatePromptProps) {
  const showUpdate = updates.needRefresh && !updates.updateToastDismissed;
  if (!showUpdate && !updates.offlineReady) return null;

  return (
    <div role="status" aria-live="polite" className="fixed inset-x-0 bottom-24 z-50 mx-auto flex max-w-sm flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-3 shadow-lg px-4 left-4 right-4 ml-0">
      <div className="min-w-0 flex-[1_1_10rem] text-sm">
        {showUpdate ? (
          <span className="text-foreground">
            {t().newVersionAvailable}
          </span>
        ) : (
          <span className="text-muted-foreground">{t().readyOffline}</span>
        )}
      </div>
      <button
        type="button"
        className="shrink-0 rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90"
        onClick={() => {
          void (showUpdate ? updates.installUpdate() : updates.dismissPrompt());
        }}
      >
        {showUpdate ? t().installUpdate : t().close}
      </button>
      <button
        type="button"
        className="shrink-0 text-muted-foreground hover:text-foreground"
        onClick={updates.dismissPrompt}
        aria-label={t().close}
      >
        ✕
      </button>
    </div>
  );
}
