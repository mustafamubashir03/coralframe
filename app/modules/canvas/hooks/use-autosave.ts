"use client";

import { useEffect, useRef } from "react";
import { saveWorkflowGraph } from "@/app/modules/workflows/actions";
import {
    serializeEdges,
    serializeNodes,
} from "@/app/modules/canvas/lib/parse-graph";
import { createAutosaveQueue, type AutosaveQueue } from "@modules/canvas/lib/autosave-queue";
import type { WorkflowEdge, WorkflowNode } from "@modules/canvas/lib/types";
import type { SaveStatus } from "@modules/canvas/components/save-status-context";

/**
 * Autosaves only when the *persisted* graph changes. XYFlow toggles `selected`,
 * `dragging`, `measured`, `zIndex` on node/edge objects during plain interaction —
 * none of those are part of the stored graph, so clicking around never writes.
 *
 * The debounce/queue state machine lives in `lib/autosave-queue.ts` (unit-tested
 * with fake timers): the timer survives re-renders, only one request runs at a
 * time, the baseline advances only after the server confirms a save, and late
 * results from a previous workflow or an unmounted editor are ignored.
 */
export function useAutosave({
    nodes,
    edges,
    workflowId,
    enabled,
    delay = 1500,
    onStatusChange,
}: {
    nodes: WorkflowNode[];
    edges: WorkflowEdge[];
    workflowId: string;
    enabled: boolean;
    delay?: number;
    onStatusChange: (status: SaveStatus) => void;
}) {
    const queue = useRef<AutosaveQueue | null>(null);
    const workflowIdRef = useRef(workflowId);
    const linkedWorkflowId = useRef(workflowId);
    const statusRef = useRef(onStatusChange);
    const delayRef = useRef(delay);

    useEffect(() => {
        statusRef.current = onStatusChange;
    }, [onStatusChange]);

    useEffect(() => {
        workflowIdRef.current = workflowId;
    }, [workflowId]);

    useEffect(() => {
        if (!queue.current) {
            queue.current = createAutosaveQueue({
                delay: delayRef.current,
                save: async (payload) => {
                    const result = await saveWorkflowGraph(workflowIdRef.current, payload);
                    return result.ok;
                },
                onStatus: (status) => statusRef.current(status),
            });
        }
        const current = queue.current;

        // A different workflow means a different baseline; a save still in
        // flight for the old one must not mark the new one as saved.
        if (linkedWorkflowId.current !== workflowId) {
            linkedWorkflowId.current = workflowId;
            current.reset();
        }
        if (!enabled) return;

        const canonicalNodes = serializeNodes(nodes);
        const canonicalEdges = serializeEdges(edges);
        current.update(
            { nodes: canonicalNodes, edges: canonicalEdges },
            JSON.stringify(canonicalNodes),
            JSON.stringify(canonicalEdges),
        );
    }, [nodes, edges, enabled, workflowId]);

    // Stop timers and ignore late results when the editor unmounts.
    useEffect(() => () => queue.current?.dispose(), []);
}
