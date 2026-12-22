import { api } from './client';
import { describeUploadError, uploadToBlob } from '@/lib/directUpload';
import type { TimeSheetData, TimeSheetEntryInput, TimeSheetPool, TimeSheetPoolInput } from '@/lib/timesheet';
import type {
  AccessPointData,
  TaskSiteLinks,
  ApiEnvelope,
  Appointment,
  AssignableUser,
  Task,
  TaskApproval,
  TaskAttachment,
  TaskBoard,
  TaskBucket,
  TaskComment,
  TaskCommentReaction,
  TaskLabel,
  TaskPriority,
  TaskProgress,
} from '@/types';

export interface TaskInput {
  bucketId?: string;
  title?: string;
  description?: string | null;
  progress?: TaskProgress;
  priority?: TaskPriority;
  startDate?: string | null;
  dueDate?: string | null;
  assignees?: AssignableUser[];
  labelIds?: string[];
  checklist?: { text: string; done?: boolean }[];
  showSocialDashboard?: boolean;
  showContentCalendar?: boolean;
  showSeoDashboard?: boolean;
  showLocalListing?: boolean;
  showAzurePerformance?: boolean;
  assignedTeam?: string | null;
}

/** Report tabs: SEO Dashboard, Local Listing, Azure Performance. */
export type ReportKind = 'seo' | 'local' | 'azure';

// ─── Content Calendar ─────────────────────────────────────

export type ContentPostStatus = 'DRAFT' | 'AWAITING_APPROVAL' | 'CHANGES_REQUESTED' | 'APPROVED' | 'SCHEDULED' | 'PUBLISHING' | 'PUBLISHED' | 'FAILED' | 'POSTED';

export interface ContentPost {
  id: string;
  title: string;
  caption: string;
  hashtags: string;
  firstComment: string;
  media: { url: string; name: string | null; type: string | null; size: number | null; width: number | null; height: number | null } | null;
  /** Carousel slides in order (2 or more); null for a single-design post. */
  mediaItems?: { url: string; name: string | null; type: string | null; size: number | null; width: number | null; height: number | null }[] | null;
  platforms: string[];
  tiktok: TikTokPostSettings;
  youtube: YouTubePostSettings;
  scheduledAt: string | null;
  timeZone: string;
  status: ContentPostStatus;
  approvedAt: string | null;
  approvedByName: string | null;
  publishedAt: string | null;
  lastError: string | null;
  activity: { label: string; meta: string; kind: 'info' | 'good' | 'bad' | 'plan'; at: string }[];
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
  /** Platform → link of the published post. */
  published: Record<string, string | null>;
  checks: { ok: boolean; title: string; detail: string }[];
}

export type TikTokPrivacy = 'PUBLIC_TO_EVERYONE' | 'MUTUAL_FOLLOW_FRIENDS' | 'FOLLOWER_OF_CREATOR' | 'SELF_ONLY';

/** TikTok settings of one post — chosen by the team for every post, as TikTok requires. */
export interface TikTokPostSettings {
  privacy: TikTokPrivacy | null;
  allowComment: boolean;
  allowDuet: boolean;
  allowStitch: boolean;
  brandOrganic: boolean;
  brandContent: boolean;
  consent: boolean;
}

export type YouTubePrivacy = 'public' | 'unlisted' | 'private';

/** YouTube settings of one post. */
export interface YouTubePostSettings {
  privacy: YouTubePrivacy | null;
  madeForKids: boolean | null;
  title: string;
}

/** A LinkedIn or YouTube connection as the Accounts view shows it. */
export interface ExtraAccount {
  id: string;
  name: string | null;
  status: string;
  lastError: string | null;
  tokenExpiresAt: string | null;
  connectedByName: string;
  connectedAt: string;
  profile: { username: string | null; displayName: string | null; avatarUrl: string | null; profileUrl: string | null } | null;
  /** LinkedIn: the company Pages this login manages. */
  choices: { id: string; name: string; url: string | null }[];
  selectedId: string | null;
}

