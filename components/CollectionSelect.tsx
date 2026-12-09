'use client';

import { useEffect, useRef, type ReactNode } from 'react';

export default function CollectionSelect({ name, label, value = '', children }: {
  name: string; label: string; value?: string; children: ReactNode;
}) {
  const select = useRef<HTMLSelectElement>(null);
  const keepFocus = useRef(false);

  useEffect(() => {
    // Keep the field in sync after clearing filters or using Back and Forward.
    const field = select.current;
    if (!field) return;
    field.value = value;
    if (!keepFocus.current) return;
    keepFocus.current = false;
    const restore = requestAnimationFrame(() => {
      if (document.activeElement === document.body) field.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(restore);
  }, [value]);

  return <label>{label}<select ref={select} name={name} defaultValue={value} onChange={event => {
    keepFocus.current = document.activeElement === event.currentTarget;
    event.currentTarget.form?.requestSubmit();
  }}>
    {children}
  </select></label>;
}
