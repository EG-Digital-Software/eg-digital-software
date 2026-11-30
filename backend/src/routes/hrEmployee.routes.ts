import { Router, type Request } from 'express';
import multer from 'multer';
import { Role, type Prisma } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { asyncHandler, ok } from '../utils/http.js';
import { ApiError } from '../utils/ApiError.js';
import { notifySuperAdmins } from '../services/notification.service.js';
import { countryOf, isCountry } from '../hr/countries.js';
import {
  ATT,
  ATT_ORDER,
  addDays,
  dow,
  isCOType,
  isPLType,
  isSLType,
  leaveHours,
  letterContent,
  localDate,
  localMinutes,
  monthDays,
  perfMetrics,
  shiftHours,
  today,
  toMin,
  workDaysIn,
  workedMs,
  IN_WORK_MS,
  type LetterData,
} from '../hr/rules.js';
import {
  checkFile,
  displayName,
  employerOf,
  ensureHr,
  getSettings,
  loadContext,
  monthCodes,
  nameOf,
  readSecure,
  removeFile,
  saveFile,
  sendFile,
  writeSecure,
  type HrContext,
} from '../services/hr/core.js';
import {
  allDocReq,
  docDue,
  normaliseBank,
  normaliseUrl,
  overdueDocs,
  sortJobs,
  stepStatus,
  validAadhaar,
  validateBank,
  validateEmergency,
  validateJob,
  validatePersonal,
  validateSuper,
  validateTax,
  verifyItems,
} from '../services/hr/onboarding.js';
import { balances, employeePayslips, paydayInfo, policyFlags, profileOf, serializeLeave } from '../services/hr/views.js';

/**
 * Team portal HR API (/employee/hr): Home, time clock, attendance and leave,
 * payslips, policies, interview recordings, onboarding, appointment letter and
 * performance. Everything is scoped to the signed-in team member.
 */
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 21 * 1024 * 1024 } });
const router = Router();
router.use(authenticate, authorize(Role.EMPLOYEE));

const me = (req: Request) => ensureHr(req.user!.sub);
const str = (v: unknown, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isYm = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}$/.test(v);

async function onboardingBundle(hrId: string) {
  const [onb, docs, jobs] = await Promise.all([
    prisma.hrOnboarding.findUnique({ where: { hrId } }),
    prisma.hrDocument.findMany({ where: { hrId } }),
    prisma.hrJob.findMany({ where: { hrId } }),
  ]);
  return { onb, docs, jobs };
}

async function policyState(hrId: string) {
  const [policies, acks] = await Promise.all([
    prisma.hrPolicy.findMany({ where: { active: true }, orderBy: { createdAt: 'asc' } }),
    prisma.hrPolicyAck.findMany({ where: { hrId } }),
  ]);
  return policies.map((p) => {
    const a = acks.find((x) => x.policyId === p.id && x.version === p.version);
    return {
      id: p.id,
      name: p.name,
      version: p.version,
      requiresSignature: p.requiresSignature,
      hasFile: !!p.fileUrl,
      fileName: p.fileName,
      done: !!a,
      at: a?.at ?? null,
      signedName: a?.signedName ?? null,
    };
  });
}

/* ─── me / home ─────────────────────────────────────────── */

router.get(
  '/me',
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const [user, { onb, docs, jobs }] = await Promise.all([nameOf(hr.employeeId), onboardingBundle(hr.id)]);
    const st = stepStatus(hr, onb, docs, jobs);
    const data = (onb?.data ?? {}) as { personal?: Record<string, string> };
    return ok(res, {
      ...profileOf(hr),
      name: displayName(onb?.data, user),
      preferred: data.personal?.preferred || null,
      email: data.personal?.email || user?.email || null,
      phone: data.personal?.mobile || user?.phone || null,
      countryName: countryOf(hr.country).name,
      onboardingProgress: st.progress,
    });
  })
);

function nextShift(ctx: HrContext) {
  const t = today();
  const nowMin = localMinutes(null, new Date());
  for (let i = 0; i < 21; i++) {
    const d = addDays(t, i);
    const r = ctx.roster[String(dow(d))];
    if (!r || ctx.hm[d]) continue;
    if (ctx.leaves.some((l) => !['Declined', 'Cancelled', 'Cancelled by HR', 'Replaced'].includes(l.status) && d >= l.start && d <= l.end)) continue;
    if (i === 0 && nowMin >= toMin(r.end)) continue;
    return { date: d, ...r, hours: shiftHours(r) };
  }
  return null;
}

