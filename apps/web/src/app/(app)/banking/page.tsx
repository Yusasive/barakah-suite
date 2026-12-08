import { redirect } from 'next/navigation';

export default function BankingHome() {
  redirect('/banking/accounts');
}
