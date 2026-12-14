import type { Request, Response } from 'express';
import { Role } from '@prisma/client';
import * as supplierService from '../services/supplier.service.js';
import * as employeeService from '../services/employee.service.js';
import * as taskService from '../services/task.service.js';
import * as timesheet from '../services/timesheet.service.js';
import * as appointmentService from '../services/appointment.service.js';
import * as accessPoint from '../services/accessPoint.service.js';
import { findById } from '../services/accounts.js';
import { asyncHandler, ok, parsePagination, paginated } from '../utils/http.js';
import { ApiError } from '../utils/ApiError.js';
import { taskFileFrom } from './task.controller.js';

// ── Supplier ─────────────────────────────────────────────
export const supplierDashboard = asyncHandler(async (req: Request, res: Response) => {
  return ok(res, await supplierService.getDashboard(req.user!.sub));
});

export const supplierProducts = asyncHandler(async (req: Request, res: Response) => {
  const page = parsePagination(req.query);
  const { items, total } = await supplierService.listProducts(req.user!.sub, page, {
    search: (req.query.search as string | undefined) || undefined,
    status: (req.query.status as never) || undefined,
    stock: (req.query.stock as never) || undefined,
  });
  return paginated(res, items, total, page);
});

// ── Employee ─────────────────────────────────────────────
export const employeeDashboard = asyncHandler(async (_req: Request, res: Response) => {
  return ok(res, await employeeService.getDashboard());
});

export const employeeCustomers = asyncHandler(async (req: Request, res: Response) => {
  const page = parsePagination(req.query);
  const { items, total } = await employeeService.listCustomers(req.user!.sub, page, {
    search: (req.query.search as string | undefined) || undefined,
    businessType: (req.query.businessType as never) || undefined,
  });
  return paginated(res, items, total, page);
});

export const employeeLicences = asyncHandler(async (_req: Request, res: Response) => {
  return ok(res, await employeeService.getLicences());
});

export const employeeTasks = asyncHandler(async (req: Request, res: Response) => {
  return ok(res, await taskService.getEmployeeBoard(req.user!.sub));
});

export const employeeAssignableUsers = asyncHandler(async (_req: Request, res: Response) => {
  return ok(res, await taskService.listAssignableUsers());
});

/** Mentionable people for one of the employee's tasks — scoped to that task's customer. */
export const employeeMentionableUsers = asyncHandler(async (req: Request, res: Response) => {
  const customerId = await taskService.resolveEmployeeTaskCustomer(req.user!.sub, req.params.taskId);
  return ok(res, await taskService.listMentionableUsers(customerId, req.params.taskId, Role.EMPLOYEE));
});

/** Display name + role for the signed-in employee, for comment attribution. */
async function employeeAuthor(req: Request) {
  const { sub, role, email } = req.user!;
  const acc = await findById(role, sub);
  return { id: sub, type: role, name: acc ? `${acc.firstName} ${acc.lastName}`.trim() : email };
}

export const employeeGetTask = asyncHandler(async (req: Request, res: Response) => {
  const customerId = await taskService.resolveEmployeeTaskCustomer(req.user!.sub, req.params.taskId);
  return ok(res, await taskService.getTask(customerId, req.params.taskId));
});

export const employeeHourProducts = asyncHandler(async (req: Request, res: Response) => {
  const customerId = await taskService.resolveEmployeeTaskCustomer(req.user!.sub, req.params.taskId);
  return ok(res, await taskService.listTaskHourProducts(customerId, req.params.taskId));
});

export const employeeTimeEntries = asyncHandler(async (req: Request, res: Response) => {
  const customerId = await taskService.resolveEmployeeTaskCustomer(req.user!.sub, req.params.taskId);
  return ok(res, await taskService.listTimeEntries(customerId, req.params.taskId));
});

/** Hour pools covering the team member's tasks (board Time Sheet). */
export const employeeTimeSheet = asyncHandler(async (req: Request, res: Response) => {
  return ok(res, await timesheet.listEmployeePools(req.user!.sub));
});

