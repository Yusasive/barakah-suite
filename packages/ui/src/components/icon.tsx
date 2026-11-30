import { ICONS } from '../icons';

/** A Lucide icon by name. The markup comes from a fixed table in the source, never from user input. */
export function Icon({
  name,
  size,
  className,
}: {
  name: string;
  size?: 'sm' | 'lg';
  className?: string;
}) {
  const cls = ['ico', size === 'sm' ? 'ico-sm' : size === 'lg' ? 'ico-lg' : '', className]
    .filter(Boolean)
    .join(' ');
  return (
    <svg
      className={cls}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      dangerouslySetInnerHTML={{ __html: ICONS[name] ?? '' }}
    />
  );
}

/** The Barakah mark (Visual Guidelines v1.2 Gradient Fusion). */
export function LogoMark({ id = 'm' }: { id?: string }) {
  return (
    <svg className="logo-mark" viewBox="0 0 1545 1545" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={`g${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#12bd3b" />
          <stop offset="0.52" stopColor="#1c8b47" />
          <stop offset="1" stopColor="#185435" />
        </linearGradient>
      </defs>
      <rect width="1545" height="1545" rx="310" fill={`url(#g${id})`} />
      <path
        fill="#ffffff"
        d="M375 407H990A183.5 183.5 0 0 1 990 774H608ZM375 774H990A183.5 183.5 0 0 1 990 1141H608Z"
      />
    </svg>
  );
}
