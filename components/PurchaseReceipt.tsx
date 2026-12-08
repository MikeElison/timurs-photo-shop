import Link from 'next/link';

export type PurchaseReceiptData = {
  id: string;
  photo_title: string;
  licence: string;
  licence_terms: string;
  amount: number;
  currency: string;
  can_download: boolean;
};

export default function PurchaseReceipt({ order, token }: { order: PurchaseReceiptData; token: string }) {
  return <section className="intro">
    <p className="eyebrow">PRIVATE TEST PURCHASE</p>
    <h1>{order.photo_title}</h1>
    <p>Order {order.id}</p>
    <p>{order.licence} licence · {(order.amount / 100).toFixed(2)} {order.currency}</p>
    <details className="licence-preview"><summary>View purchased licence</summary><p className="licence-terms">{order.licence_terms}</p></details>
    {order.can_download ? <><form action="/purchases/download" method="post">
      <input type="hidden" name="token" value={token}/>
      <button className="primary-button">Download original</button>
    </form>
    <p>Each download creates a fresh five-minute link. Keep your purchase-access email private.</p></> : <p>This test download has been retired.</p>}
    <p><Link href="/purchases/recover">Request a fresh purchase-access email</Link> · <Link href="/account/sign-in">Create an account (optional)</Link></p>
  </section>;
}
