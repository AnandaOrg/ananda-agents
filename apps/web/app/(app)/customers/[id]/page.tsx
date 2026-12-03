'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { CaretRight, EnvelopeSimple, Phone, Plus } from '@phosphor-icons/react';
import { useCrumbs } from '../../../../components/AppShell';
import { FixCustomerPanel } from '../../../../components/FixCustomerPanel';
import { CustomerStatusChip, Loading, OrderChip, PageHeader, QueryError, Tile } from '../../../../components/ui';
import { useCustomer, useFmt } from '../../../../lib/hooks';

/** A page for each customer (Royi, Q23): what's owed, the last paid order, how long it's yours, contacts and orders. */
export default function CustomerPage() {
  const { id } = useParams<{ id: string }>();
  const t = useTranslations();
  const fmt = useFmt();
  const q = useCustomer(id);
  const c = q.data;
  const [fix, setFix] = useState(false);
  useCrumbs([{ label: t('customers.title'), href: '/customers' }, { label: c?.name ?? '…' }]);

  if (q.isLoading) return <Loading />;
  if (q.error || !c) return <QueryError error={q.error} onRetry={() => q.refetch()} back={{ href: '/customers', label: t('states.backToCustomers') }} />;

  const chip =
    c.status === 'waiting_for_approval'
      ? { kind: 'waiting_for_approval' as const }
      : c.status === 'needs_changes'
        ? { kind: 'needs_changes' as const }
        : c.status === 'rejected'
          ? { kind: 'rejected' as const }
          : null;
  const late = (c.owes.order?.daysLate ?? 0) > 0;
  return (
    <>
      <PageHeader
        back="/customers"
        title={c.name}
        line={
          <span className="row-flex" style={{ flexWrap: 'wrap', gap: 8 }}>
            {c.number && <span className="num">{c.number}</span>}
            <span className="num">{c.vatNumber}</span>
            {chip && <CustomerStatusChip chip={chip} />}
          </span>
        }
        actions={
          <span className="actions">
            {c.phone && (
              <a className="btn btn-sm" href={`tel:${c.phone.replace(/[^\d+]/g, '')}`}>
                <Phone size={16} /> {t('common.call')}
              </a>
            )}
            {c.email && (
              <a className="btn btn-sm" href={`mailto:${c.email}`}>
                <EnvelopeSimple size={16} /> {t('common.email')}
              </a>
            )}
            {c.status === 'active' && (
              <Link href={`/sales/new?customer=${c.id}`} className="btn btn-primary btn-sm">
                <Plus size={16} weight="bold" /> {t('nav.newSale')}
              </Link>
            )}
          </span>
        }
      />

      {c.status === 'waiting_for_approval' && <div className="banner banner-grey">{t('customer.waiting')}</div>}
      {c.status === 'needs_changes' && (
        <div className="banner banner-warn" role="note">
          <div className="grow stack-sm" style={{ gap: 2 }}>
            <span className="banner-title">{t('customers.cameBack', { name: c.name })}</span>
            <span className="small muted">{t('customers.cameBackText', { reason: c.rejectedReason ?? '—' })}</span>
          </div>
          <button className="btn btn-sm btn-primary" onClick={() => setFix(true)}>{t('customers.fixAndSend')}</button>
        </div>
      )}
      {c.status === 'rejected' && (
        <div className="banner banner-grey">
          <span className="grow">
            <span className="strong">{t('customer.rejected')}</span>
            {c.rejectedReason && <span className="muted"> · {t('customer.rejectedReason', { reason: c.rejectedReason })}</span>}
          </span>
        </div>
      )}

      {c.status === 'active' && (
        <div className="tiles">
          <Tile
            label={t('customer.owes')}
            value={fmt.money(c.owes.cents)}
            tone={late ? 'bad' : undefined}
            sub={c.owes.order ? `${c.owes.order.number} · ${late ? t('common.daysLate', { n: c.owes.order.daysLate }) : t('status.waiting_for_payment')}` : t('customer.nothingOwed')}
          />
          <Tile
            label={t('customer.lastPaidOrder')}
            value={c.lastPaidOrder?.number ?? '—'}
            sub={c.lastPaidOrder ? t('customer.paidOn', { date: fmt.date(c.lastPaidOrder.paidAt, true) }) : t('customer.noPaidOrder')}
          />
          <Tile
            label={t('customer.yoursUntil')}
            value={c.ownedUntil ? fmt.date(c.ownedUntil, true) : '—'}
            sub={c.ownedFrom === 'payment' ? t('customer.fromPayment') : t('customer.fromOwnedSince')}
          />
        </div>
      )}

      <div className="grid-2">
        <section className="stack-sm">
          <h2 className="section-title" style={{ margin: 0 }}>{t('customer.orders')} · {c.orders.length}</h2>
          {c.orders.length === 0 ? (
            <div className="card muted">{t('customer.noOrders')}</div>
          ) : (
            <div className="list" style={{ '--cols': 'minmax(0,1fr) 120px 150px 20px' } as React.CSSProperties}>
              {c.orders.map((o) => (
                <Link key={o.id} href={`/orders/${o.id}`} className="list-row">
                  <span className="cell-main">
                    <span className="strong num">{o.number}</span>
                    <span className="small muted">{fmt.date(o.orderedAt, true)} · {t('common.cartons', { n: o.cartons })}</span>
                  </span>
                  <span className="end num">{fmt.money(o.totalCents)}</span>
                  <span className="end-phone">
                    <OrderChip status={o.status} daysLate={o.daysLate} />
                  </span>
                  <CaretRight size={16} className="chev" />
                </Link>
              ))}
            </div>
          )}
        </section>
        <aside className="stack">
          <section className="card stack-sm">
            <h2 className="section-title" style={{ margin: 0 }}>{t('customer.contact')}</h2>
            <div className="strong">{c.contactName ?? '—'}</div>
            <div className="small muted num">{[c.phone, c.email].filter(Boolean).join(' · ')}</div>
          </section>
          <section className="card">
            <dl className="kv">
              <dt>{t('newCustomer.billing')}</dt>
              <dd>{c.billingAddress}</dd>
              <dt>{t('newCustomer.delivery')}</dt>
              <dd>{c.deliveryAddress ?? t('common.sameAsBilling')}</dd>
              <dt>{t('customer.terms')}</dt>
              <dd>{c.paymentTermsDays ? t('common.dueInDays', { n: c.paymentTermsDays }) : t('common.dueOnReceipt')}</dd>
              <dt>VAT</dt>
              <dd>{c.reverseCharge ? t('common.reverseCharge') : t('common.vat20')}</dd>
            </dl>
          </section>
        </aside>
      </div>
      {fix && <FixCustomerPanel id={c.id} onClose={() => setFix(false)} />}
    </>
  );
}
