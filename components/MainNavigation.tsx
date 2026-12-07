import Link from 'next/link';
import { currentCustomer } from '../lib/customer-context';
import { currentAdmin } from '../lib/admin-access';
import AdminNavigation from './AdminNavigation';
import NavigationContext from './NavigationContext';

export default async function MainNavigation({ shopEnabled }: { shopEnabled: boolean }) {
  const [customer, admin] = shopEnabled ? await Promise.all([currentCustomer().catch(() => undefined), currentAdmin().catch(() => undefined)]) : [undefined, undefined];
  const shop = <nav className="site-navigation" aria-label="Main navigation"><Link href="/">The collection ↗</Link>
    {shopEnabled && <><Link href="/account">My purchases</Link>
      {customer ? <form action="/account/logout" method="post"><button className="text-button">{customer.kind === 'guest' ? 'End guest access' : 'Sign out'}</button></form> : <Link href="/account/sign-in">Sign in</Link>}
      <Link href="/admin">Admin</Link></>}
  </nav>;
  return shopEnabled ? <NavigationContext shop={shop} administration={<AdminNavigation signedIn={!!admin}/>}/> : shop;
}
