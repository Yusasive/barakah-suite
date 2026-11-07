import { Global, Module } from '@nestjs/common';
import { Logger } from '../logger/logger.js';
import { ENV, loadEnv } from './env.js';

/** Validated settings and the logger, available to every module without importing this one. */
@Global()
@Module({
  providers: [{ provide: ENV, useFactory: () => loadEnv() }, Logger],
  exports: [ENV, Logger],
})
export class ConfigModule {}
