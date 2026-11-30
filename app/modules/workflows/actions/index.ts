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
