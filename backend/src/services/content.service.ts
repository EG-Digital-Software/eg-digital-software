import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { logger } from '../config/logger.js';
import { ApiError } from '../utils/ApiError.js';
import { notify } from './notification.service.js';
import * as meta from './social/meta.service.js';
import * as publish from './social/meta.publish.js';
import * as tiktok from './social/tiktok.service.js';
import * as linkedin from './social/linkedin.service.js';
import * as youtube from './social/youtube.service.js';
import * as google from './social/google.service.js';
import * as extra from './social/platforms.sync.js';
import { ConnectionError } from './social/oauth2.js';
import type { Actor } from './social/social.service.js';

/**
 * Content Calendar (a task tab, switched on per task by the admin/team).
 *
 * The team plans posts — a design from the task's attachments plus caption,
 * hashtags and an optional first comment — on a monthly calendar. A post goes
 * to the client for approval; only an approved post can be scheduled. At its
 * time the scheduler publishes it to the chosen platforms through the
 * customer's Meta connection (the same one the Social Media Dashboard uses),
 * while auto-publish is on for the task. Every attempt is logged per platform.
 *
 * Status flow:
 *   DRAFT → AWAITING_APPROVAL → APPROVED → SCHEDULED → PUBLISHING → PUBLISHED
 *                    ↘ CHANGES_REQUESTED (back to the team)     ↘ FAILED (retry)
 * Changing the design or caption of an approved post sends it back to DRAFT.
 * Approving a post that has a future time and passes every check schedules it
 * straight away. A post that already went out by hand on a past date can be
 * logged as POSTED (a record only — never published from here).
 */

export const PLATFORMS = ['fb', 'ig', 'tt', 'li', 'yt'] as const;
type Platform = (typeof PLATFORMS)[number];
const PLATFORM_NAME: Record<Platform, string> = { fb: 'Facebook', ig: 'Instagram', tt: 'TikTok', li: 'LinkedIn', yt: 'YouTube' };

export const TIME_ZONES = ['Australia/Sydney', 'Australia/Melbourne', 'Australia/Brisbane', 'Australia/Adelaide', 'Australia/Perth', 'Australia/Hobart', 'Australia/Darwin'] as const;

const isStaff = (a: Actor) => a.type !== 'CLIENT';
/** The client decides, like the Approval tab; an admin may record a decision for them. Team members cannot. */
const canDecide = (a: Actor) => a.type === 'CLIENT' || a.type === 'SUPER_ADMIN';

/** Statuses after the client approved. */
const APPROVED_STATES = ['APPROVED', 'SCHEDULED', 'PUBLISHING', 'PUBLISHED', 'FAILED'];

interface ActivityItem {
  label: string;
  meta: string;
  kind: 'info' | 'good' | 'bad' | 'plan';
  at: string;
}

const MAX = { title: 120, caption: 5000, hashtags: 1000, comment: 1000 };
const IG = { caption: 2200, hashtags: 30, imageBytes: 8 * 1024 * 1024, videoBytes: 300 * 1024 * 1024, minRatio: 0.8, maxRatio: 1.91 };
const FB = { caption: 63206, imageBytes: 10 * 1024 * 1024, videoBytes: 1024 * 1024 * 1024 };
const TT = { videoCaption: 2200, photoCaption: 4000, imageBytes: 20 * 1024 * 1024, videoBytes: 4 * 1024 * 1024 * 1024 };
/** The TikTok publishing permission (Content Posting API, Direct Post). */
const TT_PUBLISH_SCOPE = 'video.publish';
const LI_PUBLISH_SCOPE = 'w_organization_social';
const LI = linkedin.LI;
const YT = youtube.YT;

// ─── Access ────────────────────────────────────────────────

export async function ensureCalendarTask(customerId: string, taskId: string) {
  const task = await prisma.task.findFirst({
    where: { id: taskId, customerId },
    select: { id: true, title: true, showContentCalendar: true, contentAutoPublish: true },
  });
  if (!task) throw ApiError.notFound('Task not found');
  if (!task.showContentCalendar) throw ApiError.notFound('The Content Calendar is not switched on for this task');
  return task;
}

function requireStaff(a: Actor) {
  if (!isStaff(a)) throw ApiError.forbidden('Only the admin or team can change the content calendar');
}

async function findPost(customerId: string, taskId: string, postId: string) {
  const post = await prisma.contentPost.findFirst({ where: { id: postId, taskId, customerId } });
  if (!post) throw ApiError.notFound('Post not found');
  return post;
}

function stamp(actor: Actor | string, at = new Date()) {
  const who = typeof actor === 'string' ? actor : actor.name;
  return `${who} · ${at.toISOString()}`;
}

function withActivity(post: { activity: Prisma.JsonValue }, item: Omit<ActivityItem, 'at'>): Prisma.InputJsonValue {
  const list = Array.isArray(post.activity) ? (post.activity as unknown as ActivityItem[]) : [];
  return [...list, { ...item, at: new Date().toISOString() }].slice(-100) as unknown as Prisma.InputJsonValue;
}

// ─── Connection + checks ───────────────────────────────────

type Conn = Awaited<ReturnType<typeof prisma.socialConnection.findUnique>>;
interface Conns {
  meta: Conn;
  tiktok: Conn;
  linkedin: Conn;
  youtube: Conn;
}

async function loadConnections(customerId: string): Promise<Conns> {
  const rows = await prisma.socialConnection.findMany({ where: { customerId, provider: { in: ['meta', 'tiktok', 'linkedin', 'youtube'] } } });
  const one = (p: string) => rows.find((r) => r.provider === p) ?? null;
  return { meta: one('meta'), tiktok: one('tiktok'), linkedin: one('linkedin'), youtube: one('youtube') };
}

/** What each platform can do for this customer right now. */
function platformState(conns: Conns) {
  const tt = tiktokState(conns.tiktok);
  return { ...metaState(conns.meta), tt, li: linkedinState(conns.linkedin), yt: youtubeState(conns.youtube) };
}

function linkedinState(conn: Conn) {
  const scopes = new Set((conn?.scopes ?? '').split(/[\s,]+/).filter(Boolean));
  const expired = conn?.status === 'EXPIRED';
  const orgId = conn ? extra.selectedId(conn) : null;
  const org = conn ? linkedin.publicAssets(conn.assets).choices.find((o) => o.id === orgId) : null;
  const connected = !!conn && !!orgId;
  const canPublish = connected && !expired && (scopes.size === 0 || scopes.has(LI_PUBLISH_SCOPE));
  let note: string;
  if (!conn) note = 'Not connected · Connect LinkedIn in Accounts';
  else if (!orgId) note = 'No company Page chosen on the LinkedIn connection';
  else if (expired) note = 'Connection expired · Reconnect LinkedIn';
  else if (!canPublish) note = 'Connected, but posting permission not granted · Reconnect LinkedIn';
  else note = 'Connected · Company Page post';
  return { key: 'li' as const, name: org ? `LinkedIn · ${org.name}` : 'LinkedIn', connected, canPublish, note };
}

function youtubeState(conn: Conn) {
  const expired = conn?.status === 'EXPIRED';
  const connected = !!conn;
  const canPublish = connected && !expired && google.hasScope(conn?.scopes, youtube.UPLOAD_SCOPE);
  const profile = conn ? youtube.publicProfile(conn.assets) : null;
  let note: string;
  if (!conn) note = 'Not connected · Connect YouTube in Accounts';
  else if (expired) note = 'Connection expired · Reconnect YouTube';
  else if (!canPublish) note = 'Connected, but uploading was not allowed · Reconnect YouTube';
  else note = 'Connected · Video upload';
  return { key: 'yt' as const, name: profile?.displayName ? `YouTube · ${profile.displayName}` : 'YouTube', connected, canPublish, note };
}