function weekRoster(ctx: HrContext) {
  const t = today();
  const mon = addDays(t, -((dow(t) + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => dayInfo(ctx, addDays(mon, i)));
}

function dayInfo(ctx: HrContext, d: string) {
  const r = ctx.roster[String(dow(d))];
  if (ctx.hm[d]) return { date: d, holiday: ctx.hm[d] };
  const lv = ctx.leaves.find((l) => !['Declined', 'Cancelled', 'Cancelled by HR', 'Replaced'].includes(l.status) && d >= l.start && d <= l.end);
  if (lv && r) return { date: d, leave: lv.type, leaveStatus: lv.status };
  if (!r) return { date: d, off: true };
  return { date: d, start: r.start, end: r.end, location: r.location, breakMin: r.breakMin, hours: shiftHours(r) };
}

router.get(
  '/home',
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const ctx = await loadContext(hr);
    const [clock, tasks, announcements, payday, pols, { onb, docs, jobs }] = await Promise.all([
      prisma.hrTimeClock.findUnique({ where: { hrId: hr.id } }),
      prisma.hrTask.findMany({ where: { hrId: hr.id }, orderBy: { createdAt: 'desc' }, take: 100 }),
      prisma.hrAnnouncement.findMany({ orderBy: { createdAt: 'desc' }, take: 20 }),
      paydayInfo(ctx),
      policyState(hr.id),
      onboardingBundle(hr.id),
    ]);
    const st = stepStatus(hr, onb, docs, jobs);
    const items = verifyItems(hr, onb, docs, jobs);
    const t = today();
    const todayLog = ctx.logs[localDate(ctx.tz, new Date())] ?? null;
    return ok(res, {
      country: hr.country,
      tz: ctx.tz,
      clock: clock ? { inAt: clock.inAt, breakAt: clock.breakAt, breakMs: clock.breakMs } : null,
      todayLog: todayLog ? { inAt: todayLog.inAt, outAt: todayLog.outAt, breakMs: todayLog.breakMs } : null,
      targetMs: hr.country === 'IN' ? IN_WORK_MS : null,
      nextShift: nextShift(ctx),
      payday,
      week: weekRoster(ctx),
      holidays: ctx.holidays.filter((h) => h.date >= t),
      holidayConfig: { title: countryOf(hr.country).holTitle, sub: countryOf(hr.country).holSub, src: countryOf(hr.country).src },
      tasks: tasks.map((x) => ({ id: x.id, title: x.title, due: x.due, priority: x.priority, note: x.note, assignedAt: x.createdAt, doneAt: x.doneAt })),
      announcements: announcements.map((a) => ({ id: a.id, title: a.title, body: a.body, at: a.createdAt })),
      summary: {
        pendingLeave: ctx.leaves.filter((l) => l.status === 'Pending').length,
        policiesWaiting: pols.filter((p) => !p.done).length,
        policiesToDo: pols.filter((p) => !p.done).map((p) => p.name),
        onboardingProgress: st.progress,
        failedChecks: items.filter((i) => i.status === 'FAILED').map((i) => ({ title: i.title, reason: i.doc?.failReason ?? i.job?.failReason ?? '' })),
        overdueDocs: overdueDocs(hr, docs),
        openTasks: tasks.filter((x) => !x.doneAt).length,
      },
    });
  })
);

/* ─── time clock ────────────────────────────────────────── */

async function recordDay(ctx: HrContext, inAt: Date, outAt: Date, breakMs: number) {
  const date = localDate(ctx.tz, inAt);
  const prev = await prisma.hrTimesheetDay.findUnique({ where: { hrId_date: { hrId: ctx.hr.id, date } } });
  if (prev) {
    const gap = Math.max(0, inAt.getTime() - prev.outAt.getTime());
    return prisma.hrTimesheetDay.update({
      where: { id: prev.id },
      data: {
        inAt: prev.inAt < inAt ? prev.inAt : inAt,
        outAt: prev.outAt > outAt ? prev.outAt : outAt,
        breakMs: prev.breakMs + breakMs + gap,
      },
    });
  }
  return prisma.hrTimesheetDay.create({ data: { hrId: ctx.hr.id, date, inAt, outAt, breakMs } });
}

router.post(
  '/clock/:action',
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const now = new Date();
    const clock = await prisma.hrTimeClock.findUnique({ where: { hrId: hr.id } });
    const action = req.params.action;
    if (action === 'in') {
      if (clock) throw ApiError.badRequest('You’re already clocked in.');
      await prisma.hrTimeClock.create({ data: { hrId: hr.id, inAt: now } });
      return ok(res, { done: true }, 'Clocked in');
    }
    if (!clock) throw ApiError.badRequest('You aren’t clocked in.');
    if (action === 'break-start') {
      if (clock.breakAt) throw ApiError.badRequest('You’re already on a break.');
      await prisma.hrTimeClock.update({ where: { id: clock.id }, data: { breakAt: now } });
      return ok(res, { done: true }, 'Break started');
    }
    if (action === 'break-end') {
      if (!clock.breakAt) throw ApiError.badRequest('You aren’t on a break.');
      await prisma.hrTimeClock.update({ where: { id: clock.id }, data: { breakAt: null, breakMs: clock.breakMs + (now.getTime() - clock.breakAt.getTime()) } });
      return ok(res, { done: true }, 'Break ended');
    }
    if (action === 'out') {
      const ctx = await loadContext(hr);
      const breakMs = clock.breakMs + (clock.breakAt ? now.getTime() - clock.breakAt.getTime() : 0);
      const day = await recordDay(ctx, clock.inAt, now, breakMs);
      await prisma.hrTimeClock.delete({ where: { id: clock.id } });
      const logged = workedMs(day);
      return ok(res, { loggedMs: logged, complete: hr.country === 'IN' ? logged >= IN_WORK_MS : null }, 'Clocked out');
    }
    throw ApiError.notFound();
  })
);

