import { buttonClass, Icon } from '@barakah/ui';
import Link from 'next/link';
import { DashboardMockup } from '@/components/dashboard-mockup';

import { APP_URL } from '@/lib/config';

const PILLARS = [
  {
    category: 'Daily Operations',
    image: '/images/feature-accounting.jpg',
    imageAlt: 'Automated accounting and ledger system',
    icon: 'receipt',
    title: 'Run your business',
    text: 'Invoices, bills, stock, payments and bank reconciliation in one place. A sale posts to your books as you make it, so nothing is typed twice.',
  },
  {
    category: 'Credibility & Capital',
    image: '/images/feature-credibility.jpg',
    imageAlt: 'Financial credibility reports and analytics',
    icon: 'shield-check',
    title: 'Build financial credibility',
    text: 'Clean, current records are a by-product of doing your work. They show a lender, a partner or a buyer how your business really performs.',
  },
  {
    category: 'Halal Financial Layer',
    image: '/images/feature-ethical-finance.jpg',
    imageAlt: 'Islamic ethical finance and halal ecosystem',
    icon: 'moon',
    title: 'Access ethical finance',
    text: 'Zakah, donations and halal financing sit beside your accounts, so doing the right thing with your money is part of the same routine.',
  },
];

const STEPS = [
  {
    number: '01',
    icon: 'sparkles',
    title: 'Start free',
    text: 'Create your business and try it for 14 days. No payment details needed to begin.',
    tag: '2-min quick setup',
  },
  {
    number: '02',
    icon: 'receipt',
    title: 'Record as you trade',
    text: 'Raise invoices, take payments, record bills. Your books, receivables and reports follow automatically.',
    tag: 'Auto-posting journals',
  },
  {
    number: '03',
    icon: 'shield-check',
    title: 'Stay in control',
    text: 'Choose who can do what, and have bigger payments approved by a second person.',
    tag: 'Maker-checker approval',
  },
  {
    number: '04',
    icon: 'trending-up',
    title: 'Use your records',
    text: 'Share clean statements and reports when you need to show how your business is doing.',
    tag: 'Finance & partner ready',
  },
];

const METRICS = [
  { value: '100%', label: 'Ethical & Non-Interest' },
  { value: 'Real-Time', label: 'Bookkeeping & Ledgers' },
  { value: 'Bank-Grade', label: 'Tenant Data Isolation' },
  { value: '14 Days', label: 'Free Trial With No Card' },
];

const AUDIENCES = [
  {
    badge: 'For MSMEs',
    title: 'Growing Businesses',
    text: 'Modern operational tools tailored for Nigerian merchants, contractors, and service providers.',
    points: [
      'POS quick sales & branded invoices',
      'Bank statement reconciliation',
      'Inventory tracking & delivery waybills',
    ],
  },
  {
    badge: 'For Financial Institutions',
    title: 'Lenders & Partners',
    text: 'Verified financial visibility that drastically reduces credit assessment overhead.',
    points: [
      'Standardized P&L and Balance Sheets',
      'Immutable audit trails of transactions',
      'Pre-vetted MSME performance pipelines',
    ],
  },
  {
    badge: 'For Development Programs',
    title: 'Agencies & Ecosystems',
    text: 'Scalable digitisation infrastructure for economic inclusion and grant tracking.',
    points: [
      'Multi-tenant enterprise governance',
      'Automated Zakah & charitable funds',
      'Transparent disbursement verification',
    ],
  },
];

