'use client';
import { useEffect, useState } from 'react';

/**
 * An image the browser cannot fetch by itself (it needs a sign-in header, or lives on the API's address, which the page's image
 * policy does not list) is fetched here and shown from a temporary local address. Null while loading, or if there is none.
 */
export function useBlobUrl(
  load: (() => Promise<Blob | null>) | null,
  key: string | number | boolean,
) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!load) {
      setUrl(null);
      return;
    }
    let live = true;
    let made: string | null = null;
    load()
      .then((b) => {
        if (!live || !b) return;
        made = URL.createObjectURL(b);
        setUrl(made);
      })
      .catch(() => live && setUrl(null));
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, Boolean(load)]);
  return url;
}
