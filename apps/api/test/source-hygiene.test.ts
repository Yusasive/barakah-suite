import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// "Trojan Source": invisible bidirectional or zero-width characters can make code read differently from how it runs.
// None belongs in our source. The code points are listed as numbers, so this file contains none of them itself.
const FORBIDDEN: Array<[number, number]> = [
  [0x202a, 0x202e], // directional embeddings and overrides
  [0x2066, 0x2069], // directional isolates
  [0x200b, 0x200f], // zero-width spaces and joiners, direction marks
  [0xfeff, 0xfeff], // byte order mark inside a file
  [0x00ad, 0x00ad], // soft hyphen
];
const isForbidden = (code: number) => FORBIDDEN.some(([lo, hi]) => code >= lo && code <= hi);
const hasForbidden = (line: string) => [...line].some((c) => isForbidden(c.codePointAt(0)!));

const ROOT = new URL('../../..', import.meta.url).pathname;
const SKIP = new Set([
  'node_modules',
  '.git',
  'dist',
  '.next',
  '.next-e2e', // the browser tests' build output, like .next: other people's code, not ours
  'test-results',
  'playwright-report',
  '.turbo',
  'private',
  'fonts',
  'vendor',
  'coverage',
]);

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (
      /\.(ts|tsx|js|mjs|sql|json|yml|yaml|css|html|md)$/.test(name) &&
      !name.endsWith('.min.js')
    )
      yield p;
  }
}

describe('source hygiene', () => {
  it('no source file contains invisible or direction-changing characters', () => {
    const offenders: string[] = [];
    let scanned = 0;
    for (const f of walk(ROOT)) {
      scanned++;
      readFileSync(f, 'utf8')
        .split('\n')
        .forEach((l, i) => hasForbidden(l) && offenders.push(`${f.replace(ROOT, '')}:${i + 1}`));
    }
    expect(scanned).toBeGreaterThan(100);
    expect(offenders).toEqual([]);
  });

  it('the check itself works: it flags a right-to-left override and passes plain text', () => {
    expect(hasForbidden('gpj.' + String.fromCodePoint(0x202e) + 'fdp')).toBe(true);
    expect(hasForbidden('zero' + String.fromCodePoint(0x200b) + 'width')).toBe(true);
    expect(hasForbidden('plain text, naira ₦ and Hausa ɓ are fine')).toBe(false);
  });
});
