import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** A clean database and an empty mailbox before every run. */
export default function setup() {
  execSync('pnpm --filter @barakah/api e2e:db', { stdio: 'inherit' });
  const file = new URL('./.tmp/mail.jsonl', import.meta.url).pathname;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, '');
}
