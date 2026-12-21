CREATE TABLE "workspace_setting" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "resources" JSONB NOT NULL DEFAULT '{}',
    "verified" JSONB NOT NULL DEFAULT '{}',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workspace_setting_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "workspace_setting_userId_key" ON "workspace_setting"("userId");

ALTER TABLE "workspace_setting" ADD CONSTRAINT "workspace_setting_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