export interface ContentPlatform {
  key: 'fb' | 'ig' | 'tt' | 'li' | 'yt';
  name: string;
  connected: boolean;
  canPublish: boolean;
  note: string;
}

export interface ContentCalendar {
  customerName: string;
  taskTitle: string;
  autoPublish: boolean;
  canEdit: boolean;
  canApprove: boolean;
  viewer: { name: string; role: string };
  metaConfigured: boolean;
  connection: {
    id: string;
    name: string | null;
    status: string;
    lastError: string | null;
    tokenExpiresAt: string | null;
    connectedByName: string;
    connectedAt: string;
    scopes: string | null;
    assets: { pages: { id: string; name: string; ig: { id: string; username: string } | null }[] };
    selected: { pageId?: string | null; igId?: string | null; adAccountId?: string | null } | null;
  } | null;
  tiktokConfigured: boolean;
  tiktok: {
    id: string;
    name: string | null;
    status: string;
    lastError: string | null;
    tokenExpiresAt: string | null;
    connectedByName: string;
    connectedAt: string;
    scopes: string | null;
    profile: { username: string | null; displayName: string | null; avatarUrl: string | null; profileUrl: string | null };
    /** What the TikTok account allows right now (staff only). */
    creator: {
      nickname: string | null;
      username: string | null;
      avatarUrl: string | null;
      privacyOptions: TikTokPrivacy[];
      commentDisabled: boolean;
      duetDisabled: boolean;
      stitchDisabled: boolean;
      maxVideoSeconds: number | null;
    } | null;
    creatorError: string | null;
  } | null;
  linkedinConfigured: boolean;
  youtubeConfigured: boolean;
  linkedin: ExtraAccount | null;
  youtube: ExtraAccount | null;
  platforms: ContentPlatform[];
  timeZones: string[];
  posts: ContentPost[];
  log: { id: string; postId: string; post: string; platform: string; result: 'PUBLISHED' | 'FAILED'; permalink: string | null; error: string | null; trigger: string; at: string }[];
  attachments: { id: string; fileName: string; url: string; size: number; contentType: string | null; createdAt: string }[];
}

export interface ContentPostInput {
  title?: string;
  caption?: string;
  hashtags?: string;
  firstComment?: string;
  attachmentId?: string | null;
  mediaWidth?: number | null;
  mediaHeight?: number | null;
  /** Carousel: files in slide order (2+ = carousel, 1 = single design, [] / null = none). */
  attachmentIds?: string[] | null;
  mediaDims?: ({ w: number | null; h: number | null } | null)[];
  platforms?: string[];
  scheduledAt?: string | null;
  timeZone?: string;
  tiktok?: TikTokPostSettings | null;
  youtube?: YouTubePostSettings | null;
}

const unwrap = <T>(p: Promise<{ data: ApiEnvelope<T> }>) => p.then((r) => r.data.data);

/** Header carrying an Access Point unlock key, when there is one. */
const accessHeaders = (accessKey?: string) => (accessKey ? { headers: { 'X-Access-Point-Key': accessKey } } : undefined);

/** Overall upload progress, 0–100. */
export type UploadProgress = (percent: number) => void;

type ApprovalUploadTarget = { direct: true; uploadUrl: string; url: string } | { direct: false };

/** Largest total that may fall back to going through the API when a direct upload fails. */
const API_UPLOAD_LIMIT = 100 * 1024 * 1024;

/**
 * Upload approval files straight to storage and return their references, so a
 * large video never streams through the API (which times out on long uploads).
 * Returns null when there are no files, storage can't take direct uploads
 * (local dev), or a small upload failed — the caller then sends the files with
 * the request as before.
 */