function tiktokState(conn: Conn) {
  const scopes = new Set((conn?.scopes ?? '').split(',').map((s) => s.trim()).filter(Boolean));
  const expired = conn?.status === 'EXPIRED';
  const connected = !!conn;
  const canPublish = connected && !expired && scopes.has(TT_PUBLISH_SCOPE);
  const profile = conn ? tiktok.publicProfile(conn.assets) : null;
  const who = profile?.username ? `@${profile.username}` : (conn?.externalName ?? null);
  let note: string;
  if (!conn) note = 'Not connected · Connect TikTok in Accounts';
  else if (expired) note = 'Connection expired · Reconnect TikTok';
  else if (!scopes.has(TT_PUBLISH_SCOPE)) note = 'Connected, but posting permission not granted · Reconnect TikTok';
  else note = 'Connected · Video or photo post';
  return { key: 'tt' as const, name: who ? `TikTok · ${who}` : 'TikTok', connected, canPublish, note };
}

function metaState(conn: Conn) {
  const scopes = new Set((conn?.scopes ?? '').split(',').map((s) => s.trim()).filter(Boolean));
  // Older connections may not have recorded their permissions — Meta then has the final word.
  const hasScopes = (need: readonly string[]) => scopes.size === 0 || need.every((s) => scopes.has(s));
  const targets = conn ? publish.resolveTargets(conn) : { fb: null, ig: null };
  const expired = conn?.status === 'EXPIRED';
  const one = (p: 'fb' | 'ig', t: { name: string } | null) => {
    const connected = !!conn && !!t;
    const canPublish = connected && !expired && hasScopes(publish.PUBLISH_SCOPES[p]);
    let note: string;
    if (!conn) note = 'Not connected · Connect Meta in Accounts';
    else if (!t) note = p === 'fb' ? 'No Facebook Page selected on the Meta connection' : 'No Instagram account linked to the selected Page';
    else if (expired) note = 'Connection expired · Reconnect Meta';
    else if (!hasScopes(publish.PUBLISH_SCOPES[p])) note = 'Connected, but publishing permission not granted · Reconnect Meta';
    else note = p === 'fb' ? 'Connected · Page post' : 'Connected · Feed post';
    return { key: p, name: t ? `${PLATFORM_NAME[p]} · ${t.name}` : PLATFORM_NAME[p], connected, canPublish, note };
  };
  return { fb: one('fb', targets.fb), ig: one('ig', targets.ig) };
}

type PostRow = Prisma.ContentPostGetPayload<object>;

/** One design of a post. A carousel post has 2 or more, in order. */
export interface MediaItem {
  url: string;
  name: string | null;
  type: string | null;
  size: number | null;
  width: number | null;
  height: number | null;
}

/** Most slides each platform takes in one carousel post (YouTube has no carousel). */
export const CAROUSEL_MAX: Record<'ig' | 'fb' | 'li' | 'tt', number> = { ig: 10, fb: 10, li: 20, tt: 35 };
const CAROUSEL_LIMIT = 35;

/** The post's designs in order: the carousel slides, or its single design (or none). */
export function mediaItemsOf(p: Pick<PostRow, 'mediaItems' | 'mediaUrl' | 'mediaName' | 'mediaType' | 'mediaSize' | 'mediaWidth' | 'mediaHeight'>): MediaItem[] {
  if (Array.isArray(p.mediaItems)) {
    const items = (p.mediaItems as unknown[])
      .filter((m): m is Record<string, unknown> => !!m && typeof m === 'object' && typeof (m as Record<string, unknown>).url === 'string')
      .map((m) => ({
        url: m.url as string,
        name: typeof m.name === 'string' ? m.name : null,
        type: typeof m.type === 'string' ? m.type : null,
        size: typeof m.size === 'number' ? m.size : null,
        width: typeof m.width === 'number' ? m.width : null,
        height: typeof m.height === 'number' ? m.height : null,
      }));
    if (items.length >= 2) return items;
  }
  return p.mediaUrl ? [{ url: p.mediaUrl, name: p.mediaName, type: p.mediaType, size: p.mediaSize, width: p.mediaWidth, height: p.mediaHeight }] : [];
}

interface Check {
  ok: boolean;
  title: string;
  detail: string;
}