/* ─── attendance & leave ────────────────────────────────── */

router.get(
  '/attendance',
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const ym = isYm(req.query.month) ? req.query.month : today().slice(0, 7);
    const ctx = await loadContext(hr);
    const clock = await prisma.hrTimeClock.findUnique({ where: { hrId: hr.id } });
    const { codes, marks } = monthCodes(ctx, ym);
    const logs = Object.values(ctx.logs)
      .filter((l) => l.date.startsWith(ym))
      .sort((a, b) => b.date.localeCompare(a.date))
      .map((l) => {
        const r = ctx.roster[String(dow(l.date))];
        return { date: l.date, inAt: l.inAt, outAt: l.outAt, breakMs: l.breakMs, workedMs: workedMs(l), targetMs: hr.country === 'IN' ? IN_WORK_MS : (r ? shiftHours(r) : 7.6) * 3600e3 };
      });
    return ok(res, {
      month: ym,
      country: hr.country,
      tz: ctx.tz,
      roster: monthDays(ym).map((d) => dayInfo(ctx, d)),
      logs,
      clock: clock ? { inAt: clock.inAt, breakAt: clock.breakAt, breakMs: clock.breakMs } : null,
      codes,
      markedByHr: Object.keys(marks).length > 0,
      flags: policyFlags(ctx, false),
      balances: balances(ctx),
      leaves: ctx.leaves.filter((l) => l.status !== 'Replaced').map((l) => serializeLeave(l, ctx)),
      attCodes: ATT_ORDER.map((c) => ({ code: c, label: ATT[c][0], pay: ATT[c][1], tone: ATT[c][2] })),
    });
  })
);

const LEAVE_TYPES = ['Annual leave', 'Personal / carer’s leave', 'Compassionate leave', 'Unpaid leave'];

router.post(
  '/leave',
  upload.single('cert'),
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const ctx = await loadContext(hr);
    const type = str(req.body.type, 60);
    const start = req.body.start;
    const end = req.body.end || req.body.start;
    if (!LEAVE_TYPES.includes(type)) throw ApiError.badRequest('Choose a leave type.');
    if (!isDate(start) || !isDate(end)) throw ApiError.badRequest('Choose a first and last day.');
    if (end < start) throw ApiError.badRequest('The last day must be on or after the first day.');
    const hours = leaveHours(start, end, ctx.roster, ctx.hm);
    const days = workDaysIn(start, end, ctx.roster, ctx.hm).length;
    if (!days) throw ApiError.badRequest('Those dates are all weekends or public holidays, so no leave is needed.');
    const b = balances(ctx);
    const resubmitOf = typeof req.body.resubmitOf === 'string' ? ctx.leaves.find((l) => l.id === req.body.resubmitOf && l.status === 'Resubmit requested') : undefined;
    // A request being replaced no longer counts against the balance.
    if (b.kind === 'AU') {
      const back = resubmitOf && isPLType(resubmitOf.type) ? resubmitOf.hours : 0;
      if (isPLType(type) && hours > b.al.available + back) throw ApiError.badRequest('That’s more annual leave than you have available. Shorten the dates or choose unpaid leave.');
    } else {
      const back = resubmitOf ? workDaysIn(resubmitOf.start, resubmitOf.end, ctx.roster, ctx.hm).length : 0;
      if (isPLType(type) && days > b.pl.bal + (resubmitOf && isPLType(resubmitOf.type) ? back : 0)) {
        throw ApiError.badRequest(
          !b.pl.eligible && b.pl.from
            ? `PL is available after 1 year with us, from ${b.pl.from}. Request leave without pay instead.`
            : `You have ${b.pl.bal} PL day${b.pl.bal === 1 ? '' : 's'} left this year. Shorten the dates or request the rest as leave without pay.`
        );
      }
      if (isCOType(type) && days > b.co.bal + (resubmitOf && isCOType(resubmitOf.type) ? back : 0)) {
        throw ApiError.badRequest(
          b.co.bal > 0
            ? `You have ${b.co.bal} comp off day${b.co.bal === 1 ? '' : 's'} available. Shorten the dates or request the rest as another leave type.`
            : 'You have no comp off available. HR adds comp off when you work on a week off or holiday.'
        );
      }
      if (isSLType(type) && days > b.sl.bal + (resubmitOf && isSLType(resubmitOf.type) ? back : 0)) {
        throw ApiError.badRequest(
          b.sl.bal > 0
            ? `You have ${b.sl.bal} SL day${b.sl.bal === 1 ? '' : 's'} left this year. Request ${b.sl.bal} day${b.sl.bal === 1 ? '' : 's'} as sick leave and the rest as planned leave or leave without pay.`
            : 'You have no SL days left this year. Request this as planned leave or leave without pay.'
        );
      }
    }
    let cert: { url: string; fileName: string } | null = null;
    if (req.file) {
      const t = checkFile(req.file, 'doc');
      cert = await saveFile(hr.id, 'leave', req.file, t);
    } else if (resubmitOf?.certUrl && req.body.keepCert === 'true') {
      cert = { url: resubmitOf.certUrl, fileName: (resubmitOf as unknown as { certName: string }).certName };
    }
    if (hr.country === 'IN' && isSLType(type) && days >= 2 && !cert) {
      throw ApiError.badRequest('Sick leave of 2 or more days needs a medical certificate. Upload it above.');
    }
    const created = await prisma.hrLeaveRequest.create({
      data: {
        hrId: hr.id,
        type,
        start,
        end,
        hours,
        days,
        note: str(req.body.note) || null,
        certUrl: cert?.url ?? null,
        certName: cert?.fileName ?? null,
        resubmitOfId: resubmitOf?.id ?? null,
        prevReason: (resubmitOf as unknown as { reason: string | null } | undefined)?.reason ?? null,
      },
    });
    if (resubmitOf) await prisma.hrLeaveRequest.update({ where: { id: resubmitOf.id }, data: { status: 'Replaced' } });
    const user = await nameOf(hr.employeeId);
    notifySuperAdmins({
      type: 'hr_leave',
      title: `${user ? `${user.firstName} ${user.lastName}` : 'A team member'} requested ${type.toLowerCase()}`,
      body: `${start}${end !== start ? ` – ${end}` : ''}`,
      link: '/admin/team?tab=hr-attendance',
    });
    return ok(res, { id: created.id }, resubmitOf ? 'Request resubmitted to HR' : 'Leave request sent', 201);
  })
);

