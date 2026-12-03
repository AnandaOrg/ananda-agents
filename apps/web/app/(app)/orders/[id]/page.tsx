'use client';
import { useState } from 'react';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChatCircleText, Check, ClockCounterClockwise, FilePdf, Minus, Plus, Warning } from '@phosphor-icons/react';
import { FLAVOURS, FLAVOUR_NAMES, type Flavour, type OrderDetail } from '@ananda-agents/shared';
import { useCrumbs } from '../../../../components/AppShell';
import { ChaseActions, useCallOutcomeText } from '../../../../components/ChaseActions';
import { FlavourDot, Loading, PageHeader, Panel, Pill, QueryError, Spinner } from '../../../../components/ui';
import { useToast } from '../../../../components/toast';
import { post } from '../../../../lib/api';
import { keys, useErrorText, useFmt, useOrder } from '../../../../lib/hooks';

/** Screen 9: one page instead of nine (#1); status and next action first, no warehouse codes or Admin warnings. */
export default function OrderPage() {
  const { id } = useParams<{ id: string }>();
  const t = useTranslations();
  const fmt = useFmt();
  const q = useOrder(id);
  const callText = useCallOutcomeText();
  const [correction, setCorrection] = useState(false);
  useCrumbs([{ label: t('orders.title'), href: '/orders' }, { label: q.data ? q.data.customerName : '…' }]);
  if (q.isLoading) return <Loading />;
  if (!q.data) return <QueryError error={q.error} onRetry={() => q.refetch()} back={{ href: '/orders', label: t('states.backToOrders') }} />;
  const o = q.data;
  const unpaid = o.status === 'late' || o.status === 'waiting_for_payment';
  // One correction at a time: while it waits, the button becomes a "Correction pending" pill (Royi, D2).
  const pending = o.corrections.find((c) => c.status === 'pending');
  const change = new Map(pending?.lines.map((l) => [l.flavour, l]) ?? []);

  return (
    <>
      <PageHeader back="/orders" title={o.customerName} line={<span className="num">{t('order.meta', { number: o.number, date: fmt.date(o.orderedAt, true), agent: o.agentName })}</span>} />

      <StatusBanner o={o} />
      {pending && (
        <div className="banner banner-correction" role="status">
          <div className="grow stack-sm" style={{ gap: 2 }}>
            <div className="banner-title">{t('order.correctionSent')}</div>
            <div className="small muted">
              {[...pending.lines.map((l) => t('order.lineChange', { flavour: FLAVOUR_NAMES[l.flavour], from: l.from, to: l.to })), pending.note].filter(Boolean).join(' · ')}
              {'. '}
              {t('order.correctionNext')}
            </div>
          </div>
        </div>
      )}
      {o.emailFailed && (
        <div className="banner banner-warn">
          <Warning size={20} />
          <span className="grow">{t('order.emailFailed')}</span>
        </div>
      )}

      <div className="grid-2 grid-order">
        <div className="stack">
          <section className="card stack">
            <h2 className="section-title" style={{ margin: 0 }}>{t('order.progress')}</h2>
            <Progress o={o} />
          </section>
          <div className="actions-equal">
            <a className="btn btn-sm" href={`/api/orders/${o.id}/proforma.pdf`} target="_blank" rel="noreferrer">
              <FilePdf size={16} /> {t('order.pdf')}
            </a>
            {pending ? (
              <span className="row-flex" style={{ justifyContent: 'center' }}>
                <Pill tone="info">{t('order.correctionPendingPill')}</Pill>
              </span>
            ) : (
              o.status !== 'cancelled' && (
                <button className="btn btn-sm" onClick={() => setCorrection(true)}>
                  <ChatCircleText size={16} /> {t('order.correction')}
                </button>
              )
            )}
          </div>
          <span className="hint">
            {t('order.language', { lang: t(`languages.${o.language}`) })}
            {unpaid && ` · ${t('order.reminders', { n: o.reminders })}`}
            {unpaid && o.lastReminderAt && ` · ${t('order.lastReminder', { date: fmt.date(o.lastReminderAt, true) })}`}
          </span>
          {o.lastCall && (
            <span className="hint">
              {t('order.lastCall', { date: fmt.date(o.lastCall.at, true), outcome: callText(o.lastCall) })}
            </span>
          )}
        </div>

        <div className="stack">
          <section className="card stack">
            <h2 className="section-title" style={{ margin: 0 }}>{t('order.ordered')}</h2>
            <div className="stack-sm">
              {o.lines.map((l) => {
                const c = change.get(l.flavour);
                return (
                  <div key={l.flavour} className="spread" style={{ flexWrap: 'wrap', rowGap: 2 }}>
                    <span className="row-flex" style={{ gap: 10 }}>
                      <FlavourDot flavour={l.flavour} />
                      <span className="flavour-name">{FLAVOUR_NAMES[l.flavour]}</span>
                      {c ? (
                        <span className="small muted line-change num">
                          {l.cartons} → <span className="to">{t('common.cartons', { n: c.to })}</span>
                        </span>
                      ) : (
                        <span className="muted small">{t('common.cartons', { n: l.cartons })}</span>
                      )}
                    </span>
                    <span className="num">{fmt.money(l.lineNetCents)}</span>
                  </div>
                );
              })}
              {pending?.lines
                .filter((l) => l.from === 0)
                .map((l) => (
                  <div key={l.flavour} className="spread">
                    <span className="row-flex" style={{ gap: 10 }}>
                      <FlavourDot flavour={l.flavour} />
                      <span className="flavour-name">{FLAVOUR_NAMES[l.flavour]}</span>
                      <span className="small muted line-change num">
                        0 → <span className="to">{t('common.cartons', { n: l.to })}</span>
                      </span>
                    </span>
                  </div>
                ))}
            </div>
            <dl className="kv">
              <dt>{t('review.net')}</dt>
              <dd>{fmt.money(o.netCents)}</dd>
              <dt>{t('review.vat', { rate: o.reverseCharge ? t('common.reverseCharge') : t('common.vat20') })}</dt>
              <dd>{fmt.money(o.vatCents)}</dd>
              <dt className="total">{t('review.total')}</dt>
              <dd className="total">{fmt.money(o.totalCents)}</dd>
              {unpaid && o.paidCents > 0 && (
                <>
                  <dt>{t('order.received')}</dt>
                  <dd>{fmt.money(o.paidCents)}</dd>
                  <dt className="strong">{t('order.stillOwed')}</dt>
                  <dd className="strong">{fmt.money(o.owedCents)}</dd>
                </>
              )}
            </dl>
            {o.discounted && <span><span className="tag tag-accent">{t('order.discounted')} · {fmt.money(o.unitPriceCents)}</span></span>}
            <div className="small muted stack-sm" style={{ gap: 2 }}>
              <span>{t('order.delivery')}: {o.deliveryAddress}</span>
              {o.deliveryInstructions && <span>{o.deliveryInstructions}</span>}
            </div>
          </section>

          <section className="card stack-sm">
            <div className="spread" style={{ flexWrap: 'wrap', rowGap: 4 }}>
              <h2 className="section-title" style={{ margin: 0 }}>{t('order.yourCommission')}</h2>
              {o.commissionStatus !== 'none' && <span className="title-3 num accent">{fmt.money(o.commission.grossCents)}</span>}
            </div>
            {o.commissionStatus === 'none' ? (
              <p className="muted">{t('order.noCommission')}</p>
            ) : (
              <>
                <span className="muted num">{t('common.plusVat', { net: fmt.money(o.commission.netCents), vat: fmt.money(o.commission.vatCents), gross: fmt.money(o.commission.grossCents) })}</span>
                <span className="small muted">
                  {o.commissionStatus === 'paid' && o.commissionPaidAt
                    ? t('order.commissionPaidOn', { date: fmt.date(o.commissionPaidAt, true) })
                    : o.commissionStatus === 'ready'
                      ? t('order.commissionReady')
                      : unpaid && o.paidCents > 0
                        ? t('order.comingUntilPaid')
                        : t('order.paidWhenCloses')}
                </span>
              </>
            )}
          </section>

          {o.corrections.some((c) => c.status !== 'pending') && (
            <section className="card stack-sm">
              <h2 className="section-title" style={{ margin: 0 }}>{t('order.corrections')}</h2>
              {o.corrections
                .filter((c) => c.status !== 'pending')
                .map((c) => (
                  <div key={c.id} className="stack-sm" style={{ gap: 2 }}>
                    <span>{[...c.lines.map((l) => t('order.lineChange', { flavour: FLAVOUR_NAMES[l.flavour], from: l.from, to: l.to })), c.note].filter(Boolean).join(' · ')}</span>
                    <span className="small muted">
                      {fmt.date(c.createdAt, true)} · {c.status === 'approved' ? t('order.correctionDone') : t('order.correctionDeclined')}
                      {c.decisionNote && ` · ${c.decisionNote}`}
                    </span>
                  </div>
                ))}
            </section>
          )}
        </div>
      </div>
      {correction && <CorrectionPanel o={o} onClose={() => setCorrection(false)} />}
    </>
  );
}

