'use client';
import { useTranslations } from 'next-intl';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Confetti } from '@phosphor-icons/react';
import { FLAVOUR_NAMES, UNITS_PER_CARTON, COMMISSION_PER_UNIT_CENTS, type BrokerEvent, type EventAnswer } from '@ananda-agents/shared';
import { useCrumbs } from '../../../components/AppShell';
import { EmptyState, FlavourDot, PageHeader, Pill, QueryError, SkeletonRows, SkeletonTiles, Tile } from '../../../components/ui';
import { useToast } from '../../../components/toast';
import { post } from '../../../lib/api';
import { keys, useErrorText, useEvents, useFmt } from '../../../lib/hooks';

const COLS = 'minmax(0,1.6fr) minmax(0,1fr) 140px minmax(150px,0.8fr)';

/** Events & festivals (Royi, Q26): answer an invitation, see the stand's stock, and past events with commission. */
export default function EventsPage() {
  const t = useTranslations('events');
  const fmt = useFmt();
  const q = useEvents();
  useCrumbs([{ label: t('title') }]);
  const k = q.data?.kpi;
  return (
    <>
      <PageHeader title={t('title')} date sub={t('subtitle')} />
      {q.isLoading && (
        <>
          <SkeletonTiles n={3} />
          <SkeletonRows />
        </>
      )}
      {!q.isLoading && !q.data && <QueryError error={q.error} what="list" onRetry={() => q.refetch()} />}
      {q.data && k && (
        <>
          <div className="tiles">
            <Tile label={t('invitations')} value={k.waiting} tone={k.waiting ? 'accent' : undefined} sub={k.waiting ? t('waiting') : t('nothingWaiting')} />
            <Tile label={t('soldThisYear')} value={t('cartons', { n: k.cartonsSoldThisYear })} sub={k.lastEventName ?? t('noneYet')} />
            <Tile label={t('commission')} value={fmt.money(k.commissionThisYear.netCents)} sub={t('plusVat', { vat: fmt.money(k.commissionThisYear.vatCents) })} />
          </div>

          <h2 className="section-title">{t('invited')}</h2>
          {q.data.upcoming.length ? (
            <div className="stack" style={{ marginBlockEnd: 'var(--section-gap)' }}>
              {q.data.upcoming.map((e) => (
                <Invitation key={e.id} e={e} />
              ))}
            </div>
          ) : (
            <div className="card muted" style={{ marginBlockEnd: 'var(--section-gap)' }}>{t('noInvitations')}</div>
          )}

          <h2 className="section-title">{t('past')}</h2>
          {q.data.past.length ? (
            <div className="list" style={{ '--cols': COLS } as React.CSSProperties}>
              <div className="list-head" aria-hidden>
                <span>{t('colEvent')}</span>
                <span>{t('colWhen')}</span>
                <span className="end">{t('colSold')}</span>
                <span className="end">{t('colCommission')}</span>
              </div>
              {q.data.past.map((e) => (
                <div key={e.id} className="list-row">
                  <span className="cell-main">
                    <span className="strong">{e.name}</span>
                    <span className="small muted">{e.place}</span>
                    <span className="small muted num phone-only">{dates(fmt, e)} · {e.cartonsSold != null ? t('cartons', { n: e.cartonsSold }) : t('notRecorded')}</span>
                  </span>
                  <span className="num hide-phone">{dates(fmt, e)}</span>
                  <span className="end num hide-phone">{e.cartonsSold ?? '—'}</span>
                  <span className="end cell-main" style={{ alignItems: 'flex-end' }}>
                    {e.commission ? (
                      <>
                        <span className="num">{fmt.money(e.commission.netCents)}</span>
                        <span className="small muted num">
                          {t('plusVat', { vat: fmt.money(e.commission.vatCents) })} · {e.commissionPaid ? t('paid') : t('coming')}
                        </span>
                      </>
                    ) : (
                      <span className="muted">{e.answer === 'no' ? t('didntGo') : '—'}</span>
                    )}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState icon={Confetti} title={t('noPast')} />
          )}
        </>
      )}
    </>
  );
}

function dates(fmt: ReturnType<typeof useFmt>, e: BrokerEvent) {
  return e.startsOn === e.endsOn ? fmt.date(e.startsOn, true) : `${fmt.date(e.startsOn)}–${fmt.date(e.endsOn, true)}`;
}

function Invitation({ e }: { e: BrokerEvent }) {
  const t = useTranslations('events');
  const fmt = useFmt();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const answer = useMutation({
    mutationFn: (a: EventAnswer | null) => post(`/events/${e.id}/answer`, { answer: a }),
    onSuccess: (_, a) => {
      void qc.invalidateQueries({ queryKey: keys.events });
      if (a) toast(a === 'yes' ? t('goingToast', { name: e.name }) : t('notGoingToast'));
    },
    onError: (err) => toast(errorText(err), { kind: 'error' }),
  });
  const perUnit = fmt.money(COMMISSION_PER_UNIT_CENTS);
  return (
    <section className="card invite">
      <div className="invite-head">
        <div className="cell-main">
          <span className="title-3">{e.name}</span>
          <span className="small muted">
            {dates(fmt, e)} · {e.place}
            {e.invitedBy && ` · ${t('invitedBy', { name: e.invitedBy })}`}
          </span>
        </div>
        <div className="actions invite-acts">
          {e.answer ? (
            <>
              <Pill tone={e.answer === 'yes' ? 'good' : 'mute'}>{e.answer === 'yes' ? t('going') : t('notGoing')}</Pill>
              <button className="btn btn-sm" disabled={answer.isPending} onClick={() => answer.mutate(null)}>{t('change')}</button>
            </>
          ) : (
            <>
              <button className="btn btn-sm" disabled={answer.isPending} onClick={() => answer.mutate('no')}>{t('cantMakeIt')}</button>
              <button className="btn btn-sm btn-primary" disabled={answer.isPending} onClick={() => answer.mutate('yes')}>{t('illBeThere')}</button>
            </>
          )}
        </div>
      </div>
      {e.stock.length > 0 && (
        <div className="stand-stock">
          {e.stock.map((s) => (
            <div key={s.flavour}>
              <span className="row-flex" style={{ gap: 8 }}>
                <FlavourDot flavour={s.flavour} />
                <span className="flavour-name small">{FLAVOUR_NAMES[s.flavour]}</span>
              </span>
              <span className="small muted">{t('atStand', { n: s.cartons, units: s.cartons * UNITS_PER_CARTON })}</span>
            </div>
          ))}
        </div>
      )}
      <span className="small muted">{t('howItWorks', { perUnit })}</span>
    </section>
  );
}
