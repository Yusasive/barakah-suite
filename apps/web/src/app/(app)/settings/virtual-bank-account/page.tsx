import { IntegrationPlaceholder } from '@/components/integration-placeholder';

export default function VirtualBankAccountSettingsPage() {
  return (
    <IntegrationPlaceholder
      feature="virtual bank accounts"
      meanwhile={{
        text: 'Meanwhile, import your bank statements and match them in Banking.',
        href: '/accounting/banking',
        label: 'Open Banking',
      }}
      title="Virtual bank account"
      description="Connect your virtual bank account engine and manage its settings here when the integration is available."
    />
  );
}
