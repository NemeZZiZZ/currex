import { describe, expect, it, vi } from "vitest";
import { createRefreshQueue } from "./refreshQueue";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
}

describe("createRefreshQueue", () => {
  it("queues one forced pass after an active automatic pass and joins manual callers", async () => {
    const first = deferred();
    const second = deferred();
    const calls: boolean[] = [];
    const run = vi.fn(async (force: boolean) => {
      calls.push(force);
      await (calls.length === 1 ? first.promise : second.promise);
    });
    const refresh = createRefreshQueue(run);

    const automatic = refresh();
    const manual = refresh(true);
    const joinedManual = refresh(true);
    const joinedAutomatic = refresh();

    expect(joinedManual).toBe(manual);
    expect(joinedAutomatic).toBe(automatic);
    await flushMicrotasks();
    expect(run).toHaveBeenCalledTimes(1);

    first.resolve();
    await flushMicrotasks();
    expect(calls).toEqual([false, true]);
    expect(run).toHaveBeenCalledTimes(2);

    second.resolve();
    await expect(Promise.all([automatic, manual])).resolves.toEqual([
      undefined,
      undefined,
    ]);
  });

  it("joins a manual caller to an active forced pass", async () => {
    const gate = deferred();
    const run = vi.fn(async () => gate.promise);
    const refresh = createRefreshQueue(run);

    const forced = refresh(true);
    const joined = refresh(true);

    expect(joined).toBe(forced);
    await flushMicrotasks();
    expect(run.mock.calls).toEqual([[true]]);

    gate.resolve();
    await expect(Promise.all([forced, joined])).resolves.toEqual([
      undefined,
      undefined,
    ]);
  });

  it("does not start an automatic pass while any pass is active", async () => {
    const gate = deferred();
    const run = vi.fn(async () => gate.promise);
    const refresh = createRefreshQueue(run);

    const active = refresh();
    const joined = refresh();

    expect(joined).toBe(active);
    await flushMicrotasks();
    expect(run).toHaveBeenCalledTimes(1);

    gate.resolve();
    await active;
    expect(run.mock.calls).toEqual([[false]]);
  });

  it("still runs a queued forced pass when the active pass rejects", async () => {
    const run = vi
      .fn<(force: boolean) => Promise<void>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(undefined);
    const refresh = createRefreshQueue(run);

    const automatic = refresh();
    const manual = refresh(true);

    await expect(manual).resolves.toBeUndefined();
    await expect(automatic).resolves.toBeUndefined();
    expect(run.mock.calls).toEqual([[false], [true]]);
  });

  it("starts a fresh pass after earlier callers have settled", async () => {
    const run = vi.fn<(force: boolean) => Promise<void>>().mockResolvedValue(
      undefined,
    );
    const refresh = createRefreshQueue(run);

    await refresh(true);
    await refresh();

    expect(run.mock.calls).toEqual([[true], [false]]);
  });
});
