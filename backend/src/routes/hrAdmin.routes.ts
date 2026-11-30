import crypto from 'node:crypto';
import { Router, type Request } from 'express';
import multer from 'multer';
import { Role, type HrEmployee, type Prisma } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { asyncHandler, ok } from '../utils/http.js';
import { ApiError } from '../utils/ApiError.js';
import { notify } from '../services/notification.service.js';
import { COUNTRIES, countryOf, isCountry } from '../hr/countries.js';
import {
  ATT,
  ATT_ORDER,
  dow,
  isWorkDay,
  leaveCode,
  letterContent,
  monthDays,
  perfMetrics,
  shiftHours,
  today,
  workDaysIn,
  workedMs,
  IN_WORK_MS,
  type LetterData,
  type Roster,
} from '../hr/rules.js';
import {
  checkFile,
  displayName,
  employerOf,
  ensureHr,
  getSettings,
  loadContext,
  monthCodes,
  num,
  readSecure,
  removeFile,
  saveFile,
  saveSettings,
  sendFile,
  HR_SETTING_DEFAULTS,
} from '../services/hr/core.js';
import { allDocReq, docDue, docOk, overdueDocs, sortJobs, stepStatus, verifyItems } from '../services/hr/onboarding.js';
import { autoPayslips, balances, ncnsRuns, policyFlags, profileOf, serializeLeave, serializeSlip, slRunsNoCert, allMarked } from '../services/hr/views.js';

/**
 * Admin HR API (/admin/hr) — behind the Team page. Super admins only.
 * Every write touches only the HR tables.
 */
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 201 * 1024 * 1024 } });
const router = Router();
router.use(authenticate, authorize(Role.SUPER_ADMIN));

const str = (v: unknown, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isYm = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}$/.test(v);
const STATUSES = ['Active', 'Nesting', 'Separation in progress', 'Terminated'];
const TYPES = ['Full-time, permanent', 'Part-time, permanent', 'Fixed-term', 'Casual'];
const PROBATION = ['6 months', '3 months', 'None'];

async function adminName(req: Request) {
  const a = await prisma.adminUser.findUnique({ where: { id: req.user!.sub }, select: { firstName: true, lastName: true } });
  return a ? `${a.firstName} ${a.lastName}`.trim() : 'HR';
}

/** Every approved team member with their HR record (created on first sight). */
async function roster() {
  const users = await prisma.employeeUser.findMany({
    where: { approvalStatus: 'APPROVED' },
    select: { id: true, firstName: true, lastName: true, email: true, phone: true, avatarUrl: true, isActive: true, designation: true },
    orderBy: { firstName: 'asc' },
  });
  const hrs = await Promise.all(users.map((u) => ensureHr(u.id)));
  return users.map((u, i) => ({ user: u, hr: hrs[i] }));
}

async function hrFor(employeeId: string) {
  const u = await prisma.employeeUser.findUnique({ where: { id: employeeId }, select: { id: true } });
  if (!u) throw ApiError.notFound('Team member not found');
  return ensureHr(employeeId);
}

async function bundle(hrId: string) {
  const [onb, docs, jobs] = await Promise.all([
    prisma.hrOnboarding.findUnique({ where: { hrId } }),
    prisma.hrDocument.findMany({ where: { hrId } }),
    prisma.hrJob.findMany({ where: { hrId } }),
  ]);
  return { onb, docs, jobs };
}

function summaryOf(hr: HrEmployee, b: Awaited<ReturnType<typeof bundle>>) {
  const st = stepStatus(hr, b.onb, b.docs, b.jobs);
  const items = verifyItems(hr, b.onb, b.docs, b.jobs);
  const reqs = allDocReq(hr.country);
  const overdue = overdueDocs(hr, b.docs);
  const done = new Set(st.steps.filter((s) => s.done).map((s) => s.key));
  return {
    progress: st.progress,
    steps: st.steps,
    verifiedCount: st.verifiedCount,
    pending: items.filter((i) => i.status === 'PENDING').length,
    failed: items.filter((i) => i.status === 'FAILED').length,
    cleared: items.filter((i) => i.status === 'VERIFIED' || i.status === 'OVERRIDE').length,
    docsOk: reqs.filter((r) => docOk(b.docs.find((d) => d.kind === r.kind))).length,
    docsTotal: reqs.length,
    overdue,
    bankTax: done.has('bank') && done.has('tax'),
    startedAt: b.onb?.startedAt ?? null,
    updatedAt: b.onb?.updatedAt ?? hr.updatedAt,
    needsAction: items.some((i) => i.status === 'PENDING' || i.status === 'FAILED') || overdue.length > 0,
  };
}

/* ─── people list & dashboard ───────────────────────────── */

router.get(
  '/employees',
  asyncHandler(async (_req, res) => {
    const people = await roster();
    const out = await Promise.all(
      people.map(async ({ user, hr }) => {
        const b = await bundle(hr.id);
        return { employeeId: user.id, name: displayName(b.onb?.data, user), account: user, ...profileOf(hr), countryName: countryOf(hr.country).name, ...summaryOf(hr, b) };
      })
    );
    return ok(res, out);
  })
);

router.get(
  '/dashboard',
  asyncHandler(async (_req, res) => {
    const people = await roster();
    const rows = await Promise.all(
      people.map(async ({ user, hr }) => {
        const b = await bundle(hr.id);
        const ctx = await loadContext(hr);
        return {
          employeeId: user.id,
          name: displayName(b.onb?.data, user),
          country: hr.country,
          countryName: countryOf(hr.country).name,
          sum: summaryOf(hr, b),
          ncns: ncnsRuns(ctx),
          slNoCert: hr.country === 'IN' ? slRunsNoCert(ctx, allMarked(ctx)) : [],
        };
      })
    );
    const [pendingLeave, interviews, signed, announcements] = await Promise.all([
      prisma.hrLeaveRequest.count({ where: { status: 'Pending' } }),
      prisma.hrInterview.count(),
      prisma.hrLetter.count({ where: { signedAt: { not: null } } }),
      prisma.hrAnnouncement.findMany({ orderBy: { createdAt: 'desc' }, take: 20 }),
    ]);
    const attention: { priority: number; employeeId?: string; text: string; sub?: string; go: string }[] = [];
    for (const r of rows) {
      for (const run of r.ncns) attention.push({ priority: 0, employeeId: r.employeeId, text: `${r.name} · 3+ consecutive NCNS days (${run[0]} – ${run[run.length - 1]})`, sub: 'Termination under policy', go: 'attendance' });
      for (const o of r.sum.overdue) attention.push({ priority: 1, employeeId: r.employeeId, text: `${r.name} · ${o.title} overdue`, sub: `Was due ${o.due}`, go: 'starters' });
      for (const run of r.slNoCert) attention.push({ priority: 1, employeeId: r.employeeId, text: `${r.name} · no medical certificate for SL ${run[0]} – ${run[run.length - 1]}`, go: 'attendance' });
      if (r.sum.pending) attention.push({ priority: 2, employeeId: r.employeeId, text: `${r.name} · ${r.sum.pending} item${r.sum.pending === 1 ? '' : 's'} to verify`, go: 'starters' });
    }
    if (pendingLeave) attention.push({ priority: 2, text: `${pendingLeave} leave request${pendingLeave === 1 ? '' : 's'} waiting for a decision`, go: 'attendance' });
    attention.sort((a, b) => a.priority - b.priority);
    return ok(res, {
      stats: {
        starters: rows.length,
        inProgress: rows.filter((r) => r.sum.progress < 100).length,
        complete: rows.filter((r) => r.sum.progress >= 100).length,
        waiting: rows.reduce((a, r) => a + r.sum.pending, 0),
        failed: rows.reduce((a, r) => a + r.sum.failed, 0),
        cleared: rows.reduce((a, r) => a + r.sum.cleared, 0),
        overdue: rows.reduce((a, r) => a + r.sum.overdue.length, 0),
        interviews,
        signed,
        pendingLeave,
      },
      attention: attention.slice(0, 12),
      progress: rows
        .map((r) => ({ employeeId: r.employeeId, name: r.name, countryName: r.countryName, progress: r.sum.progress, updatedAt: r.sum.updatedAt }))
        .sort((a, b) => a.progress - b.progress)
        .slice(0, 10),
      announcements: announcements.map((a) => ({ id: a.id, title: a.title, body: a.body, at: a.createdAt, postedBy: a.postedBy })),
    });
  })
);

