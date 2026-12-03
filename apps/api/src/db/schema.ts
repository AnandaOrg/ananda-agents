// Database schema. Money in integer cents. Contact data and IBANs are stored encrypted
// (AES-256-GCM, see core/crypto.ts); columns ending in _enc hold ciphertext.
import { boolean, date, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

const pk = () => uuid('id').primaryKey().defaultRandom();
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const ts = (name: string) => timestamp(name, { withTimezone: true });

export const roleEnum = pgEnum('role', ['agent', 'admin']);
export const localeEnum = pgEnum('locale', ['en', 'bg', 'he']);
export const themeEnum = pgEnum('theme', ['system', 'light', 'dark']);
export const proformaLanguageEnum = pgEnum('proforma_language', ['en', 'bg', 'he']);
export const customerStatusEnum = pgEnum('customer_status', ['waiting_for_approval', 'active', 'rejected', 'needs_changes']);
export const customerSourceEnum = pgEnum('customer_source', ['vies', 'manual']);
export const flavourEnum = pgEnum('flavour', ['aloha', 'gaia', 'santorini', 'kyoto']);
export const orderStatusEnum = pgEnum('order_status', ['waiting_for_payment', 'paid', 'sent_to_warehouse', 'delivered', 'invoice_issued', 'cancelled']);
export const requestTypeEnum = pgEnum('request_type', ['take_over', 'price', 'correction', 'claim']);
export const requestStatusEnum = pgEnum('request_status', ['pending', 'approved', 'declined']);

export const users = pgTable('users', {
  id: pk(),
  email: text('email').notNull().unique(),
  // Sign-in is by e-mail link or Google, then two-step verification; no passwords (client decision).
  passwordHash: text('password_hash'),
  name: text('name').notNull(),
  role: roleEnum('role').notNull().default('agent'),
  locale: localeEnum('locale').notNull().default('en'),
  theme: themeEnum('theme').notNull().default('dark'),
  phone: text('phone'),
  accountHolder: text('account_holder'),
  ibanEnc: text('iban_enc'),
  ibanLast4: text('iban_last4'),
  bank: text('bank'),
  bic: text('bic'),
  /** A changed bank account, waiting `pending_from` before payouts go to it; the Broker can cancel it until then. */
  pendingHolder: text('pending_holder'),
  pendingIbanEnc: text('pending_iban_enc'),
  pendingIbanLast4: text('pending_iban_last4'),
  pendingBank: text('pending_bank'),
  pendingBic: text('pending_bic'),
  pendingFrom: ts('pending_from'),
  /** A new sign-in e-mail, waiting for the link sent to it to be opened. */
  pendingEmail: text('pending_email'),
  pendingEmailTokenHash: text('pending_email_token_hash'),
  pendingEmailExpiresAt: ts('pending_email_expires_at'),
  active: boolean('active').notNull().default(true),
  /** Authenticator-app (TOTP) secret, encrypted; a pending one while set-up is not confirmed yet. */
  totpSecretEnc: text('totp_secret_enc'),
  totpPendingEnc: text('totp_pending_enc'),
  totpEnabledAt: ts('totp_enabled_at'),
  /** Last accepted 30-second step, so a code can't be used twice. */
  totpLastStep: integer('totp_last_step'),
  /** sha256 of unused one-time recovery codes. */
  recoveryCodes: jsonb('recovery_codes').$type<string[]>().notNull().default([]),
  createdAt: createdAt(),
});

export const sessions = pgTable('sessions', {
  id: pk(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: ts('expires_at').notNull(),
  /** When the second step passed; null while the session waits for the authenticator code. */
  mfaAt: ts('mfa_at'),
  createdAt: createdAt(),
});

/** Single-use e-mail sign-in links (15 minutes). */
export const loginLinks = pgTable('login_links', {
  id: pk(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: ts('expires_at').notNull(),
  usedAt: ts('used_at'),
  createdAt: createdAt(),
});

/** Failed sign-ins per sha256(e-mail|IP), kept in the database so the limit holds across API instances. */
export const loginAttempts = pgTable('login_attempts', {
  key: text('key').primaryKey(),
  n: integer('n').notNull(),
  firstAt: ts('first_at').notNull(),
});

export const customers = pgTable(
  'customers',
  {
    id: pk(),
    number: text('number').unique(),
    vatNumber: text('vat_number').notNull().unique(),
    name: text('name').notNull(),
    country: text('country').notNull(),
    billingAddress: text('billing_address').notNull(),
    deliveryAddress: text('delivery_address'),
    contactNameEnc: text('contact_name_enc'),
    phoneEnc: text('phone_enc'),
    emailEnc: text('email_enc'),
    status: customerStatusEnum('status').notNull().default('waiting_for_approval'),
    source: customerSourceEnum('source').notNull().default('vies'),
    /** Typed by hand because VIES was down or did not know the number. */
    needsReview: boolean('needs_review').notNull().default(false),
    rejectedReason: text('rejected_reason'),
    paymentTermsDays: integer('payment_terms_days').notNull().default(0),
    ownerAgentId: uuid('owner_agent_id').references(() => users.id),
    ownedSince: ts('owned_since'),
    lastOrderAt: ts('last_order_at'),
    /** Last payment received from this customer: the 6-month ownership clock runs from it (Royi, Q09). */
    lastPaidAt: ts('last_paid_at'),
    createdBy: uuid('created_by').references(() => users.id),
    approvedAt: ts('approved_at'),
    createdAt: createdAt(),
  },
  (t) => [index('customers_owner_idx').on(t.ownerAgentId), index('customers_name_idx').on(t.name)],
);

export const viesCache = pgTable('vies_cache', {
  vatNumber: text('vat_number').primaryKey(),
  valid: boolean('valid').notNull(),
  name: text('name'),
  address: text('address'),
  country: text('country').notNull(),
  checkedAt: ts('checked_at').notNull().defaultNow(),
});

export const orders = pgTable(
  'orders',
  {
    id: pk(),
    number: text('number').notNull().unique(),
    customerId: uuid('customer_id').notNull().references(() => customers.id),
    agentId: uuid('agent_id').notNull().references(() => users.id),
    status: orderStatusEnum('status').notNull().default('waiting_for_payment'),
    language: proformaLanguageEnum('language').notNull().default('en'),
    totalCartons: integer('total_cartons').notNull(),
    totalUnits: integer('total_units').notNull(),
    tierUnitPriceCents: integer('tier_unit_price_cents').notNull(),
    unitPriceCents: integer('unit_price_cents').notNull(),
    netCents: integer('net_cents').notNull(),
    vatRateBp: integer('vat_rate_bp').notNull(),
    vatCents: integer('vat_cents').notNull(),
    totalCents: integer('total_cents').notNull(),
    commissionCents: integer('commission_cents').notNull(),
    priceRequestId: uuid('price_request_id'),
    /** Snapshot of the customer's legal details at issue time, for the PDF. */
    billTo: jsonb('bill_to').$type<{ name: string; vatNumber: string; country: string; address: string; customerNumber: string | null }>().notNull(),
    deliveryAddress: text('delivery_address').notNull(),
    deliveryInstructions: text('delivery_instructions'),
    paymentTermsDays: integer('payment_terms_days').notNull(),
    issuedAt: ts('issued_at').notNull().defaultNow(),
    validUntil: date('valid_until').notNull(),
    dueDate: date('due_date').notNull(),
    holdUntil: date('hold_until').notNull(),
    /** Extended once by the Broker (HOLD_EXTENSION_DAYS); the hold can't be extended again. */
    holdExtendedAt: ts('hold_extended_at'),
    holdEndingNotifiedAt: ts('hold_ending_notified_at'),
    holdEndedNotifiedAt: ts('hold_ended_notified_at'),
    /** Received so far. Below the total = partly paid; the stock stays reserved until it's paid in full. */
    paidCents: integer('paid_cents').notNull().default(0),
    paidAt: ts('paid_at'),
    sentToWarehouseAt: ts('sent_to_warehouse_at'),
    deliveredAt: ts('delivered_at'),
    invoicedAt: ts('invoiced_at'),
    /** The Broker's commission was paid out (after the sale closed). */
    commissionPaidAt: ts('commission_paid_at'),
    cancelledAt: ts('cancelled_at'),
    emailedTo: text('emailed_to'),
    emailError: text('email_error'),
    idempotencyKey: uuid('idempotency_key').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('orders_idempotency_idx').on(t.agentId, t.idempotencyKey),
    index('orders_agent_idx').on(t.agentId),
    index('orders_customer_idx').on(t.customerId),
  ],
);

export const orderLines = pgTable('order_lines', {
  id: pk(),
  orderId: uuid('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
  flavour: flavourEnum('flavour').notNull(),
  cartons: integer('cartons').notNull(),
  units: integer('units').notNull(),
  unitPriceCents: integer('unit_price_cents').notNull(),
  lineNetCents: integer('line_net_cents').notNull(),
});

/** Agent → Admin requests: take a customer over, a lower price, or a correction on an order. */
export const requests = pgTable(
  'requests',
  {
    id: pk(),
    type: requestTypeEnum('type').notNull(),
    status: requestStatusEnum('status').notNull().default('pending'),
    agentId: uuid('agent_id').notNull().references(() => users.id),
    customerId: uuid('customer_id').references(() => customers.id),
    orderId: uuid('order_id').references(() => orders.id),
    note: text('note'),
    targetUnitPriceCents: integer('target_unit_price_cents'),
    /** Corrections: cartons per flavour before → after. */
    lines: jsonb('lines').$type<{ flavour: 'aloha' | 'gaia' | 'santorini' | 'kyoto'; from: number; to: number }[]>(),
    /** Price requests: the order that used the approved price. */
    usedByOrderId: uuid('used_by_order_id'),
    decisionNote: text('decision_note'),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: ts('decided_at'),
    createdAt: createdAt(),
  },
  (t) => [index('requests_agent_idx').on(t.agentId, t.type, t.status)],
);

export const freeReminders = pgTable(
  'free_reminders',
  {
    id: pk(),
    agentId: uuid('agent_id').notNull().references(() => users.id),
    customerId: uuid('customer_id').notNull().references(() => customers.id),
    notifyOn: date('notify_on').notNull(),
    sentAt: ts('sent_at'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('free_reminders_unique').on(t.agentId, t.customerId)],
);

export const paymentReminders = pgTable(
  'payment_reminders',
  {
    id: pk(),
    orderId: uuid('order_id').notNull().references(() => orders.id),
    agentId: uuid('agent_id').notNull().references(() => users.id),
    toEmail: text('to_email').notNull(),
    cc: text('cc').notNull(),
    subject: text('subject').notNull(),
    body: text('body').notNull(),
    sentAt: ts('sent_at').notNull().defaultNow(),
  },
  (t) => [index('payment_reminders_order_idx').on(t.orderId)],
);

export const notifications = pgTable(
  'notifications',
  {
    id: pk(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    params: jsonb('params').$type<Record<string, string>>().notNull().default({}),
    link: text('link').notNull(),
    readAt: ts('read_at'),
    createdAt: createdAt(),
  },
  (t) => [index('notifications_user_idx').on(t.userId, t.createdAt)],
);

/** Append-only (a trigger rejects UPDATE and DELETE; see migration 0001). */
export const auditLog = pgTable(
  'audit_log',
  {
    id: pk(),
    actorId: uuid('actor_id').references(() => users.id),
    action: text('action').notNull(),
    entity: text('entity').notNull(),
    entityId: text('entity_id'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    at: ts('at').notNull().defaultNow(),
  },
  (t) => [index('audit_entity_idx').on(t.entity, t.entityId)],
);

export const numberSequences = pgTable('number_sequences', {
  key: text('key').primaryKey(),
  next: integer('next').notNull(),
});

/** How a call about a late payment went (Royi, Q22). Saved on the order, so the Admin sees it too. */
export const callOutcomes = pgTable(
  'call_outcomes',
  {
    id: pk(),
    orderId: uuid('order_id').notNull().references(() => orders.id),
    agentId: uuid('agent_id').notNull().references(() => users.id),
    outcome: text('outcome').notNull(),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [index('call_outcomes_order_idx').on(t.orderId, t.createdAt)],
);

/** Cartons returned after the commission was earned: the commission on them comes off the next payout (Royi, A5). */
export const creditNotes = pgTable(
  'credit_notes',
  {
    id: pk(),
    orderId: uuid('order_id').notNull().references(() => orders.id),
    agentId: uuid('agent_id').notNull().references(() => users.id),
    cartons: integer('cartons').notNull(),
    /** Commission taken back, before VAT. */
    amountCents: integer('amount_cents').notNull(),
    /** Set when it was taken off a payout. */
    settledAt: ts('settled_at'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index('credit_notes_agent_idx').on(t.agentId)],
);

/** Fairs and festivals the Admin invites Brokers to sell at (Royi, Q26). */
export const events = pgTable('events', {
  id: pk(),
  name: text('name').notNull(),
  place: text('place').notNull(),
  startsOn: date('starts_on').notNull(),
  endsOn: date('ends_on').notNull(),
  invitedBy: text('invited_by'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
});

export const eventStock = pgTable(
  'event_stock',
  {
    eventId: uuid('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
    flavour: flavourEnum('flavour').notNull(),
    cartons: integer('cartons').notNull(),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.flavour] })],
);

export const eventInvites = pgTable(
  'event_invites',
  {
    eventId: uuid('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
    agentId: uuid('agent_id').notNull().references(() => users.id),
    /** yes | no; null until the Broker answers. */
    answer: text('answer'),
    answeredAt: ts('answered_at'),
    cartonsSold: integer('cartons_sold'),
    commissionCents: integer('commission_cents'),
    commissionPaidAt: ts('commission_paid_at'),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.agentId] }), index('event_invites_agent_idx').on(t.agentId)],
);

/** Files: the signed broker agreement (uploaded by the Admin) and monthly commission invoices (by the Broker). */
export const documents = pgTable(
  'documents',
  {
    id: pk(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    /** Invoices: the month they're for, yyyy-mm. */
    month: text('month'),
    filename: text('filename').notNull(),
    contentType: text('content_type').notNull(),
    dataB64: text('data_b64').notNull(),
    uploadedBy: uuid('uploaded_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index('documents_user_idx').on(t.userId, t.kind)],
);

export type CustomerId = (typeof customers.$inferSelect)['id'];
export type OrderStatusValue = (typeof orderStatusEnum.enumValues)[number];