export default function Home() {
  return (
    <>
      {/* Centered Hero Section */}
      <section className="hero">
        <div className="wrap">
          <div className="hero-centered">
            <span className="hero-eyebrow">
              <span className="eyebrow-dot" aria-hidden="true" />
              Business Operating System · Shariah-Aligned
            </span>
            <h1>
              You don&apos;t need more tools. You need <em>one system.</em>
            </h1>
            <p className="hero-lead">
              Barakah Suite unifies accounting, sales, inventory, and workforce management in one
              ethical platform — built for real African businesses to build financial credibility.
            </p>
            <div className="cta">
              <a className={buttonClass('accent')} href={`${APP_URL}/signup`}>
                Start your free trial
              </a>
              <Link className={buttonClass('light')} href="/contact">
                Ask for a demo
              </Link>
            </div>
            <div className="hero-perks">
              <span className="hero-perk-item">
                <Icon name="check" size="sm" />
                14-day free trial
              </span>
              <span className="hero-perk-item">
                <Icon name="check" size="sm" />
                No credit card required
              </span>
              <span className="hero-perk-item">
                <Icon name="check" size="sm" />
                Setup in 2 minutes
              </span>
            </div>
          </div>

          {/* Centered Elevated Showcase */}
          {/* A picture of the product with sample data, not content: hidden from screen readers and out of the tab order (inert), so the
              table inside it that scrolls sideways on a phone is not a keyboard trap, and its <main> is not a second page landmark. */}
          <div className="hero-showcase" aria-hidden="true" inert>
            <DashboardMockup />
          </div>
        </div>
      </section>

      {/* Trust & Highlights Bar */}
      <section className="trust-bar" aria-label="Key highlights">
        <div className="wrap">
          <div className="trust-grid">
            {METRICS.map((m) => (
              <div className="trust-metric" key={m.label}>
                <span className="metric-val">{m.value}</span>
                <span className="metric-lbl">{m.label}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Three Pillars Section */}
      <section className="section">
        <div className="wrap">
          <div style={{ textAlign: 'center', maxWidth: 720, margin: '0 auto var(--s-6)' }}>
            <h2>One system for the day-to-day and the bigger picture</h2>
          </div>
          <div className="grid">
            {PILLARS.map((p) => (
              <article className="pillar-card" key={p.title}>
                <div className="pillar-thumb">
                  <img src={p.image} alt={p.imageAlt} width={400} height={220} loading="lazy" />
                </div>
                <div className="pillar-body">
                  <span className="pillar-category">{p.category}</span>
                  <h3>{p.title}</h3>
                  <p>{p.text}</p>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* Redesigned How It Works Section */}
      <section className="section tint">
        <div className="wrap">
          <div style={{ textAlign: 'center', maxWidth: 720, margin: '0 auto' }}>
            <span className="section-kicker">Simple 4-Step Process</span>
            <h2>How it works</h2>
          </div>

          <div className="steps-container">
            <div className="steps-track" aria-hidden="true" />
            <ol className="steps-list">
              {STEPS.map((s) => (
                <li className="step-card" key={s.number}>
                  <div className="step-card-header">
                    <span className="step-number">{s.number}</span>
                    <span className="step-icon-badge">
                      <Icon name={s.icon} size="sm" />
                    </span>
                  </div>
                  <h3>{s.title}</h3>
                  <p>{s.text}</p>
                  <span className="step-footer-tag">
                    <Icon name="circle-check" size="sm" />
                    <span>{s.tag}</span>
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      {/* Stakeholders Section */}
      <section className="section">
        <div className="wrap">
          <h2>Tailored for your business ecosystem</h2>
          <div className="audience-grid">
            {AUDIENCES.map((a) => (
              <div className="audience-card" key={a.title}>
                <span className="audience-badge">{a.badge}</span>
                <h3>{a.title}</h3>
                <p>{a.text}</p>
                <ul className="audience-list">
                  {a.points.map((pt) => (
                    <li key={pt}>
                      <Icon name="circle-check" size="sm" />
                      <span>{pt}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Conversion Banner Section */}
      <section className="section">
        <div className="wrap">
          <div className="cta-banner">
            <h2>Ready to bring better financial opportunities to your business?</h2>
            <p>Get started with Barakah Suite in under two minutes. No credit card required.</p>
            <div className="cta-buttons">
              <a className={buttonClass('accent')} href={`${APP_URL}/signup`}>
                Start your free trial
              </a>
              <Link className={buttonClass('light')} href="/pricing">
                See pricing
              </Link>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
