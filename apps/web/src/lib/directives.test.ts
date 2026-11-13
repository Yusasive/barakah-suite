import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '../../../..');
const SOURCES = ['apps/web/src', 'apps/site/src', 'apps/admin/src', 'packages/ui/src'];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : [];
  });
}

/** The first line that is code, ignoring blank lines and comments. */
function firstStatement(source: string): string {
  let inBlock = false;
  for (const raw of source.split('\n')) {
    const line = raw.trim();
    if (inBlock) {
      if (line.includes('*/')) inBlock = false;
      continue;
    }
    if (line.startsWith('/*')) {
      inBlock = !line.includes('*/');
      continue;
    }
    if (line === '' || line.startsWith('//')) continue;
    return line;
  }
  return '';
}

describe('"use client" and "use server" directives', () => {
  // The formatter happily turns a directive that has something above it into an ordinary expression, and type-checking,
  // formatting and unit tests all still pass. Only a production build notices, so this catches it first.
  it('are the very first statement of any file that has one', () => {
    const wrong: string[] = [];
    for (const dir of SOURCES) {
      for (const file of sourceFiles(join(ROOT, dir))) {
        const text = readFileSync(file, 'utf8');
        const hasDirective = /^\s*\(?\s*['"]use (client|server)['"]\s*\)?;?\s*$/m.test(text);
        if (!hasDirective) continue;
        if (!/^['"]use (client|server)['"];?$/.test(firstStatement(text)))
          wrong.push(relative(ROOT, file));
      }
    }
    expect(wrong).toEqual([]);
  });

  it('this check really does notice the mistake it exists for', () => {
    expect(firstStatement("import { Icon } from '@barakah/ui';\n('use client');\n")).not.toMatch(
      /^['"]use client['"];?$/,
    );
    expect(
      firstStatement("// a note\n\n/* more\n notes */\n'use client';\nimport x from 'y';"),
    ).toBe("'use client';");
  });
});
