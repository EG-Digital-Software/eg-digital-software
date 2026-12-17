import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useAuth } from '@/store/auth';
import { api } from '@/api/client';
import { adminApi } from '@/api/resources';
import { clientApi } from '@/api/client-portal';
import type { TaskApi } from '@/api/tasks';
import type { ApiEnvelope } from '@/types';

// ── "New activity" red dots, shared by the task board and the sidebar ────────
// What each user has seen is kept on the server (TaskSeen): per task, the time
// of the newest activity they had on screen when they opened it. Anything by
// someone else after that is new. Because it lives on the server, opening a
// task in one browser or device clears its dot everywhere, and a fresh browser
// doesn't light up old activity.

/** How often the dot feeds are refreshed (also on window focus). */
const ACTIVITY_POLL_MS = 8_000;

interface SeenState {
  /** Activity at or before this counts as seen for tasks never opened. */
  baseline: string;
  /** task id → ISO time of the newest activity the user has seen. */
  seen: Record<string, string>;
}

const seenKey = (meId: string | undefined) => ['task-seen', meId ?? 'anon'] as const;

const seenApi = {
  list: async () => (await api.get<ApiEnvelope<SeenState>>('/task-seen')).data.data,
  mark: async (taskId: string, upTo: string) => {
    await api.post('/task-seen', { taskId, upTo });
  },
};

const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) || 0 : 0);

/** The activity fields of a task — what the board and the activity feeds all carry. */
export interface ActivityTask {
  id: string;
  createdAt?: string;
  createdById?: string | null;
  comments?: { createdAt: string; authorId: string }[];
  notes?: { createdAt: string; authorId: string }[];
  attachments?: { createdAt: string; uploadedById?: string | null }[];
  approvals?: { createdAt: string; requestedById: string; decidedAt?: string | null; decidedById?: string | null; status: string }[];
}

/**
 * Per task: `lastTs` — the newest activity of anyone (what opening the task
 * marks as seen), and `lastOtherTs` — the newest activity by someone other than
 * me (what can make the dot red). Activity = task creation, comments, notes,
 * attachments, approval requests and decisions.
 */
export type TaskActivityMeta = Record<string, { lastTs: string; lastOtherTs: string }>;

export function taskActivityMeta(tasks: ActivityTask[], meId: string | undefined): TaskActivityMeta {
  const map: TaskActivityMeta = {};
  for (const t of tasks) {
    let lastTs = '';
    let lastOtherTs = '';
    const add = (ts: string | null | undefined, actor: string | null | undefined) => {
      if (!ts) return;
      if (ms(ts) > ms(lastTs)) lastTs = ts;
      if (actor !== meId && ms(ts) > ms(lastOtherTs)) lastOtherTs = ts;
    };
    add(t.createdAt, t.createdById ?? null);
    for (const c of t.comments ?? []) add(c.createdAt, c.authorId);
    for (const n of t.notes ?? []) add(n.createdAt, n.authorId);
    for (const a of t.attachments ?? []) add(a.createdAt, a.uploadedById ?? null);
    for (const ap of t.approvals ?? []) {
      add(ap.createdAt, ap.requestedById);
      add(ap.decidedAt, ap.decidedById ?? null);
    }
    map[t.id] = { lastTs, lastOtherTs };
  }
  return map;
}

/** True when someone else did something on the task after what the user has seen. */
function unseen(id: string, m: TaskActivityMeta[string] | undefined, state: SeenState | undefined) {
  if (!m || !state || !m.lastOtherTs) return false;
  const seenUpTo = Math.max(ms(state.seen[id]), ms(state.baseline));
  return ms(m.lastOtherTs) > seenUpTo;
}

/** Optimistically move a task's seen mark forward in the cache, then save it. */
function markSeenNow(qc: QueryClient, meId: string | undefined, taskId: string, upTo: string, impersonating: boolean) {
  if (!meId || !upTo) return;
  let changed = false;
  qc.setQueryData<SeenState>(seenKey(meId), (s) => {
    if (!s || ms(s.seen[taskId]) >= ms(upTo)) return s;
    changed = true;
    return { ...s, seen: { ...s.seen, [taskId]: upTo } };
  });
  // An admin viewing a client's portal must not clear that client's dots.
  if (!changed || impersonating) return;
  seenApi.mark(taskId, upTo).catch(() => {
    // Not saved — refetch so the dot reflects what the server really has.
    void qc.invalidateQueries({ queryKey: seenKey(meId) });
  });
}

