'use client';
import { useEffect, useState } from 'react';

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
