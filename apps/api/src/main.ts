import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { ENV, type Env } from './config/env.js';
import { ErrorReporter } from './monitoring/error-reporter.js';
import { configureApp } from './security/http.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.enableShutdownHooks();
  const env = app.get<Env>(ENV);
  configureApp(app, env);
  // OPS-02: an error nothing else caught is still recorded and announced
  const reporter = app.get(ErrorReporter);
  process.on('unhandledRejection', (reason) =>
    reporter.capture({ source: 'api', error: reason, location: 'unhandled promise rejection' }),
  );
  process.on('uncaughtException', (err) => {
    void reporter
      .record({ source: 'api', error: err, location: 'uncaught exception' })
      .catch(() => undefined)
      .finally(() => process.exit(1));
  });
  await app.listen(env.PORT);
}
void bootstrap();