router.post(
  '/leave/:id/cancel',
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const l = await prisma.hrLeaveRequest.findFirst({ where: { id: req.params.id, hrId: hr.id } });
    if (!l) throw ApiError.notFound();
    if (l.status !== 'Pending') throw ApiError.badRequest('Only pending requests can be cancelled.');
    await prisma.hrLeaveRequest.update({ where: { id: l.id }, data: { status: 'Cancelled' } });
    return ok(res, { done: true }, 'Leave request cancelled');
  })
);

router.get(
  '/leave/:id/cert',
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const l = await prisma.hrLeaveRequest.findFirst({ where: { id: req.params.id, hrId: hr.id } });
    if (!l) throw ApiError.notFound();
    return sendFile(req, res, l.certUrl, l.certName);
  })
);

/* ─── payslips ──────────────────────────────────────────── */

router.get(
  '/payslips',
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const ctx = await loadContext(hr);
    const { onb } = await onboardingBundle(hr.id);
    const sec = readSecure(onb?.secure);
    const b = sec.bank;
    const last4 = (b?.acct || b?.iban || b?.nzAcct || '').replace(/\s/g, '').slice(-4);
    const payTo = !b || b.country !== hr.country ? 'Bank account not set up yet' : hr.country === 'AU' ? `Account ending ${last4}` : `International transfer to ${b.bankName} ending ${last4}`;
    const user = await nameOf(hr.employeeId);
    const s = await getSettings();
    return ok(res, {
      ...(await employeePayslips(ctx)),
      payTo,
      employee: { name: displayName(onb?.data, user), empId: hr.empId, position: hr.position, employmentType: hr.employmentType, country: hr.country, countryName: countryOf(hr.country).name },
      employer: { name: s.employerName, abn: s.abn, address: s.address, email: s.email },
    });
  })
);

router.get(
  '/payslips/:id/file',
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const p = await prisma.hrPayslip.findFirst({ where: { id: req.params.id, hrId: hr.id, status: 'PUBLISHED' } });
    if (!p) throw ApiError.notFound();
    return sendFile(req, res, p.fileUrl, p.fileName);
  })
);

/* ─── policies & interviews ─────────────────────────────── */

router.get(
  '/policies',
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const [policies, interviews, { onb }, user] = await Promise.all([
      policyState(hr.id),
      prisma.hrInterview.findMany({ where: { hrId: hr.id }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] }),
      onboardingBundle(hr.id),
      nameOf(hr.employeeId),
    ]);
    return ok(res, {
      name: displayName(onb?.data, user),
      policies,
      interviews: interviews.map((v) => ({ id: v.id, title: v.title, date: v.date, note: v.note, size: v.size })),
    });
  })
);

router.get(
  '/policies/:id/file',
  asyncHandler(async (req, res) => {
    await me(req);
    const p = await prisma.hrPolicy.findFirst({ where: { id: req.params.id, active: true } });
    if (!p) throw ApiError.notFound();
    return sendFile(req, res, p.fileUrl, p.fileName, 'application/pdf');
  })
);

