import { notFound } from 'next/navigation';
import { purchaseByToken } from '../../../lib/orders';
import { isLocalRuntime } from '../../../lib/security';
import PurchaseEmailAccess from '../../../components/PurchaseEmailAccess';
import PurchaseReceipt from '../../../components/PurchaseReceipt';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Your test purchase | Timurs', referrer: 'strict-origin' as const };
export default async function PurchaseAccess({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  if (!isLocalRuntime()) notFound();
  const { token } = await searchParams;
  // Older purchase emails still use a query parameter until their original expiry.
  if (token === undefined) return <PurchaseEmailAccess/>;
  const order = await purchaseByToken(token);
  if (!order || !token) notFound();
  return <PurchaseReceipt order={order} token={token}/>;
}
