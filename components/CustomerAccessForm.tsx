'use client';
export default function CustomerAccessForm({ purpose, label }: { purpose: 'register' | 'login' | 'recover'; label: string }) {
  return <form action="/account/request" method="post" className="photo-form" onSubmit={event => {
    // The address stays in this tab, never in URLs or a shared browser cookie.
    // This is convenience state only; the server rechecks all request limits.
    try {
      const id = crypto.randomUUID();
      const form = event.currentTarget;
      (form.elements.namedItem('requestId') as HTMLInputElement).value = id;
      sessionStorage.setItem(`timurs-email-request:${id}`, JSON.stringify({ email: (form.elements.namedItem('email') as HTMLInputElement).value, purpose, expiresAt: Date.now() + 2 * 3600_000 }));
    } catch { /* Without browser storage the page still offers manual request links. */ }
  }}>
    <input type="hidden" name="purpose" value={purpose}/>
    <input type="hidden" name="requestId"/>
    <label>Email address<input type="email" name="email" autoComplete="email" required maxLength={254}/></label>
    <button className="primary-button">{label}</button>
  </form>;
}
