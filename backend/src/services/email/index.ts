import nodemailer, { type Transporter } from 'nodemailer';
import MailComposer from 'nodemailer/lib/mail-composer/index.js';
import { env, isProd } from '../../config/env.js';
import { ApiError } from '../../utils/ApiError.js';
import { logger } from '../../config/logger.js';
import { isDemoContext } from '../../config/prisma.js';

/** The demo portal sends no email except the invoice email (see deliverEmail) — the rest are logged and dropped. */
function skippedForDemo(msg: EmailMessage): boolean {
  if (!isDemoContext()) return false;
  logger.info({ subject: msg.subject }, '✉️  Demo portal — email not sent');
  return true;
}

/** The seeded demo customers use made-up `@….demo` addresses that can never be delivered. */
export const isPlaceholderAddress = (email: string) => /\.demo$/i.test(email.trim());

/**
 * A send the demo portal is allowed to make (the invoice email) goes only to real
 * addresses someone typed into the demo customer; the seed's `@….demo`
 * placeholders are dropped. With none left, the admin is told why instead of
 * seeing a success that never arrives.
 */
function demoRecipientsOnly(msg: EmailMessage): EmailMessage {
  const real = (value?: string) =>
    (value ?? '')
      .split(',')
      .map((e) => e.trim())
      .filter((e) => e && !isPlaceholderAddress(e));
  const [to, ...rest] = [...real(msg.to), ...real(msg.cc)];
  if (!to) {
    throw ApiError.badRequest(
      'This demo customer only has sample @….demo email addresses. Add a real billing or contact email to the demo customer to receive the invoice.'
    );
  }
  logger.info({ subject: msg.subject, to }, '✉️  Demo portal — sending invoice email');
  return { ...msg, to, cc: rest.length ? rest.join(', ') : undefined };
}

/**
 * Provider-agnostic email abstraction. Development logs to the console; set
 * EMAIL_PROVIDER=graph (Microsoft 365), brevo or smtp to send for real. Credentials
 * stay in env — no secrets in code.
 */
export interface EmailMessage {
  /** One address, or several joined with commas. */
  to: string;
  subject: string;
  html: string;
  text?: string;
  /** Carbon-copy recipients (e.g. the customer's linked client-account email). */
  cc?: string;
  /** Overrides EMAIL_REPLY_TO for this message. */
  replyTo?: string;
  /** Sender display name for this message (e.g. "EG Eloma | Invoice"); defaults to the provider's own. */
  fromName?: string;
  /** A calendar invite (iCalendar) — Gmail/Outlook add it to the recipient's calendar. */
  icalEvent?: { method: string; filename?: string; content: string };
}

export interface EmailProvider {
  readonly name: string;
  send(msg: EmailMessage): Promise<void>;
}

/** Microsoft 365 (Graph) app credentials. */
const m365 = {
  tenantId: env.M365_TENANT_ID,
  clientId: env.M365_CLIENT_ID,
  clientSecret: env.M365_CLIENT_SECRET,
};

/** Common From header — a display name plus the sending address. */
function fromHeader(name: string | undefined = env.EMAIL_FROM_NAME): string {
  return name ? `${name} <${env.EMAIL_FROM}>` : env.EMAIL_FROM;
}

class ConsoleProvider implements EmailProvider {
  readonly name = 'console';
  async send(msg: EmailMessage): Promise<void> {
    logger.info(
      { to: msg.to, cc: msg.cc, subject: msg.subject, from: fromHeader(msg.fromName) },
      `📧 [email:console] ${msg.text ?? msg.subject}`
    );
  }
}

/**
 * Real SMTP send via the admin mailbox. Authenticated sends from a domain with
 * SPF/DKIM/DMARC configured land in the inbox rather than spam/junk. A plain
 * text part is always included alongside the HTML — text-only-less messages are
 * a classic spam signal.
 */
class SmtpProvider implements EmailProvider {
  readonly name = 'smtp';
  private transport: Transporter;

