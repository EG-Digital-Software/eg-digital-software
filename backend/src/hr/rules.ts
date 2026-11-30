/**
 * HR rules — pure functions shared by the employee and admin HR APIs:
 * dates (Melbourne), rosters, attendance codes, leave balances (AU hours,
 * IN SL/PL/CO days), payslip calculation (AU/other fortnightly, IN monthly),
 * appointment-letter content and performance metrics.
 *
 * Dates are ISO "YYYY-MM-DD" strings; weekday maths is done in UTC.
 */
import { countryOf } from './countries.js';

export const TZ = 'Australia/Melbourne';

/* ─── dates ─────────────────────────────────────────────── */

export const pad = (n: number) => String(n).padStart(2, '0');
export const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
export const parse = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
export const fmt = (dt: Date) => dt.toISOString().slice(0, 10);
export const addDays = (s: string, n: number) => {
  const d = parse(s);
  d.setUTCDate(d.getUTCDate() + n);
  return fmt(d);
};
export const dow = (s: string) => parse(s).getUTCDay();
export const diffDays = (a: string, b: string) => Math.round((parse(b).getTime() - parse(a).getTime()) / 864e5);
export const daysInMonth = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};
export const nextYm = (ym: string, n = 1) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
};
export const monthDays = (ym: string) => {
  const out: string[] = [];
  for (let i = 1; i <= daysInMonth(ym); i++) out.push(`${ym}-${pad(i)}`);
  return out;
};

/** Date (and parts) in a time zone. */
export function zoneParts(tz: string, d = new Date()) {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const o: Record<string, string> = {};
  p.forEach((x) => (o[x.type] = x.value));
  return { date: `${o.year}-${o.month}-${o.day}`, h: Number(o.hour) % 24, min: Number(o.minute) };
}
export const today = () => zoneParts(TZ).date;
export const localDate = (tz: string | null, at: Date) => zoneParts(tz || TZ, at).date;
export const localMinutes = (tz: string | null, at: Date) => {
  const p = zoneParts(tz || TZ, at);
  return p.h * 60 + p.min;
};
export const toMin = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};
export const round2 = (n: number) => Math.round(n * 100) / 100;

/* ─── holidays ──────────────────────────────────────────── */

export type HolMap = Record<string, string>;
export interface HolidayRow {
  country: string;
  date: string;
  name: string;
  substitute: boolean;
  removed: boolean;
}

/** Built-in calendar plus HR's additions, minus the ones HR hid. */
export function holidaysFor(country: string, overrides: HolidayRow[]) {
  const c = countryOf(country);
  const mine = overrides.filter((o) => o.country === c.code);
  const hidden = new Set(mine.filter((o) => o.removed).map((o) => `${o.date}|${o.name}`));
  const list = c.hols
    .map(([date, name, sub]) => ({ date, name, substitute: !!sub, builtIn: true }))
    .filter((h) => !hidden.has(`${h.date}|${h.name}`));
  for (const o of mine) {
    if (o.removed) continue;
    if (!list.some((h) => h.date === o.date && h.name === o.name)) {
      list.push({ date: o.date, name: o.name, substitute: o.substitute, builtIn: false });
    }
  }
  list.sort((a, b) => a.date.localeCompare(b.date));
  const map: HolMap = {};
  for (const h of list) map[h.date] = map[h.date] ? `${map[h.date]} · ${h.name}` : h.name;
  return { list, map };
}

/* ─── roster ────────────────────────────────────────────── */

export interface RosterDay {
  start: string;
  end: string;
  location: string;
  breakMin: number;
}
export type Roster = Record<string, RosterDay>;

/** Defaults until HR sets a person's own roster (weekday 1 = Monday). */
export function defaultRoster(country: string): Roster {
  if (country === 'IN') {
    const d = { start: '09:00', end: '19:00', location: 'Remote · India', breakMin: 60 };
    return { 1: d, 2: d, 3: d, 4: d, 5: d };
  }
  if (country === 'AU') {
    return {
      1: { start: '08:30', end: '17:00', location: 'Melbourne office', breakMin: 30 },
      2: { start: '08:30', end: '17:00', location: 'Melbourne office', breakMin: 30 },
      3: { start: '09:00', end: '17:30', location: 'Remote', breakMin: 30 },
      4: { start: '08:30', end: '17:00', location: 'Melbourne office', breakMin: 30 },
      5: { start: '08:30', end: '15:30', location: 'Melbourne office', breakMin: 30 },
    };
  }
  const d = { start: '09:00', end: '17:30', location: `Remote · ${countryOf(country).name}`, breakMin: 30 };
  return { 1: d, 2: d, 3: d, 4: d, 5: d };
}

