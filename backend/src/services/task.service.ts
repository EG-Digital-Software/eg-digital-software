import { Prisma, Role, TaskPriority, TaskProgress } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { logger } from '../config/logger.js';
import { ApiError } from '../utils/ApiError.js';
import { storage } from './storage/index.js';
import { buildArchiveSiteInBackground, isSiteUpload, removeArchiveSite } from './archiveSite.service.js';
import { nextSequence, formatTaskNumber } from '../utils/sequence.js';
import { notify } from './notification.service.js';
import { pushToCustomer } from './push.service.js';

/**
 * @mention tokens are embedded inline in a chat message body as
 * `@[Full Name](ROLE:userId)`. Storing them in the existing `body` column keeps
 * mentions schema-free — no new table or column on the shared database.
 */
const MENTION_RE = /@\[([^\]]+)\]\((SUPER_ADMIN|EMPLOYEE|CLIENT|SUPPLIER|TEAM):([0-9a-fA-F-]+)\)/g;

/**
 * Employees are never named in a task's chat: everyone sees the task's assigned
 * team instead (or this, when no team is set). A team is tagged in the chat as
 * `@[Team Alpha](TEAM:taskId)` and reaches the employees assigned to the task.
 */
const STAFF_FALLBACK_NAME = 'EG Digital Team';
const teamName = (task: { assignedTeam?: string | null }) => task.assignedTeam || STAFF_FALLBACK_NAME;

/** The name shown for a chat author: the assigned team for an employee. */
function chatName(task: { assignedTeam?: string | null }, who: { type: Role | string; name: string }): string {
  return who.type === Role.EMPLOYEE ? teamName(task) : who.name;
}

/** A message body with every employee tag shown as the task's team tag. */
function maskEmployeeMentions(body: string, task: { id: string; assignedTeam?: string | null }): string {
  return body.replace(MENTION_RE, (whole, _name, type) =>
    type === Role.EMPLOYEE ? `@[${teamName(task)}](TEAM:${task.id})` : whole
  );
}

/** A chat message (and its reactions) with employee names swapped for the team. */
function maskComment<C extends { authorType: Role; authorName: string; body: string; reactions?: { userType: Role; userName: string }[] }>(
  task: { id: string; assignedTeam?: string | null },
  c: C
): C {
  return {
    ...c,
    authorName: chatName(task, { type: c.authorType, name: c.authorName }),
    body: maskEmployeeMentions(c.body, task),
    ...(c.reactions
      ? { reactions: c.reactions.map((r) => ({ ...r, userName: chatName(task, { type: r.userType, name: r.userName }) })) }
      : {}),
  };
}

/** The task board each mentioned role lands on when they open the notification. */
const MENTION_HOME: Partial<Record<Role, string>> = {
  SUPER_ADMIN: '/admin/tasks',
  EMPLOYEE: '/employee/tasks',
  CLIENT: '/client/tasks',
};

