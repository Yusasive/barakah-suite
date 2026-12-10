// @vitest-environment node
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { middleware } from './middleware';

const visit = (url: string, headers: Record<string, string> = {}) =>
  middleware(new NextRequest(new URL(url), { headers }));

describe('a language carried in from the marketing site', () => {
  it('is saved, and the same page opens without it in the address', () => {
    const res = visit('https://app.x/signup?plan=growth&lang=ha');
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('https://app.x/signup?plan=growth');
    expect(res.headers.get('set-cookie')).toContain('barakah_locale=ha; Path=/; Max-Age=31536000');
  });
  it('returns to the address the visitor used, not the one the server sees behind the proxy', () => {
    const res = visit('http://localhost:3001/login?lang=ha', {
      host: 'localhost:3001',
      'x-forwarded-host': 'barakah-web-ea7i.onrender.com',
      'x-forwarded-proto': 'https',
    });
    expect(res.headers.get('location')).toBe('https://barakah-web-ea7i.onrender.com/login');
  });
  it('is dropped from the address without changing anything when it is not a language we speak', () => {
    const res = visit('https://app.x/login?lang=fr');
    expect(res.headers.get('location')).toBe('https://app.x/login');
    expect(res.headers.get('set-cookie')).toBeNull();
  });
  it('leaves other pages to load as normal', () => {
    const res = visit('https://app.x/login?next=%2Fdashboard');
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.get('content-security-policy')).toContain("default-src 'self'");
  });
});