  constructor() {
    this.transport = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE, // true for 465, false for 587 (STARTTLS)
      auth:
        env.SMTP_USER && env.SMTP_PASS
          ? { user: env.SMTP_USER, pass: env.SMTP_PASS }
          : undefined,
    });
  }

  async send(msg: EmailMessage): Promise<void> {
    await this.transport.sendMail({
      from: fromHeader(msg.fromName ?? env.EMAIL_FROM_NAME),
      to: msg.to,
      cc: msg.cc,
      replyTo: msg.replyTo ?? env.EMAIL_REPLY_TO ?? env.EMAIL_FROM,
      subject: msg.subject,
      html: msg.html,
      // Fall back to a stripped-down text part so every message is multipart.
      text: msg.text ?? msg.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
      // A calendar invite the recipient's mail client adds to their calendar.
      icalEvent: msg.icalEvent
        ? { method: msg.icalEvent.method, filename: msg.icalEvent.filename ?? 'invite.ics', content: msg.icalEvent.content }
        : undefined,
      // Bounce/return-path is EMAIL_FROM, not SMTP_USER: DMARC aligns the
      // return-path domain against the From: domain, and with a relay (Brevo,
      // SES, Mailgun) the SMTP login is the provider's own address — using it
      // here breaks alignment and lands the mail in spam. With a mailbox relay
      // (M365/Google) the two are the same address anyway.
      // Naming an envelope replaces the recipient list, so `cc` must be
      // repeated here or the CC'd address is never actually delivered to.
      envelope: { from: env.EMAIL_FROM, to: [msg.to, msg.cc].filter(Boolean).join(',') },
    });
  }
}

/** Split a comma-joined recipient list into Brevo's `[{ email }]` shape. */
function toAddressList(value?: string): Array<{ email: string }> | undefined {
  if (!value) return undefined;
  const list = value
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean)
    .map((email) => ({ email }));
  return list.length ? list : undefined;
}

/**
 * Brevo transactional email over its HTTP API (https://api.brevo.com/v3/smtp/email).
 * Unlike the SMTP relay, the API authenticates with an api-key and is NOT subject
 * to Brevo's "Authorized IPs" restriction — so it sends from any host (incl. Azure
 * App Service) without whitelisting outbound IPs. Uses the global fetch (Node 18+).
 */
class BrevoApiProvider implements EmailProvider {
  readonly name = 'brevo';
  constructor(private readonly apiKey: string) {}

  async send(msg: EmailMessage): Promise<void> {
    const text =
      msg.text ?? msg.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const payload: Record<string, unknown> = {
      sender: { email: env.EMAIL_FROM, ...((msg.fromName ?? env.EMAIL_FROM_NAME) ? { name: msg.fromName ?? env.EMAIL_FROM_NAME } : {}) },
      to: toAddressList(msg.to),
      cc: toAddressList(msg.cc),
      replyTo: { email: msg.replyTo ?? env.EMAIL_REPLY_TO ?? env.EMAIL_FROM },
      subject: msg.subject,
      htmlContent: msg.html,
      textContent: text,
      // A calendar invite goes as a base64 .ics attachment (the API has no
      // dedicated icalEvent field like nodemailer does).
      ...(msg.icalEvent
        ? {
            attachment: [
              {
                name: msg.icalEvent.filename ?? 'invite.ics',
                content: Buffer.from(msg.icalEvent.content, 'utf-8').toString('base64'),
              },
            ],
          }
        : {}),
    };

    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': this.apiKey,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Brevo API ${res.status}: ${body}`);
    }
  }
}

/**
 * Microsoft 365 mailbox send over Microsoft Graph (POST /users/{from}/sendMail),
 * authenticated as an Entra ID app with the client-credentials flow. Used for
 * every email when EMAIL_PROVIDER=graph (sent as EMAIL_FROM), and for
 * password-reset / sign-in-code emails whenever M365_* is set. Unlike SMTP
 * AUTH this needs no mailbox password and is not affected by Microsoft retiring
 * basic auth for client submission.
 */
