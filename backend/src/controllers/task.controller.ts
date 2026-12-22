import type { Request, Response } from 'express';
import { setTaskSiteLinks } from '../services/showcase.service.js';
import type { Role } from '@prisma/client';
import * as taskService from '../services/task.service.js';
import * as clientService from '../services/client.service.js';
import * as appointmentService from '../services/appointment.service.js';
import { findById } from '../services/accounts.js';
import { asyncHandler, ok } from '../utils/http.js';
import { ApiError } from '../utils/ApiError.js';
import { taskUploadRefSchema } from '../validators/task.validator.js';
import { isAdminLike } from '../middleware/staffAccess.js';
import * as accessPoint from '../services/accessPoint.service.js';
import * as timesheet from '../services/timesheet.service.js';

/**
 * One controller drives both the admin board (customer addressed by the public
 * :clientId in the path) and the client portal (customer resolved from the
 * signed-in client user). resolve() picks the right source.
 */
async function resolve(req: Request): Promise<string> {
  if (req.params.clientId) return taskService.resolveCustomerId(req.params.clientId);
  // Admin impersonation tokens carry the customer id (works without a portal login).
  if (req.user?.cid) return req.user.cid;
  return clientService.resolveCustomerId(req.user!.sub);
}

/** Display name + role for the signed-in user, for comment attribution. */
async function author(req: Request): Promise<{ id: string; type: Role; name: string }> {
  const { sub, role, email } = req.user!;
  const acc = await findById(role, sub);
  const name = acc ? `${acc.firstName} ${acc.lastName}`.trim() : email;
  return { id: sub, type: role, name };
}

// ─── Board ────────────────────────────────────────────────

export const board = asyncHandler(async (req: Request, res: Response) => {
  return ok(res, await taskService.getBoard(await resolve(req)));
});

export const assignableUsers = asyncHandler(async (_req: Request, res: Response) => {
  return ok(res, await taskService.listAssignableUsers());
});

/** People mentionable in a task's chat — depends on the viewer's role (see listMentionableUsers). */
export const mentionableUsers = asyncHandler(async (req: Request, res: Response) => {
  return ok(res, await taskService.listMentionableUsers(await resolve(req), req.params.taskId, req.user!.role));
});

// ─── Buckets ──────────────────────────────────────────────

export const createBucket = asyncHandler(async (req: Request, res: Response) => {
  return ok(res, await taskService.createBucket(await resolve(req), req.body.name), 'Bucket created', 201);
});

export const updateBucket = asyncHandler(async (req: Request, res: Response) => {
  return ok(res, await taskService.updateBucket(await resolve(req), req.params.bucketId, req.body));
});

export const deleteBucket = asyncHandler(async (req: Request, res: Response) => {
  return ok(res, await taskService.deleteBucket(await resolve(req), req.params.bucketId), 'Bucket deleted');
});

export const reorderBuckets = asyncHandler(async (req: Request, res: Response) => {
  return ok(res, await taskService.reorderBuckets(await resolve(req), req.body.orderedIds));
});

// ─── Tasks ────────────────────────────────────────────────

export const createTask = asyncHandler(async (req: Request, res: Response) => {
  const body = { ...req.body };
  // The Social Media Dashboard tab is switched on by the admin or team only.
  if (req.user?.role === 'CLIENT') {
    delete body.showSocialDashboard;
    delete body.showContentCalendar;
    delete body.showSeoDashboard;
    delete body.showLocalListing;
    delete body.showAzurePerformance;
    delete body.assignedTeam;
  }
  const task = await taskService.createTask(await resolve(req), body, req.user?.sub);
  return ok(res, task, 'Task created', 201);
});

export const getTask = asyncHandler(async (req: Request, res: Response) => {
  return ok(res, await taskService.getTask(await resolve(req), req.params.taskId));
});

/** Hours the customer has bought, for the task's Time Sheet tab. */
export const hourProducts = asyncHandler(async (req: Request, res: Response) => {
  return ok(res, await taskService.listTaskHourProducts(await resolve(req), req.params.taskId));
});

/** Time logged on this task. Everyone with the task can view it. */
export const timeEntries = asyncHandler(async (req: Request, res: Response) => {
  return ok(res, await taskService.listTimeEntries(await resolve(req), req.params.taskId));
});

