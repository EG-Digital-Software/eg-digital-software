import { api } from './client';
import type { ApiEnvelope } from '@/types';

/* ─── shared types ──────────────────────────────────────── */

export type VStatus = 'PENDING' | 'VERIFIED' | 'FAILED' | 'OVERRIDE';

export interface HrProfile {
  hrId: string;
  empId: string | null;
  status: string;
  statusDate: string | null;
  country: string;
  position: string | null;
  employmentType: string;
  startDate: string | null;
  manager: string | null;
  hoursPerWeek: number;
  payMode: 'AUTO' | 'MANUAL';
}

export interface HrMe extends HrProfile {
  name: string;
  preferred: string | null;
  email: string | null;
  phone: string | null;
  countryName: string;
  onboardingProgress: number;
}

export interface Shift {
  date: string;
  start?: string;
  end?: string;
  location?: string;
  breakMin?: number;
  hours?: number;
  holiday?: string;
  leave?: string;
  leaveStatus?: string;
  off?: boolean;
}

export interface ClockState {
  inAt: string;
  breakAt: string | null;
  breakMs: number;
}

export interface HrTaskItem {
  id: string;
  title: string;
  due: string | null;
  priority: 'High' | 'Normal' | 'Low';
  note: string | null;
  assignedAt?: string;
  createdAt?: string;
  doneAt: string | null;
}

export interface Announcement {
  id: string;
  title: string;
  body: string;
  at: string;
  postedBy?: string | null;
}

export interface Holiday {
  date: string;
  name: string;
  substitute: boolean;
  builtIn: boolean;
}

export interface HrHome {
  country: string;
  tz: string | null;
  clock: ClockState | null;
  todayLog: { inAt: string; outAt: string; breakMs: number } | null;
  targetMs: number | null;
  nextShift: (Shift & { hours: number }) | null;
  payday: { next: string | null; last: { net: number; currency: string; payDate: string } | null };
  week: Shift[];
  holidays: Holiday[];
  holidayConfig: { title: string; sub: string; src: string };
  tasks: HrTaskItem[];
  announcements: Announcement[];
  summary: {
    pendingLeave: number;
    policiesWaiting: number;
    policiesToDo: string[];
    onboardingProgress: number;
    failedChecks: { title: string; reason: string }[];
    overdueDocs: { kind: string; title: string; due: string }[];
    openTasks: number;
  };
}

export interface AttCode {
  code: string;
  label: string;
  pay: number;
  tone: string;
}

export interface LeaveItem {
  id: string;
  type: string;
  start: string;
  end: string;
  hours: number;
  days: number;
  note: string | null;
  hasCert: boolean;
  certName: string | null;
  status: string;
  reason: string | null;
  prevReason: string | null;
  resubmitOfId: string | null;
  createdAt: string;
  employeeId?: string;
  name?: string;
  country?: string;
  slBalance?: number | null;
}

export type Balances =
  | {
      kind: 'IN';
      sl: { credit: number; used: number; bal: number; over: number };
      pl: { credit: number; used: number; bal: number; over: number; note: string; from: string | null; eligible: boolean };
      co: { earned: number; used: number; bal: number; over: number };
    }
  | {
      kind: 'AU';
      al: { balance: number; available: number; accrued: number; taken: number };
      pl: { balance: number; available: number; accrued: number; taken: number };
    };

export interface PolicyFlag {
  tone: 'red' | 'amber';
  text: string;
  certRun?: [string, string];
}

export interface DayLog {
  date: string;
  inAt: string;
  outAt: string;
  breakMs: number;
  workedMs: number;
  targetMs: number;
}

export interface HrAttendance {
  month: string;
  country: string;
  tz: string | null;
  roster: Shift[];
  logs: DayLog[];
  clock: ClockState | null;
  codes: Record<string, string>;
  markedByHr: boolean;
  flags: PolicyFlag[];
  balances: Balances;
  leaves: LeaveItem[];
  attCodes: AttCode[];
}

