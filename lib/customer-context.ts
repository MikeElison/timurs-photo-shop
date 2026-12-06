import { cache } from 'react';
import { cookies } from 'next/headers';
import { CUSTOMER_COOKIE, customerIdentity } from './customers';
import { isLocalRuntime } from './security';

// React cache only deduplicates within a server render, never across buyers.
export const currentCustomer = cache(async () => {
  if (!isLocalRuntime()) return undefined;
  return customerIdentity((await cookies()).get(CUSTOMER_COOKIE)?.value);
});
