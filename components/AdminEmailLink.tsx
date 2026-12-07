'use client';
import { useEffect, useState } from 'react';

export default function AdminEmailLink() {
  const [attention, setAttention] = useState(0);
  useEffect(() => {
    let controller: AbortController | undefined;
    function update() {
      if (document.visibilityState !== 'visible' || controller) return;
      controller = new AbortController();
      const request = controller;
      void fetch('/admin/mail/status', { cache: 'no-store', signal: request.signal, redirect: 'error' })
        .then(response => response.ok ? response.json() : null)
        .then(result => {
          if (!request.signal.aborted && Number.isInteger(result?.attention)) setAttention(result.attention);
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
  </span></a>;
}
