/** Formatting helpers for the HR portal (dates are ISO "YYYY-MM-DD"). */

export const TZ = 'Australia/Melbourne';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const pad = (n: number) => String(n).padStart(2, '0');
export const parse = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
export const fmt = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (s: string, n: number) => {
  const d = parse(s);
  d.setUTCDate(d.getUTCDate() + n);
  return fmt(d);
};
export const dow = (s: string) => parse(s).getUTCDay();
export const diffDays = (a: string, b: string) => Math.round((parse(b).getTime() - parse(a).getTime()) / 864e5);

export function zoneDate(tz: string | null = TZ, d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz || TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
export const today = () => zoneDate(TZ);
export const thisMonth = () => today().slice(0, 7);
export const shiftMonth = (ym: string, n: number) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
};
export const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
export const monthDays = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${ym}-${pad(i + 1)}`);
};

/** "3 Dec" / "3 Dec 2026" */
export const short = (s: string | null | undefined, year = false) => {
  if (!s) return '—';
  const d = parse(s.slice(0, 10));
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()].slice(0, 3)}${year ? ` ${d.getUTCFullYear()}` : ''}`;
};
/** "Thu, 3 Dec 2026" */
export const nice = (s: string | null | undefined) => {
  if (!s) return '—';
  const d = parse(s.slice(0, 10));
  return `${WD[d.getUTCDay()].slice(0, 3)}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCFullYear()}`;
};
/** "Thursday, 3 December 2026" */
export const long = (s: string | null | undefined) => {
  if (!s) return '—';
  const d = parse(s.slice(0, 10));
  return `${WD[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};
export const longNoDay = (s: string | null | undefined) => {
  if (!s) return '—';
  const d = parse(s.slice(0, 10));
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};
export const range = (a: string, b: string) => (a === b ? short(a, true) : `${short(a)} – ${short(b, true)}`);
export const weekdayShort = (s: string) => WD[dow(s)].slice(0, 3);

/** Timestamp shown in a zone: "3 Dec, 9:05 am". */
export const stamp = (iso: string | null | undefined, tz: string | null = TZ) =>
  iso
    ? new Date(iso).toLocaleString('en-AU', { timeZone: tz || TZ, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
    : '—';
export const timeIn = (iso: string, tz: string | null = TZ) =>
  new Date(iso).toLocaleTimeString('en-AU', { timeZone: tz || TZ, hour: 'numeric', minute: '2-digit' });
export const dateOf = (iso: string | null | undefined, tz: string | null = TZ) => (iso ? zoneDate(tz, new Date(iso)) : null);

export const t12 = (t: string) => {
  const [hh, mm] = t.split(':').map(Number);
  const ap = hh >= 12 ? 'pm' : 'am';
  const h = hh % 12 || 12;
  return mm ? `${h}:${pad(mm)} ${ap}` : `${h} ${ap}`;
};
export const msHM = (ms: number) => {
  const m = Math.max(0, Math.round(ms / 60000));
  return `${Math.floor(m / 60)}h ${pad(m % 60)}m`;
};
export const hms = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
};

export const money = (n: number, currency = 'AUD', country?: string) => {
  if (currency === 'INR') return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(n);
  const sym = currency === 'AUD' ? (country && country !== 'AU' ? 'A$' : '$') : `${currency} `;
  return sym + n.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

export function dueText(due: string | null, done: boolean) {
  if (!due) return { text: 'No due date', tone: '' };
  const t = today();
  if (done) return { text: `Due ${short(due)}`, tone: '' };
  if (due < t) return { text: `Overdue · was due ${short(due)}`, tone: 'red' };
  if (due === t) return { text: 'Due today', tone: 'warn' };
  if (due === addDays(t, 1)) return { text: 'Due tomorrow', tone: '' };
  return { text: `Due ${short(due)}`, tone: '' };
}

export const greeting = () => {
  const h = Number(new Intl.DateTimeFormat('en-AU', { timeZone: TZ, hour: '2-digit', hour12: false }).format(new Date())) % 24;
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};

export const STATUS_TONE: Record<string, string> = {
  Active: 'ok',
  Nesting: 'violet',
  'Separation in progress': 'warn',
  Terminated: 'red',
};

export const LEAVE_TONE: Record<string, string> = {
  Approved: 'ok',
  Pending: 'warn',
  Declined: 'red',
  'Cancelled by HR': 'red',
  'Resubmit requested': 'violet',
  Cancelled: 'ns',
  Replaced: 'ns',
};

export const isSL = (t: string) => t.startsWith('Personal') || t === 'Sick leave';
/** Leave label for the employee's country (India uses PL/SL/CO/LWP). */
export const leaveLabel = (t: string, country: string) =>
  country === 'IN'
    ? isSL(t)
      ? 'Sick leave (SL)'
      : t === 'Annual leave'
        ? 'Planned leave (PL)'
        : t === 'Unpaid leave'
          ? 'Leave without pay (LWP)'
          : t === 'Compassionate leave' || t === 'Comp off'
            ? 'Comp off (CO)'
            : t
    : t;

export const RATINGS = ['', 'Needs improvement', 'Below expectations', 'Meets expectations', 'Exceeds expectations', 'Outstanding'];

export const COUNTRY_NAMES: Record<string, string> = {
  AU: 'Australia',
  NZ: 'New Zealand',
  IN: 'India',
  PH: 'Philippines',
  UK: 'United Kingdom',
  US: 'United States',
  LK: 'Sri Lanka',
  NP: 'Nepal',
  XX: 'Another country',
};
export const CURRENCIES = ['INR', 'AUD', 'NZD', 'PHP', 'GBP', 'USD', 'LKR', 'NPR', 'EUR', 'AED', 'SGD'];
export const CUR_BY: Record<string, string> = { IN: 'INR', AU: 'AUD', NZ: 'NZD', PH: 'PHP', UK: 'GBP', US: 'USD', LK: 'LKR', NP: 'NPR' };