router.post(
  '/announcements',
  asyncHandler(async (req, res) => {
    const title = str(req.body?.title, 80);
    const body = str(req.body?.body, 400);
    if (!title || !body) throw ApiError.badRequest('Add a title and message.');
    const a = await prisma.hrAnnouncement.create({ data: { title, body, postedBy: await adminName(req) } });
    return ok(res, a, 'Announcement posted', 201);
  })
);

router.delete(
  '/announcements/:id',
  asyncHandler(async (req, res) => {
    await prisma.hrAnnouncement.delete({ where: { id: req.params.id } }).catch(() => {
      throw ApiError.notFound();
    });
    return ok(res, { done: true }, 'Announcement removed');
  })
);

/* ─── one person (new starters detail) ──────────────────── */

router.get(
  '/employees/:employeeId',
  asyncHandler(async (req, res) => {
    const hr = await hrFor(req.params.employeeId);
    const [user, b, letters, policies, acks] = await Promise.all([
      prisma.employeeUser.findUnique({ where: { id: hr.employeeId }, select: { firstName: true, lastName: true, email: true, phone: true } }),
      bundle(hr.id),
      prisma.hrLetter.findMany({ where: { hrId: hr.id }, orderBy: { issuedAt: 'desc' } }),
      prisma.hrPolicy.findMany({ where: { active: true } }),
      prisma.hrPolicyAck.findMany({ where: { hrId: hr.id } }),
    ]);
    const sec = readSecure(b.onb?.secure);
    const s = await getSettings();
    return ok(res, {
      employeeId: hr.employeeId,
      name: displayName(b.onb?.data, user),
      account: user,
      record: {
        ...profileOf(hr),
        statusHistory: hr.statusHistory,
        hourlyRate: hr.hourlyRate === null ? null : num(hr.hourlyRate),
        monthlyGross: hr.monthlyGross === null ? null : num(hr.monthlyGross),
        probation: hr.probation,
        award: hr.award,
        location: hr.location,
        taxRate: num(hr.taxRate),
        roster: hr.roster,
        openingAl: num(hr.openingAl),
        openingPl: num(hr.openingPl),
      },
      countryName: countryOf(hr.country).name,
      ...summaryOf(hr, b),
      onboarding: b.onb?.data ?? {},
      bank: sec.bank ?? null,
      tax: sec.tax ?? null,
      docs: allDocReq(hr.country).map((r) => {
        const d = b.docs.find((x) => x.kind === r.kind);
        return { ...r, due: docDue(r, hr.startDate), doc: d ? { ...d, hasFile: !!d.fileUrl, fileUrl: undefined } : null };
      }),
      jobs: sortJobs(b.jobs).map((j) => ({
        ...j,
        ctc: num(j.ctc),
        gross: num(j.gross),
        payslips: ((j.payslips as { fileName: string; uploadedAt: string }[]) ?? []).map((p, i) => ({ index: i, fileName: p.fileName, uploadedAt: p.uploadedAt })),
      })),
      letters: letters.map((l) => ({ id: l.id, issuedAt: l.issuedAt, issuedBy: l.issuedBy, snapshot: l.snapshot, signedName: l.signedName, signedAt: l.signedAt })),
      policiesDone: policies.filter((p) => acks.some((a) => a.policyId === p.id && a.version === p.version)).length,
      policiesTotal: policies.length,
      suggestedEmpId: await suggestEmpId(hr.country),
      defaults: { award: s.defaultAward, auLocation: s.defaultAuLocation },
    });
  })
);

async function suggestEmpId(c: string) {
  const pre = `EG-${c}-`;
  const rows = await prisma.hrEmployee.findMany({ where: { empId: { startsWith: pre } }, select: { empId: true } });
  let max = 0;
  for (const r of rows) {
    const m = String(r.empId).match(/^EG-[A-Z]{2}-(\d+)$/);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return pre + String(max + 1).padStart(4, '0');
}

router.put(
  '/employees/:employeeId/id-status',
  asyncHandler(async (req, res) => {
    const hr = await hrFor(req.params.employeeId);
    const empId = str(req.body?.empId, 40).toUpperCase().replace(/\s/g, '');
    if (!/^[A-Z0-9-]{3,20}$/.test(empId)) throw ApiError.badRequest('Use 3–20 letters, numbers or hyphens.');
    const clash = await prisma.hrEmployee.findFirst({ where: { empId, NOT: { id: hr.id } } });
    if (clash) throw ApiError.badRequest('That ID is already used by someone else.');
    const status = STATUSES.includes(req.body?.status) ? req.body.status : hr.status;
    const date = isDate(req.body?.date) ? req.body.date : today();
    const changed = status !== hr.status || !hr.statusDate;
    const history = (hr.statusHistory as unknown[]) ?? [];
    await prisma.hrEmployee.update({
      where: { id: hr.id },
      data: {
        empId,
        status,
        ...(changed ? { statusDate: date, statusHistory: [...history, { status, date, at: new Date().toISOString(), by: await adminName(req) }] as Prisma.InputJsonValue } : {}),
      },
    });
    return ok(res, { done: true }, 'Saved');
  })
);

function validRoster(v: unknown): Roster | null {
  if (v === null) return null;
  if (!v || typeof v !== 'object') throw ApiError.badRequest('Check the roster.');
  const out: Roster = {};
  for (const [k, d] of Object.entries(v as Record<string, Record<string, unknown>>)) {
    if (!/^[0-6]$/.test(k) || !d) continue;
    const start = str(d.start, 5);
    const end = str(d.end, 5);
    if (!/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end) || end <= start) throw ApiError.badRequest('Each rostered day needs a start time before its end time.');
    out[k] = { start, end, location: str(d.location, 80) || 'Office', breakMin: Math.max(0, Math.min(240, Math.round(Number(d.breakMin) || 0))) };
  }
  return out;
}

