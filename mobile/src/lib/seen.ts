import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { api, getSession } from '../api/client';
import type { Task } from '../api/types';

/**
 * "Read up to" mark for each task chat, kept on the server (TaskSeen) — the same
 * marks the web's red dots use. Per task: the time of the newest activity the
 * user has seen. Reading a chat on the phone clears the dot on the web too, and
 * opening the task on the web clears it here.
 */
interface SeenState {
  /** Activity at or before this counts as seen for tasks never opened. */
  baseline: string;
  /** task id → ISO time of the newest activity the user has seen. */
  seen: Record<string, string>;
}

let state: SeenState | null = null;
let loadedFor: string | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let appStateSub: { remove: () => void } | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) || 0 : 0);

async function refresh() {
  const forUser = loadedFor;
  if (!forUser) return;
  try {
    const next = await api.get<SeenState>('/task-seen');
    // Ignore a reply that lands after the user changed.
    if (loadedFor !== forUser) return;
    // Keep marks made on this phone that the server hasn't confirmed yet.
    const merged = { ...next.seen };
    for (const [id, ts] of Object.entries(state?.seen ?? {})) if (ms(ts) > ms(merged[id])) merged[id] = ts;
    state = { baseline: next.baseline, seen: merged };
    emit();
  } catch {
    /* offline — keep what we have */
  }
}

/** Load the signed-in user's marks (and keep them fresh while signed in). */
export async function loadSeen(userId: string | null) {
  loadedFor = userId;
  state = null;
  if (timer) clearInterval(timer);
  timer = null;
  appStateSub?.remove();
  appStateSub = null;
  emit();
  if (!userId) return;
  // Picks up chats read on the web or another phone.
  timer = setInterval(() => void refresh(), 30_000);
  appStateSub = AppState.addEventListener('change', (s) => {
    if (s === 'active') void refresh();
  });
  await refresh();
}

/** Where a task's unread messages start: the later of its mark and the baseline. */
const readFrom = (taskId: string) => (state ? Math.max(ms(state.seen[taskId]), ms(state.baseline)) : Infinity);

/** Mark the task's chat as read up to its latest message. */
export function markSeen(task: Task) {
  const last = task.comments[task.comments.length - 1];
  if (!state || !last || ms(last.createdAt) <= readFrom(task.id)) return;
  state = { ...state, seen: { ...state.seen, [task.id]: last.createdAt } };
  emit();
  // An admin looking at a customer's portal must not clear that customer's dots.
  if (getSession()?.admin) return;
  api.post('/task-seen', { taskId: task.id, upTo: last.createdAt }).catch(() => undefined);
}

/** Messages from other people after the user's read mark (0 until marks load). */
export function unreadCount(task: Task, meId?: string): number {
  if (!state) return 0;
  const from = readFrom(task.id);
  return task.comments.filter((c) => ms(c.createdAt) > from && c.authorId !== meId).length;
}

/** Re-render when read marks change. */
export function useSeenVersion() {
  const [v, setV] = useState(0);
  useEffect(() => {
    const l = () => setV((x) => x + 1);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return v;
}
