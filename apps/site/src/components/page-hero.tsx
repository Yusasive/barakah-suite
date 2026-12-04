import type { ReactNode } from 'react';

export function PageHero({
  kicker,
  title,
  lead,
  art,
  children,
}: {
  kicker: string;
  title: ReactNode;
  lead: string;
  art?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="page-hero">
      <div className="wrap page-hero-grid" data-has-art={art ? 'true' : 'false'}>
        <div className="page-hero-copy">
          <span className="page-hero-kicker">{kicker}</span>
          <h1>{title}</h1>
          <p>{lead}</p>
          {children}
        </div>
        {art && <div className="page-hero-art">{art}</div>}
      </div>
    </section>
  );
}
