import type { HrDocument, HrEmployee, HrJob, HrOnboarding } from '@prisma/client';
import { countryOf, isCountry } from '../../hr/countries.js';
import { addDays, today } from '../../hr/rules.js';
import { readSecure } from './core.js';

/* ─── document requirements ─────────────────────────────── */

export interface DocReq {
  kind: string;
  title: string;
  hint: string;
  days?: number;
  image?: boolean;
}

export function docReq(country: string): DocReq[] {
  if (country === 'IN') {
    return [
      { kind: 'pan', title: 'PAN card', hint: 'A clear scan of your PAN card or e-PAN. HR checks it against the Income Tax e-filing portal’s Verify Your PAN service.' },
      { kind: 'aadhaar', title: 'Aadhaar card', hint: 'Upload a masked Aadhaar (only the last 4 digits showing) from the myAadhaar website or the Aadhaar app. It must include the Secure QR code so HR can verify it with UIDAI’s official QR reader.' },
      { kind: 'police', title: 'Police verification certificate', days: 15, hint: 'Get this from your local police station or your state police citizen portal. A police clearance certificate from Passport Seva is also accepted.' },
      { kind: 'passport', title: 'Passport', days: 45, hint: 'Scan the first and last pages (photo and address).' },
      { kind: 'photo', title: 'Photo', image: true, hint: 'A recent passport-size colour photo on a plain light background. We use it for your ID badge and records.' },
    ];
  }
  return [
    { kind: 'passport', title: country === 'AU' ? 'Passport or Australian driver licence' : 'Passport or national ID', hint: 'A clear photo or scan of the page with your photo.' },
    { kind: 'photo', title: 'Photo', image: true, hint: 'A recent passport-size colour photo on a plain light background. We use it for your ID badge and records.' },
  ];
}

export const BANKPROOF: DocReq = {
  kind: 'bankproof',
  title: 'Proof of account',
  hint: 'A cancelled cheque or a recent bank statement (from the last 3 months) showing your name, account number and bank. Cover any balances or transactions if you prefer.',
};
export const allDocReq = (c: string) => [...docReq(c), BANKPROOF];

export const docOk = (d: HrDocument | undefined) => {
  if (!d) return false;
  if (d.status === 'VERIFIED' || d.status === 'OVERRIDE') return true;
  if (d.status === 'FAILED' || !d.fileUrl) return false;
  if (d.kind === 'aadhaar') {
    const m = d.meta as { consent?: boolean; last4?: string };
    return !!m.consent && !!m.last4;
  }
  return true;
};

export const docDue = (r: DocReq, start: string | null) => (r.days && start ? addDays(start, r.days) : null);

export function overdueDocs(hr: HrEmployee, docs: HrDocument[]) {
  const t = today();
  return docReq(hr.country)
    .map((r) => ({ r, due: docDue(r, hr.startDate) }))
    .filter(({ r, due }) => due && t > due && !docOk(docs.find((d) => d.kind === r.kind)))
    .map(({ r, due }) => ({ kind: r.kind, title: r.title, due: due as string }));
}

/* ─── Aadhaar check digit (Verhoeff) ────────────────────── */

const VD = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6], [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1], [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4], [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const VP = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2], [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1], [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];
export function validAadhaar(n: string) {
  if (!/^[2-9]\d{11}$/.test(n)) return false;
  let c = 0;
  n.split('').reverse().forEach((ch, i) => (c = VD[c][VP[i % 8][Number(ch)]]));
  return c === 0;
}

/* ─── step validation ───────────────────────────────────── */

type Rec = Record<string, unknown>;
const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const digits = (v: unknown) => s(v).replace(/\D/g, '');
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const SWIFT = /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/;
const AU_STATES = ['VIC', 'NSW', 'QLD', 'SA', 'WA', 'TAS', 'ACT', 'NT'];

function missing(o: Rec, fields: [string, string][]) {
  const m = fields.filter(([k]) => !s(o[k])).map(([, l]) => l.toLowerCase());
  return m.length ? `Fill in: ${m.join(', ')}.` : null;
}