export const addTimeEntry = asyncHandler(async (req: Request, res: Response) => {
  return ok(res, await taskService.addTimeEntry(await resolve(req), req.params.taskId, req.body, await author(req)), 'Time logged', 201);
});

export const updateTimeEntry = asyncHandler(async (req: Request, res: Response) => {
  return ok(res, await taskService.updateTimeEntry(await resolve(req), req.params.taskId, req.params.entryId, req.body, await author(req)), 'Time entry updated');
});

export const deleteTimeEntry = asyncHandler(async (req: Request, res: Response) => {
  return ok(res, await taskService.deleteTimeEntry(await resolve(req), req.params.taskId, req.params.entryId, await author(req)), 'Time entry deleted');
});

// ─── Board Time Sheet ─────────────────────────────────────

/** The customer's hour pools with their time entries and approvals. */
export const timeSheet = asyncHandler(async (req: Request, res: Response) => {
  return ok(res, await timesheet.listPools(await resolve(req), req.user!.role === 'CLIENT'));
});

export const createTimeSheetPool = asyncHandler(async (req: Request, res: Response) => {
  return ok(res, await timesheet.createPool(await resolve(req), req.body), 'Pool created', 201);
});

export const updateTimeSheetPool = asyncHandler(async (req: Request, res: Response) => {
  return ok(res, await timesheet.updatePool(await resolve(req), req.params.poolId, req.body), 'Pool updated');
});

/** Logging time is for the admin and team; the client board only views it. */
export const addTimeSheetEntry = asyncHandler(async (req: Request, res: Response) => {
  if (!isAdminLike(req)) throw ApiError.forbidden('Only the EG Eloma team can log time');
  return ok(res, await timesheet.addPoolEntry(await resolve(req), req.params.poolId, req.body, await author(req)), 'Time logged', 201);
});

/** Editing or deleting logged time is the admin's; an edit goes back to the client. */
export const updateTimeSheetEntry = asyncHandler(async (req: Request, res: Response) => {
  if (!isAdminLike(req)) throw ApiError.forbidden('Only the admin can edit time entries');
  const pool = await timesheet.updatePoolEntry(await resolve(req), req.params.poolId, req.params.entryId, req.body, await author(req));
  return ok(res, pool, 'Time entry updated — sent to the client for approval');
});

export const deleteTimeSheetEntry = asyncHandler(async (req: Request, res: Response) => {
  if (!isAdminLike(req)) throw ApiError.forbidden('Only the admin can delete time entries');
  return ok(res, await timesheet.deletePoolEntry(await resolve(req), req.params.poolId, req.params.entryId), 'Time entry deleted');
});

/** Only the client approves or rejects logged time. */
export const decideTimeSheetEntry = asyncHandler(async (req: Request, res: Response) => {
  if (req.user!.role !== 'CLIENT') throw ApiError.forbidden('Only the client can approve or reject time entries');
  const pool = await timesheet.decidePoolEntry(await resolve(req), req.params.poolId, req.params.entryId, req.body, await author(req));
  return ok(res, pool, req.body.decision === 'APPROVED' ? 'Time entry approved' : 'Time entry rejected');
});

/** Extra hours are approved by the client, or by the admin on their behalf. */
export const approveTimeSheetExtra = asyncHandler(async (req: Request, res: Response) => {
  if (!CAN_DECIDE.includes(req.user!.role)) throw ApiError.forbidden('Only the client or an admin can approve extra hours');
  return ok(res, await timesheet.approveExtraHours(await resolve(req), req.params.poolId, req.body, await author(req)), 'Extra hours approved', 201);
});

export const updateTask = asyncHandler(async (req: Request, res: Response) => {
  const body = { ...req.body };
  // Clients may edit a task but never its schedule/priority or which column it
  // sits in — those stay locked in the portal (enforced here, not just the UI).
  if (req.user?.role === 'CLIENT') {
    delete body.startDate;
    delete body.dueDate;
    delete body.priority;
    delete body.bucketId;
    delete body.assignees;
    // The Social Media Dashboard tab is switched on by the admin or team only.
    delete body.showSocialDashboard;
    delete body.showContentCalendar;
    delete body.showSeoDashboard;
    delete body.showLocalListing;
    delete body.showAzurePerformance;
    delete body.assignedTeam;
  }
  // Stamp the notes author only when the notes actually change.
  const actorName = body.description !== undefined ? (await author(req)).name : undefined;
  return ok(res, await taskService.updateTask(await resolve(req), req.params.taskId, body, actorName));
});

