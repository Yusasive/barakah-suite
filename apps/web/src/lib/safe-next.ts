export function safeNext(n: string | null | undefined): string {
  if (!n || !n.startsWith('/') || n.startsWith('//') || n.startsWith('/\\') || /[\r\n]/.test(n))
    return '/dashboard';
  return n;
}