export interface Payslip {
  id: string | null;
  periodKey: string;
  payDate: string;
  periodFrom: string;
  periodTo: string;
  currency: string;
  gross: number;
  tax: number;
  super: number;
  deductions: number;
  net: number;
  data: Record<string, unknown>;
  source: 'AUTO' | 'MANUAL';
  status: 'DRAFT' | 'PUBLISHED' | 'ESTIMATE';
  hasFile: boolean;
  fileName: string | null;
  publishedAt: string | null;
}

export interface EmployerInfo {
  name: string;
  abn: string;
  address: string;
  email: string;
}

export interface HrPayslips {
  slips: Payslip[];
  settings: { superFund: string; superRate: number; payrollContact: string };
  payTo: string;
  employee: { name: string; empId: string | null; position: string | null; employmentType: string; country: string; countryName: string };
  employer: EmployerInfo;
}

export interface PolicyItem {
  id: string;
  name: string;
  version: string;
  requiresSignature: boolean;
  hasFile: boolean;
  fileName: string | null;
  done: boolean;
  at: string | null;
  signedName: string | null;
}

export interface InterviewItem {
  id: string;
  title: string;
  date: string;
  note: string | null;
  size: number;
  createdAt?: string;
}

export interface DocState {
  id: string;
  kind: string;
  hasFile: boolean;
  fileName: string | null;
  contentType?: string | null;
  uploadedAt: string | null;
  meta: { last4?: string; consent?: boolean; consentAt?: string; issuer?: string; issued?: string; expiry?: string };
  status: VStatus;
  verifiedAt: string | null;
  failReason: string | null;
  failedAt: string | null;
  overrideNote: string | null;
  overrideAt: string | null;
  resubmittedAt: string | null;
  prevFailReason: string | null;
}

export interface DocReqItem {
  kind: string;
  title: string;
  hint: string;
  days?: number;
  image?: boolean;
  due: string | null;
  doc: DocState | null;
}

export interface JobItem {
  id: string;
  company: string;
  website: string | null;
  title: string;
  fromYm: string;
  toYm: string | null;
  current: boolean;
  location: string;
  leaving: string;
  ctcCur: string;
  ctc: number;
  gross: number;
  refName: string;
  refRole: string;
  refPhone: string;
  refEmail: string;
  payslips: { index: number; fileName: string; uploadedAt: string }[];
  status: VStatus;
  verifiedAt: string | null;
  failReason: string | null;
  failedAt: string | null;
  overrideNote: string | null;
  overrideAt: string | null;
  resubmittedAt: string | null;
  prevFailReason: string | null;
}

export interface StepState {
  key: string;
  title: string;
  done: boolean;
  draft: boolean;
  savedAt: string | null;
  verified: { ok: boolean; changed?: boolean; auto?: boolean; at?: string; why?: string } | null;
}

export type Rec = Record<string, string | boolean | undefined>;

export interface HrOnboarding {
  country: string;
  countryName: string;
  taxIdLabel: string;
  startDate: string | null;
  account: { firstName: string; lastName: string; email: string; phone: string | null } | null;
  data: { personal?: Rec; emergency?: Rec; super?: Rec; experience?: { fresher?: boolean; consent?: boolean; consentAt?: string } };
  bank: Rec;
  tax: Rec;
  steps: StepState[];
  progress: number;
  verifiedCount: number;
  updatedAt: string | null;
  docReq: DocReqItem[];
  jobs: JobItem[];
  verification: { cleared: number; pending: number; failed: { title: string; step: string; reason: string }[]; total: number };
}

export interface LetterContent {
  first: string;
  intro: string;
  rows: [string, string][];
  paras: string[];
  closing: string[];
}

export interface LetterSnapshot {
  name: string;
  position: string;
  type: string;
  start: string;
  rate: number;
  monthly: number;
  hours: number;
  manager: string;
  probation: string;
  award: string;
  location: string;
  country: string;
  empId?: string | null;
}

export interface HrLetter {
  id: string;
  issuedAt: string;
  snapshot: LetterSnapshot;
  content: LetterContent;
  signedName: string | null;
  signedAt: string | null;
}