router.put(
  '/employees/:employeeId/record',
  asyncHandler(async (req, res) => {
    const hr = await hrFor(req.params.employeeId);
    const b = req.body ?? {};
    const position = str(b.position, 120);
    if (!position || !isDate(b.startDate)) throw ApiError.badRequest('Add the position and start date.');
    const country = isCountry(b.country) ? b.country : hr.country;
    const numOrNull = (v: unknown) => (v === '' || v === null || v === undefined ? null : Number(v));
    const rate = numOrNull(b.hourlyRate);
    const monthly = numOrNull(b.monthlyGross);
    if ((rate !== null && (!Number.isFinite(rate) || rate < 0)) || (monthly !== null && (!Number.isFinite(monthly) || monthly < 0))) throw ApiError.badRequest('Check the pay amounts.');
    const hours = Number(b.hoursPerWeek ?? 38);
    if (!Number.isFinite(hours) || hours < 1 || hours > 60) throw ApiError.badRequest('Hours a week must be between 1 and 60.');
    const taxRate = Number(b.taxRate ?? 0);
    if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 60) throw ApiError.badRequest('Tax withheld must be between 0% and 60%.');
    await prisma.hrEmployee.update({
      where: { id: hr.id },
      data: {
        position,
        employmentType: TYPES.includes(b.employmentType) ? b.employmentType : hr.employmentType,
        startDate: b.startDate,
        manager: str(b.manager, 120) || null,
        country,
        hourlyRate: rate,
        monthlyGross: monthly,
        hoursPerWeek: hours,
        probation: PROBATION.includes(b.probation) ? b.probation : hr.probation,
        award: str(b.award, 160) || null,
        location: str(b.location, 160) || null,
        payMode: b.payMode === 'MANUAL' ? 'MANUAL' : 'AUTO',
        taxRate,
        ...(b.roster !== undefined ? { roster: (validRoster(b.roster) ?? undefined) as Prisma.InputJsonValue | undefined } : {}),
        openingAl: Number(b.openingAl) || 0,
        openingPl: Number(b.openingPl) || 0,
      },
    });
    return ok(res, { done: true }, 'Employment record saved');
  })
);

/** Issue (or re-issue) the appointment letter from the employment record. */
router.post(
  '/employees/:employeeId/letter',
  asyncHandler(async (req, res) => {
    const hr = await hrFor(req.params.employeeId);
    const isIN = hr.country === 'IN';
    if (!hr.position || !hr.startDate || (isIN ? !num(hr.monthlyGross) : !num(hr.hourlyRate))) {
      throw ApiError.badRequest(`Fill in position, start date and ${isIN ? 'monthly pay' : 'hourly rate'} first.`);
    }
    const [user, b, s] = await Promise.all([nameOfUser(hr.employeeId), bundle(hr.id), getSettings()]);
    const au = hr.country === 'AU';
    const snapshot: LetterData = {
      name: displayName(b.onb?.data, user),
      position: hr.position,
      type: hr.employmentType,
      start: hr.startDate,
      rate: num(hr.hourlyRate),
      monthly: num(hr.monthlyGross),
      hours: num(hr.hoursPerWeek) || 38,
      manager: hr.manager ?? '',
      probation: hr.probation,
      award: au ? hr.award || s.defaultAward : '',
      location: hr.location || (au ? s.defaultAuLocation : `Remote, ${countryOf(hr.country).name}`),
      country: hr.country,
      empId: hr.empId,
    };
    const letter = await prisma.hrLetter.create({ data: { hrId: hr.id, snapshot: snapshot as unknown as Prisma.InputJsonValue, issuedBy: await adminName(req) } });
    notify({ userId: hr.employeeId, userType: 'EMPLOYEE', type: 'hr_letter', title: 'Your appointment letter is ready to sign', link: '/employee/letters' });
    return ok(res, { id: letter.id }, 'Letter issued');
  })
);

async function nameOfUser(employeeId: string) {
  return prisma.employeeUser.findUnique({ where: { id: employeeId }, select: { firstName: true, lastName: true } });
}

router.post(
  '/employees/:employeeId/steps/:step',
  asyncHandler(async (req, res) => {
    const hr = await hrFor(req.params.employeeId);
    const verified = { ...((hr.stepsVerified ?? {}) as Record<string, unknown>) };
    if (req.body?.verified === false) delete verified[req.params.step];
    else verified[req.params.step] = { at: new Date().toISOString(), by: await adminName(req) };
    await prisma.hrEmployee.update({ where: { id: hr.id }, data: { stepsVerified: verified as Prisma.InputJsonValue } });
    return ok(res, { done: true }, req.body?.verified === false ? 'Verification removed' : 'Step verified');
  })
);

/* ─── verification ──────────────────────────────────────── */

router.get(
  '/verification',
  asyncHandler(async (_req, res) => {
    const people = await roster();
    const out: unknown[] = [];
    for (const { user, hr } of people) {
      const b = await bundle(hr.id);
      const name = displayName(b.onb?.data, user);
      for (const i of verifyItems(hr, b.onb, b.docs, b.jobs)) {
        out.push({
          type: i.type,
          id: i.id,
          title: i.title,
          status: i.status,
          employeeId: user.id,
          name,
          consent: i.consent ?? null,
          doc: i.doc ? { kind: i.doc.kind, hasFile: !!i.doc.fileUrl, meta: i.doc.meta, failReason: i.doc.failReason, overrideNote: i.doc.overrideNote, verifiedAt: i.doc.verifiedAt, resubmittedAt: i.doc.resubmittedAt, prevFailReason: i.doc.prevFailReason } : null,
          job: i.job ? { refName: i.job.refName, refRole: i.job.refRole, refPhone: i.job.refPhone, refEmail: i.job.refEmail, failReason: i.job.failReason, overrideNote: i.job.overrideNote, verifiedAt: i.job.verifiedAt, resubmittedAt: i.job.resubmittedAt, prevFailReason: i.job.prevFailReason } : null,
        });
      }
    }
    return ok(res, out);
  })
);

