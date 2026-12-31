import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  // Separate database behind the admin "Demo" portal (sample data for showing
  // the product to prospects). Must be a different database from DATABASE_URL —
  // the server refuses to enable the demo otherwise. Unset = demo disabled.
  DEMO_DATABASE_URL: z.string().optional(),

  JWT_SECRET: z.string().min(8, 'JWT_SECRET must be set'),
  JWT_REFRESH_SECRET: z.string().min(8, 'JWT_REFRESH_SECRET must be set'),
  // Key for encrypting admin-provisioned client passwords so an admin can reveal
  // them. 32-byte key as 64 hex chars or base64. Without it, credential reveal is
  // disabled (logins still work — they use the argon2 hash).
  CREDENTIAL_ENC_KEY: z.string().optional(),
  JWT_ACCESS_EXPIRES: z.string().default('15m'),
  JWT_REFRESH_EXPIRES: z.string().default('7d'),
  // Emailed one-time code after the password on every login. 'off' is an
  // emergency switch (e.g. email is down) that restores password-only login.
  LOGIN_OTP: z.enum(['on', 'off']).default('on'),
  // Customers (by their client ID, e.g. EGD-2627-5002) whose client logins skip
  // the emailed code — for the demo customer, so a reviewer (e.g. Meta App
  // Review) can sign in. Comma separated; empty = nobody is exempt.
  LOGIN_OTP_EXEMPT_CUSTOMERS: z
    .string()
    .default('')
    .transform((v) => v.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)),

  SUPER_ADMIN_EMAIL: z.string().email().default('admin@egdigital.com.au'),
  SUPER_ADMIN_PASSWORD: z.string().default('ChangeMe!2026'),
  SUPER_ADMIN_FIRST_NAME: z.string().default('EG'),
  SUPER_ADMIN_LAST_NAME: z.string().default('Admin'),

  STORAGE_DRIVER: z.enum(['local', 'azure']).default('local'),
  AZURE_STORAGE_CONNECTION_STRING: z.string().optional(),
  AZURE_STORAGE_CONTAINER: z.string().default('eg-digital'),

  PAYMENT_PROVIDER: z.string().default('mock'),
  PAYMENT_SECRET_KEY: z.string().optional(),
  PAYMENT_WEBHOOK_SECRET: z.string().optional(),
  PAYMENT_PUBLIC_BASE_URL: z.string().default('http://localhost:5173'),

  // 'console' (dev), 'graph' (Microsoft 365 mailbox via Microsoft Graph — uses
  // the M365_* app below and sends as EMAIL_FROM), 'brevo', or 'smtp'. When
  // the chosen provider's settings are missing, email is reported undeliverable.
  EMAIL_PROVIDER: z.string().default('console'),
  EMAIL_API_KEY: z.string().optional(),
  // The visible sender. For best inbox delivery this should be a real, hosted
  // mailbox on a domain with SPF + DKIM + DMARC (e.g. the admin's address).
  EMAIL_FROM: z.string().default('help@egeloma.com'),
  EMAIL_FROM_NAME: z.string().default('EG Eloma'),
  // Where replies go if it differs from EMAIL_FROM (e.g. a no-reply sender).
  EMAIL_REPLY_TO: z.string().optional(),

  // ── SMTP transport (EMAIL_PROVIDER=smtp) ───────────────
  // Use the admin mailbox's SMTP host + an app password. Authenticated sends
  // from a domain with SPF/DKIM/DMARC land in the inbox, not spam.
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_SECURE: z
    .string()
    .default('false')
    .transform((v) => v.toLowerCase() === 'true' || v === '1'),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),

  // ── Microsoft 365 via Microsoft Graph ──
  // An Entra ID app registration holding the application permission Mail.Send
  // (admin-consented). With EMAIL_PROVIDER=graph every email is sent through it
  // as EMAIL_FROM. Password-reset and sign-in-code emails always use it when all
  // three M365_* values are set, sent as RESET_EMAIL_FROM (defaults to
  // EMAIL_FROM); until then they go through EMAIL_PROVIDER.
  RESET_EMAIL_FROM: z.string().optional(),
  RESET_EMAIL_FROM_NAME: z.string().default('EG Eloma'),
  // Sender for invoice / billing emails (e.g. billing@egeloma.com). Unset = EMAIL_FROM.
  // With Microsoft 365 the recipient sees that mailbox's own display name.
  BILLING_EMAIL_FROM: z.string().optional(),
  M365_TENANT_ID: z.string().optional(),
  M365_CLIENT_ID: z.string().optional(),
  M365_CLIENT_SECRET: z.string().optional(),

  APP_URL: z.string().default('http://localhost:5173'),
  /** Absolute URL of the logo in email headers (must be publicly reachable by mail clients). */
  EMAIL_LOGO_URL: z.string().default('https://portal.egeloma.com/eg-eloma-logo.png'),
  /** Public web address shown and linked in email footers (login, privacy, terms). */
  PUBLIC_PORTAL_URL: z.string().default('https://portal.egeloma.com'),
  /** The square EG Eloma bird mark used in the invoice email header. */
  EMAIL_MARK_URL: z.string().default('https://portal.egeloma.com/eg-eloma-mark.png'),

  // Cron jobs (billing, overdue sweep, reminders, token cleanup) write to the
  // database. Local dev shares the production DB, so set this to false locally
  // or a dev server would bill/sweep alongside the live one.
  SCHEDULER_ENABLED: z
    .string()
    .default('true')
    .transform((v) => v.toLowerCase() !== 'false' && v !== '0'),

  // Automatic invoicing (advance billing on the 1st, invoice rollover, and the
  // instant first invoice when products are assigned). OFF by default: admins
  // raise and send every invoice manually. While off nothing is generated or
  // emailed and no billing cursor is touched.
  AUTO_INVOICING_ENABLED: z
    .string()
    .default('false')
    .transform((v) => v.toLowerCase() === 'true' || v === '1'),
  // Required to turn automatic invoicing back on (YYYY-MM-DD, ideally a 1st).
  // Billing periods that start before this date are passed unbilled — nothing
  // missed while it was off is caught up. Enabled without a valid date, the
  // jobs bill nothing (fail safe).
  AUTO_INVOICING_START_DATE: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'AUTO_INVOICING_START_DATE must be YYYY-MM-DD')
    .optional()
    .or(z.literal('').transform(() => undefined)),

  // ── Geocoding (address auto-fill) ──────────────────────
  // z.coerce.boolean() would read the string "false" as true — parse explicitly.
  GEOCODING_ENABLED: z
    .string()
    .default('true')
    .transform((v) => v.toLowerCase() !== 'false' && v !== '0'),
  GEOCODER_URL: z.string().url().default('https://nominatim.openstreetmap.org'),
  GEOCODER_USER_AGENT: z.string().default('EG-Digital-SaaS/1.0 (admin address autofill)'),
  GEOCODER_EMAIL: z.string().optional(),
  // When set, address search/reverse lookups use Google's Geocoding API instead
  // of Nominatim. The key stays server-side — it is never shipped to the browser.
  // Restrict it to the Geocoding API (and by IP) in the Google Cloud console.
  GOOGLE_MAPS_API_KEY: z.string().optional(),

  // ── ABN lookup (Australian Business Register) ──────────
  // The GUID is issued per registered party at
  // https://abr.business.gov.au/Documentation/WebServiceRegistration
  ABN_LOOKUP_ENABLED: z
    .string()
    .default('true')
    .transform((v) => v.toLowerCase() !== 'false' && v !== '0'),
  ABR_URL: z.string().url().default('https://abr.business.gov.au'),
  ABR_GUID: z.string().optional(),
  ABR_USER_AGENT: z.string().default('EG-Digital-SaaS/1.0 (customer ABN autofill)'),

  // ── Social Media Dashboard: Meta (Facebook, Instagram, Meta Ads) login ──
  // From the Meta developer app (developers.facebook.com → the app → Settings →
  // Basic). Until both are set the dashboard shows "Connect" as unavailable.
  // META_REDIRECT_URI must be added to the app's "Valid OAuth Redirect URIs":
  // <API base>/api/social/oauth/meta/callback. Tokens are stored encrypted with
  // CREDENTIAL_ENC_KEY, so that must be set too.
  META_APP_ID: z.string().optional(),
  META_APP_SECRET: z.string().optional(),
  META_REDIRECT_URI: z.string().optional(),
  META_GRAPH_VERSION: z.string().default('v23.0'),
  // "Facebook Login for Business" configuration (Business-type apps). When set,
  // the login asks for the permissions and assets chosen in that configuration
  // and META_SCOPES is not sent.
  META_CONFIG_ID: z.string().optional(),
  META_SCOPES: z
    .string()
    .default(
      'pages_show_list,pages_read_engagement,read_insights,instagram_basic,instagram_manage_insights,ads_read,business_management,' +
        // Content Calendar publishing (posts and their first comment).
        'pages_manage_posts,pages_manage_engagement,instagram_content_publish,instagram_manage_comments'
    ),

  // ── TikTok (Social Media Dashboard figures + Content Calendar publishing) ──
  // From the TikTok for Developers app (developers.tiktok.com → the app →
  // Credentials). Until both keys and the redirect are set, TikTok shows
  // "Connect" as unavailable. TIKTOK_REDIRECT_URI must be added to the app's
  // Login Kit redirect URIs: <API base>/api/social/oauth/tiktok/callback.
  // Tokens are stored encrypted with CREDENTIAL_ENC_KEY.
  TIKTOK_CLIENT_KEY: z.string().optional(),
  TIKTOK_CLIENT_SECRET: z.string().optional(),
  TIKTOK_REDIRECT_URI: z.string().optional(),
  TIKTOK_SCOPES: z.string().default('user.info.basic,user.info.profile,user.info.stats,video.list,video.publish'),

  // ── LinkedIn (Company Page figures + Content Calendar publishing) ──
  // From the LinkedIn developer app (linkedin.com/developers → the app → Auth).
  // Needs the "Community Management API" product. LINKEDIN_REDIRECT_URI must be
  // added to the app's Authorized redirect URLs:
  // <API base>/api/social/oauth/linkedin/callback.
  LINKEDIN_CLIENT_ID: z.string().optional(),
  LINKEDIN_CLIENT_SECRET: z.string().optional(),
  LINKEDIN_REDIRECT_URI: z.string().optional(),
  LINKEDIN_SCOPES: z.string().default('r_basicprofile r_organization_social w_organization_social rw_organization_admin'),
  // LinkedIn's versioned REST API (YYYYMM). Each version is supported for about a year.
  LINKEDIN_API_VERSION: z.string().default('202606'),

  // ── Google (YouTube + Google Ads) ──
  // One OAuth client from Google Cloud Console (APIs & Services → Credentials →
  // OAuth client ID, type Web application). GOOGLE_REDIRECT_URI must be added to
  // its Authorized redirect URIs: <API base>/api/social/oauth/google/callback.
  // YouTube needs the YouTube Data API v3 and YouTube Analytics API enabled.
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GOOGLE_REDIRECT_URI: z.string().optional(),
  YOUTUBE_SCOPES: z
    .string()
    .default(
      'https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/yt-analytics.readonly https://www.googleapis.com/auth/youtube.upload'
    ),
  // Google Ads also needs the Google Ads API enabled and a developer token from
  // the manager (MCC) account's API Center. GOOGLE_ADS_LOGIN_CUSTOMER_ID is the
  // manager account id (digits only) when client accounts are reached through it.
  GOOGLE_ADS_DEVELOPER_TOKEN: z.string().optional(),
  GOOGLE_ADS_LOGIN_CUSTOMER_ID: z.string().optional(),
  // Google Ads API versions are retired about a year after release — update when Google announces a sunset.
  GOOGLE_ADS_API_VERSION: z.string().default('v24'),
  // Admin → Marketing SEO: PageSpeed Insights works without a key at a low daily
  // limit; a free API key (Google Cloud → Credentials, PageSpeed Insights API,
  // no billing needed) raises it.
  PAGESPEED_API_KEY: z.string().optional(),

  // ── Admin → Cloud: live Azure figures ──
  // An Entra ID app registration (client secret) that can read the subscriptions.
  // Roles on each subscription: Reader, Cost Management Reader, Security Reader
  // (and Backup Reader where backups are used). For MFA coverage the app also
  // needs the Microsoft Graph application permission AuditLog.Read.All
  // (admin-consented). Until tenant, client id, secret and at least one
  // subscription id are set, the Cloud tab says the connection is not set up.
  AZURE_MONITOR_TENANT_ID: z.string().optional(),
  AZURE_MONITOR_CLIENT_ID: z.string().optional(),
  AZURE_MONITOR_CLIENT_SECRET: z.string().optional(),
  AZURE_MONITOR_SUBSCRIPTION_IDS: z
    .string()
    .default('')
    .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean)),
  // Resource group tag that names the client. Resource groups with the same tag
  // value are one client; untagged groups use the resource group name.
  AZURE_MONITOR_CLIENT_TAG: z.string().default('client'),

  DEFAULT_CURRENCY: z.string().default('AUD'),
  DEFAULT_LOCALE: z.string().default('en-AU'),
})
  // Fail at boot rather than on the first upload attempt in production.
  .superRefine((cfg, ctx) => {
    if (cfg.STORAGE_DRIVER === 'azure' && !cfg.AZURE_STORAGE_CONNECTION_STRING) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['AZURE_STORAGE_CONNECTION_STRING'],
        message: 'Required when STORAGE_DRIVER=azure',
      });
    }
  });

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
   
  console.error('❌ Invalid environment variables:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
export const isProd = env.NODE_ENV === 'production';
