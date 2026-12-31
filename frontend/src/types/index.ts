export type Role = 'SUPER_ADMIN' | 'CLIENT' | 'SUPPLIER' | 'EMPLOYEE';

export interface User {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  role: Role;
  /** Team members only — contact number shown to clients as account manager. */
  phone?: string | null;
  avatarUrl?: string | null;
  approvalStatus?: 'PENDING' | 'APPROVED' | 'REJECTED';
  isActive?: boolean;
  lastLoginAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface ApiEnvelope<T> {
  success: boolean;
  message: string;
  data: T;
  errors?: Record<string, string>;
  meta?: PageMeta;
}

export interface PageMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface Paginated<T> {
  items: T[];
  meta: PageMeta;
}

export type LicenceStatus =
  | 'ACTIVE'
  | 'EXPIRING_SOON'
  | 'CRITICAL'
  | 'EXPIRED'
  | 'SUSPENDED';

export type InvoiceStatus =
  | 'DRAFT'
  | 'SENT'
  | 'PENDING'
  | 'PARTIALLY_PAID'
  | 'PAID'
  | 'OVERDUE'
  | 'CANCELLED';

export interface Product {
  id: string;
  productCode: string;
  sku?: string | null;
  type?: string | null;
  name: string;
  description?: string | null;
  category?: string | null;
  unit?: string | null;
  pricePerQty: string;
  taxRate: string;
  totalStock: number;
  availableStock: number;
  reservedStock: number;
  lowStockThreshold: number;
  status: 'ACTIVE' | 'INACTIVE';
  priceMode?: 'AUTOMATIC' | 'MANUAL';
  /** ISO-3166 alpha-2 code; null on products created before the field existed. */
  country?: string | null;
  billingPeriod?: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'ANNUALLY' | 'ONE_TIME' | null;
  contractTerm?: 'ONE_TIME' | 'TRIAL' | 'CONTRACT_1_YEAR' | 'CONTRACT_2_YEARS' | null;
  gstType?: 'INCLUSIVE' | 'EXCLUSIVE' | null;
  /** Optional; **double asterisks** mark bold runs. */
  planInclusive?: string | null;
  createdAt: string;
}

export type AddressType = 'PRINCIPAL' | 'BILLING' | 'SHIPPING';

export type BusinessType =
  | 'HOSPITALITY_AND_TOURISM'
  | 'FARMING_AND_AGRICULTURE'
  | 'MINING'
  | 'FISHING_AND_FORESTRY'
  | 'MANUFACTURING'
  | 'CONSTRUCTION'
  | 'PROCESSING'
  | 'RETAIL_AND_WHOLESALE'
  | 'HEALTHCARE_AND_TRANSPORT'
  | 'INFORMATION_TECHNOLOGY'
  | 'EDUCATION_AND_RESEARCH'
  | 'FINANCE_AND_MEDIA';

export interface Address {
  id: string;
  type: AddressType;
  line1?: string | null;
  line2?: string | null;
  city?: string | null;
  suburb?: string | null;
  state?: string | null;
  postcode?: string | null;
  country: string;
}

export interface CustomerProduct {
  id: string;
  price: string;
  /** Percentage taken off the agreed price (0–100), before GST. */
  discountPercent?: string | null;
  /** What an admin-set agreed price is per (null = the product's own period). */
  priceBasis?: 'DAILY' | 'MONTHLY' | null;
  unit?: string | null;
  /** Optional Unit/Hours multiplier (shared across a licence group). */
  unitHoursEnabled?: boolean;
  unitHours?: string | null;
  /** Advance recurring billing — invoices auto-generate each period. */
  advancePayment?: boolean;
  taxRate?: string | null;
  /** Contract term: 'LOCKED' (committed) or 'TRIAL' (evaluation). */
  contractType?: string | null;
  /** 'INCLUSIVE' (price includes GST) or 'EXCLUSIVE' (GST added on top). */
  gstType?: string | null;
  /** Invoicing/payment term agreed for this assignment (e.g. "30 Days"). */
  invoicingTerm?: string | null;
  issueDate: string;
  expiryDate?: string | null;
  status: LicenceStatus;
  /** 'PENDING' for client-added products awaiting admin approval, else 'APPROVED'. */
  approvalStatus?: string;
  notes?: string | null;
  product: Product;
  licence?: { licenceKey: string } | null;
}

export type AccountStatus = 'ACTIVE' | 'ACTIVE_TRIAL' | 'DORMANT' | 'SUSPENDED';

export interface Customer {
  id: string;
  /** System-generated, immutable business key (EGD-2627-5000). */
  clientId: string;

