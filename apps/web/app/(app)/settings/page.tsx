'use client';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { useTranslations } from 'next-intl';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Bank, CheckCircle, DownloadSimple, EnvelopeSimple, FileText, ShieldCheck, UploadSimple, UserCircle } from '@phosphor-icons/react';
import { api, patch, post } from '../../../lib/api';
import { keys, useDocs, useErrorText, useFmt, useMe } from '../../../lib/hooks';
import { PaymentDetailsPanel, useCrumbs } from '../../../components/AppShell';
import { Loading, PageHeader, Pill, QueryError, Spinner } from '../../../components/ui';
import { useToast } from '../../../components/toast';

const SECTIONS = [
  { id: 'profile', icon: UserCircle },
  { id: 'payouts', icon: Bank },
  { id: 'documents', icon: FileText },
  { id: 'security', icon: ShieldCheck },
] as const;

/** Settings (opens from the profile menu): profile, company and payouts, agreement and invoices, security. */
export default function SettingsPage() {
  const t = useTranslations('settings');
  const me = useMe();
  const [current, setCurrent] = useState<string>('profile');
  useCrumbs([{ label: t('title') }]);
  useEffect(() => {
    const onHash = () => setCurrent(window.location.hash.slice(1) || 'profile');
    onHash();
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  if (me.isLoading) return <Loading />;
  if (!me.data) return <QueryError error={me.error} onRetry={() => me.refetch()} />;
  return (
    <>
      <PageHeader title={t('title')} date />
      <div className="settings">
        <nav className="settings-nav" aria-label={t('sections')}>
          {SECTIONS.map((s) => (
            <a key={s.id} href={`#${s.id}`} aria-current={current === s.id}>
              <s.icon size={20} /> {t(`nav_${s.id}`)}
            </a>
          ))}
        </nav>
        <div className="stack">
          <Profile />
          <Payouts />
          <Documents />
          <Security />
        </div>
      </div>
    </>
  );
}

/** Name, phone and the sign-in e-mail. A new e-mail changes only once the link sent to it is opened. */
function Profile() {
  const t = useTranslations('settings');
  const tc = useTranslations('common');
  const me = useMe().data!;
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const [name, setName] = useState(me.name);
  const [phone, setPhone] = useState(me.phone ?? '');
  const [email, setEmail] = useState(me.email);
  const phoneOk = !phone.trim() || /^\+?[0-9 ()\-]{6,20}$/.test(phone.trim());
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const emailChanged = email.trim().toLowerCase() !== me.email;
  const dirty = name.trim() !== me.name || phone.trim() !== (me.phone ?? '') || emailChanged;
  const save = useMutation({
    mutationFn: async () => {
      if (name.trim() !== me.name || phone.trim() !== (me.phone ?? '')) await patch('/me/profile', { name: name.trim(), phone: phone.trim() || null });
      if (emailChanged) await post('/me/email', { email: email.trim() });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.me });
      toast(emailChanged ? t('emailLinkSent', { email: email.trim() }) : t('profileSaved'));
      if (emailChanged) setEmail(me.email);
    },
  });
  const cancel = useMutation({
    mutationFn: () => api('/me/email/pending', { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.me });
      toast(t('emailCancelled'));
    },
    onError: (e) => toast(errorText(e), { kind: 'error' }),
  });
  return (
    <section id="profile" className="card stack">
      <h2 className="title-3" style={{ margin: 0 }}>{t('nav_profile')}</h2>
      <div className="grid-2-even">
        <label className="field">
          <span className="label">{t('name')}</span>
          <input className={`input ${name.trim().length >= 2 ? '' : 'input-error'}`} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
        </label>
        <label className="field">
          <span className="label">{t('phone')}</span>
          <input className={`input num ${phoneOk ? '' : 'input-error'}`} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" />
        </label>
      </div>
      <label className="field">
        <span className="label">{t('signInEmail')}</span>
        <input className={`input ${emailOk ? '' : 'input-error'}`} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
        <span className="hint">{emailChanged ? t('emailWillConfirm') : t('emailHint')}</span>
      </label>
      {me.pendingEmail && (
        <div className="banner banner-warn" style={{ margin: 0 }} role="note">
          <EnvelopeSimple size={20} />
          <span className="grow small">{t('emailPending', { email: me.pendingEmail })}</span>
          <button className="btn btn-sm" aria-busy={cancel.isPending} onClick={() => !cancel.isPending && cancel.mutate()}>{tc('cancel')}</button>
        </div>
      )}
      {save.error && <p className="error-text">{errorText(save.error)}</p>}
      <div className="row-flex" style={{ justifyContent: 'flex-end' }}>
        <button className="btn btn-primary btn-sm" disabled={!dirty || !phoneOk || !emailOk || name.trim().length < 2} aria-busy={save.isPending} onClick={() => !save.isPending && save.mutate()}>
          {save.isPending && <Spinner />} {t('saveChanges')}
        </button>
      </div>
    </section>
  );
}