export const rosterOf = (country: string, roster: unknown): Roster =>
  roster && typeof roster === 'object' && Object.keys(roster as object).length ? (roster as Roster) : defaultRoster(country);

export const shiftHours = (r: RosterDay) => Math.max(0, (toMin(r.end) - toMin(r.start) - (r.breakMin || 0)) / 60);

/** Working day for this person: rostered and not a public holiday. */
export const isWorkDay = (d: string, roster: Roster, hm: HolMap) => !!roster[String(dow(d))] && !hm[d];

export function workDaysIn(a: string, b: string, roster: Roster, hm: HolMap) {
  const out: string[] = [];
  for (let d = a; d <= b; d = addDays(d, 1)) if (isWorkDay(d, roster, hm)) out.push(d);
  return out;
}

export function leaveHours(a: string, b: string, roster: Roster, hm: HolMap) {
  let h = 0;
  for (let d = a; d <= b; d = addDays(d, 1)) {
    const r = roster[String(dow(d))];
    if (r && !hm[d]) h += shiftHours(r);
  }
  return round2(h);
}

/* ─── attendance ────────────────────────────────────────── */

/** code → [label, pay factor, tone] */
export const ATT: Record<string, [string, number, string]> = {
  P: ['Present', 1, ''],
  L: ['Late', 1, ''],
  HD: ['Half day', 1, 'amber'],
  SL: ['Sick leave', 1, 'amber'],
  PL: ['Planned leave', 1, 'amber'],
  CO: ['Comp off', 1, 'amber'],
  WO: ['Week off', 1, 'grey'],
  PH: ['Public holiday', 1, 'grey'],
  DP: ['Double pay', 2, 'violet'],
  UPL: ['Half day without pay', 0.5, 'red'],
  LWP: ['Leave without pay', 0, 'red'],
  NCNS: ['No call no show', 0, 'red'],
};
export const ATT_ORDER = ['P', 'L', 'HD', 'SL', 'PL', 'CO', 'WO', 'PH', 'DP', 'UPL', 'LWP', 'NCNS'];

/** India full day: 9 hours logged out of a 10-hour span. */
export const IN_WORK_MS = 9 * 3600e3;

export interface LeaveLike {
  type: string;
  start: string;
  end: string;
  status: string;
  certUrl?: string | null;
  days?: number;
}
export interface DayLog {
  date: string;
  inAt: Date;
  outAt: Date;
  breakMs: number;
}

export const isSLType = (t: string) => t.startsWith('Personal') || t === 'Sick leave';
export const isPLType = (t: string) => t === 'Annual leave';
export const isCOType = (t: string) => t === 'Compassionate leave' || t === 'Comp off';
export const leaveCode = (t: string) => (t === 'Unpaid leave' ? 'LWP' : isSLType(t) ? 'SL' : isCOType(t) ? 'CO' : 'PL');
export const countsAsUsed = (s: string) => s === 'Approved' || s === 'Pending';

export const workedMs = (l: DayLog) => l.outAt.getTime() - l.inAt.getTime() - l.breakMs;

/**
 * Codes worked out from the roster, holidays, approved leave and (India) the
 * time clock — used for every day HR hasn't marked.
 */
export function autoAtt(
  ym: string,
  o: { country: string; roster: Roster; hm: HolMap; join: string | null; leaves: LeaveLike[]; logs: Record<string, DayLog>; future?: boolean }
) {
  const t = today();
  const out: Record<string, string> = {};
  const approved = o.leaves.filter((l) => l.status === 'Approved');
  for (const d of monthDays(ym)) {
    if ((o.join && d < o.join) || (!o.future && d > t)) out[d] = '';
    else if (!o.roster[String(dow(d))]) out[d] = 'WO';
    else if (o.hm[d]) out[d] = 'PH';
    else {
      const lv = approved.find((l) => d >= l.start && d <= l.end);
      if (lv) out[d] = leaveCode(lv.type);
      else if (o.country === 'IN' && o.logs[d]) out[d] = workedMs(o.logs[d]) >= IN_WORK_MS ? 'P' : 'HD';
      else out[d] = 'P';
    }
  }
  return out;
}

