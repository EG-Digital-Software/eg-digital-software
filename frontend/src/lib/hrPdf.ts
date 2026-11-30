import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { EmployerInfo, LetterContent, LetterSnapshot, Payslip } from '@/api/hr';
import { long, longNoDay, money, monthLabel, range, today } from './hrFormat';

/** Helvetica only covers WinAnsi — swap the characters it can't draw. */
const clean = (s: string) =>
  String(s)
    .replace(/₹/g, 'INR ')
    .replace(/÷/g, '/')
    .replace(/×/g, 'x')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/·/g, '-')
    .replace(/…/g, '...')
    .replace(/✓/g, '')
    .replace(new RegExp('[^\\x20-\\x7E\\n\\xA0-\\xFF]', 'g'), '');

const BRAND = rgb(0.11, 0.56, 0.42);
const INK = rgb(0.07, 0.1, 0.14);
const MUTED = rgb(0.36, 0.41, 0.45);

class Writer {
  doc!: PDFDocument;
  page!: PDFPage;
  font!: PDFFont;
  bold!: PDFFont;
  y = 0;
  readonly W = 595.28;
  readonly H = 841.89;
  readonly M = 50;
  constructor(private employer: EmployerInfo) {}

  async init() {
    this.doc = await PDFDocument.create();
    this.font = await this.doc.embedFont(StandardFonts.Helvetica);
    this.bold = await this.doc.embedFont(StandardFonts.HelveticaBold);
    this.newPage();
    return this;
  }

  newPage() {
    this.page = this.doc.addPage([this.W, this.H]);
    this.y = this.H - this.M;
    this.page.drawText(clean(this.employer.name.toUpperCase()), { x: this.M, y: this.y, size: 14, font: this.bold, color: INK });
    this.y -= 14;
    this.page.drawText(clean([this.employer.address, this.employer.abn ? `ABN ${this.employer.abn}` : '', this.employer.email].filter(Boolean).join('  -  ')), {
      x: this.M,
      y: this.y,
      size: 8.5,
      font: this.font,
      color: MUTED,
    });
    this.y -= 10;
    this.page.drawLine({ start: { x: this.M, y: this.y }, end: { x: this.W - this.M, y: this.y }, thickness: 1.5, color: BRAND });
    this.y -= 22;
    const foot = clean(`${this.employer.name}${this.employer.abn ? ` - ABN ${this.employer.abn}` : ''} - ${this.employer.address} - ${this.employer.email}    Generated ${longNoDay(today())}`);
    this.page.drawText(foot, { x: this.M, y: 28, size: 7.5, font: this.font, color: MUTED });
  }

  ensure(h: number) {
    if (this.y - h < 50) this.newPage();
  }

  lines(text: string, size: number, font: PDFFont, width: number) {
    const out: string[] = [];
    for (const para of clean(text).split('\n')) {
      let line = '';
      for (const w of para.split(/\s+/)) {
        const t = line ? `${line} ${w}` : w;
        if (font.widthOfTextAtSize(t, size) > width && line) {
          out.push(line);
          line = w;
        } else line = t;
      }
      out.push(line);
    }
    return out;
  }