const sameName = (a: string, b: string) => a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase();

router.post(
  '/policies/:id/ack',
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const p = await prisma.hrPolicy.findFirst({ where: { id: req.params.id, active: true } });
    if (!p) throw ApiError.notFound();
    let signedName: string | null = null;
    if (p.requiresSignature) {
      if (req.body?.agree !== true) throw ApiError.badRequest('Tick the box to confirm you’ve read and agree to it.');
      const [{ onb }, user] = await Promise.all([onboardingBundle(hr.id), nameOf(hr.employeeId)]);
      const name = displayName(onb?.data, user);
      if (!sameName(str(req.body?.name, 120), name)) throw ApiError.badRequest(`Type your full name exactly: ${name}.`);
      signedName = str(req.body?.name, 120);
    }
    await prisma.hrPolicyAck.upsert({
      where: { policyId_hrId_version: { policyId: p.id, hrId: hr.id, version: p.version } },
      create: { policyId: p.id, hrId: hr.id, version: p.version, signedName },
      update: {},
    });
    return ok(res, { done: true }, p.requiresSignature ? `${p.name} signed` : 'Policy acknowledged');
  })
);

router.get(
  '/interviews/:id/video',
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const v = await prisma.hrInterview.findFirst({ where: { id: req.params.id, hrId: hr.id } });
    if (!v) throw ApiError.notFound();
    return sendFile(req, res, v.fileUrl, null, v.contentType);
  })
);

/* ─── tasks ─────────────────────────────────────────────── */

router.post(
  '/tasks/:id/toggle',
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const t = await prisma.hrTask.findFirst({ where: { id: req.params.id, hrId: hr.id } });
    if (!t) throw ApiError.notFound();
    await prisma.hrTask.update({ where: { id: t.id }, data: { doneAt: t.doneAt ? null : new Date() } });
    return ok(res, { done: !t.doneAt }, t.doneAt ? 'Task reopened' : 'Task done. HR can see it’s complete.');
  })
);

/* ─── onboarding ────────────────────────────────────────── */

function serializeDoc(d: Awaited<ReturnType<typeof prisma.hrDocument.findMany>>[number] | undefined) {
  if (!d) return null;
  return {
    id: d.id,
    kind: d.kind,
    hasFile: !!d.fileUrl,
    fileName: d.fileName,
    contentType: d.contentType,
    uploadedAt: d.uploadedAt,
    meta: d.meta,
    status: d.status,
    verifiedAt: d.verifiedAt,
    failReason: d.failReason,
    failedAt: d.failedAt,
    overrideNote: d.overrideNote,
    overrideAt: d.overrideAt,
    resubmittedAt: d.resubmittedAt,
    prevFailReason: d.prevFailReason,
  };
}
function serializeJob(j: Awaited<ReturnType<typeof prisma.hrJob.findMany>>[number]) {
  return {
    ...j,
    ctc: Number(j.ctc),
    gross: Number(j.gross),
    payslips: ((j.payslips as { fileName: string; uploadedAt: string }[]) ?? []).map((p, i) => ({ index: i, fileName: p.fileName, uploadedAt: p.uploadedAt })),
  };
}

router.get(
  '/onboarding',
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const [{ onb, docs, jobs }, user] = await Promise.all([onboardingBundle(hr.id), nameOf(hr.employeeId)]);
    const st = stepStatus(hr, onb, docs, jobs);
    const sec = readSecure(onb?.secure);
    const items = verifyItems(hr, onb, docs, jobs);
    return ok(res, {
      country: hr.country,
      countryName: countryOf(hr.country).name,
      taxIdLabel: countryOf(hr.country).taxId.label,
      startDate: hr.startDate,
      account: user ? { firstName: user.firstName, lastName: user.lastName, email: user.email, phone: user.phone } : null,
      data: onb?.data ?? {},
      bank: sec.bank ?? {},
      tax: sec.tax ?? {},
      ...st,
      updatedAt: onb?.updatedAt ?? null,
      docReq: allDocReq(hr.country).map((r) => ({ ...r, due: docDue(r, hr.startDate), doc: serializeDoc(docs.find((d) => d.kind === r.kind)) })),
      jobs: sortJobs(jobs).map(serializeJob),
      verification: {
        cleared: items.filter((i) => i.status === 'VERIFIED' || i.status === 'OVERRIDE').length,
        pending: items.filter((i) => i.status === 'PENDING').length,
        failed: items.filter((i) => i.status === 'FAILED').map((i) => ({ title: i.title, step: i.step, reason: i.doc?.failReason ?? i.job?.failReason ?? '' })),
        total: items.length,
      },
    });
  })
);