/** Verify / fail / override / undo a document or reference check. */
router.post(
  '/verification/:type/:id',
  asyncHandler(async (req, res) => {
    const action = req.body?.action;
    const note = str(req.body?.note, 300);
    const now = new Date();
    const clear = { failedAt: null, failReason: null, overrideAt: null, overrideNote: null };
    let data: Record<string, unknown>;
    if (action === 'verify') data = { ...clear, status: 'VERIFIED', verifiedAt: now };
    else if (action === 'fail') {
      if (!note) throw ApiError.badRequest('Add a reason so the employee knows what to fix.');
      data = { ...clear, status: 'FAILED', verifiedAt: null, failReason: note, failedAt: now };
    } else if (action === 'override') {
      if (!note) throw ApiError.badRequest('Add a note explaining why you’re clearing it.');
      data = { status: 'OVERRIDE', verifiedAt: now, overrideNote: note, overrideAt: now };
    } else if (action === 'undo') data = { ...clear, status: 'PENDING', verifiedAt: null };
    else throw ApiError.badRequest('Unknown action');
    let employeeId: string;
    let title: string;
    if (req.params.type === 'doc') {
      const d = await prisma.hrDocument.findUnique({ where: { id: req.params.id }, include: { hr: true } });
      if (!d) throw ApiError.notFound();
      await prisma.hrDocument.update({ where: { id: d.id }, data });
      employeeId = d.hr.employeeId;
      title = allDocReq(d.hr.country).find((r) => r.kind === d.kind)?.title ?? 'Document';
    } else if (req.params.type === 'job') {
      const j = await prisma.hrJob.findUnique({ where: { id: req.params.id }, include: { hr: { include: { onboarding: true } } } });
      if (!j) throw ApiError.notFound();
      if (action === 'verify' && !((j.hr.onboarding?.data as { experience?: { consent?: boolean } })?.experience?.consent)) {
        throw ApiError.badRequest('Waiting for the employee’s consent');
      }
      await prisma.hrJob.update({ where: { id: j.id }, data });
      employeeId = j.hr.employeeId;
      title = `Reference check · ${j.company}`;
    } else throw ApiError.notFound();
    if (action === 'fail') notify({ userId: employeeId, userType: 'EMPLOYEE', type: 'hr_verify', title: `HR couldn’t verify: ${title}`, body: note, link: '/employee/onboarding' });
    return ok(res, { done: true }, { verify: 'Verified', fail: 'Marked as failed', override: 'Cleared by override', undo: 'Back to pending' }[action as string]);
  })
);

router.get(
  '/docs/:id/file',
  asyncHandler(async (req, res) => {
    const d = await prisma.hrDocument.findUnique({ where: { id: req.params.id } });
    if (!d) throw ApiError.notFound();
    return sendFile(req, res, d.fileUrl, d.fileName, d.contentType);
  })
);

router.get(
  '/jobs/:id/payslips/:index',
  asyncHandler(async (req, res) => {
    const j = await prisma.hrJob.findUnique({ where: { id: req.params.id } });
    const p = ((j?.payslips as { url: string; fileName: string }[]) ?? [])[Number(req.params.index)];
    if (!p) throw ApiError.notFound();
    return sendFile(req, res, p.url, p.fileName);
  })
);

/* ─── attendance, comp off, leave ───────────────────────── */

router.get(
  '/attendance/:employeeId',
  asyncHandler(async (req, res) => {
    const hr = await hrFor(req.params.employeeId);
    const ym = isYm(req.query.month) ? req.query.month : today().slice(0, 7);
    const ctx = await loadContext(hr);
    const { auto, marks, codes } = monthCodes(ctx, ym);
    const logs = Object.fromEntries(
      Object.values(ctx.logs)
        .filter((l) => l.date.startsWith(ym))
        .map((l) => [l.date, { workedMs: workedMs(l), breakMs: l.breakMs, complete: workedMs(l) >= (hr.country === 'IN' ? IN_WORK_MS : (ctx.roster[String(dow(l.date))] ? shiftHours(ctx.roster[String(dow(l.date))]) : 7.6) * 3600e3) }])
    );
    const t = today();
    const blank = monthDays(ym).filter((d) => d <= t && (!hr.startDate || d >= hr.startDate) && !marks[d]).length;
    return ok(res, {
      month: ym,
      country: hr.country,
      startDate: hr.startDate,
      auto,
      marks,
      codes,
      logs,
      blankPast: blank,
      workDays: monthDays(ym).filter((d) => isWorkDay(d, ctx.roster, ctx.hm)),
      flags: policyFlags(ctx, true),
      balances: balances(ctx),
      compOff: ctx.compOff,
      attCodes: ATT_ORDER.map((c) => ({ code: c, label: ATT[c][0], pay: ATT[c][1], tone: ATT[c][2] })),
    });
  })
);

router.put(
  '/attendance/:employeeId',
  asyncHandler(async (req, res) => {
    const hr = await hrFor(req.params.employeeId);
    const ym = req.body?.month;
    if (!isYm(ym)) throw ApiError.badRequest('Choose a month.');
    const codes = (req.body?.codes ?? {}) as Record<string, string>;
    const days = new Set(monthDays(ym));
    const existing = await prisma.hrAttendanceMark.findMany({ where: { hrId: hr.id, date: { startsWith: ym } } });
    const ops: Prisma.PrismaPromise<unknown>[] = [];
    for (const [d, c] of Object.entries(codes)) {
      if (!days.has(d)) continue;
      if (c && !ATT[c]) throw ApiError.badRequest(`Unknown code ${c}`);
      const prev = existing.find((e) => e.date === d);
      if (c) {
        if (!prev) ops.push(prisma.hrAttendanceMark.create({ data: { hrId: hr.id, date: d, code: c } }));
        else if (prev.code !== c) ops.push(prisma.hrAttendanceMark.update({ where: { id: prev.id }, data: { code: c, source: 'manual' } }));
      } else if (prev) ops.push(prisma.hrAttendanceMark.delete({ where: { id: prev.id } }));
    }
    await prisma.$transaction(ops);
    return ok(res, { done: true }, 'Attendance saved');
  })
);

router.post(
  '/attendance/:employeeId/comp-off',
  asyncHandler(async (req, res) => {
    const hr = await hrFor(req.params.employeeId);
    if (!isDate(req.body?.date)) throw ApiError.badRequest('Pick the date worked');
    const days = Number(req.body?.days) === 0.5 ? 0.5 : 1;
    await prisma.hrCompOff.create({ data: { hrId: hr.id, date: req.body.date, days, reason: str(req.body?.reason, 120) || null } });
    return ok(res, { done: true }, 'Comp off updated');
  })
);

router.delete(
  '/comp-off/:id',
  asyncHandler(async (req, res) => {
    await prisma.hrCompOff.delete({ where: { id: req.params.id } }).catch(() => {
      throw ApiError.notFound();
    });
    return ok(res, { done: true }, 'Comp off updated');
  })
);

router.get(
  '/leave',
  asyncHandler(async (_req, res) => {
    const people = await roster();
    const out: unknown[] = [];
    for (const { user, hr } of people) {
      const ctx = await loadContext(hr);
      const name = displayName((await prisma.hrOnboarding.findUnique({ where: { hrId: hr.id } }))?.data, user);
      const b = balances(ctx);
      for (const l of ctx.leaves) {
        if (l.status === 'Replaced') continue;
        out.push({ ...serializeLeave(l, ctx), employeeId: user.id, name, country: hr.country, slBalance: b.kind === 'IN' ? b.sl.bal : null });
      }
    }
    (out as { status: string; start: string }[]).sort((a, b) => (a.status === 'Pending' ? 0 : 1) - (b.status === 'Pending' ? 0 : 1) || b.start.localeCompare(a.start));
    return ok(res, out.slice(0, 200));
  })
);

router.get(
  '/leave/:id/cert',
  asyncHandler(async (req, res) => {
    const l = await prisma.hrLeaveRequest.findUnique({ where: { id: req.params.id } });
    if (!l) throw ApiError.notFound();
    return sendFile(req, res, l.certUrl, l.certName);
  })
);

