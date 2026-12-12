'use client';
import { useEffect, useState } from 'react';

export default function AdminEmailLink() {
  const [{ attention, workerAttention }, setStatus] = useState({ attention: 0, workerAttention: false });
  useEffect(() => {
    let controller: AbortController | undefined;
    function update() {
      if (document.visibilityState !== 'visible' || controller) return;
      controller = new AbortController();
      const request = controller;
      void fetch('/admin/mail/status', { cache: 'no-store', signal: request.signal, redirect: 'error' })
        .then(response => response.ok ? response.json() : null)
        .then(result => {
          if (!request.signal.aborted && Number.isInteger(result?.attention)) {
            setStatus({ attention: result.attention, workerAttention: result.workerAttention === true });
          }
        })
        .catch(() => {})
        .finally(() => { if (controller === request) controller = undefined; });
    }
    update();
    const interval = window.setInterval(update, 15000);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', update);
      controller?.abort();
    };
  }, []);
  return <a href="/admin/mail">Email outbox<span role="status">
    {attention > 0 && <span className="mail-warning-badge">{attention} {attention === 1 ? 'email needs' : 'emails need'} attention</span>}
    {workerAttention && <span className="mail-warning-badge">Worker needs attention</span>}
  </span></a>;
}
