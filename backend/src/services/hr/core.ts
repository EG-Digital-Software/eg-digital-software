import crypto from 'node:crypto';
import path from 'node:path';
import type { Request, Response } from 'express';
import type { HrEmployee, Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { storage } from '../storage/index.js';
import { ApiError } from '../../utils/ApiError.js';
import { decryptSecret, encryptSecret } from '../../utils/secretBox.js';
import { countryOf } from '../../hr/countries.js';
import {
  autoAtt,
  attMonth,
  holidaysFor,
  rosterOf,
  type DayLog,
  type HolMap,
  type LeaveLike,
  type Roster,
} from '../../hr/rules.js';

/* ─── company HR settings (Setting row "hr") ───────────── */

export interface HrSettings {
  employerName: string;
  abn: string;
  email: string;
  address: string;
  phone: string;
  signatoryName: string;
  signatoryTitle: string;
  payrollContact: string;
  superFund: string;
  superRate: number;
  fortnightAnchor: string;
  defaultAward: string;
  defaultAuLocation: string;
}

export const HR_SETTING_DEFAULTS: HrSettings = {
  employerName: 'Eloma Group',
  abn: '76 693 175 012',
  email: 'people@elomagroup.org',
  address: 'Melbourne VIC 3000',
  phone: '',
  signatoryName: '',
  signatoryTitle: '',
  payrollContact: '',
  superFund: 'AustralianSuper',
  superRate: 12,
  fortnightAnchor: '2026-11-19',
  defaultAward: 'Clerks – Private Sector Award 2020, Level 3',
  defaultAuLocation: 'Melbourne office, with hybrid work by agreement',
};

export async function getSettings(): Promise<HrSettings> {
  const row = await prisma.setting.findUnique({ where: { key: 'hr' } });
  return { ...HR_SETTING_DEFAULTS, ...((row?.value as Partial<HrSettings>) ?? {}) };
}

export async function saveSettings(input: Partial<HrSettings>): Promise<HrSettings> {
  const next = { ...(await getSettings()), ...input };
  await prisma.setting.upsert({
    where: { key: 'hr' },
    create: { key: 'hr', value: next as unknown as Prisma.InputJsonValue },
    update: { value: next as unknown as Prisma.InputJsonValue },
  });
  return next;
}

export const employerOf = (s: HrSettings) => ({
  name: s.employerName,
  abn: s.abn,
  email: s.email,
  address: s.address,
  signatoryName: s.signatoryName,
  signatoryTitle: s.signatoryTitle ? `${s.signatoryTitle}, ${s.employerName}` : '',
});

/* ─── HR record ─────────────────────────────────────────── */

/** The HR record of a team member, created on first use (a new HR row only). */
export async function ensureHr(employeeId: string): Promise<HrEmployee> {
  const found = await prisma.hrEmployee.findUnique({ where: { employeeId } });
  if (found) return found;
  try {
    return await prisma.hrEmployee.create({ data: { employeeId } });
  } catch {
    const again = await prisma.hrEmployee.findUnique({ where: { employeeId } });
    if (again) return again;
    throw ApiError.internal('Could not open your HR record');
  }
}

export async function hrById(hrId: string) {
  const hr = await prisma.hrEmployee.findUnique({ where: { id: hrId } });
  if (!hr) throw ApiError.notFound('Employee not found');
  return hr;
}

/** Team member's account name (first + last). */
export async function nameOf(employeeId: string) {
  const u = await prisma.employeeUser.findUnique({
    where: { id: employeeId },
    select: { firstName: true, lastName: true, email: true, phone: true, avatarUrl: true, designation: true, isActive: true },
  });
  return u;
}

/** Legal name from onboarding, else the account name. */
export function displayName(onbData: unknown, user: { firstName: string; lastName: string } | null) {
  const p = ((onbData as { personal?: Record<string, string> })?.personal ?? {}) as Record<string, string>;
  const legal = [p.first, p.middle, p.last].filter(Boolean).join(' ').trim();
  return legal || (user ? `${user.firstName} ${user.lastName}`.trim() : 'Employee');
}

export const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));

/* ─── secure (bank + tax) ───────────────────────────────── */

export function readSecure(s: string | null | undefined): { bank?: Record<string, string>; tax?: Record<string, string> } {
  if (!s) return {};
  try {
    if (s.startsWith('plain:')) return JSON.parse(s.slice(6));
    const dec = decryptSecret(s);
    return dec ? JSON.parse(dec) : {};
  } catch {
    return {};
  }
}
export function writeSecure(v: object): string {
  const json = JSON.stringify(v);
  return encryptSecret(json) ?? `plain:${json}`;
}

/* ─── context for rules (holidays, roster, leave, marks, logs) ── */

export interface HrContext {
  hr: HrEmployee;
  country: string;
  tz: string | null;
  roster: Roster;
  hm: HolMap;
  inHm: HolMap;
  holidays: { date: string; name: string; substitute: boolean; builtIn: boolean }[];
  leaves: (LeaveLike & { id: string; hours: number; days: number })[];
  marks: Record<string, string>;
  logs: Record<string, DayLog>;
  compOff: { id: string; date: string; days: number; reason: string | null }[];
}