export interface PerfMetrics {
  attendance: { rate: number | null; workDays: number; lop: number; ncns: number };
  fullDays: { rate: number | null; full: number; logs: number; halfDays: number };
  punctuality: { rate: number | null; onTime: number; logs: number };
  tasks: { rate: number | null; onTime: number; due: number };
}

export interface Goal {
  id: string;
  title: string;
  target: string | null;
  due: string | null;
  progress: number;
  progressNote: string | null;
  progressAt: string | null;
}

export interface Review {
  id: string;
  period: string;
  rating: number;
  strengths: string | null;
  improve: string | null;
  by: string | null;
  acknowledgedAt: string | null;
  createdAt: string;
}

export interface HrPerformance {
  month: string;
  metrics: PerfMetrics;
  goals: Goal[];
  reviews: Review[];
}

const get = async <T>(url: string, params?: Record<string, unknown>) => (await api.get<ApiEnvelope<T>>(url, { params })).data.data;
const post = async <T = unknown>(url: string, body?: unknown) => (await api.post<ApiEnvelope<T>>(url, body)).data;
const put = async <T = unknown>(url: string, body?: unknown) => (await api.put<ApiEnvelope<T>>(url, body)).data;
const del = async <T = unknown>(url: string) => (await api.delete<ApiEnvelope<T>>(url)).data;
const form = (fields: Record<string, string | Blob | undefined | null>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== null) f.append(k, v);
  return f;
};

/** Fetch a protected file (needs the auth header) and return an object URL. */
export async function fileUrl(path: string) {
  const res = await api.get(path, { responseType: 'blob' });
  return URL.createObjectURL(res.data as Blob);
}
/** Open a protected file in a new tab. */
export async function openFile(path: string) {
  const w = window.open('', '_blank');
  const url = await fileUrl(path);
  if (w) w.location.href = url;
  else window.open(url, '_blank');
}

/* ─── employee portal ───────────────────────────────────── */

const E = '/employee/hr';
export const hrApi = {
  me: () => get<HrMe>(`${E}/me`),
  home: () => get<HrHome>(`${E}/home`),
  clock: (action: 'in' | 'out' | 'break-start' | 'break-end') => post<{ loggedMs?: number; complete?: boolean | null }>(`${E}/clock/${action}`),
  attendance: (month: string) => get<HrAttendance>(`${E}/attendance`, { month }),
  requestLeave: (v: { type: string; start: string; end: string; note?: string; cert?: File | null; resubmitOf?: string; keepCert?: boolean }) =>
    post(`${E}/leave`, form({ type: v.type, start: v.start, end: v.end, note: v.note, cert: v.cert ?? undefined, resubmitOf: v.resubmitOf, keepCert: v.keepCert ? 'true' : undefined })),
  cancelLeave: (id: string) => post(`${E}/leave/${id}/cancel`),
  leaveCertPath: (id: string) => `${E}/leave/${id}/cert`,
  payslips: () => get<HrPayslips>(`${E}/payslips`),
  payslipFilePath: (id: string) => `${E}/payslips/${id}/file`,
  policies: () => get<{ name: string; policies: PolicyItem[]; interviews: InterviewItem[] }>(`${E}/policies`),
  policyFilePath: (id: string) => `${E}/policies/${id}/file`,
  ackPolicy: (id: string, v?: { agree: boolean; name: string }) => post(`${E}/policies/${id}/ack`, v ?? {}),
  interviewVideoPath: (id: string) => `${E}/interviews/${id}/video`,
  toggleTask: (id: string) => post(`${E}/tasks/${id}/toggle`),
  onboarding: () => get<HrOnboarding>(`${E}/onboarding`),
  saveStep: (step: string, values: Record<string, unknown>, draft = false) => put<{ draft: boolean }>(`${E}/onboarding/${step}`, { values, draft }),
  docMeta: (kind: string, v: Record<string, unknown>) => put(`${E}/onboarding/docs/${kind}/meta`, v),
  uploadDoc: (kind: string, file: File) => post(`${E}/onboarding/docs/${kind}`, form({ file })),
  removeDoc: (kind: string) => del(`${E}/onboarding/docs/${kind}`),
  docFilePath: (kind: string) => `${E}/onboarding/docs/${kind}/file`,
  addJob: (v: Record<string, unknown>) => post(`${E}/onboarding/jobs`, v),
  updateJob: (id: string, v: Record<string, unknown>) => put(`${E}/onboarding/jobs/${id}`, v),
  resubmitJob: (id: string) => post(`${E}/onboarding/jobs/${id}/resubmit`),
  removeJob: (id: string) => del(`${E}/onboarding/jobs/${id}`),
  uploadJobPayslip: (id: string, file: File) => post(`${E}/onboarding/jobs/${id}/payslips`, form({ file })),
  removeJobPayslip: (id: string, index: number) => del(`${E}/onboarding/jobs/${id}/payslips/${index}`),
  jobPayslipPath: (id: string, index: number) => `${E}/onboarding/jobs/${id}/payslips/${index}`,
  letter: () => get<{ letter: HrLetter | null; employer?: EmployerInfo }>(`${E}/letter`),
  acceptLetter: (v: { agree: boolean; name: string }) => post(`${E}/letter/accept`, v),
  performance: (month: string) => get<HrPerformance>(`${E}/performance`, { month }),
  updateGoal: (id: string, v: { progress: number; note: string }) => put(`${E}/goals/${id}`, v),
  ackReview: (id: string) => post(`${E}/reviews/${id}/ack`),
};