/**
 * The signed-in user's seen state plus helpers. Every dot (rows, sidebar,
 * company picker) reads the same cached query, so they all clear together.
 */
export function useTaskSeen() {
  const meId = useAuth((s) => s.user?.id);
  const impersonating = useAuth((s) => !!s.impersonation);
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: seenKey(meId),
    queryFn: seenApi.list,
    enabled: !!meId,
    // Picks up tasks opened on another device / tab.
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
    staleTime: 0,
  });
  const isUnseen = useCallback((id: string, m: TaskActivityMeta[string] | undefined) => unseen(id, m, data), [data]);
  const markSeen = useCallback(
    (taskId: string, upTo: string) => markSeenNow(qc, meId, taskId, upTo, impersonating),
    [qc, meId, impersonating]
  );
  return { ready: !!data, isUnseen, markSeen };
}

/**
 * Sidebar dot for the employee portal: true while any task on the user's board
 * has activity they haven't opened (same rule as the red dot on the task rows).
 * Shares the board query with the Tasks page.
 */
export function useBoardHasNewActivity(taskApi: TaskApi, scopeKey: string, enabled = true) {
  const meId = useAuth((s) => s.user?.id);
  const { data: board } = useQuery({
    queryKey: ['tasks', scopeKey],
    queryFn: () => taskApi.board(),
    enabled: enabled && !!meId,
    refetchInterval: ACTIVITY_POLL_MS,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: true,
    staleTime: 0,
  });
  const { ready, isUnseen } = useTaskSeen();
  return useMemo(() => {
    if (!enabled || !meId || !board || !ready) return false;
    const meta = taskActivityMeta(board.buckets.flatMap((b) => b.tasks), meId);
    return Object.entries(meta).some(([id, m]) => isUnseen(id, m));
  }, [board, enabled, meId, ready, isUnseen]);
}

/** Shared query key for the client's lightweight task list (dashboard + nav dot). */
export const CLIENT_TASK_SUMMARY_KEY = ['client', 'task-summary'] as const;

/**
 * Client portal: how many tasks have activity the client hasn't opened. Driven
 * by the lightweight task summary instead of the full board, so the header poll
 * stays cheap. The dashboard and the Tasks page read the same cached query.
 */
export function useClientUnseenCount(enabled = true) {
  const meId = useAuth((s) => s.user?.id);
  const { data: tasks } = useQuery({
    queryKey: CLIENT_TASK_SUMMARY_KEY,
    queryFn: clientApi.taskSummary,
    enabled: enabled && !!meId,
    refetchInterval: ACTIVITY_POLL_MS,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: true,
    staleTime: 0,
  });
  const { ready, isUnseen } = useTaskSeen();
  return useMemo(() => {
    if (!enabled || !meId || !tasks || !ready) return 0;
    const meta = taskActivityMeta(tasks, meId);
    return Object.entries(meta).filter(([id, m]) => isUnseen(id, m)).length;
  }, [tasks, enabled, meId, ready, isUnseen]);
}

/** Client portal nav dot. */
export function useClientTaskActivity(enabled = true) {
  return useClientUnseenCount(enabled) > 0;
}

/**
 * Admin: which companies have tasks with activity this admin hasn't opened,
 * whoever made it (client or employee). Drives the sidebar Tasks dot and the
 * per-company dot on the Tasks picker; a company clears only once every
 * flagged task in it has been opened.
 */
export function useAdminTaskActivity() {
  const meId = useAuth((s) => s.user?.id);
  const { data: tasks } = useQuery({
    queryKey: ['admin', 'task-activity', 'tasks'],
    queryFn: () => adminApi.taskActivityByTask(),
    enabled: !!meId,
    refetchInterval: ACTIVITY_POLL_MS,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: true,
    staleTime: 0,
  });
  const { ready, isUnseen } = useTaskSeen();
  const companies = useMemo(() => {
    const out = new Set<string>();
    if (!meId || !tasks || !ready) return out;
    const meta = taskActivityMeta(tasks, meId);
    for (const t of tasks) if (isUnseen(t.id, meta[t.id])) out.add(t.clientId);
    return out;
  }, [tasks, meId, ready, isUnseen]);
  return { any: companies.size > 0, companyHasNew: (clientId: string) => companies.has(clientId) };
}
