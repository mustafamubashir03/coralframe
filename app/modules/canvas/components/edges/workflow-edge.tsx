"use client";

import { BezierEdge, type EdgeProps } from "@xyflow/react";

/**
 * Built-in library edge, themed via globals.css (--xy-edge-*) and the
 * `defaultEdgeOptions` on ReactFlow (marker definition lives there).
 *
 * - `BezierEdge` is xyflow's stock "default" connection line
 * - `strokeDasharray` makes it a dotted connection
 * - `animated` is the library's own marching-dots animation (CSS-driven)
 *
 * No custom path math, no overlay streams, no hand-drawn markers — selection,
 * dragging and theming all go through xyflow's own mechanics.
 */
export function WorkflowEdgeComponent(props: EdgeProps) {
    return <BezierEdge {...props} style={{ strokeDasharray: "5 6" }} />;
}