/** Approve / decline / ask to resubmit / cancel an approved leave / undo a decision. */
router.post(
  '/leave/:id/decide',
  asyncHandler(async (req, res) => {
    const l = await prisma.hrLeaveRequest.findUnique({ where: { id: req.params.id }, include: { hr: true } });
    if (!l) throw ApiError.notFound();
    const action = req.body?.action;
    const reason = str(req.body?.reason, 300);
    const ctx = await loadContext(l.hr);
    const days = workDaysIn(l.start, l.end, ctx.roster, ctx.hm);
    const code = leaveCode(l.type);
    const clearMarks = () =>
      prisma.hrAttendanceMark.deleteMany({ where: { hrId: l.hrId, date: { in: days }, code: { in: ['SL', 'PL', 'LWP', 'CO'] }, source: 'leave' } });
    let status: string;
    let msg: string;
    if (action === 'approve') {
      if (l.status !== 'Pending') throw ApiError.badRequest('Only pending requests can be approved.');
      status = 'Approved';
      msg = 'Approved and marked on attendance';
      // Write the leave code on every working day — but never over a code HR set by hand.
      const existing = await prisma.hrAttendanceMark.findMany({ where: { hrId: l.hrId, date: { in: days } } });
      const ops = days
        .filter((d) => !existing.some((e) => e.date === d && e.source === 'manual'))
        .map((d) =>
          prisma.hrAttendanceMark.upsert({
            where: { hrId_date: { hrId: l.hrId, date: d } },
            create: { hrId: l.hrId, date: d, code, source: 'leave' },
            update: { code, source: 'leave' },
          })
        );
      await prisma.$transaction(ops);
    } else if (action === 'decline' || action === 'resubmit') {
      if (l.status !== 'Pending') throw ApiError.badRequest('Only pending requests can be declined.');
      if (!reason) throw ApiError.badRequest('Add a reason so the employee knows why.');
      status = action === 'decline' ? 'Declined' : 'Resubmit requested';
      msg = action === 'decline' ? 'Declined. The employee will see your reason.' : 'Sent back to the employee to resubmit';
    } else if (action === 'cancel') {
      if (l.status !== 'Approved') throw ApiError.badRequest('Only approved leave can be cancelled.');
      if (!reason) throw ApiError.badRequest('Add a reason so the employee knows why.');
      status = 'Cancelled by HR';
      msg = 'Leave cancelled and removed from attendance';
      await clearMarks();
    } else if (action === 'undo') {
      if (!['Approved', 'Declined', 'Resubmit requested', 'Cancelled by HR'].includes(l.status)) throw ApiError.badRequest('Nothing to undo.');
      if (l.status === 'Approved') await clearMarks();
      status = 'Pending';
      msg = 'Decision removed';
    } else throw ApiError.badRequest('Unknown action');
    await prisma.hrLeaveRequest.update({
      where: { id: l.id },
      data: { status, reason: action === 'approve' || action === 'undo' ? null : reason, decidedAt: action === 'undo' ? null : new Date() },
    });
    if (action !== 'undo') {
      notify({ userId: l.hr.employeeId, userType: 'EMPLOYEE', type: 'hr_leave', title: `Leave ${status.toLowerCase()}: ${l.type}`, body: reason || `${l.start}${l.end !== l.start ? ` – ${l.end}` : ''}`, link: '/employee/attendance' });
    }
    return ok(res, { done: true }, msg);
  })
);

/* ─── payslips ──────────────────────────────────────────── */

router.get(
  '/payslips/:employeeId',
  asyncHandler(async (req, res) => {
    const hr = await hrFor(req.params.employeeId);
    const ctx = await loadContext(hr);
    const s = await getSettings();
    const stored = await prisma.hrPayslip.findMany({ where: { hrId: hr.id }, orderBy: { payDate: 'desc' } });
    const have = new Set(stored.map((p) => p.periodKey));
    const auto = autoPayslips(ctx, s, 8).filter((a) => !have.has(a.periodKey)).map(serializeSlip);
    return ok(res, { payMode: hr.payMode, country: hr.country, stored: stored.map(serializeSlip), auto });
  })
);

/** Save the automatic figures for a period as a draft (never overwrites a published payslip). */
router.post(
  '/payslips/:employeeId/generate',
  asyncHandler(async (req, res) => {
    const hr = await hrFor(req.params.employeeId);
    const ctx = await loadContext(hr);
    const s = await getSettings();
    const a = autoPayslips(ctx, s, 12).find((x) => x.periodKey === req.body?.periodKey);
    if (!a) throw ApiError.badRequest('That pay period isn’t available.');
    const existing = await prisma.hrPayslip.findUnique({ where: { hrId_periodKey: { hrId: hr.id, periodKey: a.periodKey } } });
    if (existing?.status === 'PUBLISHED') throw ApiError.badRequest('This payslip is already published. Unpublish it first to recalculate.');
    const data = { payDate: a.payDate, periodFrom: a.periodFrom, periodTo: a.periodTo, currency: a.currency, source: 'AUTO', gross: a.gross, tax: a.tax, super: a.super, deductions: 0, net: a.net, data: a.data as Prisma.InputJsonValue };
    const row = existing
      ? await prisma.hrPayslip.update({ where: { id: existing.id }, data })
      : await prisma.hrPayslip.create({ data: { hrId: hr.id, periodKey: a.periodKey, ...data } });
    return ok(res, serializeSlip(row), 'Draft saved');
  })
);

/** Add a payslip by hand (manual pay). */
router.post(
  '/payslips/:employeeId/manual',
  asyncHandler(async (req, res) => {
    const hr = await hrFor(req.params.employeeId);
    const b = req.body ?? {};
    if (!isDate(b.payDate) || !isDate(b.periodFrom) || !isDate(b.periodTo)) throw ApiError.badRequest('Add the pay date and period.');
    const figures = slipFigures(b);
    const periodKey = `X:${b.periodFrom}:${b.periodTo}`;
    if (await prisma.hrPayslip.findUnique({ where: { hrId_periodKey: { hrId: hr.id, periodKey } } })) throw ApiError.badRequest('A payslip for this period already exists.');
    const row = await prisma.hrPayslip.create({
      data: { hrId: hr.id, periodKey, payDate: b.payDate, periodFrom: b.periodFrom, periodTo: b.periodTo, currency: str(b.currency, 3) || (hr.country === 'IN' ? 'INR' : 'AUD'), source: 'MANUAL', ...figures, data: { kind: 'manual', note: str(b.note, 500) } as Prisma.InputJsonValue },
    });
    return ok(res, serializeSlip(row), 'Payslip added', 201);
  })
);

function slipFigures(b: Record<string, unknown>) {
  const n = (v: unknown) => {
    const x = Number(v);
    if (!Number.isFinite(x) || x < 0) throw ApiError.badRequest('Amounts must be numbers of 0 or more.');
    return Math.round(x * 100) / 100;
  };
  const gross = n(b.gross);
  const tax = n(b.tax ?? 0);
  const sup = n(b.super ?? 0);
  const deductions = n(b.deductions ?? 0);
  const net = b.net === undefined || b.net === '' ? Math.round((gross - tax - deductions) * 100) / 100 : n(b.net);
  return { gross, tax, super: sup, deductions, net };
}

