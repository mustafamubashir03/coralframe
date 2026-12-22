"use server"

import { revalidatePath, updateTag } from "next/cache"
import { redirect } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { requireAuth } from "../../auth/actions"
import { dispatchExecution } from "../lib/dispatch-execution"
import {
    getExecutionsByUserId,
    getWorkflowStatsByUserId,
    getWorkflowsByUserId,
} from "../lib/cached-queries"

import { redactValue } from "@/lib/redact";
import { parseWorkflowGraph } from "@/app/modules/canvas/lib/parse-graph";
import { runNode } from "@/app/modules/nodes/executors";
import {
    PINNED_INPUT_KEY,
    SIDE_EFFECT_WARNING,
    chooseTestInput,
    classifyNodeSideEffect,
    parsePinnedInput,
} from "@/app/modules/canvas/lib/test-step";
import { discoverResources, type DiscoveryResult } from "@/lib/resource-validation";

export async function getWorkflows() {
    const user = await requireAuth()
    return getWorkflowsByUserId(user.id)
}


export async function getWorkflow(id: string) {
    const user = await requireAuth()
    const workflow = await prisma.workflow.findFirst({
        where: { id, userId: user.id },
        include: {
            executions: {
                orderBy: { startedAt: 'desc' },
                take: 1,
                select: { status: true, startedAt: true }
            }
        }
    })
    if (!workflow) return null
    return {
        ...workflow,
        nodes: redactValue(workflow.nodes),
        edges: redactValue(workflow.edges),
    }
}

export async function createWorkflow(name = "Untitled workflow") {
    const user = await requireAuth()
    const workflow = await prisma.workflow.create({
        data: { name, userId: user.id }
    });
    revalidatePath("/")
    updateTag(`workflows:${user.id}`)
    updateTag(`stats:${user.id}`)
    redirect(`/workflows/${workflow.id}`)
}

export async function renameWorkflow(id: string, name: string) {
    try {
        const user = await requireAuth()
        await prisma.workflow.updateMany({
            where: { id, userId: user.id },
            data: { name: name.trim() || "untitled workflow" }
        })
        revalidatePath('/')
        revalidatePath(`/workflows/${id}`)
        updateTag(`workflows:${user.id}`)
        return { ok: true } as const
    } catch {
        return { ok: false, error: "Couldn't rename workflow. Please try again." } as const
    }
}

export async function deleteWorkflow(id: string) {
    const user = await requireAuth()
    await prisma.workflow.deleteMany({
        where: { id, userId: user.id }
    })
    // No revalidatePath needed: redirect('/') renders the list fresh.
    updateTag(`workflows:${user.id}`)
    updateTag(`stats:${user.id}`)
    redirect('/')
}


export async function getWorkflowStats() {
    const user = await requireAuth()
    return getWorkflowStatsByUserId(user.id)
}

export async function saveWorkflowGraph(
    id: string,
    graph: { nodes: unknown[]; edges: unknown[] },
) {
    const user = await requireAuth()
    try {
        await prisma.workflow.updateMany({
            where: { id, userId: user.id },
            data: {
                nodes: graph.nodes as never,
                edges: graph.edges as never,
            },
        })
        updateTag(`workflows:${user.id}`)
        return { ok: true } as const
    } catch (error) {
        console.error("Failed to save workflow graph", error)
        return { ok: false, error: "Couldn't save the workflow. Please try again." } as const
    }
}

export async function toggleActive(id: string, active: boolean) {
    try {
        const user = await requireAuth();
        await prisma.workflow.updateMany({
            where: { id, userId: user.id },
            data: { active }
        })
        revalidatePath('/')
        revalidatePath(`/workflows/${id}`)
        updateTag(`workflows:${user.id}`)
        updateTag(`stats:${user.id}`)
        return { ok: true } as const
    } catch {
        return { ok: false, error: "Couldn't update workflow. Please try again." } as const
    }
}


export async function triggerWorkflow(workflowId: string) {
    const user = await requireAuth()
    const workflow = await prisma.workflow.findFirst({
        where: { id: workflowId, userId: user.id }
    })
    if (!workflow) throw new Error("Workflow not found");

    const result = await dispatchExecution(workflowId, "MANUAL")
    revalidatePath('/')
    updateTag(`executions:${user.id}`)
    updateTag(`stats:${user.id}`)
    if ("error" in result) {
        throw new Error(result.error);
    }
    return result.executionId;
}

/** List the most recent executions, with workflow names, redacted. */
export async function getExecutions(limit = 25) {
    const user = await requireAuth()
    return getExecutionsByUserId(user.id, limit)
}

