'use client';
import { Alert, Badge, Button, Card, Icon, PageHead, useToast } from '@barakah/ui';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

/** Pages that exist in the menu before their integration does; their tabs carry a "Soon" tag (WEB-01). */
export const UPCOMING = new Set([
  '/settings/pos',
  '/settings/virtual-bank-account',
  '/settings/virtual-wallets',
  '/banking/pos',
  '/banking/virtual-account',
  '/banking/wallet',
]);

/**
 * An integration that is not built yet: says so plainly, what to use meanwhile, and lets the business ask to be
 * told when it is ready (a low-priority support ticket, so the team also sees which integrations people want).
 */
export function IntegrationPlaceholder({
  title,
  description,
  feature,
  meanwhile,
}: {
  title: string;
  description: string;
  /** a short name used in the request, e.g. "POS integration" */
  feature?: string;
  meanwhile?: { text: string; href: string; label: string };
}) {
  const toast = useToast();
  const key = `barakah.notify.${feature ?? title}`;
  const [asked, setAsked] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    try {
      setAsked(window.localStorage.getItem(key) === '1');
    } catch {
      // storage can be blocked (private browsing, full quota); nothing is remembered then
    }
  }, [key]);

  const notify = async () => {
    setBusy(true);
    try {
      await api('/support/tickets', {
        method: 'POST',
        body: {
          subject: `Tell me when ${feature ?? title} is ready`,
          category: 'technical',
          priority: 'low',
          message: `We would like to use ${feature ?? title}. Please let us know when it is available.`,
        },
      });
      try {
        window.localStorage.setItem(key, '1');
      } catch {
        // storage can be blocked (private browsing, full quota); nothing is remembered then
      }
      setAsked(true);
      toast('Thanks. We will reply in Help & Support when it is ready', 'success');
    } catch (e) {
      toast((e as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHead title={title} actions={<Badge tone="info">Coming soon</Badge>} />
      <Card>
        <div className="card-head">
          <h2>Not available yet</h2>
          <Icon name="clock" />
        </div>
        <p className="muted" style={{ margin: 0 }}>
          {description}
        </p>
        {meanwhile && (
          <Alert tone="info">
            {meanwhile.text}{' '}
            <Link className="link" href={meanwhile.href}>
              {meanwhile.label}
            </Link>
          </Alert>
        )}
        <div className="actions">
          {asked ? (
            <span className="muted small">
              <Icon name="check" size="sm" /> You asked to be told. We will reply in Help &amp;
              Support.
            </span>
          ) : (
            <Button variant="secondary" allowReadOnly loading={busy} onClick={() => void notify()}>
              <Icon name="bell" size="sm" />
              Tell me when it&rsquo;s ready
            </Button>
          )}
        </div>
      </Card>
    </>
  );
}
