/**
 * Debounced, single-flight save queue behind `useAutosave`.
 *
 * Kept framework-free with injected timers and a save function so every race
 * (rapid edits, edits during an in-flight save, failures, workflow switches,
 * unmount) can be unit-tested. The hook only wires it to React.
 */

export type AutosaveStatus = "idle" | "saving" | "saved" | "error";

export type AutosavePayload = { nodes: unknown[]; edges: unknown[] };

export type AutosaveQueue = {
    /** Feed the latest canonical graph. The first call establishes the baseline. */
    update: (payload: AutosavePayload, key: string, edgesKey: string) => void;
    /** Drop baseline, pending work and timers (e.g. when the workflow id changes). */
    reset: () => void;
    /** Stop everything; late save results are ignored (component unmount). */
    dispose: () => void;
};

export function createAutosaveQueue(options: {
    save: (payload: AutosavePayload) => Promise<boolean>;
    onStatus: (status: AutosaveStatus) => void;
    delay: number;
    /** Extra attempts for one payload after a failure (default 1). */
    maxRetries?: number;
    timers?: { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout };
}): AutosaveQueue {
    // Never call the timer functions as methods of a plain object: browsers
    // throw "TypeError: Illegal invocation" when window.setTimeout/clearTimeout
    // receive the wrong `this`. The wrappers always bind them to globalThis.
    const timers = options.timers ?? {
        setTimeout: ((handler: () => void, ms: number) => globalThis.setTimeout(handler, ms)) as typeof setTimeout,
        clearTimeout: ((id: ReturnType<typeof setTimeout>) => globalThis.clearTimeout(id)) as typeof clearTimeout,
    };
    const maxRetries = options.maxRetries ?? 1;

    let scheduled: ReturnType<typeof setTimeout> | null = null;
    let inFlight = false;
    let disposed = false;
    let generation = 0;
    let savedKey: string | null = null;
    let savedEdgesKey: string | null = null;
    let pending: { payload: AutosavePayload; key: string; edgesKey: string } | null = null;
    let attempts = 0;

    const clearTimer = () => {
        if (scheduled) {
            timers.clearTimeout(scheduled);
            scheduled = null;
        }
    };

    const scheduleTimer = () => {
        clearTimer();
        scheduled = timers.setTimeout(() => {
            scheduled = null;
            void flush();
        }, options.delay);
    };

    async function flush(): Promise<void> {
        if (inFlight || disposed || !pending) return;
        const current = pending;
        const runGeneration = generation;
        inFlight = true;
        let ok = false;
        try {
            ok = await options.save(current.payload);
        } catch {
            ok = false;
        }
        inFlight = false;

        // Workflow switched or component unmounted while the request was open:
        // never let the old result move the new baseline or the UI status.
        if (disposed || runGeneration !== generation) return;

        if (ok) {
            attempts = 0;
            savedKey = current.key;
            savedEdgesKey = current.edgesKey;
            if (pending === current) pending = null;
            options.onStatus(pending ? "saving" : "saved");
            if (pending) scheduleTimer();
            return;
        }

        attempts += 1;
        options.onStatus("error");
        if (pending === current && attempts <= maxRetries) scheduleTimer();
    }

    return {
        update(payload, key, edgesKey) {
            if (disposed) return;
            // First call establishes the baseline: the server already has it.
            if (savedKey === null) {
                savedKey = key;
                savedEdgesKey = edgesKey;
                return;
            }
            if (key === savedKey && edgesKey === savedEdgesKey) return;

            pending = { payload, key, edgesKey };
            attempts = 0;
            options.onStatus("saving");
            scheduleTimer();
        },
        reset() {
            generation += 1;
            clearTimer();
            pending = null;
            savedKey = null;
            savedEdgesKey = null;
            attempts = 0;
        },
        dispose() {
            disposed = true;
            clearTimer();
            pending = null;
        },
    };
}