function StatusBanner({ o }: { o: OrderDetail }) {
  const t = useTranslations('order');
  const fmt = useFmt();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const extend = useMutation({
    mutationFn: () => post<{ holdUntil: string }>(`/orders/${o.id}/extend-hold`),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: keys.order(o.id) });
      toast(t('holdExtended', { date: fmt.date(r.holdUntil, true) }));
    },
    onError: (e) => toast(errorText(e), { kind: 'error' }),
  });
  const actions = (
    <ChaseActions orderId={o.id} number={o.number} customerName={o.customerName} phone={o.customer.phone} email={o.customer.email} />
  );
  const banner = (tone: string, title: string, text: React.ReactNode, extra?: React.ReactNode, titleCls = '') => (
    <div className={`banner ${tone}`}>
      <div className="grow stack-sm" style={{ gap: 2 }}>
        <div className={`title-3 ${titleCls}`}>{title}</div>
        <div className="muted num">{text}</div>
      </div>
      {extra}
    </div>
  );
  // Stock hold (Royi, A8): shown while unpaid; extendable once by 7 days, not after it ended.
  const hold = o.hold.ended ? (
    <span className="bad">{t('holdEnded')}</span>
  ) : o.hold.extended ? (
    t('holdUntilExtended', { date: fmt.date(o.hold.until, true) })
  ) : (
    t('holdUntil', { date: fmt.date(o.hold.until, true) })
  );
  const extendBtn = o.hold.canExtend && (
    <button className="btn btn-sm" aria-busy={extend.isPending} onClick={() => !extend.isPending && extend.mutate()}>
      {extend.isPending ? <Spinner /> : <ClockCounterClockwise size={16} />} {t('extendHold')}
    </button>
  );
  const withExtend = (
    <span className="actions">
      {extendBtn}
      {actions}
    </span>
  );
  // Partly paid (Royi, Q16): received vs still owed; the stock stays reserved until it's paid in full.
  if ((o.status === 'late' || o.status === 'waiting_for_payment') && o.paidCents > 0)
    return banner(
      'banner-warn',
      o.status === 'late' ? t('partlyBannerLate', { n: o.daysLate }) : t('partlyBanner'),
      <>
        {t('partlyText', { received: fmt.money(o.paidCents), owed: fmt.money(o.owedCents), date: fmt.date(o.dueDate, true) })} <span className="muted">{t('partlyNote')}</span>
      </>,
      actions,
    );
  switch (o.status) {
    case 'late':
      return banner('', t('lateBanner', { n: o.daysLate }), <>{t('owes', { amount: fmt.money(o.owedCents), date: fmt.date(o.dueDate, true) })} · {hold}</>, withExtend, 'bad');
    case 'waiting_for_payment':
      return banner('banner-warn', t('waitingBanner'), <>{t('waitingDue', { date: fmt.date(o.dueDate, true) })} {hold}</>, withExtend);
    case 'paid':
      return banner('banner-good', t('paidBanner'), t('paidText'));
    case 'sent_to_warehouse':
      return banner('banner-good', t('warehouseBanner'), t('warehouseText', { customer: o.customerName }));
    case 'delivered':
      return banner('banner-good', t('deliveredBanner'), t('deliveredText'));
    case 'invoice_issued':
      return banner('banner-good', t('closedBanner'), o.commissionStatus === 'paid' ? t('closedText') : t('closedTextReady'));
    case 'cancelled':
      return banner('banner-grey', t('cancelledBanner'), t('cancelledText', { date: fmt.date(o.cancelledAt ?? o.orderedAt, true) }));
  }
}