/** Save one step. `draft: true` keeps unfinished answers without validating. */
router.put(
  '/onboarding/:step',
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const step = req.params.step;
    const draft = req.body?.draft === true;
    const values = (req.body?.values ?? {}) as Record<string, unknown>;
    const onb = (await prisma.hrOnboarding.findUnique({ where: { hrId: hr.id } })) ?? (await prisma.hrOnboarding.create({ data: { hrId: hr.id } }));
    const data = { ...((onb.data ?? {}) as Record<string, unknown>) };
    const sec = readSecure(onb.secure);
    const clean = (o: Record<string, unknown>, max = 200) => Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === 'string' || typeof v === 'boolean').map(([k, v]) => [k, typeof v === 'string' ? v.trim().slice(0, max) : v]));
    let country = hr.country;
    let err: string | null = null;
    if (step === 'personal') {
      const p = clean(values);
      err = validatePersonal(p);
      if (isCountry(p.country)) country = p.country;
      data.personal = p;
    } else if (step === 'emergency') {
      const e = clean(values);
      err = validateEmergency(e);
      data.emergency = e;
    } else if (step === 'bank') {
      err = validateBank(values, country);
      sec.bank = normaliseBank(values, country);
    } else if (step === 'tax') {
      const t = clean(values, 60);
      err = validateTax(t, country);
      if (typeof t.taxId === 'string') t.taxId = t.taxId.replace(/[\s-]/g, '').toUpperCase();
      sec.tax = { ...t, country } as Record<string, string>;
    } else if (step === 'super') {
      const sp = clean(values, 120);
      err = validateSuper(sp);
      data.super = sp;
    } else if (step === 'experience') {
      const ex = { ...((data.experience ?? {}) as Record<string, unknown>) };
      if (typeof values.fresher === 'boolean') ex.fresher = values.fresher;
      if (typeof values.consent === 'boolean') {
        ex.consent = values.consent;
        ex.consentAt = values.consent ? new Date().toISOString() : null;
      }
      data.experience = ex;
    } else throw ApiError.notFound();
    if (err && !draft) throw ApiError.badRequest(err);
    const steps = { ...((onb.steps ?? {}) as Record<string, unknown>), [step]: { savedAt: new Date().toISOString(), draft: !!err } };
    await prisma.hrOnboarding.update({
      where: { id: onb.id },
      data: { data: data as Prisma.InputJsonValue, secure: writeSecure(sec), steps: steps as Prisma.InputJsonValue },
    });
    if (country !== hr.country) await prisma.hrEmployee.update({ where: { id: hr.id }, data: { country } });
    return ok(res, { draft: !!err }, err ? 'Draft saved' : 'Saved');
  })
);

const DOC_KINDS = ['pan', 'aadhaar', 'police', 'passport', 'photo', 'bankproof'];

/** Aadhaar number/consent, police issuer/date, passport expiry. */
router.put(
  '/onboarding/docs/:kind/meta',
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const kind = req.params.kind;
    if (!DOC_KINDS.includes(kind)) throw ApiError.notFound();
    const existing = await prisma.hrDocument.findUnique({ where: { hrId_kind: { hrId: hr.id, kind } } });
    const meta = { ...((existing?.meta ?? {}) as Record<string, unknown>) };
    if (kind === 'aadhaar') {
      if (typeof req.body.number === 'string' && req.body.number.trim()) {
        const n = req.body.number.replace(/\s/g, '');
        if (!validAadhaar(n)) throw ApiError.badRequest('That isn’t a valid Aadhaar number. Check all 12 digits and try again.');
        meta.last4 = n.slice(-4); // only the last 4 digits are ever stored
      }
      if (typeof req.body.consent === 'boolean') {
        meta.consent = req.body.consent;
        meta.consentAt = req.body.consent ? new Date().toISOString() : null;
      }
    }
    if (kind === 'police') {
      if (typeof req.body.issuer === 'string') meta.issuer = str(req.body.issuer, 80);
      if (typeof req.body.issued === 'string') meta.issued = isDate(req.body.issued) ? req.body.issued : '';
    }
    if (kind === 'passport' && typeof req.body.expiry === 'string') meta.expiry = isDate(req.body.expiry) ? req.body.expiry : '';
    await prisma.hrDocument.upsert({
      where: { hrId_kind: { hrId: hr.id, kind } },
      create: { hrId: hr.id, kind, meta: meta as Prisma.InputJsonValue },
      update: { meta: meta as Prisma.InputJsonValue },
    });
    return ok(res, { meta }, 'Saved');
  })
);

