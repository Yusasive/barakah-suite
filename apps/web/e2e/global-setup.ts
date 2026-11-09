import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** An empty mailbox before every run. (The database is prepared by the API's start command, before the API connects.) */
export default function setup() {
  const file = new URL('./.tmp/mail.jsonl', import.meta.url).pathname;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, '');
}
