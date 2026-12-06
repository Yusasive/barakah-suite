'use client';
import { Alert } from '@barakah/ui';
import { useEffect, useState } from 'react';
import { SUPPORT_KEY } from '@/lib/api';

/**
 * Where Barakah staff land from the admin console's "Open read-only view" (SEC-06). The token arrives in the URL
 * fragment (never sent to a server or kept in history), is kept for this tab only, then the app opens as the
 * business owner sees it, read-only.
 */
export default function SupportViewPage() {
  const [problem, setProblem] = useState(false);
  useEffect(() => {
    const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
    window.history.replaceState(null, '', window.location.pathname);
    if (!token) {
      setProblem(true);
      return;
    }
    try {
      window.sessionStorage.setItem(SUPPORT_KEY, token);
    } catch {
      setProblem(true);
      return;
    }
    window.location.replace('/dashboard');
  }, []);
  return (
    <main id="main" className="main" style={{ maxInlineSize: 560, marginInline: 'auto' }}>
      {problem ? (
        <Alert tone="danger">
          This support link is not valid. Open the account again from the admin console.
        </Alert>
      ) : (
        <p className="muted">Opening a read-only view of the account…</p>
      )}
    </main>
  );
}
