import { IntegrationPlaceholder } from '@/components/integration-placeholder';

export default function PosTransactionsPage() {
  return (
    <IntegrationPlaceholder
      feature="POS integration"
      meanwhile={{
        text: 'Meanwhile, sales recorded with Quick sale appear in your sales and receipts.',
        href: '/accounting/quick-sale',
        label: 'Open Quick sale',
      }}
      title="POS transactions"
      description="POS transaction records will be available here after POS devices are connected in Settings."
    />
  );
}