router.post(
  '/onboarding/docs/:kind',
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const kind = req.params.kind;
    if (!DOC_KINDS.includes(kind)) throw ApiError.notFound();
    const existing = await prisma.hrDocument.findUnique({ where: { hrId_kind: { hrId: hr.id, kind } } });
    if (existing && (existing.status === 'VERIFIED' || existing.status === 'OVERRIDE')) throw ApiError.badRequest('HR has already verified this document.');
    if (kind === 'aadhaar') {
      const m = (existing?.meta ?? {}) as { last4?: string; consent?: boolean };
      if (!m.last4 || !m.consent) throw ApiError.badRequest('Enter your Aadhaar number and tick the consent box first.');
    }
    const type = checkFile(req.file, kind === 'photo' ? 'photo' : 'doc');
    const f = await saveFile(hr.id, 'docs', req.file!, type);
    const wasFailed = existing?.status === 'FAILED';
    const data = {
      fileUrl: f.url,
      fileName: f.fileName,
      contentType: f.contentType,
      uploadedAt: new Date(),
      status: 'PENDING',
      verifiedAt: null,
      failedAt: null,
      failReason: null,
      overrideAt: null,
      overrideNote: null,
      ...(wasFailed ? { resubmittedAt: new Date(), prevFailReason: existing?.failReason ?? null } : {}),
    };
    await prisma.hrDocument.upsert({ where: { hrId_kind: { hrId: hr.id, kind } }, create: { hrId: hr.id, kind, ...data }, update: data });
    if (existing?.fileUrl) await removeFile(existing.fileUrl);
    return ok(res, { done: true }, wasFailed ? 'Resubmitted to HR' : 'Uploaded');
  })
);

router.delete(
  '/onboarding/docs/:kind',
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const d = await prisma.hrDocument.findUnique({ where: { hrId_kind: { hrId: hr.id, kind: req.params.kind } } });
    if (!d || !d.fileUrl) throw ApiError.notFound();
    if (d.status === 'VERIFIED' || d.status === 'OVERRIDE') throw ApiError.badRequest('HR has already verified this document.');
    await prisma.hrDocument.update({ where: { id: d.id }, data: { fileUrl: null, fileName: null, contentType: null, uploadedAt: null } });
    await removeFile(d.fileUrl);
    return ok(res, { done: true }, 'File removed');
  })
);

router.get(
  '/onboarding/docs/:kind/file',
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const d = await prisma.hrDocument.findUnique({ where: { hrId_kind: { hrId: hr.id, kind: req.params.kind } } });
    if (!d) throw ApiError.notFound();
    return sendFile(req, res, d.fileUrl, d.fileName, d.contentType);
  })
);

function jobData(b: Record<string, unknown>) {
  return {
    company: str(b.company, 120),
    website: b.website ? normaliseUrl(str(b.website, 300)) : null,
    title: str(b.title, 120),
    fromYm: str(b.fromYm, 7),
    toYm: b.current ? null : str(b.toYm, 7),
    current: !!b.current,
    location: str(b.location, 120),
    leaving: str(b.leaving, 300),
    ctcCur: str(b.ctcCur, 3) || 'AUD',
    ctc: Number(b.ctc),
    gross: Number(b.gross),
    refName: str(b.refName, 120),
    refRole: str(b.refRole, 120),
    refPhone: str(b.refPhone, 40),
    refEmail: str(b.refEmail, 160),
  };
}

router.post(
  '/onboarding/jobs',
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const err = validateJob(req.body ?? {});
    if (err) throw ApiError.badRequest(err);
    if ((await prisma.hrJob.count({ where: { hrId: hr.id } })) >= 15) throw ApiError.badRequest('You can add up to 15 jobs.');
    const j = await prisma.hrJob.create({ data: { hrId: hr.id, ...jobData(req.body) } });
    return ok(res, { id: j.id }, 'Job added', 201);
  })
);

router.put(
  '/onboarding/jobs/:id',
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const j = await prisma.hrJob.findFirst({ where: { id: req.params.id, hrId: hr.id } });
    if (!j) throw ApiError.notFound();
    if (j.status === 'VERIFIED' || j.status === 'OVERRIDE') throw ApiError.badRequest('HR has already checked this reference.');
    const err = validateJob(req.body ?? {});
    if (err) throw ApiError.badRequest(err);
    const resub = j.status === 'FAILED' ? { status: 'PENDING', resubmittedAt: new Date(), prevFailReason: j.failReason, failReason: null, failedAt: null } : {};
    await prisma.hrJob.update({ where: { id: j.id }, data: { ...jobData(req.body), ...resub } });
    return ok(res, { done: true }, j.status === 'FAILED' ? 'Resubmitted to HR' : 'Job updated');
  })
);

router.post(
  '/onboarding/jobs/:id/resubmit',
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const j = await prisma.hrJob.findFirst({ where: { id: req.params.id, hrId: hr.id, status: 'FAILED' } });
    if (!j) throw ApiError.notFound();
    await prisma.hrJob.update({ where: { id: j.id }, data: { status: 'PENDING', resubmittedAt: new Date(), prevFailReason: j.failReason, failReason: null, failedAt: null } });
    return ok(res, { done: true }, 'Resubmitted to HR');
  })
);

router.delete(
  '/onboarding/jobs/:id',
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const j = await prisma.hrJob.findFirst({ where: { id: req.params.id, hrId: hr.id } });
    if (!j) throw ApiError.notFound();
    if (j.status === 'VERIFIED' || j.status === 'OVERRIDE') throw ApiError.badRequest('HR has already checked this reference.');
    await prisma.hrJob.delete({ where: { id: j.id } });
    for (const p of (j.payslips as { url: string }[]) ?? []) await removeFile(p.url);
    return ok(res, { done: true }, 'Job removed');
  })
);

