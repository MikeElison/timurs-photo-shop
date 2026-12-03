'use client';
import { useEffect, useState } from 'react';

type RequestContext = { email: string; purpose: 'register' | 'login' | 'recover' };
export default function EmailRetry({ requestId, initialWait, retryAt }: { requestId?: string; initialWait: number; retryAt?: number }) {
  const [remaining, setRemaining] = useState(initialWait);
  const [context, setContext] = useState<RequestContext>();
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (initialWait <= 0) return;
    const deadline = Date.now() + initialWait * 1000;
    const timer = setInterval(() => {
      const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setRemaining(seconds);
      if (seconds === 0) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [initialWait]);
  useEffect(() => {
    if (!requestId) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem(`timurs-email-request:${requestId}`) ?? 'null');
      if (saved && typeof saved.email === 'string' && saved.email.length <= 254 && ['register', 'login', 'recover'].includes(saved.purpose) && typeof saved.expiresAt === 'number' && saved.expiresAt > Date.now()) setContext(saved);
      else sessionStorage.removeItem(`timurs-email-request:${requestId}`);
    } catch { /* Manual links below remain available when storage is disabled. */ }
  }, [requestId]);
  const wait = remaining >= 60 ? `${Math.floor(remaining / 60)}m ${remaining % 60}s` : `${remaining} seconds`;
  return <div>
    <p role="status">{remaining > 0 ? 'Please wait before requesting another link.' : 'You can request a fresh link now.'}</p>
    {retryAt && remaining > 0 && <p>You can try again at <time dateTime={new Date(retryAt).toISOString()}>{new Date(retryAt).toISOString().slice(11, 19)} UTC</time>.</p>}
    {context && <form action="/account/request" method="post" onSubmit={() => setPending(true)}>
      <p>Request another link for {context.email}.</p>
      <input type="hidden" name="email" value={context.email}/><input type="hidden" name="purpose" value={context.purpose}/><input type="hidden" name="requestId" value={requestId}/>
      <button className="primary-button" disabled={remaining > 0 || pending}>{pending ? 'Requesting…' : remaining > 0 ? `Request another link in ${wait}` : 'Request another link'}</button>
    </form>}
    {!context && remaining > 0 && <p>Another request is available in {wait}.</p>}
  </div>;
}
