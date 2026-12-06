import Link from 'next/link';

export default function AdminNavigation({ signedIn }: { signedIn: boolean }) {
  return <nav className="site-navigation" aria-label="Administration">{signedIn ? <>
    <Link href="/admin">Your collection</Link><Link href="/admin/photos/new">Add a new photo</Link><Link href="/admin/orders">Orders</Link><Link href="/admin/mail">Email outbox</Link><form action="/auth/logout" method="post"><button className="text-button">Sign out of administration</button></form>
  </> : <><Link href="/">The collection ↗</Link><Link href="/admin/sign-in">Sign in to administration</Link></>}</nav>;
}
