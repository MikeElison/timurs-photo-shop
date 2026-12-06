'use client';
import type { ReactNode } from 'react';
import { useFragmentToken } from './useFragmentToken';

export default function AdminEmailConfirmation({ children }: { children: ReactNode }) {
  const token = useFragmentToken();
  if (!token) return children;
  return <form action="/auth/verify" method="post">
    <input type="hidden" name="token" value={token}/>
    <button className="primary-button">Confirm sign-in</button>
  </form>;
}