function Payouts() {
  const t = useTranslations('settings');
  const tp = useTranslations('payment');
  const fmt = useFmt();
  const me = useMe().data!;
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const [edit, setEdit] = useState(false);
  const cancel = useMutation({
    mutationFn: () => api('/me/payment-details/pending', { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.me });
      toast(t('changeCancelled'));
    },
    onError: (e) => toast(errorText(e), { kind: 'error' }),
  });
  const p = me.payment;
  const when = p.pending ? `${fmt.date(p.pending.from, true)}, ${new Date(p.pending.from).toLocaleTimeString(fmt.locale, { hour: '2-digit', minute: '2-digit' })}` : '';
  return (
    <section id="payouts" className="card stack">
      <div className="spread">
        <h2 className="title-3" style={{ margin: 0 }}>{t('nav_payouts')}</h2>
        {!p.pending && (
          <button className="btn btn-sm" onClick={() => setEdit(true)}>{p.isSet ? t('change') : t('setUp')}</button>
        )}
      </div>
      {p.isSet ? (
        <dl className="kv">
          <dt>{tp('holder')}</dt>
          <dd>{p.accountHolder}</dd>
          <dt>{tp('iban')}</dt>
          <dd className="num">{p.ibanMasked}</dd>
          <dt>{tp('bank')}</dt>
          <dd>{[p.bank, p.bic].filter(Boolean).join(' · ') || '—'}</dd>
          <dt>{t('currency')}</dt>
          <dd>{t('currencyValue')}</dd>
        </dl>
      ) : (
        <p className="muted">{t('noBank')}</p>
      )}
      {p.pending && (
        <div className="banner banner-warn" style={{ margin: 0 }} role="note">
          <div className="grow stack-sm" style={{ gap: 4 }}>
            <span className="row-flex" style={{ gap: 8, flexWrap: 'wrap' }}>
              <span className="banner-title num">{t('newAccount', { iban: p.pending.ibanMasked })}</span>
              <Pill tone="warn">{t('from', { when })}</Pill>
            </span>
            <span className="small muted">{t('onHold')}</span>
          </div>
          <button className="btn btn-sm" aria-busy={cancel.isPending} onClick={() => !cancel.isPending && cancel.mutate()}>
            {cancel.isPending && <Spinner />} {t('cancelChange')}
          </button>
        </div>
      )}
      {edit && <PaymentDetailsPanel onClose={() => setEdit(false)} />}
    </section>
  );
}

