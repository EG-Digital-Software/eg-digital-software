import { env } from '../../config/env.js';
import type { EmailMessage } from './index.js';

/**
 * The "here is your invoice" email. Table-based, inline-styled HTML so it renders
 * the same in Gmail, Outlook (incl. the MSO button fallback) and Apple Mail, with
 * a plain-text part alongside. Every value comes from the invoice, the customer
 * and the Organisation / Payment settings — sections with nothing to show (no
 * bank details, no phone number) are left out rather than printed as blanks.
 */

export interface InvoiceEmailLine {
  description: string;
  /** Second line under the description, e.g. the products a licence line covers. */
  detail?: string | null;
  quantity: number;
  /** Ex-GST unit price and line amount. */
  unitPrice: number;
  amount: number;
}

export interface InvoiceEmailData {
  to: string;
  cc?: string;
  /** Sent from the demo portal: banner, [DEMO] subject, no pay button or pay methods. */
  demo?: boolean;

  invoiceNumber: string;
  /** What the client should quote when paying (the invoice reference, else its number). */
  paymentReference: string;
  status: string;
  currency: string;
  issueDate: Date;
  dueDate: Date;
  /** Billing period covered, when the invoice records one. */
  periodStart?: Date | null;
  periodEnd?: Date | null;
  termLabel: string;

  lines: InvoiceEmailLine[];
  subtotal: number;
  tax: number;
  /** Single GST rate across every line, when there is one (printed as "GST (10%)"). */
  taxRate?: number | null;
  discount: number;
  total: number;
  amountPaid: number;
  /** total − amountPaid. */
  amountDue: number;

  payUrl: string;
  /** Printable invoice page the "Download PDF" button opens. */
  pdfUrl: string;

  customer: {
    firstName: string;
    displayName: string;
    clientId: string;
    addressLines: string[];
  };

  org: {
    legalName: string;
    abn: string;
    addressLines: string[];
    billingEmail: string;
    helpEmail: string;
    phone: string;
  };

  pay: {
    card: boolean;
    bank: { accountName: string; bankName: string; bsb: string; accountNumber: string } | null;
    upiId: string | null;
  };
}

// ── Formatting ──────────────────────────────────────────────

const esc = (v: unknown) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const SYMBOL: Record<string, string> = { AUD: '$', USD: '$', NZD: '$', CAD: '$', SGD: '$', GBP: '£', EUR: '€', INR: '₹' };

function money(n: number, currency: string): string {
  const s = Math.abs(n).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const sym = SYMBOL[currency] ?? '';
  return `${n < 0 ? '-' : ''}${sym}${s}`;
}

// Issue and due dates read as the portal shows them to Australian clients
// (Melbourne time). The billing period is a pair of calendar days the portal
// takes from the stored date as-is, so it is formatted in UTC to match.
const AU_TZ = 'Australia/Melbourne';
const longDate = (d: Date) => d.toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: AU_TZ });
const shortDate = (d: Date, timeZone = AU_TZ) =>
  d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone });

const formatAbn = (abn: string) => {
  const d = abn.replace(/\D/g, '');
  return d.length === 11 ? `${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5, 8)} ${d.slice(8)}` : abn;
};

function statusBadge(status: string, dueDate: Date): { label: string; fg: string; bg: string; border: string } {
  const overdue = status === 'OVERDUE' || (status !== 'PAID' && dueDate.getTime() < Date.now() - 86_400_000);
  if (status === 'PAID') return { label: 'Paid', fg: '#1d7a58', bg: '#e3f6ee', border: '#bfe7d5' };
  if (overdue) return { label: 'Overdue', fg: '#b42318', bg: '#fdecea', border: '#f5c2bd' };
  if (status === 'PARTIALLY_PAID') return { label: 'Partially paid', fg: '#8a5300', bg: '#fff1d6', border: '#f3d9a4' };
  return { label: 'Awaiting payment', fg: '#8a5300', bg: '#fff1d6', border: '#f3d9a4' };
}

const FONT = 'font-family:Inter,Arial,Helvetica,sans-serif;';
const MONO = 'font-family:Menlo,Consolas,monospace;';

// ── Builder ─────────────────────────────────────────────────