/** HR marks win; other days use the automatic code. */
export function attMonth(auto: Record<string, string>, marks: Record<string, string>) {
  const out: Record<string, string> = {};
  for (const d of Object.keys(auto)) out[d] = marks[d] || auto[d];
  return out;
}

export function attTotals(codes: Record<string, string>) {
  const t = { paid: 0, lop: 0, dp: 0, counts: {} as Record<string, number> };
  for (const c of Object.values(codes)) {
    if (!c || !ATT[c]) continue;
    t.counts[c] = (t.counts[c] || 0) + 1;
    const pay = ATT[c][1];
    t.paid += pay;
    if (pay < 1) t.lop += 1 - pay;
    if (pay > 1) t.dp += pay - 1;
  }
  return t;
}

/** Runs of `code` on consecutive working days (weekends/holidays/WO/PH don't break a run). */
export function codeRuns(marked: Record<string, string>, code: string, roster: Roster, hm: HolMap, minLen: number) {
  const days = Object.keys(marked).sort();
  const runs: string[][] = [];
  let cur: string[] = [];
  let last: string | null = null;
  for (const d of days) {
    const c = marked[d];
    if (c === 'WO' || c === 'PH') continue;
    if (c === code) {
      let contiguous = !!last;
      if (last) for (let x = addDays(last, 1); x < d; x = addDays(x, 1)) if (isWorkDay(x, roster, hm)) contiguous = false;
      if (!contiguous) {
        if (cur.length >= minLen) runs.push(cur);
        cur = [];
      }
      cur.push(d);
      last = d;
    } else {
      if (cur.length >= minLen) runs.push(cur);
      cur = [];
      last = null;
    }
  }
  if (cur.length >= minLen) runs.push(cur);
  return runs;
}

/* ─── leave balances ────────────────────────────────────── */

export const fyStartIN = (t = today()) => {
  const y = Number(t.slice(0, 4));
  return t.slice(5) >= '04-01' ? `${y}-04-01` : `${y - 1}-04-01`;
};
export const fyEndIN = (t = today()) => `${Number(fyStartIN(t).slice(0, 4)) + 1}-03-31`;
export const fyStartAU = (t = today()) => {
  const y = Number(t.slice(0, 4));
  return t.slice(5) >= '07-01' ? `${y}-07-01` : `${y - 1}-07-01`;
};

/** Days used of one leave kind: marked days ∪ working days of approved/pending requests. */
export function usedDays(
  marked: Record<string, string>,
  reqs: LeaveLike[],
  code: string,
  typeFn: (t: string) => boolean,
  roster: Roster,
  hm: HolMap,
  from: string,
  to: string
) {
  const set = new Set<string>();
  for (const [d, c] of Object.entries(marked)) if (c === code && d >= from && d <= to) set.add(d);
  for (const r of reqs) {
    if (!countsAsUsed(r.status) || !typeFn(r.type)) continue;
    for (const d of workDaysIn(r.start > from ? r.start : from, r.end < to ? r.end : to, roster, hm)) {
      if (marked[d] && marked[d] !== code) continue;
      set.add(d);
    }
  }
  return set.size;
}

export function slCredits(join: string | null) {
  const fs = fyStartIN();
  let ym = (join && join > fs ? join : fs).slice(0, 7);
  const cur = today().slice(0, 7);
  let n = 0;
  while (ym <= cur) {
    n++;
    ym = nextYm(ym);
  }
  return n;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthName = (m: number) => MONTHS[m - 1];
export const niceDate = (s: string) => {
  const d = parse(s);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCFullYear()}`;
};
export const longDate = (s: string) => {
  const d = parse(s);
  const wd = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getUTCDay()];
  return `${wd}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};