function Documents() {
  const t = useTranslations('settings');
  const fmt = useFmt();
  const q = useDocs();
  return (
    <section id="documents" className="card stack">
      <h2 className="title-3" style={{ margin: 0 }}>{t('nav_documents')}</h2>
      {q.isLoading && <span className="row-flex muted"><Spinner /> {t('loading')}</span>}
      {q.error && <QueryError error={q.error} what="list" onRetry={() => q.refetch()} />}
      {q.data && (
        <>
          <div className="stack-sm">
            <span className="overline">{t('agreement')}</span>
            <div className="doc-row">
              <span className="doc-icon" aria-hidden><FileText size={20} /></span>
              <span className="cell-main">
                <span className="strong">{q.data.agreement ? t('agreementName') : t('agreementNone')}</span>
                <span className="small muted">{q.data.agreement ? t('agreementOn', { date: fmt.date(q.data.agreement.uploadedAt, true) }) : t('agreementNoneText')}</span>
              </span>
              {q.data.agreement && (
                <span className="doc-acts">
                  <a className="btn btn-sm" href={`/api/me/documents/${q.data.agreement.id}`} download>
                    <DownloadSimple size={16} /> {t('download')}
                  </a>
                </span>
              )}
            </div>
          </div>
          <div className="stack-sm">
            <span className="overline">{t('invoices')}</span>
            <span className="small muted">{t('invoicesText')}</span>
            {q.data.invoices.length ? (
              <div>
                {q.data.invoices.map((i) => (
                  <InvoiceRow key={i.month} row={i} />
                ))}
              </div>
            ) : (
              <span className="muted">{t('noInvoices')}</span>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function InvoiceRow({ row }: { row: NonNullable<ReturnType<typeof useDocs>['data']>['invoices'][number] }) {
  const t = useTranslations('settings');
  const fmt = useFmt();
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const input = useRef<HTMLInputElement>(null);
  const month = new Intl.DateTimeFormat(fmt.locale === 'bg' ? 'bg-BG' : fmt.locale === 'he' ? 'he-IL' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(row.month + '-01T00:00:00Z'));
  const upload = useMutation({
    mutationFn: async (file: File) => {
      // ~3 MB at most: the file goes in the request as base64, under the 4.5 MB limit.
      if (file.size > 3_200_000) throw new Error('too_big');
      const dataB64 = await new Promise<string>((ok, fail) => {
        const r = new FileReader();
        r.onload = () => ok(String(r.result).split(',')[1] ?? '');
        r.onerror = () => fail(r.error);
        r.readAsDataURL(file);
      });
      return post('/me/invoices', { month: row.month, filename: file.name, contentType: file.type, dataB64 });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.docs });
      toast(t('uploaded'));
    },
    onError: (e) => toast(e instanceof Error && e.message === 'too_big' ? t('tooBig') : errorText(e), { kind: 'error' }),
  });
  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) upload.mutate(f);
    e.target.value = '';
  };
  return (
    <div className="doc-row">
      <span className="doc-icon" aria-hidden>{row.status === 'paid' ? <CheckCircle size={20} className="good" /> : <FileText size={20} />}</span>
      <span className="cell-main">
        <span className="strong num">{t('invoiceLine', { month, amount: fmt.money(row.commission.netCents) })}</span>
        <span className="small muted">{t(`invoice_${row.status}`)}</span>
      </span>
      <span className="doc-acts">
        {row.status === 'due' ? (
          <>
            <input ref={input} type="file" accept="application/pdf,image/png,image/jpeg" hidden onChange={onFile} />
            <button className="btn btn-sm" aria-busy={upload.isPending} onClick={() => input.current?.click()}>
              {upload.isPending ? <Spinner /> : <UploadSimple size={16} />} {t('uploadInvoice')}
            </button>
          </>
        ) : (
          <Pill tone={row.status === 'paid' ? 'good' : 'info'}>{row.status === 'paid' ? t('paid') : t('received')}</Pill>
        )}
      </span>
    </div>
  );
}

function Security() {
  const t = useTranslations('settings');
  const me = useMe().data!;
  return (
    <section id="security" className="card stack">
      <h2 className="title-3" style={{ margin: 0 }}>{t('nav_security')}</h2>
      <dl className="kv">
        <dt>{t('signInEmail')}</dt>
        <dd>{me.email}</dd>
        <dt>{t('howSignIn')}</dt>
        <dd>{t('howSignInValue')}</dd>
        <dt>{t('twoStep')}</dt>
        <dd>{t('twoStepValue')}</dd>
      </dl>
      <p className="hint">{t('noPassword')}</p>
    </section>
  );
}
