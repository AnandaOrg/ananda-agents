import { Body, ConflictException, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Post, Inject } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { commissionBreakdown, eventAnswerSchema, isoDate, type BrokerEvent, type EventAnswer, type EventsOverview, type Flavour } from '@ananda-agents/shared';
import { InjectDb, type Db } from '../db/db.module';
import { eventInvites, eventStock, events } from '../db/schema';
import { AuditService } from '../core/audit.service';
import { CurrentUser, Roles, type AuthUser } from '../core/context';
import { ZodPipe } from '../core/zod.pipe';

/** Events & festivals (Royi, Q26): invitations to answer, the stand's stock, and past events with commission. */
@Roles('agent')
@Controller('events')
export class EventsController {
  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get()
  async list(@CurrentUser() user: AuthUser): Promise<EventsOverview> {
    const rows = await this.db.select({ e: events, i: eventInvites }).from(eventInvites).innerJoin(events, eq(events.id, eventInvites.eventId)).where(eq(eventInvites.agentId, user.id));
    const stock = rows.length ? await this.db.select().from(eventStock) : [];
    const today = isoDate(new Date());
    const year = today.slice(0, 4);
    const all: BrokerEvent[] = rows.map(({ e, i }) => ({
      id: e.id,
      name: e.name,
      place: e.place,
      startsOn: e.startsOn,
      endsOn: e.endsOn,
      invitedBy: e.invitedBy,
      stock: stock.filter((s) => s.eventId === e.id).map((s) => ({ flavour: s.flavour as Flavour, cartons: s.cartons })),
      answer: (i.answer as EventAnswer | null) ?? null,
      cartonsSold: i.cartonsSold,
      commission: i.commissionCents != null ? commissionBreakdown(i.commissionCents) : null,
      commissionPaid: !!i.commissionPaidAt,
    }));
    const upcoming = all.filter((e) => e.endsOn >= today).sort((a, b) => a.startsOn.localeCompare(b.startsOn));
    const past = all.filter((e) => e.endsOn < today).sort((a, b) => b.startsOn.localeCompare(a.startsOn));
    const thisYear = past.filter((e) => e.startsOn.startsWith(year) && e.cartonsSold);
    return {
      upcoming,
      past,
      kpi: {
        waiting: upcoming.filter((e) => !e.answer).length,
        cartonsSoldThisYear: thisYear.reduce((s, e) => s + (e.cartonsSold ?? 0), 0),
        commissionThisYear: commissionBreakdown(thisYear.reduce((s, e) => s + (e.commission?.netCents ?? 0), 0)),
        lastEventName: thisYear[0]?.name ?? null,
      },
    };
  }

  /** I'll be there · Can't make it; `null` takes the answer back ("Change answer"). */
  @Post(':id/answer')
  async answer(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(eventAnswerSchema)) body: { answer: EventAnswer | null }) {
    const [e] = await this.db.select().from(events).where(eq(events.id, id));
    if (!e) throw new NotFoundException('not_found');
    if (e.endsOn < isoDate(new Date())) throw new ConflictException({ message: 'event_over' });
    const done = await this.db
      .update(eventInvites)
      .set({ answer: body.answer, answeredAt: body.answer ? new Date() : null })
      .where(and(eq(eventInvites.eventId, id), eq(eventInvites.agentId, user.id)))
      .returning({ id: eventInvites.eventId });
    if (!done.length) throw new NotFoundException('not_found');
    await this.audit.log(user.id, 'event.answer', 'event', id, { answer: body.answer });
    return { answer: body.answer };
  }
}
