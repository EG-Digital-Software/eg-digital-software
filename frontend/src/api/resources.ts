import { api } from './client';
import type { ActivityTask } from '@/lib/taskSeen';
import type {
  AgreementField,
  ApiEnvelope,
  Customer,
  CustomerCredential,
  CustomerDocument,
  DashboardSummary,
  Invoice,
  LicenceRow,
  LowStockRow,
  PageMeta,
  Product,
  SeriesPoint,
  TaskOverview,
  User,
} from '@/types';

function qs(params: Record<string, unknown>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

interface ListEnvelope<T> extends ApiEnvelope<T[]> {
  meta: PageMeta;
}

// ── Dashboard ────────────────────────────────────────────
export const dashboardApi = {
  summary: async () => (await api.get<ApiEnvelope<DashboardSummary>>('/dashboard/summary')).data.data,
  series: async (metric: string, range: string) =>
    (await api.get<ApiEnvelope<SeriesPoint[]>>(`/dashboard/series${qs({ metric, range })}`)).data.data,
  licences: async () => (await api.get<ApiEnvelope<LicenceRow[]>>('/dashboard/licences')).data.data,
  lowStock: async () => (await api.get<ApiEnvelope<LowStockRow[]>>('/dashboard/low-stock')).data.data,
  recent: async () =>
    (await api.get<ApiEnvelope<Record<string, unknown>>>('/dashboard/recent-activity')).data.data,
  tasksOverview: async (clientId?: string) =>
    (await api.get<ApiEnvelope<TaskOverview>>(`/dashboard/tasks-overview${qs({ clientId })}`)).data.data,
};

// ── Customers ────────────────────────────────────────────
/** One entry on a customer's Account History timeline. */
export type HistoryKind = 'account';
export interface HistoryEvent {
  id: string;
  at: string;
  kind: HistoryKind;
  title: string;
  detail?: string | null;
  /** Admin route to the related record, when it still exists. */
  link?: string | null;
}
/** Where the account stands today. */
export interface HistorySummary {
  status: 'ACTIVE' | 'ACTIVE_TRIAL' | 'DORMANT' | 'SUSPENDED';
  activeUntil: string | null;
  daysLeft: number | null;
  trialSince: string | null;
  trialDays: number | null;
}

export const customerApi = {
  list: async (params: Record<string, unknown>) => {
    const { data } = await api.get<ListEnvelope<Customer>>(`/customers${qs(params)}`);
    return { items: data.data, meta: data.meta };
  },
  get: async (clientId: string) =>
    (await api.get<ApiEnvelope<Customer>>(`/customers/${clientId}`)).data.data,
  /** Mint an impersonation session for this client's portal — read-only ('view') or editable ('edit'). */
  impersonate: async (clientId: string, mode: 'view' | 'edit' = 'view') =>
    (
      await api.post<ApiEnvelope<{ accessToken: string; user: User; company: { clientId: string; companyName: string | null } }>>(
        `/customers/${clientId}/impersonate`,
        { mode }
      )
    ).data.data,
  nextClientId: async () =>
    (await api.get<ApiEnvelope<{ clientId: string }>>('/customers/next-client-id')).data.data
      .clientId,
  create: async (body: unknown) =>
    (await api.post<ApiEnvelope<Customer>>('/customers', body)).data.data,
  update: async (clientId: string, body: unknown) =>
    (await api.put<ApiEnvelope<Customer>>(`/customers/${clientId}`, body)).data.data,
  assignProduct: async (clientId: string, body: unknown) =>
    (await api.post<ApiEnvelope<Customer>>(`/customers/${clientId}/products`, body)).data.data,
  /** Assign several products at once (multi-select). */
  assignProducts: async (clientId: string, products: unknown[]) =>
    (await api.post<ApiEnvelope<Customer>>(`/customers/${clientId}/products/bulk`, { products }))
      .data.data,
  updateProduct: async (clientId: string, customerProductId: string, body: unknown) =>
    (await api.patch<ApiEnvelope<Customer>>(`/customers/${clientId}/products/${customerProductId}`, body)).data.data,
  removeProduct: async (clientId: string, customerProductId: string) =>
    (await api.delete<ApiEnvelope<Customer>>(`/customers/${clientId}/products/${customerProductId}`)).data.data,
  /** Edit a whole licence group (products sharing one key) — add/remove/reprice. */
  updateProductGroup: async (clientId: string, licenceKey: string, body: unknown) =>
    (await api.put<ApiEnvelope<Customer>>(`/customers/${clientId}/product-groups/${encodeURIComponent(licenceKey)}`, body)).data.data,
  /** Remove an entire licence group (all products sharing the key). */
  removeProductGroup: async (clientId: string, licenceKey: string) =>
    (await api.delete<ApiEnvelope<Customer>>(`/customers/${clientId}/product-groups/${encodeURIComponent(licenceKey)}`)).data.data,
  /** Agreement Document upload (no size cap) and delete. */
  addDocument: async (clientId: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return (
      await api.post<ApiEnvelope<CustomerDocument>>(`/customers/${clientId}/documents`, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
    ).data.data;
  },
  updateDocument: async (
    clientId: string,
    documentId: string,
    body: { fileName?: string; status?: 'SUBMITTED' | 'APPROVED' | 'REJECTED'; fields?: AgreementField[] }
  ) =>
    (await api.patch<ApiEnvelope<CustomerDocument>>(`/customers/${clientId}/documents/${documentId}`, body)).data.data,
  /** Admin fills the fields the client left empty on the submitted copy. */
  fillDocument: async (clientId: string, documentId: string, file: Blob, fileName: string, filledFieldIds: string[]) => {
    const form = new FormData();
    form.append('file', file, fileName);
    form.append('filledFieldIds', JSON.stringify(filledFieldIds));
    return (await api.post<ApiEnvelope<CustomerDocument>>(`/customers/${clientId}/documents/${documentId}/fill`, form)).data.data;
  },
  deleteDocument: async (clientId: string, documentId: string) =>
    (await api.delete<ApiEnvelope<{ id: string }>>(`/customers/${clientId}/documents/${documentId}`)).data.data,
  /** Renew the account: ACTIVE for the chosen number of months. */
  /** The customer's Account History timeline, newest first. */
  history: async (clientId: string) =>
    (await api.get<ApiEnvelope<{ summary: HistorySummary; events: HistoryEvent[] }>>(`/customers/${clientId}/history`))
      .data.data,
  renew: async (clientId: string, months: number) =>
    (await api.post<ApiEnvelope<Pick<Customer, 'id' | 'clientId' | 'accountStatus' | 'accountRenewedUntil'>>>(`/customers/${clientId}/renew`, { months })).data.data,
  /** Admin "Suspend account" / "Set to trial". */
  setAccountStatus: async (clientId: string, status: 'SUSPENDED' | 'ACTIVE_TRIAL', reason?: string) =>
    (await api.post<ApiEnvelope<Pick<Customer, 'id' | 'clientId' | 'accountStatus' | 'accountRenewedUntil'>>>(`/customers/${clientId}/account-status`, { status, reason })).data.data,
  archive: async (clientId: string) => (await api.delete(`/customers/${clientId}`)).data,
  remove: async (clientId: string) =>
    (await api.delete(`/customers/${clientId}/permanent`)).data,
  /** Reveal the customer's current portal password (admin only). */
  revealCredential: async (clientId: string) =>
    (
      await api.get<ApiEnvelope<{ email: string; password: string | null; available: boolean }>>(
        `/customers/${clientId}/credential`
      )
    ).data.data,
  /** All portal logins linked to this customer. */
  listCredentials: async (clientId: string) =>
    (await api.get<ApiEnvelope<CustomerCredential[]>>(`/customers/${clientId}/credentials`)).data
      .data,
  /** Grant portal access to another person by adding a login. */
  addCredential: async (clientId: string, body: { email: string; password: string }) =>
    (await api.post<ApiEnvelope<CustomerCredential>>(`/customers/${clientId}/credentials`, body))
      .data.data,
  /** Reveal a specific login's password (admin only). */
  revealCredentialById: async (clientId: string, userId: string) =>
    (
      await api.get<ApiEnvelope<{ email: string; password: string | null; available: boolean }>>(
        `/customers/${clientId}/credentials/${userId}/reveal`
      )
    ).data.data,
  /** Change a specific login's password (admin only). */
  changeCredentialPassword: async (clientId: string, userId: string, password: string) =>
    (
      await api.patch<ApiEnvelope<{ id: string }>>(
        `/customers/${clientId}/credentials/${userId}/password`,
        { password }
      )
    ).data.data,
  /** Remove a portal login, revoking that person's access. */
  removeCredential: async (clientId: string, userId: string) =>
    (await api.delete(`/customers/${clientId}/credentials/${userId}`)).data,
};

// ── Products ─────────────────────────────────────────────
export const productApi = {
  list: async (params: Record<string, unknown>) => {
    const { data } = await api.get<ListEnvelope<Product>>(`/products${qs(params)}`);
    return { items: data.data, meta: data.meta };
  },
  get: async (id: string) => (await api.get<ApiEnvelope<Product>>(`/products/${id}`)).data.data,
  categories: async () =>
    (await api.get<ApiEnvelope<string[]>>('/products/categories')).data.data,
  nextSku: async () =>
    (await api.get<ApiEnvelope<{ sku: string }>>('/products/next-sku')).data.data.sku,
  nextProductCode: async () =>
    (await api.get<ApiEnvelope<{ productCode: string }>>('/products/next-product-code')).data.data.productCode,
  create: async (body: unknown) =>
    (await api.post<ApiEnvelope<Product>>('/products', body)).data.data,
  update: async (id: string, body: unknown) =>
    (await api.put<ApiEnvelope<Product>>(`/products/${id}`, body)).data.data,
  remove: async (id: string) =>
    (await api.delete<ApiEnvelope<{ unassigned: number; invoicesUpdated: number }>>(`/products/${id}`)).data.data,
  bulkImport: async (file: File, dryRun = false) => {
    const form = new FormData();
    form.append('file', file);
    const { data } = await api.post<ApiEnvelope<ImportResult>>(
      `/products/bulk-import${dryRun ? '?dryRun=true' : ''}`,
      form,
      { headers: { 'Content-Type': 'multipart/form-data' } }
    );
    return data.data;
  },
};

export interface ImportResult {
  total: number;
  imported: number;
  skipped: number;
  failed: number;
  errors: Array<{ row: number; field: string; error: string }>;
  /** True when nothing was written — the run was a preview. */
  dryRun: boolean;
}

// ── Invoices ─────────────────────────────────────────────
export const invoiceApi = {
  list: async (params: Record<string, unknown>) => {
    const { data } = await api.get<ListEnvelope<Invoice>>(`/invoices${qs(params)}`);
    return { items: data.data, meta: data.meta };
  },
  get: async (id: string) => (await api.get<ApiEnvelope<Invoice>>(`/invoices/${id}`)).data.data,
  nextReference: async () =>
    (await api.get<ApiEnvelope<{ reference: string }>>('/invoices/next-reference')).data.data.reference,
  create: async (body: unknown) =>
    (await api.post<ApiEnvelope<Invoice>>('/invoices', body)).data.data,
  update: async (id: string, body: unknown) =>
    (await api.put<ApiEnvelope<Invoice>>(`/invoices/${id}`, body)).data.data,
  updateStatus: async (id: string, status: string) =>
    (await api.put<ApiEnvelope<Invoice>>(`/invoices/${id}/status`, { status })).data.data,
  send: async (id: string) =>
    (await api.post<ApiEnvelope<{ recipients: string[] }>>(`/invoices/${id}/send`)).data.data,
  remove: async (id: string) =>
    (await api.delete<ApiEnvelope<{ id: string }>>(`/invoices/${id}`)).data.data,
  /** Per-invoice switches: next invoice automatic / emailed. */
  setAuto: async (id: string, body: { autoNextInvoice?: boolean; autoEmail?: boolean }) =>
    (await api.put<ApiEnvelope<Pick<Invoice, 'id' | 'autoNextInvoice' | 'autoEmail'>>>(`/invoices/${id}/auto`, body))
      .data.data,
  /** A customer's "Auto invoice" switch. startDate (YYYY-MM-DD) is required to turn it on. */
  setCustomerAuto: async (clientId: string, body: { enabled: boolean; startDate?: string }) =>
    (
      await api.put<ApiEnvelope<{ autoInvoiceEnabled: boolean; autoInvoiceStartDate: string | null }>>(
        `/invoices/auto/customer/${clientId}`,
        body
      )
    ).data.data,
};

export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface PendingUser {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  role: 'CLIENT' | 'SUPPLIER' | 'EMPLOYEE';
  approvalStatus: ApprovalStatus;
  isActive: boolean;
  avatarUrl?: string | null;
  lastLoginAt?: string | null;
  createdAt: string;
  updatedAt: string;
  /** Admin-set role/designation, EMPLOYEE accounts only. */
  designation?: string | null;
  /** Contact number, EMPLOYEE accounts only (shown to clients as account manager). */
  phone?: string | null;
  customer?: { clientId: string; companyName?: string | null } | null;
}

export interface RevealedCredential {
  email: string;
  password: string | null;
  available: boolean;
}

/** Permission key ("billing", "customers.agreement") → level. */
export type AccessMap = Record<string, 'view' | 'edit'>;

/** Admin-defined team role: a name plus the admin tabs / sub-tabs it grants and at what level. */
export interface TeamRole {
  id: string;
  name: string;
  tabs: string[];
  access: AccessMap;
  memberIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface TimeSheetRequest {
  id: string;
  poolId: string;
  poolName: string;
  customerId: string;
  clientId: string;
  customerName: string;
  taskNumber: string;
  taskTitle: string;
  date: string;
  endDate: string;
  requestId: string;
  priority: string;
  category: string;
  description: string;
  staff: string;
  hours: number;
  authorName: string;
  month: string;
  /** Hours the month holds without this request. */
  monthUsed: number;
  monthlyHours: number;
  monthlyMax: number;
  rejectReason?: string | null;
  decidedBy?: string | null;
  decidedAt?: string | null;
  createdAt: string;
  /** Where the entry stands now (after the admin approved: the client's decision). */
  status: string;
  adminDecidedBy?: string | null;
  adminDecidedAt?: string | null;
}

export const adminApi = {
  /** Whether the Demo portal (sample-data database) is ready on this server. */
  demoStatus: async () =>
    (await api.get<ApiEnvelope<{ available: boolean; reason: string | null }>>('/admin/demo/status')).data.data,
  /** Open the Demo portal: a separate admin session on the sample-data database. */
  demoSession: async () =>
    (await api.post<ApiEnvelope<{ accessToken: string; user: User }>>('/admin/demo/session')).data.data,
  registrations: async (params: Record<string, unknown> = {}) => {
    const { data } = await api.get<
      ListEnvelope<PendingUser> & { meta: { counts: Record<ApprovalStatus, number>; count: number } }
    >(`/admin/registrations${qs(params)}`);
    return { items: data.data, meta: data.meta };
  },
  // Time Sheet entries logged over the month's maximum, waiting for the admin.
  timeSheetRequests: async (status: 'ADMIN_PENDING' | 'ADMIN_APPROVED' | 'ADMIN_REJECTED') =>
    (await api.get<ApiEnvelope<TimeSheetRequest[]>>(`/admin/timesheet-requests?status=${status}`)).data.data,
  decideTimeSheetRequest: async (id: string, body: { decision: 'APPROVED' | 'REJECTED'; reason?: string }) =>
    (await api.post(`/admin/timesheet-requests/${id}/decision`, body)).data,
  pendingCount: async () =>
    (await api.get<ApiEnvelope<{ count: number }>>('/admin/registrations/count')).data.data.count,
  approve: async (id: string) => (await api.post(`/admin/registrations/${id}/approve`)).data,
  reject: async (id: string) => (await api.post(`/admin/registrations/${id}/reject`)).data,
  deleteRegistration: async (id: string) => (await api.delete(`/admin/registrations/${id}`)).data,

  // Admin-provisioned team (EMPLOYEE) accounts.
  createEmployee: async (body: {
    firstName: string;
    lastName?: string;
    email: string;
    designation?: string;
    password: string;
  }) => (await api.post<ApiEnvelope<PendingUser>>('/admin/employees', body)).data.data,
  updateEmployee: async (
    id: string,
    body: { firstName?: string; lastName?: string; email?: string; designation?: string; phone?: string }
  ) => (await api.patch<ApiEnvelope<PendingUser>>(`/admin/employees/${id}`, body)).data.data,
  revealEmployeePassword: async (id: string) =>
    (await api.get<ApiEnvelope<RevealedCredential>>(`/admin/employees/${id}/password`)).data.data,
  changeEmployeePassword: async (id: string, password: string) =>
    (await api.patch<ApiEnvelope<{ id: string }>>(`/admin/employees/${id}/password`, { password }))
      .data.data,
  // Team roles — each grants a set of admin tabs; a member can hold several.
  teamRoles: async () => (await api.get<ApiEnvelope<TeamRole[]>>('/admin/team-roles')).data.data,
  createTeamRole: async (body: { name: string; access: AccessMap }) =>
    (await api.post<ApiEnvelope<TeamRole>>('/admin/team-roles', body)).data.data,
  updateTeamRole: async (id: string, body: { name?: string; access?: AccessMap }) =>
    (await api.patch<ApiEnvelope<TeamRole>>(`/admin/team-roles/${id}`, body)).data.data,
  deleteTeamRole: async (id: string) => (await api.delete(`/admin/team-roles/${id}`)).data,
  setEmployeeRoles: async (id: string, roleIds: string[]) =>
    (await api.put<ApiEnvelope<{ employeeId: string; roleIds: string[] }>>(`/admin/employees/${id}/roles`, { roleIds }))
      .data.data,
  /** Per-task activity across all customers — for the sidebar/picker "new activity" dots. */
  taskActivityByTask: async () =>
    (await api.get<ApiEnvelope<(ActivityTask & { clientId: string })[]>>('/admin/tasks/activity/tasks')).data.data,
  /** Every file archived on any task, newest first — the Preview tab. */
  archiveFiles: async () => (await api.get<ApiEnvelope<ArchiveFile[]>>('/admin/preview/archive')).data.data,
  /** Every active customer — the Preview tab's customer filter. */
  previewCustomers: async () =>
    (
      await api.get<ApiEnvelope<{ clientId: string; companyName?: string | null; contactPerson?: string | null }[]>>(
        '/admin/preview/customers'
      )
    ).data.data,
  /** Website showcases (old vs new website) — Preview tab. */
  showcases: async () => (await api.get<ApiEnvelope<Showcase[]>>('/admin/preview/showcases')).data.data,
  createShowcase: async (body: ShowcaseInput) =>
    (await api.post<ApiEnvelope<Showcase>>('/admin/preview/showcases', body)).data.data,
  updateShowcase: async (id: string, body: Partial<ShowcaseInput>) =>
    (await api.patch<ApiEnvelope<Showcase>>(`/admin/preview/showcases/${id}`, body)).data.data,
  /** Whether a website lets the portal show it in a frame. */
  frameCheck: async (url: string) =>
    (await api.get<ApiEnvelope<{ frameable: boolean; reachable: boolean }>>('/admin/preview/frame-check', { params: { url } })).data
      .data,
  deleteShowcase: async (id: string) =>
    (await api.delete<ApiEnvelope<{ id: string }>>(`/admin/preview/showcases/${id}`)).data.data,
  /** Mint a session to open this team member's portal as them (impersonation). */
  impersonateEmployee: async (id: string) =>
    (
      await api.post<
        ApiEnvelope<{ accessToken: string; user: User; employee: { id: string; name: string } }>
      >(`/admin/employees/${id}/impersonate`)
    ).data.data,
};

/** An archived file a showcase points at. */
export interface ShowcaseArchive {
  id: string;
  fileName: string;
  url: string;
  size: number;
  contentType?: string | null;
  createdAt: string;
  taskNumber: string;
  taskTitle: string;
}

/** Preview › Website showcases: a client's old site (archived) paired with the new one. */
export interface Showcase {
  id: string;
  customerId: string;
  clientId: string;
  companyName?: string | null;
  contactPerson?: string | null;
  title: string;
  oldArchiveId?: string | null;
  /** The old site as a link (still live, or its web.archive.org copy). */
  oldSiteUrl?: string | null;
  newSiteUrl?: string | null;
  newArchiveId?: string | null;
  status: 'DRAFT' | 'PUBLISHED';
  newLaunchedAt?: string | null;
  /** The task whose Archive tab holds the links. */
  taskId?: string | null;
  taskNumber?: string | null;
  taskTitle?: string | null;
  createdAt: string;
  updatedAt: string;
  /** Null when the archived file has since been deleted. */
  oldArchive?: ShowcaseArchive | null;
  newArchive?: ShowcaseArchive | null;
}

export interface ShowcaseInput {
  clientId: string;
  title: string;
  oldArchiveId: string | null;
  oldSiteUrl: string | null;
  newSiteUrl: string | null;
  newArchiveId: string | null;
  status: 'DRAFT' | 'PUBLISHED';
  newLaunchedAt: string | null;
}

/** A task Archive file as the Preview tab lists it, with its task and customer. */
export interface ArchiveFile {
  id: string;
  taskId: string;
  fileName: string;
  url: string;
  size: number;
  contentType?: string | null;
  uploadedById?: string | null;
  uploadedByName?: string | null;
  createdAt: string;
  taskNumber: string;
  taskTitle: string;
  clientId: string;
  companyName?: string | null;
}

export interface PaymentRow {
  id: string;
  provider: string;
  transactionId?: string | null;
  amount: string;
  currency: string;
  status: 'PENDING' | 'SUCCESS' | 'FAILED' | 'REFUNDED' | 'CANCELLED';
  paymentMethod?: string | null;
  paidAt?: string | null;
  createdAt: string;
  invoice?: {
    id: string;
    invoiceNumber: string;
    total: string;
    customer?: {
      clientId: string;
      companyName?: string | null;
      contactPerson?: string | null;
    };
  };
}

export const paymentApi = {
  list: async (params: Record<string, unknown>) => {
    const { data } = await api.get<ListEnvelope<PaymentRow> & { meta: { collected: number } }>(
      `/payments${qs(params)}`
    );
    return { items: data.data, meta: data.meta };
  },
  methods: async () => (await api.get<ApiEnvelope<string[]>>('/payments/methods')).data.data,
  record: async (invoiceId: string, amount: number, method?: string) =>
    (await api.post('/payments/record', { invoiceId, amount, method })).data,
  publicInvoice: async (id: string) =>
    (await api.get<ApiEnvelope<Invoice>>(`/payments/public/invoice/${id}`)).data.data,
  /** Read-only invoice for the printable "Download PDF" page linked from the email. */
  invoiceDocument: async (id: string, demo = false) =>
    (await api.get<ApiEnvelope<Invoice>>(`/payments/public/invoice/${id}/document${demo ? '?demo=1' : ''}`)).data
      .data,
  /** What the pay page will charge — the balance; card surcharges are banned. */
  quote: async (id: string) =>
    (
      await api.get<ApiEnvelope<{ balance: number; total: number; currency: string }>>(
        `/payments/public/quote/${id}`
      )
    ).data.data,
  /** Open an ANZ Worldline hosted checkout for the invoice balance. */
  startCheckout: async (id: string) =>
    (await api.post<ApiEnvelope<{ redirectUrl: string }>>(`/payments/public/checkout/${id}`)).data
      .data,
  /** Back from Worldline — the API reads the real result from the gateway. */
  confirmCheckout: async (id: string, hostedCheckoutId: string) =>
    (
      await api.post<
        ApiEnvelope<{
          status: 'PENDING' | 'SUCCESS' | 'FAILED' | 'CANCELLED' | 'REFUNDED' | null;
          invoiceNumber?: string;
          invoiceStatus?: string;
        }>
      >(`/payments/public/checkout/${id}/confirm`, { hostedCheckoutId })
    ).data.data,
  /** Client-initiated payment from the invoice QR / pay page (mock provider). */
  pay: async (id: string, method = 'card') =>
    (await api.post<ApiEnvelope<{ alreadyPaid: boolean }>>(`/payments/public/pay/${id}`, { method }))
      .data.data,
};

// ── Payment settings ─────────────────────────────────────
export type PaymentProviderName = 'worldline' | 'mock' | 'stripe' | 'razorpay';

export interface PaymentSettings {
  provider: PaymentProviderName;
  publishableKey: string;
  worldlineEnvironment: 'live' | 'test';
  worldlineMerchantId: string;
  worldlineApiKeyId: string;
  worldlineWebhookKeyId: string;
  cardPaymentsEnabled: boolean;
  payOnlineCardEnabled: boolean;
  upiEnabled: boolean;
  upiId: string;
  bankTransferEnabled: boolean;
  bankName: string;
  accountName: string;
  bsb: string;
  accountNumber: string;
  payInstructions: string;
  // Admin read only — secret key is masked.
  hasSecretKey?: boolean;
  secretKeyLast4?: string;
  hasWorldlineApiSecret?: boolean;
  worldlineApiSecretLast4?: string;
  hasWorldlineWebhookSecret?: boolean;
  worldlineWebhookSecretLast4?: string;
  worldlineReady?: boolean;
}

export type PaymentSettingsInput = Partial<PaymentSettings> & {
  secretKey?: string;
  worldlineApiSecret?: string;
  worldlineWebhookSecret?: string;
};

/** Non-sensitive settings surfaced on the invoice / pay page. */
export type PublicPaymentSettings = Omit<
  PaymentSettings,
  | 'hasSecretKey'
  | 'secretKeyLast4'
  | 'worldlineEnvironment'
  | 'worldlineMerchantId'
  | 'worldlineApiKeyId'
  | 'worldlineWebhookKeyId'
  | 'hasWorldlineApiSecret'
  | 'worldlineApiSecretLast4'
  | 'hasWorldlineWebhookSecret'
  | 'worldlineWebhookSecretLast4'
  | 'worldlineReady'
> & {
  /** False when the gateway is selected but its credentials are incomplete. */
  cardGatewayReady: boolean;
};

export interface OrganisationSettings {
  companyName: string;
  legalName: string;
  abn: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  state: string;
  postcode: string;
  country: string;
  billingEmail: string;
  supportEmail: string;
  phone: string;
  phoneCountry: string;
  website: string;
  disputeWindowDays: number;
  locale: string;
  currency: string;
}

/** One login's Access Point PIN, as the admin sees it. */
export interface PinHolder {
  userId: string;
  userType: 'SUPER_ADMIN' | 'EMPLOYEE' | 'CLIENT';
  name: string;
  email: string;
  /** Customer's company, for customer logins. */
  company: string | null;
  active: boolean;
  pin: string;
}

export const settingsApi = {
  // Everyone's Access Point PIN (admin only); a new PIN for one login.
  accessPins: async () => (await api.get<ApiEnvelope<PinHolder[]>>('/admin/access-pins')).data.data,
  regenerateAccessPin: async (userType: PinHolder['userType'], userId: string) =>
    (await api.post<ApiEnvelope<{ pin: string }>>(`/admin/access-pins/${userType}/${userId}/regenerate`)).data.data,
  getOrganisation: async () =>
    (await api.get<ApiEnvelope<OrganisationSettings>>('/admin/organisation')).data.data,
  updateOrganisation: async (body: Partial<OrganisationSettings>) =>
    (await api.put<ApiEnvelope<OrganisationSettings>>('/admin/organisation', body)).data.data,
  publicOrganisation: async () =>
    (await api.get<ApiEnvelope<OrganisationSettings>>('/payments/public/organisation')).data.data,
  getPayment: async () =>
    (await api.get<ApiEnvelope<PaymentSettings>>('/admin/payment-settings')).data.data,
  updatePayment: async (body: PaymentSettingsInput) =>
    (await api.put<ApiEnvelope<PaymentSettings>>('/admin/payment-settings', body)).data.data,
  testWorldline: async () =>
    (
      await api.post<
        ApiEnvelope<{ ok: boolean; result?: string; environment: string; merchantId: string }>
      >('/admin/payment-settings/worldline/test')
    ).data.data,
  publicPayment: async () =>
    (await api.get<ApiEnvelope<PublicPaymentSettings>>('/payments/public/settings')).data.data,
  getAccountManager: async () =>
    (await api.get<ApiEnvelope<{ employeeId: string | null }>>('/admin/account-manager')).data.data,
  setAccountManager: async (employeeId: string | null) =>
    (await api.put<ApiEnvelope<{ employeeId: string | null }>>('/admin/account-manager', { employeeId }))
      .data.data,
};

// ── ABN lookup ───────────────────────────────────────────
export interface AbnLookupResult {
  abn: string;
  abnStatus: string;
  abnStatusFrom: string;
  acn: string;
  entityName: string;
  businessNames: string[];
  entityTypeCode: string;
  entityTypeName: string;
  postcode: string;
  state: string;
  gstFrom: string;
}

export const abnApi = {
  /** Look an ABN up on the Australian Business Register to prefill the form. */
  lookup: async (abn: string) =>
    (await api.get<ApiEnvelope<AbnLookupResult>>(`/abn/lookup?abn=${encodeURIComponent(abn)}`)).data
      .data,
};

// ── Geocoding ────────────────────────────────────────────
export interface ReverseGeocodeResult {
  line1: string;
  city: string;
  postcode: string;
  country: string;
  countryCode: string;
  /** 'approximate' means the match was a town or larger — no usable postcode. */
  precision: 'exact' | 'approximate';
}

export interface AddressSuggestion {
  label: string;
  line1: string;
  line2: string;
  city: string;
  postcode: string;
  country: string;
  countryCode: string;
}

export const geoApi = {
  /** Turn browser coordinates into an address the form can prefill. */
  reverse: async (lat: number, lon: number) =>
    (
      await api.get<ApiEnvelope<ReverseGeocodeResult>>(
        `/geo/reverse?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`
      )
    ).data.data,

  /**
   * Suggest addresses for a few typed characters, optionally scoped to one
   * country (ISO-3166 alpha-2). Powers the address autocomplete.
   */
  search: async (query: string, country?: string) =>
    (
      await api.get<ApiEnvelope<AddressSuggestion[]>>(
        `/geo/search?q=${encodeURIComponent(query)}${
          country ? `&country=${encodeURIComponent(country)}` : ''
        }`
      )
    ).data.data,
};