function hashtagCount(text: string) {
  return (text.match(/#[\p{L}\p{N}_]+/gu) ?? []).length;
}

export function composeMessage(p: { caption: string; hashtags: string }) {
  return [p.caption.trim(), p.hashtags.trim()].filter(Boolean).join('\n\n');
}

/** Pre-publish checks. Scheduling and publishing need every one of them to pass. */
function checksFor(post: PostRow, platforms: ReturnType<typeof platformState>): Check[] {
  const chosen = post.platforms.filter((p): p is Platform => (PLATFORMS as readonly string[]).includes(p));
  const out: Check[] = [];

  out.push(
    APPROVED_STATES.includes(post.status) && post.approvedAt
      ? { ok: true, title: 'Client approved', detail: `Approved by ${post.approvedByName ?? 'the client'}` }
      : { ok: false, title: 'Client approval', detail: post.status === 'AWAITING_APPROVAL' ? 'Waiting for the client to approve' : 'Send the post to the client for approval' }
  );

  out.push(chosen.length ? { ok: true, title: 'Platforms chosen', detail: chosen.map((p) => PLATFORM_NAME[p]).join(' and ') } : { ok: false, title: 'Platforms chosen', detail: 'Choose at least one platform' });

  // Design
  const items = mediaItemsOf(post);
  const carousel = items.length >= 2;
  // A carousel is never a video post as a whole (TikTok takes it as a photo post).
  const video = !carousel && !!post.mediaType?.startsWith('video/');
  if (!items.length) {
    const needs = chosen.filter((p) => p === 'ig' || p === 'tt' || p === 'yt').map((p) => PLATFORM_NAME[p]);
    out.push(
      needs.length
        ? { ok: false, title: 'Design', detail: `${needs.join(' and ')} need${needs.length === 1 ? 's' : ''} an image or video — pick a design from Attachments` }
        : { ok: true, title: 'Design', detail: 'No design — a text post will be published' }
    );
  } else {
    const problems: string[] = [];
    if (carousel) {
      const n = items.length;
      const anyVideo = items.some((m) => m.type?.startsWith('video/'));
      if (chosen.includes('yt')) problems.push('YouTube does not take carousels — untick YouTube or use a single video');
      for (const p of ['ig', 'fb', 'li', 'tt'] as const) {
        if (chosen.includes(p) && n > CAROUSEL_MAX[p]) problems.push(`${PLATFORM_NAME[p]} takes up to ${CAROUSEL_MAX[p]} slides in a carousel (this has ${n})`);
      }
      if (anyVideo) {
        if (chosen.includes('fb')) problems.push('Facebook carousels take images only — remove the videos');
        if (chosen.includes('li')) problems.push('LinkedIn carousels take images only — remove the videos');
        if (chosen.includes('tt')) problems.push('TikTok carousels take photos only — remove the videos');
      }
    }
    items.forEach((m, i) => {
      const at = carousel ? `Slide ${i + 1}: ` : '';
      const size = m.size ?? 0;
      const type = (m.type ?? '').toLowerCase();
      const isVid = type.startsWith('video/');
      if (chosen.includes('ig')) {
        if (isVid) {
          if (!['video/mp4', 'video/quicktime'].includes(type)) problems.push(`${at}Instagram takes MP4 or MOV videos`);
          if (size > IG.videoBytes) problems.push(`${at}Instagram videos must be under 300 MB`);
        } else {
          if (!['image/jpeg', 'image/jpg'].includes(type)) problems.push(`${at}Instagram takes JPEG images only`);
          if (size > IG.imageBytes) problems.push(`${at}Instagram images must be under 8 MB`);
          if (m.width && m.height) {
            const r = m.width / m.height;
            if (r < IG.minRatio - 0.005 || r > IG.maxRatio + 0.005) problems.push(`${at}Instagram needs a shape between 4:5 and 1.91:1 (this is ${m.width} × ${m.height})`);
          }
        }
      }
      if (chosen.includes('fb')) {
        if (!isVid && !/^image\/(jpeg|jpg|png|gif|bmp|tiff|webp)$/.test(type)) problems.push(`${at}Facebook takes JPEG, PNG, GIF, BMP, TIFF or WebP images`);
        if (!isVid && size > FB.imageBytes) problems.push(`${at}Facebook images must be under 10 MB`);
        if (isVid && !carousel && size > FB.videoBytes) problems.push('Facebook videos must be under 1 GB');
      }
      if (chosen.includes('tt')) {
        if (isVid && !carousel) {
          if (!['video/mp4', 'video/quicktime', 'video/webm'].includes(type)) problems.push('TikTok takes MP4, MOV or WebM videos');
          if (size > TT.videoBytes) problems.push('TikTok videos must be under 4 GB');
        } else if (!isVid) {
          if (!['image/jpeg', 'image/jpg', 'image/webp'].includes(type)) problems.push(`${at}TikTok takes JPEG or WebP photos (not PNG) — save the design as JPEG`);
          if (size > TT.imageBytes) problems.push(`${at}TikTok photos must be under 20 MB`);
        }
      }
      if (chosen.includes('li')) {
        if (isVid && !carousel) {
          if (!['video/mp4'].includes(type)) problems.push('LinkedIn takes MP4 videos');
          if (size > LI.videoBytes) problems.push('LinkedIn videos must be under 500 MB');
        } else if (!isVid) {
          if (!['image/jpeg', 'image/jpg', 'image/png', 'image/gif'].includes(type)) problems.push(`${at}LinkedIn takes JPEG, PNG or GIF images`);
          if (size > LI.imageBytes) problems.push(`${at}LinkedIn images must be under 36 MB`);
        }
      }
      if (chosen.includes('yt') && !carousel) {
        if (!isVid) problems.push('YouTube needs a video, not an image');
        else if (size > YT.videoBytes) problems.push('YouTube videos must be under 256 GB');
      }
    });
    const first = items[0];
    const dims = !carousel && first.width && first.height ? ` · ${first.width} × ${first.height}` : '';
    out.push(
      problems.length
        ? { ok: false, title: 'Design fits the platforms', detail: problems.join('; ') }
        : { ok: true, title: 'Design fits the platforms', detail: carousel ? `Carousel · ${items.length} slides` : `${first.name ?? 'Design'}${dims}` }
    );
    // Meta and TikTok download the file from our storage, so it must be on a public https address.
    out.push(
      items.every((m) => /^https:\/\//i.test(m.url))
        ? { ok: true, title: 'Design is online', detail: carousel ? 'The platforms can download every slide' : 'The platforms can download the file' }
        : { ok: false, title: 'Design is online', detail: 'The file is stored on this computer only — upload it on the live portal' }
    );
  }

  // Caption
  const message = composeMessage(post);
  const capProblems: string[] = [];
  if (chosen.includes('ig') && message.length > IG.caption) capProblems.push(`Instagram allows ${IG.caption.toLocaleString()} characters (this is ${message.length.toLocaleString()})`);
  if (chosen.includes('ig') && hashtagCount(message) > IG.hashtags) capProblems.push(`Instagram allows ${IG.hashtags} hashtags (this has ${hashtagCount(message)})`);
  if (chosen.includes('fb') && message.length > FB.caption) capProblems.push('Too long for Facebook');
  if (chosen.includes('tt')) {
    const max = video ? TT.videoCaption : TT.photoCaption;
    if (message.length > max) capProblems.push(`TikTok allows ${max.toLocaleString()} characters for a ${video ? 'video' : 'photo'} post (this is ${message.length.toLocaleString()})`);
  }
  if (chosen.includes('li') && message.length > LI.text) capProblems.push(`LinkedIn allows ${LI.text.toLocaleString()} characters (this is ${message.length.toLocaleString()})`);
  if (chosen.includes('yt') && Buffer.byteLength(message, 'utf8') > YT.description) capProblems.push(`YouTube descriptions allow ${YT.description.toLocaleString()} characters`);
  if (chosen.includes('yt') && /[<>]/.test(message)) capProblems.push('YouTube descriptions cannot contain < or >');
  if (!message && !post.mediaUrl) capProblems.push('Write a caption or add a design');
  out.push(capProblems.length ? { ok: false, title: 'Caption length', detail: capProblems.join('; ') } : { ok: true, title: 'Caption length', detail: 'Within limits for the selected platforms' });

  // Accounts
  const notReady = chosen.filter((p) => !platforms[p].canPublish);
  out.push(
    !chosen.length
      ? { ok: false, title: 'Accounts connected', detail: 'Choose a platform first' }
      : notReady.length
        ? { ok: false, title: 'Accounts connected', detail: notReady.map((p) => `${PLATFORM_NAME[p]}: ${platforms[p].note}`).join('; ') }
        : { ok: true, title: 'Accounts connected', detail: `${chosen.map((p) => PLATFORM_NAME[p]).join(' and ')} ready to publish` }
  );

  // TikTok asks the person posting to choose these themselves for every post.
  if (chosen.includes('tt')) {
    const s = tiktokSettings(post.tiktok);
    const missing: string[] = [];
    if (!s.privacy) missing.push('choose who can see it');
    if (s.brandContent && s.privacy === 'SELF_ONLY') missing.push('branded content cannot be private (Only me)');
    if (!s.consent) missing.push('tick the consent');
    out.push(
      missing.length
        ? { ok: false, title: 'TikTok settings', detail: `In TikTok settings: ${missing.join('; ')}` }
        : { ok: true, title: 'TikTok settings', detail: `${PRIVACY_LABEL[s.privacy!]} · comments ${s.allowComment ? 'on' : 'off'}${video ? ` · Duet ${s.allowDuet ? 'on' : 'off'} · Stitch ${s.allowStitch ? 'on' : 'off'}` : ''}` }
    );
  }
  if (chosen.includes('yt')) {
    const y = youtubeSettings(post.youtube, post.title);
    const missing: string[] = [];
    if (!y.privacy) missing.push('choose who can see it');
    if (y.madeForKids == null) missing.push('say whether it is made for kids');
    if (!y.title.trim()) missing.push('give the video a title');
    else if (y.title.length > YT.title) missing.push(`shorten the title to ${YT.title} characters`);
    else if (/[<>]/.test(y.title)) missing.push('remove < and > from the title');
    out.push(
      missing.length
        ? { ok: false, title: 'YouTube settings', detail: `In YouTube settings: ${missing.join('; ')}` }
        : { ok: true, title: 'YouTube settings', detail: `${YT_PRIVACY_LABEL[y.privacy!]} · ${y.madeForKids ? 'made for kids' : 'not made for kids'} · “${y.title}”` }
    );
  }
  return out;
}

const YT_PRIVACY_LABEL: Record<youtube.Privacy, string> = { public: 'Public', unlisted: 'Unlisted', private: 'Private' };

/** A post's saved YouTube settings; the video title falls back to the post title. */
function youtubeSettings(v: Prisma.JsonValue | null | undefined, postTitle: string): youtube.PostSettings {
  const o = (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
  return {
    privacy: youtube.PRIVACY.includes(o.privacy as youtube.Privacy) ? (o.privacy as youtube.Privacy) : null,
    madeForKids: typeof o.madeForKids === 'boolean' ? o.madeForKids : null,
    title: typeof o.title === 'string' && o.title.trim() ? o.title.slice(0, 200) : postTitle,
  };
}

const PRIVACY_LABEL: Record<tiktok.Privacy, string> = {
  PUBLIC_TO_EVERYONE: 'Everyone',
  MUTUAL_FOLLOW_FRIENDS: 'Friends',
  FOLLOWER_OF_CREATOR: 'Followers',
  SELF_ONLY: 'Only me',
};

/** A post's saved TikTok settings, with safe defaults (nothing chosen, everything off). */
function tiktokSettings(v: Prisma.JsonValue | null | undefined): tiktok.PostSettings {
  const o = (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
  const privacy = tiktok.PRIVACY_LEVELS.includes(o.privacy as tiktok.Privacy) ? (o.privacy as tiktok.Privacy) : null;
  return {
    privacy,
    allowComment: o.allowComment === true,
    allowDuet: o.allowDuet === true,
    allowStitch: o.allowStitch === true,
    brandOrganic: o.brandOrganic === true,
    brandContent: o.brandContent === true,
    consent: o.consent === true,
  };
}

// ─── TikTok account details for the post form ─────────────

const creatorCache = new Map<string, { at: number; info: tiktok.CreatorInfo | null; error: string | null }>();
const CREATOR_TTL_MS = 5 * 60_000;

/**
 * Who will post and what the TikTok account allows (privacy options, whether
 * comments/Duet/Stitch are switched off). Shown in the TikTok settings of the
 * post form; cached a few minutes because the calendar refreshes often.
 */
async function tiktokCreator(conn: Conn) {
  if (!conn || conn.status === 'EXPIRED' || !tiktok.tiktokConfigured()) return null;
  const hit = creatorCache.get(conn.id);
  if (hit && Date.now() - hit.at < CREATOR_TTL_MS) return { info: hit.info, error: hit.error };
  let info: tiktok.CreatorInfo | null = null;
  let error: string | null = null;
  try {
    info = await tiktok.creatorInfo(await tiktok.accessToken(conn));
  } catch (err) {
    error = (err as Error).message;
    if (err instanceof tiktok.TikTokError && err.expired) {
      await prisma.socialConnection.update({ where: { id: conn.id }, data: { status: 'EXPIRED', lastError: error.slice(0, 500) } }).catch(() => undefined);
    }
  }
  creatorCache.set(conn.id, { at: Date.now(), info, error });
  return { info, error };
}

// ─── Reading ───────────────────────────────────────────────

function shapePost(p: PostRow & { logs?: { platform: string; result: string; permalink: string | null; createdAt: Date }[] }, platforms: ReturnType<typeof platformState>) {
  const published: Record<string, string | null> = {};
  for (const l of p.logs ?? []) if (l.result === 'PUBLISHED') published[l.platform] = l.permalink;
  return {
    id: p.id,
    title: p.title,
    caption: p.caption,
    hashtags: p.hashtags,
    firstComment: p.firstComment,
    media: p.mediaUrl ? { url: p.mediaUrl, name: p.mediaName, type: p.mediaType, size: p.mediaSize, width: p.mediaWidth, height: p.mediaHeight } : null,
    /** Carousel slides in order (2 or more), or null for a single-design post. */
    mediaItems: (() => {
      const items = mediaItemsOf(p);
      return items.length >= 2 ? items : null;
    })(),
    platforms: p.platforms,
    tiktok: tiktokSettings(p.tiktok),
    youtube: youtubeSettings(p.youtube, p.title),
    scheduledAt: p.scheduledAt,
    timeZone: p.timeZone,
    status: p.status,
    approvedAt: p.approvedAt,
    approvedByName: p.approvedByName,
    publishedAt: p.publishedAt,
    lastError: p.lastError,
    activity: p.activity,
    createdByName: p.createdByName,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    published,
    checks: checksFor(p, platforms),
  };
}

export async function getCalendar(customerId: string, taskId: string, viewer: Actor) {
  const task = await ensureCalendarTask(customerId, taskId);
  const [posts, conns, logs, attachments, customer] = await Promise.all([
    prisma.contentPost.findMany({
      where: { taskId },
      orderBy: [{ scheduledAt: 'asc' }, { createdAt: 'asc' }],
      include: { logs: { select: { platform: true, result: true, permalink: true, createdAt: true }, orderBy: { createdAt: 'asc' } } },
    }),
    loadConnections(customerId),
    prisma.contentPublishLog.findMany({ where: { taskId }, orderBy: { createdAt: 'desc' }, take: 50, include: { post: { select: { title: true } } } }),
    // Designs come from the task's Attachments tab (images and videos only).
    prisma.taskAttachment.findMany({
      where: { taskId, kind: 'TASK', commentId: null, approvalId: null, OR: [{ contentType: { startsWith: 'image/' } }, { contentType: { startsWith: 'video/' } }] },
      orderBy: { createdAt: 'desc' },
      select: { id: true, fileName: true, url: true, size: true, contentType: true, createdAt: true },
    }),
    prisma.customer.findUnique({ where: { id: customerId }, select: { companyName: true, tradingAs: true } }),
  ]);
  const conn = conns.meta;
  const platforms = platformState(conns);
  const tt = conns.tiktok;
  // The account details TikTok wants shown in the post form — only the team posts.
  const creator = isStaff(viewer) ? await tiktokCreator(tt) : null;
  return {
    customerName: customer?.tradingAs || customer?.companyName || '',
    taskTitle: task.title,
    autoPublish: task.contentAutoPublish,
    canEdit: isStaff(viewer),
    canApprove: canDecide(viewer),
    viewer: { name: viewer.name, role: viewer.type },
    metaConfigured: meta.metaConfigured(),
    connection: conn
      ? {
          id: conn.id,
          name: conn.externalName,
          status: conn.status,
          lastError: conn.lastError,
          tokenExpiresAt: conn.tokenExpiresAt,
          connectedByName: conn.connectedByName,
          connectedAt: conn.createdAt,
          scopes: conn.scopes,
          assets: {
            pages: ((conn.assets as unknown as meta.MetaAssets)?.pages ?? []).map((p) => ({ id: p.id, name: p.name, ig: p.ig })),
          },
          selected: conn.selected,
        }
      : null,
    tiktokConfigured: tiktok.tiktokConfigured(),
    tiktok: tt
      ? {
          id: tt.id,
          name: tt.externalName,
          status: tt.status,
          lastError: tt.lastError,
          tokenExpiresAt: tt.tokenExpiresAt,
          connectedByName: tt.connectedByName,
          connectedAt: tt.createdAt,
          scopes: tt.scopes,
          profile: tiktok.publicProfile(tt.assets),
          creator: creator?.info
            ? {
                nickname: creator.info.creator_nickname ?? null,
                username: creator.info.creator_username ?? null,
                avatarUrl: creator.info.creator_avatar_url ?? null,
                privacyOptions: creator.info.privacy_level_options ?? [],
                commentDisabled: !!creator.info.comment_disabled,
                duetDisabled: !!creator.info.duet_disabled,
                stitchDisabled: !!creator.info.stitch_disabled,
                maxVideoSeconds: creator.info.max_video_post_duration_sec ?? null,
              }
            : null,
          creatorError: creator?.error ?? null,
        }
      : null,
    linkedinConfigured: extra.configured('linkedin'),
    youtubeConfigured: extra.configured('youtube'),
    linkedin: conns.linkedin ? extraAccount(conns.linkedin) : null,
    youtube: conns.youtube ? extraAccount(conns.youtube) : null,
    platforms: [platforms.fb, platforms.ig, platforms.tt, platforms.li, platforms.yt],
    timeZones: TIME_ZONES,
    posts: posts.map((p) => shapePost(p, platforms)),
    log: logs.map((l) => ({
      id: l.id,
      postId: l.postId,
      post: l.post.title,
      platform: l.platform,
      result: l.result,
      permalink: l.permalink,
      error: l.error,
      trigger: l.trigger,
      at: l.createdAt,
    })),
    attachments,
  };
}

/** A LinkedIn or YouTube connection as the Accounts view shows it (never tokens). */
function extraAccount(c: NonNullable<Conn>) {
  const shaped = extra.shape(c);
  return {
    id: c.id,
    name: c.externalName,
    status: c.status,
    lastError: c.lastError,
    tokenExpiresAt: c.tokenExpiresAt,
    connectedByName: c.connectedByName,
    connectedAt: c.createdAt,
    profile: shaped.profile,
    choices: shaped.choices,
    selectedId: extra.selectedId(c),
  };
}

// ─── Writing (team) ────────────────────────────────────────

export interface PostInput {
  title?: string;
  caption?: string;
  hashtags?: string;
  firstComment?: string;
  /** A file from the task's Attachments tab; null clears the design. */
  attachmentId?: string | null;
  mediaWidth?: number | null;
  mediaHeight?: number | null;
  /**
   * Carousel: files from the task's Attachments tab, in slide order. Two or more
   * make a carousel; one is a single design; null or [] clears the design.
   * Takes the place of attachmentId when sent.
   */
  attachmentIds?: string[] | null;
  /** Width/height of each file in attachmentIds (same order), measured in the browser. */
  mediaDims?: ({ w?: number | null; h?: number | null } | null)[];
  platforms?: string[];
  scheduledAt?: string | null;
  timeZone?: string;
  /** TikTok settings for this post (privacy, comments, Duet, Stitch, disclosure, consent). */
  tiktok?: Partial<tiktok.PostSettings> | null;
  /** YouTube settings for this post (privacy, made for kids, video title). */
  youtube?: Partial<youtube.PostSettings> | null;
}

function cleanYouTube(v: PostInput['youtube']): Record<string, unknown> | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== 'object' || Array.isArray(v)) throw ApiError.badRequest('YouTube settings are not valid');
  return {
    privacy: youtube.PRIVACY.includes(v.privacy as youtube.Privacy) ? v.privacy : null,
    madeForKids: typeof v.madeForKids === 'boolean' ? v.madeForKids : null,
    title: typeof v.title === 'string' ? v.title.slice(0, 200) : '',
  };
}
const jsonOrNull = (v: Record<string, unknown> | null) => (v === null ? Prisma.DbNull : (v as Prisma.InputJsonValue));

/** Validate TikTok settings from the form. Unknown privacy values are dropped (nothing chosen). */
function cleanTikTok(v: PostInput['tiktok']): tiktok.PostSettings | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== 'object' || Array.isArray(v)) throw ApiError.badRequest('TikTok settings are not valid');
  return tiktokSettings(v as Prisma.JsonValue);
}

function clean(input: PostInput) {
  const s = (v: unknown, max: number, label: string) => {
    if (v === undefined) return undefined;
    if (typeof v !== 'string') throw ApiError.badRequest(`${label} must be text`);
    if (v.length > max) throw ApiError.badRequest(`${label} is too long (max ${max} characters)`);
    // A half emoji (lone surrogate, e.g. text cut mid-emoji) makes the database
    // call fail with a 500 — drop it so the rest of the text saves.
    return v.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '');
  };
  const dim = (v: unknown) => (v === undefined ? undefined : v === null ? null : Number.isFinite(Number(v)) && Number(v) > 0 && Number(v) < 100_000 ? Math.round(Number(v)) : null);
  let scheduledAt: Date | null | undefined;
  if (input.scheduledAt !== undefined) {
    if (input.scheduledAt === null || input.scheduledAt === '') scheduledAt = null;
    else {
      const d = new Date(input.scheduledAt);
      if (Number.isNaN(d.getTime())) throw ApiError.badRequest('The schedule date is not valid');
      scheduledAt = d;
    }
  }
  if (input.timeZone !== undefined && !(TIME_ZONES as readonly string[]).includes(input.timeZone)) throw ApiError.badRequest('Unknown time zone');
  let platforms: string[] | undefined;
  if (input.platforms !== undefined) {
    if (!Array.isArray(input.platforms)) throw ApiError.badRequest('Platforms must be a list');
    platforms = [...new Set(input.platforms.filter((p) => (PLATFORMS as readonly string[]).includes(p)))];
  }
  const title = s(input.title, MAX.title, 'Title');
  if (title !== undefined && !title.trim()) throw ApiError.badRequest('Give the post a title');
  return {
    title: title?.trim(),
    caption: s(input.caption, MAX.caption, 'Caption'),
    hashtags: s(input.hashtags, MAX.hashtags, 'Hashtags'),
    firstComment: s(input.firstComment, MAX.comment, 'First comment'),
    mediaWidth: dim(input.mediaWidth),
    mediaHeight: dim(input.mediaHeight),
    platforms,
    scheduledAt,
    timeZone: input.timeZone,
    tiktok: cleanTikTok(input.tiktok),
    youtube: cleanYouTube(input.youtube),
  };
}