class GraphMailProvider implements EmailProvider {
  readonly name = 'microsoft-graph';
  private token: { value: string; expiresAt: number } | null = null;

  constructor(
    private readonly tenantId: string,
    private readonly clientId: string,
    private readonly clientSecret: string,
    private readonly from: string,
    private readonly fromName: string,
    /** Keep a copy in the mailbox's Sent Items (off for security mail). */
    private readonly saveToSentItems: boolean
  ) {}

  private async accessToken(): Promise<string> {
    // Reuse the token until a minute before it expires (they last ~1 hour).
    if (this.token && Date.now() < this.token.expiresAt - 60_000) return this.token.value;
    const res = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(this.tenantId)}/oauth2/v2.0/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: this.clientId,
        client_secret: this.clientSecret,
        scope: 'https://graph.microsoft.com/.default',
        grant_type: 'client_credentials',
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Microsoft sign-in ${res.status}: ${body}`);
    }
    const data = (await res.json()) as { access_token: string; expires_in: number };
    this.token = { value: data.access_token, expiresAt: Date.now() + data.expires_in * 1000 };
    return data.access_token;
  }

  async send(msg: EmailMessage): Promise<void> {
    const recipients = (value?: string) =>
      (value ?? '')
        .split(',')
        .map((e) => e.trim())
        .filter(Boolean)
        .map((address) => ({ emailAddress: { address } }));
    const replyTo = msg.replyTo || env.EMAIL_REPLY_TO || undefined;
    // Exchange replaces the JSON `from.name` with the mailbox's own display name,
    // so a message with its own sender name ("EG Eloma | Login") is sent as raw
    // MIME instead, where the From header — display name included — is kept.
    if (msg.fromName) return this.sendMime(msg, replyTo);
    const res = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(this.from)}/sendMail`, {
      method: 'POST',
      headers: { authorization: `Bearer ${await this.accessToken()}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        message: {
          subject: msg.subject,
          body: { contentType: 'HTML', content: msg.html },
          from: { emailAddress: { address: this.from, name: msg.fromName ?? this.fromName } },
          toRecipients: recipients(msg.to),
          ccRecipients: recipients(msg.cc),
          ...(replyTo ? { replyTo: recipients(replyTo) } : {}),
          // A calendar invite goes as an .ics attachment (Graph has no icalEvent field).
          ...(msg.icalEvent
            ? {
                attachments: [
                  {
                    '@odata.type': '#microsoft.graph.fileAttachment',
                    name: msg.icalEvent.filename ?? 'invite.ics',
                    contentType: `text/calendar; method=${msg.icalEvent.method}`,
                    contentBytes: Buffer.from(msg.icalEvent.content, 'utf-8').toString('base64'),
                  },
                ],
              }
            : {}),
        },
        saveToSentItems: this.saveToSentItems,
      }),
    });
    // Graph answers 202 Accepted with an empty body on success.
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Microsoft Graph sendMail ${res.status}: ${body}`);
    }
  }

  /** sendMail with a base64 MIME body. Graph always keeps a copy in Sent Items for these. */
  private async sendMime(msg: EmailMessage, replyTo: string | undefined): Promise<void> {
    const mime = await new MailComposer({
      from: { name: msg.fromName ?? this.fromName, address: this.from },
      to: msg.to,
      cc: msg.cc,
      replyTo,
      subject: msg.subject,
      html: msg.html,
      text: msg.text ?? msg.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
      icalEvent: msg.icalEvent
        ? { method: msg.icalEvent.method, filename: msg.icalEvent.filename ?? 'invite.ics', content: msg.icalEvent.content }
        : undefined,
    })
      .compile()
      .build();
    const res = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(this.from)}/sendMail`, {
      method: 'POST',
      headers: { authorization: `Bearer ${await this.accessToken()}`, 'content-type': 'text/plain' },
      body: mime.toString('base64'),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Microsoft Graph sendMail (MIME) ${res.status}: ${body}`);
    }
  }
}

