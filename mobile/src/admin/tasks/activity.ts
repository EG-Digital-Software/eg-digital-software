import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api } from '../../api/client';
import { taskActivityByTask, type ActivityTask, type AdminTask } from '../../api/admin/tasks';
import type { TaskApproval } from '../../api/types';
import { useAuth } from '../../context/AuthContext';

/**
 * "New activity" seen-state for the admin boards — the phone's copy of the web's
 * lib/taskSeen.ts. What each user has seen is kept on the server (TaskSeen): per
 * task, the time of the newest activity they had on screen when they opened it.
 * Opening a task on the phone clears its dot on the web too, and the other way round.
 */

interface SeenState {
  /** Activity at or before this counts as seen for tasks never opened. */
  baseline: string;
  /** task id → ISO time of the newest activity the user has seen. */
  seen: Record<string, string>;
}

const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) || 0 : 0);
const seenKey = (meId: string | undefined, demo: boolean) => ['task-seen', meId ?? 'anon', demo ? 'demo' : 'live'] as const;

function useSeenState() {
  const { user, inDemo } = useAuth();
  const meId = user?.id;
  const key = seenKey(meId, inDemo);
  const q = useQuery({
    queryKey: key,
    queryFn: () => api.get<SeenState>('/task-seen'),
    enabled: !!meId,
    // Picks up tasks opened on the web or another phone.
    refetchInterval: 30_000,
    staleTime: 0,
  });
  return { meId, key, state: q.data };
}

/** Optimistically move a task's seen mark forward, then save it on the server. */
function markSeenNow(qc: QueryClient, key: readonly unknown[], taskId: string, upTo: string) {
  if (!upTo) return;
  let changed = false;
  qc.setQueryData<SeenState>(key, (s) => {
    if (!s || ms(s.seen[taskId]) >= ms(upTo)) return s;
    changed = true;
    return { ...s, seen: { ...s.seen, [taskId]: upTo } };
  });
  if (!changed) return;
  api.post('/task-seen', { taskId, upTo }).catch(() => {
    void qc.invalidateQueries({ queryKey: key });
  });
}

/** Where a task's unseen activity starts: the later of its seen mark and the baseline. */
const seenFrom = (id: string, state: SeenState) => Math.max(ms(state.seen[id]), ms(state.baseline));

// ─── Activity (same rules as the web) ────────────────────

export type ActivityMeta = { lastTs: string; lastOtherTs: string };

type ActivityEvent = { ts: string; actor: string | null };

function eventsOf(t: ActivityTask): ActivityEvent[] {
  const events: ActivityEvent[] = [];
  if (t.createdAt) events.push({ ts: t.createdAt, actor: t.createdById ?? null });
  for (const c of t.comments ?? []) events.push({ ts: c.createdAt, actor: c.authorId });
  for (const n of t.notes ?? []) events.push({ ts: n.createdAt, actor: n.authorId });
  for (const a of t.attachments ?? []) events.push({ ts: a.createdAt, actor: a.uploadedById ?? null });
  for (const ap of t.approvals ?? []) {
    events.push({ ts: ap.createdAt, actor: ap.requestedById ?? null });
    if (ap.decidedAt) events.push({ ts: ap.decidedAt, actor: ap.decidedById ?? null });
  }
  return events;
}

/** Newest activity of anyone (what opening marks seen) and of someone other than me (what lights the dot). */
export function activityMeta(t: ActivityTask, meId?: string): ActivityMeta {
  let lastTs = '';
  let lastOtherTs = '';
  for (const e of eventsOf(t)) {
    if (ms(e.ts) > ms(lastTs)) lastTs = e.ts;
    if (e.actor !== meId && ms(e.ts) > ms(lastOtherTs)) lastOtherTs = e.ts;
  }
  return { lastTs, lastOtherTs };
}

const isUnseen = (t: ActivityTask, state: SeenState | undefined, meId: string | undefined) => {
  if (!state) return false;
  const m = activityMeta(t, meId);
  return !!m.lastOtherTs && ms(m.lastOtherTs) > seenFrom(t.id, state);
};

/**
 * How many things others did on a task since the admin last opened it (messages,
 * notes, files, approvals…) — the number shown on its badge.
 */
function unseenCount(t: ActivityTask, state: SeenState | undefined, meId: string | undefined): number {
  if (!state || !isUnseen(t, state, meId)) return 0;
  const from = seenFrom(t.id, state);
  return Math.max(1, eventsOf(t).filter((e) => ms(e.ts) > from && e.actor !== meId).length);
}

export type NewSince = { ts: string; statuses: string | null };

// ─── One board ────────────────────────────────────────────

