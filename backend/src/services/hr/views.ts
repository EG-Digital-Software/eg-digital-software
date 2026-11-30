import type { HrEmployee } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import {
  addDays,
  auBalances,
  codeRuns,
  fortnightPayDates,
  fortnightPayslip,
  inBalances,
  isSLType,
  monthlyPayslip,
  nextYm,
  niceDate,
  today,
  workDaysIn,
  type LeaveLike,
} from '../../hr/rules.js';
import { getSettings, monthCodes, num, type HrContext, type HrSettings } from './core.js';

/** Every HR mark plus automatic codes for the months that have marks (for runs and SL use). */
export function allMarked(ctx: HrContext) {
  const months = new Set<string>([today().slice(0, 7), ...Object.keys(ctx.marks).map((d) => d.slice(0, 7))]);
  const out: Record<string, string> = {};
  for (const ym of months) Object.assign(out, monthCodes(ctx, ym).codes);
  return Object.fromEntries(Object.entries(out).filter(([, c]) => c));
}

export function balances(ctx: HrContext) {
  if (ctx.country === 'IN') {
    return {
      kind: 'IN' as const,
      ...inBalances({ join: ctx.hr.startDate, marked: ctx.marks, reqs: ctx.leaves, roster: ctx.roster, hm: ctx.hm, compOff: ctx.compOff }),
    };
  }
  return {
    kind: 'AU' as const,
    ...auBalances({
      join: ctx.hr.startDate,
      hoursPerWeek: num(ctx.hr.hoursPerWeek) || 38,
      openingAl: num(ctx.hr.openingAl),
      openingPl: num(ctx.hr.openingPl),
      casual: ctx.hr.employmentType === 'Casual',
      reqs: ctx.leaves,
    }),
  };
}

const runText = (run: string[]) =>
  run.length === 1 ? niceDate(run[0]) : `${niceDate(run[0]).replace(/ \d{4}$/, '')} – ${niceDate(run[run.length - 1])}`;

/** SL runs (2+ working days) not covered by an SL request with a certificate. */
export function slRunsNoCert(ctx: HrContext, marked: Record<string, string>) {
  const runs = codeRuns(marked, 'SL', ctx.roster, ctx.hm, 2);
  const certReqs = ctx.leaves.filter((l) => isSLType(l.type) && l.certUrl && !['Cancelled', 'Declined', 'Cancelled by HR', 'Replaced'].includes(l.status));
  return runs.filter((run) => !run.every((d) => certReqs.some((r) => d >= r.start && d <= r.end)));
}

/** Policy flags shown on attendance (employee or HR wording). */
export function policyFlags(ctx: HrContext, forHr: boolean) {
  const marked = allMarked(ctx);
  const flags: { tone: 'red' | 'amber'; text: string; certRun?: string[] }[] = [];
  for (const run of codeRuns(marked, 'NCNS', ctx.roster, ctx.hm, 3)) {
    flags.push({
      tone: 'red',
      text: `No call, no show on ${run.length} consecutive working days (${runText(run)}). Under Eloma Group policy this leads to termination. ${forHr ? 'Follow your termination process and keep a record before acting.' : 'Contact HR today.'}`,
    });
  }
  if (ctx.country === 'IN') {
    const b = inBalances({ join: ctx.hr.startDate, marked: ctx.marks, reqs: ctx.leaves, roster: ctx.roster, hm: ctx.hm, compOff: ctx.compOff });
    if (b.sl.over > 0) {
      flags.push({
        tone: 'amber',
        text: forHr
          ? `Sick leave is ${b.sl.over} day${b.sl.over === 1 ? '' : 's'} over the balance. Only ${b.sl.credit} SL day${b.sl.credit === 1 ? ' has' : 's have'} been earned this year. Mark the extra days as PL or LWP.`
          : `Sick leave is ${b.sl.over} day${b.sl.over === 1 ? '' : 's'} over the balance. Extra days may be changed to planned leave or leave without pay.`,
      });
    }
    for (const run of slRunsNoCert(ctx, marked)) {
      flags.push({ tone: 'amber', text: `Medical certificate needed for ${run.length} days of sick leave (${runText(run)}).`, certRun: [run[0], run[run.length - 1]] });
    }
  }
  return flags;
}

export const ncnsRuns = (ctx: HrContext) => codeRuns(allMarked(ctx), 'NCNS', ctx.roster, ctx.hm, 3);

export function serializeLeave(l: HrContext['leaves'][number], ctx: HrContext) {
  return {
    id: l.id,
    type: l.type,
    start: l.start,
    end: l.end,
    hours: l.hours,
    days: l.days || workDaysIn(l.start, l.end, ctx.roster, ctx.hm).length,
    note: (l as unknown as { note: string | null }).note ?? null,
    hasCert: !!l.certUrl,
    certName: (l as unknown as { certName: string | null }).certName ?? null,
    status: l.status,
    reason: (l as unknown as { reason: string | null }).reason ?? null,
    prevReason: (l as unknown as { prevReason: string | null }).prevReason ?? null,
    resubmitOfId: (l as unknown as { resubmitOfId: string | null }).resubmitOfId ?? null,
    createdAt: (l as unknown as { createdAt: Date }).createdAt,
  };
}

