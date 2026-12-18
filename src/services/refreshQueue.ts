interface ActiveRefresh {
  force: boolean;
  done: Promise<void>;
}

interface QueuedRefresh {
  done: Promise<void>;
  launch: () => void;
}

/**
 * Serializes refreshes: one active pass and at most one queued forced pass.
 * Returned promises settle rather than reject so a failed network attempt
 * cannot strand later callers or produce unhandled rejections in UI effects.
 */
export function createRefreshQueue(
  run: (force: boolean) => Promise<void>,
): (force?: boolean) => Promise<void> {
  let active: ActiveRefresh | undefined;
  let queued: QueuedRefresh | undefined;

  const start = (force: boolean): Promise<void> => {
    const done = (async () => {
      try {
        // Assign active before run() so a synchronous run() cannot re-enter an empty queue.
        await Promise.resolve();
        await run(force);
      } catch {
        // The refresh callback reports source errors in its own state.
      } finally {
        active = undefined;
        const next = queued;
        queued = undefined;
        next?.launch();
      }
    })();

    active = { force, done };
    return done;
  };

  return (force = false) => {
    if (queued && force) {
      return queued.done;
    }

    if (active) {
      // Manual callers join an active forced pass; automatic callers join any active pass.
      if (!force || active.force) {
        return active.done;
      }

      let launch = () => {};
      const done = new Promise<void>((resolve) => {
        launch = () => {
          resolve(start(true));
        };
      });
      queued = { done, launch };
      return done;
    }

    return start(force);
  };
}
