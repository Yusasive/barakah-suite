import { Global, Module } from '@nestjs/common';
import { type Env, ENV } from '../config/env.js';
import { EmailSender, FileEmailSender, LogEmailSender } from './email-sender.js';
import { Logger } from '../logger/logger.js';

/** E-mail is shared infrastructure: sign-up, invitations and notifications all send through the same port. */
@Global()
@Module({
  providers: [
    {
      provide: EmailSender,
      inject: [ENV, Logger],
      useFactory: (env: Env, log: Logger) =>
        env.EMAIL_TRANSPORT === 'file'
          ? new FileEmailSender(env.EMAIL_FILE!)
          : new LogEmailSender(log, env),
    },
  ],
  exports: [EmailSender],
})
export class MailModule {}
