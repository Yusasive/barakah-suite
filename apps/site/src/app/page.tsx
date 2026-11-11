import { buttonClass, Icon } from '@barakah/ui';
import Link from 'next/link';
import { Disclosure } from '@/components/disclosure';
import { APP_URL } from '@/lib/config';

const PILLARS = [
  {
    icon: 'receipt',
    title: 'Run your business',
    text: 'Invoices, bills, stock, payments and bank reconciliation in one place. A sale posts to your books as you make it, so nothing is typed twice.',
  },
  {
    icon: 'shield-check',
    title: 'Build financial credibility',
    text: 'Clean, current records are a by-product of doing your work. They show a lender, a partner or a buyer how your business really performs.',
  },
  {
    icon: 'moon',
    title: 'Access ethical finance',
    text: 'Zakah, donations and halal financing sit beside your accounts, so doing the right thing with your money is part of the same routine.',
  },
];

export default function Home() {
  return (
    <>
      <section className="hero">
        <div className="wrap">
          <h1>
            Run your business. Build <em>financial credibility.</em> Access ethical finance.
          </h1>
          <p>
            Barakah Suite is business software for Nigerian small and medium businesses, with an
            Islamic finance layer built in. Start with a 14-day free trial.
          </p>
          <div className="cta">
            <a className={buttonClass('accent')} href={`${APP_URL}/signup`}>
              Start your free trial
            </a>
            <Link className={buttonClass('light')} href="/contact">
              Ask for a demo
            </Link>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <h2>One system for the day-to-day and the bigger picture</h2>
          <p className="lead">
            Built for how small businesses in Nigeria actually trade: cash, transfers, credit to
            customers and suppliers, and a bank that sends a statement once a month.
          </p>
          <div className="grid">
            {PILLARS.map((p) => (
              <article className="tile" key={p.title}>
                <Icon name={p.icon} size="lg" className="icon" />
                <h3>{p.title}</h3>
                <p>{p.text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="section tint">
        <div className="wrap">
          <h2>How it works</h2>
          <ol className="steps">
            <li>
              <h3>Start free</h3>
              <p>
                Create your business and try it for 14 days. No payment details needed to begin.
              </p>
            </li>
            <li>
              <h3>Record as you trade</h3>
              <p>
                Raise invoices, take payments, record bills. Your books, receivables and reports
                follow automatically.
              </p>
            </li>
            <li>
              <h3>Stay in control</h3>
              <p>Choose who can do what, and have bigger payments approved by a second person.</p>
            </li>
            <li>
              <h3>Use your records</h3>
              <p>
                Share clean statements and reports when you need to show how your business is doing.
              </p>
            </li>
          </ol>
          <Disclosure />
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <h2>See it with your own numbers</h2>
          <p className="lead">Try it free, or ask us to walk you through it.</p>
          <div className="cta" style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            <a className={buttonClass('primary')} href={`${APP_URL}/signup`}>
              Start your free trial
            </a>
            <Link className={buttonClass('secondary')} href="/pricing">
              See pricing
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
