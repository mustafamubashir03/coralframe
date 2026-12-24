"use client";

import * as React from "react";
import { Handle, Position, useReactFlow, type NodeProps } from "@xyflow/react";
import { CheckCircle2, Loader2, Plus, Trash2, XCircle } from "lucide-react";
import { NodeTile } from "@modules/nodes/components/node-tile";
import { getNode, NODE_TYPES } from "@modules/nodes/lib";
import { useExecutionOverlay } from "@modules/canvas/components/execution-context";
import { cn } from "@/lib/utils";
import { createWorkflowNode } from "@modules/canvas/lib/create-node";
import { createWorkflowEdge } from "@modules/canvas/lib/edge-types";
import type { WorkflowNode } from "../../lib/types";

const QUICK_ADD_GROUPS = [
    { label: "Transform", types: ["set-field", "if", "switch"] },
    { label: "AI", types: ["ai"] },
    { label: "Actions", types: ["http-request", "github-create-issue", "notion-create-page", "telegram-send", "google-calendar-event"] },
] as const;

function NodeStatus({ status }: { status: string }) {
    switch (status) {
        case "running":
            return (
                <Loader2
                    className="size-4 shrink-0 animate-spin text-amber-500"
                    strokeWidth={2}
                    aria-label="Step running"
                    role="status"
                />
            );
        case "success":
            return (
                <CheckCircle2
                    className="cf-node-pop size-4 shrink-0 text-emerald-500"
                    strokeWidth={2}
                    aria-label="Step succeeded"
                />
            );
        case "error":
            return (
                <XCircle
                    className="cf-node-pop size-4 shrink-0 text-destructive"
                    strokeWidth={2}
                    aria-label="Step failed"
                />
            );
        default:
            return <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-muted-foreground/40" />;
    }
}

/** Resolve the right-side handles for a node: IF = true/false, Switch = each case + default, otherwise the registry outputs. */
function resolveSourceHandles(data: WorkflowNode["data"]): { id: string; label?: string }[] {
    const definition = getNode(data.nodeType);
    if (data.nodeType === "if") {
        return [
            { id: "true", label: "True" },
            { id: "false", label: "False" },
        ];
    }
    if (data.nodeType === "switch") {
        const cases = String(data.config?.cases ?? "")
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean);
        return [
            ...cases.map((caseId) => ({ id: caseId, label: caseId })),
            { id: "default", label: "Default" },
        ];
    }
    return definition?.outputs ?? [{ id: "out", label: undefined }];
}