router.post(
  '/onboarding/jobs/:id/payslips',
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const j = await prisma.hrJob.findFirst({ where: { id: req.params.id, hrId: hr.id } });
    if (!j) throw ApiError.notFound();
    const list = ((j.payslips as { url: string; fileName: string; uploadedAt: string }[]) ?? []).slice();
    if (list.length >= 6) throw ApiError.badRequest('You can upload up to 6 payslips for a job.');
    const type = checkFile(req.file, 'doc');
    const f = await saveFile(hr.id, 'payslips', req.file!, type);
    list.push({ url: f.url, fileName: f.fileName, uploadedAt: new Date().toISOString() });
    await prisma.hrJob.update({ where: { id: j.id }, data: { payslips: list as Prisma.InputJsonValue } });
    return ok(res, { done: true }, 'Payslip uploaded');
  })
);

router.delete(
  '/onboarding/jobs/:id/payslips/:index',
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const j = await prisma.hrJob.findFirst({ where: { id: req.params.id, hrId: hr.id } });
    if (!j) throw ApiError.notFound();
    const list = ((j.payslips as { url: string }[]) ?? []).slice();
    const [gone] = list.splice(Number(req.params.index), 1);
    if (!gone) throw ApiError.notFound();
    await prisma.hrJob.update({ where: { id: j.id }, data: { payslips: list as Prisma.InputJsonValue } });
    await removeFile(gone.url);
    return ok(res, { done: true }, 'Payslip removed');
  })
);

router.get(
  '/onboarding/jobs/:id/payslips/:index',
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const j = await prisma.hrJob.findFirst({ where: { id: req.params.id, hrId: hr.id } });
    const p = ((j?.payslips as { url: string; fileName: string }[]) ?? [])[Number(req.params.index)];
    if (!p) throw ApiError.notFound();
    return sendFile(req, res, p.url, p.fileName);
  })
);

/* ─── appointment letter ────────────────────────────────── */

router.get(
  '/letter',
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const letter = await prisma.hrLetter.findFirst({ where: { hrId: hr.id }, orderBy: { issuedAt: 'desc' } });
    if (!letter) return ok(res, { letter: null });
    const s = await getSettings();
    const ctx = await loadContext(hr);
    const snap = letter.snapshot as unknown as LetterData;
    return ok(res, {
      letter: {
        id: letter.id,
        issuedAt: letter.issuedAt,
        snapshot: snap,
        content: letterContent(snap, employerOf(s), ctx.inHm),
        signedName: letter.signedName,
        signedAt: letter.signedAt,
      },
      employer: { name: s.employerName, abn: s.abn, address: s.address, email: s.email },
    });
  })
);

router.post(
  '/letter/accept',
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const letter = await prisma.hrLetter.findFirst({ where: { hrId: hr.id }, orderBy: { issuedAt: 'desc' } });
    if (!letter) throw ApiError.notFound('Your appointment letter hasn’t been issued yet.');
    if (letter.signedAt) throw ApiError.badRequest('You’ve already accepted this letter.');
    if (req.body?.agree !== true) throw ApiError.badRequest('Tick the box to confirm you’ve read and accept the letter.');
    const snap = letter.snapshot as unknown as LetterData;
    const name = str(req.body?.name, 120);
    if (!sameName(name, snap.name)) throw ApiError.badRequest(`Type your name exactly as it appears on the letter: ${snap.name}.`);
    await prisma.hrLetter.update({ where: { id: letter.id }, data: { signedName: name, signedAt: new Date() } });
    notifySuperAdmins({ type: 'hr_letter', title: `${snap.name} accepted their appointment letter`, link: '/admin/team?tab=hr-letters' });
    return ok(res, { done: true }, 'Appointment accepted');
  })
);

/* ─── performance ───────────────────────────────────────── */

router.get(
  '/performance',
  asyncHandler(async (req, res) => {
    const hr = await me(req);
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

router.put(
  '/goals/:id',
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const g = await prisma.hrGoal.findFirst({ where: { id: req.params.id, hrId: hr.id } });
    if (!g) throw ApiError.notFound();
    const progress = Math.max(0, Math.min(100, Math.round(Number(req.body?.progress) / 10) * 10));
    await prisma.hrGoal.update({ where: { id: g.id }, data: { progress, progressNote: str(req.body?.note, 200) || null, progressAt: new Date() } });
    return ok(res, { done: true }, 'Goal progress updated');
  })
);

router.post(
  '/reviews/:id/ack',
  asyncHandler(async (req, res) => {
    const hr = await me(req);
    const r = await prisma.hrReview.findFirst({ where: { id: req.params.id, hrId: hr.id } });
    if (!r) throw ApiError.notFound();
    if (!r.acknowledgedAt) await prisma.hrReview.update({ where: { id: r.id }, data: { acknowledgedAt: new Date() } });
    return ok(res, { done: true }, 'Review acknowledged');
  })
);

export default router;