async function uploadApprovalFiles(base: string, taskId: string, files: File[] | undefined, onProgress?: UploadProgress) {
  if (!files || files.length === 0) return null;
  const targets: ApprovalUploadTarget[] = [];
  for (const f of files) {
    const t = await unwrap<ApprovalUploadTarget>(api.post(`${base}/tasks/${taskId}/approvals/upload-url`, { fileName: f.name }));
    if (!t.direct) return null;
    targets.push(t);
  }
  const total = files.reduce((n, f) => n + f.size, 0) || 1;
  const done = new Array<number>(files.length).fill(0);
  onProgress?.(0);
  for (let i = 0; i < files.length; i++) {
    const t = targets[i] as Extract<ApprovalUploadTarget, { direct: true }>;
    try {
      await uploadToBlob(t.uploadUrl, files[i], (loaded) => {
        done[i] = loaded;
        onProgress?.(Math.min(100, Math.round((done.reduce((a, b) => a + b, 0) / total) * 100)));
      });
    } catch (err) {
      // Storage refused or dropped the upload. Files small enough to pass the
      // API's request timeout go with the request instead (null = send them
      // through the API); anything larger reports exactly what failed.
      if (total <= API_UPLOAD_LIMIT) return null;
      throw new Error(`Could not upload "${files[i].name}": ${describeUploadError(err)}. Please try again.`);
    }
    done[i] = files[i].size;
  }
  onProgress?.(100);
  return files.map((f, i) => ({
    url: (targets[i] as Extract<ApprovalUploadTarget, { direct: true }>).url,
    fileName: f.name,
    contentType: f.type || undefined,
    size: f.size,
  }));
}

/**
 * Upload one chat/attachment file straight to storage and return its reference.
 * Null means send the file with the request instead: storage can't take direct
 * uploads (local dev), or a direct upload failed but the file is small enough
 * for the API. A large file that fails reports what went wrong.
 */
async function uploadTaskFile(base: string, taskId: string, file: File, onProgress?: UploadProgress) {
  let t: ApprovalUploadTarget;
  try {
    t = await unwrap<ApprovalUploadTarget>(api.post(`${base}/tasks/${taskId}/uploads/upload-url`, { fileName: file.name }));
  } catch {
    // No upload URL (e.g. an older API mid-deploy) — send the file the classic way.
    return null;
  }
  if (!t.direct) return null;
  try {
    onProgress?.(0);
    await uploadToBlob(t.uploadUrl, file, (loaded) => onProgress?.(Math.min(100, Math.round((loaded / (file.size || 1)) * 100))));
    onProgress?.(100);
  } catch (err) {
    if (file.size <= API_UPLOAD_LIMIT) return null;
    throw new Error(`Could not upload "${file.name}": ${describeUploadError(err)}. Please try again.`);
  }
  return { url: t.url, fileName: file.name, contentType: file.type || undefined, size: file.size };
}

/** Multipart upload progress, for files sent through the API. */
const multipartProgress = (onProgress?: UploadProgress) => (e: { loaded: number; total?: number }) => {
  if (e.total) onProgress?.(Math.round((e.loaded / e.total) * 100));
};

/**
 * Task board API bound to a base path. The admin uses
 * `/customers/:clientId/tasks`; the client portal uses `/client/tasks`. The
 * mutating methods 404 for clients (their routes are read-only), which is fine
 * — the client UI never calls them.
 */
