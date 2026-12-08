import { IntegrationPlaceholder } from '@/components/integration-placeholder';

export default function VirtualBankAccountRecordsPage() {
  return (
    <IntegrationPlaceholder
      feature="virtual bank accounts"
      meanwhile={{
        text: 'Meanwhile, import your bank statements and match them in Banking.',
        href: '/banking/accounts',
        label: 'Open Banking',
      }}
      title="Virtual account"
      description="Virtual bank account records will be available here after the integration is connected in Settings."
    />
  );
}
