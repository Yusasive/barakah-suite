import { describe, expect, it } from 'vitest';
import { renderEmailHtml } from './email-html.js';

describe('renderEmailHtml', () => {
  it('turns a link on its own line into a button and escapes the text', () => {
    const html = renderEmailHtml({
      kind: 'invitation',
      subject: 'You are invited to <Acme> & Co',
      text: 'Hello <b>there</b>\n\nAccept here:\nhttps://app.example.com/accept-invitation?token=abc&x=1\n\nExpires in 7 days.',
    });
    expect(html).toContain('Accept the invitation');
    expect(html).toContain('href="https://app.example.com/accept-invitation?token=abc&amp;x=1"');
    expect(html).toContain('&lt;b&gt;there&lt;/b&gt;');
    expect(html).toContain('&lt;Acme&gt; &amp; Co');
    expect(html).not.toContain('<b>there</b>');
  });
  it('handles a "Label: link" line', () => {
    const html = renderEmailHtml({
      kind: 'notification',
      subject: 'Approved',
      text: 'Bill approved\n\nOpen it: https://app.example.com/bills/1',
    });
    expect(html).toContain('Open it');
  });
});