export const employeeAddTimeSheetEntry = asyncHandler(async (req: Request, res: Response) => {
  return ok(res, await timesheet.addEmployeePoolEntry(req.user!.sub, req.params.poolId, req.body, await employeeAuthor(req)), 'Time logged', 201);
});

export const employeeAddTimeEntry = asyncHandler(async (req: Request, res: Response) => {
  const customerId = await taskService.resolveEmployeeTaskCustomer(req.user!.sub, req.params.taskId);
  return ok(res, await taskService.addTimeEntry(customerId, req.params.taskId, req.body, await employeeAuthor(req)), 'Time logged', 201);
});

export const employeeUpdateTimeEntry = asyncHandler(async (req: Request, res: Response) => {
  const customerId = await taskService.resolveEmployeeTaskCustomer(req.user!.sub, req.params.taskId);
  return ok(res, await taskService.updateTimeEntry(customerId, req.params.taskId, req.params.entryId, req.body, await employeeAuthor(req)), 'Time entry updated');
});

export const employeeDeleteTimeEntry = asyncHandler(async (req: Request, res: Response) => {
  const customerId = await taskService.resolveEmployeeTaskCustomer(req.user!.sub, req.params.taskId);
  return ok(res, await taskService.deleteTimeEntry(customerId, req.params.taskId, req.params.entryId, await employeeAuthor(req)), 'Time entry deleted');
});

export const employeeSetProgress = asyncHandler(async (req: Request, res: Response) => {
  const customerId = await taskService.resolveEmployeeTaskCustomer(req.user!.sub, req.params.taskId);
  return ok(res, await taskService.updateTask(customerId, req.params.taskId, { progress: req.body.progress }));
});

export const employeeUpdateTask = asyncHandler(async (req: Request, res: Response) => {
  const customerId = await taskService.resolveEmployeeTaskCustomer(req.user!.sub, req.params.taskId);
  // Employees can update the work fields but not the schedule/priority/assignees.
  const { startDate, dueDate, priority, assignees, assignedTeam, bucketId, labelIds, ...allowed } = req.body ?? {};
  void startDate; void dueDate; void priority; void assignees; void assignedTeam; void bucketId; void labelIds;
  // Stamp the notes author only when the notes actually change.
  const actorName = allowed.description !== undefined ? (await employeeAuthor(req)).name : undefined;
  return ok(res, await taskService.updateTask(customerId, req.params.taskId, allowed, actorName));
});

export const employeeAddComment = asyncHandler(async (req: Request, res: Response) => {
  const customerId = await taskService.resolveEmployeeTaskCustomer(req.user!.sub, req.params.taskId);
  const body = typeof req.body.body === 'string' ? req.body.body.trim() : '';
  const file = taskFileFrom(req);
  if (!body && !file) throw ApiError.badRequest('A message or a file is required');
  const replyToId = typeof req.body.replyToId === 'string' && req.body.replyToId ? req.body.replyToId : undefined;
  return ok(
    res,
    await taskService.addComment(customerId, req.params.taskId, await employeeAuthor(req), body, file, replyToId),
    'Comment added',
    201
  );
});

export const employeeToggleCommentReaction = asyncHandler(async (req: Request, res: Response) => {
  const customerId = await taskService.resolveEmployeeTaskCustomer(req.user!.sub, req.params.taskId);
  const emoji = typeof req.body.emoji === 'string' ? req.body.emoji : '';
  return ok(
    res,
    await taskService.toggleCommentReaction(customerId, req.params.taskId, req.params.commentId, await employeeAuthor(req), emoji),
    'Reaction updated'
  );
});

export const employeeAddNote = asyncHandler(async (req: Request, res: Response) => {
  const customerId = await taskService.resolveEmployeeTaskCustomer(req.user!.sub, req.params.taskId);
  const body = typeof req.body.body === 'string' ? req.body.body.trim() : '';
  if (!body) throw ApiError.badRequest('A note is required');
  const kind = req.body.kind === 'ACCESS_POINT' ? 'ACCESS_POINT' : 'NOTE';
  const subject = typeof req.body.subject === 'string' && req.body.subject.trim() ? req.body.subject.trim() : null;
  const actor = await employeeAuthor(req);
  // Access Point entries need the tab unlocked with the user's PIN, and are recorded — same as the admin board.
  if (kind === 'ACCESS_POINT') accessPoint.assertUnlocked(req.params.taskId, actor, req.get(accessPoint.ACCESS_KEY_HEADER));
  const note = await taskService.addNote(customerId, req.params.taskId, actor, body, kind, subject);
  if (kind === 'ACCESS_POINT') await accessPoint.record(note.taskId, actor, 'ADDED', accessPoint.describeEntry(note));
  return ok(res, note, 'Note added', 201);
});