export const moveTask = asyncHandler(async (req: Request, res: Response) => {
  const { bucketId, order } = req.body;
  return ok(res, await taskService.moveTask(await resolve(req), req.params.taskId, bucketId, order));
});

export const deleteTask = asyncHandler(async (req: Request, res: Response) => {
  return ok(res, await taskService.deleteTask(await resolve(req), req.params.taskId), 'Task deleted');
});

/**
 * Progress-only update. Exposed to clients too (they can tick a task complete
 * from the grid) — the full updateTask stays admin-only.
 */
export const setProgress = asyncHandler(async (req: Request, res: Response) => {
  const customerId = await resolve(req);
  const task = await taskService.updateTask(customerId, req.params.taskId, { progress: req.body.progress });
  return ok(res, task);
});

// ─── Task files (chat + attachments) ──────────────────────

/**
 * The file on a chat/attachment request: sent with it (multipart), or a
 * reference (`upload`) to one the browser already put straight into storage.
 */
export function taskFileFrom(req: Request): taskService.TaskFileInput | undefined {
  if (req.file) return req.file;
  if (req.body?.upload === undefined) return undefined;
  const parsed = taskUploadRefSchema.safeParse(req.body.upload);
  if (!parsed.success) throw ApiError.badRequest('Invalid file upload reference');
  return parsed.data;
}

// A direct-to-storage upload URL for one chat/attachment file (any size).
export const taskUploadUrl = asyncHandler(async (req: Request, res: Response) => {
  const customerId = await resolve(req);
  return ok(res, await taskService.createTaskUpload(customerId, req.params.taskId, req.body.fileName));
});

// ─── Comments ─────────────────────────────────────────────

export const addComment = asyncHandler(async (req: Request, res: Response) => {
  const body = typeof req.body.body === 'string' ? req.body.body.trim() : '';
  const file = taskFileFrom(req);
  if (!body && !file) throw ApiError.badRequest('A message or a file is required');
  const replyToId = typeof req.body.replyToId === 'string' && req.body.replyToId ? req.body.replyToId : undefined;
  const customerId = await resolve(req);
  const comment = await taskService.addComment(
    customerId,
    req.params.taskId,
    await author(req),
    body,
    file,
    replyToId
  );
  return ok(res, comment, 'Comment added', 201);
});

export const toggleCommentReaction = asyncHandler(async (req: Request, res: Response) => {
  const emoji = typeof req.body.emoji === 'string' ? req.body.emoji : '';
  const customerId = await resolve(req);
  return ok(
    res,
    await taskService.toggleCommentReaction(customerId, req.params.taskId, req.params.commentId, await author(req), emoji),
    'Reaction updated'
  );
});

export const deleteComment = asyncHandler(async (req: Request, res: Response) => {
  const customerId = await resolve(req);
  return ok(res, await taskService.deleteComment(customerId, req.params.taskId, req.params.commentId), 'Comment deleted');
});

// ─── Notes (chat-style thread) ────────────────────────────

/** Only these two note kinds exist; anything else falls back to a plain note. */
const noteKind = (v: unknown): string => (v === 'ACCESS_POINT' ? 'ACCESS_POINT' : 'NOTE');

/** Optional Subject, only used by Access Point entries; trimmed or null. */
const noteSubject = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() ? v.trim() : null;

export const addNote = asyncHandler(async (req: Request, res: Response) => {
  const body = typeof req.body.body === 'string' ? req.body.body.trim() : '';
  if (!body) throw ApiError.badRequest('A note is required');
  const customerId = await resolve(req);
  const kind = noteKind(req.body.kind);
  const actor = await author(req);
  if (kind === 'ACCESS_POINT') accessPoint.assertUnlocked(req.params.taskId, actor, req.get(accessPoint.ACCESS_KEY_HEADER));
  const note = await taskService.addNote(customerId, req.params.taskId, actor, body, kind, noteSubject(req.body.subject));
  if (kind === 'ACCESS_POINT') await accessPoint.record(note.taskId, actor, 'ADDED', accessPoint.describeEntry(note));
  return ok(res, note, 'Note added', 201);
});

