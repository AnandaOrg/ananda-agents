'use client';
import { useRef, useState, type ChangeEvent } from 'react';
import { useTranslations } from 'next-intl';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck } from '@phosphor-icons/react';
import { FLAVOURS, FLAVOUR_NAMES, type Commission, type Flavour, type OrderStatus } from '@ananda-agents/shared';
import { useCrumbs } from '../../../components/AppShell';
import { Loading, OrderChip, PageHeader, Panel, Pill, QueryError, Spinner } from '../../../components/ui';
import { useToast } from '../../../components/toast';
import { api, post, ApiError } from '../../../lib/api';
import { useErrorText, useFmt } from '../../../lib/hooks';

interface Queue {
  customers: { id: string; number: string; name: string; vatNumber: string; country: string; address: string; contactName: string; email: string; phone: string; needsReview: boolean; agentName: string }[];
  requests: {
    id: string;
    type: 'take_over' | 'price' | 'correction' | 'claim';
    agentName: string;
    customerName: string | null;
    orderNumber: string | null;
    note: string | null;
    lines: { flavour: Flavour; from: number; to: number }[];
    targetUnitPriceCents: number | null;
  }[];
  orders: {
    id: string;
    number: string;
    customerName: string;
    agentName: string;
    status: OrderStatus;
    totalCents: number;
    paidCents: number;
    dueDate: string;
    next: OrderStatus | null;
    lastCall: { outcome: string; note: string | null; at: string } | null;
  }[];
  payouts: { id: string; number: string; customerName: string; agentName: string; agentId: string; cartons: number; commission: Commission; commissionPaidAt: string | null; openCreditCents: number }[];
}
type OrderRow = Queue['orders'][number];