export function buildInvoiceEmail(d: InvoiceEmailData): EmailMessage {
  const demo = d.demo === true;
  const cur = d.currency;
  // Footer links and the "log in at …" hint use the fixed public address.
  const appUrl = env.PUBLIC_PORTAL_URL.replace(/\/$/, '');
  const portalHost = appUrl.replace(/^https?:\/\//, '');
  const badge = statusBadge(d.status, d.dueDate);
  const due = money(d.amountDue, cur);
  const period =
    d.periodStart && d.periodEnd ? `${shortDate(d.periodStart, 'UTC')} – ${shortDate(d.periodEnd, 'UTC')}` : null;

  const subject = `${demo ? '[DEMO] ' : ''}Invoice ${d.invoiceNumber} from EG Eloma — ${cur} ${d.amountDue.toFixed(2)}`;

  // ── Sections ──
  const demoBanner = demo
    ? `<tr><td class="px" style="background-color:#fff8e1;border-bottom:1px solid #f1e3b3;padding:10px 32px;${FONT}font-size:13px;color:#6b4e00;border-radius:12px 12px 0 0;">
          Demo only: this is a sample invoice from the EG Eloma demo portal. No payment is needed.
        </td></tr>`
    : '';

  const intro = `Thanks for choosing EG Eloma. Your invoice ${esc(d.invoiceNumber)}${
    period ? ` covering <strong style="color:#0d223b;">${esc(period)}</strong>` : ''
  } is ready. The full breakdown is below, and you can download a PDF copy.`;

  // "View & pay" (never in the demo) beside "Download PDF", stacked on phones.
  const pdfLink = `<a class="btn" href="${esc(d.pdfUrl)}" style="display:inline-block;background-color:#ffffff;color:#0d223b;text-decoration:none;font-weight:600;font-size:15px;padding:13px 22px;border-radius:8px;border:1px solid #c9d3d8;">Download PDF</a>`;
  const buttons = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:24px;" width="100%"><tr>
          ${
            demo
              ? ''
              : `<td class="stack" style="width:1%;white-space:nowrap;">
              <!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" href="${esc(d.payUrl)}" style="height:48px;v-text-anchor:middle;width:210px;" arcsize="17%" stroke="f" fillcolor="#0d223b"><w:anchorlock/><center style="color:#ffffff;font-family:Arial,sans-serif;font-size:15px;font-weight:bold;">View &amp; pay invoice</center></v:roundrect><![endif]-->
              <!--[if !mso]><!--><a class="btn" href="${esc(d.payUrl)}" style="display:inline-block;background-color:#0d223b;color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:14px 24px;border-radius:8px;">View &amp; pay invoice</a><!--<![endif]-->
            </td>`
          }
            <td class="stack${demo ? '' : ' btn-gap'}" style="${demo ? '' : 'padding-left:12px;'}">
              ${pdfLink}
            </td>
          </tr></table>`;

  const lines = d.lines
    .map(
      (l) => `<tr>
              <td style="padding:12px 0;border-bottom:1px solid #eef2f4;"><div style="font-weight:600;">${esc(l.description)}</div>${
                l.detail ? `<div style="font-size:12px;color:#5b6b74;">${esc(l.detail)}</div>` : ''
              }</td>
              <td class="hide-sm" align="right" style="padding:12px 0;border-bottom:1px solid #eef2f4;">${l.quantity}</td>
              <td class="hide-sm" align="right" style="padding:12px 0;border-bottom:1px solid #eef2f4;">${money(l.unitPrice, cur)}</td>
              <td align="right" style="padding:12px 0;border-bottom:1px solid #eef2f4;font-weight:600;">${money(l.amount, cur)}</td>
            </tr>`
    )
    .join('');

  const totalRow = (label: string, value: string) =>
    `<tr><td style="padding:4px 0;color:#5b6b74;">${label}</td><td align="right" style="padding:4px 0;">${value}</td></tr>`;
  const strongRow = (label: string, value: string) =>
    `<tr><td style="padding:10px 0 0;border-top:1px solid #dde4e8;font-size:15px;font-weight:700;">${label}</td><td align="right" style="padding:10px 0 0;border-top:1px solid #dde4e8;font-size:15px;font-weight:700;">${value}</td></tr>`;
  const totals = [
    totalRow('Subtotal (ex GST)', money(d.subtotal, cur)),
    totalRow(d.taxRate != null ? `GST (${d.taxRate}%)` : 'GST', money(d.tax, cur)),
    d.discount > 0 ? totalRow('Discount', `-${money(d.discount, cur)}`) : '',
    d.amountPaid > 0 ? strongRow(`Total (${cur})`, money(d.total, cur)) + totalRow('Paid', `-${money(d.amountPaid, cur)}`) : '',
    strongRow(`Total due (${cur})`, due),
  ].join('');

  // Ways to pay — only the methods switched on in Payment settings.
  const methods: { title: string; body: string }[] = [];
  if (!demo && d.pay.card) methods.push({ title: 'Card online', body: 'Visa, Mastercard or Amex via the secure “View &amp; pay” link.' });
  if (!demo && d.pay.bank) {
    const b = d.pay.bank;
    methods.push({
      title: 'Bank transfer',
      body: [b.accountName && `Name ${esc(b.accountName)}`, b.bankName && esc(b.bankName), `BSB ${esc(b.bsb)}`, `Acc ${esc(b.accountNumber)}`]
        .filter(Boolean)
        .join('<br>'),
    });
  }
  if (!demo && d.pay.upiId) methods.push({ title: 'UPI', body: `UPI ID ${esc(d.pay.upiId)}` });
  const width = methods.length ? Math.floor(100 / methods.length) : 100;
  const waysToPay = methods.length
    ? `<tr><td class="px" style="border-top:1px solid #e6ecef;background-color:#fafbfc;padding:24px 32px;${FONT}">
          <div style="font-size:13px;font-weight:600;color:#0d223b;padding-bottom:14px;">Ways to pay</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
            ${methods
              .map(
                (m, i) => `<td class="stack${i ? ' stack-gap' : ''}" valign="top" width="${width}%" style="padding:0 ${i < methods.length - 1 ? 6 : 0}px 0 ${i ? 6 : 0}px;">
              <div style="background-color:#ffffff;border:1px solid #dde4e8;border-radius:8px;padding:14px;font-size:12px;line-height:1.6;color:#3d4e57;">
                <div style="font-weight:600;font-size:13px;color:#0d223b;padding-bottom:4px;">${m.title}</div>
                ${m.body}
              </div>
            </td>`
              )
              .join('')}
          </tr></table>
          <p style="margin:12px 0 0;font-size:12px;line-height:1.6;color:#3d4e57;">Please use <strong style="color:#0d223b;${MONO}">${esc(d.paymentReference)}</strong> as your payment reference so we can match it to your account.${
            d.pay.bank ? ' Bank transfers can take 1–2 business days to clear.' : ''
          }</p>
        </td></tr>`
    : '';

  const paid = d.status === 'PAID';
  const timeline = `<tr><td class="px" style="border-top:1px solid #e6ecef;padding:24px 32px;${FONT}font-size:12px;">
          <div style="font-size:13px;font-weight:600;color:#0d223b;padding-bottom:14px;">Invoice timeline</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
            <td valign="top" width="33%" style="padding-right:8px;">
              <div style="height:4px;line-height:4px;font-size:1px;background-color:#2db88a;border-radius:2px;">&nbsp;</div>
              <div style="padding-top:6px;font-weight:600;color:#0d223b;">Issued</div><div style="color:#5b6b74;">${shortDate(d.issueDate)}</div>
            </td>
            <td valign="top" width="33%" style="padding-right:8px;">
              <div style="height:4px;line-height:4px;font-size:1px;background-color:${paid ? '#2db88a' : '#c9d3d8'};border-radius:2px;">&nbsp;</div>
              <div style="padding-top:6px;font-weight:600;color:#0d223b;">Due</div><div style="color:#5b6b74;">${shortDate(d.dueDate)}</div>
            </td>
            <td valign="top" width="33%">
              <div style="height:4px;line-height:4px;font-size:1px;background-color:${paid ? '#2db88a' : '#c9d3d8'};border-radius:2px;">&nbsp;</div>
              <div style="padding-top:6px;font-weight:600;color:#0d223b;">Paid</div><div style="color:#5b6b74;">${paid ? 'Thank you' : 'We’ll email a receipt'}</div>
            </td>
          </tr></table>
        </td></tr>`;

  const helpContact = [
    d.org.phone ? `Call ${esc(d.org.phone)}` : '',
    d.org.helpEmail
      ? `${d.org.phone ? 'or email' : 'Email'} <a href="mailto:${esc(d.org.helpEmail)}" style="color:#1d7a58;">${esc(d.org.helpEmail)}</a>`
      : '',
  ]
    .filter(Boolean)
    .join(' ');

  const orgLine = [
    esc(d.org.legalName),
    d.org.abn ? `ABN ${esc(formatAbn(d.org.abn))}` : '',
    esc(d.org.addressLines.join(', ')),
  ]
    .filter(Boolean)
    .join(' · ');

  const html = `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no">
<title>${esc(subject)}</title>
<!--[if mso]>
<noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript>
<style>td,th,div,p,a,span{font-family:Arial,Helvetica,sans-serif !important;}</style>
<![endif]-->
<style>
  body{margin:0;padding:0;width:100%!important;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}
  table{border-collapse:collapse;mso-table-lspace:0;mso-table-rspace:0;}
  img{border:0;outline:none;text-decoration:none;-ms-interpolation-mode:bicubic;}
  a{color:#1d7a58;}
  @media only screen and (max-width:620px){
    .container{width:100%!important;}
    .px{padding-left:20px!important;padding-right:20px!important;}
    .stack{display:block!important;width:100%!important;box-sizing:border-box;}
    .stack-gap{padding-top:16px!important;padding-left:0!important;}
    .btn{display:block!important;width:100%!important;box-sizing:border-box;text-align:center!important;}
    .btn-gap{padding-left:0!important;padding-top:10px!important;}
    .amount{font-size:32px!important;}
    .hide-sm{display:none!important;}
  }
</style>
</head>
<body style="margin:0;padding:0;background-color:#eef2f4;">

<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:#eef2f4;">
  Invoice ${esc(d.invoiceNumber)}: ${due} ${cur} due ${shortDate(d.dueDate)}.${demo ? ' Sample invoice — no payment needed.' : ' View and pay your invoice online.'}
  &#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;
</div>

<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#eef2f4;">
<tr><td align="center" style="padding:32px 12px;">

  <table role="presentation" class="container" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;">

    <tr><td style="padding:0 4px 18px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
        <td valign="middle" style="${FONT}">
          <img src="${esc(env.EMAIL_MARK_URL)}" width="40" height="40" alt="" style="display:inline-block;vertical-align:middle;width:40px;height:40px;">
          <span style="display:inline-block;vertical-align:middle;padding-left:8px;font-size:18px;font-weight:600;color:#0d223b;">EG Eloma</span>
        </td>
        <td valign="middle" align="right" style="${FONT}">
          <div style="font-size:12px;font-weight:600;letter-spacing:0.6px;text-transform:uppercase;color:#1d7a58;">Tax invoice</div>
          <div style="font-size:12px;color:#5b6b74;${MONO}">${esc(d.invoiceNumber)}</div>
        </td>
      </tr></table>
    </td></tr>

    <tr><td style="background-color:#ffffff;border:1px solid #dde4e8;border-radius:12px;overflow:hidden;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">

        ${demoBanner}

        <tr><td class="px" style="padding:32px 32px 28px;${FONT}">
          <p style="margin:0 0 6px;font-size:15px;color:#3d4e57;">Hi ${esc(d.customer.firstName)},</p>
          <p style="margin:0 0 24px;font-size:15px;line-height:1.55;color:#3d4e57;">${intro}</p>

          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#eef9f4;border:1px solid #c4ead9;border-top:4px solid #2db88a;border-radius:10px;">
            <tr>
              <td class="stack" valign="bottom" style="padding:22px 24px;${FONT}">
                <div style="font-size:12px;font-weight:600;letter-spacing:0.6px;text-transform:uppercase;color:#1d7a58;">Amount due</div>
                <div class="amount" style="font-size:40px;font-weight:700;letter-spacing:-1px;color:#0d223b;line-height:1.2;padding:4px 0;">${due} <span style="font-size:16px;font-weight:500;letter-spacing:0;color:#5b6b74;">${cur}</span></div>
                <div style="font-size:14px;color:#3d4e57;">Due <strong style="color:#0d223b;">${longDate(d.dueDate)}</strong></div>
              </td>
              <td class="stack stack-gap" valign="bottom" align="right" style="padding:22px 24px 22px 0;${FONT}">
                <span style="display:inline-block;font-size:12px;font-weight:600;color:${badge.fg};background-color:${badge.bg};border:1px solid ${badge.border};border-radius:999px;padding:5px 12px;white-space:nowrap;">${badge.label}</span>
              </td>
            </tr>
          </table>

          ${buttons}
        </td></tr>

        <tr><td class="px" style="border-top:1px solid #e6ecef;padding:24px 32px;${FONT}font-size:13px;line-height:1.6;color:#3d4e57;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
            <td class="stack" valign="top" width="50%" style="${FONT}font-size:13px;line-height:1.6;color:#3d4e57;">
              <div style="font-size:12px;font-weight:600;letter-spacing:0.4px;text-transform:uppercase;color:#5b6b74;padding-bottom:6px;">From</div>
              <div style="font-weight:600;color:#0d223b;font-size:14px;">${esc(d.org.legalName)}</div>
              ${d.org.abn ? `<div>ABN ${esc(formatAbn(d.org.abn))}</div>` : ''}
              ${d.org.addressLines.length ? `<div>${d.org.addressLines.map(esc).join('<br>')}</div>` : ''}
            </td>
            <td class="stack stack-gap" valign="top" width="50%" style="padding-left:24px;${FONT}font-size:13px;line-height:1.6;color:#3d4e57;">
              <div style="font-size:12px;font-weight:600;letter-spacing:0.4px;text-transform:uppercase;color:#5b6b74;padding-bottom:6px;">Billed to</div>
              <div style="font-weight:600;color:#0d223b;font-size:14px;">${esc(d.customer.displayName)}</div>
              <div>Customer ID ${esc(d.customer.clientId)}</div>
              ${d.customer.addressLines.length ? `<div>${d.customer.addressLines.map(esc).join('<br>')}</div>` : ''}
            </td>
          </tr></table>
        </td></tr>

        <tr><td class="px" style="border-top:1px solid #e6ecef;background-color:#fafbfc;padding:18px 32px;${FONT}">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
            <td class="stack" valign="top" style="padding:4px 12px 4px 0;${FONT}"><div style="font-size:12px;color:#5b6b74;">Invoice no.</div><div style="font-size:12px;font-weight:600;color:#0d223b;${MONO}">${esc(d.invoiceNumber)}</div></td>
            <td class="stack" valign="top" style="padding:4px 12px 4px 0;${FONT}"><div style="font-size:12px;color:#5b6b74;">Reference</div><div style="font-size:12px;font-weight:600;color:#0d223b;${MONO}">${esc(d.paymentReference)}</div></td>
            <td class="stack" valign="top" style="padding:4px 12px 4px 0;${FONT}"><div style="font-size:12px;color:#5b6b74;">Issued</div><div style="font-size:13px;font-weight:600;color:#0d223b;">${shortDate(d.issueDate)}</div></td>
            <td class="stack" valign="top" style="padding:4px 0;${FONT}"><div style="font-size:12px;color:#5b6b74;">Terms</div><div style="font-size:13px;font-weight:600;color:#0d223b;">${esc(d.termLabel)}</div></td>
          </tr></table>
        </td></tr>

        <tr><td class="px" style="border-top:1px solid #e6ecef;padding:24px 32px;${FONT}">
          <div style="font-size:13px;font-weight:600;color:#0d223b;padding-bottom:12px;">What you’re paying for</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="${FONT}font-size:13px;color:#0d223b;">
            <tr>
              <td style="padding:0 0 8px;font-size:12px;color:#5b6b74;border-bottom:1px solid #e6ecef;">Description</td>
              <td class="hide-sm" align="right" style="padding:0 0 8px;font-size:12px;color:#5b6b74;border-bottom:1px solid #e6ecef;width:40px;">Qty</td>
              <td class="hide-sm" align="right" style="padding:0 0 8px;font-size:12px;color:#5b6b74;border-bottom:1px solid #e6ecef;width:90px;">Unit price</td>
              <td align="right" style="padding:0 0 8px;font-size:12px;color:#5b6b74;border-bottom:1px solid #e6ecef;width:90px;">Amount</td>
            </tr>
            ${lines}
          </table>

          <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="right" style="margin-top:14px;width:260px;max-width:100%;${FONT}font-size:13px;color:#0d223b;">
            ${totals}
          </table>
        </td></tr>

        ${waysToPay}

        ${timeline}

        <tr><td class="px" style="border-top:1px solid #e6ecef;background-color:#f2f6fb;padding:18px 32px;${FONT}font-size:12px;line-height:1.6;color:#3d4e57;">
          <strong style="color:#0d223b;font-size:13px;">Is this email genuine?</strong><br>
          We’ll only ever send invoices from <strong style="color:#0d223b;">${esc(env.EMAIL_FROM)}</strong>, and we’ll never ask for your password or card details by email. If in doubt, log in at <strong style="color:#0d223b;">${esc(portalHost)}</strong> directly to view and pay.
        </td></tr>

        ${
          helpContact
            ? `<tr><td class="px" style="border-top:1px solid #e6ecef;padding:22px 32px;${FONT}font-size:13px;line-height:1.6;color:#3d4e57;">
          <strong style="color:#0d223b;">Need help with this invoice?</strong><br>
          ${helpContact}.
        </td></tr>`
            : ''
        }

      </table>
    </td></tr>

    <tr><td align="center" style="padding:24px 16px 0;${FONT}font-size:12px;line-height:1.7;color:#6b7a82;">
      ${orgLine}<br>
      This automated email was sent to <strong style="color:#3d4e57;">${esc(d.to)}</strong>, the email registered to your EG Eloma account.<br>
      <a href="${esc(appUrl)}/client/login" style="color:#6b7a82;">Log in to your account</a> · <a href="${esc(appUrl)}/privacy" style="color:#6b7a82;">Privacy policy</a> · <a href="${esc(appUrl)}/terms" style="color:#6b7a82;">Terms</a>
    </td></tr>

  </table>
</td></tr>
</table>
</body>
</html>`;

  const text = [
    `Hi ${d.customer.firstName},`,
    '',
    demo ? 'Demo only: this is a sample invoice from the EG Eloma demo portal. No payment is needed.\n' : '',
    `Your invoice ${d.invoiceNumber}${period ? ` covering ${period}` : ''} is ready.`,
    '',
    `Amount due: ${due} ${cur}`,
    `Due: ${longDate(d.dueDate)}`,
    `Reference: ${d.paymentReference}`,
    '',
    ...d.lines.map((l) => `- ${l.description} x${l.quantity}: ${money(l.amount, cur)}`),
    '',
    `Subtotal (ex GST): ${money(d.subtotal, cur)}`,
    `GST: ${money(d.tax, cur)}`,
    ...(d.discount > 0 ? [`Discount: -${money(d.discount, cur)}`] : []),
    ...(d.amountPaid > 0 ? [`Paid: -${money(d.amountPaid, cur)}`] : []),
    `Total due (${cur}): ${due}`,
    '',
    demo ? '' : `View and pay online: ${d.payUrl}`,
    `Download PDF: ${d.pdfUrl}`,
    d.pay.bank && !demo ? `Bank transfer: BSB ${d.pay.bank.bsb}, Acc ${d.pay.bank.accountNumber} (ref ${d.paymentReference})` : '',
    '',
    helpContact ? `Need help? ${[d.org.phone && `Call ${d.org.phone}`, d.org.helpEmail && `${d.org.phone ? 'email' : 'Email'} ${d.org.helpEmail}`].filter(Boolean).join(' or ')}.` : '',
    '',
    `${d.org.legalName}${d.org.abn ? ` · ABN ${formatAbn(d.org.abn)}` : ''}`,
  ]
    .filter((l, i, a) => !(l === '' && a[i - 1] === ''))
    .join('\n');

  return { to: d.to, cc: d.cc, subject, html, text };
}
