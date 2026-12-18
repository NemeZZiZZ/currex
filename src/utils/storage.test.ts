import { loadJSON, saveJSON } from "@/utils/storage";
import { describe, expect, it, vi } from "vitest";

describe("storage wrappers", () => {
  it("returns the fallback for corrupted JSON", () => {
    localStorage.setItem("broken", "{");

    expect(loadJSON("broken", { ok: true })).toEqual({ ok: true });
  });

  it("does not throw when a storage write fails", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage is full");
    });

    expect(() => saveJSON("value", 1)).not.toThrow();
  });
});
