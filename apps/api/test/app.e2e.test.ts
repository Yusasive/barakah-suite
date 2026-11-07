import { Body, Controller, Get, Module, Post, UsePipes } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { z } from 'zod';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ProblemFilter, DomainError } from '../src/common/problem.js';
import { ZodValidationPipe } from '../src/common/zod.pipe.js';
import { AppModule } from '../src/app.module.js';
import { url } from './helpers.js';

const body = z.object({ name: z.string().min(2), qty: z.number().int().positive() });

@Controller('probe')
class ProbeController {
  @Get('boom') boom() {
    throw new Error('secret internal detail: password=hunter2');
  }
  @Get('rule') rule() {
    throw new DomainError('INSUFFICIENT_STOCK', 409, 'Not enough stock');
  }
  @Post('validate') @UsePipes(new ZodValidationPipe(body)) validate(
    @Body() b: z.infer<typeof body>,
  ) {
    return b;
  }
}
@Module({ controllers: [ProbeController] })
class ProbeModule {}

async function boot(dbUrl: string): Promise<INestApplication> {
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'silent';
  process.env.DATABASE_APP_URL = dbUrl;
  const mod = await Test.createTestingModule({ imports: [AppModule, ProbeModule] }).compile();
  const app = mod.createNestApplication();
  await app.init();
  return app;
}

let app: INestApplication;
beforeAll(async () => {
  app = await boot(url('barakah_app', 'app_dev'));
});
afterAll(async () => {
  await app.close();
});

describe('health', () => {
  it('liveness is ok', async () => {
    const r = await request(app.getHttpServer()).get('/health/live');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ status: 'ok' });
  });
  it('readiness checks the database', async () => {
    const r = await request(app.getHttpServer()).get('/health/ready');
    expect(r.status).toBe(200);
    expect(r.body.checks.database).toBe('ok');
  });
  it('readiness fails with a problem response when the database is down', async () => {
    const bad = await boot('postgres://barakah_app:app_dev@localhost:1/none');
    const r = await request(bad.getHttpServer()).get('/health/ready');
    expect(r.status).toBe(503);
    expect(r.body.code).toBe('NOT_READY');
    await bad.close();
  });
});

describe('request ids', () => {
  it('generates one when absent', async () => {
    const r = await request(app.getHttpServer()).get('/health/live');
    expect(r.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
  it('reuses a well-formed inbound id', async () => {
    const r = await request(app.getHttpServer())
      .get('/health/live')
      .set('x-request-id', 'trace-abc12345');
    expect(r.headers['x-request-id']).toBe('trace-abc12345');
  });
  it('replaces a malformed inbound id', async () => {
    const r = await request(app.getHttpServer())
      .get('/health/live')
      .set('x-request-id', 'bad id with spaces!');
    expect(r.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('errors are RFC 7807 problems', () => {
  it('unknown route', async () => {
    const r = await request(app.getHttpServer()).get('/nope');
    expect(r.status).toBe(404);
    expect(r.headers['content-type']).toContain('application/problem+json');
    expect(r.body.requestId).toBe(r.headers['x-request-id']);
  });
  it('business rule failure keeps its code and status', async () => {
    const r = await request(app.getHttpServer()).get('/probe/rule');
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({
      code: 'INSUFFICIENT_STOCK',
      type: 'https://docs.barakahsuite.com/errors/insufficient-stock',
    });
  });
  it('unexpected errors never leak internals', async () => {
    const r = await request(app.getHttpServer()).get('/probe/boom');
    expect(r.status).toBe(500);
    expect(r.body.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(r.body)).not.toMatch(/hunter2|secret internal/);
    expect(r.body.requestId).toBeTruthy();
  });
  it('validation failures list the fields', async () => {
    const r = await request(app.getHttpServer())
      .post('/probe/validate')
      .send({ name: 'x', qty: -1 });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('VALIDATION_FAILED');
    expect(r.body.errors.map((e: { path: string }) => e.path).sort()).toEqual(['name', 'qty']);
  });
  it('valid input passes through', async () => {
    const r = await request(app.getHttpServer())
      .post('/probe/validate')
      .send({ name: 'Ankara', qty: 3 });
    expect(r.status).toBe(201);
    expect(r.body).toEqual({ name: 'Ankara', qty: 3 });
  });
});

describe('configuration', () => {
  it('fails fast on a bad environment', async () => {
    const { loadEnv } = await import('../src/config/env.js');
    expect(() => loadEnv({ NODE_ENV: 'test', PORT: 'abc' } as NodeJS.ProcessEnv)).toThrow(
      /Invalid environment/,
    );
    expect(loadEnv({ DATABASE_APP_URL: 'postgres://u:p@h:5/d' } as NodeJS.ProcessEnv).PORT).toBe(
      3000,
    );
  });
});

// Keeps the filter import meaningful for tree-shaking checks.
void ProblemFilter;