  // Company Information
  /** ISO-3166 alpha-2 registration country; drives which identifiers apply. */
  registrationCountry?: string | null;
  /** Country-specific identifiers keyed by field, e.g. { abn, acn } or { companyNumber, vat }. */
  companyIdentifiers?: Record<string, string> | null;
  abn?: string | null;
  acn?: string | null;
  companyName?: string | null;
  tradingAs?: string | null;
  tradingNames?: string[] | null;
  businessType?: BusinessType | null;

  // Contact Information
  contactPerson?: string | null;
  contactEmail?: string | null;
  contactMobile?: string | null;
  contactMobileCountry?: string | null;
  contactPosition?: string | null;
  authorized?: boolean;
  authorizedPerson?: string | null;
  authorizedEmail?: string | null;
  authorizedMobile?: string | null;
  authorizedMobileCountry?: string | null;

  // Invoicing Details
  billingEmail?: string | null;
  billingContactPerson?: string | null;
  billingContactNumber?: string | null;
  billingContactNumberCountry?: string | null;
  creditScore?: number | null;
  /** Client portal only — invoicing term surfaced from the latest product assignment. */
  invoicingTerm?: string | null;

  reference?: string | null;

  // Customer Credential — the linked portal login (email only; the password is
  // never sent with the record, it is fetched on demand via revealCredential).
  credentialEmail?: string | null;
  hasCredential?: boolean;