export function validatePersonal(p: Rec) {
  if (!isCountry(p.country)) return 'Choose the country you work in.';
  const au = p.country === 'AU';
  const miss = missing(p, [
    ['first', 'First name'],
    ['last', 'Last name'],
    ['dob', 'Date of birth'],
    ['email', 'Personal email address'],
    ['mobile', 'Phone number'],
    ['street', 'Street address'],
    ['suburb', au ? 'Suburb' : 'City or town'],
    [au ? 'state' : 'region', au ? 'State' : 'State, province or region'],
    ['postcode', au ? 'Postcode' : 'Postal code'],
  ]);
  if (miss) return miss;
  if (!EMAIL.test(s(p.email))) return 'Check your email address.';
  if (digits(p.mobile).length < 7) return 'Check your phone number. Include your country code, like +91.';
  if (au && !AU_STATES.includes(s(p.state))) return 'Choose your state.';
  if (au && !/^\d{4}$/.test(s(p.postcode))) return 'An Australian postcode has 4 digits.';
  return null;
}

export function validateEmergency(e: Rec) {
  const miss = missing(e, [['name', 'Contact’s name'], ['relation', 'Relationship to you'], ['phone', 'Contact’s phone']]);
  if (miss) return miss;
  if (digits(e.phone).length < 7) return 'Check your contact’s phone number.';
  return null;
}

export function validateBank(b: Rec, country: string) {
  const req: [string, string][] = [['acctName', 'Account holder’s name'], ['bankName', 'Bank name']];
  if (country === 'AU') req.push(['bsb', 'BSB'], ['acct', 'Account number']);
  else if (country === 'NZ') req.push(['nzAcct', 'Account number'], ['swift', 'SWIFT/BIC code']);
  else if (country === 'IN') req.push(['ifsc', 'IFSC'], ['acct', 'Account number'], ['swift', 'SWIFT/BIC code']);
  else if (country === 'UK') req.push(['iban', 'IBAN'], ['swift', 'SWIFT/BIC code']);
  else if (country === 'US') req.push(['routing', 'Routing number'], ['acct', 'Account number'], ['swift', 'SWIFT/BIC code']);
  else req.push(['acct', 'Account number or IBAN'], ['swift', 'SWIFT/BIC code']);
  req.push(['bankAddr', 'Bank branch street address'], ['bankCity', country === 'AU' ? 'Suburb' : 'City or town'], [country === 'AU' ? 'bankState' : 'bankRegion', 'State'], ['bankPostcode', 'Postcode']);
  const miss = missing(b, req);
  if (miss) return miss;
  if (country === 'AU') {
    if (digits(b.bsb).length !== 6) return 'A BSB has 6 digits.';
    if (!/^\d{5,10}$/.test(digits(b.acct))) return 'An account number has 5 to 10 digits.';
    if (!/^\d{4}$/.test(s(b.bankPostcode))) return 'The bank’s postcode has 4 digits.';
  }
  if (country === 'NZ' && !/^\d{15,16}$/.test(digits(b.nzAcct))) return 'A New Zealand account number has 15 or 16 digits.';
  if (country === 'IN') {
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(s(b.ifsc).toUpperCase())) return 'An IFSC has 11 characters, like SBIN0001234.';
    if (!/^\d{9,18}$/.test(digits(b.acct))) return 'An Indian account number has 9 to 18 digits.';
  }
  if (country === 'UK' && !/^GB\d{2}[A-Z]{4}\d{14}$/.test(s(b.iban).replace(/\s/g, '').toUpperCase())) return 'A UK IBAN has 22 characters and starts with GB.';
  if (country === 'US') {
    if (!/^\d{9}$/.test(digits(b.routing))) return 'An ABA routing number has 9 digits.';
    if (!/^\d{4,17}$/.test(digits(b.acct))) return 'A US account number has 4 to 17 digits.';
  }
  if (country !== 'AU' && !SWIFT.test(s(b.swift).replace(/\s/g, '').toUpperCase())) return 'A SWIFT/BIC code has 8 or 11 letters and numbers, like ANZBAU3M.';
  return null;
}