export const editNote = asyncHandler(async (req: Request, res: Response) => {
  const body = typeof req.body.body === 'string' ? req.body.body.trim() : '';
  if (!body) throw ApiError.badRequest('A note is required');
  const customerId = await resolve(req);
  // Ownership (own notes only) is enforced in the service. Subject is only sent
  // for Access Point entries; leaving it undefined keeps a plain note's subject.
  const subject = req.body.subject === undefined ? undefined : noteSubject(req.body.subject);
  const actor = await author(req);
  const entry = await accessPoint.findEntry(req.params.taskId, req.params.noteId);
  if (entry) accessPoint.assertUnlocked(req.params.taskId, actor, req.get(accessPoint.ACCESS_KEY_HEADER));
  const note = await taskService.editNote(customerId, req.params.taskId, req.params.noteId, actor, body, subject);
  if (entry) await accessPoint.record(note.taskId, actor, 'EDITED', accessPoint.describeEntry(entry));
  return ok(res, note, 'Note updated');
});

export const deleteNote = asyncHandler(async (req: Request, res: Response) => {
  const customerId = await resolve(req);
  const actor = await author(req);
  const entry = await accessPoint.findEntry(req.params.taskId, req.params.noteId);
  if (entry) accessPoint.assertUnlocked(req.params.taskId, actor, req.get(accessPoint.ACCESS_KEY_HEADER));
  // Owner-or-admin rule is enforced in the service.
  const removed = await taskService.deleteNote(customerId, req.params.taskId, req.params.noteId, actor);
  if (entry) await accessPoint.record(entry.taskId, actor, 'DELETED', accessPoint.describeEntry(entry));
  return ok(res, removed, 'Entry deleted');
});

// ─── Access Point lock ────────────────────────────────────

/** Open a task's Access Point tab with the signed-in user's PIN. */
export const unlockAccessPoint = asyncHandler(async (req: Request, res: Response) => {
  await taskService.ensureTask(await resolve(req), req.params.taskId);
  const key = await accessPoint.unlock(req.params.taskId, await author(req), req.body?.pin);
  return ok(res, { key, ...(await accessPoint.getAccessPoint(req.params.taskId)) }, 'Access Point unlocked');
});

/** The tab's entries and record — only while unlocked. */
export const getAccessPoint = asyncHandler(async (req: Request, res: Response) => {
  await taskService.ensureTask(await resolve(req), req.params.taskId);
  accessPoint.assertUnlocked(req.params.taskId, { id: req.user!.sub, type: req.user!.role }, req.get(accessPoint.ACCESS_KEY_HEADER));
  return ok(res, await accessPoint.getAccessPoint(req.params.taskId));
});

// ─── Attachments ──────────────────────────────────────────

export const addAttachment = asyncHandler(async (req: Request, res: Response) => {
  const file = taskFileFrom(req);
  if (!file) throw ApiError.badRequest('No file uploaded');
  const customerId = await resolve(req);
  const attachment = await taskService.addAttachment(customerId, req.params.taskId, file, req.user?.sub);
  return ok(res, attachment, 'Attachment added', 201);
});

export const deleteAttachment = asyncHandler(async (req: Request, res: Response) => {
  const customerId = await resolve(req);
  return ok(
    res,
    await taskService.deleteAttachment(customerId, req.params.taskId, req.params.attachmentId),
    'Attachment deleted'
  );
});

// ─── Archive ──────────────────────────────────────────────
// Admin-only mutations (the routes live in the admin-only block). Clients and
// team members view archived files through the task payload but never mutate.

export const uploadArchive = asyncHandler(async (req: Request, res: Response) => {
  const upload = taskFileFrom(req);
  if (!upload) throw ApiError.badRequest('No file uploaded');
  const customerId = await resolve(req);
  const file = await taskService.addArchiveFile(customerId, req.params.taskId, upload, req.user?.sub);
  return ok(res, file, 'File archived', 201);
});

