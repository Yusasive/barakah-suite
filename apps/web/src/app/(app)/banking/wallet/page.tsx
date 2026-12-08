import { IntegrationPlaceholder } from '@/components/integration-placeholder';

export default function WalletPage() {
  return (
    <IntegrationPlaceholder
      feature="the business wallet"
      meanwhile={{
        text: 'Meanwhile, your bank and cash balances are in Cash and bank.',
        href: '/banking/accounts',
        label: 'Open Cash and bank',
      }}
      title="Wallet"
      description="A wallet to hold, receive and send money from inside Barakah Suite will be available here once it is connected."
    />
  );
}
