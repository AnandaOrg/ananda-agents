import { BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Post, Inject } from '@nestjs/common';
import { and, desc, eq, inArray, isNotNull, isNull, max, ne, notInArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { FLAVOURS, calculateOrder, commissionBreakdown, decisionSchema, isoDate, ORDER_STATUSES, type CartonsByFlavour, type Flavour, type OrderStatus } from '@ananda-agents/shared';
import { InjectDb, type Db } from '../db/db.module';
import { callOutcomes, creditNotes, customers, documents, eventInvites, eventStock, events, orderLines, orders, requests, users } from '../db/schema';
import { decrypt } from '../core/crypto';
import { AuditService } from '../core/audit.service';
import { NotifyService } from '../core/notify.service';
import { CurrentUser, Roles, type AuthUser } from '../core/context';
import { AuthService } from '../auth/auth.service';
import { ZodPipe } from '../core/zod.pipe';

// The Admin steps the agent app depends on (approve, confirm payment, deliver, invoice). The real
// back office is the ANANDA Admin app; this keeps Journey 1 testable end to end in this repo.

const NEXT: Partial<Record<OrderStatus, OrderStatus>> = {
  waiting_for_payment: 'paid',
  paid: 'sent_to_warehouse',
  sent_to_warehouse: 'delivered',
  delivered: 'invoice_issued',
};
const STAMP = { paid: 'paidAt', sent_to_warehouse: 'sentToWarehouseAt', delivered: 'deliveredAt', invoice_issued: 'invoicedAt', cancelled: 'cancelledAt' } as const;

const sendBackSchema = z.object({ note: z.string().trim().min(1).max(1000) });
const creditNoteSchema = z.object({ cartons: z.number().int().min(1).max(99_999) });
const eventSchema = z.object({
  name: z.string().trim().min(1).max(120),
  place: z.string().trim().min(1).max(200),
  startsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  stock: z.record(z.string(), z.number().int().min(0).max(99_999)),
  agentIds: z.array(z.string().uuid()).min(1),
});
const eventSalesSchema = z.object({ agentId: z.string().uuid(), cartons: z.number().int().min(0).max(99_999) });
const agentSchema = z.object({ agentId: z.string().uuid() });
/** Files go in as base64 JSON; the API's request body limit (and Vercel's 4.5 MB) caps the size. */
const uploadSchema = z.object({
  filename: z.string().trim().min(1).max(200),
  contentType: z.enum(['application/pdf', 'image/png', 'image/jpeg']),
  dataB64: z.string().min(1).max(4_400_000),
});

@Roles('admin')
@Controller('admin')
export class AdminController {
  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(NotifyService) private readonly notify: NotifyService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  @Get('queue')
  async queue() {
    const agent = alias(users, 'agent');
    const pendingCustomers = await this.db
      .select({ c: customers, agentName: agent.name })
      .from(customers)
      .leftJoin(agent, eq(agent.id, customers.ownerAgentId))
      .where(eq(customers.status, 'waiting_for_approval'))
      .orderBy(customers.createdAt);
    const pendingRequests = await this.db
      .select({ r: requests, agentName: agent.name, customerName: customers.name, orderNumber: orders.number })
      .from(requests)
      .innerJoin(agent, eq(agent.id, requests.agentId))
      .leftJoin(customers, eq(customers.id, requests.customerId))
      .leftJoin(orders, eq(orders.id, requests.orderId))
      .where(eq(requests.status, 'pending'))
      .orderBy(requests.createdAt);
    const openOrders = await this.db
      .select({ o: orders, agentName: agent.name })
      .from(orders)
      .innerJoin(agent, eq(agent.id, orders.agentId))
      .where(notInArray(orders.status, ['invoice_issued', 'cancelled']))
      .orderBy(desc(orders.issuedAt));
    return {
      customers: pendingCustomers.map(({ c, agentName }) => ({
        id: c.id,
        number: c.number,
        name: c.name,
        vatNumber: c.vatNumber,
        country: c.country,
        address: c.billingAddress,
        contactName: decrypt(c.contactNameEnc),
        email: decrypt(c.emailEnc),
        phone: decrypt(c.phoneEnc),
        needsReview: c.needsReview,
        agentName,
        createdAt: c.createdAt,
      })),
      requests: pendingRequests.map(({ r, agentName, customerName, orderNumber }) => ({
        id: r.id,
        type: r.type,
        agentName,
        customerName,
        orderNumber,
        note: r.note,
        lines: r.lines ?? [],
        targetUnitPriceCents: r.targetUnitPriceCents,
        createdAt: r.createdAt,
      })),
      orders: await Promise.all(
        openOrders.map(async ({ o, agentName }) => {
          const [call] = await this.db.select().from(callOutcomes).where(eq(callOutcomes.orderId, o.id)).orderBy(desc(callOutcomes.createdAt)).limit(1);
          return {
            id: o.id,
            number: o.number,
            customerName: o.billTo.name,
            agentName,
            status: o.status,
            totalCents: o.totalCents,
            paidCents: o.paidCents,
            dueDate: o.dueDate,
            next: NEXT[o.status] ?? null,
            lastCall: call ? { outcome: call.outcome, note: call.note, at: call.createdAt } : null,
          };
        }),
      ),
      payouts: await this.payouts(),
    };
  }

  /** Closed sales whose commission hasn't been paid out, and closed sales a credit note can be raised on. */
  private async payouts() {
    const agent = alias(users, 'agent');
    const closed = await this.db
      .select({ o: orders, agentName: agent.name })
      .from(orders)
      .innerJoin(agent, eq(agent.id, orders.agentId))
      .where(eq(orders.status, 'invoice_issued'))
      .orderBy(desc(orders.invoicedAt));
    const open = await this.db.select().from(creditNotes).where(isNull(creditNotes.settledAt));
    return closed.map(({ o, agentName }) => ({
      id: o.id,
      number: o.number,
      customerName: o.billTo.name,
      agentName,
      agentId: o.agentId,
      cartons: o.totalCartons,
      commission: commissionBreakdown(o.commissionCents),
      commissionPaidAt: o.commissionPaidAt,
      openCreditCents: open.filter((n) => n.agentId === o.agentId).reduce((s, n) => s + n.amountCents, 0),
    }));
  }

  @Post('customers/:id/approve')
  async approve(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: { paymentTermsDays?: number }) {
    const c = await this.pendingCustomer(id);
    const terms = Math.max(0, Math.min(90, Math.floor(Number(body?.paymentTermsDays ?? 0)) || 0));
    await this.db.transaction(async (tx) => {
      await tx.update(customers).set({ status: 'active', approvedAt: new Date(), needsReview: false, paymentTermsDays: terms }).where(eq(customers.id, id));
      await this.audit.log(admin.id, 'customer.approve', 'customer', id, { paymentTermsDays: terms }, tx);
      // The approval notification is a Journey 1 step: it opens New sale for this customer.
      if (c.ownerAgentId) await this.notify.notify(c.ownerAgentId, 'customer_approved', { customer: c.name }, `/sales/new?customer=${id}`, tx);
    });
    return { ok: true };
  }

  @Post('customers/:id/reject')
  async reject(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(decisionSchema)) body: { note?: string }) {
    const c = await this.pendingCustomer(id);
    await this.db.transaction(async (tx) => {
      await tx.update(customers).set({ status: 'rejected', rejectedReason: body.note || null }).where(eq(customers.id, id));
      await this.audit.log(admin.id, 'customer.reject', 'customer', id, { note: body.note }, tx);
      if (c.ownerAgentId) await this.notify.notify(c.ownerAgentId, 'customer_rejected', { customer: c.name, reason: body.note ?? '' }, `/customers/${id}`, tx);
    });
    return { ok: true };
  }

  /** Sent back for changes (Royi, Q13): the Broker sees the reason and can fix it and send it again. */
  @Post('customers/:id/send-back')
  async sendBack(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(sendBackSchema)) body: { note: string }) {
    const c = await this.pendingCustomer(id);
    await this.db.transaction(async (tx) => {
      await tx.update(customers).set({ status: 'needs_changes', rejectedReason: body.note }).where(eq(customers.id, id));
      await this.audit.log(admin.id, 'customer.send_back', 'customer', id, { note: body.note }, tx);
      if (c.ownerAgentId) await this.notify.notify(c.ownerAgentId, 'customer_sent_back', { customer: c.name, reason: body.note }, `/customers/${id}`, tx);
    });
    return { ok: true };
  }

  private async pendingCustomer(id: string) {
    const [c] = await this.db.select().from(customers).where(eq(customers.id, id));
    if (!c) throw new NotFoundException('not_found');
    if (c.status !== 'waiting_for_approval') throw new ConflictException({ message: 'not_pending' });
    return c;
  }

  @Post('requests/:id/:decision')
  async decide(
    @CurrentUser() admin: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('decision') decision: string,
    @Body(new ZodPipe(decisionSchema)) body: { note?: string },
  ) {
    if (decision !== 'approve' && decision !== 'decline') throw new BadRequestException();
    const approved = decision === 'approve';
    const [r] = await this.db.select().from(requests).where(eq(requests.id, id));
    if (!r) throw new NotFoundException('not_found');
    if (r.status !== 'pending') throw new ConflictException({ message: 'not_pending' });
    const [c] = r.customerId ? await this.db.select().from(customers).where(eq(customers.id, r.customerId)) : [];
    const [o] = r.orderId ? await this.db.select().from(orders).where(eq(orders.id, r.orderId)) : [];

    await this.db.transaction(async (tx) => {
      await tx
        .update(requests)
        .set({ status: approved ? 'approved' : 'declined', decisionNote: body.note || null, decidedBy: admin.id, decidedAt: new Date() })
        .where(eq(requests.id, id));
      const note = body.note ?? '';
      if (r.type === 'take_over') {
        if (approved) await tx.update(customers).set({ ownerAgentId: r.agentId, ownedSince: new Date() }).where(eq(customers.id, c.id));
        await this.audit.log(admin.id, approved ? 'customer.take_over_approve' : 'customer.take_over_decline', 'customer', c.id, { requestId: id, from: c.ownerAgentId, to: r.agentId }, tx);
        await this.notify.notify(r.agentId, approved ? 'take_over_approved' : 'take_over_declined', { customer: c.name, note }, approved ? `/customers/${c.id}` : `/customers?q=${encodeURIComponent(c.vatNumber)}`, tx);
      } else if (r.type === 'claim') {
        // Only if nobody took it in the meantime.
        if (approved) await tx.update(customers).set({ ownerAgentId: r.agentId, ownedSince: new Date() }).where(eq(customers.id, c.id));
        await this.audit.log(admin.id, approved ? 'customer.claim_approve' : 'customer.claim_decline', 'customer', c.id, { requestId: id, from: c.ownerAgentId, to: r.agentId }, tx);
        await this.notify.notify(r.agentId, approved ? 'claim_approved' : 'claim_declined', { customer: c.name, note }, approved ? `/sales/new?customer=${c.id}` : `/customers?q=${encodeURIComponent(c.vatNumber)}`, tx);
      } else if (r.type === 'price') {
        await this.audit.log(admin.id, approved ? 'price.approve' : 'price.decline', 'customer', c.id, { requestId: id, targetUnitPriceCents: r.targetUnitPriceCents }, tx);
        await this.notify.notify(
          r.agentId,
          approved ? 'price_approved' : 'price_declined',
          { customer: c.name, price: String(r.targetUnitPriceCents), note },
          `/sales/new?customer=${c.id}`,
          tx,
        );
      } else {
        // An approved correction with new cartons replaces the order's lines and amounts; the proforma PDF is
        // drawn from the order, so the corrected proforma replaces the old one (nothing is edited by hand).
        if (approved && r.lines?.length) await this.applyCorrection(tx, o, r.lines);
        await this.audit.log(admin.id, 'correction.resolve', 'order', o.id, { requestId: id, approved, lines: r.lines }, tx);
        await this.notify.notify(r.agentId, approved ? 'correction_approved' : 'correction_declined', { number: o.number, note, admin: admin.name }, `/orders/${o.id}`, tx);
      }
    });
    return { ok: true };
  }

  private async applyCorrection(tx: Parameters<Parameters<Db['transaction']>[0]>[0], o: typeof orders.$inferSelect, lines: { flavour: Flavour; from: number; to: number }[]) {
    if (o.status !== 'waiting_for_payment' || o.paidCents > 0) throw new ConflictException({ message: 'not_unpaid' });
    const current = await tx.select().from(orderLines).where(eq(orderLines.orderId, o.id));
    const cartons: CartonsByFlavour = Object.fromEntries(current.map((l) => [l.flavour, l.cartons]));
    for (const l of lines) cartons[l.flavour] = l.to;
    const calc = calculateOrder(cartons, o.billTo.country, o.unitPriceCents < o.tierUnitPriceCents ? o.unitPriceCents : null);
    if (!calc.canContinue) throw new BadRequestException({ message: 'no_cartons' });
    await tx.delete(orderLines).where(eq(orderLines.orderId, o.id));
    await tx.insert(orderLines).values(calc.lines.map((l) => ({ orderId: o.id, ...l })));
    await tx
      .update(orders)
      .set({
        totalCartons: calc.totalCartons,
        totalUnits: calc.totalUnits,
        tierUnitPriceCents: calc.tierUnitPriceCents,
        unitPriceCents: calc.unitPriceCents,
        netCents: calc.netCents,
        vatRateBp: calc.vatRateBp,
        vatCents: calc.vatCents,
        totalCents: calc.totalCents,
        commissionCents: calc.commission.netCents,
      })
      .where(eq(orders.id, o.id));
  }

  @Post('orders/:id/status/:to')
  async advance(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('to') to: string, @Body() body: { code?: unknown; amountCents?: unknown } = {}) {
    if (!(ORDER_STATUSES as readonly string[]).includes(to) || to === 'waiting_for_payment') throw new BadRequestException();
    const target = to as Exclude<OrderStatus, 'waiting_for_payment'>;
    const [o] = await this.db.select().from(orders).where(eq(orders.id, id));
    if (!o) throw new NotFoundException('not_found');
    const allowed = target === 'cancelled' ? o.status === 'waiting_for_payment' : NEXT[o.status] === target;
    if (!allowed) throw new ConflictException({ message: 'bad_transition', from: o.status, to: target });
    // Confirming a payment is two steps (client decision): the click, then the authenticator code.
    // Recovery codes are for signing in only.
    if (target === 'paid') {
      const code = typeof body?.code === 'string' ? body.code.trim() : '';
      if (!/^\d{6}$/.test(code) || !(await this.auth.checkCode(admin.id, code))) throw new BadRequestException({ message: 'bad_code' });
      // Part payments (Royi, Q16): record what came in; the order is paid once the whole amount is in.
      const owed = o.totalCents - o.paidCents;
      const amount = body?.amountCents == null ? owed : Math.floor(Number(body.amountCents));
      if (!Number.isFinite(amount) || amount <= 0 || amount > owed) throw new BadRequestException({ message: 'bad_amount' });
      if (amount < owed) {
        await this.db.transaction(async (tx) => {
          await tx.update(orders).set({ paidCents: o.paidCents + amount }).where(eq(orders.id, id));
          await tx.update(customers).set({ lastPaidAt: new Date() }).where(eq(customers.id, o.customerId));
          await this.audit.log(admin.id, 'order.part_payment', 'order', id, { amountCents: amount, paidCents: o.paidCents + amount }, tx);
        });
        return { ok: true, partly: true };
      }
    }

    await this.db.transaction(async (tx) => {
      await tx.update(orders).set({ status: target, [STAMP[target]]: new Date(), ...(target === 'paid' ? { paidCents: o.totalCents } : {}) }).where(eq(orders.id, id));
      // The 6-month ownership clock restarts with every payment (Royi, Q09).
      if (target === 'paid') await tx.update(customers).set({ lastPaidAt: new Date() }).where(eq(customers.id, o.customerId));
      if (target === 'cancelled') {
        // A cancelled order does not count as the customer's last order (open question; see README).
        const [{ last }] = await tx
          .select({ last: max(orders.issuedAt) })
          .from(orders)
          .where(and(eq(orders.customerId, o.customerId), ne(orders.status, 'cancelled')));
        await tx.update(customers).set({ lastOrderAt: last ?? null }).where(eq(customers.id, o.customerId));
      }
      await this.audit.log(admin.id, 'order.status', 'order', id, { from: o.status, to: target }, tx);
      const link = `/orders/${id}`;
      const params = { number: o.number, customer: o.billTo.name };
      if (target === 'paid') await this.notify.notify(o.agentId, 'order_paid', params, link, tx);
      if (target === 'delivered') await this.notify.notify(o.agentId, 'order_delivered', params, link, tx);
    });
    return { ok: true };
  }

  /** Pay a closed sale's commission; open credit notes for the Broker come off this payout (Royi, A5). */
  @Post('orders/:id/pay-commission')
  async payCommission(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const [o] = await this.db.select().from(orders).where(eq(orders.id, id));
    if (!o) throw new NotFoundException('not_found');
    if (o.status !== 'invoice_issued' || o.commissionPaidAt) throw new ConflictException({ message: 'bad_transition' });
    await this.db.transaction(async (tx) => {
      const notes = await tx.select().from(creditNotes).where(and(eq(creditNotes.agentId, o.agentId), isNull(creditNotes.settledAt)));
      const credit = notes.reduce((s, n) => s + n.amountCents, 0);
      // A credit note bigger than this payout waits for the next one.
      const used = credit <= o.commissionCents ? notes : [];
      const net = o.commissionCents - used.reduce((s, n) => s + n.amountCents, 0);
      await tx.update(orders).set({ commissionPaidAt: new Date() }).where(eq(orders.id, id));
      if (used.length) await tx.update(creditNotes).set({ settledAt: new Date() }).where(inArray(creditNotes.id, used.map((n) => n.id)));
      await this.audit.log(admin.id, 'commission.pay', 'order', id, { netCents: net, creditNotes: used.map((n) => n.id) }, tx);
      await this.notify.notify(o.agentId, 'commission_paid', { number: o.number, customer: o.billTo.name, amount: String(commissionBreakdown(net).grossCents) }, '/earnings', tx);
    });
    return { ok: true };
  }

  /** Cartons returned after the commission was earned: a credit note for the commission on them. */
  @Post('orders/:id/credit-notes')
  async creditNote(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(creditNoteSchema)) body: { cartons: number }) {
    const [o] = await this.db.select().from(orders).where(eq(orders.id, id));
    if (!o) throw new NotFoundException('not_found');
    if (o.status !== 'invoice_issued' || body.cartons > o.totalCartons) throw new ConflictException({ message: 'bad_transition' });
    const amount = Math.round((o.commissionCents * body.cartons) / o.totalCartons);
    await this.db.transaction(async (tx) => {
      const [n] = await tx.insert(creditNotes).values({ orderId: id, agentId: o.agentId, cartons: body.cartons, amountCents: amount, createdBy: admin.id }).returning({ id: creditNotes.id });
      await this.audit.log(admin.id, 'credit_note.create', 'order', id, { creditNoteId: n.id, cartons: body.cartons, amountCents: amount }, tx);
      await this.notify.notify(o.agentId, 'credit_note', { number: o.number, customer: o.billTo.name, cartons: String(body.cartons), amount: String(amount) }, '/earnings', tx);
    });
    return { ok: true };
  }

  // ---------- Events & festivals (Royi, Q26) ----------

  @Get('events')
  async listEvents() {
    const list = await this.db.select().from(events).orderBy(desc(events.startsOn));
    const invites = await this.db.select({ i: eventInvites, agentName: users.name }).from(eventInvites).innerJoin(users, eq(users.id, eventInvites.agentId));
    return list.map((e) => ({
      ...e,
      invites: invites
        .filter((x) => x.i.eventId === e.id)
        .map(({ i, agentName }) => ({ agentId: i.agentId, agentName, answer: i.answer, cartonsSold: i.cartonsSold, commissionCents: i.commissionCents, commissionPaidAt: i.commissionPaidAt })),
    }));
  }

  @Post('events')
  async createEvent(@CurrentUser() admin: AuthUser, @Body(new ZodPipe(eventSchema)) body: z.infer<typeof eventSchema>) {
    if (body.endsOn < body.startsOn) throw new BadRequestException({ message: 'invalid' });
    const id = await this.db.transaction(async (tx) => {
      const [e] = await tx
        .insert(events)
        .values({ name: body.name, place: body.place, startsOn: body.startsOn, endsOn: body.endsOn, invitedBy: admin.name, createdBy: admin.id })
        .returning({ id: events.id });
      const stock = FLAVOURS.filter((f) => (body.stock[f] ?? 0) > 0).map((f) => ({ eventId: e.id, flavour: f, cartons: body.stock[f] }));
      if (stock.length) await tx.insert(eventStock).values(stock);
      await tx.insert(eventInvites).values(body.agentIds.map((agentId) => ({ eventId: e.id, agentId })));
      for (const agentId of body.agentIds) await this.notify.notify(agentId, 'event_invited', { event: body.name, date: body.startsOn }, '/events', tx);
      await this.audit.log(admin.id, 'event.create', 'event', e.id, { name: body.name, agentIds: body.agentIds }, tx);
      return e.id;
    });
    return { id };
  }

  /** After the event: cartons the Broker sold there; commission is the usual €0.50 a unit. */
  @Post('events/:id/sales')
  async eventSales(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(eventSalesSchema)) body: { agentId: string; cartons: number }) {
    const commission = calculateOrder({ aloha: body.cartons }, 'BG').commission.netCents;
    const done = await this.db
      .update(eventInvites)
      .set({ cartonsSold: body.cartons, commissionCents: body.cartons ? commission : 0 })
      .where(and(eq(eventInvites.eventId, id), eq(eventInvites.agentId, body.agentId), isNull(eventInvites.commissionPaidAt)))
      .returning({ id: eventInvites.agentId });
    if (!done.length) throw new ConflictException({ message: 'bad_transition' });
    await this.audit.log(admin.id, 'event.sales', 'event', id, body);
    return { ok: true };
  }

  @Post('events/:id/pay')
  async eventPay(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(agentSchema)) body: { agentId: string }) {
    const [e] = await this.db.select().from(events).where(eq(events.id, id));
    const done = await this.db
      .update(eventInvites)
      .set({ commissionPaidAt: new Date() })
      .where(and(eq(eventInvites.eventId, id), eq(eventInvites.agentId, body.agentId), isNotNull(eventInvites.commissionCents), isNull(eventInvites.commissionPaidAt)))
      .returning({ commissionCents: eventInvites.commissionCents });
    if (!done.length || !e) throw new ConflictException({ message: 'bad_transition' });
    await this.audit.log(admin.id, 'event.pay', 'event', id, body);
    await this.notify.notify(body.agentId, 'commission_paid', { number: e.name, customer: e.place, amount: String(commissionBreakdown(done[0].commissionCents!).grossCents) }, '/events');
    return { ok: true };
  }

  // ---------- Broker documents ----------

  /** The countersigned broker agreement, uploaded for the Broker to download from Settings. */
  @Post('agents/:id/agreement')
  async agreement(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(uploadSchema)) body: z.infer<typeof uploadSchema>) {
    const [d] = await this.db
      .insert(documents)
      .values({ userId: id, kind: 'agreement', filename: body.filename, contentType: body.contentType, dataB64: body.dataB64, uploadedBy: admin.id })
      .returning({ id: documents.id });
    await this.audit.log(admin.id, 'document.agreement', 'user', id, { documentId: d.id, filename: body.filename });
    return { id: d.id };
  }

  /** Commission invoices the Brokers sent, newest first. */
  @Get('invoices')
  async invoices() {
    const rows = await this.db
      .select({ id: documents.id, month: documents.month, filename: documents.filename, createdAt: documents.createdAt, agentName: users.name })
      .from(documents)
      .innerJoin(users, eq(users.id, documents.userId))
      .where(eq(documents.kind, 'invoice'))
      .orderBy(desc(documents.createdAt));
    return rows;
  }

  @Get('today')
  today() {
    return { today: isoDate(new Date()) };
  }

  @Get('agents')
  agents() {
    return this.db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.role, ['agent']));
  }
}
