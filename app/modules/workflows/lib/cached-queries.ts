import { cacheLife, cacheTag } from "next/cache";
import { prisma } from "@/lib/prisma";
import { redactValue } from "@/lib/redact";

/**
 * Server-side cache for the dashboard's read-heavy list queries.
 *
 * Each helper is keyed by `userId` (part of the cache key) and tagged for
 * per-tenant invalidation. Callers read the session first, then pass the id —
 * the cached scope never sees cookies/headers. Mutations call `updateTag`
 * with the same tag so the user's own writes are visible immediately.
 *
 * `cacheLife("dashboard")` is a 30 s profile defined in next.config.ts.
 */

export async function getWorkflowsByUserId(userId: string) {
    "use cache";
    cacheTag(`workflows:${userId}`);
    cacheLife("dashboard");
    const workflows = await prisma.workflow.findMany({
        where: { userId },
        orderBy: { updatedAt: "desc" },
        include: {
            executions: {
                orderBy: { startedAt: "desc" },
                take: 1,
                select: { status: true, startedAt: true },
            },
        },
    });
    return workflows.map((workflow) => ({
        ...workflow,
        nodes: redactValue(workflow.nodes),
        edges: redactValue(workflow.edges),
    }));
}

export async function getWorkflowStatsByUserId(userId: string) {
    "use cache";
    cacheTag(`stats:${userId}`);
    cacheLife("dashboard");
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const scope = { workflow: { userId } } as const;
    const [workflowGroups, runGroups] = await Promise.all([
        prisma.workflow.groupBy({
            by: ["active"],
            where: { userId },
            _count: { _all: true },
        }),
        prisma.execution.groupBy({
            by: ["status"],
            where: { ...scope, startedAt: { gte: sevenDaysAgo } },
            _count: { _all: true },
        }),
    ]);
    const total = workflowGroups.reduce((sum, row) => sum + row._count._all, 0);
    const active = workflowGroups.find((row) => row.active)?._count._all ?? 0;
    const runs7d = runGroups.reduce((sum, row) => sum + row._count._all, 0);
    const failed7d = runGroups.find((row) => row.status === "ERROR")?._count._all ?? 0;
    return { total, active, runs7d, failed7d };
}

export async function getExecutionsByUserId(userId: string, limit = 25) {
    "use cache";
    cacheTag(`executions:${userId}`);
    cacheLife("dashboard");
    const executions = await prisma.execution.findMany({
        where: { workflow: { userId } },
        orderBy: { startedAt: "desc" },
        take: limit,
        select: {
            id: true,
            status: true,
            trigger: true,
            startedAt: true,
            finishedAt: true,
            retryOfId: true,
            workflow: { select: { id: true, name: true } },
        },
    });
    return executions;
}