const tiktokJson = (v: tiktok.PostSettings | null) => (v === null ? Prisma.DbNull : (v as unknown as Prisma.InputJsonValue));

async function mediaFromAttachment(taskId: string, attachmentId: string) {
  const a = await prisma.taskAttachment.findFirst({ where: { id: attachmentId, taskId, kind: 'TASK' } });
  if (!a) throw ApiError.badRequest('That file is not in this task’s attachments');
  if (!a.contentType?.startsWith('image/') && !a.contentType?.startsWith('video/')) throw ApiError.badRequest('Pick an image or video as the design');
  return { mediaUrl: a.url, mediaName: a.fileName, mediaType: a.contentType, mediaSize: a.size };
}

const NO_MEDIA = { mediaUrl: null, mediaName: null, mediaType: null, mediaSize: null, mediaWidth: null, mediaHeight: null, mediaItems: Prisma.DbNull };
type MediaData = {
  mediaUrl: string | null;
  mediaName: string | null;
  mediaType: string | null;
  mediaSize: number | null;
  mediaWidth: number | null;
  mediaHeight: number | null;
  mediaItems: Prisma.InputJsonValue | typeof Prisma.DbNull;
};

const dimOf = (v: unknown) => (v == null ? null : Number.isFinite(Number(v)) && Number(v) > 0 && Number(v) < 100_000 ? Math.round(Number(v)) : null);