router.put(
  '/payslip/:id',
  asyncHandler(async (req, res) => {
    const p = await prisma.hrPayslip.findUnique({ where: { id: req.params.id } });
    if (!p) throw ApiError.notFound();
    if (p.status === 'PUBLISHED') throw ApiError.badRequest('Unpublish the payslip before editing it.');
    const data = { ...((p.data ?? {}) as Record<string, unknown>), note: str(req.body?.note, 500) || undefined, editedByHr: true };
    const row = await prisma.hrPayslip.update({ where: { id: p.id }, data: { ...slipFigures(req.body ?? {}), source: 'MANUAL', data: data as Prisma.InputJsonValue } });
    return ok(res, serializeSlip(row), 'Payslip updated');
  })
);

router.post(
  '/payslip/:id/publish',
  asyncHandler(async (req, res) => {
    const p = await prisma.hrPayslip.findUnique({ where: { id: req.params.id }, include: { hr: true } });
    if (!p) throw ApiError.notFound();
    const publish = req.body?.publish !== false;
    const row = await prisma.hrPayslip.update({ where: { id: p.id }, data: { status: publish ? 'PUBLISHED' : 'DRAFT', publishedAt: publish ? new Date() : null } });
    if (publish) notify({ userId: p.hr.employeeId, userType: 'EMPLOYEE', type: 'hr_payslip', title: `Payslip for ${p.periodFrom} – ${p.periodTo} is ready`, link: '/employee/payslips' });
    return ok(res, serializeSlip(row), publish ? 'Payslip published' : 'Payslip moved back to draft');
  })
);

router.post(
  '/payslip/:id/file',
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const p = await prisma.hrPayslip.findUnique({ where: { id: req.params.id } });
    if (!p) throw ApiError.notFound();
    const type = checkFile(req.file, 'pdf');
    const f = await saveFile(p.hrId, 'payslips-issued', req.file!, type);
    await prisma.hrPayslip.update({ where: { id: p.id }, data: { fileUrl: f.url, fileName: f.fileName } });
    if (p.fileUrl) await removeFile(p.fileUrl);
    return ok(res, { done: true }, 'PDF attached');
  })
);

router.get(
  '/payslip/:id/file',
  asyncHandler(async (req, res) => {
    const p = await prisma.hrPayslip.findUnique({ where: { id: req.params.id } });
    if (!p) throw ApiError.notFound();
    return sendFile(req, res, p.fileUrl, p.fileName, 'application/pdf');
  })
);

router.delete(
  '/payslip/:id',
  asyncHandler(async (req, res) => {
    const p = await prisma.hrPayslip.findUnique({ where: { id: req.params.id } });
    if (!p) throw ApiError.notFound();
    if (p.status === 'PUBLISHED') throw ApiError.badRequest('Unpublish the payslip before removing it.');
    await prisma.hrPayslip.delete({ where: { id: p.id } });
    if (p.fileUrl) await removeFile(p.fileUrl);
    return ok(res, { done: true }, 'Draft removed');
  })
);

/* ─── performance ───────────────────────────────────────── */

router.get(
  '/performance/:employeeId',
  asyncHandler(async (req, res) => {
    const hr = await hrFor(req.params.employeeId);
    const ym = isYm(req.query.month) ? req.query.month : today().slice(0, 7);
    const ctx = await loadContext(hr);
    const [tasks, goals, reviews] = await Promise.all([
      prisma.hrTask.findMany({ where: { hrId: hr.id } }),
      prisma.hrGoal.findMany({ where: { hrId: hr.id }, orderBy: { createdAt: 'asc' } }),
      prisma.hrReview.findMany({ where: { hrId: hr.id }, orderBy: { createdAt: 'desc' } }),
    ]);
    const { codes } = monthCodes(ctx, ym);
    return ok(res, {
      month: ym,
      metrics: perfMetrics({ ym, country: hr.country, tz: ctx.tz, roster: ctx.roster, hm: ctx.hm, join: hr.startDate, codes, logs: Object.values(ctx.logs), tasks }),
      goals,
      reviews,
    });
  })
);

router.post(
  '/performance/:employeeId/goals',
  asyncHandler(async (req, res) => {
    const hr = await hrFor(req.params.employeeId);
    const title = str(req.body?.title, 120);
    if (!title) throw ApiError.badRequest('Add a goal title.');
    await prisma.hrGoal.create({ data: { hrId: hr.id, title, target: str(req.body?.target, 80) || null, due: isDate(req.body?.due) ? req.body.due : null } });
    notify({ userId: hr.employeeId, userType: 'EMPLOYEE', type: 'hr_goal', title: `New goal: ${title}`, link: '/employee/performance' });
    return ok(res, { done: true }, 'Goal added', 201);
  })
);

router.put(
  '/goals/:id',
  asyncHandler(async (req, res) => {
    const title = str(req.body?.title, 120);
    if (!title) throw ApiError.badRequest('Add a goal title.');
    await prisma.hrGoal.update({ where: { id: req.params.id }, data: { title, target: str(req.body?.target, 80) || null, due: isDate(req.body?.due) ? req.body.due : null } }).catch(() => {
      throw ApiError.notFound();
    });
    return ok(res, { done: true }, 'Goal updated');
  })
);

router.delete(
  '/goals/:id',
  asyncHandler(async (req, res) => {
    await prisma.hrGoal.delete({ where: { id: req.params.id } }).catch(() => {
      throw ApiError.notFound();
    });
    return ok(res, { done: true }, 'Goal removed');
  })
);

function reviewData(b: Record<string, unknown>) {
  const rating = Math.round(Number(b.rating));
  if (!(rating >= 1 && rating <= 5)) throw ApiError.badRequest('Choose a rating.');
  const strengths = str(b.strengths, 500);
  const improve = str(b.improve, 500);
  if (!strengths && !improve) throw ApiError.badRequest('Add strengths or areas to work on.');
  return { period: str(b.period, 60) || 'Review', rating, strengths: strengths || null, improve: improve || null };
}

router.post(
  '/performance/:employeeId/reviews',
  asyncHandler(async (req, res) => {
    const hr = await hrFor(req.params.employeeId);
    await prisma.hrReview.create({ data: { hrId: hr.id, ...reviewData(req.body ?? {}), by: await adminName(req) } });
    notify({ userId: hr.employeeId, userType: 'EMPLOYEE', type: 'hr_review', title: 'HR shared a performance review with you', link: '/employee/performance' });
    return ok(res, { done: true }, 'Review shared', 201);
  })
);

router.put(
  '/reviews/:id',
  asyncHandler(async (req, res) => {
    await prisma.hrReview.update({ where: { id: req.params.id }, data: reviewData(req.body ?? {}) }).catch((e) => {
      if (e instanceof ApiError) throw e;
      throw ApiError.notFound();
    });
    return ok(res, { done: true }, 'Review updated');
  })
);

