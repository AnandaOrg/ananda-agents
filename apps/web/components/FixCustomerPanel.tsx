'use client';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Warning } from '@phosphor-icons/react';
import { put } from '../lib/api';
import { keys, useCustomer, useErrorText } from '../lib/hooks';
import { Panel, Spinner } from './ui';
import { useToast } from './toast';

/** Fix and send (Royi, Q13): the Admin's reason on top, the customer's details to correct, then it goes for approval again. */
export function FixCustomerPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useCustomer(id);
  if (!q.data) return null;
  return <Form c={q.data} onClose={onClose} />;
}

function Form({ c, onClose }: { c: NonNullable<ReturnType<typeof useCustomer>['data']>; onClose: () => void }) {
  const t = useTranslations('fix');
  const tn = useTranslations('newCustomer');
  const tc = useTranslations('common');
  const qc = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const [contact, setContact] = useState(c.contactName ?? '');
  const [phone, setPhone] = useState(c.phone ?? '');
  const [email, setEmail] = useState(c.email ?? '');
  const [delivery, setDelivery] = useState(c.deliveryAddress ?? '');
  const phoneOk = /^\+?[0-9 ()\-]{6,20}$/.test(phone.trim());
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const ok = !!contact.trim() && phoneOk && emailOk;
  const send = useMutation({
    mutationFn: () => put(`/customers/${c.id}`, { contactName: contact.trim(), phone: phone.trim(), email: email.trim(), deliveryAddress: delivery.trim() || null }),
    onSuccess: () => {
      for (const k of [keys.customers, keys.customer(c.id)]) void qc.invalidateQueries({ queryKey: k });
      toast(t('sent', { name: c.name }));
      onClose();
    },
  });
  return (
    <Panel
      title={t('title')}
      sub={c.name}
      onClose={onClose}
      error={send.error ? errorText(send.error) : undefined}
      footer={
        <>
          <button className="btn" onClick={onClose}>{tc('cancel')}</button>
          <button className="btn btn-primary" disabled={!ok} aria-busy={send.isPending} onClick={() => !send.isPending && send.mutate()}>
            {send.isPending && <Spinner />}
            {t('submit')}
          </button>
        </>
      }
    >
      {c.rejectedReason && (
        <div className="banner banner-warn" style={{ margin: 0 }}>
          <Warning size={18} />
          <span className="grow small">{t('reason', { reason: c.rejectedReason })}</span>
        </div>
      )}
      <label className="field">
        <span className="label">{tn('billing')}</span>
        <textarea className="textarea" style={{ minHeight: 64 }} readOnly value={c.billingAddress} />
      </label>
      <label className="field">
        <span className="label">{tn('delivery')}</span>
        <textarea className="textarea" style={{ minHeight: 64 }} value={delivery} onChange={(e) => setDelivery(e.target.value)} placeholder={tc('sameAsBilling')} />
      </label>
      <label className="field">
        <span className="label">{tn('contact')}</span>
        <input className={`input ${contact.trim() ? '' : 'input-error'}`} value={contact} onChange={(e) => setContact(e.target.value)} />
      </label>
      <label className="field">
        <span className="label">{tn('phone')}</span>
        <input className={`input num ${phoneOk ? '' : 'input-error'}`} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
      </label>
      <label className="field">
        <span className="label">{tn('email')}</span>
        <input className={`input ${emailOk ? '' : 'input-error'}`} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <p className="hint">{t('note')}</p>
    </Panel>
  );
}
