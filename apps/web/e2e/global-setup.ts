import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export default function setup() {
  const file = new URL('./.tmp/mail.jsonl', import.meta.url).pathname;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, '');
}
