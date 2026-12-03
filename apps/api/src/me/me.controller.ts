import { BadRequestException, Body, ConflictException, Controller, Delete, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Res, Inject } from '@nestjs/common';
import type { Response } from 'express';
import { and, desc, eq, inArray, ne } from 'drizzle-orm';
import {
  BANK_CHANGE_HOLD_HOURS,
  bankFromIban,
  commissionBreakdown,
  emailChangeSchema,
  emailConfirmSchema,
  invoiceUploadSchema,
  isValidIban,
  isoDate,
  maskIban,
  normaliseIban,
  paymentDetailsSchema,
  profileDetailsSchema,
  profileSchema,
  type Locale,
  type Me,
  type SettingsDocs,
  type Theme,
} from '@ananda-agents/shared';
import { z } from 'zod';
import { InjectDb, type Db } from '../db/db.module';
import { documents, orders, users } from '../db/schema';
import { encrypt, randomToken, sha256 } from '../core/crypto';
import { confirmEmailEmail, emailChangeNotice } from '../auth/emails';
import { AuditService } from '../core/audit.service';
import { MailService } from '../core/mail.service';
import { CurrentUser, Public, type AuthUser } from '../core/context';

/** How long the link sent to a new sign-in e-mail works. */
const EMAIL_LINK_HOURS = 24;
import { ZodPipe } from '../core/zod.pipe';

type UserRecord = typeof users.$inferSelect;

