import { Injectable, Logger, OnApplicationBootstrap, Inject } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { and, eq, isNull, lt } from 'drizzle-orm';
import { addDays, isoDate } from '@ananda-agents/shared';
import { InjectDb, type Db } from '../db/db.module';
import { customers, orders, users } from '../db/schema';
import { decrypt } from '../core/crypto';
import { MailService } from '../core/mail.service';
import { NotifyService } from '../core/notify.service';
import { holdEndedEmail } from '../orders/emails';

/**
 * Stock holds (Royi, A8): the day before a 7-day hold ends the Broker gets "ends tomorrow" (and can extend it
 * once, by 7 days); when it has ended unpaid, "hold ended" and the customer gets an e-mail. A partly paid
 * order keeps its stock reserved until it's paid in full, so it's skipped.
 */
@Injectable()
export class HoldsJob implements OnApplicationBootstrap {
  private readonly log = new Logger('Holds');

  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(NotifyService) private readonly notify: NotifyService,
    @Inject(MailService) private readonly mail: MailService,
  ) {}

  /** Self-hosted the hourly @Cron runs it; on Vercel, Vercel Cron calls GET /api/cron/holds (vercel.json). */
  onApplicationBootstrap() {
    if (process.env.SEEDING !== '1' && !process.env.VERCEL) void this.run();
  }

  @Cron(CronExpression.EVERY_HOUR)
  async run(): Promise<{ ending: number; ended: number }> {
    const today = isoDate(new Date());
    const tomorrow = isoDate(addDays(new Date(), 1));
    const open = and(eq(orders.status, 'waiting_for_payment'), eq(orders.paidCents, 0));

    let ending = 0;
    const endingSoon = await this.db
      .select()
      .from(orders)
      .where(and(open, eq(orders.holdUntil, tomorrow), isNull(orders.holdEndingNotifiedAt)));
    for (const o of endingSoon) {
      // Claim it first, so two runs at once (cron + a restart, two instances) notify once.
      const claimed = await this.db.update(orders).set({ holdEndingNotifiedAt: new Date() }).where(and(eq(orders.id, o.id), isNull(orders.holdEndingNotifiedAt))).returning({ id: orders.id });
      if (!claimed.length) continue;
      await this.notify.notify(o.agentId, 'hold_ending', { number: o.number, customer: o.billTo.name, date: o.holdUntil, extended: o.holdExtendedAt ? '1' : '' }, `/orders/${o.id}`);
      ending++;
    }

    let ended = 0;
    const over = await this.db
      .select({ o: orders, agentName: users.name, agentEmail: users.email, emailEnc: customers.emailEnc })
      .from(orders)
      .innerJoin(users, eq(users.id, orders.agentId))
      .innerJoin(customers, eq(customers.id, orders.customerId))
      .where(and(open, lt(orders.holdUntil, today), isNull(orders.holdEndedNotifiedAt)));
    for (const { o, agentName, agentEmail, emailEnc } of over) {
      const claimed = await this.db.update(orders).set({ holdEndedNotifiedAt: new Date() }).where(and(eq(orders.id, o.id), isNull(orders.holdEndedNotifiedAt))).returning({ id: orders.id });
      if (!claimed.length) continue;
      const to = decrypt(emailEnc);
      let told = false;
      if (to) {
        const mail = holdEndedEmail(o, agentName);
        // Best-effort: a mail outage must not stop the Broker's notification.
        told = await this.mail.send({ to, cc: [agentEmail], replyTo: agentEmail, subject: mail.subject, text: mail.text }).then(() => true, () => false);
      }
      await this.notify.notify(o.agentId, 'hold_ended', { number: o.number, customer: o.billTo.name, told: told ? '1' : '' }, `/orders/${o.id}`);
      ended++;
    }
    if (ending || ended) this.log.log(`Stock holds: ${ending} ending tomorrow, ${ended} ended`);
    return { ending, ended };
  }
}
