import { IntegrationPlaceholder } from '@/components/integration-placeholder';

export default function VirtualWalletsSettingsPage() {
  return (
    <IntegrationPlaceholder
      feature="virtual bank wallets"
      meanwhile={{
        text: 'Meanwhile, your bank and cash balances are in Cash and bank.',
        href: '/banking/accounts',
        label: 'Open Cash and bank',
      }}
      title="Virtual bank wallets"
      description="Connect a wallet provider and set up wallets for your business, branches or customers here when the integration is available. Their balances and transactions will show under Banking, Wallet."
    />
  );
}