router.delete(
  '/reviews/:id',
  asyncHandler(async (req, res) => {
    await prisma.hrReview.delete({ where: { id: req.params.id } }).catch(() => {
      throw ApiError.notFound();
    });
    return ok(res, { done: true }, 'Review removed');
  })
);

/* ─── HR tasks ──────────────────────────────────────────── */

router.get(
  '/tasks',
  asyncHandler(async (_req, res) => {
    const people = await roster();
    const byHr = new Map(people.map((p) => [p.hr.id, p]));
    const tasks = await prisma.hrTask.findMany({ where: { hrId: { in: [...byHr.keys()] } }, orderBy: { createdAt: 'desc' }, take: 1000 });
    return ok(
      res,
      tasks.map((t) => {
        const p = byHr.get(t.hrId)!;
        return { id: t.id, title: t.title, due: t.due, priority: t.priority, note: t.note, doneAt: t.doneAt, createdAt: t.createdAt, employeeId: p.user.id, name: `${p.user.firstName} ${p.user.lastName}`.trim(), empId: p.hr.empId };
      })
    );
  })
);

router.post(
  '/tasks',
  asyncHandler(async (req, res) => {
    const title = str(req.body?.title, 120);
    if (!title) throw ApiError.badRequest('Add a task title.');
    const to = req.body?.employeeId;
    if (!to) throw ApiError.badRequest('Choose who to assign it to.');
    const targets = to === '__all' ? (await roster()).filter((p) => p.user.isActive).map((p) => p.hr) : [await hrFor(String(to))];
    const batchId = crypto.randomUUID();
    const priority = ['High', 'Normal', 'Low'].includes(req.body?.priority) ? req.body.priority : 'Normal';
    const due = isDate(req.body?.due) ? req.body.due : null;
    await prisma.hrTask.createMany({ data: targets.map((hr) => ({ hrId: hr.id, title, due, priority, note: str(req.body?.note, 300) || null, batchId })) });
    for (const hr of targets) notify({ userId: hr.employeeId, userType: 'EMPLOYEE', type: 'hr_task', title: `Task from HR: ${title}`, link: '/employee/home' });
    return ok(res, { count: targets.length }, `Task assigned to ${targets.length} ${targets.length === 1 ? 'person' : 'people'}`, 201);
  })
);

router.put(
  '/tasks/:id',
  asyncHandler(async (req, res) => {
    const title = str(req.body?.title, 120);
    if (!title) throw ApiError.badRequest('Add a task title.');
    await prisma.hrTask
      .update({
        where: { id: req.params.id },
        data: { title, due: isDate(req.body?.due) ? req.body.due : null, priority: ['High', 'Normal', 'Low'].includes(req.body?.priority) ? req.body.priority : 'Normal', note: str(req.body?.note, 300) || null },
      })
      .catch(() => {
        throw ApiError.notFound();
      });
    return ok(res, { done: true }, 'Task updated');
  })
);

router.delete(
  '/tasks/:id',
  asyncHandler(async (req, res) => {
    await prisma.hrTask.delete({ where: { id: req.params.id } }).catch(() => {
      throw ApiError.notFound();
    });
    return ok(res, { done: true }, 'Task removed');
  })
);

/* ─── interviews ────────────────────────────────────────── */

router.get(
  '/interviews/:employeeId',
  asyncHandler(async (req, res) => {
    const hr = await hrFor(req.params.employeeId);
    const list = await prisma.hrInterview.findMany({ where: { hrId: hr.id }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] });
    return ok(res, list.map((v) => ({ id: v.id, title: v.title, date: v.date, note: v.note, size: v.size, createdAt: v.createdAt })));
  })
);

router.post(
  '/interviews/:employeeId',
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const hr = await hrFor(req.params.employeeId);
    const type = checkFile(req.file, 'video');
    const f = await saveFile(hr.id, 'interviews', req.file!, type);
    await prisma.hrInterview.create({
      data: { hrId: hr.id, title: str(req.body?.title, 100) || 'Interview call', date: isDate(req.body?.date) ? req.body.date : today(), note: str(req.body?.note, 200) || null, fileUrl: f.url, size: f.size, contentType: type },
    });
    notify({ userId: hr.employeeId, userType: 'EMPLOYEE', type: 'hr_interview', title: 'HR shared an interview recording with you', link: '/employee/policies' });
    return ok(res, { done: true }, 'Recording uploaded and shared', 201);
  })
);

router.get(
  '/interview/:id/video',
  asyncHandler(async (req, res) => {
    const v = await prisma.hrInterview.findUnique({ where: { id: req.params.id } });
    if (!v) throw ApiError.notFound();
    return sendFile(req, res, v.fileUrl, null, v.contentType);
  })
);

router.delete(
  '/interview/:id',
  asyncHandler(async (req, res) => {
    const v = await prisma.hrInterview.findUnique({ where: { id: req.params.id } });
    if (!v) throw ApiError.notFound();
    await prisma.hrInterview.delete({ where: { id: v.id } });
    await removeFile(v.fileUrl);
    return ok(res, { done: true }, 'Recording removed');
  })
);

/* ─── letters & policies ────────────────────────────────── */

/** Preview any letter (the "Prepare a letter" form). */
router.post(
  '/letters/preview',
  asyncHandler(async (req, res) => {
    const b = req.body ?? {};
    const s = await getSettings();
    const overrides = await prisma.hrHoliday.findMany();
    const { holidaysFor } = await import('../hr/rules.js');
    const country = isCountry(b.country) ? b.country : 'AU';
    const L: LetterData = {
      name: str(b.name, 120) || 'Employee name',
      position: str(b.position, 120) || 'Position',
      type: TYPES.includes(b.type) ? b.type : 'Full-time, permanent',
      start: isDate(b.start) ? b.start : today(),
      rate: Number(b.rate) || 0,
      monthly: Number(b.monthly) || 0,
      hours: Number(b.hours) || 38,
      manager: str(b.manager, 120),
      probation: PROBATION.includes(b.probation) ? b.probation : '6 months',
      award: country === 'AU' ? str(b.award, 160) : '',
      location: str(b.location, 160),
      country,
      empId: str(b.empId, 20) || null,
    };
    return ok(res, { snapshot: L, content: letterContent(L, employerOf(s), holidaysFor('IN', overrides).map), employer: { name: s.employerName, abn: s.abn, address: s.address, email: s.email } });
  })
);

router.get(
  '/letters',
  asyncHandler(async (_req, res) => {
    const people = await roster();
    const out: unknown[] = [];
    for (const { user, hr } of people) {
      const letters = await prisma.hrLetter.findMany({ where: { hrId: hr.id }, orderBy: { issuedAt: 'desc' } });
      letters.forEach((l, i) => {
        const snap = l.snapshot as unknown as LetterData;
        out.push({ id: l.id, employeeId: user.id, name: snap.name || `${user.firstName} ${user.lastName}`, position: snap.position, issuedAt: l.issuedAt, signedName: l.signedName, signedAt: l.signedAt, current: i === 0 });
      });
    }
    return ok(res, out);
  })
);

