import Link from 'next/link';
import AdminEmailLink from './AdminEmailLink';

export default function AdminNavigation({ signedIn }: { signedIn: boolean }) {
  return <nav className="site-navigation" aria-label="Administration">{signedIn ? <>
    <Link href="/admin">Your collection</Link><Link href="/admin/photos/new">Add a new photo</Link><Link href="/admin/orders">Orders</Link><AdminEmailLink/><form action="/auth/logout" method="post"><button className="text-button">Sign out of administration</button></form>
  </> : <><Link href="/">View shop</Link><Link href="/admin/sign-in">Sign in to administration</Link></>}</nav>;
}
