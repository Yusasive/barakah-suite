import { describe, expect, it } from 'vitest';
import { BlobStorage, presignS3GetUrl, signS3Request } from '../src/files/blob-storage.js';
import { EICAR_SIGNATURE, MalwareScanner, parseClamAvReply } from '../src/files/malware-scanner.js';
import { loadEnv } from '../src/config/env.js';

describe('BlobStorage SigV4 signing & MalwareScanner (DOC-001, DOC-002)', () => {
  const s3Cfg = {
    bucket: 'barakah-docs-prod',
    region: 'af-south-1',
    accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  };
  const fixedNow = new Date('2026-11-24T10:00:00.000Z');

  it('produces valid AWS SigV4 headers for AWS S3 and custom R2/MinIO endpoints', () => {
    const aws = signS3Request(
      s3Cfg,
      'PUT',
      'tenants/t1/invoice/i1/a1.pdf',
      Buffer.from('%PDF-1.7'),
      'application/pdf',
      fixedNow,
    );
    expect(aws.url).toBe(
      'https://barakah-docs-prod.s3.af-south-1.amazonaws.com/tenants/t1/invoice/i1/a1.pdf',
    );
    expect(aws.headers['x-amz-date']).toBe('20261124T100000Z');
    expect(aws.headers.Authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\/20261124\/af-south-1\/s3\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
    );

    const r2 = signS3Request(
      { ...s3Cfg, endpoint: 'https://abc123.r2.cloudflarestorage.com', region: 'auto' },
      'GET',
      'tenants/t1/project/p1/a2.png',
      Buffer.alloc(0),
      undefined,
      fixedNow,
    );
    expect(r2.url).toBe(
      'https://abc123.r2.cloudflarestorage.com/barakah-docs-prod/tenants/t1/project/p1/a2.png',
    );
    expect(r2.headers.Authorization).toContain('/20261124/auto/s3/aws4_request');
  });

  it('generates AWS SigV4 pre-signed GET URLs', () => {
    const url = presignS3GetUrl(s3Cfg, 'tenants/t1/invoice/i1/a1.pdf', 300, fixedNow);
    expect(url).toContain('X-Amz-Algorithm=AWS4-HMAC-SHA256');
    expect(url).toContain('X-Amz-Expires=300');
    expect(url).toMatch(/X-Amz-Signature=[0-9a-f]{64}$/);
  });

  it('parses ClamAV INSTREAM replies accurately', () => {
    expect(parseClamAvReply('stream: OK\0')).toEqual({ clean: true, signature: null });
    expect(parseClamAvReply('stream: Win.Test.EICAR_HDB-1 FOUND\0')).toEqual({
      clean: false,
      signature: 'Win.Test.EICAR_HDB-1',
    });
    expect(() => parseClamAvReply('stream: ERROR')).toThrow();
  });

  it('detects EICAR test signature in eicar scanner mode and passes clean files', async () => {
    const baseEnv = {
      DATABASE_APP_URL: 'postgres://u:p@localhost:5432/db',
      JWT_SECRET: 'a'.repeat(32),
      TOTP_ENC_KEY: Buffer.alloc(32, 1).toString('base64'),
      MALWARE_SCANNER: 'eicar',
    };
    const env = loadEnv(baseEnv);
    const scanner = new MalwareScanner(env);
    expect(scanner.enabled).toBe(true);
    expect(await scanner.scan(Buffer.from('%PDF-1.7 clean content'))).toEqual({
      clean: true,
      signature: null,
    });
    expect(await scanner.scan(Buffer.from(`%PDF-1.7 ${EICAR_SIGNATURE}`))).toEqual({
      clean: false,
      signature: 'Eicar-Test-Signature',
    });
  });

  it('requires S3 credentials when ATTACHMENT_STORAGE=s3', () => {
    expect(() =>
      loadEnv({
        DATABASE_APP_URL: 'postgres://u:p@localhost:5432/db',
        JWT_SECRET: 'a'.repeat(32),
        TOTP_ENC_KEY: Buffer.alloc(32, 1).toString('base64'),
        ATTACHMENT_STORAGE: 's3',
      }),
    ).toThrow(/S3_BUCKET/);
  });

  it('signs for S3_REGION (R2 uses "auto") while AWS_REGION stays free for e-mail [SEC-04]', () => {
    const base = {
      DATABASE_APP_URL: 'postgres://u:p@localhost:5432/db',
      JWT_SECRET: 'a'.repeat(32),
      TOTP_ENC_KEY: Buffer.alloc(32, 1).toString('base64'),
      ATTACHMENT_STORAGE: 's3',
      S3_BUCKET: 'barakah-docs',
      S3_ENDPOINT: 'https://acct.r2.cloudflarestorage.com',
      S3_ACCESS_KEY_ID: 'r2-key-id',
      S3_SECRET_ACCESS_KEY: 'r2-secret-key',
      AWS_REGION: 'eu-west-1',
    };
    const r2 = new BlobStorage(loadEnv({ ...base, S3_REGION: 'auto' })).presignDownload('k.pdf')!;
    expect(decodeURIComponent(r2)).toContain('/auto/s3/aws4_request');
    const fallback = new BlobStorage(loadEnv({ ...base, S3_REGION: '' })).presignDownload('k.pdf')!;
    expect(decodeURIComponent(fallback)).toContain('/eu-west-1/s3/aws4_request');
  });
});
