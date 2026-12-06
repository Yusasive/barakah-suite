import { Global, Module } from '@nestjs/common';
import { ClientErrorsController } from './client-errors.controller.js';
import { ErrorReporter } from './error-reporter.js';

/** Built-in error monitoring (OPS-02), available everywhere so any part of the API can report an error. */
@Global()
@Module({
  controllers: [ClientErrorsController],
  providers: [ErrorReporter],
  exports: [ErrorReporter],
})
export class MonitoringModule {}