// Placeholder for API-based providers — implement when enabling one.
class UnconfiguredProvider implements EmailProvider {
  constructor(readonly name: string) {}
  async send(): Promise<void> {
    logger.warn(`Email provider "${this.name}" is not configured — email skipped`);
  }
}

/**
 * Why the configured provider cannot actually deliver, or null when it can.
 *
 * A misconfigured provider used to degrade quietly to the console one, which made
 * "Send invoice" report success and mark the invoice SENT while nothing was ever
 * emailed. The reason is kept so the send path can fail loudly instead.
 */
let undeliverableReason: string | null = null;

function build(): EmailProvider {
  switch (env.EMAIL_PROVIDER) {
    case 'console':
      // Deliberate in development. In production it means no email was ever
      // configured, which must not look like a successful send.
      if (isProd) {
        undeliverableReason =
          'EMAIL_PROVIDER is "console", which only logs. Set EMAIL_PROVIDER=graph with M365_TENANT_ID/CLIENT_ID/CLIENT_SECRET (or =brevo with EMAIL_API_KEY, or =smtp with SMTP_HOST/USER/PASS).';
      }
      return new ConsoleProvider();
    case 'graph':
      if (!m365.tenantId || !m365.clientId || !m365.clientSecret) {
        undeliverableReason = 'EMAIL_PROVIDER=graph but M365_TENANT_ID, M365_CLIENT_ID or M365_CLIENT_SECRET is not set.';
        logger.warn('EMAIL_PROVIDER=graph but M365_* is incomplete — email cannot be delivered');
        return new ConsoleProvider();
      }
      // Sent Items keeps a copy of every invoice/notification in the shared mailbox.
      return new GraphMailProvider(
        m365.tenantId,
        m365.clientId,
        m365.clientSecret,
        env.EMAIL_FROM,
        env.EMAIL_FROM_NAME,
        true
      );
    case 'brevo':
      if (!env.EMAIL_API_KEY) {
        undeliverableReason = 'EMAIL_PROVIDER=brevo but EMAIL_API_KEY is not set.';
        logger.warn('EMAIL_PROVIDER=brevo but EMAIL_API_KEY is unset — email cannot be delivered');
        return new ConsoleProvider();
      }
      return new BrevoApiProvider(env.EMAIL_API_KEY);
    case 'smtp':
      if (!env.SMTP_HOST) {
        undeliverableReason = 'EMAIL_PROVIDER=smtp but SMTP_HOST is not set.';
        logger.warn('EMAIL_PROVIDER=smtp but SMTP_HOST is unset — email cannot be delivered');
        return new ConsoleProvider();
      }
      return new SmtpProvider();
    default:
      undeliverableReason = `EMAIL_PROVIDER="${env.EMAIL_PROVIDER}" is not a provider this build knows (console, graph, brevo, smtp).`;
      return new UnconfiguredProvider(env.EMAIL_PROVIDER);
  }
}

export const emailProvider = build();

/** Whether email can actually leave the building, and why not when it cannot. */
export function emailStatus(): {
  provider: string;
  canDeliver: boolean;
  reason: string | null;
  from: string;
} {
  return {
    provider: env.EMAIL_PROVIDER,
    canDeliver: undeliverableReason === null,
    reason: undeliverableReason,
    from: fromHeader(),
  };
}

// Say it once at boot, so the App Service log stream shows the truth rather than
// leaving a silent misconfiguration to be discovered by a customer not replying.
if (undeliverableReason) {
  logger.error(
    { provider: env.EMAIL_PROVIDER, reason: undeliverableReason },
    '✉️  Email is NOT deliverable — invoices and notifications will fail to send'
  );
} else {
  logger.info({ provider: env.EMAIL_PROVIDER, from: fromHeader() }, '✉️  Email provider ready');
}