export async function loadContext(hr: HrEmployee): Promise<HrContext> {
  const [overrides, leaves, marks, logs, compOff] = await Promise.all([
    prisma.hrHoliday.findMany(),
    prisma.hrLeaveRequest.findMany({ where: { hrId: hr.id }, orderBy: { createdAt: 'desc' } }),
    prisma.hrAttendanceMark.findMany({ where: { hrId: hr.id } }),
    prisma.hrTimesheetDay.findMany({ where: { hrId: hr.id } }),
    prisma.hrCompOff.findMany({ where: { hrId: hr.id }, orderBy: { date: 'desc' } }),
  ]);
  const h = holidaysFor(hr.country, overrides);
  return {
    hr,
    country: hr.country,
    tz: countryOf(hr.country).tz,
    roster: rosterOf(hr.country, hr.roster),
    hm: h.map,
    inHm: holidaysFor('IN', overrides).map,
    holidays: h.list,
    leaves: leaves.map((l) => ({ ...l, hours: num(l.hours), days: num(l.days) })),
    marks: Object.fromEntries(marks.map((m) => [m.date, m.code])),
    logs: Object.fromEntries(logs.map((l) => [l.date, l])),
    compOff: compOff.map((c) => ({ id: c.id, date: c.date, days: num(c.days), reason: c.reason })),
  };
}

/** Effective codes for a month (HR marks over automatic codes). */
export function monthCodes(ctx: HrContext, ym: string, future = false) {
  const auto = autoAtt(ym, {
    country: ctx.country,
    roster: ctx.roster,
    hm: ctx.hm,
    join: ctx.hr.startDate,
    leaves: ctx.leaves,
    logs: ctx.logs,
    future,
  });
  const marks = Object.fromEntries(Object.entries(ctx.marks).filter(([d]) => d.startsWith(ym)));
  return { auto, marks, codes: attMonth(auto, marks) };
}

/* ─── files (private; served only through the API) ─────── */

const MB = 1024 * 1024;
const IMG = ['image/jpeg', 'image/png', 'image/webp'];
export const FILE_RULES = {
  doc: { types: [...IMG, 'application/pdf'], max: 20 * MB, msg: 'Upload a JPG, PNG, WEBP or PDF file up to 20 MB.' },
  photo: { types: IMG, max: 20 * MB, msg: 'Upload the photo as a JPG or PNG.' },
  pdf: { types: ['application/pdf'], max: 20 * MB, msg: 'Upload a PDF up to 20 MB.' },
  video: { types: ['video/mp4', 'video/webm'], max: 200 * MB, msg: 'Use MP4 or WebM up to 200 MB (convert .mov files to MP4 first).' },
} as const;

export function checkFile(file: Express.Multer.File | undefined, rule: keyof typeof FILE_RULES) {
  if (!file) throw ApiError.badRequest('Choose a file to upload.');
  const r = FILE_RULES[rule];
  let type = file.mimetype;
  if (rule === 'video' && !(r.types as readonly string[]).includes(type)) {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext === '.mp4') type = 'video/mp4';
    if (ext === '.webm') type = 'video/webm';
  }
  if (!(r.types as readonly string[]).includes(type)) throw ApiError.badRequest(r.msg);
  if (file.size > r.max) throw ApiError.badRequest(r.msg);
  return type;
}

export async function saveFile(hrId: string, folder: string, file: Express.Multer.File, type: string) {
  const ext = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 8);
  const key = `hr/${hrId}/${folder}/${crypto.randomUUID()}${ext}`;
  const url = await storage.save(key, file.buffer, type);
  return { url, fileName: file.originalname.slice(0, 200), contentType: type, size: file.size };
}

export async function removeFile(url: string | null | undefined) {
  if (url) await storage.remove(url).catch(() => undefined);
}

const typeByExt: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

/**
 * Stream a stored HR file to the signed-in viewer (inline, never as a
 * download), with Range support so videos can seek.
 */
export async function sendFile(req: Request, res: Response, url: string | null | undefined, fileName?: string | null, contentType?: string | null) {
  if (!url) throw ApiError.notFound('File not found');
  const buf = await storage.read(url);
  if (!buf) throw ApiError.notFound('File not found');
  const type = contentType || typeByExt[path.extname(url).toLowerCase()] || 'application/octet-stream';
  res.setHeader('Content-Type', type);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (fileName) res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(fileName)}`);
  res.setHeader('Accept-Ranges', 'bytes');
  const range = req.headers.range;
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    const start = m && m[1] ? Number(m[1]) : 0;
    const end = m && m[2] ? Math.min(Number(m[2]), buf.length - 1) : buf.length - 1;
    if (start >= buf.length || start > end) {
      res.status(416).setHeader('Content-Range', `bytes */${buf.length}`);
      return res.end();
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${buf.length}`);
    res.setHeader('Content-Length', String(end - start + 1));
    return res.end(buf.subarray(start, end + 1));
  }
  res.setHeader('Content-Length', String(buf.length));
  return res.end(buf);
}