/* ─── admin (Team page) ─────────────────────────────────── */

export interface HrPerson extends HrProfile {
  employeeId: string;
  name: string;
  account: { id: string; firstName: string; lastName: string; email: string; phone: string | null; avatarUrl: string | null; isActive: boolean; designation: string | null };
  countryName: string;
  progress: number;
  steps: StepState[];
  verifiedCount: number;
  pending: number;
  failed: number;
  cleared: number;
  docsOk: number;
  docsTotal: number;
  overdue: { kind: string; title: string; due: string }[];
  bankTax: boolean;
  startedAt: string | null;
  updatedAt: string;
  needsAction: boolean;
}

export interface HrDashboard {
  stats: { starters: number; inProgress: number; complete: number; waiting: number; failed: number; cleared: number; overdue: number; interviews: number; signed: number; pendingLeave: number };
  attention: { priority: number; employeeId?: string; text: string; sub?: string; go: string }[];
  progress: { employeeId: string; name: string; countryName: string; progress: number; updatedAt: string }[];
  announcements: Announcement[];
}

export interface RosterDay {
  start: string;
  end: string;
  location: string;
  breakMin: number;
}

export interface HrRecord extends HrProfile {
  statusHistory: { status: string; date: string; at: string; by?: string }[];
  hourlyRate: number | null;
  monthlyGross: number | null;
  probation: string;
  award: string | null;
  location: string | null;
  taxRate: number;
  roster: Record<string, RosterDay> | null;
  openingAl: number;
  openingPl: number;
}

export interface HrPersonDetail extends Omit<HrPerson, 'account' | keyof HrProfile> {
  employeeId: string;
  name: string;
  account: { firstName: string; lastName: string; email: string; phone: string | null } | null;
  record: HrRecord;
  countryName: string;
  onboarding: HrOnboarding['data'];
  bank: Rec | null;
  tax: Rec | null;
  docs: DocReqItem[];
  jobs: JobItem[];
  letters: { id: string; issuedAt: string; issuedBy: string | null; snapshot: LetterSnapshot; signedName: string | null; signedAt: string | null }[];
  policiesDone: number;
  policiesTotal: number;
  suggestedEmpId: string;
  defaults: { award: string; auLocation: string };
}

export interface VerifyRow {
  type: 'doc' | 'job';
  id: string;
  title: string;
  status: VStatus;
  employeeId: string;
  name: string;
  consent: boolean | null;
  doc: { kind: string; hasFile: boolean; meta: DocState['meta']; failReason: string | null; overrideNote: string | null; verifiedAt: string | null; resubmittedAt: string | null; prevFailReason: string | null } | null;
  job: { refName: string; refRole: string; refPhone: string; refEmail: string; failReason: string | null; overrideNote: string | null; verifiedAt: string | null; resubmittedAt: string | null; prevFailReason: string | null } | null;
}

