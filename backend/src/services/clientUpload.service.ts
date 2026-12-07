import { createHmac, randomUUID } from 'node:crypto';
import type { Response } from 'express';
import jwt from 'jsonwebtoken';
import { Zip, ZipPassThrough, strToU8 } from 'fflate';
import { Role } from '@prisma/client';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { isDemoContext, prisma, runInDemo } from '../config/prisma.js';
import { attachmentDisposition, storage } from './storage/index.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Upload tab (Admin + Team portals): files of any type and size stored against
 * a client. Staff-only — nothing here is ever exposed to the client portal.
 * Every team member can upload to every client; only admins can delete.
 */

export type UploadActor = { id: string; type: Role; name: string };

/** A file the browser already uploaded straight to storage. */
export type DirectUploadRef = { url: string; fileName: string; size: number; contentType?: string };
/** A file sent through the API (local dev, where storage can't take direct uploads). */
export type MultipartFile = { originalname: string; buffer: Buffer; mimetype: string; size: number };

const prefixOf = (customerId: string) => `client-uploads/${customerId}/`;
const safeName = (name: string) => name.replace(/[^\w.-]+/g, '_').slice(0, 180) || 'file';
const displayName = (c: { clientId: string; companyName: string | null; tradingAs: string | null }) =>
  c.tradingAs?.trim() || c.companyName?.trim() || c.clientId;

async function ensureCustomer(customerId: string) {
  const c = await prisma.customer.findUnique({ where: { id: customerId }, select: { id: true } });
  if (!c) throw ApiError.notFound('Client not found');
}

type Row = {
  id: string;
  fileName: string;
  url: string;
  size: bigint;
  contentType: string | null;
  uploadedById: string;
  uploadedByType: Role;
  uploadedByName: string;
  createdAt: Date;
};

// BigInt can't go through JSON — sizes up to 2^53 bytes are exact as a number.
const toDto = (r: Row) => ({ ...r, size: Number(r.size) });

