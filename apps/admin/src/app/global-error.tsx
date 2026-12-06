'use client';
import '@barakah/ui/styles.css';
import { ErrorScreen } from '@barakah/ui';

/** The last resort, when even the page frame failed. It replaces the whole document (OPS-02). */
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
        <title>Barakah Admin</title>
        <main id="main">
          <ErrorScreen
            error={error}
            reset={reset}
            homeHref="/overview"
            homeLabel="Go to the overview"
          />
        </main>
      </body>
    </html>
  );
}
