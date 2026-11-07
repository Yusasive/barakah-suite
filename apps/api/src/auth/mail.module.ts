import { Global, Module } from '@nestjs/common';
import { EmailSender, LogEmailSender } from './email-sender.js';

/** E-mail is shared infrastructure: sign-up, invitations and notifications all send through the same port. */
@Global()
@Module({ providers: [{ provide: EmailSender, useClass: LogEmailSender }], exports: [EmailSender] })
export class MailModule {}