  status: 'ACTIVE' | 'ARCHIVED';
  /** Admin-pinned account standing. ACTIVE means "auto-derive". */
  accountStatus: AccountStatus;
  /** Standing resolved for display: pinned override, else derived from activity. */
  accountStatusEffective?: AccountStatus;
  /** Admin renewal end — the account reads as ACTIVE until then. */
  accountRenewedUntil?: string | null;
  /** Per-customer "Auto invoice" switch (off by default = admins invoice by hand). */
  autoInvoiceEnabled?: boolean;
  /** First day automatic invoicing may bill from. */
  autoInvoiceStartDate?: string | null;
  /** Reason the admin gave for the current suspension (only while SUSPENDED). */
  suspendReason?: string | null;
  /** True when the suspension is the automatic overdue-payment one — Invoices stay open then. */
  suspendedForPayment?: boolean;
  createdAt: string;
  addresses?: Address[];
  directors?: Director[];
  itContacts?: ItContact[];
  documents?: CustomerDocument[];
  customerProducts?: CustomerProduct[];
  invoices?: Invoice[];
  _count?: { customerProducts: number };
  /** Team member assigned as this client's account manager (admin-set). */
  accountManagerId?: string | null;
  accountManager?: {
    id?: string;
    firstName: string;
    lastName: string;
    email: string;
    phone?: string | null;
    avatarUrl?: string | null;
    designation?: string | null;
  } | null;
}

/**
 * An editable region the admin places on a flat agreement PDF (most PDFs have no
 * real form fields). Coordinates are fractions of the page (0–1, top-left origin)
 * so they render the same at any zoom.
 */
export interface AgreementField {
  id: string;
  /** 'checkbox' — a box the signer ticks (auto-detected on upload or placed by the admin). */
  kind: 'text' | 'signature' | 'checkbox';
  label: string;
  /** 0-based page index. */
  page: number;
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
  /** Who filled this field in on the submitted copy; unset while still empty. */
  filledBy?: 'client' | 'admin';
}

/** An agreement/contract file uploaded against a customer. */
export interface CustomerDocument {
  id: string;
  customerId: string;
  fileName: string;
  url: string;
  size: number;
  contentType?: string | null;
  /**
   * Lifecycle: AWAITING_CLIENT (client must fill + sign) → SUBMITTED (awaiting
   * admin approval) → APPROVED. Legacy rows may still read PENDING, treated the
   * same as AWAITING_CLIENT. REJECTED = admin did not approve; the client
   * fills, signs and resubmits.
   */
  status?: 'AWAITING_CLIENT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'PENDING';
  /** Editable regions the admin placed for the client to fill; null until set. */
  fields?: AgreementField[] | null;
  /** The client's filled + signed PDF; present once submitted. */
  signedUrl?: string | null;
  signedAt?: string | null;
  /** Every submit / fill, oldest first; the IP is read server-side. */
  signLog?: { by: 'client' | 'admin'; name: string; ip: string; at: string }[] | null;
  submittedAt?: string | null;
  approvedAt?: string | null;
  uploadedById?: string | null;
  createdAt: string;
}

export interface Director {
  id: string;
  firstName?: string | null;
  middleName?: string | null;
  lastName?: string | null;
  email: string;
  contactNumber?: string | null;
  contactNumberCountry?: string | null;
}

export interface ItContact {
  id: string;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  phoneCountry?: string | null;
}

/** A portal login linked to a customer (admin can provision several). */
export interface CustomerCredential {
  id: string;
  email: string;
  isActive: boolean;
  approvalStatus: string;
  createdAt: string;
}

/**
 * One product's share of an invoice line, captured when the invoice was issued.
 * A line can bill a whole licence group, so the breakdown is per product — and
 * these values are a snapshot, so changing an agreed price on the customer's
 * assignment later never rewrites an invoice that has already gone out.
 */
export interface InvoiceItemProduct {
  id: string;
  productId?: string | null;
  name: string;
  sku?: string | null;
  /** The unit the agreed price is per (e.g. "user", "mailbox"). */
  unit?: string | null;
  /** The agreed price per unit at issue time. */
  agreedPrice: string;
  /** The Unit/Hours multiplier at issue time; null when not unit-priced. */
  unitHours?: string | null;
  /** This product's own GST rate at issue time; null falls back to the line's. */
  taxRate?: string | null;
  /** 'INCLUSIVE' or 'EXCLUSIVE' for this product; null falls back to the line's. */
  gstType?: string | null;
  /** This product's share of the line's total, GST inclusive. */
  amount: string;
  position: number;
}

export interface InvoiceItem {
  id: string;
  productId?: string | null;
  /**
   * Per-product snapshot of what this line bills, in display order. Empty on a
   * manually typed line and on invoices issued before the snapshot existed —
   * both render from what the line itself stores.
   */
  products?: InvoiceItemProduct[];
  /**
   * The product this line bills, when it came from a product assignment. Included
   * on a single-invoice fetch so the invoice template can show the product and
   * its details rather than only the typed description.
   */
  product?: Product | null;
  /** Licence number for the line (a licence group's key), shown on the invoice. */
  sku?: string | null;
  description: string;
  quantity: number;
  unitPrice: string;
  taxRate: string;
  taxAmount: string;
  lineTotal: string;
  /** Contract term for this line: 'LOCKED' or 'TRIAL'. */
  contractType?: string | null;
  /** 'INCLUSIVE' (unitPrice contains GST) or 'EXCLUSIVE' (GST added on top). */
  gstType?: string | null;
}

export interface Payment {
  id: string;
  amount: string;
  status: string;
  paidAt?: string | null;
  paymentMethod?: string | null;
}

export interface Invoice {
  id: string;
  invoiceNumber: string;
  invoiceDate: string;
  /** Invoice date + the term's payment window — when payment is due. */
  dueDate: string;
  /** The payment window only (e.g. DUE_ON_RECEIPT, NET_7), not the billing cycle. */
  term?: string | null;
  /**
   * When the next invoice is raised. Drives this invoice's billing period and
   * pro-rated line amounts. Null on invoices raised before the payment term and
   * the billing cycle were split apart.
   */
  nextBillingDate?: string | null;
  /** Raised with "Manual Invoice": bills invoice date → billing date (both
   *  inclusive) and never starts the monthly auto-invoicing. */
  isManual?: boolean;
  /** Raise the next invoice automatically from this one (needs the customer's
   *  Auto invoice switch on). */
  autoNextInvoice?: boolean;
  /** Email the next automatic invoice to the client. */
  autoEmail?: boolean;
  reference?: string | null;
  subtotal: string;
  tax: string;
  discount: string;
  total: string;
  amountPaid: string;
  currency: string;
  status: InvoiceStatus;
  paymentUrl?: string | null;
  paymentQrUrl?: string | null;
  notes?: string | null;
  items?: InvoiceItem[];
  payments?: Payment[];
  customer?: Partial<Customer>;
  createdAt: string;
}

export interface DashboardSummary {
  totalSales: { allTime: number; current: number; previous: number; changePct: number };
  revenue: { current: number; previous: number; changePct: number };
  customers: { total: number; new: number; changePct: number };
  products: { active: number; lowStock: number };
  /** Everything still owed — matches the Billing page's Outstanding tab. */
  outstanding: { count: number; amount: number };
  /** Owed and past its due date — matches the Billing page's Overdue tab. */
  overdue: { count: number; amount: number };
  licences: { active: number; expiringSoon: number; expired: number; suspended: number };
}

export interface TaskOverview {
  total: number;
  inProgress: number;
  pending: number;
  completed: number;
  upcoming: Array<{
    id: string;
    title: string;
    dueDate: string | null;
    progress: 'NOT_STARTED' | 'IN_PROGRESS' | 'ONGOING' | 'COMPLETED';
    customer: string;
  }>;
}

export interface LicenceRow {
  id: string;
  clientId: string;
  customer: string;
  product: string;
  licence: string;
  expiryDate?: string | null;
  daysRemaining: number | null;
  status: LicenceStatus;
}

export interface LowStockRow {
  id: string;
  name: string;
  sku: string;
  available: number;
  threshold: number;
  status: 'LOW' | 'OUT_OF_STOCK';
}

export interface SeriesPoint {
  date: string;
  value: number;
}

// ── Tasks (Microsoft Planner-style board) ────────────────
export type TaskProgress = 'NOT_STARTED' | 'IN_PROGRESS' | 'ONGOING' | 'COMPLETED';
export type TaskPriority = 'URGENT' | 'IMPORTANT' | 'MEDIUM' | 'LOW';

export interface TaskLabel {
  id: string;
  customerId: string;
  name: string;
  color: string;
  createdAt: string;
}

export interface TaskAssignee {
  id?: string;
  userId: string;
  userType: Role;
  name: string;
  email?: string | null;
  avatarUrl?: string | null;
}

export interface ChecklistItem {
  id: string;
  taskId: string;
  text: string;
  done: boolean;
  order: number;
}

export interface TaskComment {
  id: string;
  taskId: string;
  authorId: string;
  authorType: Role;
  authorName: string;
  body: string;
  createdAt: string;
  /** Files sent with this chat message (task-level uploads are not included). */
  attachments?: TaskAttachment[];
  /** Emoji reactions — one entry per (person, emoji). */
  reactions?: TaskCommentReaction[];
  /** The message this one replies to; null when it isn't a reply or the original was deleted. */
  replyToId?: string | null;
}

export interface TaskCommentReaction {
  id: string;
  commentId: string;
  userId: string;
  userType: Role;
  userName: string;
  emoji: string;
  createdAt: string;
}

export type TaskNoteKind = 'NOTE' | 'ACCESS_POINT';

export interface TaskNote {
  id: string;
  taskId: string;
  /** Which thread this entry belongs to: the Notes section or Access Point tab. */
  kind?: TaskNoteKind;
  authorId: string;
  authorType: Role;
  authorName: string;
  /** Only Access Point entries use this (their Subject column). */
  subject?: string | null;
  body: string;
  createdAt: string;
}

/** One line of a task's Access Point record: who opened the tab, or what they changed. */
export interface AccessPointLog {
  id: string;
  taskId: string;
  userId: string;
  userType: Role;
  userName: string;
  action: 'UNLOCKED' | 'ADDED' | 'EDITED' | 'DELETED' | 'PIN_FAILED';
  detail: string | null;
  createdAt: string;
}

/** An unlocked Access Point tab: its entries and record (newest first). */
export interface AccessPointData {
  entries: TaskNote[];
  log: AccessPointLog[];
}

/** A task's old and new website, set in its Archive tab. */
export interface TaskSiteLinks {
  oldSiteUrl?: string | null;
  newSiteUrl?: string | null;
  updatedAt?: string;
}

export interface TaskAttachment {
  id: string;
  taskId: string;
  /** TASK = Attachments tab / chat / approval files; ARCHIVE = the Archive tab. */
  kind?: string | null;
  fileName: string;
  url: string;
  size: number;
  contentType?: string | null;
  uploadedById?: string | null;
  /** Uploader's display name, resolved live on read (may be null for old files). */
  uploadedByName?: string | null;
  createdAt: string;
}

export type TaskApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface TaskApproval {
  id: string;
  taskId: string;
  subject: string;
  message: string;
  status: TaskApprovalStatus;
  feedback?: string | null;
  requestedById: string;
  requestedByType: Role;
  requestedByName: string;
  decidedById?: string | null;
  decidedByType?: Role | null;
  decidedByName?: string | null;
  decidedAt?: string | null;
  /** When an admin re-opened this rejected entry's expired resubmission window. */
  resubmitReopenedAt?: string | null;
  resubmitReopenedByName?: string | null;
  createdAt: string;
  updatedAt: string;
  /** Images/files uploaded with the request; downloadable at original size. */
  attachments?: TaskAttachment[];
  /** Set on a resubmission: the rejected top-level request it answers. */
  parentId?: string | null;
}

export interface Task {
  id: string;
  /** Human-readable unique identifier, e.g. TSK-EGD-5000. */
  taskNumber: string;
  customerId: string;
  bucketId: string;
  title: string;
  description?: string | null;
  /** Who last wrote the notes, and when — shown in the Full Notes popup. */
  descriptionAuthorName?: string | null;
  descriptionUpdatedAt?: string | null;
  progress: TaskProgress;
  priority: TaskPriority;
  startDate?: string | null;
  dueDate?: string | null;
  order: number;
  completedAt?: string | null;
  /** Whether this task shows the Social Media Dashboard tab (set by admin/team). */
  showSocialDashboard?: boolean;
  /** Whether this task shows the Content Calendar tab (set by admin/team). */
  showContentCalendar?: boolean;
  /** Report tabs (set by admin/team): SEO Dashboard, Local Listing, Azure Performance. */
  showSeoDashboard?: boolean;
  showLocalListing?: boolean;
  showAzurePerformance?: boolean;
  /** Team the task is assigned to; the client sees this instead of the employees. */
  assignedTeam?: string | null;
  createdById?: string | null;
  createdAt: string;
  updatedAt: string;
  assignees: TaskAssignee[];
  labels: TaskLabel[];
  checklist: ChecklistItem[];
  comments: TaskComment[];
  notes: TaskNote[];
  attachments: TaskAttachment[];
  /** Admin-managed media (Archive tab). Clients/team can view, not mutate. */
  archive: TaskAttachment[];
  /** Old/new website links set in the Archive tab (shown side by side on Preview). */
  siteLinks?: TaskSiteLinks | null;
  approvals: TaskApproval[];
}

export interface TaskBucket {
  id: string;
  customerId: string;
  name: string;
  order: number;
  tasks: Task[];
}

export interface TaskBoard {
  buckets: TaskBucket[];
  labels: TaskLabel[];
  /** Number the next created task will receive (preview, may shift). */
  nextTaskNumber?: string;
}

/** A staff member a task can be assigned to. */
export type AssignableUser = Omit<TaskAssignee, 'id'>;

export interface AppointmentAttendee {
  id: string;
  name: string;
  email: string;
}

export interface Appointment {
  id: string;
  customerId?: string | null;
  title: string;
  location?: string | null;
  notes?: string | null;
  startAt: string;
  endAt: string;
  createdById: string;
  createdByName: string;
  attendees: AppointmentAttendee[];
}