/** Design system › ProgressSteps (vertical): done = accent check, current = ring and number, late = bad ring. */
function Progress({ o }: { o: OrderDetail }) {
  const t = useTranslations('order');
  const fmt = useFmt();
  const labels = { sent: t('stepSent'), paid: t('stepPaid'), warehouse: t('stepWarehouse'), delivered: t('stepDelivered'), invoiced: t('stepInvoiced') };
  const currentIdx = o.status === 'cancelled' ? -1 : o.steps.findIndex((s) => !s.at);
  return (
    <ol className="psteps">
      {o.steps.map((s, i) => {
        const done = !!s.at;
        const current = i === currentIdx;
        const late = current && o.status === 'late';
        const partly = current && s.key === 'paid' && o.paidCents > 0;
        return (
          <li key={s.key} className={`pstep ${done ? 'done' : ''} ${current ? 'current' : ''} ${late ? 'late' : ''}`} aria-current={current ? 'step' : undefined}>
            <span className="mark num" aria-hidden>{done ? <Check size={14} weight="bold" /> : i + 1}</span>
            <span className="t">{labels[s.key]}</span>
            <span className={`s num ${late && !partly ? 'bad' : ''}`} style={partly ? { color: 'var(--warn)' } : undefined}>
              {done
                ? fmt.date(s.at!, true)
                : partly
                  ? t('partlyStep', { received: fmt.money(o.paidCents), total: fmt.money(o.totalCents) })
                  : late
                    ? t('notYetLate', { n: o.daysLate })
                    : t('notYet')}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** A correction is the new cartons per flavour (before → after) and/or a note; the Admin approves or declines it. */
function CorrectionPanel({ o, onClose }: { o: OrderDetail; onClose: () => void }) {
  const t = useTranslations('correction');
  const tc = useTranslations('common');
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const start = Object.fromEntries(FLAVOURS.map((f) => [f, o.lines.find((l) => l.flavour === f)?.cartons ?? 0])) as Record<Flavour, number>;
  const [cartons, setCartons] = useState(start);
  const [note, setNote] = useState('');
  const changed = FLAVOURS.some((f) => cartons[f] !== start[f]);
  const empty = FLAVOURS.every((f) => !cartons[f]);
  // Quantities can change only while the proforma is unpaid; afterwards a note explains what's wrong.
  const canChangeCartons = (o.status === 'waiting_for_payment' || o.status === 'late') && o.paidCents === 0;
  const send = useMutation({
    mutationFn: () => post(`/orders/${o.id}/corrections`, { note: note.trim() || undefined, cartons: changed ? cartons : undefined }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.order(o.id) });
      toast(t('sent'));
      onClose();
    },
  });
  const set = (f: Flavour, n: number) => setCartons({ ...cartons, [f]: Math.max(0, Math.min(99_999, n)) });
  return (
    <Panel
      title={t('title')}
      sub={t('intro', { number: o.number })}
      onClose={onClose}
      error={send.error ? errorText(send.error) : empty ? t('empty') : undefined}
      footer={
        <>
          <button className="btn" onClick={onClose}>{tc('cancel')}</button>
          <button className="btn btn-primary" disabled={(!changed && !note.trim()) || empty} aria-busy={send.isPending} onClick={() => !send.isPending && send.mutate()}>
            {send.isPending && <Spinner />}
            {t('submit')}
          </button>
        </>
      }
    >
      {canChangeCartons && (
        <div className="field">
          <span className="label">{t('cartons')}</span>
          <div className="stack-sm">
            {FLAVOURS.map((f) => (
              <div key={f} className="spread">
                <span className="row-flex" style={{ gap: 10 }}>
                  <FlavourDot flavour={f} />
                  <span className="flavour-name">{FLAVOUR_NAMES[f]}</span>
                  {cartons[f] !== start[f] && <span className="small muted num">{start[f]} → {cartons[f]}</span>}
                </span>
                <span className="stepper">
                  <button onClick={() => set(f, cartons[f] - 1)} disabled={!cartons[f]} aria-label={t('less', { flavour: FLAVOUR_NAMES[f] })}>
                    <Minus size={16} />
                  </button>
                  <input
                    className="value num"
                    style={{ width: 56, textAlign: 'center', border: 0, background: 'none', font: 'inherit', color: 'inherit' }}
                    inputMode="numeric"
                    value={cartons[f]}
                    onChange={(e) => set(f, Number(e.target.value.replace(/\D/g, '') || 0))}
                    aria-label={FLAVOUR_NAMES[f]}
                  />
                  <button onClick={() => set(f, cartons[f] + 1)} aria-label={t('more', { flavour: FLAVOUR_NAMES[f] })}>
                    <Plus size={16} />
                  </button>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
      <label className="field">
        <span className="label">{canChangeCartons ? t('noteOptional') : t('note')}</span>
        <textarea className="textarea" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
      </label>
      <p className="hint">{t('how')}</p>
    </Panel>
  );
}
