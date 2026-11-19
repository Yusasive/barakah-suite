import { Alert, Card, PageHead } from '@barakah/ui';

export function IntegrationPlaceholder({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <>
      <PageHead title={title} />
      <Card>
        <Alert tone="info">Coming soon</Alert>
        <p className="muted" style={{ marginBlockEnd: 0 }}>
          {description}
        </p>
      </Card>
    </>
  );
}
