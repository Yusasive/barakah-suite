import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

/** The background worker process: the same application, with the queue pollers switched on and no HTTP server. */
process.env.JOBS_ENABLED = 'true';
const app = await NestFactory.createApplicationContext(AppModule);
app.enableShutdownHooks();