/**
 * The design fields to save from the form: a carousel (attachmentIds), a single
 * design (attachmentId), or nothing to change (undefined).
 */
async function mediaData(taskId: string, input: PostInput, c: ReturnType<typeof clean>): Promise<MediaData | undefined> {
  if (input.attachmentIds !== undefined) {
    if (input.attachmentIds === null) return NO_MEDIA;
    if (!Array.isArray(input.attachmentIds) || input.attachmentIds.some((id) => typeof id !== 'string')) throw ApiError.badRequest('The designs must be a list of files');
    const ids = [...new Set(input.attachmentIds)];
    if (!ids.length) return NO_MEDIA;
    if (ids.length > CAROUSEL_LIMIT) throw ApiError.badRequest(`A carousel can have up to ${CAROUSEL_LIMIT} slides`);
    const dims = Array.isArray(input.mediaDims) ? input.mediaDims : [];
    const items: MediaItem[] = [];
    for (const id of ids) {
      const m = await mediaFromAttachment(taskId, id);
      const d = dims[input.attachmentIds.indexOf(id)];
      items.push({ url: m.mediaUrl, name: m.mediaName, type: m.mediaType, size: m.mediaSize, width: dimOf(d?.w), height: dimOf(d?.h) });
    }
    const [first] = items;
    return {
      mediaUrl: first.url,
      mediaName: first.name,
      mediaType: first.type,
      mediaSize: first.size,
      mediaWidth: first.width,
      mediaHeight: first.height,
      mediaItems: items.length >= 2 ? (items as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
    };
  }
  if (input.attachmentId !== undefined) {
    if (input.attachmentId === null) return NO_MEDIA;
    return { ...(await mediaFromAttachment(taskId, input.attachmentId)), mediaWidth: c.mediaWidth ?? null, mediaHeight: c.mediaHeight ?? null, mediaItems: Prisma.DbNull };
  }
  return undefined;
}

/** What the client approved, design-wise: the file(s) in order. */
const designKey = (urls: (string | null)[]) => JSON.stringify(urls);

export async function createPost(customerId: string, taskId: string, actor: Actor, input: PostInput) {
  requireStaff(actor);
  await ensureCalendarTask(customerId, taskId);
  const c = clean(input);
  if (!c.title) throw ApiError.badRequest('Give the post a title');
  const media = (await mediaData(taskId, input, c)) ?? {};
  const post = await prisma.contentPost.create({
    data: {
      taskId,
      customerId,
      title: c.title,
      caption: c.caption ?? '',
      hashtags: c.hashtags ?? '',
      firstComment: c.firstComment ?? '',
      ...media,
      platforms: c.platforms ?? [],
      ...(c.tiktok ? { tiktok: tiktokJson(c.tiktok) } : {}),
      ...(c.youtube ? { youtube: jsonOrNull(c.youtube) } : {}),
      scheduledAt: c.scheduledAt ?? null,
      timeZone: c.timeZone ?? 'Australia/Sydney',
      createdById: actor.id,
      createdByName: actor.name,
      activity: [{ label: 'Post created', meta: stamp(actor), kind: 'info', at: new Date().toISOString() }] as unknown as Prisma.InputJsonValue,
    },
  });
  return { id: post.id };
}

export async function updatePost(customerId: string, taskId: string, postId: string, actor: Actor, input: PostInput) {
  requireStaff(actor);
  await ensureCalendarTask(customerId, taskId);
  const post = await findPost(customerId, taskId, postId);
  if (post.status === 'PUBLISHING') throw ApiError.badRequest('This post is being published right now');
  if (post.status === 'PUBLISHED') throw ApiError.badRequest('A published post cannot be changed');
  const c = clean(input);
  const data: Prisma.ContentPostUpdateInput = {};
  if (c.title !== undefined) data.title = c.title;
  if (c.caption !== undefined) data.caption = c.caption;
  if (c.hashtags !== undefined) data.hashtags = c.hashtags;
  if (c.firstComment !== undefined) data.firstComment = c.firstComment;
  const media = await mediaData(taskId, input, c);
  if (media) Object.assign(data, media);
  if (c.platforms !== undefined) data.platforms = c.platforms;
  // TikTok settings are how it is posted, not what the client approved — no re-approval needed.
  if (c.tiktok !== undefined) data.tiktok = tiktokJson(c.tiktok);
  if (c.youtube !== undefined) data.youtube = jsonOrNull(c.youtube);
  if (c.scheduledAt !== undefined) data.scheduledAt = c.scheduledAt;
  if (c.timeZone !== undefined) data.timeZone = c.timeZone;

  // What the client approved is the design and the words. Changing either sends it back.
  const contentChanged =
    (c.caption !== undefined && c.caption !== post.caption) ||
    (c.hashtags !== undefined && c.hashtags !== post.hashtags) ||
    (c.firstComment !== undefined && c.firstComment !== post.firstComment) ||
    (media !== undefined &&
      designKey(media.mediaItems === Prisma.DbNull ? [media.mediaUrl] : (media.mediaItems as unknown as MediaItem[]).map((m) => m.url)) !==
        designKey(post.mediaUrl ? mediaItemsOf(post).map((m) => m.url) : [null]));
  const items: Omit<ActivityItem, 'at'>[] = [];
  if (contentChanged && APPROVED_STATES.includes(post.status)) {
    data.status = 'DRAFT';
    data.approvedAt = null;
    data.approvedByName = null;
    items.push({ label: 'Design or caption changed after approval — needs approval again', meta: stamp(actor), kind: 'bad' });
  } else if (contentChanged && post.status === 'AWAITING_APPROVAL') {
    items.push({ label: 'Edited while waiting for approval', meta: stamp(actor), kind: 'info' });
  }
  // A scheduled post whose time is cleared drops back to approved.
  if (post.status === 'SCHEDULED' && !contentChanged && c.scheduledAt === null) {
    data.status = 'APPROVED';
    items.push({ label: 'Schedule removed', meta: stamp(actor), kind: 'info' });
  } else if (post.status === 'SCHEDULED' && !contentChanged && c.scheduledAt && c.scheduledAt.getTime() !== post.scheduledAt?.getTime()) {
    if (c.scheduledAt.getTime() < Date.now()) throw ApiError.badRequest('Pick a time in the future');
    items.push({ label: 'Schedule changed', meta: stamp(actor), kind: 'plan' });
  }
  if (post.status === 'SCHEDULED' && !contentChanged && c.platforms !== undefined && !c.platforms.length) throw ApiError.badRequest('A scheduled post needs at least one platform');
  // A post logged as already posted keeps its record; its date stays in the past.
  if (post.status === 'POSTED') {
    if (c.scheduledAt === null) throw ApiError.badRequest('A posted entry needs the date and time it was posted');
    if (c.scheduledAt) {
      if (c.scheduledAt.getTime() > Date.now()) throw ApiError.badRequest('A posted entry must have a date and time in the past');
      data.publishedAt = c.scheduledAt;
    }
    if (c.platforms !== undefined && !c.platforms.length) throw ApiError.badRequest('Choose the platforms it was posted on');
  }

  let activity: Prisma.JsonValue = post.activity;
  for (const it of items) activity = withActivity({ activity }, it) as Prisma.JsonValue;
  if (items.length) data.activity = activity as Prisma.InputJsonValue;
  await prisma.contentPost.update({ where: { id: post.id }, data });
  return { ok: true };
}

export async function deletePost(customerId: string, taskId: string, postId: string, actor: Actor) {
  requireStaff(actor);
  await ensureCalendarTask(customerId, taskId);
  const post = await findPost(customerId, taskId, postId);
  if (post.status === 'PUBLISHING') throw ApiError.badRequest('This post is being published right now');
  // Only the calendar entry is removed — a post already on Facebook/Instagram stays there.
  await prisma.contentPost.delete({ where: { id: post.id } });
  return { ok: true };
}

export async function setAutoPublish(customerId: string, taskId: string, actor: Actor, on: boolean) {
  requireStaff(actor);
  await ensureCalendarTask(customerId, taskId);
  await prisma.task.update({ where: { id: taskId }, data: { contentAutoPublish: !!on } });
  return { autoPublish: !!on };
}

/**
 * Log a post that already went out on a past date (posted by hand, outside the
 * portal). It is only a record on the calendar — nothing is scheduled or
 * published. Team/admin only.
 */
export async function markPosted(customerId: string, taskId: string, postId: string, actor: Actor) {
  requireStaff(actor);
  await ensureCalendarTask(customerId, taskId);
  const post = await findPost(customerId, taskId, postId);
  if (!['DRAFT', 'CHANGES_REQUESTED', 'APPROVED', 'FAILED'].includes(post.status)) {
    throw ApiError.badRequest(post.status === 'POSTED' ? 'This post is already logged as posted' : 'Only a draft, approved or failed post can be logged as posted');
  }
  if (!post.scheduledAt) throw ApiError.badRequest('Pick the date and time it was posted');
  if (post.scheduledAt.getTime() > Date.now()) throw ApiError.badRequest('That time is in the future — use Send for approval to schedule it instead');
  if (!post.platforms.length) throw ApiError.badRequest('Choose the platforms it was posted on');
  if (!post.mediaUrl && !post.caption.trim()) throw ApiError.badRequest('Add the post (image/video) or a caption');
  await prisma.contentPost.update({
    where: { id: post.id },
    data: {
      status: 'POSTED',
      publishedAt: post.scheduledAt,
      lastError: null,
      activity: withActivity(post, {
        label: `Logged as posted on ${post.platforms.map((p) => PLATFORM_NAME[p as Platform] ?? p).join(' and ')} (posted outside the portal)`,
        meta: stamp(actor),
        kind: 'good',
      }),
    },
  });
  return { ok: true };
}

// ─── Approval ──────────────────────────────────────────────

export async function requestApproval(customerId: string, taskId: string, postId: string, actor: Actor) {
  requireStaff(actor);
  const task = await ensureCalendarTask(customerId, taskId);
  const post = await findPost(customerId, taskId, postId);
  if (!['DRAFT', 'CHANGES_REQUESTED'].includes(post.status)) throw ApiError.badRequest('This post is not a draft');
  if (!post.mediaUrl && !post.caption.trim()) throw ApiError.badRequest('Add a design or a caption before sending it for approval');
  await prisma.contentPost.update({
    where: { id: post.id },
    data: { status: 'AWAITING_APPROVAL', activity: withActivity(post, { label: 'Sent to client for approval', meta: stamp(actor), kind: 'info' }) },
  });
  // Let the customer's client logins know there is something to approve.
  const clients = await prisma.clientUser.findMany({ where: { customerId, isActive: true, approvalStatus: 'APPROVED' }, select: { id: true } });
  for (const c of clients) {
    notify({
      userId: c.id,
      userType: 'CLIENT',
      type: 'CONTENT_APPROVAL',
      title: 'Post waiting for your approval',
      body: `${task.title} — Content Calendar: ${post.title}`,
      link: '/client/tasks',
      entityType: 'task',
      entityId: taskId,
    });
  }
  return { ok: true };
}

export async function decide(customerId: string, taskId: string, postId: string, actor: Actor, approve: boolean, note?: string) {
  if (!canDecide(actor)) throw ApiError.forbidden('Only the client or an admin can approve posts');
  await ensureCalendarTask(customerId, taskId);
  const post = await findPost(customerId, taskId, postId);
  if (post.status !== 'AWAITING_APPROVAL') throw ApiError.badRequest('This post is not waiting for approval');
  const text = typeof note === 'string' ? note.trim().slice(0, 1000) : '';
  const onBehalf = actor.type === 'SUPER_ADMIN' ? ' (admin, for the client)' : '';
  // An approved post with a future date and every pre-publish check passing is
  // scheduled straight away, so it goes out at its time without another click.
  let autoSchedule = false;
  if (approve && post.scheduledAt && post.scheduledAt.getTime() > Date.now()) {
    const approved = { ...post, status: 'APPROVED', approvedAt: new Date(), approvedByName: `${actor.name}${onBehalf}` };
    autoSchedule = failedChecks(approved, platformState(await loadConnections(customerId))).length === 0;
  }
  let approvedActivity = withActivity(post, { label: text ? `Approved — “${text}”` : 'Approved', meta: stamp(`${actor.name}${onBehalf}`), kind: 'good' });
  if (autoSchedule) {
    approvedActivity = withActivity({ activity: approvedActivity as Prisma.JsonValue }, {
      label: `Scheduled automatically for ${post.platforms.map((p) => PLATFORM_NAME[p as Platform] ?? p).join(' and ')}`,
      meta: stamp('After approval'),
      kind: 'plan',
    });
  }
  await prisma.contentPost.update({
    where: { id: post.id },
    data: approve
      ? {
          status: autoSchedule ? 'SCHEDULED' : 'APPROVED',
          approvedAt: new Date(),
          approvedByName: `${actor.name}${onBehalf}`,
          lastError: null,
          activity: approvedActivity,
        }
      : {
          status: 'CHANGES_REQUESTED',
          activity: withActivity(post, { label: text ? `Changes requested — “${text}”` : 'Changes requested', meta: stamp(`${actor.name}${onBehalf}`), kind: 'bad' }),
        },
  });
  if (post.createdById) {
    const creator = await prisma.adminUser.findUnique({ where: { id: post.createdById }, select: { id: true } });
    const employee = creator ? null : await prisma.employeeUser.findUnique({ where: { id: post.createdById }, select: { id: true } });
    const target = creator ? { userId: creator.id, userType: 'SUPER_ADMIN' as const } : employee ? { userId: employee.id, userType: 'EMPLOYEE' as const } : null;
    if (target && target.userId !== actor.id) {
      notify({
        ...target,
        type: 'CONTENT_APPROVAL',
        title: approve ? 'Post approved' : 'Changes requested on a post',
        body: `${post.title}${text ? ` — ${text.slice(0, 140)}` : ''}`,
        link: target.userType === 'SUPER_ADMIN' ? '/admin/tasks' : '/employee/tasks',
        entityType: 'task',
        entityId: taskId,
      });
    }
  }
  return { ok: true };
}

// ─── Scheduling + publishing ───────────────────────────────

function failedChecks(post: PostRow, platforms: ReturnType<typeof platformState>) {
  return checksFor(post, platforms).filter((c) => !c.ok);
}

export async function schedule(customerId: string, taskId: string, postId: string, actor: Actor) {
  requireStaff(actor);
  await ensureCalendarTask(customerId, taskId);
  const post = await findPost(customerId, taskId, postId);
  if (!['APPROVED', 'FAILED'].includes(post.status)) throw ApiError.badRequest(post.status === 'SCHEDULED' ? 'This post is already scheduled' : 'Only an approved post can be scheduled');
  if (!post.scheduledAt) throw ApiError.badRequest('Choose a date and time first');
  if (post.scheduledAt.getTime() < Date.now()) throw ApiError.badRequest('Pick a time in the future (or use Publish now)');
  const bad = failedChecks(post, platformState(await loadConnections(customerId)));
  if (bad.length) throw ApiError.badRequest(`Not ready to schedule: ${bad.map((c) => `${c.title} — ${c.detail}`).join('; ')}`);
  await prisma.contentPost.update({
    where: { id: post.id },
    data: {
      status: 'SCHEDULED',
      lastError: null,
      activity: withActivity(post, { label: `Scheduled for ${post.platforms.map((p) => PLATFORM_NAME[p as Platform] ?? p).join(' and ')}`, meta: stamp(actor), kind: 'plan' }),
    },
  });
  return { ok: true };
}

export async function unschedule(customerId: string, taskId: string, postId: string, actor: Actor) {
  requireStaff(actor);
  await ensureCalendarTask(customerId, taskId);
  const post = await findPost(customerId, taskId, postId);
  if (post.status !== 'SCHEDULED') throw ApiError.badRequest('This post is not scheduled');
  await prisma.contentPost.update({
    where: { id: post.id },
    data: { status: 'APPROVED', activity: withActivity(post, { label: 'Unscheduled', meta: stamp(actor), kind: 'info' }) },
  });
  return { ok: true };
}

/** Publish now (in the background — the page follows the status). */
export async function publishNow(customerId: string, taskId: string, postId: string, actor: Actor) {
  requireStaff(actor);
  await ensureCalendarTask(customerId, taskId);
  const post = await findPost(customerId, taskId, postId);
  if (!['APPROVED', 'SCHEDULED', 'FAILED'].includes(post.status)) throw ApiError.badRequest('Only an approved post can be published');
  const bad = failedChecks(post, platformState(await loadConnections(customerId)));
  if (bad.length) throw ApiError.badRequest(`Not ready to publish: ${bad.map((c) => `${c.title} — ${c.detail}`).join('; ')}`);
  const claimed = await claim(post.id, post.status);
  if (!claimed) throw ApiError.conflict('This post is already being published');
  void runPublish(post.id, actor.name).catch((err) => logger.error({ err, postId: post.id }, 'Content publish failed'));
  return { ok: true };
}

/** Move a post to PUBLISHING only if nobody else did first (scheduler and Publish now can race). */
async function claim(postId: string, from: string) {
  const r = await prisma.contentPost.updateMany({ where: { id: postId, status: from }, data: { status: 'PUBLISHING', lastError: null } });
  return r.count === 1;
}

/** Publish a claimed (PUBLISHING) post to each chosen platform not already published. */
async function runPublish(postId: string, trigger: string) {
  const post = await prisma.contentPost.findUnique({ where: { id: postId }, include: { logs: true } });
  if (!post || post.status !== 'PUBLISHING') return;
  const conns = await loadConnections(post.customerId);
  const conn = conns.meta;
  const targets = conn ? publish.resolveTargets(conn) : { fb: null, ig: null };
  let ttExpired = false;
  const expiredExtra = new Set<string>();
  const done = new Set(post.logs.filter((l) => l.result === 'PUBLISHED').map((l) => l.platform));
  const items = mediaItemsOf(post);
  const carousel = items.length >= 2 ? items.map((m) => ({ url: m.url, type: m.type })) : undefined;
  const content: publish.PublishContent = {
    message: composeMessage(post),
    mediaUrl: post.mediaUrl,
    mediaType: post.mediaType,
    firstComment: post.firstComment,
    carousel,
  };
  const errors: string[] = [];
  const notes: string[] = [];
  let expired = false;
  for (const p of post.platforms) {
    if (done.has(p)) continue;
    const name = PLATFORM_NAME[p as Platform] ?? p;
    try {
      let res: publish.PublishResult;
      if (p === 'fb') {
        if (!targets.fb?.token) throw new Error('No Facebook Page connected');
        res = await publish.publishFacebook(targets.fb.pageId, targets.fb.token, content);
      } else if (p === 'ig') {
        if (!targets.ig?.token) throw new Error('No Instagram account connected');
        res = await publish.publishInstagram(targets.ig.igId, targets.ig.token, content);
      } else if (p === 'tt') {
        if (!conns.tiktok) throw new Error('No TikTok account connected');
        if (!post.mediaUrl || !post.mediaType) throw new Error('TikTok needs an image or video');
        if (carousel?.some((m) => m.type?.startsWith('video/'))) throw new Error('TikTok carousels take photos only');
        res = await tiktok.publish(await tiktok.accessToken(conns.tiktok), {
          caption: content.message,
          title: post.title,
          mediaUrl: post.mediaUrl,
          mediaType: post.mediaType,
          mediaSize: post.mediaSize,
          photoUrls: carousel?.map((m) => m.url),
          settings: tiktokSettings(post.tiktok),
        });
        // TikTok has no "first comment" through its API.
        if (post.firstComment.trim()) res = { ...res, warning: [res.warning, 'TikTok does not allow apps to add a first comment'].filter(Boolean).join(' ') };
      } else if (p === 'li') {
        const lc = conns.linkedin;
        const orgId = lc ? extra.selectedId(lc) : null;
        if (!lc || !orgId) throw new Error('No LinkedIn company Page connected');
        if (carousel?.some((m) => m.type?.startsWith('video/'))) throw new Error('LinkedIn carousels take images only');
        res = await linkedin.publish(await linkedin.accessToken(lc), {
          orgId,
          text: content.message,
          title: post.title,
          mediaUrl: post.mediaUrl,
          mediaType: post.mediaType,
          mediaSize: post.mediaSize,
          imageUrls: carousel?.map((m) => m.url),
        });
        if (post.firstComment.trim()) res = { ...res, warning: 'The first comment was not added on LinkedIn (not available to apps)' };
      } else if (p === 'yt') {
        const yc = conns.youtube;
        if (!yc) throw new Error('No YouTube channel connected');
        if (carousel) throw new Error('YouTube does not take carousels');
        if (!post.mediaUrl || !post.mediaType?.startsWith('video/')) throw new Error('YouTube needs a video');
        const y = youtubeSettings(post.youtube, post.title);
        const tags = (post.hashtags.match(/#[\p{L}\p{N}_]+/gu) ?? []).map((t) => t.slice(1));
        res = await youtube.upload(await google.accessToken(yc), {
          title: y.title.slice(0, YT.title),
          description: content.message,
          tags,
          mediaUrl: post.mediaUrl,
          mediaType: post.mediaType,
          mediaSize: post.mediaSize,
          settings: y,
        });
        if (post.firstComment.trim()) res = { ...res, warning: [res.warning, 'The first comment was not added on YouTube'].filter(Boolean).join(' ') };
      } else throw new Error('This platform cannot be published to');
      await prisma.contentPublishLog.create({
        data: { postId, taskId: post.taskId, customerId: post.customerId, platform: p, result: 'PUBLISHED', externalId: res.externalId, permalink: res.permalink, error: res.warning ?? null, trigger },
      });
      if (res.warning) notes.push(`${name}: ${res.warning}`);
    } catch (err) {
      const msg = (err as Error).message.slice(0, 500);
      if (err instanceof meta.MetaError && err.expired) expired = true;
      if (err instanceof tiktok.TikTokError && err.expired) ttExpired = true;
      if (err instanceof ConnectionError && err.expired) expiredExtra.add(p === 'li' ? 'linkedin' : 'youtube');
      errors.push(`${name}: ${msg}`);
      await prisma.contentPublishLog.create({ data: { postId, taskId: post.taskId, customerId: post.customerId, platform: p, result: 'FAILED', error: msg, trigger } });
    }
  }
  if (ttExpired && conns.tiktok) {
    await prisma.socialConnection.update({ where: { id: conns.tiktok.id }, data: { status: 'EXPIRED', lastError: 'Connection expired while publishing' } }).catch(() => undefined);
  }
  for (const prov of expiredExtra) {
    const c = prov === 'linkedin' ? conns.linkedin : conns.youtube;
    if (c) await prisma.socialConnection.update({ where: { id: c.id }, data: { status: 'EXPIRED', lastError: 'Connection expired while publishing' } }).catch(() => undefined);
  }
  if (expired && conn) {
    await prisma.socialConnection.update({ where: { id: conn.id }, data: { status: 'EXPIRED', lastError: 'Connection expired while publishing' } }).catch(() => undefined);
  }
  const who = trigger === 'auto' ? 'Auto-publish' : trigger;
  const fresh = await prisma.contentPost.findUnique({ where: { id: postId }, select: { activity: true } });
  const ok = errors.length === 0;
  await prisma.contentPost.update({
    where: { id: postId },
    data: {
      status: ok ? 'PUBLISHED' : 'FAILED',
      publishedAt: ok ? new Date() : undefined,
      lastError: ok ? (notes.length ? notes.join('; ') : null) : errors.join('; '),
      activity: withActivity(fresh ?? post, ok ? { label: 'Published', meta: stamp(who), kind: 'good' } : { label: `Failed to publish — ${errors.join('; ')}`, meta: stamp(who), kind: 'bad' }),
    },
  });
}

/**
 * How late a scheduled post may still go out on its own (covers a restart or a
 * deploy). Anything older is never auto-published — it waits for Publish now.
 */
const AUTO_PUBLISH_GRACE_MS = 30 * 60_000;

/** True when the team unscheduled the post (or removed its time) after it was last approved. */
function unscheduledSinceApproval(activity: Prisma.JsonValue) {
  const list = Array.isArray(activity) ? (activity as unknown as ActivityItem[]) : [];
  for (let i = list.length - 1; i >= 0; i--) {
    const label = list[i]?.label ?? '';
    if (label === 'Unscheduled' || label === 'Schedule removed') return true;
    if (label.startsWith('Approved')) return false;
  }
  return false;
}

/**
 * Approved posts with an upcoming time are scheduled as soon as they can be —
 * e.g. once the customer's accounts are connected and every pre-publish check
 * passes. Past-dated posts are never touched, nor posts the team unscheduled.
 */
async function scheduleApprovedUpcoming() {
  const rows = await prisma.contentPost.findMany({
    where: { status: 'APPROVED', approvedAt: { not: null }, scheduledAt: { gt: new Date(Date.now() + 60_000) }, task: { showContentCalendar: true } },
    orderBy: { scheduledAt: 'asc' },
    take: 50,
  });
  const states = new Map<string, ReturnType<typeof platformState>>();
  let scheduled = 0;
  for (const post of rows) {
    if (!post.platforms.length || unscheduledSinceApproval(post.activity)) continue;
    let st = states.get(post.customerId);
    if (!st) {
      st = platformState(await loadConnections(post.customerId));
      states.set(post.customerId, st);
    }
    if (failedChecks(post, st).length) continue;
    const r = await prisma.contentPost.updateMany({
      where: { id: post.id, status: 'APPROVED', updatedAt: post.updatedAt },
      data: {
        status: 'SCHEDULED',
        lastError: null,
        activity: withActivity(post, { label: `Scheduled automatically for ${post.platforms.map((p) => PLATFORM_NAME[p as Platform] ?? p).join(' and ')}`, meta: stamp('Auto-schedule'), kind: 'plan' }),
      },
    });
    scheduled += r.count;
  }
  return scheduled;
}

/**
 * Scheduler (every minute): schedule approved upcoming posts that are now ready,
 * then publish scheduled posts whose time has just come on tasks with
 * auto-publish on — only within the grace window, so a past-dated post never
 * goes out on its own. Posts left PUBLISHING by a restart are marked failed so
 * they can be retried (only platforms not yet published are tried again).
 */
export async function runDueContentPosts() {
  const autoScheduled = await scheduleApprovedUpcoming().catch((err) => {
    logger.error({ err }, 'Content auto-schedule failed');
    return 0;
  });
  const stuckBefore = new Date(Date.now() - 20 * 60_000);
  const stuck = await prisma.contentPost.findMany({ where: { status: 'PUBLISHING', updatedAt: { lt: stuckBefore } }, select: { id: true, activity: true } });
  for (const s of stuck) {
    await prisma.contentPost.update({
      where: { id: s.id },
      data: { status: 'FAILED', lastError: 'Publishing was interrupted — press Publish now to retry', activity: withActivity(s, { label: 'Publishing was interrupted', meta: stamp('Auto-publish'), kind: 'bad' }) },
    });
  }
  const due = await prisma.contentPost.findMany({
    where: { status: 'SCHEDULED', scheduledAt: { lte: new Date(), gte: new Date(Date.now() - AUTO_PUBLISH_GRACE_MS) }, task: { showContentCalendar: true, contentAutoPublish: true } },
    select: { id: true },
    orderBy: { scheduledAt: 'asc' },
    take: 20,
  });
  for (const d of due) {
    if (!(await claim(d.id, 'SCHEDULED'))) continue;
    await runPublish(d.id, 'auto').catch((err) => logger.error({ err, postId: d.id }, 'Auto-publish failed'));
  }
  return { scheduled: autoScheduled, published: due.length, recovered: stuck.length };
}
