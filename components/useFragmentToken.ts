'use client';
import { useEffect, useRef, useState } from 'react';

export function useFragmentToken() {
  const [token, setToken] = useState<string | null>();
  const parsed = useRef(false);
  useEffect(() => {
    function readFragment() {
      const fragment = window.location.hash;
      const value = new URLSearchParams(fragment.slice(1)).get('token');
      if (fragment) window.history.replaceState(null, '', window.location.pathname + window.location.search);
      setToken(value && /^[a-f0-9]{64}$/.test(value) ? value : null);
    }
    // Keep the result when Strict Mode reruns the effect after cleaning the URL.
    if (!parsed.current) {
      parsed.current = true;
      readFragment();
    }
    window.addEventListener('hashchange', readFragment);
    return () => window.removeEventListener('hashchange', readFragment);
  }, []);
  return token;
}