export function taskApi(base: string) {
  return {
    board: () => unwrap<TaskBoard>(api.get(`${base}`)),
    assignableUsers: () => unwrap<AssignableUser[]>(api.get(`${base}/assignable-users`)),
    // Everyone mentionable in a task's chat — admins, team, and that task's
    // customer's clients (scoped per task, unlike the board-wide assignee list).
    mentionableUsers: (taskId: string) =>
      unwrap<AssignableUser[]>(api.get(`${base}/tasks/${taskId}/mentionable-users`)),
    getTask: (taskId: string) => unwrap<Task>(api.get(`${base}/tasks/${taskId}`)),

    // Buckets
    createBucket: (name: string) => unwrap<TaskBucket>(api.post(`${base}/buckets`, { name })),
    updateBucket: (bucketId: string, body: { name?: string; order?: number }) =>
      unwrap<TaskBucket>(api.patch(`${base}/buckets/${bucketId}`, body)),
    deleteBucket: (bucketId: string) => unwrap<{ id: string }>(api.delete(`${base}/buckets/${bucketId}`)),
    reorderBuckets: (orderedIds: string[]) =>
      unwrap<{ ok: boolean }>(api.patch(`${base}/buckets/reorder`, { orderedIds })),

    // Tasks
    createTask: (body: TaskInput) => unwrap<Task>(api.post(`${base}/tasks`, body)),
    updateTask: (taskId: string, body: TaskInput) => unwrap<Task>(api.patch(`${base}/tasks/${taskId}`, body)),
    moveTask: (taskId: string, bucketId: string, order: number) =>
      unwrap<Task>(api.patch(`${base}/tasks/${taskId}/move`, { bucketId, order })),
    deleteTask: (taskId: string) => unwrap<{ id: string }>(api.delete(`${base}/tasks/${taskId}`)),
    // Progress-only update — allowed for clients too (tick complete from the grid).
    setProgress: (taskId: string, progress: TaskProgress) =>
      unwrap<Task>(api.patch(`${base}/tasks/${taskId}/progress`, { progress })),

    // Comments — an optional file rides along and is shown inside the chat bubble.
    // Files of any size go straight to storage first; small ones fall back to multipart.
    addComment: async (taskId: string, body: string, file?: File, replyToId?: string, onProgress?: UploadProgress) => {
      if (file) {
        const upload = await uploadTaskFile(base, taskId, file, onProgress);
        if (upload) {
          return unwrap<TaskComment>(api.post(`${base}/tasks/${taskId}/comments`, { body, replyToId, upload }));
        }
        const form = new FormData();
        if (body) form.append('body', body);
        if (replyToId) form.append('replyToId', replyToId);
        form.append('file', file);
        return unwrap<TaskComment>(
          api.post(`${base}/tasks/${taskId}/comments`, form, {
            headers: { 'Content-Type': 'multipart/form-data' },
            onUploadProgress: multipartProgress(onProgress),
          })
        );
      }
      return unwrap<TaskComment>(api.post(`${base}/tasks/${taskId}/comments`, { body, replyToId }));
    },
    // Toggle the signed-in user's emoji on a chat message; returns its reactions.
    toggleReaction: (taskId: string, commentId: string, emoji: string) =>
      unwrap<TaskCommentReaction[]>(api.post(`${base}/tasks/${taskId}/comments/${commentId}/reactions`, { emoji })),
    deleteComment: (taskId: string, commentId: string) =>
      unwrap<{ id: string }>(api.delete(`${base}/tasks/${taskId}/comments/${commentId}`)),

    // Notes — a chat-style thread; each note snapshots its author. Editing is
    // limited to your own notes (403 otherwise).
    // Access Point entries also carry the unlock key (`accessKey`) from unlockAccessPoint.
    addNote: (taskId: string, body: string, kind: import('@/types').TaskNoteKind = 'NOTE', subject?: string | null, accessKey?: string) =>
      unwrap<import('@/types').TaskNote>(
        api.post(`${base}/tasks/${taskId}/notes`, { body, kind, subject }, accessHeaders(accessKey))
      ),
    editNote: (taskId: string, noteId: string, body: string, subject?: string | null, accessKey?: string) =>
      unwrap<import('@/types').TaskNote>(
        api.patch(`${base}/tasks/${taskId}/notes/${noteId}`, subject === undefined ? { body } : { body, subject }, accessHeaders(accessKey))
      ),
    // Delete a note/access-point entry — own entries for anyone, any entry for admin.
    deleteNote: (taskId: string, noteId: string, accessKey?: string) =>
      unwrap<{ id: string }>(api.delete(`${base}/tasks/${taskId}/notes/${noteId}`, accessHeaders(accessKey))),

    // Access Point lock — the signed-in user's PIN opens the tab and returns a
    // short-lived key; reads and changes in the tab send it back.
    unlockAccessPoint: (taskId: string, pin: string) =>
      unwrap<AccessPointData & { key: string }>(api.post(`${base}/tasks/${taskId}/access-point/unlock`, { pin })),
    getAccessPoint: (taskId: string, accessKey: string) =>
      unwrap<AccessPointData>(api.get(`${base}/tasks/${taskId}/access-point`, accessHeaders(accessKey))),

    // Social Media Dashboard (tasks where it is switched on). The dashboard page
    // works with the raw payload, so these stay loosely typed.
    socialDashboard: (taskId: string) => unwrap<unknown>(api.get(`${base}/tasks/${taskId}/social`)),
    saveSocialDashboard: (taskId: string, patch: unknown) => unwrap<unknown>(api.put(`${base}/tasks/${taskId}/social`, patch)),
    saveSocialMetrics: (taskId: string, rows: unknown[]) => unwrap<unknown>(api.put(`${base}/tasks/${taskId}/social/metrics`, { rows })),
    syncSocial: (taskId: string) => unwrap<unknown>(api.post(`${base}/tasks/${taskId}/social/sync`, {}, { timeout: 180_000 })),
    connectSocial: (taskId: string, provider: string) =>
      unwrap<{ url: string }>(api.post(`${base}/tasks/${taskId}/social/connect/${encodeURIComponent(provider)}`, {})),
    selectSocialAccounts: (taskId: string, connectionId: string, body: unknown) =>
      unwrap<unknown>(api.patch(`${base}/tasks/${taskId}/social/connections/${connectionId}`, body, { timeout: 180_000 })),
    disconnectSocial: (taskId: string, connectionId: string) =>
      unwrap<unknown>(api.delete(`${base}/tasks/${taskId}/social/connections/${connectionId}`)),

    // SEO Dashboard, Local Listing and Azure Performance (tasks where each is
    // switched on). The report page works with the raw payload, so these stay loosely typed.
    reportDashboard: (taskId: string, kind: ReportKind) => unwrap<unknown>(api.get(`${base}/tasks/${taskId}/reports/${kind}`)),
    saveReportDashboard: (taskId: string, kind: ReportKind, patch: unknown) =>
      unwrap<unknown>(api.put(`${base}/tasks/${taskId}/reports/${kind}`, patch)),

    // Content Calendar (tasks where it is switched on).
    contentCalendar: (taskId: string) => unwrap<ContentCalendar>(api.get(`${base}/tasks/${taskId}/content`)),
    setContentAutoPublish: (taskId: string, on: boolean) =>
      unwrap<{ autoPublish: boolean }>(api.put(`${base}/tasks/${taskId}/content/auto-publish`, { on })),
    createContentPost: (taskId: string, body: ContentPostInput) => unwrap<{ id: string }>(api.post(`${base}/tasks/${taskId}/content/posts`, body)),
    updateContentPost: (taskId: string, postId: string, body: ContentPostInput) =>
      unwrap<{ ok: true }>(api.patch(`${base}/tasks/${taskId}/content/posts/${postId}`, body)),
    deleteContentPost: (taskId: string, postId: string) => unwrap<{ ok: true }>(api.delete(`${base}/tasks/${taskId}/content/posts/${postId}`)),
    contentPostAction: (taskId: string, postId: string, action: 'request-approval' | 'schedule' | 'unschedule' | 'publish' | 'mark-posted') =>
      unwrap<{ ok: true }>(api.post(`${base}/tasks/${taskId}/content/posts/${postId}/${action}`, {})),
    decideContentPost: (taskId: string, postId: string, approve: boolean, note?: string) =>
      unwrap<{ ok: true }>(api.post(`${base}/tasks/${taskId}/content/posts/${postId}/decision`, { approve, note })),

    // Attachments
    addAttachment: async (taskId: string, file: File, onProgress?: UploadProgress) => {
      const upload = await uploadTaskFile(base, taskId, file, onProgress);
      if (upload) return unwrap<TaskAttachment>(api.post(`${base}/tasks/${taskId}/attachments`, { upload }));
      const form = new FormData();
      form.append('file', file);
      return unwrap<TaskAttachment>(
        api.post(`${base}/tasks/${taskId}/attachments`, form, {
          headers: { 'Content-Type': 'multipart/form-data' },
          onUploadProgress: multipartProgress(onProgress),
        })
      );
    },
    deleteAttachment: (taskId: string, attachmentId: string) =>
      unwrap<{ id: string }>(api.delete(`${base}/tasks/${taskId}/attachments/${attachmentId}`)),

    // Archive — admin-only media store (kept raw for original-quality download).
    // These routes exist only on the admin board; the client/team UI never calls
    // them (they view archived files through the task payload).
    // Large files (videos, website ZIPs) go straight to storage like attachments,
    // so they never hit the API's request size/time limits.
    addArchive: async (taskId: string, file: File, onProgress?: UploadProgress) => {
      const upload = await uploadTaskFile(base, taskId, file, onProgress);
      if (upload) return unwrap<TaskAttachment>(api.post(`${base}/tasks/${taskId}/archive`, { upload }));
      const form = new FormData();
      form.append('file', file);
      return unwrap<TaskAttachment>(
        api.post(`${base}/tasks/${taskId}/archive`, form, {
          headers: { 'Content-Type': 'multipart/form-data' },
          onUploadProgress: multipartProgress(onProgress),
        })
      );
    },
    renameArchive: (taskId: string, attachmentId: string, fileName: string) =>
      unwrap<TaskAttachment>(api.patch(`${base}/tasks/${taskId}/archive/${attachmentId}`, { fileName })),
    setSiteLinks: (taskId: string, body: { oldSiteUrl: string | null; newSiteUrl: string | null }) =>
      unwrap<TaskSiteLinks | null>(api.put(`${base}/tasks/${taskId}/site-links`, body)),
    rebuildArchiveSite: (taskId: string, attachmentId: string) =>
      unwrap<{ id: string; building: boolean }>(api.post(`${base}/tasks/${taskId}/archive/${attachmentId}/site`)),
    deleteArchive: (taskId: string, attachmentId: string) =>
      unwrap<{ id: string }>(api.delete(`${base}/tasks/${taskId}/archive/${attachmentId}`)),

    // Approvals — submit a request; admins/customers decide it (approve/reject
    // with optional feedback). The decision endpoint 403s for team members.
    submitApproval: async (taskId: string, body: { subject: string; message: string; files?: File[] }, onProgress?: UploadProgress) => {
      const uploads = await uploadApprovalFiles(base, taskId, body.files, onProgress);
      if (uploads) {
        return unwrap<TaskApproval>(api.post(`${base}/tasks/${taskId}/approvals`, { subject: body.subject, message: body.message, uploads }));
      }
      if (body.files && body.files.length) {
        const form = new FormData();
        form.append('subject', body.subject);
        form.append('message', body.message);
        body.files.forEach((f) => form.append('files', f));
        return unwrap<TaskApproval>(
          api.post(`${base}/tasks/${taskId}/approvals`, form, {
            headers: { 'Content-Type': 'multipart/form-data' },
            onUploadProgress: (e) => e.total && onProgress?.(Math.round((e.loaded / e.total) * 100)),
          })
        );
      }
      return unwrap<TaskApproval>(api.post(`${base}/tasks/${taskId}/approvals`, {
        subject: body.subject,
        message: body.message,
      }));
    },
    // Resubmit a rejected request: a new pending request nested under it. The
    // rejected request itself is left unchanged.
    resubmitApproval: async (taskId: string, approvalId: string, body: { subject: string; message: string; files?: File[] }, onProgress?: UploadProgress) => {
      const url = `${base}/tasks/${taskId}/approvals/${approvalId}/resubmit`;
      const uploads = await uploadApprovalFiles(base, taskId, body.files, onProgress);
      if (uploads) {
        return unwrap<TaskApproval>(api.post(url, { subject: body.subject, message: body.message, uploads }));
      }
      if (body.files && body.files.length) {
        const form = new FormData();
        form.append('subject', body.subject);
        form.append('message', body.message);
        body.files.forEach((f) => form.append('files', f));
        return unwrap<TaskApproval>(
          api.post(url, form, {
            headers: { 'Content-Type': 'multipart/form-data' },
            onUploadProgress: (e) => e.total && onProgress?.(Math.round((e.loaded / e.total) * 100)),
          })
        );
      }
      return unwrap<TaskApproval>(api.post(url, { subject: body.subject, message: body.message }));
    },
    decideApproval: (
      taskId: string,
      approvalId: string,
      body: { status: 'APPROVED' | 'REJECTED'; feedback?: string | null }
    ) => unwrap<TaskApproval>(api.patch(`${base}/tasks/${taskId}/approvals/${approvalId}`, body)),
    // Re-open a decided approval back to pending — admin-only (403 otherwise).
    reopenApproval: (taskId: string, approvalId: string) =>
      unwrap<TaskApproval>(api.post(`${base}/tasks/${taskId}/approvals/${approvalId}/reopen`, {})),
    // Give the team a fresh 48-hour resubmission window once it has run out (admin-only).
    reopenResubmitWindow: (taskId: string, approvalId: string) =>
      unwrap<TaskApproval>(api.post(`${base}/tasks/${taskId}/approvals/${approvalId}/reopen-resubmit`, {})),
    deleteApproval: (taskId: string, approvalId: string) =>
      unwrap<{ id: string }>(api.delete(`${base}/tasks/${taskId}/approvals/${approvalId}`)),

    // Appointments (Schedule calendar) — booking emails an ICS invite to each
    // attendee so it lands in their Google/Microsoft calendar.
    listAppointments: () => unwrap<Appointment[]>(api.get(`${base}/appointments`)),
    createAppointment: (body: {
      title: string;
      startAt: string;
      endAt: string;
      location?: string;
      notes?: string;
      attendees: { name?: string; email: string }[];
    }) => unwrap<Appointment>(api.post(`${base}/appointments`, body)),
    deleteAppointment: (id: string) => unwrap<{ id: string }>(api.delete(`${base}/appointments/${id}`)),

    // Labels
    createLabel: (name: string, color: string) =>
      unwrap<TaskLabel>(api.post(`${base}/labels`, { name, color })),
    updateLabel: (labelId: string, body: { name?: string; color?: string }) =>
      unwrap<TaskLabel>(api.patch(`${base}/labels/${labelId}`, body)),
    deleteLabel: (labelId: string) => unwrap<{ id: string }>(api.delete(`${base}/labels/${labelId}`)),

    // Board Time Sheet — hour pools, the time logged against them, and the
    // client's approvals of extra hours. Creating/editing pools is admin-only.
    timeSheet: () => unwrap<TimeSheetData>(api.get(`${base}/timesheet`)),
    createTimeSheetPool: (body: TimeSheetPoolInput) => unwrap<TimeSheetPool>(api.post(`${base}/timesheet/pools`, body)),
    updateTimeSheetPool: (poolId: string, body: TimeSheetPoolInput) =>
      unwrap<TimeSheetPool>(api.patch(`${base}/timesheet/pools/${poolId}`, body)),
    addTimeSheetEntry: (poolId: string, body: TimeSheetEntryInput) =>
      unwrap<TimeSheetPool>(api.post(`${base}/timesheet/pools/${poolId}/entries`, body)),
    updateTimeSheetEntry: (poolId: string, entryId: string, body: TimeSheetEntryInput) =>
      unwrap<TimeSheetPool>(api.put(`${base}/timesheet/pools/${poolId}/entries/${entryId}`, body)),
    deleteTimeSheetEntry: (poolId: string, entryId: string) =>
      unwrap<TimeSheetPool>(api.delete(`${base}/timesheet/pools/${poolId}/entries/${entryId}`)),
    decideTimeSheetEntry: (poolId: string, entryId: string, body: { decision: 'APPROVED' | 'REJECTED'; reason?: string }) =>
      unwrap<TimeSheetPool>(api.post(`${base}/timesheet/pools/${poolId}/entries/${entryId}/decision`, body)),
    approveTimeSheetExtra: (poolId: string, body: { hours: number; reference?: string }) =>
      unwrap<TimeSheetPool>(api.post(`${base}/timesheet/pools/${poolId}/approvals`, body)),
  };
}

export type TaskApi = ReturnType<typeof taskApi>;

export const adminTaskApi = (clientId: string) => taskApi(`/customers/${clientId}/tasks`);
export const clientTaskApi = () => taskApi('/client/tasks');
export const employeeTaskApi = () => taskApi('/employee/tasks');