export async function listCustomers() {
  const rows = await prisma.customer.findMany({
    select: {
      id: true,
      clientId: true,
      companyName: true,
      tradingAs: true,
      status: true,
      _count: { select: { staffUploads: true } },
    },
    orderBy: { companyName: 'asc' },
  });
  return rows
    .map((c) => ({ id: c.id, clientId: c.clientId, name: displayName(c), status: c.status, files: c._count.staffUploads }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function listFiles(customerId: string) {
  await ensureCustomer(customerId);
  const rows = await prisma.clientUpload.findMany({ where: { customerId }, orderBy: { createdAt: 'desc' } });
  return rows.map(toDto);
}

/**
 * Write-only URL the browser uploads one file to directly, so any size works
 * (nothing streams through the API). `direct: false` = storage can't (local dev).
 */
export async function createUploadUrl(customerId: string, fileName: string) {
  await ensureCustomer(customerId);
  const key = `${prefixOf(customerId)}${randomUUID()}/${safeName(fileName)}`;
  const target = await storage.createDirectUpload(key);
  return target ? { direct: true as const, ...target } : { direct: false as const };
}

export async function addFile(customerId: string, actor: UploadActor, file: DirectUploadRef | MultipartFile) {
  await ensureCustomer(customerId);
  let stored: { fileName: string; url: string; size: number; contentType: string | null };
  if ('buffer' in file) {
    const key = `${prefixOf(customerId)}${randomUUID()}/${safeName(file.originalname)}`;
    const url = await storage.save(key, file.buffer, file.mimetype);
    stored = { fileName: file.originalname, url, size: file.size, contentType: file.mimetype || null };
  } else {
    // Confirm it really landed in this client's upload folder (and finish it if only the last step was lost).
    const stat = await storage.statUpload(file.url, prefixOf(customerId), { contentType: file.contentType, size: file.size });
    if (!stat) throw ApiError.badRequest(`Upload of "${file.fileName}" is not a valid file for this client — please upload it again`);
    if ('error' in stat) throw ApiError.badRequest(`Upload of "${file.fileName}" did not complete: ${stat.error}. Please upload it again`);
    stored = { fileName: file.fileName, url: file.url, size: stat.size, contentType: file.contentType || null };
  }
  const row = await prisma.clientUpload.create({
    data: {
      customerId,
      fileName: stored.fileName.slice(0, 255),
      url: stored.url,
      size: BigInt(stored.size),
      contentType: stored.contentType,
      uploadedById: actor.id,
      uploadedByType: actor.type,
      uploadedByName: actor.name,
    },
  });
  return toDto(row);
}

/** Admin-only: remove one uploaded file (record + stored bytes). */
export async function deleteFile(customerId: string, fileId: string) {
  const row = await prisma.clientUpload.findFirst({ where: { id: fileId, customerId } });
  if (!row) throw ApiError.notFound('File not found');
  await prisma.clientUpload.delete({ where: { id: row.id } });
  await storage.remove(row.url).catch(() => undefined);
  return { id: row.id };
}

/* ------------------------------------------------------------------ */
/* ZIP download (all files of a client, or a selection)                */
/* ------------------------------------------------------------------ */

// fflate writes classic ZIP (no ZIP64), so one archive must stay under 4 GB.
const ZIP_MAX_BYTES = 3_900_000_000;
// Own key, derived from the JWT secret, so a ZIP ticket can never pass as a login token.
const zipKey = () => createHmac('sha256', env.JWT_SECRET).update('client-upload-zip').digest();
type ZipClaims = { cid: string; ids?: string[]; demo?: boolean };

const fmtGb = (n: number) => `${(n / 1_000_000_000).toFixed(1)} GB`;

/**
 * Check the files and hand back a short-lived ticket for the ZIP download.
 * The browser then posts the ticket as a normal form, so the archive streams
 * straight to disk (any number of files, nothing held in browser memory).
 */
export async function createZipTicket(customerId: string, fileIds?: string[]) {
  await ensureCustomer(customerId);
  const ids = fileIds ? [...new Set(fileIds)] : undefined;
  const rows = await prisma.clientUpload.findMany({
    where: { customerId, ...(ids ? { id: { in: ids } } : {}) },
    select: { id: true, size: true },
  });
  if (rows.length === 0) throw ApiError.badRequest('There are no files to download');
  if (ids && rows.length !== ids.length) {
    throw ApiError.badRequest('Some of the selected files no longer exist — refresh the page and try again');
  }
  const size = rows.reduce((n, r) => n + Number(r.size), 0);
  if (size > ZIP_MAX_BYTES) {
    throw ApiError.badRequest(
      `These files add up to ${fmtGb(size)} — one ZIP can hold up to ${fmtGb(ZIP_MAX_BYTES)}. Select fewer files and download them in parts.`
    );
  }
  const claims: ZipClaims = { cid: customerId, ...(ids ? { ids } : {}), ...(isDemoContext() ? { demo: true } : {}) };
  const ticket = jwt.sign(claims, zipKey(), { expiresIn: '5m' });
  return { ticket, files: rows.length, size };
}

/** "photo.jpg" twice in one ZIP → "photo.jpg", "photo (2).jpg". */
function zipEntryName(fileName: string, used: Set<string>) {
  // eslint-disable-next-line no-control-regex -- strip control characters from names inside the ZIP
  const clean = fileName.replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').trim() || 'file';
  const dot = clean.lastIndexOf('.');
  const [base, ext] = dot > 0 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, ''];
  let name = clean;
  for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base} (${i})${ext}`;
  used.add(name.toLowerCase());
  return name;
}

/** Verify a ZIP ticket. Null when it is missing, expired or forged. */
export function readZipTicket(ticket: string): ZipClaims | null {
  try {
    const c = jwt.verify(ticket, zipKey()) as ZipClaims;
    return typeof c.cid === 'string' ? c : null;
  } catch {
    return null;
  }
}

/** Stream the ZIP for a verified ticket. Files are stored as-is (no recompression). */
export function streamZip(claims: ZipClaims, res: Response): Promise<void> {
  const run = () => writeZip(claims, res);
  return claims.demo ? runInDemo(run) : run();
}

async function writeZip({ cid, ids }: ZipClaims, res: Response) {
  const customer = await prisma.customer.findUnique({
    where: { id: cid },
    select: { clientId: true, companyName: true, tradingAs: true },
  });
  const rows = customer
    ? await prisma.clientUpload.findMany({
        where: { customerId: cid, ...(ids ? { id: { in: ids } } : {}) },
        orderBy: { createdAt: 'desc' },
      })
    : [];
  if (!customer || rows.length === 0) {
    res.status(204).end(); // nothing to send — keeps the user on the page
    return;
  }

  const zipName = `${safeName(displayName(customer))}-files.zip`;
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', attachmentDisposition(zipName));
  res.setHeader('Cache-Control', 'no-store');

  const gone = () => res.destroyed || res.writableEnded;
  const drained = () =>
    new Promise<void>((resolve) => {
      const done = () => {
        res.off('drain', done);
        res.off('close', done);
        resolve();
      };
      res.on('drain', done);
      res.on('close', done);
    });

  const zip = new Zip((err, chunk, final) => {
    if (gone()) return;
    if (err) {
      res.destroy(err);
      return;
    }
    res.write(chunk);
    if (final) res.end();
  });

  const used = new Set<string>();
  const missing: string[] = [];
  try {
    for (const row of rows) {
      if (gone()) return; // the user cancelled the download
      const stream = await storage.openRead(row.url);
      if (!stream) {
        missing.push(row.fileName);
        continue;
      }
      const entry = new ZipPassThrough(zipEntryName(row.fileName, used));
      entry.mtime = row.createdAt;
      zip.add(entry);
      try {
        for await (const chunk of stream) {
          entry.push(chunk as Uint8Array);
          if (res.writableNeedDrain) await drained();
          if (gone()) return;
        }
      } finally {
        stream.destroy();
      }
      entry.push(new Uint8Array(0), true);
    }
    if (missing.length) {
      const note = new ZipPassThrough(zipEntryName('MISSING FILES.txt', used));
      zip.add(note);
      note.push(strToU8(`These files could not be found in storage:\r\n\r\n${missing.join('\r\n')}\r\n`), true);
    }
    zip.end();
  } catch (err) {
    // Headers are already sent, so the only honest signal is a broken download.
    logger.error({ err, customerId: cid }, 'Client files ZIP failed mid-stream');
    if (!gone()) res.destroy(err as Error);
  }
}
