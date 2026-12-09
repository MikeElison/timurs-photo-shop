'use client';

import { useEffect, useRef, type ReactNode } from 'react';

export default function CollectionSelect({ name, label, value = '', children }: {
  name: string; label: string; value?: string; children: ReactNode;
}) {
  const select = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    // Keep the field in sync after clearing filters or using Back and Forward.
    if (select.current) select.current.value = value;
  }, [value]);

  return <label>{label}<select ref={select} name={name} defaultValue={value}
    onChange={event => event.currentTarget.form?.requestSubmit()}>
    {children}
  </select></label>;
}