@Controller('me')
export class MeController {
  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(MailService) private readonly mail: MailService,
  ) {}

  /** A changed account that has waited out its hold becomes the payout account. */
  private async promotePending(u: UserRecord): Promise<UserRecord> {
    if (!u.pendingIbanEnc || !u.pendingFrom || u.pendingFrom > new Date()) return u;
    const [next] = await this.db
      .update(users)
      .set({
        accountHolder: u.pendingHolder,
        ibanEnc: u.pendingIbanEnc,
        ibanLast4: u.pendingIbanLast4,
        bank: u.pendingBank,
        bic: u.pendingBic,
        ...CLEAR_PENDING,
      })
      .where(eq(users.id, u.id))
      .returning();
    await this.audit.log(u.id, 'payment_details.change_live', 'user', u.id, { ibanLast4: u.pendingIbanLast4 });
    return next;
  }

  @Get()
  async me(@CurrentUser() user: AuthUser): Promise<Me> {
    const [found] = await this.db.select().from(users).where(eq(users.id, user.id));
    const u = await this.promotePending(found);
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      phone: u.phone,
      pendingEmail: u.pendingEmail && u.pendingEmailExpiresAt && u.pendingEmailExpiresAt > new Date() ? u.pendingEmail : null,
      role: u.role,
      locale: u.locale,
      theme: u.theme,
      // The full IBAN never leaves the server; the agent sees the masked form (PRD NFR Privacy).
      payment: {
        accountHolder: u.accountHolder ?? u.name,
        ibanMasked: maskIban(u.ibanLast4),
        bank: u.bank,
        bic: u.bic,
        isSet: !!u.ibanEnc,
        pending:
          u.pendingIbanEnc && u.pendingFrom
            ? { accountHolder: u.pendingHolder ?? u.name, ibanMasked: maskIban(u.pendingIbanLast4)!, bank: u.pendingBank, bic: u.pendingBic, from: u.pendingFrom.toISOString() }
            : null,
      },
    };
  }

  @Patch()
  async update(@CurrentUser() user: AuthUser, @Body(new ZodPipe(profileSchema)) body: { locale?: Locale; theme?: Theme }) {
    await this.db.update(users).set({ ...(body.locale && { locale: body.locale }), ...(body.theme && { theme: body.theme }) }).where(eq(users.id, user.id));
    return body;
  }

  // ---------- Settings › Profile ----------

  @Patch('profile')
  async profile(@CurrentUser() user: AuthUser, @Body(new ZodPipe(profileDetailsSchema)) body: { name: string; phone?: string | null }) {
    await this.db.update(users).set({ name: body.name, phone: body.phone?.trim() || null }).where(eq(users.id, user.id));
    return { ok: true };
  }

  /**
   * Changing the sign-in e-mail: it only changes when the link sent to the new address is opened, so a
   * typo can't lock the Broker out. The current address is told, and the change can be cancelled.
   */
  @Post('email')
  async changeEmail(@CurrentUser() user: AuthUser, @Body(new ZodPipe(emailChangeSchema)) body: { email: string }) {
    const [u] = await this.db.select().from(users).where(eq(users.id, user.id));
    if (body.email === u.email) throw new BadRequestException({ message: 'same_email' });
    const [taken] = await this.db.select({ id: users.id }).from(users).where(and(eq(users.email, body.email), ne(users.id, u.id)));
    if (taken) throw new ConflictException({ message: 'email_taken' });
    const token = randomToken();
    await this.db
      .update(users)
      .set({ pendingEmail: body.email, pendingEmailTokenHash: sha256(token), pendingEmailExpiresAt: new Date(Date.now() + EMAIL_LINK_HOURS * 3_600_000) })
      .where(eq(users.id, u.id));
    await this.audit.log(u.id, 'email.change_requested', 'user', u.id, { to: body.email });
    const url = `${process.env.WEB_ORIGIN ?? 'http://localhost:3020'}/confirm-email?token=${token}`;
    const link = confirmEmailEmail(u.locale, u.name, url, EMAIL_LINK_HOURS);
    await this.mail.send({ to: body.email, subject: link.subject, text: link.text });
    const notice = emailChangeNotice(u.locale, u.name, body.email, false);
    await this.mail.send({ to: u.email, subject: notice.subject, text: notice.text }).catch(() => undefined);
    return { pendingEmail: body.email };
  }

  @Delete('email/pending')
  async cancelEmail(@CurrentUser() user: AuthUser) {
    await this.db.update(users).set(CLEAR_EMAIL).where(eq(users.id, user.id));
    await this.audit.log(user.id, 'email.change_cancelled', 'user', user.id, {});
    return { ok: true };
  }

  /** Opened from the link in the new inbox; the token alone proves the address, so no session is needed. */
  @Public()
  @Post('email/confirm')
  async confirmEmail(@Body(new ZodPipe(emailConfirmSchema)) body: { token: string }) {
    const [u] = await this.db.select().from(users).where(eq(users.pendingEmailTokenHash, sha256(body.token)));
    if (!u || !u.pendingEmail) throw new BadRequestException({ message: 'link_invalid' });
    if (!u.pendingEmailExpiresAt || u.pendingEmailExpiresAt < new Date()) throw new BadRequestException({ message: 'link_expired' });
    const [taken] = await this.db.select({ id: users.id }).from(users).where(and(eq(users.email, u.pendingEmail), ne(users.id, u.id)));
    if (taken) throw new ConflictException({ message: 'email_taken' });
    const old = u.email;
    await this.db.update(users).set({ email: u.pendingEmail, ...CLEAR_EMAIL }).where(eq(users.id, u.id));
    await this.audit.log(u.id, 'email.changed', 'user', u.id, { from: old, to: u.pendingEmail });
    const notice = emailChangeNotice(u.locale, u.name, u.pendingEmail, true);
    await this.mail.send({ to: old, subject: notice.subject, text: notice.text }).catch(() => undefined);
    return { email: u.pendingEmail };
  }

  /**
   * UC-12: IBAN checked locally (mod-97); bank and BIC derived from it; stored encrypted. The first account
   * is used at once. A change waits BANK_CHANGE_HOLD_HOURS before payouts go to it, and the Broker and the
   * Admins get an e-mail, so a change the Broker didn't make can be cancelled in time.
   */
  @Put('payment-details')
  async payment(@CurrentUser() user: AuthUser, @Body(new ZodPipe(paymentDetailsSchema)) body: { accountHolder: string; iban: string }) {
    const iban = normaliseIban(body.iban);
    if (!isValidIban(iban)) throw new BadRequestException({ message: 'invalid', fields: { iban: 'invalid_iban' } });
    const bank = bankFromIban(iban);
    const [u] = await this.db.select().from(users).where(eq(users.id, user.id));
    const details = { holder: body.accountHolder, ibanEnc: encrypt(iban), last4: iban.slice(-4), bank: bank?.bank ?? null, bic: bank?.bic ?? null };
    if (!u.ibanEnc) {
      await this.db
        .update(users)
        .set({ accountHolder: details.holder, ibanEnc: details.ibanEnc, ibanLast4: details.last4, bank: details.bank, bic: details.bic, ...CLEAR_PENDING })
        .where(eq(users.id, user.id));
      await this.audit.log(user.id, 'payment_details.update', 'user', user.id, { ibanLast4: details.last4 });
      return { ibanMasked: maskIban(details.last4), bank: details.bank, bic: details.bic, from: null };
    }
    const from = new Date(Date.now() + BANK_CHANGE_HOLD_HOURS * 3_600_000);
    await this.db
      .update(users)
      .set({ pendingHolder: details.holder, pendingIbanEnc: details.ibanEnc, pendingIbanLast4: details.last4, pendingBank: details.bank, pendingBic: details.bic, pendingFrom: from })
      .where(eq(users.id, user.id));
    await this.audit.log(user.id, 'payment_details.change_requested', 'user', user.id, { ibanLast4: details.last4, from });
    const admins = (await this.db.select({ email: users.email }).from(users).where(and(eq(users.role, 'admin'), eq(users.active, true)))).map((a) => a.email);
    await this.mail
      .send({
        to: user.email,
        cc: admins,
        subject: 'ANANDA: your payout bank account is changing',
        text: `${user.name}, the bank account for your payouts was changed to ${maskIban(details.last4)} (${details.bank ?? 'bank not recognised'}).\nPayouts go to it from ${from.toISOString().slice(0, 16).replace('T', ' ')} UTC.\n\nDidn't do this? Cancel it now in Settings › Company and payouts, and tell the Admin.`,
      })
      .catch(() => undefined);
    return { ibanMasked: maskIban(details.last4), bank: details.bank, bic: details.bic, from: from.toISOString() };
  }

  /** "Cancel the change": the old account stays the payout account. */
  @Delete('payment-details/pending')
  async cancelPending(@CurrentUser() user: AuthUser) {
    const [u] = await this.db.select().from(users).where(eq(users.id, user.id));
    if (!u.pendingIbanEnc) throw new ConflictException({ message: 'nothing_pending' });
    await this.db.update(users).set(CLEAR_PENDING).where(eq(users.id, user.id));
    await this.audit.log(user.id, 'payment_details.change_cancelled', 'user', user.id, { ibanLast4: u.pendingIbanLast4 });
    return { ok: true };
  }

  /** Preview while typing: is it valid, and which bank? Nothing is stored. */
  @Put('payment-details/check')
  check(@Body() body: { iban?: string }) {
    const iban = normaliseIban(String(body?.iban ?? ''));
    return { valid: isValidIban(iban), ...(bankFromIban(iban) ?? { bank: null, bic: null }) };
  }

  // ---------- Settings › Agreement and invoices ----------

  /** The countersigned agreement, and one commission invoice per month a sale closed in. */
  @Get('documents')
  async docs(@CurrentUser() user: AuthUser): Promise<SettingsDocs> {
    const docs = await this.db
      .select({ id: documents.id, kind: documents.kind, month: documents.month, filename: documents.filename, createdAt: documents.createdAt })
      .from(documents)
      .where(and(eq(documents.userId, user.id), inArray(documents.kind, ['agreement', 'invoice'])))
      .orderBy(desc(documents.createdAt));
    const agreement = docs.find((d) => d.kind === 'agreement');
    const closed = await this.db
      .select({ invoicedAt: orders.invoicedAt, commissionCents: orders.commissionCents, commissionPaidAt: orders.commissionPaidAt })
      .from(orders)
      .where(and(eq(orders.agentId, user.id), eq(orders.status, 'invoice_issued')));
    const months = Map.groupBy(
      closed.filter((o) => o.invoicedAt),
      (o) => isoDate(o.invoicedAt!).slice(0, 7),
    );
    const invoices = [...months.entries()]
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([month, list]) => {
        const doc = docs.find((d) => d.kind === 'invoice' && d.month === month);
        const paid = list.every((o) => o.commissionPaidAt);
        return {
          month,
          commission: commissionBreakdown(list.reduce((s, o) => s + o.commissionCents, 0)),
          status: paid ? ('paid' as const) : doc ? ('received' as const) : ('due' as const),
          invoice: doc ? { id: doc.id, filename: doc.filename, uploadedAt: doc.createdAt.toISOString() } : null,
        };
      });
    return { agreement: agreement ? { id: agreement.id, filename: agreement.filename, uploadedAt: agreement.createdAt.toISOString() } : null, invoices };
  }

  @Post('invoices')
  async uploadInvoice(@CurrentUser() user: AuthUser, @Body(new ZodPipe(invoiceUploadSchema)) body: z.infer<typeof invoiceUploadSchema>) {
    const [d] = await this.db
      .insert(documents)
      .values({ userId: user.id, kind: 'invoice', month: body.month, filename: body.filename, contentType: body.contentType, dataB64: body.dataB64, uploadedBy: user.id })
      .returning({ id: documents.id });
    await this.audit.log(user.id, 'document.invoice', 'user', user.id, { documentId: d.id, month: body.month, filename: body.filename });
    const admins = (await this.db.select({ email: users.email }).from(users).where(and(eq(users.role, 'admin'), eq(users.active, true)))).map((a) => a.email);
    if (admins.length) await this.mail.send({ to: admins, subject: `Commission invoice from ${user.name} · ${body.month}`, text: `${user.name} uploaded their commission invoice for ${body.month}: ${body.filename}.` }).catch(() => undefined);
    return { id: d.id };
  }

  @Get('documents/:id')
  async download(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const [d] = await this.db.select().from(documents).where(and(eq(documents.id, id), eq(documents.userId, user.id)));
    if (!d) throw new NotFoundException('not_found');
    res.setHeader('Content-Type', d.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${d.filename.replace(/["\\\r\n]/g, '_')}"`);
    res.send(Buffer.from(d.dataB64, 'base64'));
  }
}

const CLEAR_EMAIL = { pendingEmail: null, pendingEmailTokenHash: null, pendingEmailExpiresAt: null };
const CLEAR_PENDING = { pendingHolder: null, pendingIbanEnc: null, pendingIbanLast4: null, pendingBank: null, pendingBic: null, pendingFrom: null };