export const employeeEditNote = asyncHandler(async (req: Request, res: Response) => {
  const customerId = await taskService.resolveEmployeeTaskCustomer(req.user!.sub, req.params.taskId);
  const body = typeof req.body.body === 'string' ? req.body.body.trim() : '';
  if (!body) throw ApiError.badRequest('A note is required');
  // Ownership (own notes only) is enforced in the service.
  const subject = req.body.subject === undefined ? undefined : (typeof req.body.subject === 'string' && req.body.subject.trim() ? req.body.subject.trim() : null);
  const actor = await employeeAuthor(req);
  const entry = await accessPoint.findEntry(req.params.taskId, req.params.noteId);
  if (entry) accessPoint.assertUnlocked(req.params.taskId, actor, req.get(accessPoint.ACCESS_KEY_HEADER));
  const note = await taskService.editNote(customerId, req.params.taskId, req.params.noteId, actor, body, subject);
  if (entry) await accessPoint.record(note.taskId, actor, 'EDITED', accessPoint.describeEntry(entry));
  return ok(res, note, 'Note updated');
});

export const employeeDeleteNote = asyncHandler(async (req: Request, res: Response) => {
  const customerId = await taskService.resolveEmployeeTaskCustomer(req.user!.sub, req.params.taskId);
  const actor = await employeeAuthor(req);
  const entry = await accessPoint.findEntry(req.params.taskId, req.params.noteId);
  if (entry) accessPoint.assertUnlocked(req.params.taskId, actor, req.get(accessPoint.ACCESS_KEY_HEADER));
  // Owner-or-admin rule is enforced in the service (an employee is never admin).
  const removed = await taskService.deleteNote(customerId, req.params.taskId, req.params.noteId, actor);
  if (entry) await accessPoint.record(entry.taskId, actor, 'DELETED', accessPoint.describeEntry(entry));
  return ok(res, removed, 'Entry deleted');
});

// ── Employee Access Point lock — mirrors the admin/client task board ──
/** Open a task's Access Point tab with the team member's own PIN. */
export const employeeUnlockAccessPoint = asyncHandler(async (req: Request, res: Response) => {
  await taskService.resolveEmployeeTaskCustomer(req.user!.sub, req.params.taskId);
  const key = await accessPoint.unlock(req.params.taskId, await employeeAuthor(req), req.body?.pin);
  return ok(res, { key, ...(await accessPoint.getAccessPoint(req.params.taskId)) }, 'Access Point unlocked');
});

/** The tab's entries and record — only while unlocked. */
export const employeeGetAccessPoint = asyncHandler(async (req: Request, res: Response) => {
  await taskService.resolveEmployeeTaskCustomer(req.user!.sub, req.params.taskId);
  accessPoint.assertUnlocked(req.params.taskId, { id: req.user!.sub, type: req.user!.role }, req.get(accessPoint.ACCESS_KEY_HEADER));
  return ok(res, await accessPoint.getAccessPoint(req.params.taskId));
});

// ── Employee appointments (Schedule calendar) ────────────
export const employeeListAppointments = asyncHandler(async (req: Request, res: Response) => {
  return ok(res, await appointmentService.listForEmployee(req.user!.sub, req.user!.email));
});

export const employeeCreateAppointment = asyncHandler(async (req: Request, res: Response) => {
  const { title, startAt, endAt, location, notes, attendees } = req.body;
  const appt = await appointmentService.createAppointment({
    customerId: null,
    creator: await employeeAuthor(req),
    title,
    startAt: new Date(startAt),
    endAt: new Date(endAt),
    location,
    notes,
    attendees,
  });
  return ok(res, appt, 'Appointment booked — invites sent', 201);
});