  text(t: string, o: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; gap?: number; x?: number; width?: number } = {}) {
    const size = o.size ?? 10;
    const font = o.bold ? this.bold : this.font;
    const x = o.x ?? this.M;
    const width = o.width ?? this.W - this.M - x;
    for (const l of this.lines(t, size, font, width)) {
      this.ensure(size + 4);
      this.page.drawText(l, { x, y: this.y, size, font, color: o.color ?? INK });
      this.y -= size + 4;
    }
    this.y -= o.gap ?? 6;
  }

  kv(rows: [string, string][], labelW = 150) {
    for (const [k, v] of rows) {
      const ls = this.lines(v, 9.5, this.font, this.W - this.M * 2 - labelW);
      this.ensure(ls.length * 13 + 4);
      this.page.drawText(clean(k), { x: this.M, y: this.y, size: 9.5, font: this.bold, color: MUTED });
      for (const l of ls) {
        this.page.drawText(l, { x: this.M + labelW, y: this.y, size: 9.5, font: this.font, color: INK });
        this.y -= 13;
      }
      this.y -= 4;
    }
    this.y -= 6;
  }

  table(rows: [string, string][], boldLast = false) {
    rows.forEach(([k, v], i) => {
      this.ensure(18);
      const b = boldLast && i === rows.length - 1;
      this.page.drawText(clean(k), { x: this.M, y: this.y, size: 9.5, font: b ? this.bold : this.font, color: INK });
      const vt = clean(v);
      const w = (b ? this.bold : this.font).widthOfTextAtSize(vt, 9.5);
      this.page.drawText(vt, { x: this.W - this.M - w, y: this.y, size: 9.5, font: b ? this.bold : this.font, color: INK });
      this.y -= 6;
      this.page.drawLine({ start: { x: this.M, y: this.y }, end: { x: this.W - this.M, y: this.y }, thickness: 0.4, color: rgb(0.88, 0.9, 0.91) });
      this.y -= 12;
    });
    this.y -= 6;
  }

  async save(name: string) {
    const bytes = await this.doc.save();
    const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
}

/** Download the appointment letter (signed or blank acceptance). */
export async function letterPdf(c: LetterContent, L: LetterSnapshot, employer: EmployerInfo, issuedAt: string, signed?: { name: string; at: string } | null) {
  const w = await new Writer(employer).init();
  w.text(`${longNoDay(issuedAt.slice(0, 10))}   -   Private and confidential`, { size: 9, color: MUTED, gap: 10 });
  w.text(`Dear ${c.first},`, { gap: 8 });
  w.text('Letter of appointment', { size: 15, bold: true, gap: 8 });
  w.text(c.intro, { gap: 10 });
  w.kv(c.rows);
  for (const p of c.paras) w.text(p, { gap: 8 });
  w.y -= 4;
  for (const l of c.closing) w.text(l, { gap: 2 });
  w.y -= 14;
  w.text('Acceptance', { size: 12, bold: true, gap: 6 });
  if (signed) {
    w.text(`I accept this offer of employment on the terms above.\n\nSigned: ${signed.name}\nDate: ${new Date(signed.at).toLocaleString('en-AU', { timeZone: 'Australia/Melbourne' })} (signed electronically)`);
  } else {
    w.text('I accept this offer of employment on the terms above.\n\nSigned: ______________________________\n\nName: ______________________________     Date: ______________');
  }
  await w.save(`${employer.name.replace(/\s+/g, '-')}-appointment-${(L.name || 'letter').trim().replace(/\s+/g, '-')}.pdf`);
}

export interface SlipPerson {
  name: string;
  empId: string | null;
  position: string | null;
  employmentType: string;
  country: string;
  countryName: string;
}

