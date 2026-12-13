import { smallForm } from '../../../lib/http-form';
import { cookies } from 'next/headers';
import { redeemAdminLogin } from '../../../lib/auth';
import { appOrigin, isShopRuntime, isStagingRuntime, shopHeaders } from '../../../lib/security';
export async function POST(request: Request) {
  if (!isShopRuntime() || !shopHeaders(request.headers,true)) return new Response(null,{status:403});
  if (Number(request.headers.get('content-length') ?? 0) > 4096) return new Response(null,{status:413});
  let form: FormData;
  try { form = await smallForm(request); }
  catch { return new Response(null, { status: 400 }); }
  let token: string | undefined;
  try { token = await redeemAdminLogin(form.get('token'), form.get('authenticatorCode')); }
  catch { return Response.redirect(`${appOrigin()}/admin/sign-in?message=unavailable`, 303); }
  if (!token) return Response.redirect(`${appOrigin()}/admin/sign-in?message=invalid`,303);
  (await cookies()).set('timurs_admin',token,{ httpOnly:true, sameSite:'strict', secure:isStagingRuntime(), path:'/', maxAge:8*3600 });
  return Response.redirect(`${appOrigin()}/admin`,303);
}
