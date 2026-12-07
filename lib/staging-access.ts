import 'server-only';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { isStagingRuntime, shopHeaders } from './security';

export async function requireStagingAccess() {
  if (process.env.STAGING_MODE === '1' && (!isStagingRuntime() || !shopHeaders(await headers()))) notFound();
}
