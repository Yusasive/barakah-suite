import { DomainError } from '../common/domain-error.js';

/**
 * What an upload must satisfy before it is stored (TRD 11.5): the real content must match an allowed type (not just the
 * name or the type the browser claims), the size must fit, and the name is made safe. Scanning for malware (ClamAV) is a
 * separate step once the file is in storage. SVG is refused on purpose: it can carry scripts.
 */
export type UploadKind = 'image' | 'document' | 'statement' | 'attachment';

interface TypeDef {
  mime: string;
  ext: string[];
  magic: (b: Buffer) => boolean;
}
const starts = (b: Buffer, ...bytes: number[]) => bytes.every((x, i) => b[i] === x);
const ascii = (b: Buffer, at: number, s: string) =>
  b.subarray(at, at + s.length).toString('latin1') === s;

const TYPES: Record<string, TypeDef> = {
  pdf: { mime: 'application/pdf', ext: ['pdf'], magic: (b) => ascii(b, 0, '%PDF-') },
  png: {
    mime: 'image/png',
    ext: ['png'],
    magic: (b) => starts(b, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
  },
  jpeg: { mime: 'image/jpeg', ext: ['jpg', 'jpeg'], magic: (b) => starts(b, 0xff, 0xd8, 0xff) },
  webp: {
    mime: 'image/webp',
    ext: ['webp'],
    magic: (b) => ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP'),
  },
  xlsx: {
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ext: ['xlsx'],
    magic: (b) => starts(b, 0x50, 0x4b, 0x03, 0x04),
  },
  docx: {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ext: ['docx'],
    magic: (b) => starts(b, 0x50, 0x4b, 0x03, 0x04),
  },
  csv: { mime: 'text/csv', ext: ['csv'], magic: (b) => looksLikeText(b) },
};

function looksLikeText(b: Buffer): boolean {
  const sample = b.subarray(0, 4096);
  if (sample.includes(0)) return false; // binary
  let odd = 0;
  for (const x of sample) if (x < 9 || (x > 13 && x < 32)) odd++;
  return odd / Math.max(1, sample.length) < 0.01;
}

const POLICY: Record<UploadKind, { types: string[]; maxBytes: number }> = {
  image: { types: ['png', 'jpeg', 'webp'], maxBytes: 2 * 1024 * 1024 },
  document: { types: ['pdf', 'png', 'jpeg', 'docx'], maxBytes: 10 * 1024 * 1024 },
  statement: { types: ['csv', 'xlsx', 'pdf'], maxBytes: 10 * 1024 * 1024 },
  attachment: {
    types: ['pdf', 'png', 'jpeg', 'webp', 'docx', 'xlsx', 'csv'],
    maxBytes: 10 * 1024 * 1024,
  },
};
/** Control characters, and the right-to-left overrides that can make "gpj.exe" display as "exe.jpg". Written as escapes on purpose. */
const isHidden = (c: string): boolean => {
  const n = c.codePointAt(0)!;
  return n < 0x20 || n === 0x7f || (n >= 0x202a && n <= 0x202e) || (n >= 0x2066 && n <= 0x2069);
};
const HIDDEN_CHARS = { test: (s: string): boolean => [...s].some(isHidden) };
const DANGEROUS_EXT = new Set([
  'exe',
  'dll',
  'bat',
  'cmd',
  'com',
  'scr',
  'js',
  'mjs',
  'vbs',
  'ps1',
  'sh',
  'jar',
  'msi',
  'html',
  'htm',
  'svg',
  'php',
  'asp',
  'aspx',
  'jsp',
  'py',
  'app',
  'apk',
]);

export interface AcceptedUpload {
  mime: string;
  ext: string;
  /** Safe to store and show: no path, no control characters, one extension. */
  safeName: string;
  bytes: number;
}

const refuse = (code: string, message: string) => new DomainError(code, 422, message);

/** Makes a name safe: drops any path, control characters and odd symbols, and caps the length. */
export function safeFileName(original: string, ext: string): string {
  const base = original.normalize('NFKC').split(/[\\/]/).pop() ?? 'file';
  const stem = base
    .replace(/\.[^.]*$/, '')
    .replace(/[^\p{L}\p{N} _.-]+/gu, '')
    .replace(/\.{2,}/g, '.')
    .replace(/^[.\s-]+|[.\s]+$/g, '')
    .slice(0, 80);
  return `${stem || 'file'}.${ext}`;
}

export function checkUpload(
  kind: UploadKind,
  file: { name: string; size: number; content: Buffer },
): AcceptedUpload {
  const policy = POLICY[kind];
  if (file.size <= 0 || file.content.length === 0) throw refuse('EMPTY_FILE', 'The file is empty');
  if (file.size !== file.content.length)
    throw refuse('SIZE_MISMATCH', 'The file size does not match its content');
  if (file.size > policy.maxBytes)
    throw refuse(
      'FILE_TOO_LARGE',
      `The file is too large. The limit is ${policy.maxBytes / 1024 / 1024} MB`,
    );

  const parts = file.name.normalize('NFKC').split(/[\\/]/).pop()!.split('.');
  const exts = parts.slice(1).map((e) => e.toLowerCase());
  if (exts.length === 0) throw refuse('NO_EXTENSION', 'The file needs an extension such as .pdf');
  if (exts.some((e) => DANGEROUS_EXT.has(e)))
    throw refuse('DANGEROUS_FILE', 'This kind of file is not allowed');
  if (HIDDEN_CHARS.test(file.name)) throw refuse('BAD_NAME', 'The file name has hidden characters'); // includes right-to-left overrides that disguise extensions

  const claimed = exts.at(-1)!;
  const matches = policy.types.filter((t) => TYPES[t]!.magic(file.content));
  // The content decides. The extension must agree with it, so a .pdf that is really a program is refused.
  const detected = matches.find((t) => TYPES[t]!.ext.includes(claimed));
  if (!detected) {
    const looksLike = Object.entries(TYPES)
      .filter(([, d]) => d.magic(file.content))
      .map(([k]) => k)[0];
    throw refuse(
      'TYPE_NOT_ALLOWED',
      looksLike && !policy.types.includes(looksLike)
        ? `This type of file is not accepted here (${looksLike})`
        : 'The file content does not match its extension, or the type is not accepted',
    );
  }
  if (detected === 'xlsx' || detected === 'docx') {
    // Both are zip files: the entry names tell them apart without unpacking anything.
    const head = file.content.toString('latin1', 0, Math.min(file.content.length, 4096));
    const isXlsx = head.includes('xl/') || file.content.toString('latin1').includes('xl/workbook');
    if ((detected === 'xlsx') !== isXlsx)
      throw refuse('TYPE_NOT_ALLOWED', 'The file content does not match its extension');
  }
  const def = TYPES[detected]!;
  return {
    mime: def.mime,
    ext: def.ext[0]!,
    safeName: safeFileName(file.name, def.ext[0]!),
    bytes: file.size,
  };
}
