-- Scoped credentials: NULL workflowId keeps the old workspace-wide behaviour.
ALTER TABLE "credential" ADD COLUMN "workflowId" TEXT;

CREATE INDEX "credential_userId_workflowId_idx" ON "credential"("userId", "workflowId");

ALTER TABLE "credential" ADD CONSTRAINT "credential_workflowId_fkey"
  FOREIGN KEY ("workflowId") REFERENCES "Workflow"("id") ON DELETE CASCADE ON UPDATE CASCADE;
