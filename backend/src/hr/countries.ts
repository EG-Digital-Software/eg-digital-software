/**
 * Countries people work in, with their built-in public holiday calendars.
 * Everyone is paid from Australia; AU and IN have their own pay and leave rules,
 * every other country follows the fortnightly (AUD) rules.
 *
 * HR can add more holidays or hide a built-in one (HrHoliday table); these
 * lists are only the starting calendar.
 */

export type CountryCode = 'AU' | 'NZ' | 'IN' | 'PH' | 'UK' | 'US' | 'LK' | 'NP' | 'XX';

export interface CountryConfig {
  code: CountryCode;
  name: string;
  tz: string | null;
  currency: string;
  holTitle: string;
  holSub: string;
  src: string;
  /** Tax ID label, pattern and error message (onboarding tax step). */
  taxId: { label: string; re: RegExp; msg: string };
  /** [date, name, substitute?] */
  hols: [string, string, boolean?][];
}

export const COUNTRIES: Record<CountryCode, CountryConfig> = {
  AU: {
    code: 'AU',
    name: 'Australia',
    tz: 'Australia/Melbourne',
    currency: 'AUD',
    holTitle: 'Melbourne office holidays',
    holSub: 'Victorian public holidays',
    src: 'Business Victoria',
    taxId: { label: 'Tax file number', re: /^\d{8,9}$/, msg: 'A TFN has 8 or 9 digits.' },
    hols: [
      ['2026-11-03', 'Melbourne Cup'],
      ['2026-12-25', 'Christmas Day'],
      ['2026-12-26', 'Boxing Day'],
      ['2026-12-28', 'Boxing Day', true],
      ['2027-01-01', 'New Year’s Day'],
      ['2027-01-26', 'Australia Day'],
      ['2027-03-08', 'Labour Day'],
      ['2027-03-26', 'Good Friday'],
      ['2027-03-27', 'Saturday before Easter Sunday'],
      ['2027-03-28', 'Easter Sunday'],
      ['2027-03-29', 'Easter Monday'],
      ['2027-04-25', 'ANZAC Day'],
      ['2027-06-14', 'King’s Birthday'],
      ['2027-11-02', 'Melbourne Cup'],
      ['2027-12-25', 'Christmas Day'],
      ['2027-12-26', 'Boxing Day'],
      ['2027-12-27', 'Christmas Day', true],
      ['2027-12-28', 'Boxing Day', true],
    ],
  },
  NZ: {
    code: 'NZ',
    name: 'New Zealand',
    tz: 'Pacific/Auckland',
    currency: 'NZD',
    holTitle: 'New Zealand public holidays',
    holSub: 'National public holidays (regional anniversary days not shown)',
    src: 'Employment New Zealand',
    taxId: { label: 'IRD number', re: /^\d{8,9}$/, msg: 'An IRD number has 8 or 9 digits.' },
    hols: [
      ['2026-12-25', 'Christmas Day'],
      ['2026-12-28', 'Boxing Day', true],
      ['2027-01-01', 'New Year’s Day'],
      ['2027-01-04', 'Day after New Year’s Day', true],
      ['2027-02-08', 'Waitangi Day', true],
      ['2027-03-26', 'Good Friday'],
      ['2027-03-29', 'Easter Monday'],
      ['2027-04-26', 'ANZAC Day', true],
      ['2027-06-07', 'King’s Birthday'],
      ['2027-06-25', 'Matariki'],
      ['2027-10-25', 'Labour Day'],
    ],
  },
  IN: {
    code: 'IN',
    name: 'India',
    tz: 'Asia/Kolkata',
    currency: 'INR',
    holTitle: 'India office holidays',
    holSub: 'Eloma Group India holidays',
    src: 'Eloma Group HR',
    taxId: { label: 'PAN', re: /^[A-Z]{5}\d{4}[A-Z]$/, msg: 'A PAN has 10 characters, like ABCDE1234F.' },
    hols: [
      ['2026-10-20', 'Dussehra (Vijaya Dashami)'],
      ['2026-11-08', 'Diwali (Deepavali)'],
      ['2026-11-24', 'Guru Nanak’s Birthday'],
      ['2026-12-25', 'Christmas Day'],
      ['2027-01-26', 'Republic Day'],
      ['2027-03-10', 'Id-ul-Fitr (subject to moon sighting)'],
      ['2027-03-23', 'Holi'],
      ['2027-03-26', 'Good Friday'],
      ['2027-04-15', 'Ram Navami'],
      ['2027-04-19', 'Mahavir Jayanti'],
      ['2027-05-17', 'Id-ul-Zuha / Bakrid (subject to moon sighting)'],
      ['2027-05-20', 'Buddha Purnima'],
      ['2027-06-16', 'Muharram (subject to moon sighting)'],
      ['2027-08-15', 'Independence Day · Milad-un-Nabi (subject to moon sighting)'],
      ['2027-08-25', 'Janmashtami'],
      ['2027-10-02', 'Gandhi Jayanti'],
      ['2027-10-09', 'Dussehra (Vijaya Dashami)'],
      ['2027-10-29', 'Diwali (Deepavali)'],
      ['2027-11-14', 'Guru Nanak’s Birthday'],
      ['2027-12-25', 'Christmas Day'],
    ],
  },
  PH: {
    code: 'PH',
    name: 'Philippines',
    tz: 'Asia/Manila',
    currency: 'PHP',
    holTitle: 'Philippines public holidays',
    holSub: 'Regular holidays',
    src: 'Official Gazette proclamations',
    taxId: { label: 'TIN', re: /^\d{9,12}$/, msg: 'A TIN has 9 to 12 digits.' },
    hols: [
      ['2026-11-30', 'Bonifacio Day'],
      ['2026-12-25', 'Christmas Day'],
      ['2026-12-30', 'Rizal Day'],
      ['2027-01-01', 'New Year’s Day'],
      ['2027-03-25', 'Maundy Thursday'],
      ['2027-03-26', 'Good Friday'],
      ['2027-04-09', 'Araw ng Kagitingan'],
      ['2027-05-01', 'Labor Day'],
      ['2027-06-12', 'Independence Day'],
      ['2027-08-30', 'National Heroes Day'],
    ],
  },
  UK: {
    code: 'UK',
    name: 'United Kingdom',
    tz: 'Europe/London',
    currency: 'GBP',
    holTitle: 'United Kingdom public holidays',
    holSub: 'Bank holidays in England and Wales',
    src: 'GOV.UK',
    taxId: { label: 'National Insurance number', re: /^[A-Z]{2}\d{6}[A-D]$/, msg: 'A National Insurance number looks like QQ123456C.' },
    hols: [
      ['2026-12-25', 'Christmas Day'],
      ['2026-12-28', 'Boxing Day', true],
      ['2027-01-01', 'New Year’s Day'],
      ['2027-03-26', 'Good Friday'],
      ['2027-03-29', 'Easter Monday'],
      ['2027-05-03', 'Early May bank holiday'],
      ['2027-05-31', 'Spring bank holiday'],
      ['2027-08-30', 'Summer bank holiday'],
    ],
  },
  US: {
    code: 'US',
    name: 'United States',
    tz: 'America/New_York',
    currency: 'USD',
    holTitle: 'United States public holidays',
    holSub: 'Federal holidays',
    src: 'US Office of Personnel Management',
    taxId: { label: 'SSN or ITIN', re: /^\d{9}$/, msg: 'An SSN or ITIN has 9 digits.' },
    hols: [
      ['2026-11-26', 'Thanksgiving Day'],
      ['2026-12-25', 'Christmas Day'],
      ['2027-01-01', 'New Year’s Day'],
      ['2027-01-18', 'Martin Luther King Jr. Day'],
      ['2027-02-15', 'Washington’s Birthday'],
      ['2027-05-31', 'Memorial Day'],
      ['2027-06-18', 'Juneteenth', true],
      ['2027-07-05', 'Independence Day', true],
      ['2027-09-06', 'Labor Day'],
    ],
  },
  LK: {
    code: 'LK',
    name: 'Sri Lanka',
    tz: 'Asia/Colombo',
    currency: 'LKR',
    holTitle: 'Sri Lanka public holidays',
    holSub: 'Your local calendar',
    src: 'Eloma Group HR',
    taxId: { label: 'TIN', re: /^\d{9,12}$/, msg: 'A TIN has 9 to 12 digits.' },
    hols: [],
  },
  NP: {
    code: 'NP',
    name: 'Nepal',
    tz: 'Asia/Kathmandu',
    currency: 'NPR',
    holTitle: 'Nepal public holidays',
    holSub: 'Your local calendar',
    src: 'Eloma Group HR',
    taxId: { label: 'PAN', re: /^\d{9}$/, msg: 'A Nepal PAN has 9 digits.' },
    hols: [],
  },
  XX: {
    code: 'XX',
    name: 'Another country',
    tz: null,
    currency: 'AUD',
    holTitle: 'Public holidays',
    holSub: 'Your local calendar',
    src: 'Eloma Group HR',
    taxId: { label: 'Tax identification number', re: /^[A-Z0-9]{4,30}$/, msg: 'Enter your tax identification number.' },
    hols: [],
  },
};

export const COUNTRY_CODES = Object.keys(COUNTRIES) as CountryCode[];

export const countryOf = (c: string | null | undefined): CountryConfig =>
  COUNTRIES[(c ?? 'AU') as CountryCode] ?? COUNTRIES.AU;

export const isCountry = (c: unknown): c is CountryCode => typeof c === 'string' && c in COUNTRIES;