/** Download a payslip PDF (fortnightly AUD or India monthly). */
export async function payslipPdf(p: Payslip, who: SlipPerson, employer: EmployerInfo, payTo: string, extra: { superFund: string; payrollContact: string }) {
  const w = await new Writer(employer).init();
  const d = p.data as Record<string, number | string | boolean | Record<string, number> | undefined>;
  const isIN = p.currency === 'INR';
  const m = (n: number) => money(n, p.currency, who.country);
  const estimate = p.status === 'ESTIMATE';
  w.text(`Payslip${estimate ? '   (ESTIMATE)' : ''}`, { size: 16, bold: true, gap: 2 });
  w.text(isIN ? monthLabel(p.periodFrom.slice(0, 7)) : `Pay period ${range(p.periodFrom, p.periodTo)}`, { size: 10, color: MUTED, gap: 12 });
  w.kv([
    ['Employee', who.name],
    ['Employee ID', who.empId || 'Not assigned'],
    ['Position', who.position || '—'],
    ['Employment type', who.employmentType],
    ['Work location', who.country === 'AU' ? 'Australia' : who.countryName],
    ['Pay period', range(p.periodFrom, p.periodTo)],
    ['Pay date', long(p.payDate)],
    ['Currency', isIN ? 'Indian rupees (INR)' : p.currency],
    ['Paid into', payTo],
  ]);
  w.text('Earnings', { size: 12, bold: true, gap: 4 });
  const earn: [string, string][] = [];
  if (d.kind === 'month') {
    earn.push(['Monthly gross salary', m(Number(d.monthly))]);
    if (Number(d.preJoin)) earn.push([`Less ${d.preJoin} day(s) before joining`, `-${m(Number(d.preAmt))}`]);
    if (Number(d.lopDays)) earn.push([`Less ${d.lopDays} LOP day(s)`, `-${m(Number(d.lopAmt))}`]);
    if (Number(d.dpDays)) earn.push([`Plus ${d.dpDays} double-pay day(s)`, `+${m(Number(d.dpAmt))}`]);
    earn.push([`Gross for ${d.paidDays} of ${d.dim} days`, m(p.gross)]);
  } else if (d.kind === 'fortnight') {
    earn.push([`Ordinary hours ${d.ordHours} x ${m(Number(d.rate))}`, m(Number(d.ordHours) * Number(d.rate))]);
    if (Number(d.otHours)) earn.push([`Overtime ${d.otHours} x ${m(Number(d.rate) * 1.5)} (150%)`, m(Number(d.otHours) * Number(d.rate) * 1.5)]);
    earn.push(['Gross pay', m(p.gross)]);
  } else earn.push(['Gross pay', m(p.gross)]);
  w.table(earn, true);
  w.text('Deductions', { size: 12, bold: true, gap: 4 });
  w.table(
    [
      [who.country === 'AU' ? 'PAYG tax withheld' : 'Tax withheld', m(p.tax)],
      ...(p.deductions ? ([['Other deductions', m(p.deductions)]] as [string, string][]) : []),
      ['Net pay', m(p.net)],
    ],
    true
  );
  if (p.super) w.table([[`Superannuation (employer contribution${extra.superFund ? ` to ${extra.superFund}` : ''})`, m(p.super)]]);
  if (d.kind === 'fortnight' && who.country === 'AU') w.table([['Annual leave accrued', `${d.alAccrued} h`], ['Personal/carer’s leave accrued', `${d.plAccrued} h`]]);
  if (d.kind === 'month' && d.counts && typeof d.counts === 'object') {
    w.text('Attendance', { size: 12, bold: true, gap: 4 });
    w.table([['Days in month', String(d.dim)], ...Object.entries(d.counts as Record<string, number>).map(([k, v]) => [k, String(v)] as [string, string]), ['Paid days', String(d.paidDays)]]);
  }
  if (typeof d.note === 'string' && d.note) w.text(d.note, { size: 9, color: MUTED });
  const contact = extra.payrollContact ? ` Questions? Contact ${extra.payrollContact}.` : '';
  w.text(
    isIN
      ? `Pay is worked out as monthly gross / days in the month x paid days. Paid in Indian rupees by international transfer from ${employer.name}, Australia, on the 2nd working day of the following month. You're responsible for paying tax and social security on this income as required by the laws of India.${estimate ? ' This is an estimate: the month isn’t finished, so the figures may change.' : ''}${contact}`
      : who.country === 'AU'
        ? `This payslip is issued under the Fair Work Act 2009.${contact}`
        : `Amounts are in Australian dollars (AUD). Your net pay is converted to your local currency before it's sent by international transfer from ${employer.name}, Australia.${contact}`,
    { size: 8.5, color: MUTED }
  );
  await w.save(`${employer.name.replace(/\s+/g, '-')}-payslip-${isIN ? p.periodFrom.slice(0, 7) : p.payDate}.pdf`);
}
