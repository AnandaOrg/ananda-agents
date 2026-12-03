// Shapes the API returns and accepts. Money is always integer cents; dates are ISO strings.
import { z } from 'zod';
import type { CartonsByFlavour, Commission, Flavour, OwnershipState } from './domain';

export const LOCALES = ['en', 'bg', 'he'] as const;
export type Locale = (typeof LOCALES)[number];
/** System / Light / Dark; dark is the default (design system › Light mode). */
export const THEMES = ['system', 'light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];
export const PROFORMA_LANGUAGES = ['en', 'bg', 'he'] as const;
/** Each language named in itself, for pickers. */
export const LANGUAGE_NAMES = { en: 'English', bg: 'Български', he: 'עברית' } as const;
export type ProformaLanguage = (typeof PROFORMA_LANGUAGES)[number];
export type Role = 'agent' | 'admin';

export const ORDER_STATUSES = ['waiting_for_payment', 'paid', 'sent_to_warehouse', 'delivered', 'invoice_issued', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
/** What the agent sees: the stored status, with unpaid orders past their due date shown as late. */
export type OrderDisplayStatus = OrderStatus | 'late';
/** `needs_changes`: the Admin sent a new customer back with a reason; the Broker fixes it and sends it again. */
export type CustomerStatus = 'waiting_for_approval' | 'needs_changes' | 'active' | 'rejected';
export type CustomerChip =
  | { kind: 'late'; days: number }
  | { kind: 'waiting_for_approval' }
  | { kind: 'needs_changes' }
  | { kind: 'paid_up' }
  | { kind: 'owes' }
  | { kind: 'rejected' }
  | { kind: 'new' };

export interface Me {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  /** A new sign-in e-mail waiting for its confirmation link to be opened. */
  pendingEmail: string | null;
  role: Role;
  locale: Locale;
  theme: Theme;
  payment: PaymentDetails;
}

export interface PaymentDetails {
  accountHolder: string | null;
  ibanMasked: string | null;
  bank: string | null;
  bic: string | null;
  isSet: boolean;
  /** A changed account waits BANK_CHANGE_HOLD_HOURS before payouts go to it, and can be cancelled until then. */
  pending: { accountHolder: string; ibanMasked: string; bank: string | null; bic: string | null; from: string } | null;
}

export interface CustomerRow {
  id: string;
  number: string | null;
  name: string;
  vatNumber: string;
  country: string;
  lastOrder: { number: string; date: string } | null;
  owesCents: number;
  lateCents: number;
  chip: CustomerChip;
  /** The Admin's reason when a new customer was sent back for changes or declined. */
  reason: string | null;
}

export interface CustomersOverview {
  customers: CustomerRow[];
  kpi: { lateCents: number; lateCustomers: number; dueThisWeekCents: number; unpaidCents: number };
}

export interface CustomerDetail {
  id: string;
  number: string | null;
  name: string;
  vatNumber: string;
  country: string;
  billingAddress: string;
  deliveryAddress: string | null;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  status: CustomerStatus;
  rejectedReason: string | null;
  paymentTermsDays: number;
  reverseCharge: boolean;
  ownedUntil: string | null;
  /** What "Yours until" counts from: the last payment, or the day it became yours (no payment yet). */
  ownedFrom: 'payment' | 'owned_since' | null;
  owes: { cents: number; order: { number: string; daysLate: number } | null };
  lastPaidOrder: { number: string; paidAt: string } | null;
  orders: OrderRow[];
  approvedPrice: { unitPriceCents: number; requestId: string } | null;
  pendingPriceRequest: { targetUnitPriceCents: number; createdAt: string } | null;
}

export interface ViesResult {
  status: 'valid' | 'invalid' | 'unavailable';
  vatNumber: string;
  country: string;
  name: string | null;
  address: string | null;
  checkedAt: string | null;
}

export interface AnandaMatch {
  state: OwnershipState;
  customerId: string | null;
  customerName: string | null;
  agentName: string | null;
  lastOrderDate: string | null;
  freeFrom: string | null;
  takeOverPending: boolean;
  /** "Ask to claim" was sent and waits for the Admin (Royi, Q07). */
  claimPending: boolean;
  remindOn: string | null;
}

export interface SearchResult {
  customers: CustomerRow[];
  vat: { vies: ViesResult; ananda: AnandaMatch } | null;
}

export interface OrderRow {
  id: string;
  number: string;
  customerId: string;
  customerName: string;
  orderedAt: string;
  units: number;
  cartons: number;
  totalCents: number;
  /** Received so far; above 0 and below the total = partly paid (Royi, Q16). */
  paidCents: number;
  /** Still to pay: total minus what was received (0 once paid). */
  owedCents: number;
  status: OrderDisplayStatus;
  daysLate: number;
  dueDate: string;
  commission: Commission;
  /** coming: the sale isn't closed yet · ready: closed, waiting for the payout · paid: paid to the Broker. */
  commissionStatus: 'coming' | 'ready' | 'paid' | 'none';
  commissionPaidAt: string | null;
  paidAt: string | null;
  closedAt: string | null;
  reminders: number;
  lastReminderAt: string | null;
}

export interface OrderDetail extends OrderRow {
  agentName: string;
  customer: { name: string; phone: string | null; email: string | null; country: string; address: string };
  deliveryAddress: string;
  deliveryInstructions: string | null;
  language: ProformaLanguage;
  validUntil: string;
  holdUntil: string;
  lines: { flavour: Flavour; cartons: number; units: number; unitPriceCents: number; lineNetCents: number }[];
  netCents: number;
  vatCents: number;
  vatRateBp: number;
  reverseCharge: boolean;
  unitPriceCents: number;
  discounted: boolean;
  steps: { key: 'sent' | 'paid' | 'warehouse' | 'delivered' | 'invoiced'; at: string | null }[];
  corrections: Correction[];
  cancelledAt: string | null;
  emailFailed: boolean;
  /** Stock hold: extended once already, already over, and whether the Broker can extend it now. */
  hold: { until: string; extended: boolean; ended: boolean; canExtend: boolean };
  lastCall: CallOutcome | null;
}

export interface Correction {
  id: string;
  note: string;
  /** Cartons per flavour, before → after; empty for a note-only correction. */
  lines: { flavour: Flavour; from: number; to: number }[];
  status: RequestStatus;
  decisionNote: string | null;
  createdAt: string;
}

export const CALL_OUTCOMES = ['will_pay_this_week', 'gave_a_date', 'no_answer', 'something_else'] as const;
export type CallOutcomeKind = (typeof CALL_OUTCOMES)[number];
export interface CallOutcome {
  outcome: CallOutcomeKind;
  note: string | null;
  at: string;
}

export type RequestStatus = 'pending' | 'approved' | 'declined';

export type CollectionRow = OrderRow & { phone: string | null; email: string | null; lastCall: CallOutcome | null };

export interface Collections {
  kpi: { lateCents: number; lateCustomers: number; dueThisWeekCents: number; remindersSent: number };
  late: CollectionRow[];
  dueSoon: CollectionRow[];
}

export interface ReminderDraft {
  to: string | null;
  cc: string[];
  subject: string;
  body: string;
  language: ProformaLanguage;
  nextAllowedAt: string | null;
}

/** Commission is shown before VAT; VAT is added when it's paid (Royi, D4). */
export interface Earnings {
  /** Closed sales waiting for the payout, minus open credit notes (never below 0). */
  readyCents: number;
  comingCents: number;
  paidThisYearCents: number;
  creditNotes: CreditNote[];
  orders: OrderRow[];
}

/** Cartons a customer returned after the commission was earned: it comes off the next payout (Royi, A5). */
export interface CreditNote {
  id: string;
  orderId: string;
  orderNumber: string;
  customerName: string;
  cartons: number;
  /** Commission taken back, before VAT (positive). */
  amountCents: number;
  createdAt: string;
}

export type NotificationType =
  | 'customer_approved'
  | 'customer_rejected'
  | 'take_over_approved'
  | 'take_over_declined'
  | 'price_approved'
  | 'price_declined'
  /** Kept for notifications sent before approved and declined were told apart. */
  | 'correction_resolved'
  | 'correction_approved'
  | 'correction_declined'
  | 'claim_approved'
  | 'claim_declined'
  | 'customer_sent_back'
  | 'hold_ending'
  | 'hold_ended'
  | 'event_invited'
  | 'credit_note'
  | 'customer_free'
  | 'order_paid'
  | 'order_delivered'
  | 'commission_paid'
  | 'email_bounced';

export interface AppNotification {
  id: string;
  type: NotificationType;
  params: Record<string, string>;
  link: string;
  read: boolean;
  createdAt: string;
}

export interface NotificationsList {
  unread: number;
  items: AppNotification[];
}

// ---------- Events & festivals (Royi, Q26) ----------

export type EventAnswer = 'yes' | 'no';
export interface BrokerEvent {
  id: string;
  name: string;
  place: string;
  startsOn: string;
  endsOn: string;
  invitedBy: string | null;
  stock: { flavour: Flavour; cartons: number }[];
  answer: EventAnswer | null;
  cartonsSold: number | null;
  commission: Commission | null;
  commissionPaid: boolean;
}
export interface EventsOverview {
  upcoming: BrokerEvent[];
  past: BrokerEvent[];
  kpi: { waiting: number; cartonsSoldThisYear: number; commissionThisYear: Commission; lastEventName: string | null };
}

// ---------- Settings: agreement and commission invoices ----------

export interface SettingsDocs {
  agreement: { id: string; filename: string; uploadedAt: string } | null;
  invoices: { month: string; commission: Commission; status: 'due' | 'received' | 'paid'; invoice: { id: string; filename: string; uploadedAt: string } | null }[];
}

export interface SaleSent {
  orderId: string;
  number: string;
  totalCents: number;
  customerName: string;
  emailedTo: string | null;
  holdUntil: string;
  commission: Commission;
}

// ---------- Request bodies ----------

const trimmed = (max: number) => z.string().trim().min(1).max(max);
export const cartonsSchema = z.record(z.string(), z.number().int().min(0).max(99_999)) as unknown as z.ZodType<CartonsByFlavour>;

/** Same-site path to return to after signing in. */
const nextPath = z.string().max(300).regex(/^\/(?!\/)/).optional();
export const linkRequestSchema = z.object({ email: z.string().trim().toLowerCase().email(), next: nextPath });
export const linkVerifySchema = z.object({ token: z.string().min(20).max(200) });
/** An authenticator code (6 digits) or, where allowed, a recovery code. */
export const codeSchema = z.object({ code: z.string().trim().min(6).max(20) });
export interface TwoStepState {
  on: boolean;
  pending: boolean;
  email: string;
}
export interface TwoStepSetup {
  secret: string;
  qrSvg: string;
  otpauthUrl: string;
}
export interface SignedIn {
  role: Role;
  locale: Locale;
  theme: Theme;
  recoveryCodes?: string[];
}

export const newCustomerSchema = z.object({
  vatNumber: trimmed(20),
  contactName: trimmed(120),
  phone: z.string().trim().regex(/^\+?[0-9 ()\-]{6,20}$/, 'phone'),
  email: z.string().trim().toLowerCase().email(),
  deliveryAddress: z.string().trim().max(300).optional().nullable(),
  /** Only when VIES is unavailable or the number is not in the register; flagged for Admin review. */
  manual: z.object({ name: trimmed(200), country: z.string().trim().length(2), address: trimmed(300) }).optional(),
});
export type NewCustomerInput = z.infer<typeof newCustomerSchema>;

export const saleSchema = z.object({
  customerId: z.string().uuid(),
  cartons: cartonsSchema,
  language: z.enum(PROFORMA_LANGUAGES),
  deliveryInstructions: z.string().trim().max(500).optional().nullable(),
  idempotencyKey: z.string().uuid(),
});
export type SaleInput = z.infer<typeof saleSchema>;

export const priceRequestSchema = z.object({ targetUnitPriceCents: z.number().int().min(1).max(100_000), note: z.string().trim().max(500).optional() });
/** A correction: new cartons per flavour, a note, or both. */
export const correctionSchema = z
  .object({ note: z.string().trim().max(1000).optional(), cartons: cartonsSchema.optional() })
  .refine((v) => !!v.note || (v.cartons && Object.keys(v.cartons).length > 0), { message: 'empty' });
export const callOutcomeSchema = z.object({ outcome: z.enum(CALL_OUTCOMES), note: z.string().trim().max(200).optional() });
export const eventAnswerSchema = z.object({ answer: z.enum(['yes', 'no']).nullable() });
export const TAKE_OVER_REASONS = ['customer_asked', 'owner_agreed', 'my_area', 'other'] as const;
export const takeOverSchema = z.object({ reason: z.enum(TAKE_OVER_REASONS), note: z.string().trim().max(1000).optional() });
/** Fix and send: what the Broker can change on a customer the Admin sent back. */
export const customerFixSchema = z.object({
  contactName: trimmed(120),
  phone: z.string().trim().regex(/^\+?[0-9 ()\-]{6,20}$/, 'phone'),
  email: z.string().trim().toLowerCase().email(),
  deliveryAddress: z.string().trim().max(300).optional().nullable(),
  billingAddress: z.string().trim().max(300).optional(),
});
export type CustomerFixInput = z.infer<typeof customerFixSchema>;
/** A file sent as base64 JSON (PDF or a photo); about 3 MB at most, under the 4.5 MB request limit. */
export const uploadSchema = z.object({
  filename: z.string().trim().min(1).max(200),
  contentType: z.enum(['application/pdf', 'image/png', 'image/jpeg']),
  dataB64: z.string().min(1).max(4_400_000),
});
export const invoiceUploadSchema = uploadSchema.extend({ month: z.string().regex(/^\d{4}-\d{2}$/) });
export const noteSchema = z.object({ note: trimmed(1000) });
export const optionalNoteSchema = z.object({ note: z.string().trim().max(1000).optional() });
export const reminderSchema = z.object({ subject: trimmed(200), body: trimmed(5000) });
export const paymentDetailsSchema = z.object({ accountHolder: trimmed(120), iban: trimmed(40) });
export const profileSchema = z.object({ locale: z.enum(LOCALES).optional(), theme: z.enum(THEMES).optional() }).refine((v) => v.locale || v.theme, { message: 'empty' });
/** Settings › Profile. */
export const profileDetailsSchema = z.object({
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().regex(/^\+?[0-9 ()\-]{6,20}$/, 'phone').nullable().optional(),
});
export const emailChangeSchema = z.object({ email: z.string().trim().toLowerCase().email().max(200) });
export const emailConfirmSchema = z.object({ token: z.string().min(20).max(200) });
export const decisionSchema = z.object({ note: z.string().trim().max(1000).optional() });

export type Health = { ok: boolean; db: 'up' | 'down'; time: string };