/** Distinct (userId, userType) pairs tagged in a message body. */
function parseMentions(body: string): Array<{ userId: string; userType: Role }> {
  const seen = new Set<string>();
  const out: Array<{ userId: string; userType: Role }> = [];
  for (const m of body.matchAll(MENTION_RE)) {
    const userType = m[2] as Role;
    const userId = m[3];
    const key = `${userType}:${userId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ userId, userType });
  }
  return out;
}

/** Plain text with each mention collapsed to `@Full Name`, for the preview. */
function stripMentions(body: string): string {
  return body.replace(MENTION_RE, '@$1');
}

/** Fire-and-forget a notification to everyone tagged in a chat message. */
function notifyMentions(
  task: { id: string; title: string; assignedTeam?: string | null },
  author: { id: string; type: Role; name: string },
  body: string
): void {
  void (async () => {
    const preview = stripMentions(maskEmployeeMentions(body, task)).replace(/\s+/g, ' ').trim();
    const targets: Array<{ userId: string; userType: Role }> = [];
    for (const m of parseMentions(body)) {
      if ((m.userType as string) === 'TEAM') {
        // A team tag reaches the employees assigned to this task.
        if (m.userId !== task.id) continue;
        const assignees = await prisma.taskAssignee.findMany({
          where: { taskId: task.id, userType: Role.EMPLOYEE },
          select: { userId: true, userType: true },
        });
        targets.push(...assignees);
      } else {
        targets.push(m);
      }
    }
    const seen = new Set<string>();
    for (const t of targets) {
      // Tagging yourself does not notify you.
      if (t.userId === author.id || seen.has(t.userId)) continue;
      seen.add(t.userId);
      notify({
        userId: t.userId,
        userType: t.userType,
        type: 'TASK_MENTION',
        title: `${chatName(task, author)} mentioned you`,
        body: preview ? `${task.title} — ${preview.slice(0, 140)}` : task.title,
        link: MENTION_HOME[t.userType] ?? '/',
        entityType: 'task',
        entityId: task.id,
      });
    }
  })().catch((err) => logger.warn({ err, taskId: task.id }, 'Mention notification failed'));
}

/**
 * Fire-and-forget a notification to the author of the message being replied
 * to — unless they're replying to themselves, or are already @mentioned in the
 * reply (the mention notification covers it).
 */
function notifyReply(
  task: { id: string; title: string; assignedTeam?: string | null },
  author: { id: string; type: Role; name: string },
  original: { authorId: string; authorType: Role },
  body: string
): void {
  if (original.authorId === author.id) return;
  if (parseMentions(body).some((m) => m.userId === original.authorId)) return;
  const preview = stripMentions(maskEmployeeMentions(body, task)).replace(/\s+/g, ' ').trim();
  notify({
    userId: original.authorId,
    userType: original.authorType,
    type: 'TASK_REPLY',
    title: `${chatName(task, author)} replied to your message`,
    body: preview ? `${task.title} — ${preview.slice(0, 140)}` : task.title,
    link: MENTION_HOME[original.authorType] ?? '/',
    entityType: 'task',
    entityId: task.id,
  });
}

/**
 * Push a new chat message to the customer's phones (the mobile app), whether
 * the app is open or not. Only messages from EG Eloma (team/admin) — the client's
 * own messages don't ping them. People already notified through an @mention or a
 * reply are skipped so one message never pings twice.
 */
function pushChatToClient(
  customerId: string,
  task: { id: string; title: string; assignedTeam?: string | null },
  author: { id: string; type: Role; name: string },
  body: string,
  fileName: string | undefined,
  repliedToId: string | undefined
): void {
  if (author.type === Role.CLIENT) return;
  const already = parseMentions(body).map((m) => m.userId);
  if (repliedToId) already.push(repliedToId);
  const text = stripMentions(maskEmployeeMentions(body, task)).replace(/\s+/g, ' ').trim();
  pushToCustomer(
    customerId,
    {
      title: task.title,
      body: `${chatName(task, author)}: ${text || (fileName ? `📎 ${fileName}` : 'sent a message')}`,
      data: { type: 'TASK_MESSAGE', entityType: 'task', entityId: task.id },
    },
    already
  );
}

/**
 * Microsoft Planner-style task board, scoped to one customer. Buckets are the
 * columns, tasks the cards. Assignees/comments/attachments reference staff by
 * (userId, userType) the same polymorphic way notifications do.
 */

/** Everything the board and the task detail need in one shape. */
const taskInclude = {
  assignees: true,
  labels: { include: { label: true } },
  checklist: { orderBy: { order: 'asc' } },
  comments: {
    orderBy: { createdAt: 'asc' },
    include: {
      attachments: { orderBy: { createdAt: 'asc' } },
      reactions: { orderBy: { createdAt: 'asc' } },
    },
  },
  notes: { orderBy: { createdAt: 'asc' } },
  // Task-level attachments only — approval files are scoped to their request.
  attachments: { where: { approvalId: null }, orderBy: { createdAt: 'asc' } },
  approvals: {
    orderBy: { createdAt: 'desc' },
    include: { attachments: { orderBy: { createdAt: 'asc' } } },
  },
  // Old/new website links set in the Archive tab (one pair per task).
  websiteShowcases: {
    orderBy: { createdAt: 'asc' },
    take: 1,
    select: { oldSiteUrl: true, newSiteUrl: true, updatedAt: true },
  },
} satisfies Prisma.TaskInclude;

/**
 * Flatten the label join rows into plain labels, and split the task-level files
 * into `attachments` (the Attachments tab + chat files) and `archive` (the
 * Archive tab). Keeping the split here means every read path (board, single
 * task, cross-customer) shapes identically.
 */
function shapeTask<T extends { labels: { label: unknown }[] }>(task: T) {
  const withFiles = task as T & { attachments?: { kind?: string | null }[] };
  const allFiles = withFiles.attachments ?? [];
  const archive = allFiles.filter((f) => f.kind === 'ARCHIVE');
  const attachments = allFiles.filter((f) => f.kind !== 'ARCHIVE');
  // Access Point entries hold credentials and open only with a PIN (see
  // accessPoint.service); every read keeps who added them and when, not the text.
  const withNotes = task as T & { notes?: { kind: string }[] };
  const notes = withNotes.notes?.map((n) => (n.kind === 'ACCESS_POINT' ? { ...n, subject: null, body: '' } : n));
  // Employees are never named in the chat — everyone sees the assigned team.
  const withChat = task as T & {
    id: string;
    assignedTeam?: string | null;
    comments?: { authorType: Role; authorName: string; body: string; reactions?: { userType: Role; userName: string }[] }[];
  };
  const comments = withChat.comments?.map((c) => maskComment(withChat, c));
  // The Archive tab's website links, as one object (null when none are set).
  const { websiteShowcases, ...rest } = task as T & {
    websiteShowcases?: { oldSiteUrl: string | null; newSiteUrl: string | null; updatedAt: Date }[];
  };
  const links = websiteShowcases?.[0];
  const siteLinks = links && (links.oldSiteUrl || links.newSiteUrl) ? links : null;
  return {
    ...rest,
    labels: task.labels.map((l) => l.label),
    attachments,
    archive,
    ...(websiteShowcases ? { siteLinks } : {}),
    ...(notes ? { notes } : {}),
    ...(comments ? { comments } : {}),
  };
}

/**
 * Resolve uploader ids to display names. Attachments only snapshot `uploadedById`
 * (polymorphic across admin/employee/client), so we look the ids up live rather
 * than storing a name column — no migration, works on existing files, and always
 * reflects the current name. Ids are unique across the three user tables.
 */
async function resolveUploaderNames(ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  const map = new Map<string, string>();
  if (unique.length === 0) return map;
  const select = { id: true, firstName: true, lastName: true } as const;
  const [admins, employees, clients] = await Promise.all([
    prisma.adminUser.findMany({ where: { id: { in: unique } }, select }),
    prisma.employeeUser.findMany({ where: { id: { in: unique } }, select }),
    prisma.clientUser.findMany({ where: { id: { in: unique } }, select }),
  ]);
  for (const u of [...admins, ...employees, ...clients]) {
    map.set(u.id, `${u.firstName} ${u.lastName}`.trim());
  }
  return map;
}

type ShapedFile = { uploadedById?: string | null; uploadedByName?: string | null };

/** Stamp each attachment/archive file with its uploader's name, in place. */
async function attachUploaderNames(tasks: Array<{ attachments: unknown[]; archive: unknown[] }>): Promise<void> {
  const files: ShapedFile[] = [];
  for (const t of tasks) {
    for (const f of [...t.attachments, ...t.archive]) files.push(f as ShapedFile);
  }
  const ids = files.map((f) => f.uploadedById).filter((x): x is string => !!x);
  const names = await resolveUploaderNames(ids);
  for (const f of files) {
    f.uploadedByName = f.uploadedById ? names.get(f.uploadedById) ?? null : null;
  }
}

/** Resolve the internal Customer id from the public clientId (or 404). */
export async function resolveCustomerId(clientId: string): Promise<string> {
  const customer = await prisma.customer.findUnique({
    where: { clientId },
    select: { id: true },
  });
  if (!customer) throw ApiError.notFound('Customer not found');
  return customer.id;
}

const DEFAULT_BUCKETS = ['To do', 'In progress', 'Done'];

/**
 * The whole board: buckets (each with ordered tasks) and the customer's label
 * palette. A brand-new customer is seeded with the default Planner columns so
 * the board is never empty on first open.
 */
export async function getBoard(customerId: string) {
  let buckets = await prisma.taskBucket.findMany({
    where: { customerId },
    orderBy: { order: 'asc' },
    include: { tasks: { orderBy: { order: 'asc' }, include: taskInclude } },
  });

  if (buckets.length === 0) {
    await prisma.$transaction(
      DEFAULT_BUCKETS.map((name, order) =>
        prisma.taskBucket.create({ data: { customerId, name, order } })
      )
    );
    buckets = await prisma.taskBucket.findMany({
      where: { customerId },
      orderBy: { order: 'asc' },
      include: { tasks: { orderBy: { order: 'asc' }, include: taskInclude } },
    });
  }

  const labels = await prisma.taskLabel.findMany({
    where: { customerId },
    orderBy: { createdAt: 'asc' },
  });

  // Preview the number the next created task will get. Peeked (not incremented),
  // so it can shift if another task is created first — good enough for the form.
  const counter = await prisma.counter.findUnique({ where: { key: 'taskNumber' } });
  const nextTaskNumber = formatTaskNumber((counter?.value ?? 0) + 1);

  const shapedBuckets = buckets.map((b) => ({ ...b, tasks: b.tasks.map(shapeTask) }));
  await attachUploaderNames(shapedBuckets.flatMap((b) => b.tasks));
  return {
    buckets: shapedBuckets,
    labels,
    nextTaskNumber,
  };
}

// ─── Buckets ──────────────────────────────────────────────

export async function createBucket(customerId: string, name: string) {
  const count = await prisma.taskBucket.count({ where: { customerId } });
  return prisma.taskBucket.create({ data: { customerId, name, order: count } });
}

async function ensureBucket(customerId: string, bucketId: string) {
  const bucket = await prisma.taskBucket.findFirst({ where: { id: bucketId, customerId } });
  if (!bucket) throw ApiError.notFound('Bucket not found');
  return bucket;
}

/**
 * The customer's "Done" column, matched by name (case-insensitive). Completing
 * a task auto-files it here — but only if such a bucket exists, so customers
 * who rename or drop it are never surprised by tasks jumping around.
 */
function findDoneBucket(customerId: string) {
  return prisma.taskBucket.findFirst({
    where: { customerId, name: { equals: 'Done', mode: 'insensitive' } },
    orderBy: { order: 'asc' },
  });
}

export async function updateBucket(
  customerId: string,
  bucketId: string,
  input: { name?: string; order?: number }
) {
  await ensureBucket(customerId, bucketId);
  return prisma.taskBucket.update({ where: { id: bucketId }, data: input });
}

export async function deleteBucket(customerId: string, bucketId: string) {
  await ensureBucket(customerId, bucketId);
  await prisma.taskBucket.delete({ where: { id: bucketId } });
  return { id: bucketId };
}

/** Persist a new left-to-right column order. */
export async function reorderBuckets(customerId: string, orderedIds: string[]) {
  await prisma.$transaction(
    orderedIds.map((id, order) =>
      prisma.taskBucket.updateMany({ where: { id, customerId }, data: { order } })
    )
  );
  return { ok: true };
}

// ─── Tasks ────────────────────────────────────────────────

export interface AssigneeInput {
  userId: string;
  userType: Role;
  name: string;
  email?: string | null;
  avatarUrl?: string | null;
}

export interface ChecklistInput {
  text: string;
  done?: boolean;
}

export interface TaskInput {
  bucketId: string;
  title: string;
  description?: string | null;
  progress?: TaskProgress;
  priority?: TaskPriority;
  startDate?: string | null;
  dueDate?: string | null;
  assignees?: AssigneeInput[];
  labelIds?: string[];
  checklist?: ChecklistInput[];
  /** Show the Social Media Dashboard tab on this task. */
  showSocialDashboard?: boolean;
  /** Show the Content Calendar tab on this task. */
  showContentCalendar?: boolean;
  /** Show the SEO Dashboard, Local Listing and Azure Performance tabs. */
  showSeoDashboard?: boolean;
  showLocalListing?: boolean;
  showAzurePerformance?: boolean;
  /** Team shown to the client instead of the assigned employees. */
  assignedTeam?: string | null;
}

export async function ensureTask(customerId: string, taskId: string) {
  const task = await prisma.task.findFirst({ where: { id: taskId, customerId } });
  if (!task) throw ApiError.notFound('Task not found');
  return task;
}

/** Validate label ids belong to this customer, returning the safe subset. */
async function validLabelIds(customerId: string, labelIds: string[]): Promise<string[]> {
  if (labelIds.length === 0) return [];
  const rows = await prisma.taskLabel.findMany({
    where: { customerId, id: { in: labelIds } },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

export async function createTask(customerId: string, input: TaskInput, createdById?: string) {
  await ensureBucket(customerId, input.bucketId);
  const labelIds = await validLabelIds(customerId, input.labelIds ?? []);
  const completed = input.progress === TaskProgress.COMPLETED;

  // Number generation + insert share one transaction so the counter and the
  // row can never drift, even under concurrent creates.
  const task = await prisma.$transaction(async (tx) => {
    const count = await tx.task.count({ where: { bucketId: input.bucketId } });
    const taskNumber = formatTaskNumber(await nextSequence(tx, 'taskNumber'));
    return tx.task.create({
      data: {
        taskNumber,
        customerId,
        bucketId: input.bucketId,
        title: input.title,
        description: input.description ?? null,
        progress: input.progress ?? TaskProgress.NOT_STARTED,
        priority: input.priority ?? TaskPriority.MEDIUM,
        startDate: input.startDate ? new Date(input.startDate) : null,
        dueDate: input.dueDate ? new Date(input.dueDate) : null,
        order: count,
        completedAt: completed ? new Date() : null,
        showSocialDashboard: input.showSocialDashboard ?? false,
        showContentCalendar: input.showContentCalendar ?? false,
        showSeoDashboard: input.showSeoDashboard ?? false,
        showLocalListing: input.showLocalListing ?? false,
        showAzurePerformance: input.showAzurePerformance ?? false,
        assignedTeam: input.assignedTeam ?? null,
        createdById,
        assignees: input.assignees?.length
          ? {
              create: input.assignees.map((a) => ({
                userId: a.userId,
                userType: a.userType,
                name: a.name,
                email: a.email ?? null,
                avatarUrl: a.avatarUrl ?? null,
              })),
            }
          : undefined,
        labels: labelIds.length ? { create: labelIds.map((labelId) => ({ labelId })) } : undefined,
        checklist: input.checklist?.length
          ? {
              create: input.checklist.map((c, order) => ({
                text: c.text,
                done: c.done ?? false,
                order,
              })),
            }
          : undefined,
      },
      include: taskInclude,
    });
  });
  return shapeTask(task);
}

export async function getTask(customerId: string, taskId: string) {
  const task = await prisma.task.findFirst({
    where: { id: taskId, customerId },
    include: taskInclude,
  });
  if (!task) throw ApiError.notFound('Task not found');
  const shaped = shapeTask(task);
  await attachUploaderNames([shaped]);
  return shaped;
}

/**
 * Hours the task's customer has bought — every approved product assigned with
 * Unit/Hours on. Shown at the top of the task's Time Sheet tab. "Used" counts
 * time logged against each product across ALL of the customer's tasks, since
 * the hours belong to the customer, not to one task.
 */
export async function listTaskHourProducts(customerId: string, taskId: string) {
  await ensureTask(customerId, taskId);
  const rows = await prisma.customerProduct.findMany({
    where: { customerId, unitHoursEnabled: true, unitHours: { gt: 0 }, approvalStatus: 'APPROVED' },
    select: { id: true, issueDate: true, unitHours: true, product: { select: { name: true } } },
    orderBy: { issueDate: 'desc' },
  });
  const used = await prisma.taskTimeEntry.groupBy({
    by: ['customerProductId'],
    where: { customerProductId: { in: rows.map((r) => r.id) } },
    _sum: { hours: true },
  });
  const usedById = new Map(used.map((u) => [u.customerProductId, Number(u._sum.hours ?? 0)]));
  return rows.map((r) => {
    const totalHours = Number(r.unitHours);
    const usedHours = usedById.get(r.id) ?? 0;
    return {
      id: r.id,
      product: r.product.name,
      purchasedAt: r.issueDate,
      totalHours,
      usedHours,
      balanceHours: totalHours - usedHours,
    };
  });
}

// ─── Time sheet ───────────────────────────────────────────

type TimeEntryInput = { customerProductId?: string; workDate?: string; hours?: number; note?: string | null };
type TimeActor = { id: string; type: Role; name: string };

const timeEntryInclude = { customerProduct: { select: { product: { select: { name: true } } } } } as const;

function shapeTimeEntry(e: Prisma.TaskTimeEntryGetPayload<{ include: typeof timeEntryInclude }>) {
  return {
    id: e.id,
    customerProductId: e.customerProductId,
    product: e.customerProduct?.product.name ?? null,
    workDate: e.workDate,
    hours: Number(e.hours),
    note: e.note,
    authorId: e.authorId,
    authorType: e.authorType,
    authorName: e.authorName,
    createdAt: e.createdAt,
  };
}

/** Only admins and the team log time; clients view it. */
function assertCanLogTime(actor: { type: Role }) {
  if (actor.type !== Role.SUPER_ADMIN && actor.type !== Role.EMPLOYEE) {
    throw ApiError.forbidden('Only admins and team members can log time');
  }
}

/** The hours must come from one of this customer's own approved hours products. */
async function ensureHoursProduct(customerId: string, customerProductId: string) {
  const cp = await prisma.customerProduct.findFirst({
    where: { id: customerProductId, customerId, unitHoursEnabled: true, approvalStatus: 'APPROVED' },
    select: { id: true },
  });
  if (!cp) throw ApiError.badRequest("Pick one of this client's purchased hours");
}

const toWorkDate = (d: string) => new Date(`${d}T00:00:00.000Z`);
const roundHours = (h: number) => new Prisma.Decimal(Math.round(h * 100) / 100);

export async function listTimeEntries(customerId: string, taskId: string) {
  await ensureTask(customerId, taskId);
  const rows = await prisma.taskTimeEntry.findMany({
    where: { taskId },
    include: timeEntryInclude,
    orderBy: [{ workDate: 'desc' }, { createdAt: 'desc' }],
  });
  return rows.map(shapeTimeEntry);
}

export async function addTimeEntry(
  customerId: string,
  taskId: string,
  input: { customerProductId: string; workDate: string; hours: number; note?: string | null },
  actor: TimeActor
) {
  assertCanLogTime(actor);
  await ensureTask(customerId, taskId);
  await ensureHoursProduct(customerId, input.customerProductId);
  const entry = await prisma.taskTimeEntry.create({
    data: {
      customerId,
      taskId,
      customerProductId: input.customerProductId,
      workDate: toWorkDate(input.workDate),
      hours: roundHours(input.hours),
      note: input.note?.trim() || null,
      authorId: actor.id,
      authorType: actor.type,
      authorName: actor.name,
    },
    include: timeEntryInclude,
  });
  return shapeTimeEntry(entry);
}

/** Find an entry on this task that the actor may change: their own, or any for an admin. */
async function ownedTimeEntry(customerId: string, taskId: string, entryId: string, actor: { id: string; type: Role }) {
  assertCanLogTime(actor);
  await ensureTask(customerId, taskId);
  const entry = await prisma.taskTimeEntry.findFirst({ where: { id: entryId, taskId, customerId } });
  if (!entry) throw ApiError.notFound('Time entry not found');
  const isOwner = entry.authorId === actor.id && entry.authorType === actor.type;
  if (!isOwner && actor.type !== Role.SUPER_ADMIN) {
    throw ApiError.forbidden('You can only change your own time entries');
  }
  return entry;
}

export async function updateTimeEntry(customerId: string, taskId: string, entryId: string, input: TimeEntryInput, actor: TimeActor) {
  await ownedTimeEntry(customerId, taskId, entryId, actor);
  if (input.customerProductId) await ensureHoursProduct(customerId, input.customerProductId);
  const entry = await prisma.taskTimeEntry.update({
    where: { id: entryId },
    // Only the fields that were sent change.
    data: {
      ...(input.customerProductId !== undefined && { customerProductId: input.customerProductId }),
      ...(input.workDate !== undefined && { workDate: toWorkDate(input.workDate) }),
      ...(input.hours !== undefined && { hours: roundHours(input.hours) }),
      ...(input.note !== undefined && { note: input.note?.trim() || null }),
    },
    include: timeEntryInclude,
  });
  return shapeTimeEntry(entry);
}

export async function deleteTimeEntry(customerId: string, taskId: string, entryId: string, actor: TimeActor) {
  await ownedTimeEntry(customerId, taskId, entryId, actor);
  await prisma.taskTimeEntry.delete({ where: { id: entryId } });
  return { id: entryId };
}

export async function updateTask(
  customerId: string,
  taskId: string,
  input: Partial<TaskInput> & { bucketId?: string },
  /** Display name of the user making the edit — stamped on the notes when the
   * description changes so the "Full Notes" popup can show who wrote it. */
  actorName?: string
) {
  const existing = await ensureTask(customerId, taskId);
  if (input.bucketId) await ensureBucket(customerId, input.bucketId);

  const data: Prisma.TaskUpdateInput = {};
  if (input.title !== undefined) data.title = input.title;
  if (input.description !== undefined) {
    data.description = input.description;
    // Only stamp the author when we know who made the edit; never null it out.
    if (actorName) {
      data.descriptionAuthorName = actorName;
      data.descriptionUpdatedAt = new Date();
    }
  }
  if (input.priority !== undefined) data.priority = input.priority;
  if (input.showSocialDashboard !== undefined) data.showSocialDashboard = input.showSocialDashboard;
  if (input.showContentCalendar !== undefined) data.showContentCalendar = input.showContentCalendar;
  if (input.showSeoDashboard !== undefined) data.showSeoDashboard = input.showSeoDashboard;
  if (input.showLocalListing !== undefined) data.showLocalListing = input.showLocalListing;
  if (input.showAzurePerformance !== undefined) data.showAzurePerformance = input.showAzurePerformance;
  if (input.assignedTeam !== undefined) data.assignedTeam = input.assignedTeam;
  if (input.startDate !== undefined) data.startDate = input.startDate ? new Date(input.startDate) : null;
  if (input.dueDate !== undefined) data.dueDate = input.dueDate ? new Date(input.dueDate) : null;
  if (input.bucketId !== undefined) data.bucket = { connect: { id: input.bucketId } };
  if (input.progress !== undefined) {
    data.progress = input.progress;
    // Keep completedAt honest so the charts/grid can trust it.
    if (input.progress === TaskProgress.COMPLETED && existing.progress !== TaskProgress.COMPLETED) {
      data.completedAt = new Date();
    } else if (input.progress !== TaskProgress.COMPLETED) {
      data.completedAt = null;
    }
  }

  await prisma.task.update({ where: { id: taskId }, data });

  // Collections are replaced wholesale — simpler than diffing and the payloads
  // are tiny (a task has a handful of assignees / labels / checklist items).
  if (input.assignees !== undefined) {
    await prisma.taskAssignee.deleteMany({ where: { taskId } });
    if (input.assignees.length) {
      await prisma.taskAssignee.createMany({
        data: input.assignees.map((a) => ({
          taskId,
          userId: a.userId,
          userType: a.userType,
          name: a.name,
          email: a.email ?? null,
          avatarUrl: a.avatarUrl ?? null,
        })),
      });
    }
  }
  if (input.labelIds !== undefined) {
    const labelIds = await validLabelIds(customerId, input.labelIds);
    await prisma.taskLabelLink.deleteMany({ where: { taskId } });
    if (labelIds.length) {
      await prisma.taskLabelLink.createMany({ data: labelIds.map((labelId) => ({ taskId, labelId })) });
    }
  }
  if (input.checklist !== undefined) {
    await prisma.checklistItem.deleteMany({ where: { taskId } });
    if (input.checklist.length) {
      await prisma.checklistItem.createMany({
        data: input.checklist.map((c, order) => ({ taskId, text: c.text, done: c.done ?? false, order })),
      });
    }
  }

  // Auto-file a freshly-completed task into the Done bucket — unless this same
  // request already set an explicit bucket (respect what the user chose).
  const justCompleted =
    input.progress === TaskProgress.COMPLETED && existing.progress !== TaskProgress.COMPLETED;
  if (justCompleted && input.bucketId === undefined) {
    const done = await findDoneBucket(customerId);
    if (done && done.id !== existing.bucketId) {
      const end = await prisma.task.count({ where: { bucketId: done.id } });
      return moveTask(customerId, taskId, done.id, end);
    }
  }

  return getTask(customerId, taskId);
}

/**
 * Move a card to a target bucket and position, then compact the order of every
 * card in the affected bucket(s) so positions stay 0..n-1 with no gaps.
 */
export async function moveTask(
  customerId: string,
  taskId: string,
  targetBucketId: string,
  targetIndex: number
) {
  const task = await ensureTask(customerId, taskId);
  await ensureBucket(customerId, targetBucketId);
  const sourceBucketId = task.bucketId;

  await prisma.$transaction(async (tx) => {
    await tx.task.update({ where: { id: taskId }, data: { bucketId: targetBucketId } });

    const reindex = async (bucketId: string, insertId?: string, insertAt?: number) => {
      const ids = (
        await tx.task.findMany({
          where: { bucketId, id: { not: insertId } },
          orderBy: { order: 'asc' },
          select: { id: true },
        })
      ).map((t) => t.id);
      if (insertId !== undefined && insertAt !== undefined) {
        ids.splice(Math.max(0, Math.min(insertAt, ids.length)), 0, insertId);
      }
      await Promise.all(
        ids.map((id, order) => tx.task.update({ where: { id }, data: { order } }))
      );
    };

    await reindex(targetBucketId, taskId, targetIndex);
    if (sourceBucketId !== targetBucketId) await reindex(sourceBucketId);
  });

  return getTask(customerId, taskId);
}

export async function deleteTask(customerId: string, taskId: string) {
  await ensureTask(customerId, taskId);
  await prisma.task.delete({ where: { id: taskId } });
  return { id: taskId };
}

// ─── Task files (chat + attachments) ──────────────────────

type MulterLikeFile = { originalname: string; buffer: Buffer; mimetype: string; size: number };
/** A chat/attachment file: sent with the request, or already uploaded straight to storage. */
export type TaskFileInput = MulterLikeFile | UploadedApprovalFile;

const taskUploadPrefix = (taskId: string) => `tasks/${taskId}/uploads/`;

/**
 * Write-only URL for one chat/attachment file, so files of any size go straight
 * to storage instead of streaming through the API (which times out). `direct:
 * false` means the storage driver can't (local dev) — send the file as before.
 */
export async function createTaskUpload(customerId: string, taskId: string, fileName: string) {
  await ensureTask(customerId, taskId);
  const safeName = fileName.replace(/[^\w.-]+/g, '_') || 'file';
  const key = `${taskUploadPrefix(taskId)}${randomUUID()}/${safeName}`;
  const target = await storage.createDirectUpload(key);
  return target ? { direct: true as const, ...target } : { direct: false as const };
}

/** Store a task file and return the attachment fields describing it. */
async function storeTaskFile(taskId: string, file: TaskFileInput) {
  if ('buffer' in file) {
    const safeName = file.originalname.replace(/[^\w.-]+/g, '_');
    const key = `tasks/${taskId}/${Date.now()}-${safeName}`;
    const url = await storage.save(key, file.buffer, file.mimetype);
    return { fileName: file.originalname, url, size: file.size, contentType: file.mimetype };
  }
  // Directly uploaded: confirm it really landed in this task's upload area.
  const size = await confirmUpload(file, taskUploadPrefix(taskId));
  return { fileName: file.fileName, url: file.url, size, contentType: file.contentType || 'application/octet-stream' };
}

/**
 * Confirm a direct upload landed (finishing it server-side if only the final
 * commit was lost) and return its size; otherwise a clear, specific error.
 */
async function confirmUpload(u: UploadedApprovalFile, keyPrefix: string): Promise<number> {
  const stat = await storage.statUpload(u.url, keyPrefix, { contentType: u.contentType, size: u.size });
  if (!stat) throw ApiError.badRequest(`Upload of "${u.fileName}" is not a valid file for this task — please attach it again`);
  if ('error' in stat) throw ApiError.badRequest(`Upload of "${u.fileName}" did not complete: ${stat.error}. Please attach it again`);
  return stat.size;
}

// ─── Comments ─────────────────────────────────────────────

export async function addComment(
  customerId: string,
  taskId: string,
  author: { id: string; type: Role; name: string },
  body: string,
  file?: TaskFileInput,
  replyToId?: string
) {
  const task = await ensureTask(customerId, taskId);
  // A completed task's chat is closed: earlier messages stay readable, but no
  // new ones can be sent until the task is reopened.
  if (task.progress === 'COMPLETED') {
    throw ApiError.badRequest('This task is completed — its chat is closed for new messages');
  }
  // Check a direct upload before creating the message, so a failed one leaves no empty bubble.
  const stored = file ? await storeTaskFile(taskId, file) : null;

  // A reply can only quote a message in the same task's chat.
  const original = replyToId
    ? await prisma.taskComment.findFirst({ where: { id: replyToId, taskId }, select: { authorId: true, authorType: true } })
    : null;
  if (replyToId && !original) throw ApiError.badRequest('The message you are replying to no longer exists');

  const comment = await prisma.taskComment.create({
    data: { taskId, authorId: author.id, authorType: author.type, authorName: author.name, body, replyToId: replyToId || null },
  });

  // Tag anyone @mentioned in the message — fire-and-forget so a notification
  // hiccup never blocks the chat.
  notifyMentions(task, author, body);
  if (original) notifyReply(task, author, original, body);
  pushChatToClient(
    customerId,
    task,
    author,
    body,
    file ? ('originalname' in file ? file.originalname : file.fileName) : undefined,
    original?.authorId
  );

  // A file sent with the message is stored as a task attachment linked back to
  // this comment, so it shows both in the chat bubble and the Attachments tab.
  if (stored) {
    await prisma.taskAttachment.create({
      data: { taskId, commentId: comment.id, ...stored, uploadedById: author.id },
    });
  }

  const saved = await prisma.taskComment.findUnique({
    where: { id: comment.id },
    include: { attachments: { orderBy: { createdAt: 'asc' } } },
  });
  return saved ? maskComment(task, saved) : saved;
}

/**
 * A reaction must be exactly one emoji (one grapheme, which covers skin tones,
 * flags and ZWJ sequences like 👨‍👩‍👧) — never text.
 */
function isSingleEmoji(value: string): boolean {
  if (!value || value.length > 32) return false;
  if (!/^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|[#*0-9]|‍|️|⃣|[\u{E0020}-\u{E007F}])+$/u.test(value)) return false;
  if (!/\p{Extended_Pictographic}|\p{Regional_Indicator}|⃣/u.test(value)) return false;
  return [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(value)].length === 1;
}

/**
 * Toggle the signed-in user's emoji reaction on a chat message: adds it, or
 * removes it if they had already reacted with that emoji. Returns the message's
 * reactions after the change.
 */
export async function toggleCommentReaction(
  customerId: string,
  taskId: string,
  commentId: string,
  user: { id: string; type: Role; name: string },
  emoji: string
) {
  if (!isSingleEmoji(emoji)) throw ApiError.badRequest('A reaction must be a single emoji');
  const task = await ensureTask(customerId, taskId);
  const comment = await prisma.taskComment.findFirst({ where: { id: commentId, taskId } });
  if (!comment) throw ApiError.notFound('Comment not found');

  const key = { commentId_userId_emoji: { commentId, userId: user.id, emoji } };
  const existing = await prisma.taskCommentReaction.findUnique({ where: key });
  if (existing) {
    await prisma.taskCommentReaction.delete({ where: key }).catch(() => undefined);
  } else {
    // A double click can race two creates; the unique key makes the second a no-op.
    await prisma.taskCommentReaction
      .create({ data: { commentId, userId: user.id, userType: user.type, userName: user.name, emoji } })
      .catch((err) => {
        if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
      });
  }
  const reactions = await prisma.taskCommentReaction.findMany({ where: { commentId }, orderBy: { createdAt: 'asc' } });
  return reactions.map((r) => ({ ...r, userName: chatName(task, { type: r.userType, name: r.userName }) }));
}

export async function deleteComment(customerId: string, taskId: string, commentId: string) {
  await ensureTask(customerId, taskId);
  const comment = await prisma.taskComment.findFirst({ where: { id: commentId, taskId } });
  if (!comment) throw ApiError.notFound('Comment not found');
  await prisma.taskComment.delete({ where: { id: commentId } });
  return { id: commentId };
}

// ─── Notes (chat-style thread) ────────────────────────────

export async function addNote(
  customerId: string,
  taskId: string,
  author: { id: string; type: Role; name: string },
  body: string,
  kind: string = 'NOTE',
  subject?: string | null
) {
  await ensureTask(customerId, taskId);
  return prisma.taskNote.create({
    data: {
      taskId,
      kind,
      authorId: author.id,
      authorType: author.type,
      authorName: author.name,
      subject: subject ?? null,
      body,
    },
  });
}

/**
 * Edit a note's text. A user may only edit their OWN notes — ownership is
 * matched on (authorId, authorType). Non-destructive: only the body changes.
 */
export async function editNote(
  customerId: string,
  taskId: string,
  noteId: string,
  actor: { id: string; type: Role },
  body: string,
  subject?: string | null
) {
  await ensureTask(customerId, taskId);
  const note = await prisma.taskNote.findFirst({ where: { id: noteId, taskId } });
  if (!note) throw ApiError.notFound('Note not found');
  // Owner can edit their own; an admin can edit anyone's.
  const isOwner = note.authorId === actor.id && note.authorType === actor.type;
  if (!isOwner && actor.type !== Role.SUPER_ADMIN) {
    throw ApiError.forbidden('You can only edit your own entries');
  }
  return prisma.taskNote.update({
    where: { id: noteId },
    // Only touch the subject when the caller sent one (Access Point entries).
    data: { body, ...(subject !== undefined ? { subject } : {}) },
  });
}

/**
 * Delete a note/access-point entry. The author can delete their own; an admin
 * can delete anyone's. Non-destructive to other data — removes only this row.
 */
export async function deleteNote(
  customerId: string,
  taskId: string,
  noteId: string,
  actor: { id: string; type: Role }
) {
  await ensureTask(customerId, taskId);
  const note = await prisma.taskNote.findFirst({ where: { id: noteId, taskId } });
  if (!note) throw ApiError.notFound('Entry not found');
  const isOwner = note.authorId === actor.id && note.authorType === actor.type;
  if (!isOwner && actor.type !== Role.SUPER_ADMIN) {
    throw ApiError.forbidden('You can only delete your own entries');
  }
  await prisma.taskNote.delete({ where: { id: noteId } });
  return { id: noteId };
}

// ─── Attachments ──────────────────────────────────────────

export async function addAttachment(
  customerId: string,
  taskId: string,
  file: TaskFileInput,
  uploadedById?: string
) {
  await ensureTask(customerId, taskId);
  const stored = await storeTaskFile(taskId, file);
  return prisma.taskAttachment.create({
    data: { taskId, ...stored, uploadedById },
  });
}

export async function deleteAttachment(customerId: string, taskId: string, attachmentId: string) {
  await ensureTask(customerId, taskId);
  const attachment = await prisma.taskAttachment.findFirst({ where: { id: attachmentId, taskId } });
  if (!attachment) throw ApiError.notFound('Attachment not found');
  await prisma.taskAttachment.delete({ where: { id: attachmentId } });
  return { id: attachmentId };
}

// ─── Archive (admin-managed media the client/team can only view) ──────────────
//
// Reuses TaskAttachment with kind='ARCHIVE'. Files are stored raw (no
// compression), like approval files, so the admin can download them at their
// original quality. Only admins reach these functions — the routes live in the
// admin-only block, so the client/team can view the files but never mutate them.

export async function addArchiveFile(
  customerId: string,
  taskId: string,
  file: TaskFileInput,
  uploadedById?: string
) {
  await ensureTask(customerId, taskId);
  // Sent through the API (small files / no direct storage) — stored here.
  if ('buffer' in file) {
    const safeName = file.originalname.replace(/[^\w.\-]+/g, '_');
    const key = `tasks/${taskId}/archive/${Date.now()}-${safeName}`;
    const url = await storage.save(key, file.buffer, file.mimetype);
    const saved = await prisma.taskAttachment.create({
      data: { taskId, kind: 'ARCHIVE', fileName: file.originalname, url, size: file.size, contentType: file.mimetype, uploadedById },
    });
    // A saved website (ZIP or HTML page) also gets a fast, clickable copy for
    // viewing. The upload itself stays untouched for download.
    if (isSiteUpload(file.originalname, file.mimetype)) {
      buildArchiveSiteInBackground(key, file.buffer, file.originalname, file.mimetype);
    }
    return saved;
  }
  // Uploaded by the browser straight into storage (any size) — confirm it landed in this task's upload area.
  const size = await confirmUpload(file, taskUploadPrefix(taskId));
  const contentType = file.contentType || 'application/octet-stream';
  const saved = await prisma.taskAttachment.create({
    data: { taskId, kind: 'ARCHIVE', fileName: file.fileName, url: file.url, size, contentType, uploadedById },
  });
  if (isSiteUpload(file.fileName, contentType)) {
    buildArchiveSiteInBackground(storage.keyOf(file.url), () => storage.read(file.url), file.fileName, contentType);
  }
  return saved;
}

/**
 * (Re)build the website copy of an archived ZIP or saved HTML page — for one
 * archived before snapshots existed, or whose build was interrupted. Only adds
 * files next to the upload; the upload and its record are not changed.
 */
export async function rebuildArchiveSite(customerId: string, taskId: string, attachmentId: string) {
  await ensureTask(customerId, taskId);
  const file = await prisma.taskAttachment.findFirst({ where: { id: attachmentId, taskId, kind: 'ARCHIVE' } });
  if (!file) throw ApiError.notFound('Archive file not found');
  if (!isSiteUpload(file.fileName, file.contentType)) {
    throw ApiError.badRequest('Only a website ZIP or a saved HTML page can be opened as a website');
  }
  // A file kept in another storage (e.g. a local dev server looking at a file
  // uploaded on the live portal) can't be read here — say so instead of failing later.
  if (/^https?:\/\//i.test(file.url) && storage.keyOf(file.url) === file.url) {
    throw ApiError.badRequest('This file is kept in the live portal’s storage — make it load fast from the live portal');
  }
  // Read and build in the background: a saved page can be tens of MB.
  buildArchiveSiteInBackground(storage.keyOf(file.url), () => storage.read(file.url), file.fileName, file.contentType);
  return { id: file.id, building: true };
}

export async function renameArchiveFile(
  customerId: string,
  taskId: string,
  attachmentId: string,
  fileName: string
) {
  await ensureTask(customerId, taskId);
  const file = await prisma.taskAttachment.findFirst({
    where: { id: attachmentId, taskId, kind: 'ARCHIVE' },
  });
  if (!file) throw ApiError.notFound('Archive file not found');
  return prisma.taskAttachment.update({ where: { id: attachmentId }, data: { fileName } });
}

export async function deleteArchiveFile(customerId: string, taskId: string, attachmentId: string) {
  await ensureTask(customerId, taskId);
  const file = await prisma.taskAttachment.findFirst({
    where: { id: attachmentId, taskId, kind: 'ARCHIVE' },
  });
  if (!file) throw ApiError.notFound('Archive file not found');
  await prisma.taskAttachment.delete({ where: { id: attachmentId } });
  // Purge the blob too (best-effort) so deleted media doesn't linger in storage.
  await storage
    .remove(file.url)
    .catch((err) => logger.warn({ err, url: file.url }, 'Failed to remove archive file from storage'));
  // …and a website ZIP's unpacked snapshot alongside it.
  if (isSiteUpload(file.fileName, file.contentType)) await removeArchiveSite(file.url);
  return { id: attachmentId };
}

/**
 * Every archived file across all customers' tasks, newest first — the admin
 * Preview tab lists them in one place. Read-only: it reflects whatever is in the
 * tasks' Archive tabs, so a file appears here as soon as it is archived.
 */
export async function listAllArchiveFiles() {
  const files = await prisma.taskAttachment.findMany({
    where: { kind: 'ARCHIVE' },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      taskId: true,
      fileName: true,
      url: true,
      size: true,
      contentType: true,
      uploadedById: true,
      createdAt: true,
      task: {
        select: {
          taskNumber: true,
          title: true,
          customer: { select: { clientId: true, companyName: true } },
        },
      },
    },
  });
  const names = await resolveUploaderNames(files.map((f) => f.uploadedById).filter((x): x is string => !!x));
  return files.map(({ task, ...f }) => ({
    ...f,
    uploadedByName: f.uploadedById ? names.get(f.uploadedById) ?? null : null,
    taskNumber: task.taskNumber,
    taskTitle: task.title,
    clientId: task.customer.clientId,
    companyName: task.customer.companyName,
  }));
}

/** Every active customer, for the Preview tab's customer filter. */
export function listPreviewCustomers() {
  return prisma.customer.findMany({
    where: { status: 'ACTIVE' },
    orderBy: { companyName: 'asc' },
    select: { clientId: true, companyName: true, contactPerson: true },
  });
}

// ─── Approvals ────────────────────────────────────────────

export interface ApprovalRequester {
  id: string;
  type: Role;
  name: string;
}

/**
 * Raise a new approval request on a task. The submitter supplies the subject
 * and message; it starts PENDING until an admin or the customer decides. Any
 * uploaded images/files are stored raw (no compression) and scoped to the
 * request so the customer can download them at their original size.
 */
type ApprovalFile = { originalname: string; buffer: Buffer; mimetype: string; size: number };
/** A file the browser already uploaded straight to storage (see createApprovalUpload). */
export type UploadedApprovalFile = { url: string; fileName: string; contentType?: string; size?: number };

const approvalUploadPrefix = (taskId: string) => `tasks/${taskId}/approvals/uploads/`;

/**
 * Hand the browser a write-only URL to upload one approval file straight to
 * storage. Large videos otherwise stream through the API and get cut off by
 * App Service's request timeout. `direct: false` means the storage driver can't
 * do this (local dev) and the file should be sent with the request as before.
 */
export async function createApprovalUpload(customerId: string, taskId: string, fileName: string) {
  await ensureTask(customerId, taskId);
  const safeName = fileName.replace(/[^\w.\-]+/g, '_') || 'file';
  const key = `${approvalUploadPrefix(taskId)}${randomUUID()}/${safeName}`;
  const target = await storage.createDirectUpload(key);
  return target ? { direct: true as const, ...target } : { direct: false as const };
}

/** Check each directly uploaded file really landed in this task's upload area and read its size. */
async function verifyUploads(taskId: string, uploaded: UploadedApprovalFile[]) {
  return Promise.all(
    uploaded.map(async (u) => {
      const size = await confirmUpload(u, approvalUploadPrefix(taskId));
      return { url: u.url, fileName: u.fileName, contentType: u.contentType, size };
    })
  );
}

/** How long after a rejection the team may resubmit (kept in sync with the frontend). */
const RESUBMIT_WINDOW_HOURS = 48;
const RESUBMIT_WINDOW_MS = RESUBMIT_WINDOW_HOURS * 60 * 60 * 1000;

/** When a rejected entry's resubmission window closes: 48h from the rejection,
 *  or from the latest admin re-open of the window, whichever is later. */
function resubmitDeadline(a: { decidedAt: Date | null; updatedAt: Date; resubmitReopenedAt: Date | null }): number {
  const rejectedAt = (a.decidedAt ?? a.updatedAt).getTime();
  const reopenedAt = a.resubmitReopenedAt?.getTime() ?? 0;
  return Math.max(rejectedAt, reopenedAt) + RESUBMIT_WINDOW_MS;
}

/** The top-level request of an approval's chain and its newest submission. */
async function approvalChain(taskId: string, approvalId: string) {
  const target = await prisma.taskApproval.findFirst({ where: { id: approvalId, taskId } });
  if (!target) throw ApiError.notFound('Approval request not found');
  // Resubmissions always hang off the top-level request, keeping one level.
  const rootId = target.parentId ?? target.id;
  const root = await prisma.taskApproval.findFirst({
    where: { id: rootId, taskId },
    include: { resubmissions: { orderBy: { createdAt: 'desc' }, take: 1 } },
  });
  if (!root) throw ApiError.notFound('Approval request not found');
  return { root, latest: root.resubmissions[0] ?? root };
}

export async function createApproval(
  customerId: string,
  taskId: string,
  requester: ApprovalRequester,
  input: { subject: string; message: string },
  files?: ApprovalFile[],
  uploaded: UploadedApprovalFile[] = []
) {
  await ensureTask(customerId, taskId);
  const verified = await verifyUploads(taskId, uploaded);
  return insertApproval(taskId, requester, input, files, verified);
}

/**
 * Resubmit a rejected approval request. The rejected request is left exactly as
 * it was; the resubmission is a new PENDING request nested under it (parentId)
 * that the customer approves or rejects on its own. Allowed only while the
 * latest submission in the chain — the original or its newest resubmission —
 * is REJECTED, so there is never more than one open resubmission.
 */
export async function resubmitApproval(
  customerId: string,
  taskId: string,
  approvalId: string,
  requester: ApprovalRequester,
  input: { subject: string; message: string },
  files?: ApprovalFile[],
  uploaded: UploadedApprovalFile[] = []
) {
  await ensureTask(customerId, taskId);
  const { root, latest } = await approvalChain(taskId, approvalId);
  if (latest.status !== 'REJECTED') {
    throw ApiError.badRequest('Only a rejected approval request can be resubmitted');
  }
  // The team has a fixed window after the rejection to resubmit; after that
  // the request stays closed until an admin re-opens the window.
  if (Date.now() > resubmitDeadline(latest)) {
    throw ApiError.badRequest(`The ${RESUBMIT_WINDOW_HOURS}-hour resubmission window for this request has closed`);
  }
  const verified = await verifyUploads(taskId, uploaded);
  return insertApproval(taskId, requester, input, files, verified, root.id);
}

async function insertApproval(
  taskId: string,
  requester: ApprovalRequester,
  input: { subject: string; message: string },
  files?: ApprovalFile[],
  uploaded: (UploadedApprovalFile & { size: number })[] = [],
  parentId?: string
) {
  const approval = await prisma.taskApproval.create({
    data: {
      taskId,
      parentId: parentId ?? null,
      subject: input.subject,
      message: input.message,
      requestedById: requester.id,
      requestedByType: requester.type,
      requestedByName: requester.name,
    },
  });

  // EG Eloma asking the client to approve something: ping the client's phones.
  if (requester.type !== Role.CLIENT) {
    void prisma.task
      .findUnique({ where: { id: taskId }, select: { customerId: true, title: true } })
      .then((t) => {
        if (!t) return;
        pushToCustomer(t.customerId, {
          title: 'Approval needed',
          body: `${t.title} — ${input.subject}`,
          data: { type: 'TASK_APPROVAL', entityType: 'task', entityId: taskId },
        });
      })
      .catch((err) => logger.warn({ err, taskId }, 'Approval push failed'));
  }

  for (const file of files ?? []) {
    const safeName = file.originalname.replace(/[^\w.\-]+/g, '_');
    const key = `tasks/${taskId}/approvals/${approval.id}/${Date.now()}-${safeName}`;
    const url = await storage.save(key, file.buffer, file.mimetype);
    await prisma.taskAttachment.create({
      data: {
        taskId,
        approvalId: approval.id,
        fileName: file.originalname,
        url,
        size: file.size,
        contentType: file.mimetype,
        uploadedById: requester.id,
      },
    });
  }

  for (const u of uploaded) {
    await prisma.taskAttachment.create({
      data: {
        taskId,
        approvalId: approval.id,
        fileName: u.fileName,
        url: u.url,
        size: u.size,
        contentType: u.contentType || 'application/octet-stream',
        uploadedById: requester.id,
      },
    });
  }

  return prisma.taskApproval.findUnique({
    where: { id: approval.id },
    include: { attachments: { orderBy: { createdAt: 'asc' } } },
  });
}

/**
 * Approve or reject a pending request. Only admins and the customer reach this
 * (enforced in the controller); the decider is stamped on the row for the trail.
 */
export async function decideApproval(
  customerId: string,
  taskId: string,
  approvalId: string,
  decider: ApprovalRequester,
  input: { status: 'APPROVED' | 'REJECTED'; feedback?: string | null }
) {
  await ensureTask(customerId, taskId);
  const approval = await prisma.taskApproval.findFirst({ where: { id: approvalId, taskId } });
  if (!approval) throw ApiError.notFound('Approval request not found');
  return prisma.taskApproval.update({
    where: { id: approvalId },
    data: {
      status: input.status,
      // Feedback is write-once: once saved it is never changed or cleared, even
      // when an admin re-opens the request and it is decided again.
      feedback: approval.feedback ?? input.feedback ?? null,
      decidedById: decider.id,
      decidedByType: decider.type,
      decidedByName: decider.name,
      decidedAt: new Date(),
    },
  });
}

/**
 * Re-open a decided approval back to PENDING so it can be approved/rejected
 * again — admin-only (enforced in the controller). Non-destructive: only the
 * decision fields are cleared; the subject, message, feedback, attachments and
 * requester are all preserved.
 */
export async function reopenApproval(customerId: string, taskId: string, approvalId: string) {
  await ensureTask(customerId, taskId);
  const approval = await prisma.taskApproval.findFirst({ where: { id: approvalId, taskId } });
  if (!approval) throw ApiError.notFound('Approval request not found');
  return prisma.taskApproval.update({
    where: { id: approvalId },
    data: {
      status: 'PENDING',
      decidedById: null,
      decidedByType: null,
      decidedByName: null,
      decidedAt: null,
    },
  });
}

/**
 * Re-open an expired resubmission window for another 48 hours — admin-only
 * (enforced in the controller). Applies to the newest submission in the chain,
 * and only once its window has run out while it is still REJECTED. Only the
 * re-open stamp is written; the rejection, feedback and files stay as they are.
 */
export async function reopenResubmitWindow(
  customerId: string,
  taskId: string,
  approvalId: string,
  admin: ApprovalRequester
) {
  await ensureTask(customerId, taskId);
  const { latest } = await approvalChain(taskId, approvalId);
  if (latest.status !== 'REJECTED') {
    throw ApiError.badRequest('Only a rejected approval request can have its resubmission window re-opened');
  }
  if (Date.now() <= resubmitDeadline(latest)) {
    throw ApiError.badRequest('The resubmission window for this request is still open');
  }
  return prisma.taskApproval.update({
    where: { id: latest.id },
    data: { resubmitReopenedAt: new Date(), resubmitReopenedByName: admin.name },
  });
}

export async function deleteApproval(customerId: string, taskId: string, approvalId: string) {
  await ensureTask(customerId, taskId);
  const approval = await prisma.taskApproval.findFirst({
    where: { id: approvalId, taskId },
    include: { attachments: true, resubmissions: { include: { attachments: true } } },
  });
  if (!approval) throw ApiError.notFound('Approval request not found');
  // Deleting a request also removes its resubmissions (FK cascade).
  await prisma.taskApproval.delete({ where: { id: approvalId } });
  // Purge the uploaded files from storage too — best-effort, so a storage
  // hiccup never leaves the request half-deleted.
  const files = [...approval.attachments, ...approval.resubmissions.flatMap((r) => r.attachments)];
  await Promise.all(
    files.map((f) =>
      storage.remove(f.url).catch((err) => logger.warn({ err, url: f.url }, 'Failed to remove approval attachment from storage'))
    )
  );
  return { id: approvalId };
}

// ─── Labels ───────────────────────────────────────────────

export async function listLabels(customerId: string) {
  return prisma.taskLabel.findMany({ where: { customerId }, orderBy: { createdAt: 'asc' } });
}

export async function createLabel(customerId: string, name: string, color: string) {
  return prisma.taskLabel.create({ data: { customerId, name, color } });
}

export async function updateLabel(
  customerId: string,
  labelId: string,
  input: { name?: string; color?: string }
) {
  const label = await prisma.taskLabel.findFirst({ where: { id: labelId, customerId } });
  if (!label) throw ApiError.notFound('Label not found');
  return prisma.taskLabel.update({ where: { id: labelId }, data: input });
}

export async function deleteLabel(customerId: string, labelId: string) {
  const label = await prisma.taskLabel.findFirst({ where: { id: labelId, customerId } });
  if (!label) throw ApiError.notFound('Label not found');
  await prisma.taskLabel.delete({ where: { id: labelId } });
  return { id: labelId };
}

// ─── Tasks assigned to a staff member (employee portal) ───

/**
 * The employee's task board: every task they're assigned to, grouped into one
 * column per customer. Same shape as getBoard() so the employee portal can
 * reuse the customer TaskBoard component.
 */
export async function getEmployeeBoard(userId: string) {
  const tasks = await prisma.task.findMany({
    where: { assignees: { some: { userId } } },
    orderBy: [{ order: 'asc' }, { createdAt: 'desc' }],
    include: {
      ...taskInclude,
      customer: { select: { companyName: true, contactPerson: true, clientId: true } },
    },
  });
  const byCustomer = new Map<string, { id: string; customerId: string; name: string; order: number; tasks: unknown[] }>();
  for (const t of tasks) {
    if (!byCustomer.has(t.customerId)) {
      byCustomer.set(t.customerId, {
        id: t.customerId,
        customerId: t.customerId,
        name: t.customer.companyName || t.customer.contactPerson || t.customer.clientId,
        order: byCustomer.size,
        tasks: [],
      });
    }
    byCustomer.get(t.customerId)!.tasks.push(shapeTask(t));
  }
  const buckets = [...byCustomer.values()];
  await attachUploaderNames(buckets.flatMap((b) => b.tasks) as Array<{ attachments: unknown[]; archive: unknown[] }>);
  return { buckets, labels: [] };
}

/** Confirm the employee is assigned to the task, returning its customer id. */
export async function resolveEmployeeTaskCustomer(userId: string, taskId: string): Promise<string> {
  const t = await prisma.task.findFirst({
    where: { id: taskId, assignees: { some: { userId } } },
    select: { customerId: true },
  });
  if (!t) throw ApiError.notFound('Task not found');
  return t.customerId;
}

// ─── Assignable staff ─────────────────────────────────────

/** Active, approved admins and employees — the people a task can be given to. */
export async function listAssignableUsers() {
  const [admins, employees] = await Promise.all([
    prisma.adminUser.findMany({
      where: { isActive: true, approvalStatus: 'APPROVED' },
      select: { id: true, firstName: true, lastName: true, email: true, avatarUrl: true },
      orderBy: { firstName: 'asc' },
    }),
    prisma.employeeUser.findMany({
      where: { isActive: true, approvalStatus: 'APPROVED' },
      select: { id: true, firstName: true, lastName: true, email: true, avatarUrl: true },
      orderBy: { firstName: 'asc' },
    }),
  ]);
  const shape = (u: { id: string; firstName: string; lastName: string; email: string; avatarUrl: string | null }, userType: Role) => ({
    userId: u.id,
    userType,
    name: `${u.firstName} ${u.lastName}`.trim(),
    email: u.email,
    avatarUrl: u.avatarUrl,
  });
  return [
    ...admins.map((u) => shape(u, Role.SUPER_ADMIN)),
    ...employees.map((u) => shape(u, Role.EMPLOYEE)),
  ];
}

/** The seeded system super-admin ("EG Admin") — never listed as a mention target. */
const SYSTEM_ADMIN_EMAIL = (process.env.SUPER_ADMIN_EMAIL || 'admin@egdigital.com.au').toLowerCase();

/**
 * Who can be @mentioned in a task's chat depends on who is typing — everyone
 * sees the *other* two parties:
 *   - client (incl. admin impersonation) → the admins + the task's assigned team
 *   - admin                              → the task customer's clients + the assigned team
 *   - employee (team)                    → the admins + the task customer's clients
 * The seeded system admin is never listed, and employees are never listed by
 * name — tagging the team reaches the employees assigned to the task.
 */
export async function listMentionableUsers(customerId: string, taskId: string, viewerRole: Role) {
  const task = await ensureTask(customerId, taskId);
  const showAdmins = viewerRole !== Role.SUPER_ADMIN;
  const showClients = viewerRole === Role.SUPER_ADMIN || viewerRole === Role.EMPLOYEE;
  const showTeam = viewerRole !== Role.EMPLOYEE && !!task.assignedTeam;
  const [admins, clients] = await Promise.all([
    showAdmins
      ? prisma.adminUser.findMany({
          where: { isActive: true, approvalStatus: 'APPROVED', email: { not: SYSTEM_ADMIN_EMAIL } },
          select: { id: true, firstName: true, lastName: true, avatarUrl: true },
          orderBy: { firstName: 'asc' },
        })
      : [],
    showClients
      ? prisma.clientUser.findMany({
          where: { isActive: true, approvalStatus: 'APPROVED', customerId },
          select: { id: true, firstName: true, lastName: true, avatarUrl: true },
          orderBy: { firstName: 'asc' },
        })
      : [],
  ]);
  return [
    ...admins.map((u) => ({
      userId: u.id,
      userType: Role.SUPER_ADMIN as string,
      // "R J ." → "R J": a lone "." last name is a placeholder.
      name: `${u.firstName} ${u.lastName}`.replace(/\s*\.$/, '').trim(),
      avatarUrl: u.avatarUrl,
    })),
    ...(showTeam ? [{ userId: task.id, userType: 'TEAM', name: task.assignedTeam!, avatarUrl: null }] : []),
    ...clients.map((u) => ({
      userId: u.id,
      userType: Role.CLIENT as string,
      name: `${u.firstName} ${u.lastName}`.replace(/\s*\.$/, '').trim(),
      avatarUrl: u.avatarUrl,
    })),
  ];
}

/**
 * Per-task activity across every customer — just the timestamps and actors the
 * frontend folds into its "new activity" signature (same fields, filters and
 * order as the board's taskInclude), so the admin sidebar can flag any task the
 * admin hasn't opened yet without loading every board. Read-only.
 */
export async function taskActivityByTask() {
  const tasks = await prisma.task.findMany({
    select: {
      id: true,
      createdAt: true,
      createdById: true,
      customer: { select: { clientId: true } },
      comments: { orderBy: { createdAt: 'asc' }, select: { createdAt: true, authorId: true } },
      notes: { orderBy: { createdAt: 'asc' }, select: { createdAt: true, authorId: true } },
      // Task-level, non-archive files only — what the board lists as attachments.
      attachments: {
        where: { approvalId: null, kind: { not: 'ARCHIVE' } },
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true, uploadedById: true },
      },
      approvals: {
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true, requestedById: true, decidedAt: true, decidedById: true, status: true },
      },
    },
  });
  return tasks.map(({ customer, ...t }) => ({ ...t, clientId: customer.clientId }));
}

/**
 * Lightweight, read-only task list for one customer — the fields the client
 * dashboard and the portal's "new activity" dot need (same activity fields,
 * filters and order as the board's taskInclude), without loading every
 * comment body, reaction and file record the full board carries. Unlike
 * getBoard it never seeds default buckets.
 */
export async function taskSummaryForCustomer(customerId: string) {
  const tasks = await prisma.task.findMany({
    where: { customerId },
    // Board order: bucket column first, then position within it.
    orderBy: [{ bucket: { order: 'asc' } }, { order: 'asc' }],
    select: {
      id: true,
      title: true,
      progress: true,
      dueDate: true,
      completedAt: true,
      createdAt: true,
      updatedAt: true,
      createdById: true,
      bucket: { select: { name: true } },
      comments: { orderBy: { createdAt: 'asc' }, select: { createdAt: true, authorId: true } },
      notes: { orderBy: { createdAt: 'asc' }, select: { createdAt: true, authorId: true } },
      attachments: {
        where: { approvalId: null, kind: { not: 'ARCHIVE' } },
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true, uploadedById: true },
      },
      approvals: {
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true, requestedById: true, decidedAt: true, decidedById: true, status: true },
      },
    },
  });
  return tasks.map(({ bucket, ...t }) => ({ ...t, bucketName: bucket.name }));
}

/**
 * Latest task activity per customer — the newest of any task update, comment,
 * note, attachment or approval change on that customer's board. Powers the "this
 * company has new activity" highlight on the admin Tasks picker. Read-only; one
 * cheap correlated-subquery pass over customers that actually have tasks.
 */
export async function taskActivityByCustomer(): Promise<
  { clientId: string; lastActivity: string }[]
> {
  const rows = await prisma.$queryRaw<{ clientId: string; lastActivity: Date }[]>`
    SELECT c."clientId" AS "clientId",
      GREATEST(
        COALESCE((SELECT MAX(t."updatedAt") FROM "Task" t WHERE t."customerId" = c."id"), to_timestamp(0)),
        COALESCE((SELECT MAX(x."createdAt") FROM "TaskComment" x JOIN "Task" t ON x."taskId" = t."id" WHERE t."customerId" = c."id"), to_timestamp(0)),
        COALESCE((SELECT MAX(x."createdAt") FROM "TaskNote" x JOIN "Task" t ON x."taskId" = t."id" WHERE t."customerId" = c."id"), to_timestamp(0)),
        COALESCE((SELECT MAX(x."createdAt") FROM "TaskAttachment" x JOIN "Task" t ON x."taskId" = t."id" WHERE t."customerId" = c."id"), to_timestamp(0)),
        COALESCE((SELECT MAX(x."updatedAt") FROM "TaskApproval" x JOIN "Task" t ON x."taskId" = t."id" WHERE t."customerId" = c."id"), to_timestamp(0))
      ) AS "lastActivity"
    FROM "Customer" c
    WHERE EXISTS (SELECT 1 FROM "Task" t WHERE t."customerId" = c."id")
  `;
  return rows.map((r) => ({ clientId: r.clientId, lastActivity: r.lastActivity.toISOString() }));
}
