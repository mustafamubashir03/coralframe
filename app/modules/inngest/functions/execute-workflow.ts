import { runWorkflow } from "../../engine/lib/run-workflow";
import { inngest } from "../client";
import { workflowTriggered } from "../events";

export const executeWorkflow = inngest.createFunction({
    id: "execute-workflow",
    name: "Execute Workflow",
    // The engine is not yet idempotent per node: one failed retry would re-run
    // every node and duplicate Notion pages, GitHub issues, Telegram messages
    // and calendar events. Fail fast and let the user start a linked retry
    // (a new Execution row) instead. Per-node step boundaries are the real fix.
    retries: 0,
    // A duplicate `workflow/triggered` event for the same execution never
    // starts a second run.
    idempotency: "event.data.executionId",
    triggers: [workflowTriggered]
},
    async ({ event, step }) => {
        const { executionId, workflowId } = event.data;
        await step.run("run-workflow", async () => {
            await runWorkflow(executionId)
        });
        return { ok: true, workflowId, executionId }
    })