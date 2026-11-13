import { Global, Module } from '@nestjs/common';
import { type Env, ENV } from '../config/env.js';
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import {
  EmailSender,
  FileEmailSender,
  HtmlEmailSender,
  LogEmailSender,
  ResendEmailSender,
  SesEmailSender,
  ZeptoMailEmailSender,
} from './email-sender.js';
import { Logger } from '../logger/logger.js';

/** E-mail is shared infrastructure: sign-up, invitations and notifications all send through the same port. */
@Global()
@Module({
  providers: [
    {
      provide: EmailSender,
      inject: [ENV, Logger],
      useFactory: (env: Env, log: Logger) => new HtmlEmailSender(pick(env, log), env.APP_BASE_URL),
    },
  ],
  exports: [EmailSender],
})
export class MailModule {}

function pick(env: Env, log: Logger): EmailSender {
  return env.EMAIL_TRANSPORT === 'file'
    ? new FileEmailSender(env.EMAIL_FILE!)
    : env.EMAIL_TRANSPORT === 'resend'
      ? new ResendEmailSender(env.RESEND_API_KEY!, env.EMAIL_FROM!)
      : env.EMAIL_TRANSPORT === 'zeptomail'
        ? new ZeptoMailEmailSender(
            env.ZEPTOMAIL_API_KEY!,
            env.EMAIL_FROM!,
            undefined,
            env.ZEPTOMAIL_API_URL,
          )
        : env.EMAIL_TRANSPORT === 'ses'
          ? new SesEmailSender(
              new SESv2Client({ region: env.AWS_REGION }),
              env.EMAIL_FROM!,
              (input) => new SendEmailCommand(input as never),
            )
          : new LogEmailSender(log, env);
}