/** India leave balances (days). */
export function inBalances(o: {
  join: string | null;
  marked: Record<string, string>;
  reqs: LeaveLike[];
  roster: Roster;
  hm: HolMap;
  compOff: { days: number }[];
}) {
  const t = today();
  const slUsed = usedDays(o.marked, o.reqs, 'SL', isSLType, o.roster, o.hm, fyStartIN(), fyEndIN());
  const slCr = slCredits(o.join);
  // PL: after one year of service; (13 - anniversary month) in the anniversary year, then 12 every January.
  let plCredit = 0;
  let plNote = 'Ask HR to set your start date.';
  let plFrom: string | null = null;
  if (o.join) {
    const ann = `${Number(o.join.slice(0, 4)) + 1}${o.join.slice(4)}`;
    plFrom = ann;
    const annM = Number(ann.slice(5, 7));
    const annY = Number(ann.slice(0, 4));
    const y = Number(t.slice(0, 4));
    if (t < ann) {
      const n = 13 - annM;
      plNote = `PL starts after 1 year of service. On ${niceDate(ann)}, ${n} PL ${n === 1 ? 'is' : 'are'} given in advance (1 for each month from ${monthName(annM)} to December), then 12 PL every January.`;
    } else if (y === annY) {
      plCredit = 13 - annM;
      plNote = `${plCredit} PL given in advance for ${monthName(annM)} to December ${y}`;
    } else {
      plCredit = 12;
      plNote = `12 PL given in advance for ${y}`;
    }
  }
  const y = t.slice(0, 4);
  const plUsed = usedDays(o.marked, o.reqs, 'PL', isPLType, o.roster, o.hm, `${y}-01-01`, `${y}-12-31`);
  const coEarned = o.compOff.reduce((a, c) => a + Number(c.days), 0);
  const coUsed = usedDays(o.marked, o.reqs, 'CO', isCOType, o.roster, o.hm, '0000-01-01', '9999-12-31');
  return {
    sl: { credit: slCr, used: slUsed, bal: Math.max(0, slCr - slUsed), over: Math.max(0, slUsed - slCr) },
    pl: { credit: plCredit, used: plUsed, bal: Math.max(0, plCredit - plUsed), over: Math.max(0, plUsed - plCredit), note: plNote, from: plFrom, eligible: !!plFrom && t >= plFrom },
    co: { earned: coEarned, used: coUsed, bal: Math.max(0, coEarned - coUsed), over: Math.max(0, coUsed - coEarned) },
  };
}

/**
 * AU (and other fortnightly countries) leave in hours: opening balance plus
 * accrual since the start date (NES: 4 weeks annual = 152 h, 10 days personal =
 * 76 h a year for 38 h/week, pro rata), minus approved leave taken. Available
 * also takes pending requests off.
 */
export function auBalances(o: {
  join: string | null;
  hoursPerWeek: number;
  openingAl: number;
  openingPl: number;
  casual: boolean;
  reqs: { type: string; status: string; hours: number }[];
}) {
  const weeks = o.join && !o.casual ? Math.max(0, diffDays(o.join, today()) / 7) : 0;
  const factor = o.hoursPerWeek / 38;
  const alAcc = round2(weeks * factor * (152 / 52));
  const plAcc = round2(weeks * factor * (76 / 52));
  const sum = (fn: (t: string) => boolean, st: string) =>
    o.reqs.filter((r) => fn(r.type) && r.status === st).reduce((a, r) => a + Number(r.hours), 0);
  const alTaken = sum(isPLType, 'Approved');
  const plTaken = sum(isSLType, 'Approved');
  const al = round2(o.openingAl + alAcc - alTaken);
  const pl = round2(o.openingPl + plAcc - plTaken);
  return {
    al: { balance: al, available: round2(al - sum(isPLType, 'Pending')), accrued: alAcc, taken: alTaken },
    pl: { balance: pl, available: round2(pl - sum(isSLType, 'Pending')), accrued: plAcc, taken: plTaken },
  };
}

/* ─── pay ───────────────────────────────────────────────── */

/** India pay date: 2nd working day (Mon–Fri, not an India holiday) of the next month. */
export function secondWorkingDayAfter(ym: string, inHm: HolMap) {
  let d = `${nextYm(ym)}-01`;
  let c = 0;
  for (let i = 0; i < 40; i++) {
    const w = dow(d);
    if (w > 0 && w < 6 && !inHm[d] && ++c === 2) return d;
    d = addDays(d, 1);
  }
  return d;
}

