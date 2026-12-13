import { requireAdmin } from '../../../../lib/admin-access';
import { listAdminOrders, orderFilters, orderStatus, type AdminOrder } from '../../../../lib/admin-orders';
import { buyerLabels } from '../../../../lib/buyer-labels';
import { logAdminAction } from '../../../../lib/admin-audit';

function csvText(value: string) {
  // Quoting protects the CSV structure. The apostrophe also keeps spreadsheet
  // apps from treating user-entered titles or email addresses as formulas.
  const text = /^[\t\r\n]|^\s*[=+@\-＝＋＠－]/u.test(value) ? "'" + value : value;
  return '"' + text.replaceAll('"', '""') + '"';
}

function orderRow(order: AdminOrder) {
  return [
    csvText(order.id), csvText(order.created_at.toISOString()), csvText(order.paid_at?.toISOString() ?? ''),
    csvText(orderStatus(order)), csvText(order.email),
    csvText(order.status === 'paid' ? (order.buyer_label ? buyerLabels[order.buyer_label] : 'Not recorded') : ''),
    csvText(order.photo_title), csvText(order.photo_collection ?? ''), csvText(order.licence),
    (order.amount / 100).toFixed(2), csvText(order.currency),
  ].join(',') + '\r\n';
}

export async function GET(request: Request) {
  const admin = await requireAdmin();
  logAdminAction('order_export_requested', admin);
  const filters = orderFilters(Object.fromEntries(new URL(request.url).searchParams));
  const encoder = new TextEncoder();
  const limit = 200;
  let after: Pick<AdminOrder, 'sort_time' | 'id'> | undefined;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode('\uFEFFOrder reference,Started (UTC),Paid (UTC),Status,Buyer email,Buyer type,Photo title,Collection,Licence,Amount,Currency\r\n'));
    },
    async pull(controller) {
      const rows = await listAdminOrders(filters, { limit, after });
      if (rows.length) {
        controller.enqueue(encoder.encode(rows.map(orderRow).join('')));
        after = rows.at(-1);
      }
      if (rows.length < limit) controller.close();
    },
  });
  return new Response(body, { headers: {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': 'attachment; filename="timurs-test-orders.csv"',
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  } });
}
