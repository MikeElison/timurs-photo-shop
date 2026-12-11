import 'server-only';
import { adminSearch } from './admin-search';
import { buyerLabelFilter, type BuyerLabel } from './buyer-labels';
import { isPhotoId } from './catalog-validation';
import { db } from './db';
import type { paymentIssues } from './payment-recovery';
import type { Currency } from './photos';

export type AdminOrder = {
  id: string; email: string; photo_title: string; photo_collection: string | null;
  licence: 'personal' | 'commercial'; licence_terms: string; amount: number; currency: Currency;
  status: 'pending' | 'checkout_failed' | 'paid' | 'expired'; buyer_label: BuyerLabel | null;
  payment_issue: keyof typeof paymentIssues | null; payment_checked_at: Date | null;
  has_checkout: boolean; has_candidate: boolean; checkout_rejected: boolean; created_at: Date; paid_at: Date | null;
  sort_time: string;
};

export function orderFilters(params: { q?: unknown; filter?: unknown; buyer?: unknown }) {
  const q = adminSearch(params.q);
  const buyer = buyerLabelFilter(params.buyer);
  return { ...(q ? { q } : {}), ...(params.filter === 'attention' ? { filter: 'attention' } : {}), ...(buyer ? { buyer } : {}) };
}

export async function listAdminOrders(filters: ReturnType<typeof orderFilters>, options: {
  limit: number; offset?: number; after?: Pick<AdminOrder, 'sort_time' | 'id'>;
}) {
  const query = filters.q?.toLowerCase() ?? '';
  const selectedOrder = isPhotoId(query) ? query : null;
  const result = await db.query<AdminOrder>(`SELECT id,email,photo_title,photo_collection,licence,licence_terms,amount,currency,
    status,created_at,created_at::text AS sort_time,paid_at,payment_issue,payment_checked_at,buyer_label,checkout_rejected,
    stripe_session_id IS NOT NULL AS has_checkout,payment_candidate_session_id IS NOT NULL AS has_candidate
    FROM orders WHERE archived_at IS NULL AND (NOT $3::boolean OR payment_issue IS NOT NULL)
    AND ($4::text = '' OR id=$5::uuid OR email=$4) AND ($6::text IS NULL OR (status='paid' AND buyer_label=$6))
    AND ($7::timestamptz IS NULL OR created_at < $7 OR (created_at=$7 AND id>$8::uuid))
    ORDER BY created_at DESC,id LIMIT $1 OFFSET $2`, [
    options.limit, options.offset ?? 0, filters.filter === 'attention', query, selectedOrder, filters.buyer ?? null,
    options.after?.sort_time ?? null, options.after?.id ?? null,
  ]);
  return result.rows;
}

export function orderStatus(order: AdminOrder) {
  if (order.status === 'paid') return order.payment_issue === 'photo_retired' ? 'Paid · file retired' : 'Paid';
  if (order.status === 'expired') return order.checkout_rejected ? 'Checkout declined' : 'Checkout expired';
  if (order.has_candidate && !order.payment_issue) return 'Checking Stripe session';
  if (order.payment_issue) return 'Needs attention';
  return order.payment_checked_at ? 'Checkout open' : 'Awaiting payment check';
}
