'use client';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { apiFile } from '@/lib/api';
import { useSession } from '@/lib/session';

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

export function useAvatarUrl(path: string | null, version: number | null): string | null {
  const q = useQuery({
    queryKey: ['avatar', path, version],
    queryFn: async () => (await apiFile(path!)).blob,
    enabled: path !== null && version !== null,
    staleTime: Infinity,
    gcTime: 10 * 60_000,
    retry: false,
  });
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!q.data) return setUrl(null);
    const made = URL.createObjectURL(q.data);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [q.data]);
  return url;
}

export function Avatar({
  name,
  src,
  className,
}: {
  name: string;
  src: string | null;
  className?: string;
}) {
  return (
    <span
      className={['avatar', src ? 'has-photo' : '', className].filter(Boolean).join(' ')}
      aria-hidden="true"
    >
      {src ? <img src={src} alt="" /> : initials(name)}
    </span>
  );
}

export function MyAvatar({ className }: { className?: string }) {
  const { state } = useSession();
  const me = state.status === 'ready' ? state.me : null;
  const src = useAvatarUrl(me?.hasAvatar ? '/me/avatar' : null, me?.avatarVersion ?? null);
  return <Avatar name={me?.name ?? ''} src={src} className={className} />;
}

export function MemberAvatar({
  userId,
  name,
  version,
  className,
}: {
  userId: string;
  name: string;
  version: number | null;
  className?: string;
}) {
  const src = useAvatarUrl(version === null ? null : `/org/users/${userId}/avatar`, version);
  return <Avatar name={name} src={src} className={className} />;
}