export const renameArchive = asyncHandler(async (req: Request, res: Response) => {
  const name = typeof req.body.fileName === 'string' ? req.body.fileName.trim() : '';
  if (!name) throw ApiError.badRequest('A file name is required');
  const customerId = await resolve(req);
  return ok(
    res,
    await taskService.renameArchiveFile(customerId, req.params.taskId, req.params.attachmentId, name),
    'File renamed'
  );
});

export const setSiteLinks = asyncHandler(async (req: Request, res: Response) => {
  const customerId = await resolve(req);
  return ok(
    res,
    await setTaskSiteLinks(customerId, req.params.taskId, req.body, req.user?.sub),
    'Website links saved'
  );
});

export const rebuildArchiveSite = asyncHandler(async (req: Request, res: Response) => {
  const customerId = await resolve(req);
  return ok(
    res,
    await taskService.rebuildArchiveSite(customerId, req.params.taskId, req.params.attachmentId),
    'Preparing the website snapshot'
  );
});

export const deleteArchive = asyncHandler(async (req: Request, res: Response) => {
  const customerId = await resolve(req);
  return ok(
    res,
    await taskService.deleteArchiveFile(customerId, req.params.taskId, req.params.attachmentId),
    'File deleted'
  );
});

// ─── Approvals ────────────────────────────────────────────

/** Roles allowed to approve/reject: admins and the customer. Team members view only. */
const CAN_DECIDE: Role[] = ['SUPER_ADMIN', 'CLIENT'];

export const submitApproval = asyncHandler(async (req: Request, res: Response) => {
  // Only an admin raises approval requests; the customer merely reviews them.
  if (!isAdminLike(req)) {
    throw ApiError.forbidden('Only an admin can request approval');
  }
  const subject = typeof req.body.subject === 'string' ? req.body.subject.trim() : '';
  const message = typeof req.body.message === 'string' ? req.body.message.trim() : '';
  const files = Array.isArray(req.files) ? (req.files as Express.Multer.File[]) : undefined;
  const uploads: taskService.UploadedApprovalFile[] = Array.isArray(req.body.uploads) ? req.body.uploads : [];
  // A file-only request is fine; only reject a wholly empty submission.
  if (!subject && !message && !(files && files.length) && !uploads.length) {
    throw ApiError.badRequest('Add a subject, a message, or a file');
  }
  const customerId = await resolve(req);
  const approval = await taskService.createApproval(
    customerId,
    req.params.taskId,
    await author(req),
    { subject, message },
    files,
    uploads
  );
  return ok(res, approval, 'Approval requested', 201);
});

// A direct-to-storage upload URL for one approval file, so large videos skip the API.
export const approvalUploadUrl = asyncHandler(async (req: Request, res: Response) => {
  if (!isAdminLike(req)) {
    throw ApiError.forbidden('Only an admin can attach files to an approval request');
  }
  const customerId = await resolve(req);
  return ok(res, await taskService.createApprovalUpload(customerId, req.params.taskId, req.body.fileName));
});

export const resubmitApproval = asyncHandler(async (req: Request, res: Response) => {
  // Same gate as raising a request: the customer reviews, the team resubmits.
  if (!isAdminLike(req)) {
    throw ApiError.forbidden('Only an admin can resubmit an approval request');
  }
  const subject = typeof req.body.subject === 'string' ? req.body.subject.trim() : '';
  const message = typeof req.body.message === 'string' ? req.body.message.trim() : '';
  const files = Array.isArray(req.files) ? (req.files as Express.Multer.File[]) : undefined;
  const uploads: taskService.UploadedApprovalFile[] = Array.isArray(req.body.uploads) ? req.body.uploads : [];
  if (!subject && !message && !(files && files.length) && !uploads.length) {
    throw ApiError.badRequest('Add a subject, a message, or a file');
  }
  const customerId = await resolve(req);
  const approval = await taskService.resubmitApproval(
    customerId,
    req.params.taskId,
    req.params.approvalId,
    await author(req),
    { subject, message },
    files,
    uploads
  );
  return ok(res, approval, 'Resubmitted for approval', 201);
});

