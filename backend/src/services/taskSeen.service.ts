import crypto from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Activity older than this counts as already seen for a task the user has no
 * TaskSeen row for. Seen-state used to live only in each browser, so without a
 * baseline every old task would light up the first time this shipped.
 */
export const TASK_SEEN_BASELINE = '2026-12-17T00:00:00.000Z';

/** The user's seen marks: task id → ISO time of the latest activity they've seen. */
export async function listSeen(userId: string) {
  const rows = await prisma.taskSeen.findMany({ where: { userId }, select: { taskId: true, seenUpTo: true } });
  const seen: Record<string, string> = {};
  for (const r of rows) seen[r.taskId] = r.seenUpTo.toISOString();
  return { baseline: TASK_SEEN_BASELINE, seen };
}

/**
 * Record that the user has seen a task's activity up to `upTo` (the newest
 * activity time they had on screen). Only ever moves forward, so a slower,
 * older request can't bring a dot back.
 */
export async function markSeen(userId: string, taskId: string, upTo: Date) {
  // Never ahead of the server clock — a skewed client can't pre-mark the future.
  const at = new Date(Math.min(upTo.getTime(), Date.now()));
  const task = await prisma.task.findUnique({ where: { id: taskId }, select: { id: true } });
  if (!task) throw ApiError.notFound('Task not found');
  await prisma.$executeRaw`
    INSERT INTO "TaskSeen" ("id", "userId", "taskId", "seenUpTo", "updatedAt")
    VALUES (${crypto.randomUUID()}, ${userId}, ${taskId}, ${at}, NOW())
    ON CONFLICT ("userId", "taskId")
    DO UPDATE SET "seenUpTo" = GREATEST("TaskSeen"."seenUpTo", EXCLUDED."seenUpTo"), "updatedAt" = NOW()`;
  return { taskId, seenUpTo: at.toISOString() };
}