/** Tidy the bank answers before saving (formats, upper-case, country). */
export function normaliseBank(b: Rec, country: string) {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(b)) if (typeof v === 'string') out[k] = v.trim().slice(0, 120);
  if (out.bsb) {
    const d = out.bsb.replace(/\D/g, '');
    out.bsb = d.length === 6 ? `${d.slice(0, 3)}-${d.slice(3)}` : out.bsb;
  }
  for (const k of ['ifsc', 'swift', 'iban']) if (out[k]) out[k] = out[k].replace(/\s/g, '').toUpperCase();
  out.payCur = country === 'AU' ? 'AUD' : 'Local currency';
  out.country = country;
  return out;
}

export function validateTax(t: Rec, country: string) {
  if (country === 'AU') return t.done === true || t.done === 'true' ? null : 'Tick the box once you’ve submitted your TFN declaration through myGov.';
  const id = s(t.taxId).replace(/[\s-]/g, '').toUpperCase();
  const c = countryOf(country);
  if (!id) return `Fill in: your ${c.taxId.label.toLowerCase()}.`;
  if (!c.taxId.re.test(id)) return c.taxId.msg;
  if (t.residency !== 'non' && t.residency !== 'res') return 'Choose your Australian tax residency.';
  return null;
}

export function validateSuper(sp: Rec) {
  if (!['own', 'stapled', 'default'].includes(s(sp.choice))) return 'Choose where your super should go.';
  if (sp.choice === 'own' && (!s(sp.fund) || !s(sp.usi) || !s(sp.member))) return 'Add your fund name, USI and member number.';
  return null;
}

/* ─── jobs ──────────────────────────────────────────────── */

