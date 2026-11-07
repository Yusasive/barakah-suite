import { Global, Module } from '@nestjs/common';
import { Clock } from '../common/clock.js';
import { Logger } from '../logger/logger.js';
import { ENV, loadEnv } from './env.js';

/** Validated settings and the logger, available to every module without importing this one. */
@Global()
@Module({
  providers: [{ provide: ENV, useFactory: () => loadEnv() }, Logger, Clock],
  exports: [ENV, Logger, Clock],
})
export class ConfigModule {}
