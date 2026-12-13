'use client';
import type { ReactNode } from 'react';
import { useFragmentToken } from './useFragmentToken';

export default function AdminEmailConfirmation({ children, requireAuthenticator }: { children: ReactNode; requireAuthenticator: boolean }) {
  const token = useFragmentToken();
  if (!token) return children;
  return <ConfirmAdminSignIn token={token} requireAuthenticator={requireAuthenticator} />;
}

export function ConfirmAdminSignIn({ token, requireAuthenticator }: { token: string; requireAuthenticator: boolean }) {
  return <form className={requireAuthenticator ? 'photo-form' : undefined} action="/auth/verify" method="post">
    <input type="hidden" name="token" value={token}/>
    {requireAuthenticator && <label>Six-digit code from your authenticator app
      <input name="authenticatorCode" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required />
    </label>}
    <button className="primary-button">Confirm sign-in</button>
  </form>;
}
