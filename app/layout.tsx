import type { Metadata } from 'next';
import { connection } from 'next/server';
import Link from 'next/link';
import '@fontsource-variable/baskervville';
import '@fontsource-variable/instrument-sans';
import './globals.css';
import './storefront.css';
import MainNavigation from '../components/MainNavigation';
import { isShopRuntime, isStagingRuntime } from '../lib/security';
import { requireStagingAccess } from '../lib/staging-access';
export const metadata: Metadata = { title: 'Timurs — Photography', description: 'Photography shop preview. Stripe test mode only · No real payments.', robots: { index: false, follow: false } };
export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  await requireStagingAccess();
  const shopEnabled = isShopRuntime();
  // The request supplies the CSP nonce for the framework's scripts.
  if (shopEnabled) await connection();
  const staging = isStagingRuntime();
  return <html lang="en"><body><a className="skip-link" href="#main-content">Skip to content</a><div className="notice">{staging ? 'PRIVATE STAGING' : 'LOCAL PROTOTYPE'} · Sample artwork is labelled · Stripe test mode only · No real payments</div><header><Link className="brand" href="/">TIMURS<span>PHOTOGRAPHY</span></Link><MainNavigation shopEnabled={shopEnabled}/></header><main id="main-content" tabIndex={-1}>{children}</main><footer><span>Timurs · Photography shop in progress</span><Link href="/licences">Photo licences</Link>{shopEnabled && <Link href="/purchases/recover">Resend purchase access</Link>}<span>{staging ? 'Private staging' : 'Local development'} · Test payments only.</span></footer></body></html>;
}