export const decideApproval = asyncHandler(async (req: Request, res: Response) => {
  if (!isAdminLike(req) && !CAN_DECIDE.includes(req.user!.role)) {
    throw ApiError.forbidden('You are not allowed to approve or reject requests');
  }
  const status = req.body.status;
  if (status !== 'APPROVED' && status !== 'REJECTED') {
    throw ApiError.badRequest('Status must be APPROVED or REJECTED');
  }
  const feedback = typeof req.body.feedback === 'string' ? req.body.feedback.trim() || null : null;
  const customerId = await resolve(req);
  const approval = await taskService.decideApproval(
    customerId,
    req.params.taskId,
    req.params.approvalId,
    await author(req),
    { status, feedback }
  );
  return ok(res, approval, status === 'APPROVED' ? 'Approved' : 'Rejected');
});

export const reopenApproval = asyncHandler(async (req: Request, res: Response) => {
  // Only admins may re-open a decided approval (e.g. a client approved/rejected
  // by mistake) so it can be approved/rejected again. Clients/team members can't.
  if (!isAdminLike(req)) {
    throw ApiError.forbidden('Only an admin can re-open an approval request');
  }
  const customerId = await resolve(req);
  return ok(
    res,
    await taskService.reopenApproval(customerId, req.params.taskId, req.params.approvalId),
    'Approval request re-opened'
  );
});

export const reopenResubmitWindow = asyncHandler(async (req: Request, res: Response) => {
  // Only admins may give the team a fresh 48-hour resubmission window once the
  // original one has run out. Clients/team members can't.
  if (!isAdminLike(req)) {
    throw ApiError.forbidden('Only an admin can re-open a resubmission window');
  }
  const customerId = await resolve(req);
  return ok(
    res,
    await taskService.reopenResubmitWindow(customerId, req.params.taskId, req.params.approvalId, await author(req)),
    'Resubmission window re-opened for 48 hours'
  );
});

export const deleteApproval = asyncHandler(async (req: Request, res: Response) => {
  // Only admins may delete an approval request — at any status (pending,
  // approved or rejected). Clients and team members cannot.
  if (!isAdminLike(req)) {
    throw ApiError.forbidden('Only an admin can delete an approval request');
  }
  const customerId = await resolve(req);
  return ok(
    res,
    await taskService.deleteApproval(customerId, req.params.taskId, req.params.approvalId),
    'Approval request removed'
  );
});

// ─── Labels ───────────────────────────────────────────────

export const listLabels = asyncHandler(async (req: Request, res: Response) => {
  return ok(res, await taskService.listLabels(await resolve(req)));
});

export const createLabel = asyncHandler(async (req: Request, res: Response) => {
  const { name, color } = req.body;
  return ok(res, await taskService.createLabel(await resolve(req), name, color ?? 'slate'), 'Label created', 201);
});

export const updateLabel = asyncHandler(async (req: Request, res: Response) => {
  return ok(res, await taskService.updateLabel(await resolve(req), req.params.labelId, req.body));
});

export const deleteLabel = asyncHandler(async (req: Request, res: Response) => {
  return ok(res, await taskService.deleteLabel(await resolve(req), req.params.labelId), 'Label deleted');
});

// ─── Appointments (Schedule calendar) ─────────────────────

export const listAppointments = asyncHandler(async (req: Request, res: Response) => {
  return ok(res, await appointmentService.listForCustomer(await resolve(req)));
});

export const createAppointment = asyncHandler(async (req: Request, res: Response) => {
  const { title, startAt, endAt, location, notes, attendees } = req.body;
  const appt = await appointmentService.createAppointment({
    customerId: await resolve(req),
    creator: await author(req),
    title,
    startAt: new Date(startAt),
    endAt: new Date(endAt),
    location,
    notes,
    attendees,
  });
  return ok(res, appt, 'Appointment booked — invites sent', 201);
});

export const deleteAppointment = asyncHandler(async (req: Request, res: Response) => {
  return ok(
    res,
    await appointmentService.deleteAppointment(req.params.appointmentId, await author(req)),
    'Appointment cancelled'
  );
});