export function BaseNode({ id, data, selected }: NodeProps<WorkflowNode>) {
    const definition = getNode(data.nodeType);
    const isTrigger = definition?.isTrigger === true;
    const isBranch = data.nodeType === "if" || data.nodeType === "switch";
    const handles = resolveSourceHandles(data);
    const nodeHeight = isBranch
        ? Math.max(56, 28 + handles.length * 26)
        : 56;
    const { overlay } = useExecutionOverlay();
    const liveRun = overlay[id];
    const status = liveRun?.status ?? data.status ?? "idle";
    const runError = liveRun?.errorMessage;
    const { setNodes, setEdges, getNode: getFlowNode } = useReactFlow<WorkflowNode>();
    const [menuHandle, setMenuHandle] = React.useState<string | null>(null);
    const menuRef = React.useRef<HTMLDivElement | null>(null);

    React.useEffect(() => {
        if (!menuHandle) return;
        const close = (event: PointerEvent) => {
            if (menuRef.current?.contains(event.target as globalThis.Node)) return;
            setMenuHandle(null);
        };
        const onKey = (event: KeyboardEvent) => {
            if (event.key === "Escape") setMenuHandle(null);
        };
        document.addEventListener("pointerdown", close);
        document.addEventListener("keydown", onKey);
        return () => {
            document.removeEventListener("pointerdown", close);
            document.removeEventListener("keydown", onKey);
        };
    }, [menuHandle]);

    const removeNode = () => {
        setNodes((nodes) => nodes.filter((node) => node.id !== id));
        setEdges((edges) => edges.filter((edge) => edge.source !== id && edge.target !== id));
    };

    const addConnectedNode = (nodeType: string, sourceHandle: string, handleIndex: number) => {
        const source = getFlowNode(id);
        if (!source) return;
        // Place to the right; stagger branch targets vertically so they don't overlap.
        const branchOffset = isBranch ? (handleIndex - (handles.length - 1) / 2) * 110 : 0;
        const position = { x: source.position.x + 340, y: source.position.y + branchOffset };
        const newNode = createWorkflowNode(nodeType, position);
        const edge = createWorkflowEdge({ source: id, target: newNode.id, sourceHandle, targetHandle: "in" });
        setNodes((nodes) => [...nodes, newNode]);
        setEdges((edges) => [...edges, edge]);
        setMenuHandle(null);
    };

    return (
        <div
            data-testid="canvas-node"
            data-status={status}
            style={{ height: `${nodeHeight}px` }}
            className={cn(
                "group relative flex w-64 items-center gap-2 rounded-xl border bg-card pl-2 text-left shadow-sm transition-[border-color,box-shadow] duration-150 ease-emphasized",
                isBranch ? "pr-16" : "pr-10",
                selected
                    ? "border-primary ring-2 ring-primary/30"
                    : "border-border/80 hover:border-primary/40 hover:shadow-md",
                status === "running" && "cf-node-live border-amber-500/50",
                status === "error" && "border-destructive/50"
            )}
        >
            <NodeTile type={data.nodeType} size="md" />

            <span className="flex min-w-0 flex-1 items-center gap-2">
                <span className="truncate text-[13px] font-semibold leading-5 text-foreground">
                    {data.label}
                </span>
                <NodeStatus status={status} />
            </span>
            {runError && (
                <span
                    className="pointer-events-none absolute bottom-full left-1/2 mb-1.5 max-w-56 -translate-x-1/2 rounded-md border border-destructive/30 bg-destructive px-2 py-1 text-[10px] font-medium leading-4 text-destructive-foreground opacity-0 shadow-lg transition-opacity duration-150 group-hover:opacity-100"
                    role="tooltip"
                >
                    {runError}
                </span>
            )}

            <button
                type="button"
                aria-label="Delete node"
                onClick={removeNode}
                onPointerDown={(e) => e.stopPropagation()}
                className="absolute -right-2 -top-2 flex size-6 items-center justify-center rounded-full border border-border bg-popover text-muted-foreground opacity-0 shadow-sm transition-[opacity,transform] duration-150 hover:scale-110 hover:text-destructive focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-hover:opacity-100"
            >
                <Trash2 className="size-3" aria-hidden="true" />
            </button>

            {!isTrigger && (
                <Handle
                    type="target"
                    position={Position.Left}
                    id="in"
                    className="!size-2.5 !border-[1.5px] !border-border !bg-popover transition-colors hover:!border-primary"
                />
            )}
            <div className="absolute right-0 top-0 flex h-full flex-col items-end justify-center gap-1 pr-1">
                {handles.map((handle, index) => (
                    <div key={handle.id} className="relative flex items-center gap-1.5">
                        {handle.label && (
                            <span className="text-[9px] font-medium uppercase leading-none tracking-wide text-muted-foreground/80">
                                {handle.label}
                            </span>
                        )}
                        <Handle
                            type="source"
                            position={Position.Right}
                            id={handle.id}
                            title={handle.label ?? handle.id}
                            className="!relative !top-auto !right-auto !translate-x-0 !translate-y-0 !size-2.5 !border-[1.5px] !border-border !bg-popover transition-colors hover:!border-primary"
                        />
                        <button
                            type="button"
                            aria-label={`Add node after ${handle.label ?? "this step"}`}
                            aria-haspopup="menu"
                            aria-expanded={menuHandle === handle.id}
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => { e.stopPropagation(); setMenuHandle((current) => (current === handle.id ? null : handle.id)); }}
                            className={cn(
                                "nodrag nopan ml-0.5 flex size-5 items-center justify-center rounded-full border border-border/80 bg-background text-muted-foreground shadow-sm transition-[opacity,color,border-color,transform] duration-150 hover:scale-110 hover:border-primary/50 hover:text-primary focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                menuHandle === handle.id ? "opacity-100 border-primary/50 text-primary" : (selected ? "opacity-100" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100")
                            )}
                        >
                            <Plus className="size-3" aria-hidden="true" />
                        </button>

                        {menuHandle === handle.id && (
                            <div
                                ref={menuRef}
                                role="menu"
                                aria-label="Add next node"
                                className="nodrag nopan absolute left-full top-1/2 z-50 ml-2 w-52 -translate-y-1/2 rounded-xl border border-border/80 bg-popover p-1.5 shadow-lg"
                                onPointerDown={(e) => e.stopPropagation()}
                            >
                                <p className="px-2 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                                    Add next step
                                </p>
                                <div className="max-h-64 overflow-y-auto">
                                    {QUICK_ADD_GROUPS.map((group) => (
                                        <div key={group.label} className="mb-1 last:mb-0">
                                            <p className="px-2 py-1 text-[10px] font-medium text-muted-foreground/80">{group.label}</p>
                                            {group.types.map((type) => {
                                                const def = NODE_TYPES.find((n) => n.type === type);
                                                if (!def) return null;
                                                return (
                                                    <button
                                                        key={type}
                                                        type="button"
                                                        role="menuitem"
                                                        onClick={() => addConnectedNode(type, handle.id, index)}
                                                        className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] text-foreground transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                                                    >
                                                        <NodeTile type={type} size="sm" />
                                                        <span className="truncate">{def.label}</span>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>
                ))}
            </div>
        </div>
    );
}