export interface AdminAttendance {
  month: string;
  country: string;
  startDate: string | null;
  auto: Record<string, string>;
  marks: Record<string, string>;
  codes: Record<string, string>;
  logs: Record<string, { workedMs: number; breakMs: number; complete: boolean }>;
  blankPast: number;
  workDays: string[];
  flags: PolicyFlag[];
  balances: Balances;
  compOff: { id: string; date: string; days: number; reason: string | null }[];
  attCodes: AttCode[];
}

export interface AdminTask extends HrTaskItem {
  employeeId: string;
  name: string;
  empId: string | null;
  createdAt: string;
}

export interface AdminPolicy {
  id: string;
  name: string;
  version: string;
  requiresSignature: boolean;
  hasFile: boolean;
  fileName: string | null;
  updatedAt: string;
  people: { employeeId: string; name: string; done: boolean; at: string | null; signedName: string | null }[];
}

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

const A = '/admin/hr';
export const hrAdminApi = {
  employees: () => get<HrPerson[]>(`${A}/employees`),
  dashboard: () => get<HrDashboard>(`${A}/dashboard`),
  postAnnouncement: (v: { title: string; body: string }) => post(`${A}/announcements`, v),
  removeAnnouncement: (id: string) => del(`${A}/announcements/${id}`),
  person: (employeeId: string) => get<HrPersonDetail>(`${A}/employees/${employeeId}`),
  saveIdStatus: (employeeId: string, v: { empId: string; status: string; date: string }) => put(`${A}/employees/${employeeId}/id-status`, v),
  saveRecord: (employeeId: string, v: Record<string, unknown>) => put(`${A}/employees/${employeeId}/record`, v),
  issueLetter: (employeeId: string) => post(`${A}/employees/${employeeId}/letter`),
  verifyStep: (employeeId: string, step: string, verified: boolean) => post(`${A}/employees/${employeeId}/steps/${step}`, { verified }),
  verification: () => get<VerifyRow[]>(`${A}/verification`),
  decideItem: (type: 'doc' | 'job', id: string, action: 'verify' | 'fail' | 'override' | 'undo', note?: string) => post(`${A}/verification/${type}/${id}`, { action, note }),
  docFilePath: (id: string) => `${A}/docs/${id}/file`,
  jobPayslipPath: (id: string, index: number) => `${A}/jobs/${id}/payslips/${index}`,
  attendance: (employeeId: string, month: string) => get<AdminAttendance>(`${A}/attendance/${employeeId}`, { month }),
  saveAttendance: (employeeId: string, month: string, codes: Record<string, string>) => put(`${A}/attendance/${employeeId}`, { month, codes }),
  addCompOff: (employeeId: string, v: { date: string; days: number; reason: string }) => post(`${A}/attendance/${employeeId}/comp-off`, v),
  removeCompOff: (id: string) => del(`${A}/comp-off/${id}`),
  leave: () => get<LeaveItem[]>(`${A}/leave`),
  leaveCertPath: (id: string) => `${A}/leave/${id}/cert`,
  decideLeave: (id: string, action: 'approve' | 'decline' | 'resubmit' | 'cancel' | 'undo', reason?: string) => post(`${A}/leave/${id}/decide`, { action, reason }),
  payslips: (employeeId: string) => get<{ payMode: string; country: string; stored: Payslip[]; auto: Payslip[] }>(`${A}/payslips/${employeeId}`),
  generatePayslip: (employeeId: string, periodKey: string) => post<Payslip>(`${A}/payslips/${employeeId}/generate`, { periodKey }),
  manualPayslip: (employeeId: string, v: Record<string, unknown>) => post<Payslip>(`${A}/payslips/${employeeId}/manual`, v),
  updatePayslip: (id: string, v: Record<string, unknown>) => put<Payslip>(`${A}/payslip/${id}`, v),
  publishPayslip: (id: string, publish: boolean) => post<Payslip>(`${A}/payslip/${id}/publish`, { publish }),
  uploadPayslipFile: (id: string, file: File) => post(`${A}/payslip/${id}/file`, form({ file })),
  payslipFilePath: (id: string) => `${A}/payslip/${id}/file`,
  removePayslip: (id: string) => del(`${A}/payslip/${id}`),
  performance: (employeeId: string, month: string) => get<HrPerformance>(`${A}/performance/${employeeId}`, { month }),
  addGoal: (employeeId: string, v: { title: string; target: string; due: string }) => post(`${A}/performance/${employeeId}/goals`, v),
  updateGoal: (id: string, v: { title: string; target: string; due: string }) => put(`${A}/goals/${id}`, v),
  removeGoal: (id: string) => del(`${A}/goals/${id}`),
  addReview: (employeeId: string, v: Record<string, unknown>) => post(`${A}/performance/${employeeId}/reviews`, v),
  updateReview: (id: string, v: Record<string, unknown>) => put(`${A}/reviews/${id}`, v),
  removeReview: (id: string) => del(`${A}/reviews/${id}`),
  tasks: () => get<AdminTask[]>(`${A}/tasks`),
  addTask: (v: Record<string, unknown>) => post(`${A}/tasks`, v),
  updateTask: (id: string, v: Record<string, unknown>) => put(`${A}/tasks/${id}`, v),
  removeTask: (id: string) => del(`${A}/tasks/${id}`),
  interviews: (employeeId: string) => get<InterviewItem[]>(`${A}/interviews/${employeeId}`),
  uploadInterview: (employeeId: string, v: { file: File; title: string; date: string; note: string }, onProgress?: (pct: number) => void) =>
    api.post(`${A}/interviews/${employeeId}`, form({ file: v.file, title: v.title, date: v.date, note: v.note }), {
      onUploadProgress: (e) => onProgress?.(e.total ? Math.round((e.loaded / e.total) * 100) : 0),
    }),
  interviewVideoPath: (id: string) => `${A}/interview/${id}/video`,
  removeInterview: (id: string) => del(`${A}/interview/${id}`),
  letterPreview: (v: Record<string, unknown>) => (api.post<ApiEnvelope<{ snapshot: LetterSnapshot; content: LetterContent; employer: EmployerInfo }>>(`${A}/letters/preview`, v)).then((r) => r.data.data),
  letters: () => get<{ id: string; employeeId: string; name: string; position: string; issuedAt: string; signedName: string | null; signedAt: string | null; current: boolean }[]>(`${A}/letters`),
  letter: (id: string) => get<HrLetter & { employer: EmployerInfo }>(`${A}/letters/${id}`),
  policies: () => get<AdminPolicy[]>(`${A}/policies`),
  addPolicy: (v: { name: string; version: string; requiresSignature: boolean; file: File }) =>
    post(`${A}/policies`, form({ name: v.name, version: v.version, requiresSignature: String(v.requiresSignature), file: v.file })),
  removePolicy: (id: string) => del(`${A}/policies/${id}`),
  policyFilePath: (id: string) => `${A}/policies/${id}/file`,
  settings: () => get<{ settings: HrSettings; countries: { code: string; name: string }[] }>(`${A}/settings`),
  saveSettings: (v: Partial<HrSettings>) => put<HrSettings>(`${A}/settings`, v),
  holidays: (country: string) =>
    get<{ country: string; effective: Holiday[]; builtIn: (Holiday & { hidden: boolean })[]; added: (Holiday & { id: string; hidden: boolean })[] }>(`${A}/holidays/${country}`),
  addHoliday: (country: string, v: { date: string; name: string; substitute?: boolean }) => post(`${A}/holidays/${country}`, v),
  toggleHoliday: (country: string, v: { date: string; name: string; action: 'hide' | 'show' }) => post(`${A}/holidays/${country}`, v),
  removeHoliday: (id: string) => del(`${A}/holiday/${id}`),
};
