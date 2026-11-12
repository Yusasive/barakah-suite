import { useEffect, useState } from 'react';

/** False until the page's scripts have taken over. Until then a form's own submit would be handled by the browser, not by the app. */
export function useHydrated(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return ready;
}
