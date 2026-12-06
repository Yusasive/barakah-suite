import { IntegrationPlaceholder } from '@/components/integration-placeholder';

export default function PosIntegrationPage() {
  return (
    <IntegrationPlaceholder
      feature="POS integration"
      meanwhile={{
        text: 'Meanwhile, record counter sales with Quick sale. They post to your books straight away.',
        href: '/accounting/quick-sale',
        label: 'Open Quick sale',
      }}
      title="POS integration"
      description="Connect and manage POS devices here when the integration is available."
    />
  );
}