/** Fortnightly pay dates (Thursdays) on or before `upTo`, newest first. */
export function fortnightPayDates(anchor: string, upTo: string, count: number) {
  let d = upTo;
  while (dow(d) !== dow(anchor)) d = addDays(d, -1);
  const off = ((diffDays(anchor, d) % 14) + 14) % 14;
  if (off) d = addDays(d, -off);
  const out: string[] = [];
  for (let i = 0; i < count; i++) out.push(addDays(d, -14 * i));
  return out;
}
/** Pay period (Mon–Sun) paid on a fortnightly pay date. */
export const fortnightPeriod = (payDate: string) => ({ from: addDays(payDate, -17), to: addDays(payDate, -4) });

export interface FnPayInput {
  payDate: string;
  rate: number;
  hoursPerWeek: number;
  taxRate: number;
  superRate: number;
  roster: Roster;
  hm: HolMap;
  join: string | null;
  leaves: LeaveLike[];
  isAU: boolean;
}

/** Automatic fortnightly payslip (AUD). */
export function fortnightPayslip(o: FnPayInput) {
  const { from, to } = fortnightPeriod(o.payDate);
  const start = o.join && o.join > from ? o.join : from;
  const wd = start > to ? [] : workDaysIn(start, to, o.roster, o.hm);
  const unpaidSet = new Set<string>();
  for (const l of o.leaves) {
    if (l.status !== 'Approved' || l.type !== 'Unpaid leave') continue;
    for (const d of wd) if (d >= l.start && d <= l.end) unpaidSet.add(d);
  }
  const dayH = o.hoursPerWeek / 5;
  const hrs = Math.max(0, round2((wd.length - unpaidSet.size) * dayH));
  const ordCap = o.hoursPerWeek * 2;
  const ord = Math.min(hrs, ordCap);
  const ot = Math.max(hrs - ordCap, 0);
  const gross = round2(ord * o.rate + ot * o.rate * 1.5);
  const tax = round2((gross * o.taxRate) / 100);
  const sup = o.isAU ? round2((gross * o.superRate) / 100) : 0;
  return {
    periodKey: `F:${o.payDate}`,
    payDate: o.payDate,
    periodFrom: from,
    periodTo: to,
    currency: 'AUD',
    gross,
    tax,
    super: sup,
    deductions: 0,
    net: round2(gross - tax),
    data: {
      kind: 'fortnight',
      workingDays: wd.length,
      unpaidDays: unpaidSet.size,
      daysWorked: wd.length - unpaidSet.size,
      hours: hrs,
      ordHours: ord,
      otHours: ot,
      rate: o.rate,
      superRate: o.isAU ? o.superRate : 0,
      taxRate: o.taxRate,
      alAccrued: o.isAU ? round2((ord / 76) * (152 / 26)) : 0,
      plAccrued: o.isAU ? round2((ord / 76) * (76 / 26)) : 0,
    },
  };
}

/** Automatic India monthly payslip (INR): monthly ÷ days in month × paid days. */
export function monthlyPayslip(o: { ym: string; monthly: number; join: string | null; codes: Record<string, string>; inHm: HolMap; marked: boolean }) {
  const dim = daysInMonth(o.ym);
  const first = `${o.ym}-01`;
  const preJoin = o.join && o.join > first ? Math.min(dim, diffDays(first, o.join)) : 0;
  const t = attTotals(o.codes);
  const gross = Math.round((o.monthly * t.paid) / dim);
  const payDate = secondWorkingDayAfter(o.ym, o.inHm);
  return {
    periodKey: `M:${o.ym}`,
    payDate,
    periodFrom: first,
    periodTo: `${o.ym}-${pad(dim)}`,
    currency: 'INR',
    gross,
    tax: 0,
    super: 0,
    deductions: 0,
    net: gross,
    data: {
      kind: 'month',
      monthly: o.monthly,
      dim,
      paidDays: t.paid,
      lopDays: t.lop,
      dpDays: t.dp,
      preJoin,
      counts: t.counts,
      lopAmt: Math.round((o.monthly * t.lop) / dim),
      dpAmt: Math.round((o.monthly * t.dp) / dim),
      preAmt: Math.round((o.monthly * preJoin) / dim),
      marked: o.marked,
      upcoming: payDate > today(),
    },
  };
}

/* ─── appointment letter ────────────────────────────────── */

