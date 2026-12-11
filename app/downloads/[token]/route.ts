import { readOriginal } from '../../../lib/photo-storage';
import { downloadEntitlement } from '../../../lib/orders';
import { isShopRuntime, isStagingRuntime, shopHeaders } from '../../../lib/security';
import { isPhotoId } from '../../../lib/catalog-validation';
import { rawFormat } from '../../../lib/photo-metadata';
export const dynamic='force-dynamic';
export async function GET(request:Request,{params}:{params:Promise<{token:string}>}){
  if(!isShopRuntime())return new Response(null,{status:404});
  if (isStagingRuntime() && !shopHeaders(request.headers)) return new Response(null, { status: 404 });
  const order=await downloadEntitlement((await params).token);
  if(!order || !isPhotoId(order.photo_id))return new Response(null,{status:404});
  try{
    const original=await readOriginal(order.photo_id, order.storage);
    const png=original.type==='image/png';
    const raw = rawFormat('.' + order.original_format);
    return new Response(original.body,{headers:{'Content-Type':raw?'application/octet-stream':png?'image/png':'image/jpeg',...(original.size===undefined?{}:{'Content-Length':String(original.size)}),'Content-Disposition':`attachment; filename="timurs-${order.id}.${raw ?? (png?'png':'jpg')}"`,'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}});
  }catch{return new Response('Original unavailable. Contact the seller.',{status:404});}
}
