-- Server-side "seen" state for task activity (red dots). Additive only: one new
-- table. No existing table, row or value is changed or removed.
CREATE TABLE "TaskSeen" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "seenUpTo" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TaskSeen_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TaskSeen_userId_taskId_key" ON "TaskSeen"("userId", "taskId");
CREATE INDEX "TaskSeen_userId_idx" ON "TaskSeen"("userId");
CREATE INDEX "TaskSeen_taskId_idx" ON "TaskSeen"("taskId");

ALTER TABLE "TaskSeen" ADD CONSTRAINT "TaskSeen_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;