const ymNow = () => today().slice(0, 7);
export function validateJob(j: Rec) {
  const miss = missing(j, [
    ['company', 'Company or organisation'],
    ['title', 'Your job title'],
    ['fromYm', 'Start month'],
    ...(j.current ? [] : ([['toYm', 'End month']] as [string, string][])),
    ['location', 'City and country'],
    ['leaving', 'Reason for leaving'],
    ['ctcCur', 'Currency'],
    ['refName', 'Verification person’s name'],
    ['refRole', 'Their job title and relationship to you'],
    ['refPhone', 'Their phone'],
    ['refEmail', 'Their email'],
  ]);
  if (miss) return miss;
  if (!/^\d{4}-\d{2}$/.test(s(j.fromYm)) || (!j.current && !/^\d{4}-\d{2}$/.test(s(j.toYm)))) return 'Choose the start and end months.';
  if (s(j.fromYm) > ymNow() || (!j.current && s(j.toYm) > ymNow())) return 'Dates can’t be in the future.';
  if (!j.current && s(j.toYm) < s(j.fromYm)) return 'The end month must be after the start month.';
  const ctc = Number(j.ctc);
  const gross = Number(j.gross);
  if (!Number.isFinite(ctc) || !Number.isFinite(gross) || ctc <= 0 || gross <= 0) return 'Enter CTC and gross salary as numbers.';
  if (gross * 12 > ctc * 1.05) return 'Gross monthly salary × 12 is more than the CTC. Check both amounts.';
  if (digits(j.refPhone).length < 7) return 'Check the verification person’s phone number.';
  if (!EMAIL.test(s(j.refEmail))) return 'Check the verification person’s email address.';
  if (s(j.website) && !/^https:\/\/[^\s"'<>]+$/.test(normaliseUrl(s(j.website)))) return 'Check the company website address.';
  return null;
}
export const normaliseUrl = (u: string) => (u && !/^https?:\/\//i.test(u) ? `https://${u}` : u.replace(/^http:\/\//i, 'https://'));

/** Most recent job first (current jobs count as ending in the future). */
export const sortJobs = <T extends { toYm: string | null; current: boolean; fromYm: string }>(jobs: T[]) =>
  [...jobs].sort((a, b) => (b.current ? '9999-12' : b.toYm || '').localeCompare(a.current ? '9999-12' : a.toYm || '') || b.fromYm.localeCompare(a.fromYm));

export function jobOk(j: HrJob, latest: boolean) {
  if (j.status === 'VERIFIED' || j.status === 'OVERRIDE') return true;
  if (j.status === 'FAILED') return false;
  const slips = (j.payslips as unknown[]) ?? [];
  return !latest || slips.length >= 3;
}

/* ─── steps & progress ──────────────────────────────────── */

export const stepsFor = (country: string) =>
  ['personal', 'emergency', 'bank', 'tax', ...(country === 'AU' ? ['super'] : []), 'ident', 'experience'];

export const STEP_TITLE: Record<string, string> = {
  personal: 'Personal details',
  emergency: 'Emergency contact',
  bank: 'Bank account',
  tax: 'Tax details',
  super: 'Superannuation',
  ident: 'Identity documents',
  experience: 'Work experience',
};

export function stepStatus(hr: HrEmployee, onb: HrOnboarding | null, docs: HrDocument[], jobs: HrJob[]) {
  const data = (onb?.data ?? {}) as Rec;
  const sec = readSecure(onb?.secure);
  const steps = (onb?.steps ?? {}) as Record<string, { savedAt?: string; draft?: boolean }>;
  const c = hr.country;
  const ex = (data.experience ?? {}) as Rec;
  const sorted = sortJobs(jobs);
  const done: Record<string, boolean> = {
    personal: !validatePersonal((data.personal ?? {}) as Rec) && ((data.personal as Rec)?.country === c),
    emergency: !validateEmergency((data.emergency ?? {}) as Rec),
    bank: !!sec.bank && sec.bank.country === c && !validateBank(sec.bank, c) && docOk(docs.find((d) => d.kind === 'bankproof')),
    tax: !!sec.tax && (c === 'AU' || sec.tax.country === c) && !validateTax(sec.tax, c),
    super: !validateSuper((data.super ?? {}) as Rec),
    ident: docReq(c).every((r) => docOk(docs.find((d) => d.kind === r.kind))),
    experience: !!ex.fresher || (sorted.length > 0 && !!ex.consent && sorted.every((j, i) => jobOk(j, i === 0))),
  };
  const keys = stepsFor(c);
  const verified = (hr.stepsVerified ?? {}) as Record<string, { at: string }>;
  const list = keys.map((k) => {
    const man = verified[k];
    const savedAt = steps[k]?.savedAt;
    let ver: { ok: boolean; changed?: boolean; auto?: boolean; at?: string; why?: string } | null = null;
    const autoVer =
      k === 'ident'
        ? docReq(c).every((r) => ['VERIFIED', 'OVERRIDE'].includes(docs.find((d) => d.kind === r.kind)?.status ?? ''))
        : k === 'experience'
          ? !ex.fresher && jobs.length > 0 && jobs.every((j) => ['VERIFIED', 'OVERRIDE'].includes(j.status))
          : false;
    if (k === 'bank' && man && !['VERIFIED', 'OVERRIDE'].includes(docs.find((d) => d.kind === 'bankproof')?.status ?? '')) {
      ver = { ok: false, why: 'Proof of account not verified', at: man.at };
    } else if (man) {
      const changed = !!savedAt && savedAt > man.at;
      ver = { ok: !changed, changed, at: man.at };
    } else if (autoVer) ver = { ok: true, auto: true };
    return { key: k, title: STEP_TITLE[k], done: !!done[k], draft: !!steps[k]?.draft, savedAt: savedAt ?? null, verified: ver };
  });
  const doneCount = list.filter((x) => x.done).length;
  return { steps: list, progress: Math.round((doneCount / keys.length) * 100), verifiedCount: list.filter((x) => x.verified?.ok).length };
}

/** Every verifiable item of a person: documents with a file/decision, and job references. */
export function verifyItems(hr: HrEmployee, onb: HrOnboarding | null, docs: HrDocument[], jobs: HrJob[]) {
  const ex = ((onb?.data as Rec)?.experience ?? {}) as Rec;
  const reqs = allDocReq(hr.country);
  const items: { type: 'doc' | 'job'; id: string; title: string; status: string; step: string; doc?: HrDocument; job?: HrJob; consent?: boolean }[] = [];
  for (const r of reqs) {
    const d = docs.find((x) => x.kind === r.kind);
    if (d && (d.fileUrl || d.status !== 'PENDING')) items.push({ type: 'doc', id: d.id, title: r.title, status: d.status, step: r.kind === 'bankproof' ? 'bank' : 'ident', doc: d });
  }
  if (!ex.fresher) for (const j of jobs) items.push({ type: 'job', id: j.id, title: `Reference check · ${j.company}`, status: j.status, step: 'experience', job: j, consent: !!ex.consent });
  return items;
}
