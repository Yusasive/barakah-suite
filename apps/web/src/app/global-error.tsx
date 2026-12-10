'use client';
import '@barakah/ui/styles.css';
import { ErrorScreen } from '@barakah/ui';

/**
 * The last resort, when even the page frame failed. It replaces the whole document (OPS-02), so it is outside the
 * language provider and stays in English.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body>
        <title>Barakah Suite</title>
        <main id="main">
          <ErrorScreen
            error={error}
            reset={reset}
            homeHref="/dashboard"
            homeLabel="Go to the dashboard"
          />
        </main>
      </body>
    </html>
  );
}