/** Overview: stand-in for the ANANDA Admin app, only the steps the Broker app waits on. */
export default function AdminPage() {
  const t = useTranslations('admin');
  const tCall = useTranslations('callOutcome');
  const fmt = useFmt();
  const errorText = useErrorText();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin-queue'], queryFn: () => api<Queue>('/admin/queue'), refetchInterval: 15_000 });
  const [terms, setTerms] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState<OrderRow | null>(null);
  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown; done: string }) => post(path, body ?? {}),
    onSuccess: (_, v) => {
      void qc.invalidateQueries({ queryKey: ['admin-queue'] });
      toast(v.done);
    },
    // A one-tap action on a page that fails gets an error toast (README › Errors).
    onError: (e) => toast(errorText(e), { kind: 'error' }),
  });
  useCrumbs([{ label: t('title') }]);
  if (q.isLoading) return <Loading />;
  if (!q.data) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  const { customers, requests, orders } = q.data;
  const note = (id: string) => (
    <input className="input grow" style={{ minHeight: 'var(--control-sm)', minWidth: 160 }} placeholder={t('reason')} value={notes[id] ?? ''} onChange={(e) => setNotes({ ...notes, [id]: e.target.value })} />
  );
  return (
    <>
      <PageHeader title={t('title')} date sub={t('intro')} />

      <section style={{ marginBlockEnd: 'var(--section-gap)' }}>
        <h2 className="section-title">{t('customers')} · {customers.length}</h2>
        {!customers.length && <div className="card muted">{t('none')}</div>}
        <div className="stack">
          {customers.map((c) => (
            <div key={c.id} className="card stack-sm">
              <div className="cell-main">
                <span className="row-flex" style={{ gap: 8 }}>
                  <span className="strong">{c.name}</span>
                  {c.needsReview && <Pill tone="warn">{t('handTyped')}</Pill>}
                </span>
                <span className="small muted num">{c.number} · {c.vatNumber} · {c.country} · {t('byAgent', { name: c.agentName })}</span>
                <span className="small muted">{c.address}</span>
                <span className="small muted">{c.contactName} · {c.phone} · {c.email}</span>
              </div>
              <div className="row-flex" style={{ flexWrap: 'wrap' }}>
                <label className="row-flex small muted">
                  {t('terms')}
                  <input className="input num" style={{ width: 80, minHeight: 'var(--control-sm)' }} inputMode="numeric" value={terms[c.id] ?? '0'} onChange={(e) => setTerms({ ...terms, [c.id]: e.target.value })} />
                </label>
                <button className="btn btn-sm btn-primary" onClick={() => act.mutate({ path: `/admin/customers/${c.id}/approve`, body: { paymentTermsDays: Number(terms[c.id] ?? 0) }, done: t('approved') })}>{t('approve')}</button>
                {note(c.id)}
                <button className="btn btn-sm" disabled={!notes[c.id]?.trim()} onClick={() => act.mutate({ path: `/admin/customers/${c.id}/send-back`, body: { note: notes[c.id] }, done: t('sentBack') })}>{t('sendBack')}</button>
                <button className="btn btn-sm" onClick={() => act.mutate({ path: `/admin/customers/${c.id}/reject`, body: { note: notes[c.id] }, done: t('rejected') })}>{t('reject')}</button>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section style={{ marginBlockEnd: 'var(--section-gap)' }}>
        <h2 className="section-title">{t('requests')} · {requests.length}</h2>
        {!requests.length && <div className="card muted">{t('none')}</div>}
        <div className="stack">
          {requests.map((r) => (
            <div key={r.id} className="card stack-sm">
              <div className="cell-main">
                <span className="strong">{t(`type_${r.type}`)} · {r.customerName}{r.orderNumber ? ` · ${r.orderNumber}` : ''}</span>
                <span className="small muted">
                  {t('byAgent', { name: r.agentName })}
                  {r.targetUnitPriceCents != null && ` · ${t('target', { price: fmt.money(r.targetUnitPriceCents) })}`}
                </span>
                {r.lines.length > 0 && <span className="small num">{r.lines.map((l) => `${FLAVOUR_NAMES[l.flavour]} ${l.from} → ${l.to}`).join(' · ')}</span>}
                {r.note && <span className="small">“{r.note}”</span>}
              </div>
              <div className="row-flex" style={{ flexWrap: 'wrap' }}>
                {note(r.id)}
                <button className="btn btn-sm btn-primary" onClick={() => act.mutate({ path: `/admin/requests/${r.id}/approve`, body: { note: notes[r.id] }, done: t('approved') })}>{t('approve')}</button>
                <button className="btn btn-sm" onClick={() => act.mutate({ path: `/admin/requests/${r.id}/decline`, body: { note: notes[r.id] }, done: t('declined') })}>{t('decline')}</button>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="section-title">{t('orders')} · {orders.length}</h2>
        {orders.length ? (
          <div className="list" style={{ '--cols': 'minmax(0,1.5fr) 130px minmax(140px,0.8fr) minmax(0,1.4fr)' } as React.CSSProperties}>
            {orders.map((o) => (
              <div key={o.id} className="list-row">
                <span className="cell-main">
                  <span className="strong">{o.customerName}</span>
                  <span className="small muted num">{o.number} · {o.agentName}</span>
                  {o.lastCall && <span className="small muted">{t('lastCall', { date: fmt.date(o.lastCall.at), outcome: [tCall(o.lastCall.outcome), o.lastCall.note].filter(Boolean).join(' · ') })}</span>}
                </span>
                <span className="end cell-main" style={{ alignItems: 'flex-end' }}>
                  <span className="num">{fmt.money(o.totalCents)}</span>
                  {o.paidCents > 0 && o.paidCents < o.totalCents && <span className="small muted num">{t('received', { amount: fmt.money(o.paidCents) })}</span>}
                </span>
                <span className="end-phone">
                  <OrderChip status={o.status} daysLate={0} />
                </span>
                <span className="actions full-phone" style={{ justifySelf: 'end' }}>
                  {o.next === 'paid' ? (
                    <button className="btn btn-sm btn-primary" onClick={() => setConfirming(o)}>
                      <ShieldCheck size={16} /> {t('advance_paid')}
                    </button>
                  ) : (
                    o.next && (
                      <button className="btn btn-sm btn-primary" onClick={() => act.mutate({ path: `/admin/orders/${o.id}/status/${o.next}`, done: t(`done_${o.next}`) })}>
                        {t(`advance_${o.next}`)}
                      </button>
                    )
                  )}
                  {o.status === 'waiting_for_payment' && (
                    <button className="btn btn-sm" onClick={() => act.mutate({ path: `/admin/orders/${o.id}/status/cancelled`, done: t('done_cancelled') })}>{t('cancelOrder')}</button>
                  )}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="card muted">{t('none')}</div>
        )}
      </section>
      <Payouts rows={q.data.payouts} />
      <Events />
      <Agreements />
      {confirming && <ConfirmPaymentPanel order={confirming} onClose={() => setConfirming(null)} />}
    </>
  );
}

function useAdminAct() {
  const toast = useToast();
  const errorText = useErrorText();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown; done: string }) => post(path, body ?? {}),
    onSuccess: (_, v) => {
      void qc.invalidateQueries({ queryKey: ['admin-queue'] });
      void qc.invalidateQueries({ queryKey: ['admin-events'] });
      toast(v.done);
    },
    onError: (e) => toast(errorText(e), { kind: 'error' }),
  });
}

/** Commission on closed sales: pay it out (open credit notes come off it), or raise a credit note for returned cartons. */
function Payouts({ rows }: { rows: Queue['payouts'] }) {
  const t = useTranslations('admin');
  const fmt = useFmt();
  const act = useAdminAct();
  const [cartons, setCartons] = useState<Record<string, string>>({});
  return (
    <section style={{ marginBlock: 'var(--section-gap)' }}>
      <h2 className="section-title">{t('payouts')} · {rows.filter((r) => !r.commissionPaidAt).length}</h2>
      {!rows.length && <div className="card muted">{t('none')}</div>}
      {rows.length > 0 && (
        <div className="list" style={{ '--cols': 'minmax(0,1.5fr) 160px minmax(0,1.6fr)' } as React.CSSProperties}>
          {rows.map((r) => (
            <div key={r.id} className="list-row">
              <span className="cell-main">
                <span className="strong">{r.customerName}</span>
                <span className="small muted num">{r.number} · {r.agentName} · {t('cartons', { n: r.cartons })}</span>
              </span>
              <span className="end cell-main" style={{ alignItems: 'flex-end' }}>
                <span className="num">{fmt.money(r.commission.netCents)}</span>
                <span className="small muted">{r.commissionPaidAt ? t('commissionPaidOn', { date: fmt.date(r.commissionPaidAt) }) : r.openCreditCents ? t('creditOpen', { amount: fmt.money(r.openCreditCents) }) : t('commissionReady')}</span>
              </span>
              <span className="actions full-phone" style={{ justifySelf: 'end' }}>
                <input className="input num" style={{ width: 72, minHeight: 'var(--control-sm)' }} inputMode="numeric" placeholder={t('returned')} value={cartons[r.id] ?? ''} onChange={(e) => setCartons({ ...cartons, [r.id]: e.target.value.replace(/\D/g, '') })} aria-label={t('returned')} />
                <button className="btn btn-sm" disabled={!Number(cartons[r.id])} onClick={() => act.mutate({ path: `/admin/orders/${r.id}/credit-notes`, body: { cartons: Number(cartons[r.id]) }, done: t('creditNoteDone') })}>{t('creditNote')}</button>
                {!r.commissionPaidAt && (
                  <button className="btn btn-sm btn-primary" onClick={() => act.mutate({ path: `/admin/orders/${r.id}/pay-commission`, done: t('commissionPaid') })}>{t('payCommission')}</button>
                )}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

interface AdminEvent {
  id: string;
  name: string;
  place: string;
  startsOn: string;
  endsOn: string;
  invites: { agentId: string; agentName: string; answer: string | null; cartonsSold: number | null; commissionCents: number | null; commissionPaidAt: string | null }[];
}

/** Events & festivals (Royi, Q26): invite Brokers with the stand's stock; afterwards record what each sold and pay it. */
function Events() {
  const t = useTranslations('admin');
  const fmt = useFmt();
  const act = useAdminAct();
  const events = useQuery({ queryKey: ['admin-events'], queryFn: () => api<AdminEvent[]>('/admin/events') });
  const agents = useQuery({ queryKey: ['admin-agents'], queryFn: () => api<{ id: string; name: string }[]>('/admin/agents') });
  const [f, setF] = useState({ name: '', place: '', startsOn: '', endsOn: '' });
  const [stock, setStock] = useState<Record<Flavour, string>>({ aloha: '', gaia: '', santorini: '', kyoto: '' });
  const [sold, setSold] = useState<Record<string, string>>({});
  const ready = f.name.trim() && f.place.trim() && f.startsOn && f.endsOn && f.endsOn >= f.startsOn && agents.data?.length;
  const create = () =>
    act.mutate({
      path: '/admin/events',
      body: { ...f, stock: Object.fromEntries(FLAVOURS.map((x) => [x, Number(stock[x] || 0)])), agentIds: agents.data!.map((a) => a.id) },
      done: t('eventCreated'),
    });
  return (
    <section style={{ marginBlockEnd: 'var(--section-gap)' }}>
      <h2 className="section-title">{t('events')}</h2>
      <div className="card stack-sm" style={{ marginBlockEnd: 'var(--space-3)' }}>
        <span className="strong">{t('newEvent')}</span>
        <div className="row-flex" style={{ flexWrap: 'wrap' }}>
          <input className="input" style={{ flex: '1 1 180px' }} placeholder={t('eventName')} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <input className="input" style={{ flex: '1 1 180px' }} placeholder={t('eventPlace')} value={f.place} onChange={(e) => setF({ ...f, place: e.target.value })} />
          <input className="input" type="date" style={{ width: 160 }} value={f.startsOn} onChange={(e) => setF({ ...f, startsOn: e.target.value })} aria-label={t('eventStart')} />
          <input className="input" type="date" style={{ width: 160 }} value={f.endsOn} onChange={(e) => setF({ ...f, endsOn: e.target.value })} aria-label={t('eventEnd')} />
        </div>
        <div className="row-flex" style={{ flexWrap: 'wrap' }}>
          {FLAVOURS.map((x) => (
            <label key={x} className="row-flex small muted">
              {FLAVOUR_NAMES[x]}
              <input className="input num" style={{ width: 72, minHeight: 'var(--control-sm)' }} inputMode="numeric" value={stock[x]} onChange={(e) => setStock({ ...stock, [x]: e.target.value.replace(/\D/g, '') })} />
            </label>
          ))}
          <button className="btn btn-sm btn-primary" disabled={!ready} onClick={create}>{t('inviteAll', { n: agents.data?.length ?? 0 })}</button>
        </div>
      </div>
      <div className="stack">
        {events.data?.map((e) => (
          <div key={e.id} className="card stack-sm">
            <span className="strong">{e.name} · <span className="muted">{e.place} · {fmt.date(e.startsOn)}–{fmt.date(e.endsOn, true)}</span></span>
            {e.invites.map((i) => (
              <div key={i.agentId} className="row-flex small" style={{ flexWrap: 'wrap' }}>
                <span className="grow">{i.agentName} · {i.answer === 'yes' ? t('answerYes') : i.answer === 'no' ? t('answerNo') : t('answerNone')}</span>
                {i.commissionPaidAt ? (
                  <span className="muted num">{t('cartons', { n: i.cartonsSold ?? 0 })} · {fmt.money(i.commissionCents ?? 0)} · {t('paidShort')}</span>
                ) : (
                  <>
                    <input className="input num" style={{ width: 72, minHeight: 'var(--control-sm)' }} inputMode="numeric" placeholder={String(i.cartonsSold ?? '')} value={sold[e.id + i.agentId] ?? ''} onChange={(ev) => setSold({ ...sold, [e.id + i.agentId]: ev.target.value.replace(/\D/g, '') })} aria-label={t('cartonsSold')} />
                    <button className="btn btn-sm" disabled={!sold[e.id + i.agentId]} onClick={() => act.mutate({ path: `/admin/events/${e.id}/sales`, body: { agentId: i.agentId, cartons: Number(sold[e.id + i.agentId]) }, done: t('salesSaved') })}>{t('recordSales')}</button>
                    {i.commissionCents != null && i.commissionCents > 0 && (
                      <button className="btn btn-sm btn-primary" onClick={() => act.mutate({ path: `/admin/events/${e.id}/pay`, body: { agentId: i.agentId }, done: t('commissionPaid') })}>
                        {t('pay', { amount: fmt.money(i.commissionCents) })}
                      </button>
                    )}
                  </>
                )}
              </div>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}

/** The countersigned broker agreement, for the Broker to download in Settings › Agreement and invoices. */
function Agreements() {
  const t = useTranslations('admin');
  const toast = useToast();
  const errorText = useErrorText();
  const agents = useQuery({ queryKey: ['admin-agents'], queryFn: () => api<{ id: string; name: string; email: string }[]>('/admin/agents') });
  const input = useRef<HTMLInputElement>(null);
  const [agent, setAgent] = useState<string | null>(null);
  const upload = useMutation({
    mutationFn: async (file: File) => {
      const dataB64 = await new Promise<string>((ok, fail) => {
        const r = new FileReader();
        r.onload = () => ok(String(r.result).split(',')[1] ?? '');
        r.onerror = () => fail(r.error);
        r.readAsDataURL(file);
      });
      return post(`/admin/agents/${agent}/agreement`, { filename: file.name, contentType: file.type, dataB64 });
    },
    onSuccess: () => toast(t('agreementUploaded')),
    onError: (e) => toast(errorText(e), { kind: 'error' }),
  });
  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) upload.mutate(f);
    e.target.value = '';
  };
  return (
    <section>
      <h2 className="section-title">{t('agreements')}</h2>
      <input ref={input} type="file" accept="application/pdf" hidden onChange={onFile} />
      <div className="card stack-sm">
        {agents.data?.map((a) => (
          <div key={a.id} className="spread">
            <span>{a.name} <span className="muted small">{a.email}</span></span>
            <button className="btn btn-sm" aria-busy={upload.isPending && agent === a.id} onClick={() => { setAgent(a.id); input.current?.click(); }}>{t('uploadAgreement')}</button>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Two steps, as the client asked: the click opens this sheet, the authenticator code completes it. */
function ConfirmPaymentPanel({ order, onClose }: { order: OrderRow; onClose: () => void }) {
  const t = useTranslations('admin');
  const tc = useTranslations('common');
  const fmt = useFmt();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const [code, setCode] = useState('');
  const owed = order.totalCents - order.paidCents;
  // Part payments (Royi, Q16): the amount received; less than owed keeps the order unpaid, stock reserved.
  const [amount, setAmount] = useState((owed / 100).toFixed(2));
  const cents = Math.round(Number(amount.replace(',', '.')) * 100);
  const amountOk = Number.isFinite(cents) && cents > 0 && cents <= owed;
  const confirm = useMutation({
    mutationFn: () => post<{ partly?: boolean }>(`/admin/orders/${order.id}/status/paid`, { code, amountCents: cents }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['admin-queue'] });
      toast(r?.partly ? t('donePart', { amount: fmt.money(cents) }) : t('done_paid'));
      onClose();
    },
  });
  const wrongCode = confirm.error instanceof ApiError && (confirm.error.code === 'bad_code' || confirm.error.code === 'too_many_attempts');
  const ready = /^\d{6}$/.test(code) && amountOk;
  return (
    <Panel
      title={t('confirmTitle')}
      sub={`${order.customerName} · ${order.number}`}
      onClose={onClose}
      error={confirm.error ? (wrongCode ? errorText(confirm.error) : t('notConfirmed')) : undefined}
      footer={
        <>
          <button className="btn" onClick={onClose}>{tc('cancel')}</button>
          <button className="btn btn-primary" disabled={!ready} aria-busy={confirm.isPending} onClick={() => !confirm.isPending && confirm.mutate()}>
            {confirm.isPending ? <Spinner /> : <ShieldCheck size={18} />} {t('advance_paid')}
          </button>
        </>
      }
    >
      <dl className="kv">
        <dt>{t('amount')}</dt>
        <dd className="num">{fmt.money(order.totalCents)}</dd>
        {order.paidCents > 0 && (
          <>
            <dt>{t('alreadyReceived')}</dt>
            <dd className="num">{fmt.money(order.paidCents)}</dd>
          </>
        )}
        <dt>{t('broker')}</dt>
        <dd>{order.agentName}</dd>
        <dt>{t('due')}</dt>
        <dd className="num">{fmt.date(order.dueDate, true)}</dd>
      </dl>
      <label className="field">
        <span className="label">{t('received_label')}</span>
        <input className={`input num ${amountOk ? '' : 'input-error'}`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <span className="hint">{cents < owed && amountOk ? t('partHint', { rest: fmt.money(owed - cents) }) : t('fullHint')}</span>
      </label>
      <p className="muted">{t('confirmText')}</p>
      <label className="field">
        <span className="label">{t('codeLabel')}</span>
        <input
          className={`input num ${wrongCode ? 'input-error' : ''}`}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          onKeyDown={(e) => e.key === 'Enter' && ready && !confirm.isPending && confirm.mutate()}
          placeholder="123456"
          style={{ letterSpacing: '0.3em', fontSize: 18 }}
        />
      </label>
    </Panel>
  );
}

