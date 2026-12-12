'use client';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

export default function NavigationContext({ shop, administration }: { shop: ReactNode; administration: ReactNode }) {
  const pathname = usePathname();
  return pathname === '/admin' || pathname?.startsWith('/admin/') ? administration : shop;
}
