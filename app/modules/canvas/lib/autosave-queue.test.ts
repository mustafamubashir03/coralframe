import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAutosaveQueue, type AutosaveStatus } from "./autosave-queue";

const DELAY = 1500;

function graph(label: string) {
  return { nodes: [{ id: label }], edges: [] };
}

function setup(saveImpl?: (payload: { nodes: unknown[]; edges: unknown[] }) => Promise<boolean>) {
  const statuses: AutosaveStatus[] = [];
  const save = vi.fn(saveImpl ?? (async () => true));
  const queue = createAutosaveQueue({
    save,
    onStatus: (status) => statuses.push(status),
    delay: DELAY,
  });
  return { queue, save, statuses };
}

describe("autosave queue", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("establishes a baseline and does not save the initial graph", async () => {
    const { queue, save } = setup();
    queue.update(graph("a"), "a", "[]");
    await vi.advanceTimersByTimeAsync(DELAY * 2);
    expect(save).not.toHaveBeenCalled();
  });

  it("debounces rapid changes into one save of the latest graph", async () => {
    const { queue, save } = setup();
    queue.update(graph("a"), "a", "[]");
    queue.update(graph("b"), "b", "[]");
    queue.update(graph("c"), "c", "[]");
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0]).toEqual(graph("c"));
  });

  it("saves a change that arrived during an in-flight save, never marking it saved early", async () => {
    let release!: (ok: boolean) => void;
    const { queue, save, statuses } = setup(() => new Promise<boolean>((resolve) => { release = resolve; }));
    queue.update(graph("a"), "a", "[]");
    queue.update(graph("b"), "b", "[]");
    await vi.advanceTimersByTimeAsync(DELAY);          // save B starts
    queue.update(graph("c"), "c", "[]");               // change while B is in flight
    expect(statuses[statuses.length - 1]).toBe("saving");
    release(true);                                    // B succeeds
    await vi.advanceTimersByTimeAsync(0);
    expect(statuses[statuses.length - 1]).toBe("saving"); // C is still pending
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1][0]).toEqual(graph("c"));
  });

  it("keeps the baseline on failure, reports error, retries once, then stops", async () => {
    const { queue, save, statuses } = setup(async () => false);
    queue.update(graph("a"), "a", "[]");
    queue.update(graph("b"), "b", "[]");
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(statuses[statuses.length - 1]).toBe("error");
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(save).toHaveBeenCalledTimes(2);             // one bounded retry
    await vi.advanceTimersByTimeAsync(DELAY * 3);
    expect(save).toHaveBeenCalledTimes(2);             // no endless loop
  });

  it("does not resave an unchanged graph after success", async () => {
    const { queue, save } = setup();
    queue.update(graph("a"), "a", "[]");
    queue.update(graph("b"), "b", "[]");
    await vi.advanceTimersByTimeAsync(DELAY);
    queue.update(graph("b"), "b", "[]");
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("ignores an in-flight result after reset (workflow switch)", async () => {
    let release!: (ok: boolean) => void;
    const { queue, statuses } = setup(() => new Promise<boolean>((resolve) => { release = resolve; }));
    queue.update(graph("a"), "a", "[]");
    queue.update(graph("b"), "b", "[]");
    await vi.advanceTimersByTimeAsync(DELAY);
    const before = statuses.length;
    queue.reset();
    release(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(statuses.length).toBe(before);               // no "saved" from the old workflow
  });

    it("ignores late results and pending work after dispose (unmount)", async () => {
    let release!: (ok: boolean) => void;
    const { queue, save, statuses } = setup(() => new Promise<boolean>((resolve) => { release = resolve; }));
    queue.update(graph("a"), "a", "[]");
    queue.update(graph("b"), "b", "[]");
    await vi.advanceTimersByTimeAsync(DELAY);
    const before = statuses.length;
    queue.dispose();
    release(true);
    await vi.advanceTimersByTimeAsync(DELAY * 2);
    expect(statuses.length).toBe(before);
    expect(save).toHaveBeenCalledTimes(1);
  });
});

describe("default timers (browser binding)", () => {
  it("calls the global timer functions with globalThis as `this`", async () => {
    // Browsers throw "Illegal invocation" when window.setTimeout is called as a
    // method of another object. This stub fails the test in that case.
    const g = globalThis as unknown as { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout };
    const originalSet = g.setTimeout;
    const originalClear = g.clearTimeout;
    let wrongThis = false;
    g.setTimeout = function (this: unknown, handler: () => void, ms?: number) {
      if (this !== globalThis) wrongThis = true;
      return originalSet(handler, ms);
    } as typeof setTimeout;
    g.clearTimeout = function (this: unknown, id: ReturnType<typeof setTimeout>) {
      if (this !== globalThis) wrongThis = true;
      return originalClear(id);
    } as typeof clearTimeout;

    try {
      const queue = createAutosaveQueue({ save: async () => true, onStatus: () => {}, delay: 5 });
      queue.update({ nodes: [], edges: [] }, "a", "[]");
      queue.update({ nodes: [{ id: 1 }], edges: [] }, "b", "[]");
      await new Promise((resolve) => originalSet(resolve, 30));
    } finally {
      g.setTimeout = originalSet;
      g.clearTimeout = originalClear;
    }
    expect(wrongThis).toBe(false);
  });
});
