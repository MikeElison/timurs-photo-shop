import { requireLocalAdmin } from '../../../../../lib/admin-access';
import { isPhotoId } from '../../../../../lib/catalog-validation';
import { db } from '../../../../../lib/db';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  await requireLocalAdmin();
  const { id } = await params;
  if (!isPhotoId(id)) return new Response(null, { status: 404 });
  const { rows } = await db.query('SELECT receipt_pdf,receipt_order_id FROM email_outbox WHERE id=$1', [id]);
  const orderId = rows[0]?.receipt_order_id;
  const pdf = rows[0]?.receipt_pdf;
  if (!pdf || typeof orderId !== 'string' || !isPhotoId(orderId)) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(pdf), { headers: {
    'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="timurs-receipt-${orderId}.pdf"`,
    'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
  } });
}
