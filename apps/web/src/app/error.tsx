'use client';
import { ErrorScreen } from '@barakah/ui';
import { useTranslations } from 'next-intl';

/** Shown in place of a screen that crashed while rendering; the crash is reported automatically (OPS-02). */
export default function RouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations('errorScreen');
  return (
    <ErrorScreen
      error={error}
      reset={reset}
      homeHref="/dashboard"
      homeLabel={t('home')}
      text={{
        title: t('title'),
        body: t('text'),
        reference: (digest) => t('reference', { digest }),
        retry: t('retry'),
      }}
    />
  );
}