/** Load a single execution with per-step IO — redacted for display. */
export async function getExecution(id: string) {
    const user = await requireAuth()
    const execution = await prisma.execution.findFirst({
        where: { id, workflow: { userId: user.id } },
        include: {
            workflow: { select: { id: true, name: true } },
            steps: { orderBy: { startedAt: 'asc' } },
            retries: { orderBy: { startedAt: 'desc' }, select: { id: true, status: true, startedAt: true } },
        },
    })
    if (!execution) return null
    return {
        ...execution,
        data: redactValue(execution.data),
        steps: execution.steps.map((step) => ({
            ...step,
            input: redactValue(step.input ?? {}),
            output: redactValue(step.output ?? {}),
            error: redactValue(step.error ?? ""),
        })),
        retryOfId: execution.retryOfId,
        retries: execution.retries,
    }
}

/**
 * Re-run the original execution — a fresh attempt under Inngest, linked to
 * the original row. Whole-graph replay: all steps re-execute.
 */
export async function retryExecution(id: string) {
    const user = await requireAuth()
    const execution = await prisma.execution.findFirst({
        where: { id, workflow: { userId: user.id } },
    })
    if (!execution) throw new Error("Execution not found")
    const result = await dispatchExecution(
        execution.workflowId,
        execution.trigger,
        (execution.data as Record<string, unknown> | null) ?? undefined,
        execution.id,
    )
    revalidatePath('/')
    updateTag(`executions:${user.id}`)
    updateTag(`stats:${user.id}`)
    if ("error" in result) throw new Error(result.error);
    redirect(`/executions/${result.executionId}`)
}

/**
 * Test ONE node with the same executor, credential resolution and {{}}
 * interpolation as a real run. It deliberately does NOT create Execution or
 * ExecutionStep rows, so testing never pollutes execution history or
 * duplicates external records. Upstream nodes are not executed: input comes
 * from a pinned JSON object or, failing that, the latest stored step input.
 */
export async function testWorkflowNode(
    workflowId: string,
    nodeId: string,
    options: { pinnedInput?: string; confirmExternalWrite?: boolean } = {},
) {
    const user = await requireAuth()
    const workflow = await prisma.workflow.findFirst({ where: { id: workflowId, userId: user.id } })
    if (!workflow) return { ok: false as const, error: "Workflow not found." }

    const { nodes } = parseWorkflowGraph(workflow.nodes, workflow.edges)
    const node = nodes.find((entry) => entry.id === nodeId)
    if (!node) return { ok: false as const, error: "Node not found in this workflow." }

    const config = (node.data.config ?? {}) as Record<string, unknown>
    const sideEffect = classifyNodeSideEffect(node.data.nodeType, config)
    if (sideEffect === "external_write" && !options.confirmExternalWrite) {
        return {
            ok: false as const,
            needsConfirmation: true,
            sideEffect,
            warning: SIDE_EFFECT_WARNING[sideEffect],
            error: "Confirmation required before testing a step with external side effects.",
        }
    }

    // Explicit inspector draft wins over the saved pin; invalid JSON never
    // silently falls back to live data.
    const savedPin = config[PINNED_INPUT_KEY]
    const pinRaw = options.pinnedInput ?? (typeof savedPin === "string" ? savedPin : "")
    let pinned: Record<string, unknown> | null = null
    if (String(pinRaw ?? "").trim()) {
        const parsedPin = parsePinnedInput(pinRaw)
        if (!parsedPin.ok) return { ok: false as const, sideEffect, error: parsedPin.error }
        pinned = parsedPin.value
    }

    const lastStep = await prisma.executionStep.findFirst({
        where: { nodeId, execution: { workflowId } },
        orderBy: { startedAt: "desc" },
        select: { input: true, status: true, startedAt: true, executionId: true },
    })
    const live = lastStep && lastStep.input && typeof lastStep.input === "object" && !Array.isArray(lastStep.input)
        ? (lastStep.input as Record<string, unknown>)
        : null
    const { source, input } = chooseTestInput({ pinned, live })
    const liveFrom = lastStep
        ? { executionId: lastStep.executionId, status: lastStep.status, startedAt: lastStep.startedAt }
        : null

    try {
        const result = await runNode({ node, item: input, executionId: "test-step", userId: user.id, workflowId })
        return {
            ok: true as const,
            sideEffect,
            inputSource: source,
            input: redactValue(input),
            output: redactValue(result.output ?? result.item ?? null),
            item: redactValue(result.item ?? input),
            branch: result.branch ?? null,
            liveFrom,
        }
    } catch (error) {
        return {
            ok: false as const,
            sideEffect,
            inputSource: source,
            error: redactValue(error instanceof Error ? error.message : String(error)),
            liveFrom,
        }
    }
}

/**
 * Read-only resource discovery for the node inspector. Uses the caller's own
 * credentials (platform connection for the demo workspace, otherwise their
 * encrypted vault) after verifying the workflow belongs to them. No secret
 * ever crosses this boundary.
 */
export async function discoverNodeResources(workflowId: string, provider: string): Promise<DiscoveryResult> {
    const user = await requireAuth()
    const workflow = await prisma.workflow.findFirst({ where: { id: workflowId, userId: user.id }, select: { id: true } })
    if (!workflow) return { supported: false, options: [], hint: "Workflow not found." }
    return discoverResources(provider, user.id)
}
