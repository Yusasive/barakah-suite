import { redirect } from 'next/navigation';

/**
 * Agents are now partners, in three categories (referral, strategic, channel), managed in the Partner Hub, which
 * also has the leaderboard. This address only forwards old links and bookmarks there.
 */
export default function AgentsPage() {
  redirect('/partners');
}
