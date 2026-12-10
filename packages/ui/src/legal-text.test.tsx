import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LegalText, parseLegalInline, parseLegalText } from './legal-text';

describe('legal text format', () => {
  it('reads headings with anchors, lists and paragraphs', () => {
    const blocks = parseLegalText(
      '## 2. Access {#financial-records}\n\nIt covers:\n- your ledger;\n- payroll.\n\nLine one\nline two.',
    );
    expect(blocks).toEqual([
      { kind: 'heading', id: 'financial-records', text: [{ text: '2. Access' }] },
      { kind: 'paragraph', text: [{ text: 'It covers:' }] },
      { kind: 'list', items: [[{ text: 'your ledger;' }], [{ text: 'payroll.' }]] },
      { kind: 'paragraph', text: [{ text: 'Line one line two.' }] },
    ]);
  });

  it('keeps bold and safe links, and drops links that could run code', () => {
    expect(parseLegalInline('Read **this** or [mail](mailto:a@b.co) or [x](/contact)')).toEqual([
      { text: 'Read ' },
      { text: 'this', bold: true },
      { text: ' or ' },
      { text: 'mail', href: 'mailto:a@b.co' },
      { text: ' or ' },
      { text: 'x', href: '/contact' },
    ]);
    expect(parseLegalInline('[click](javascript:alert(1))')[0]).toEqual({ text: 'click' });
    expect(parseLegalInline('[x](//evil.test)')[0]).toEqual({ text: 'x' });
  });

  it('never turns the text into HTML', () => {
    const { container } = render(
      <LegalText body={'<img src=x onerror=alert(1)>\n\n## <b>Hi</b>'} />,
    );
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('b')).toBeNull();
    expect(container.textContent).toContain('<img src=x onerror=alert(1)>');
  });
});