router.get(
  '/letters/:id',
  asyncHandler(async (req, res) => {
    const l = await prisma.hrLetter.findUnique({ where: { id: req.params.id } });
    if (!l) throw ApiError.notFound();
    const s = await getSettings();
    const overrides = await prisma.hrHoliday.findMany();
    const { holidaysFor } = await import('../hr/rules.js');
    const snap = l.snapshot as unknown as LetterData;
    return ok(res, { id: l.id, issuedAt: l.issuedAt, snapshot: snap, content: letterContent(snap, employerOf(s), holidaysFor('IN', overrides).map), signedName: l.signedName, signedAt: l.signedAt, employer: { name: s.employerName, abn: s.abn, address: s.address, email: s.email } });
  })
);

router.get(
  '/policies',
  asyncHandler(async (_req, res) => {
    const people = await roster();
    const [policies, acks] = await Promise.all([prisma.hrPolicy.findMany({ where: { active: true }, orderBy: { createdAt: 'asc' } }), prisma.hrPolicyAck.findMany()]);
    return ok(
      res,
      policies.map((p) => ({
        id: p.id,
        name: p.name,
        version: p.version,
        requiresSignature: p.requiresSignature,
        hasFile: !!p.fileUrl,
        fileName: p.fileName,
        updatedAt: p.updatedAt,
        people: people
          .filter((x) => x.user.isActive)
          .map(({ user, hr }) => {
            const a = acks.find((k) => k.policyId === p.id && k.hrId === hr.id && k.version === p.version);
            return { employeeId: user.id, name: `${user.firstName} ${user.lastName}`.trim(), done: !!a, at: a?.at ?? null, signedName: a?.signedName ?? null };
          }),
      }))
    );
  })
);

/** Add a policy, or a new version of one with the same name (asks everyone again). */
router.post(
  '/policies',
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const name = str(req.body?.name, 100);
    if (!name) throw ApiError.badRequest('Add a name first.');
    const type = checkFile(req.file, 'pdf');
    let version = str(req.body?.version, 30) || 'v1.0';
    const sign = req.body?.requiresSignature !== 'false';
    const all = await prisma.hrPolicy.findMany({ where: { active: true } });
    const same = all.find((p) => p.name.toLowerCase() === name.toLowerCase());
    const f = await saveFile('company', 'policies', req.file!, type);
    if (same) {
      if (version === same.version) version = `${version}.1`;
      await prisma.hrPolicy.update({ where: { id: same.id }, data: { version, requiresSignature: sign, fileUrl: f.url, fileName: f.fileName } });
      return ok(res, { id: same.id }, 'New version added. Employees will be asked again.');
    }
    const p = await prisma.hrPolicy.create({ data: { name, version, requiresSignature: sign, fileUrl: f.url, fileName: f.fileName } });
    return ok(res, { id: p.id }, 'Policy added', 201);
  })
);

/** Remove from the portal (kept on record with its signatures). */
router.delete(
  '/policies/:id',
  asyncHandler(async (req, res) => {
    await prisma.hrPolicy.update({ where: { id: req.params.id }, data: { active: false } }).catch(() => {
      throw ApiError.notFound();
    });
    return ok(res, { done: true }, 'Policy removed from the employee portal');
  })
);

router.get(
  '/policies/:id/file',
  asyncHandler(async (req, res) => {
    const p = await prisma.hrPolicy.findUnique({ where: { id: req.params.id } });
    if (!p) throw ApiError.notFound();
    return sendFile(req, res, p.fileUrl, p.fileName, 'application/pdf');
  })
);

/* ─── settings & holidays ───────────────────────────────── */

router.get('/settings', asyncHandler(async (_req, res) => ok(res, { settings: await getSettings(), countries: Object.values(COUNTRIES).map((c) => ({ code: c.code, name: c.name })) })));

router.put(
  '/settings',
  asyncHandler(async (req, res) => {
    const b = req.body ?? {};
    const next: Record<string, unknown> = {};
    for (const k of Object.keys(HR_SETTING_DEFAULTS) as (keyof typeof HR_SETTING_DEFAULTS)[]) {
      if (b[k] === undefined) continue;
      if (typeof HR_SETTING_DEFAULTS[k] === 'number') {
        const n = Number(b[k]);
        if (!Number.isFinite(n) || n < 0 || n > 100) throw ApiError.badRequest('Check the super rate.');
        next[k] = n;
      } else next[k] = str(b[k], 200);
    }
    if (next.fortnightAnchor !== undefined && !isDate(next.fortnightAnchor)) throw ApiError.badRequest('Pick a payday date for the fortnight anchor.');
    return ok(res, await saveSettings(next), 'Settings saved');
  })
);

router.get(
  '/holidays/:country',
  asyncHandler(async (req, res) => {
    const c = isCountry(req.params.country) ? req.params.country : 'AU';
    const overrides = await prisma.hrHoliday.findMany({ where: { country: c } });
    const { holidaysFor } = await import('../hr/rules.js');
    const builtIn = countryOf(c).hols.map(([date, name, sub]) => ({ date, name, substitute: !!sub, builtIn: true, hidden: overrides.some((o) => o.removed && o.date === date && o.name === name) }));
    const added = overrides.filter((o) => !o.removed).map((o) => ({ id: o.id, date: o.date, name: o.name, substitute: o.substitute, builtIn: false, hidden: false }));
    return ok(res, { country: c, effective: holidaysFor(c, overrides).list, builtIn, added });
  })
);

router.post(
  '/holidays/:country',
  asyncHandler(async (req, res) => {
    const c = req.params.country;
    if (!isCountry(c)) throw ApiError.badRequest('Unknown country');
    const b = req.body ?? {};
    if (b.action === 'hide' || b.action === 'show') {
      const date = str(b.date, 10);
      const name = str(b.name, 120);
      if (b.action === 'hide') {
        await prisma.hrHoliday.upsert({ where: { country_date_name: { country: c, date, name } }, create: { country: c, date, name, removed: true }, update: { removed: true } });
      } else {
        await prisma.hrHoliday.deleteMany({ where: { country: c, date, name, removed: true } });
      }
      return ok(res, { done: true }, b.action === 'hide' ? 'Holiday hidden' : 'Holiday restored');
    }
    if (!isDate(b.date) || !str(b.name, 120)) throw ApiError.badRequest('Add the date and name.');
    await prisma.hrHoliday.upsert({
      where: { country_date_name: { country: c, date: b.date, name: str(b.name, 120) } },
      create: { country: c, date: b.date, name: str(b.name, 120), substitute: !!b.substitute },
      update: { removed: false, substitute: !!b.substitute },
    });
    return ok(res, { done: true }, 'Holiday added', 201);
  })
);

router.delete(
  '/holiday/:id',
  asyncHandler(async (req, res) => {
    await prisma.hrHoliday.delete({ where: { id: req.params.id } }).catch(() => {
      throw ApiError.notFound();
    });
    return ok(res, { done: true }, 'Holiday removed');
  })
);

export default router;