/**
 * Password-reset emails go out from the Microsoft 365 no-reply mailbox when the
 * Graph app is configured. Until then they fall back to the main provider, so a
 * missing setting never stops people from resetting their password.
 */
const resetFrom = env.RESET_EMAIL_FROM || env.EMAIL_FROM;
const resetProvider: EmailProvider =
  m365.tenantId && m365.clientId && m365.clientSecret
    ? new GraphMailProvider(
        m365.tenantId,
        m365.clientId,
        m365.clientSecret,
        resetFrom,
        env.RESET_EMAIL_FROM_NAME,
        // Reset links and sign-in codes are not kept in Sent Items.
        false
      )
    : emailProvider;

if (resetProvider === emailProvider) {
  logger.warn(
    { provider: env.EMAIL_PROVIDER },
    '✉️  Password-reset email: M365_* not set — sending through EMAIL_PROVIDER instead of Microsoft 365'
  );
} else {
  logger.info({ provider: resetProvider.name, from: resetFrom }, '✉️  Password-reset email provider ready');
}

/** Fire-and-forget password-reset send through the Microsoft 365 no-reply mailbox. */
export function sendResetEmail(msg: EmailMessage): void {
  if (skippedForDemo(msg)) return;
  resetProvider
    .send(msg)
    .catch((err) => logger.error({ err, to: msg.to, provider: resetProvider.name }, 'Password-reset email send failed'));
}

/**
 * Awaitable send through the same no-reply mailbox as password resets — for
 * security mail the caller must know arrived (the sign-in code). Throws an
 * ApiError so the person signing in sees why no code came.
 */
export async function deliverSecurityEmail(msg: EmailMessage): Promise<void> {
  if (skippedForDemo(msg)) return;
  if (resetProvider === emailProvider && undeliverableReason) {
    throw ApiError.internal(`Email is not configured, so the sign-in code could not be sent. ${undeliverableReason}`);
  }
  try {
    await resetProvider.send(msg);
  } catch (err) {
    logger.error({ err, to: msg.to, provider: resetProvider.name }, 'Sign-in code email send failed');
    throw ApiError.badGateway('We could not email your sign-in code. Please try again in a moment.');
  }
}

/** Fire-and-forget send — never breaks the primary flow (used by notifications). */
export function sendEmail(msg: EmailMessage): void {
  if (skippedForDemo(msg)) return;
  emailProvider.send(msg).catch((err) => logger.error({ err }, 'Email send failed'));
}

/**
 * Awaitable send — resolves on success, throws on failure. Use this when the
 * caller (e.g. an admin clicking "Send invoice") needs to report the outcome.
 *
 * Refuses outright when the provider cannot deliver, so a misconfiguration
 * surfaces as a visible failure instead of an invoice quietly marked as sent.
 */
export async function deliverEmail(
  msg: EmailMessage,
  opts: { allowInDemo?: boolean } = {}
): Promise<void> {
  if (isDemoContext()) {
    if (!opts.allowInDemo) {
      skippedForDemo(msg);
      return;
    }
    msg = demoRecipientsOnly(msg);
  }
  if (undeliverableReason) {
    // ApiError, not a plain Error: the handler echoes an ApiError's message to the
    // caller, while a plain one becomes an opaque "Internal server error" in
    // production — which is how this failure stayed invisible in the first place.
    throw ApiError.internal(`Email is not configured, so nothing was sent. ${undeliverableReason}`);
  }
  try {
    await emailProvider.send(msg);
  } catch (err) {
    // Same reasoning: a provider's own error (a rejected key, a blocked IP, a
    // refused recipient) is a plain Error, so it would reach the admin as an
    // opaque 500. Log it with context and pass the provider's own words on.
    const detail = err instanceof Error ? err.message : String(err);
    logger.error(
      { err, to: msg.to, cc: msg.cc, provider: env.EMAIL_PROVIDER },
      'Email delivery failed'
    );
    throw ApiError.badGateway(`The email provider rejected the message: ${detail}`);
  }
}
