'use client';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { CaretRight } from '@phosphor-icons/react';
import { BankBanner, useCrumbs } from '../../../components/AppShell';
import { CommissionChip, InfoTip, PageHeader, Pill, QueryError, SkeletonRows, SkeletonTiles, Tile } from '../../../components/ui';
import { useEarnings, useFmt } from '../../../lib/hooks';

const COLS = 'minmax(0,1.4fr) minmax(0,1.4fr) 150px minmax(120px,0.7fr) 20px';

/** Screen 11: before VAT everywhere (Royi, D4); Ready to pay · Coming · Paid this year; credit notes (A5). */
export default function EarningsPage() {
  const t = useTranslations('earnings');
  const fmt = useFmt();
  const q = useEarnings();
  useCrumbs([{ label: t('title') }]);
  const vat = (net: number) => t('plusVat', { vat: fmt.money(Math.round(net * 0.2)) });
  const credit = q.data?.creditNotes.reduce((s, n) => s + n.amountCents, 0) ?? 0;
  return (
    <>
      <PageHeader title={t('title')} date sub={t('subtitle')} />
      <BankBanner />
      {q.isLoading && (
        <>
          <SkeletonTiles n={3} />
          <SkeletonRows cols={COLS} values={3} />
        </>
      )}
      {!q.isLoading && !q.data && <QueryError error={q.error} what="list" onRetry={() => q.refetch()} />}
      {q.data && (
        <>
          <div className="tiles">
            <div className="tile tile-accent">
              <span className="tile-label spread">
                {t('ready')}
                <InfoTip text={t('readyInfo')} />
              </span>
              <span className="tile-value">{fmt.money(q.data.readyCents)}</span>
              <span className="tile-sub">{credit ? t('creditOff', { amount: fmt.money(credit) }) : vat(q.data.readyCents)}</span>
            </div>
            <Tile label={t('coming')} value={fmt.money(q.data.comingCents)} sub={vat(q.data.comingCents)} />
            <Tile label={t('paidYear')} value={fmt.money(q.data.paidThisYearCents)} sub={vat(q.data.paidThisYearCents)} />
          </div>
          <h2 className="section-title">{t('byOrder')}</h2>
          {q.data.orders.length || q.data.creditNotes.length ? (
            <div className="list" style={{ '--cols': COLS } as React.CSSProperties}>
              <div className="list-head" aria-hidden>
                <span>{t('colCustomer')}</span>
                <span>{t('colOrder')}</span>
                <span className="end">{t('colCommission')}</span>
                <span>{t('colStatus')}</span>
                <span />
              </div>
              {q.data.creditNotes.map((n) => (
                <Link key={n.id} href={`/orders/${n.orderId}`} className="list-row">
                  <span className="cell-main">
                    <span className="strong">{n.customerName}</span>
                    <span className="small muted num phone-only">{n.orderNumber} · {t('creditNote', { n: n.cartons })}</span>
                  </span>
                  <span className="cell-main hide-phone">
                    <span className="num">{n.orderNumber}</span>
                    <span className="small muted">{t('creditNote', { n: n.cartons })}</span>
                  </span>
                  <span className="end num bad">−{fmt.money(n.amountCents)}</span>
                  <span className="end-phone">
                    <Pill tone="bad">{t('offNextPayout')}</Pill>
                  </span>
                  <CaretRight size={16} className="chev" />
                </Link>
              ))}
              {q.data.orders.map((o) => {
                const sub = o.paidAt ? t('customerPaid', { date: fmt.date(o.paidAt, true) }) : t('notPaidYet');
                return (
                  <Link key={o.id} href={`/orders/${o.id}`} className="list-row">
                    <span className="cell-main">
                      <span className="strong">{o.customerName}</span>
                      <span className="small muted num phone-only">{o.number} · {sub} · {vat(o.commission.netCents)}</span>
                    </span>
                    <span className="cell-main hide-phone">
                      <span className="num">{o.number}</span>
                      <span className="small muted">{sub}</span>
                    </span>
                    <span className="end cell-main" style={{ alignItems: 'flex-end' }}>
                      <span className="num">{fmt.money(o.commission.netCents)}</span>
                      <span className="small muted num hide-phone-inline">{vat(o.commission.netCents)}</span>
                    </span>
                    <span className="end-phone">
                      <CommissionChip status={o.commissionStatus} />
                    </span>
                    <CaretRight size={16} className="chev" />
                  </Link>
                );
              })}
              <div className="list-foot">{t('footer')}</div>
            </div>
          ) : (
            <div className="card muted">{t('empty')}</div>
          )}
        </>
      )}
    </>
  );
}