export interface LetterData {
  name: string;
  position: string;
  type: string;
  start: string;
  rate: number;
  monthly: number;
  hours: number;
  manager: string;
  probation: string;
  award: string;
  location: string;
  country: string;
  empId?: string | null;
}
export interface Employer {
  name: string;
  abn: string;
  email: string;
  address: string;
  signatoryName: string;
  signatoryTitle: string;
}

const audM = (au: boolean, n: number) =>
  (au ? '$' : 'A$') + n.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const inr = (n: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(n);

/** Rows and paragraphs of the letter of appointment (prototype wording). */
export function letterContent(L: LetterData, emp: Employer, inHm: HolMap) {
  const cc = L.country || 'AU';
  const au = cc === 'AU';
  const cn = countryOf(cc).name;
  const casual = L.type === 'Casual';
  const yearly = L.rate * L.hours * 52;
  const m = (n: number) => audM(au, n);
  const first = (L.name || '').trim().split(/\s+/)[0] || 'there';
  const rows: [string, string][] = [];
  if (L.empId) rows.push(['Employee ID', L.empId]);
  rows.push(['Position', L.position], ['Employment type', L.type], ['Start date', L.start ? longDate(L.start) : '—'], ['Country of work', au ? 'Australia' : cn]);
  rows.push(['Hours', casual ? 'As rostered, with a minimum engagement of 3 hours' : `${L.hours} hours a week, Monday to Friday${au ? '' : ', in your local time'}`]);
  const inMonthly = cc === 'IN' && L.monthly > 0;
  if (inMonthly) {
    rows.push(['Pay', `${inr(L.monthly)} gross a month (${inr(L.monthly * 12)} a year), paid monthly in Indian rupees by international transfer from Australia`]);
    if (L.start) {
      const sym = L.start.slice(0, 7);
      const firstPay = secondWorkingDayAfter(sym, inHm);
      const dim = daysInMonth(sym);
      rows.push(['Pay date', `Each month’s salary is paid in arrears on the 2nd working day of the following month. Pay for ${monthName(Number(sym.slice(5)))} ${sym.slice(0, 4)} is paid on ${longDate(firstPay)}.`]);
      rows.push(['Part months', `For a month you don’t work in full, you’re paid for the calendar days you work: monthly pay ÷ days in that month × days worked. In a ${dim}-day month that’s ${inr(Math.round(L.monthly / dim))} a day.`]);
      const day = Number(L.start.slice(8));
      if (day > 1) {
        const n = dim - day + 1;
        rows.push(['First month’s pay', `${inr(Math.round((L.monthly * n) / dim))} for ${n} of ${dim} days (${niceDate(L.start).replace(/ \d{4}$/, '')} to ${niceDate(addDays(L.start, n - 1))}), paid on ${longDate(firstPay)}`]);
      }
    }
  } else if (au) {
    rows.push(['Pay', casual ? `${m(L.rate)} an hour, including 25% casual loading, paid fortnightly` : `${m(L.rate)} an hour (${m(yearly)} a year at ${L.hours} hours a week), paid fortnightly`]);
  } else {
    rows.push(['Pay', `${m(L.rate)} an hour${casual ? '' : ` (${m(yearly)} a year at ${L.hours} hours a week)`}, paid fortnightly in your local currency by international transfer from Australia`]);
  }
  if (au) {
    rows.push(['Superannuation', '12% of ordinary time earnings, paid to the fund you choose']);
    if (L.award) rows.push(['Award', L.award]);
  } else {
    rows.push(['Tax and social security', `No tax is deducted from your pay. You’re responsible for paying tax and social security on your income as required by the laws of ${cn}.`]);
    rows.push(['Governing law', `The laws of ${cn}, including any minimum employment standards that apply there`]);
  }
  if (L.manager) rows.push(['Reports to', L.manager]);
  if (L.location) rows.push(['Location', L.location]);
  const prob = L.probation && L.probation !== 'None' && !casual;
  if (prob) rows.push(['Probation', L.probation]);

  const paras: string[] = [];
  if (au) {
    paras.push(
      casual
        ? 'As a casual employee you receive a casual loading instead of paid annual leave and paid personal/carer’s leave. You are entitled to unpaid carer’s leave, compassionate leave and the other entitlements in the National Employment Standards.'
        : `You are entitled to leave under the National Employment Standards, including four weeks’ paid annual leave and 10 days’ paid personal/carer’s leave each year${L.type.startsWith('Part') ? ', worked out pro rata on your hours' : ''}.`
    );
    if (prob) paras.push(`Your first ${L.probation} is a probation period. During it, either of us can end your employment with one week’s notice.`);
    paras.push('Notice of termination is as set out in the National Employment Standards and the award.');
  } else {
    paras.push(`You are entitled to paid annual leave, sick leave and public holidays as required by the laws of ${cn}, and as set out in ${emp.name}’s leave policy. Your public holidays are those of ${cn}, not Australia.`);
    if (prob) paras.push(`Your first ${L.probation} is a probation period. During it, either of us can end your employment with the shortest notice the law in ${cn} allows.`);
    paras.push(`Notice of termination is as required by the laws of ${cn}.`);
    paras.push(
      inMonthly
        ? `${emp.name} pays your salary in Indian rupees from Australia on the 2nd working day of the following month. Your bank may charge a fee to receive it.`
        : `${emp.name} pays you from Australia in your local currency. Your pay is set in Australian dollars and converted at the exchange rate on the payment date, so the amount you receive can vary slightly. Your bank may charge a fee to receive it.`
    );
  }
  paras.push('You must keep confidential any customer, business and personal information you see in your role, during and after your employment, and follow our privacy policy.');
  paras.push(`You agree to follow ${emp.name}’s workplace policies as they change from time to time. The policies do not form part of your contract.`);
  paras.push(au ? 'We have given you the Fair Work Information Statement with this letter. If anything here is unclear, please talk to us before you sign.' : 'If anything here is unclear, please talk to us before you sign.');

  return {
    first,
    intro: `We’re pleased to offer you employment with ${emp.name} as ${L.position}. This letter sets out the main terms of your employment.`,
    rows,
    paras,
    closing: ['We look forward to working with you.', 'Yours sincerely,', emp.signatoryName, emp.signatoryTitle].filter(Boolean),
  };
}

/* ─── performance ───────────────────────────────────────── */

export function perfMetrics(o: {
  ym: string;
  country: string;
  tz: string | null;
  roster: Roster;
  hm: HolMap;
  join: string | null;
  codes: Record<string, string>;
  logs: DayLog[];
  tasks: { due: string | null; doneAt: Date | null }[];
}) {
  const t = today();
  const days = monthDays(o.ym).filter((d) => d <= t && (!o.join || d >= o.join));
  const work = days.filter((d) => isWorkDay(d, o.roster, o.hm));
  const cnt = attTotals(Object.fromEntries(Object.entries(o.codes).filter(([d]) => days.includes(d)))).counts;
  const absent = (cnt.LWP || 0) + (cnt.NCNS || 0) + 0.5 * (cnt.UPL || 0);
  const attRate = work.length ? Math.max(0, Math.round(((work.length - absent) / work.length) * 100)) : null;
  const logs = o.logs.filter((l) => l.date.startsWith(o.ym));
  const startMin = (d: string) => {
    const r = o.roster[String(dow(d))];
    return r ? toMin(r.start) : 9 * 60;
  };
  const target = (d: string) => {
    const r = o.roster[String(dow(d))];
    return (r ? shiftHours(r) : 7.6) * 3600e3;
  };
  const onTime = logs.filter((l) => localMinutes(o.tz, l.inAt) <= startMin(l.date) + 15).length;
  const full = logs.filter((l) => workedMs(l) >= (o.country === 'IN' ? IN_WORK_MS : target(l.date))).length;
  const due = o.tasks.filter((x) => x.due && x.due.startsWith(o.ym) && (x.due <= t || x.doneAt));
  const dueOnTime = due.filter((x) => x.doneAt && localDate(TZ, x.doneAt) <= (x.due as string)).length;
  return {
    attendance: { rate: attRate, workDays: work.length, lop: (cnt.LWP || 0) + (cnt.NCNS || 0) + 0.5 * (cnt.UPL || 0), ncns: cnt.NCNS || 0 },
    fullDays: { rate: logs.length ? Math.round((full / logs.length) * 100) : null, full, logs: logs.length, halfDays: cnt.HD || 0 },
    punctuality: { rate: logs.length ? Math.round((onTime / logs.length) * 100) : null, onTime, logs: logs.length },
    tasks: { rate: due.length ? Math.round((dueOnTime / due.length) * 100) : null, onTime: dueOnTime, due: due.length },
  };
}
