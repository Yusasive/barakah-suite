import { IntegrationPlaceholder } from '@/components/integration-placeholder';

export default function VirtualBankAccountRecordsPage() {
  return (
    <IntegrationPlaceholder
      feature="virtual bank accounts"
      meanwhile={{
        text: 'Meanwhile, import your bank statements and match them in Banking.',
        href: '/accounting/banking',
        label: 'Open Banking',
      }}
      title="Virtual account records"
      description="Virtual bank account records will be available here after the integration is connected in Settings."
    />
  );
}
