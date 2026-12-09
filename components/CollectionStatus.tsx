'use client';

import { useEffect, useRef } from 'react';

export default function CollectionStatus({ value = '' }: { value?: string }) {
  const select = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    // Keep the field in sync after clearing filters or using Back and Forward.
    if (select.current) select.current.value = value;
  }, [value]);

  return <label>Status<select ref={select} name="visibility" defaultValue={value}
    onChange={event => event.currentTarget.form?.requestSubmit()}>
    <option value="">All photos</option>
    <option value="draft">Draft</option>
    <option value="published">Published</option>
  </select></label>;
}