/** Seen-state for the signed-in admin (seen marks are per task, so any board shares them). */
export function useBoardSeen(_clientId: string) {
  const qc = useQueryClient();
  const { meId, key, state } = useSeenState();
  const ready = !!state;
  const keyStr = key.join('|');
  const markOpened = useCallback(
    (t: ActivityTask) => {
      if (!state) return;
      markSeenNow(qc, key, t.id, activityMeta(t, meId).lastTs);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [qc, state, meId, keyStr]
  );
  return {
    ready,
    /** Activity on this task the admin hasn't opened (and didn't make). */
    isUpdated: (t: ActivityTask) => isUnseen(t, state, meId),
    /** How many new things others did on this task since it was last opened (0 = none). */
    newCount: (t: ActivityTask) => unseenCount(t, state, meId),
    /** Where its unseen activity starts (null when there is none). */
    newSince: (t: ActivityTask): NewSince | null =>
      state && isUnseen(t, state, meId) ? { ts: new Date(seenFrom(t.id, state)).toISOString(), statuses: null } : null,
    /** Record the task's current activity as seen (on the server, so every device clears). */
    markOpened,
  };
}

// ─── All customers (picker dots) ─────────────────────────

/** Which customers have task activity this admin hasn't opened, with counts. */
export function useAdminTaskActivity() {
  const { meId, state } = useSeenState();
  const q = useQuery({ queryKey: ['admin-tasks', 'activity'], queryFn: taskActivityByTask, enabled: !!meId, refetchInterval: 8_000 });
  /** clientId → number of its tasks with unseen activity. */
  const companies = useMemo(() => {
    const out = new Map<string, number>();
    if (!meId || !state) return out;
    for (const t of q.data ?? []) {
      if (isUnseen(t, state, meId)) out.set(t.clientId, (out.get(t.clientId) ?? 0) + 1);
    }
    return out;
  }, [q.data, meId, state]);
  let total = 0;
  companies.forEach((n) => (total += n));
  return {
    any: total > 0,
    /** Tasks with unseen activity across every customer. */
    total,
    companyHasNew: (clientId: string) => companies.has(clientId),
    /** Tasks with unseen activity for one customer. */
    companyCount: (clientId: string) => companies.get(clientId) ?? 0,
  };
}

// ─── What's new ───────────────────────────────────────────

export type WhatsNewTarget = 'chat' | 'details' | 'files' | 'approvals' | 'access' | 'archive' | null;
export interface WhatsNewItem {
  key: string;
  icon: 'sparkles-outline' | 'chatbubble-outline' | 'document-text-outline' | 'key-outline' | 'attach' | 'archive-outline' | 'time-outline' | 'checkmark-circle-outline' | 'close-circle-outline' | 'refresh';
  title: string;
  by?: string;
  target: WhatsNewTarget;
}

const names = (list: (string | null | undefined)[]) => [...new Set(list.filter(Boolean) as string[])].join(', ');
type Ap = TaskApproval & { requestedById?: string; decidedById?: string | null };

/** Everything someone else did on a task since `since` — one short line per kind. */
export function whatsNewItems(task: AdminTask, since: NewSince, meId: string | undefined): WhatsNewItem[] {
  const isNew = (ts?: string | null, actor?: string | null) => !!ts && ts > since.ts && actor !== meId;
  const items: WhatsNewItem[] = [];
  const group = (key: string, icon: WhatsNewItem['icon'], one: string, many: string, by: (string | null | undefined)[], target: WhatsNewTarget) => {
    if (by.length) items.push({ key, icon, title: by.length === 1 ? one : `${by.length} ${many}`, by: names(by), target });
  };

  if (isNew(task.createdAt, task.createdById)) items.push({ key: 'task', icon: 'sparkles-outline', title: 'New task added', target: null });
  const notes = task.notes ?? [];
  group('chat', 'chatbubble-outline', 'New message', 'new messages', task.comments.filter((c) => isNew(c.createdAt, c.authorId)).map((c) => c.authorName), 'chat');
  group('notes', 'document-text-outline', 'New note added', 'new notes added',
    notes.filter((n) => (n.kind ?? 'NOTE') === 'NOTE' && isNew(n.createdAt, n.authorId)).map((n) => n.authorName), 'details');
  group('access', 'key-outline', 'New access point added', 'new access points added',
    notes.filter((n) => n.kind === 'ACCESS_POINT' && isNew(n.createdAt, n.authorId)).map((n) => n.authorName), 'access');
  group('files', 'attach', 'New file uploaded', 'new files uploaded',
    task.attachments.filter((f) => isNew(f.createdAt, f.uploadedById)).map((f) => f.uploadedByName), 'files');
  group('archive', 'archive-outline', 'New archive file uploaded', 'new archive files uploaded',
    (task.archive ?? []).filter((f) => isNew(f.createdAt, f.uploadedById)).map((f) => f.uploadedByName), 'archive');

  const approvals = (task.approvals ?? []) as Ap[];
  const rootNo = new Map(approvals.filter((a) => !a.parentId).sort((x, y) => x.createdAt.localeCompare(y.createdAt)).map((a, i) => [a.id, i + 1]));
  const label = (a: Ap) => {
    if (!a.parentId) return `Approval #${rootNo.get(a.id) ?? '?'}`;
    const subs = approvals.filter((x) => x.parentId === a.parentId).sort((x, y) => x.createdAt.localeCompare(y.createdAt));
    return `Resubmission #${rootNo.get(a.parentId) ?? '?'}.${subs.findIndex((x) => x.id === a.id) + 1}`;
  };
  for (const a of [...approvals].sort((x, y) => x.createdAt.localeCompare(y.createdAt))) {
    if (isNew(a.createdAt, a.requestedById)) {
      items.push({ key: `ap-new-${a.id}`, icon: 'time-outline', title: `New ${a.parentId ? 'resubmission' : 'approval request'} (${label(a)})`, by: a.requestedByName, target: 'approvals' });
    }
    if (a.status !== 'PENDING' && isNew(a.decidedAt, a.decidedById)) {
      items.push({
        key: `ap-dec-${a.id}`,
        icon: a.status === 'APPROVED' ? 'checkmark-circle-outline' : 'close-circle-outline',
        title: `${label(a)} ${a.status === 'APPROVED' ? 'approved' : 'rejected'}`,
        by: a.decidedByName ?? undefined,
        target: 'approvals',
      });
    }
  }
  const statuses = approvals.map((a) => a.status).join(',');
  if (!items.some((i) => i.target === 'approvals') && since.statuses !== null && since.statuses !== statuses) {
    items.push({ key: 'ap-status', icon: 'refresh', title: 'Approval status changed', target: 'approvals' });
  }
  return items;
}
