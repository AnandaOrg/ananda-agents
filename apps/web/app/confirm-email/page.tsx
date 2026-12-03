'use client';
import { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { CheckCircle, ClockCountdown } from '@phosphor-icons/react';
import { post, ApiError } from '../../lib/api';
import { AuthFrame } from '../../components/AuthFrame';
import { Spinner } from '../../components/ui';

export default function ConfirmEmailPage() {
  return (
    <Suspense>
      <Confirm />
    </Suspense>
  );
}

/** Opened from the link sent to a new sign-in e-mail: the change happens here. */
function Confirm() {
  const t = useTranslations('confirmEmail');
  const params = useSearchParams();
  const [state, setState] = useState<{ email: string } | { problem: string } | null>(null);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    post<{ email: string }>('/me/email/confirm', { token: params.get('token') ?? '' }).then(
      (r) => setState({ email: r.email }),
      (e) => setState({ problem: e instanceof ApiError ? e.code : 'error' }),
    );
  }, [params]);

  if (!state)
    return (
      <AuthFrame title={t('checking')}>
        <span className="row-flex muted" style={{ justifyContent: 'center' }} role="status">
          <Spinner /> {t('checking')}
        </span>
      </AuthFrame>
    );
  if ('email' in state)
    return (
      <AuthFrame title={t('doneTitle')} sub={t('doneText', { email: state.email })}>
        <span className="row-flex good" style={{ justifyContent: 'center' }}>
          <CheckCircle size={24} />
        </span>
        <Link className="btn btn-primary btn-block btn-lg" href="/settings#profile">{t('toSettings')}</Link>
      </AuthFrame>
    );
  return (
    <AuthFrame title={state.problem === 'link_expired' ? t('expiredTitle') : state.problem === 'email_taken' ? t('takenTitle') : t('badTitle')} sub={t('badText')}>
      <span className="row-flex muted" style={{ justifyContent: 'center' }}>
        <ClockCountdown size={20} />
      </span>
      <Link className="btn btn-primary btn-block btn-lg" href="/settings#profile">{t('toSettings')}</Link>
    </AuthFrame>
  );
}
