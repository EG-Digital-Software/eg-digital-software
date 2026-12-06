import { randomUUID } from 'node:crypto';
import { Role } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { storage } from './storage/index.js';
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