export const employeeDeleteAppointment = asyncHandler(async (req: Request, res: Response) => {
  return ok(
    res,
    await appointmentService.deleteAppointment(req.params.appointmentId, await employeeAuthor(req)),
    'Appointment cancelled'
  );
});

export const employeeAddAttachment = asyncHandler(async (req: Request, res: Response) => {
  const file = taskFileFrom(req);
  if (!file) throw ApiError.badRequest('No file uploaded');
  const customerId = await taskService.resolveEmployeeTaskCustomer(req.user!.sub, req.params.taskId);
  return ok(res, await taskService.addAttachment(customerId, req.params.taskId, file, req.user?.sub), 'Attachment added', 201);
});

// A direct-to-storage upload URL for one chat/attachment file (any size).
export const employeeTaskUploadUrl = asyncHandler(async (req: Request, res: Response) => {
  const customerId = await taskService.resolveEmployeeTaskCustomer(req.user!.sub, req.params.taskId);
  return ok(res, await taskService.createTaskUpload(customerId, req.params.taskId, req.body.fileName));
});

export const employeeDeleteAttachment = asyncHandler(async (req: Request, res: Response) => {
  const customerId = await taskService.resolveEmployeeTaskCustomer(req.user!.sub, req.params.taskId);
  return ok(res, await taskService.deleteAttachment(customerId, req.params.taskId, req.params.attachmentId), 'Attachment deleted');
});

// Employees raise approval requests on tasks they're assigned to; the admin or
// customer decides them (deciding/re-opening/deleting stay off the employee API).
export const employeeSubmitApproval = asyncHandler(async (req: Request, res: Response) => {
  const subject = typeof req.body.subject === 'string' ? req.body.subject.trim() : '';
  const message = typeof req.body.message === 'string' ? req.body.message.trim() : '';
  const files = Array.isArray(req.files) ? (req.files as Express.Multer.File[]) : undefined;
  const uploads: taskService.UploadedApprovalFile[] = Array.isArray(req.body.uploads) ? req.body.uploads : [];
  // A file-only request is fine; only reject a wholly empty submission.
  if (!subject && !message && !(files && files.length) && !uploads.length) {
    throw ApiError.badRequest('Add a subject, a message, or a file');
  }
  const customerId = await taskService.resolveEmployeeTaskCustomer(req.user!.sub, req.params.taskId);
  const approval = await taskService.createApproval(
    customerId,
    req.params.taskId,
    await employeeAuthor(req),
    { subject, message },
    files,
    uploads
  );
  return ok(res, approval, 'Approval requested', 201);
});

// A direct-to-storage upload URL for one approval file, so large videos skip the API.
export const employeeApprovalUploadUrl = asyncHandler(async (req: Request, res: Response) => {
  const customerId = await taskService.resolveEmployeeTaskCustomer(req.user!.sub, req.params.taskId);
  return ok(res, await taskService.createApprovalUpload(customerId, req.params.taskId, req.body.fileName));
});

// Employees resubmit a rejected request on tasks they're assigned to. The
// rejected request is kept as-is; the resubmission nests under it.
export const employeeResubmitApproval = asyncHandler(async (req: Request, res: Response) => {
  const subject = typeof req.body.subject === 'string' ? req.body.subject.trim() : '';
  const message = typeof req.body.message === 'string' ? req.body.message.trim() : '';
  const files = Array.isArray(req.files) ? (req.files as Express.Multer.File[]) : undefined;
  const uploads: taskService.UploadedApprovalFile[] = Array.isArray(req.body.uploads) ? req.body.uploads : [];
  if (!subject && !message && !(files && files.length) && !uploads.length) {
    throw ApiError.badRequest('Add a subject, a message, or a file');
  }
  const customerId = await taskService.resolveEmployeeTaskCustomer(req.user!.sub, req.params.taskId);
  const approval = await taskService.resubmitApproval(
    customerId,
    req.params.taskId,
    req.params.approvalId,
    await employeeAuthor(req),
    { subject, message },
    files,
    uploads
  );
  return ok(res, approval, 'Resubmitted for approval', 201);
});
