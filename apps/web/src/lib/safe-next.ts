/** Only paths inside this app: a login link must never send someone on to another site. */
export function safeNext(n: string | null | undefined): string {
  if (!n || !n.startsWith('/') || n.startsWith('//') || n.startsWith('/\\') || /[\r\n]/.test(n))
    return '/dashboard';
  return n;
}
