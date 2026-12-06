'use client';
import { ErrorScreen } from '@barakah/ui';

/** Shown in place of a screen that crashed while rendering; the crash is reported automatically (OPS-02). */
export default function RouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <ErrorScreen
      error={error}
      reset={reset}
      homeHref="/dashboard"
      homeLabel="Go to the dashboard"
    />
  );
}