/* ─── payslips ──────────────────────────────────────────── */

export type AutoSlip = ReturnType<typeof fortnightPayslip> | ReturnType<typeof monthlyPayslip>;

/** Automatic payslips for the recent periods (newest first), including the upcoming one. */
export function autoPayslips(ctx: HrContext, s: HrSettings, count = 8): AutoSlip[] {
  const hr = ctx.hr;
  const join = hr.startDate;
  if (ctx.country === 'IN') {
    const monthly = num(hr.monthlyGross);
    const out: AutoSlip[] = [];
    let ym = today().slice(0, 7);
    for (let i = 0; i < count; i++) {
      if (join && `${ym}-31` < join) break;
      const { codes, marks } = monthCodes(ctx, ym, true);
      out.push(monthlyPayslip({ ym, monthly, join, codes, inHm: ctx.inHm, marked: Object.keys(marks).length > 0 }));
      ym = nextYm(ym, -1);
    }
    return out;
  }
  const rate = num(hr.hourlyRate);
  const dates = fortnightPayDates(s.fortnightAnchor, addDays(today(), 14), count);
  return dates
    .filter((d) => !join || addDays(d, -4) >= join)
    .map((payDate) =>
      fortnightPayslip({
        payDate,
        rate,
        hoursPerWeek: num(hr.hoursPerWeek) || 38,
        taxRate: num(hr.taxRate),
        superRate: s.superRate,
        roster: ctx.roster,
        hm: ctx.hm,
        join,
        leaves: ctx.leaves as LeaveLike[],
        isAU: ctx.country === 'AU',
      })
    );
}

export function serializeSlip(p: {
  id?: string;
  periodKey: string;
  payDate: string;
  periodFrom: string;
  periodTo: string;
  currency: string;
  gross: unknown;
  tax: unknown;
  super: unknown;
  deductions: unknown;
  net: unknown;
  data: unknown;
  source?: string;
  status?: string;
  fileName?: string | null;
  fileUrl?: string | null;
  publishedAt?: Date | null;
}) {
  return {
    id: p.id ?? null,
    periodKey: p.periodKey,
    payDate: p.payDate,
    periodFrom: p.periodFrom,
    periodTo: p.periodTo,
    currency: p.currency,
    gross: num(p.gross),
    tax: num(p.tax),
    super: num(p.super),
    deductions: num(p.deductions),
    net: num(p.net),
    data: p.data ?? {},
    source: p.source ?? 'AUTO',
    status: p.status ?? 'ESTIMATE',
    hasFile: !!p.fileUrl,
    fileName: p.fileName ?? null,
    publishedAt: p.publishedAt ?? null,
  };
}

/** What the employee sees: published payslips, plus estimates for periods HR hasn't published (automatic pay only). */
export async function employeePayslips(ctx: HrContext) {
  const s = await getSettings();
  const published = await prisma.hrPayslip.findMany({ where: { hrId: ctx.hr.id, status: 'PUBLISHED' }, orderBy: { payDate: 'desc' } });
  const list = published.map(serializeSlip);
  if (ctx.hr.payMode === 'AUTO') {
    const have = new Set(published.map((p) => p.periodKey));
    const t = today();
    for (const a of autoPayslips(ctx, s, 3)) {
      if (have.has(a.periodKey)) continue;
      // Past periods appear only once HR publishes them; the current/next one shows as an estimate.
      if (a.payDate < t) continue;
      list.push(serializeSlip(a));
    }
  }
  list.sort((a, b) => b.payDate.localeCompare(a.payDate));
  return { slips: list, settings: { superFund: s.superFund, superRate: s.superRate, payrollContact: s.payrollContact } };
}

/** Next payday and last net pay for Home. */
export async function paydayInfo(ctx: HrContext) {
  const { slips } = await employeePayslips(ctx);
  const t = today();
  const s = await getSettings();
  const auto = autoPayslips(ctx, s, 3).filter((a) => a.payDate >= t).sort((a, b) => a.payDate.localeCompare(b.payDate));
  const next = auto[0]?.payDate ?? null;
  const last = slips.find((x) => x.status === 'PUBLISHED' && x.payDate <= t) ?? null;
  return { next, last: last ? { net: last.net, currency: last.currency, payDate: last.payDate } : null };
}

/** Effective HR info for display. */
export function profileOf(hr: HrEmployee) {
  return {
    hrId: hr.id,
    empId: hr.empId,
    status: hr.status,
    statusDate: hr.statusDate,
    country: hr.country,
    position: hr.position,
    employmentType: hr.employmentType,
    startDate: hr.startDate,
    manager: hr.manager,
    hoursPerWeek: num(hr.hoursPerWeek),
    payMode: hr.payMode,
  };
}
