import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException, Inject } from '@nestjs/common';
import { and, desc, eq, gte, inArray, isNull } from 'drizzle-orm';
import {
  FLAVOURS,
  HOLD_EXTENSION_DAYS,
  REMINDER_COOLDOWN_HOURS,
  addDays,
  cleanCartons,
  isoDate,
  type CallOutcome,
  type CallOutcomeKind,
  type CartonsByFlavour,
  type Collections,
  type Correction,
  type CreditNote,
  type Earnings,
  type OrderDetail,
  type OrderRow,
  type ReminderDraft,
} from '@ananda-agents/shared';
import { InjectDb, type Db } from '../db/db.module';
import { callOutcomes, creditNotes, customers, orderLines, orders, paymentReminders, requests, users } from '../db/schema';
import { decrypt } from '../core/crypto';
import { AuditService } from '../core/audit.service';
import { MailService } from '../core/mail.service';
import type { AuthUser } from '../core/context';
import { CustomersService } from '../customers/customers.service';
import { ProformaService } from './proforma.service';
import { reminderDraft } from './emails';
import { dueThisWeek, isUnpaid, loadOrderRows, toRow, type OrderRecord } from './order-rows';

@Injectable()
export class OrdersService {
  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(CustomersService) private readonly customers: CustomersService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(MailService) private readonly mail: MailService,
    @Inject(ProformaService) private readonly proforma: ProformaService,
  ) {}

  list(user: AuthUser) {
    return loadOrderRows(this.db, eq(orders.agentId, user.id));
  }

  private async own(user: AuthUser, id: string): Promise<OrderRecord> {
    const [o] = await this.db.select().from(orders).where(eq(orders.id, id));
    if (!o) throw new NotFoundException('not_found');
    if (user.role !== 'admin' && o.agentId !== user.id) throw new ForbiddenException('forbidden');
    return o;
  }

  async detail(user: AuthUser, id: string): Promise<OrderDetail> {
    const o = await this.own(user, id);
    const [row] = await loadOrderRows(this.db, eq(orders.id, id));
    const [c] = await this.db.select().from(customers).where(eq(customers.id, o.customerId));
    const [agent] = await this.db.select({ name: users.name }).from(users).where(eq(users.id, o.agentId));
    const lines = await this.db.select().from(orderLines).where(eq(orderLines.orderId, id));
    const corrections = await this.db
      .select()
      .from(requests)
      .where(and(eq(requests.type, 'correction'), eq(requests.orderId, id)))
      .orderBy(desc(requests.createdAt));
    const at = (d: Date | null) => d?.toISOString() ?? null;
    const today = isoDate(new Date());
    const unpaid = o.status === 'waiting_for_payment';
    const holdEnded = unpaid && o.paidCents === 0 && o.holdUntil < today;
    const [call] = await this.db.select().from(callOutcomes).where(eq(callOutcomes.orderId, id)).orderBy(desc(callOutcomes.createdAt)).limit(1);
    return {
      ...row,
      agentName: agent.name,
      customer: { name: c.name, phone: decrypt(c.phoneEnc), email: decrypt(c.emailEnc), country: c.country, address: c.billingAddress },
      deliveryAddress: o.deliveryAddress,
      deliveryInstructions: o.deliveryInstructions,
      language: o.language,
      validUntil: o.validUntil,
      holdUntil: o.holdUntil,
      lines: lines.map(({ flavour, cartons, units, unitPriceCents, lineNetCents }) => ({ flavour, cartons, units, unitPriceCents, lineNetCents })),
      netCents: o.netCents,
      vatCents: o.vatCents,
      vatRateBp: o.vatRateBp,
      reverseCharge: o.vatRateBp === 0,
      unitPriceCents: o.unitPriceCents,
      discounted: o.unitPriceCents < o.tierUnitPriceCents,
      steps: [
        { key: 'sent', at: at(o.issuedAt) },
        { key: 'paid', at: at(o.paidAt) },
        { key: 'warehouse', at: at(o.sentToWarehouseAt) },
        { key: 'delivered', at: at(o.deliveredAt) },
        { key: 'invoiced', at: at(o.invoicedAt) },
      ],
      corrections: corrections.map(toCorrection),
      cancelledAt: at(o.cancelledAt),
      emailFailed: !!o.emailError,
      hold: { until: o.holdUntil, extended: !!o.holdExtendedAt, ended: holdEnded, canExtend: unpaid && o.paidCents === 0 && !o.holdExtendedAt && !holdEnded },
      lastCall: call ? toCall(call) : null,
    };
  }

  /** A hold ending soon can be extended once, by 7 days (Royi, A8). */
  async extendHold(user: AuthUser, id: string) {
    const o = await this.own(user, id);
    if (o.status !== 'waiting_for_payment' || o.paidCents > 0) throw new ConflictException({ message: 'not_unpaid' });
    if (o.holdExtendedAt) throw new ConflictException({ message: 'hold_extended_once' });
    if (o.holdUntil < isoDate(new Date())) throw new ConflictException({ message: 'hold_ended' });
    const until = isoDate(addDays(new Date(o.holdUntil + 'T12:00:00Z'), HOLD_EXTENSION_DAYS));
    await this.db.transaction(async (tx) => {
      // The new end date gets its own "ends tomorrow" notification.
      await tx.update(orders).set({ holdUntil: until, holdExtendedAt: new Date(), holdEndingNotifiedAt: null }).where(eq(orders.id, id));
      await this.audit.log(user.id, 'order.hold_extend', 'order', id, { from: o.holdUntil, to: until }, tx);
    });
    return { holdUntil: until };
  }

  /** "How did the call go?" (Royi, Q22): one tap and an optional line, saved on the order for the Admin too. */
  async saveCallOutcome(user: AuthUser, id: string, outcome: CallOutcomeKind, note?: string) {
    await this.own(user, id);
    const [row] = await this.db.insert(callOutcomes).values({ orderId: id, agentId: user.id, outcome, note: note || null }).returning();
    await this.audit.log(user.id, 'order.call_outcome', 'order', id, { outcome });
    return toCall(row);
  }

  async pdf(user: AuthUser, id: string): Promise<{ number: string; pdf: Buffer }> {
    const order = await this.own(user, id);
    const lines = await this.db.select().from(orderLines).where(eq(orderLines.orderId, id));
    const [agent] = await this.db.select({ name: users.name, email: users.email, phone: users.phone }).from(users).where(eq(users.id, order.agentId));
    return { number: order.number, pdf: await this.proforma.render({ order, lines, agent }) };
  }

  /** A correction: new cartons per flavour, a note, or both. One open correction per order. */
  async requestCorrection(user: AuthUser, id: string, input: { note?: string; cartons?: CartonsByFlavour }) {
    const o = await this.own(user, id);
    if (o.status === 'cancelled') throw new ConflictException({ message: 'bad_transition' });
    const [open] = await this.db.select({ id: requests.id }).from(requests).where(and(eq(requests.type, 'correction'), eq(requests.orderId, id), eq(requests.status, 'pending')));
    if (open) throw new ConflictException({ message: 'correction_pending' });
    const current = await this.db.select().from(orderLines).where(eq(orderLines.orderId, id));
    const wanted = input.cartons ? cleanCartons(input.cartons) : null;
    const lines = wanted
      ? FLAVOURS.map((f) => ({ flavour: f, from: current.find((l) => l.flavour === f)?.cartons ?? 0, to: wanted[f] ?? 0 })).filter((l) => l.from !== l.to)
      : [];
    if (wanted && !Object.keys(wanted).length) throw new BadRequestException({ message: 'no_cartons' });
    if (!lines.length && !input.note) throw new BadRequestException({ message: 'nothing_changed' });
    const [r] = await this.db
      .insert(requests)
      .values({ type: 'correction', agentId: user.id, customerId: o.customerId, orderId: id, note: input.note || null, lines: lines.length ? lines : null })
      .returning({ id: requests.id });
    await this.audit.log(user.id, 'correction.request', 'order', id, { requestId: r.id, lines });
    const admins = await this.customers.adminEmails();
    if (admins.length) {
      const what = [...lines.map((l) => `${l.flavour.toUpperCase()} ${l.from} → ${l.to} cartons`), input.note].filter(Boolean).join('\n');
      await this.mail.send({ to: admins, subject: `Correction requested on ${o.number}`, text: `${user.name} asks for a correction on ${o.number} (${o.billTo.name}):\n\n${what}` }).catch(() => undefined);
    }
    return { id: r.id };
  }

  // ---------- Reminders (UC-10) ----------

  private async lastReminder(orderId: string): Promise<Date | null> {
    const [r] = await this.db.select({ at: paymentReminders.sentAt }).from(paymentReminders).where(eq(paymentReminders.orderId, orderId)).orderBy(desc(paymentReminders.sentAt)).limit(1);
    return r?.at ?? null;
  }

  private nextAllowed(last: Date | null): Date | null {
    if (!last) return null;
    const next = new Date(last.getTime() + REMINDER_COOLDOWN_HOURS * 3_600_000);
    return next > new Date() ? next : null;
  }

  async draftReminder(user: AuthUser, id: string): Promise<ReminderDraft> {
    const o = await this.own(user, id);
    if (o.status !== 'waiting_for_payment') throw new ConflictException({ message: 'not_unpaid' });
    const [c] = await this.db.select({ emailEnc: customers.emailEnc }).from(customers).where(eq(customers.id, o.customerId));
    const row = toRow(o, o.billTo.name);
    const draft = reminderDraft(o, o.language, row.daysLate, user.name);
    const admins = await this.customers.adminEmails();
    return { to: decrypt(c.emailEnc), cc: [user.email, ...admins], ...draft, language: o.language, nextAllowedAt: this.nextAllowed(await this.lastReminder(id))?.toISOString() ?? null };
  }

  /** The agent reads and edits the draft; Admins are copied on every reminder; one per order per 24 h. */
  async sendReminder(user: AuthUser, id: string, subject: string, body: string) {
    const o = await this.own(user, id);
    if (o.status !== 'waiting_for_payment') throw new ConflictException({ message: 'not_unpaid' });
    if (this.nextAllowed(await this.lastReminder(id))) throw new HttpException({ message: 'reminder_cooldown' }, HttpStatus.TOO_MANY_REQUESTS);
    const [c] = await this.db.select({ emailEnc: customers.emailEnc }).from(customers).where(eq(customers.id, o.customerId));
    const to = decrypt(c.emailEnc);
    if (!to) throw new ConflictException({ message: 'no_customer_email' });
    const cc = [user.email, ...(await this.customers.adminEmails())];
    const { pdf, number } = await this.pdf(user, id);
    await this.mail.send({ to, cc, replyTo: user.email, subject, text: body, attachments: [{ filename: `${number}.pdf`, content: pdf, contentType: 'application/pdf' }] });
    await this.db.transaction(async (tx) => {
      await tx.insert(paymentReminders).values({ orderId: id, agentId: user.id, toEmail: to, cc: cc.join(', '), subject, body });
      await this.audit.log(user.id, 'reminder.send', 'order', id, { to, cc }, tx);
    });
    return { sentAt: new Date().toISOString() };
  }

  // ---------- Collections (UC-10) and Earnings (UC-11) ----------

  async collections(user: AuthUser): Promise<Collections> {
    const rows = await this.list(user);
    const late = rows.filter((r) => r.status === 'late').sort((a, b) => b.daysLate - a.daysLate || b.owedCents - a.owedCents);
    const dueSoon = rows.filter((r) => dueThisWeek(r)).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    const unpaidIds = rows.filter(isUnpaid).map((r) => r.id);
    const since = new Date(Date.now() - 30 * 86_400_000);
    const sent = unpaidIds.length
      ? await this.db.select({ id: paymentReminders.id }).from(paymentReminders).where(and(eq(paymentReminders.agentId, user.id), gte(paymentReminders.sentAt, since), inArray(paymentReminders.orderId, unpaidIds)))
      : [];
    // Call and E-mail sit next to every late payer (#20), so these rows carry the decrypted contact.
    const ids = [...new Set([...late, ...dueSoon].map((r) => r.customerId))];
    const contacts = ids.length ? await this.db.select({ id: customers.id, phoneEnc: customers.phoneEnc, emailEnc: customers.emailEnc }).from(customers).where(inArray(customers.id, ids)) : [];
    const byId = new Map(contacts.map((c) => [c.id, { phone: decrypt(c.phoneEnc), email: decrypt(c.emailEnc) }]));
    const orderIds = [...late, ...dueSoon].map((r) => r.id);
    const calls = orderIds.length ? await this.db.select().from(callOutcomes).where(inArray(callOutcomes.orderId, orderIds)).orderBy(desc(callOutcomes.createdAt)) : [];
    const lastCall = new Map<string, CallOutcome>();
    for (const c of calls) if (!lastCall.has(c.orderId)) lastCall.set(c.orderId, toCall(c));
    const withContact = (r: OrderRow) => ({ ...r, ...(byId.get(r.customerId) ?? { phone: null, email: null }), lastCall: lastCall.get(r.id) ?? null });
    return {
      kpi: {
        lateCents: late.reduce((s, r) => s + r.owedCents, 0),
        lateCustomers: new Set(late.map((r) => r.customerId)).size,
        dueThisWeekCents: dueSoon.reduce((s, r) => s + r.owedCents, 0),
        remindersSent: sent.length,
      },
      late: late.map(withContact),
      dueSoon: dueSoon.map(withContact),
    };
  }

  /** Before VAT everywhere (Royi, D4): Ready to pay · Coming · Paid this year, plus open credit notes (A5). */
  async earnings(user: AuthUser): Promise<Earnings> {
    const rows = (await this.list(user)).filter((r) => r.commissionStatus !== 'none');
    const year = isoDate(new Date()).slice(0, 4);
    const sum = (list: OrderRow[]) => list.reduce((s, r) => s + r.commission.netCents, 0);
    const notes = await openCreditNotes(this.db, user.id);
    const credit = notes.reduce((s, n) => s + n.amountCents, 0);
    const by = (k: OrderRow['commissionStatus']) => rows.filter((r) => r.commissionStatus === k);
    return {
      readyCents: Math.max(0, sum(by('ready')) - credit),
      comingCents: sum(by('coming')),
      paidThisYearCents: sum(by('paid').filter((r) => r.commissionPaidAt && isoDate(r.commissionPaidAt).startsWith(year))),
      creditNotes: notes,
      // Ready first, then coming (#14), then paid; newest first within each.
      orders: [...by('ready'), ...by('coming'), ...by('paid')],
    };
  }
}

function toCall(c: typeof callOutcomes.$inferSelect): CallOutcome {
  return { outcome: c.outcome as CallOutcomeKind, note: c.note, at: c.createdAt.toISOString() };
}

function toCorrection(r: typeof requests.$inferSelect): Correction {
  return { id: r.id, note: r.note ?? '', lines: r.lines ?? [], status: r.status, decisionNote: r.decisionNote, createdAt: r.createdAt.toISOString() };
}

/** Credit notes not yet taken off a payout. */
export async function openCreditNotes(db: Db, agentId: string): Promise<CreditNote[]> {
  const rows = await db
    .select({ n: creditNotes, number: orders.number, customerName: customers.name })
    .from(creditNotes)
    .innerJoin(orders, eq(orders.id, creditNotes.orderId))
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .where(and(eq(creditNotes.agentId, agentId), isNull(creditNotes.settledAt)))
    .orderBy(desc(creditNotes.createdAt));
  return rows.map(({ n, number, customerName }) => ({
    id: n.id,
    orderId: n.orderId,
    orderNumber: number,
    customerName,
    cartons: n.cartons,
    amountCents: n.amountCents,
    createdAt: n.createdAt.toISOString(),
  }));
}
