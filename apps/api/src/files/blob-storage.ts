import { createHash, createHmac } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ENV, type Env } from '../config/env.js';

export interface S3Config {
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  endpoint?: string;
}

const sha256Hex = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const hmac = (key: Buffer | string, data: string) =>
  createHmac('sha256', key).update(data).digest();

function encodePath(key: string): string {
  return key
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function buildS3Url(cfg: S3Config, key: string): URL {
  const path = encodePath(key);
  if (cfg.endpoint) {
    const base = cfg.endpoint.replace(/\/+$/, '');
    return new URL(`${base}/${encodeURIComponent(cfg.bucket)}/${path}`);
  }
  return new URL(`https://${cfg.bucket}.s3.${cfg.region}.amazonaws.com/${path}`);
}

/** Signs an S3 / Cloudflare R2 / MinIO request using AWS Signature Version 4. */
export function signS3Request(
  cfg: S3Config,
  method: 'GET' | 'PUT' | 'DELETE',
  key: string,
  body: Buffer = Buffer.alloc(0),
  contentType?: string,
  now: Date = new Date(),
): { url: string; headers: Record<string, string> } {
  const url = buildS3Url(cfg, key);
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(body);

  const canonicalHeadersList: Array<[string, string]> = [
    ['host', url.host],
    ['x-amz-content-sha256', payloadHash],
    ['x-amz-date', amzDate],
  ];
  if (contentType) canonicalHeadersList.push(['content-type', contentType]);
  canonicalHeadersList.sort((a, b) => a[0].localeCompare(b[0]));

  const canonicalHeaders = canonicalHeadersList.map(([k, v]) => `${k}:${v}\n`).join('');
  const signedHeaders = canonicalHeadersList.map(([k]) => k).join(';');
  const canonicalRequest = [
    method,
    url.pathname,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${cfg.region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmac(`AWS4${cfg.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, cfg.region);
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  const headers: Record<string, string> = {
    'x-amz-date': amzDate,
    'x-amz-content-sha256': payloadHash,
    Authorization: `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  if (contentType) headers['Content-Type'] = contentType;
  return { url: url.toString(), headers };
}

/** Generates an AWS SigV4 pre-signed GET URL for direct S3 / R2 downloads. */
export function presignS3GetUrl(
  cfg: S3Config,
  key: string,
  expiresSeconds = 300,
  now: Date = new Date(),
): string {
  const url = buildS3Url(cfg, key);
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const credentialScope = `${dateStamp}/${cfg.region}/s3/aws4_request`;

  const params = new URLSearchParams([
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${cfg.accessKeyId}/${credentialScope}`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(expiresSeconds)],
    ['X-Amz-SignedHeaders', 'host'],
  ]);
  params.sort();
  const canonicalQuery = params.toString().replace(/\+/g, '%20');
  const canonicalRequest = [
    'GET',
    url.pathname,
    canonicalQuery,
    `host:${url.host}\n`,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmac(`AWS4${cfg.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, cfg.region);
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  return `${url.origin}${url.pathname}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

/**
 * Pluggable attachment blob storage:
 * - 'db' (default in dev/test): bytes live in Postgres `attachments.content`
 * - 's3' (production scale): bytes live in AWS S3 / Cloudflare R2 / MinIO under tenant-prefixed keys
 */
@Injectable()
export class BlobStorage {
  readonly provider: 'db' | 's3';
  private readonly cfg: S3Config | null;

  constructor(@Inject(ENV) env: Env) {
    this.provider = env.ATTACHMENT_STORAGE;
    this.cfg =
      env.ATTACHMENT_STORAGE === 's3'
        ? {
            bucket: env.S3_BUCKET!,
            region: env.AWS_REGION,
            accessKeyId: env.S3_ACCESS_KEY_ID!,
            secretAccessKey: env.S3_SECRET_ACCESS_KEY!,
            endpoint: env.S3_ENDPOINT,
          }
        : null;
  }

  buildKey(
    tenantId: string,
    entityType: string,
    entityId: string,
    attId: string,
    ext: string,
  ): string {
    return `tenants/${tenantId}/${entityType}/${entityId}/${attId}.${ext}`;
  }

  async put(key: string, content: Buffer, mime: string): Promise<void> {
    if (!this.cfg) return;
    const { url, headers } = signS3Request(this.cfg, 'PUT', key, content, mime);
    const res = await fetch(url, { method: 'PUT', headers, body: new Uint8Array(content) });
    if (!res.ok) throw new Error(`S3 PUT failed (${res.status}): ${await res.text()}`);
  }

  async get(key: string): Promise<Buffer> {
    if (!this.cfg) throw new Error('BlobStorage is configured for db, not s3');
    const { url, headers } = signS3Request(this.cfg, 'GET', key);
    const res = await fetch(url, { method: 'GET', headers });
    if (!res.ok) throw new Error(`S3 GET failed (${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  }

  async delete(key: string): Promise<void> {
    if (!this.cfg) return;
    const { url, headers } = signS3Request(this.cfg, 'DELETE', key);
    const res = await fetch(url, { method: 'DELETE', headers });
    if (!res.ok && res.status !== 404) {
      throw new Error(`S3 DELETE failed (${res.status})`);
    }
  }

  presignDownload(key: string, expiresSeconds = 300): string | null {
    if (!this.cfg) return null;
    return presignS3GetUrl(this.cfg, key, expiresSeconds);
  }
}
