import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { capToasts, MAX_TOAST_MS } from "../sonner";

describe("capToasts", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("dismisses each toast once after 5 seconds, and a loading one only after it settles", () => {
    const timed = new Set<string | number>();
    const dismiss = vi.fn();

    capToasts([{ id: 1, type: "success" }, { id: 2, type: "loading" }], timed, dismiss);
    capToasts([{ id: 1, type: "success" }, { id: 2, type: "loading" }], timed, dismiss); // a re-render
    vi.advanceTimersByTime(MAX_TOAST_MS - 1);
    expect(dismiss).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(dismiss.mock.calls).toEqual([[1]]);

    capToasts([{ id: 2, type: "error" }], timed, dismiss); // the upload failed
    vi.advanceTimersByTime(MAX_TOAST_MS);
    expect(dismiss.mock.calls).toEqual([[1], [2]]);
  });
});
