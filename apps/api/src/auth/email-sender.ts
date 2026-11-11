import { Inject, Injectable } from '@nestjs/common';
import { type Env, ENV } from '../config/env.js';
import { Logger } from '../logger/logger.js';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  /** Machine-readable purpose, used by tests and delivery logs. */
  kind: 'verify_email' | 'reset_password' | 'invitation' | 'notification' | 'document_share';
  /** The secret link token. Never logged in production. */
  token: string;
}

/** The port every e-mail provider implements (SES, Resend, ...). Business code depends only on this. */
export abstract class EmailSender {
  abstract send(msg: EmailMessage): Promise<{ messageId?: string } | void>;
}

/** Development adapter: writes the message to the log so a developer can click the link. Silent in production. */
@Injectable()
export class LogEmailSender extends EmailSender {
  constructor(
    @Inject(Logger) private readonly log: Logger,
    @Inject(ENV) private readonly env: Env,
  ) {
    super();
  }
  async send(msg: EmailMessage): Promise<void> {
    this.log.info(
      this.env.NODE_ENV === 'production'
        ? { to: msg.to, kind: msg.kind }
        : { to: msg.to, kind: msg.kind, text: msg.text },
      'e-mail (log adapter, not delivered)',
    );
  }
}

/**
 * End-to-end test adapter: appends each message, secret link included, to a file as one JSON line, so a browser test can
 * "open the e-mail". Refused in production by the environment check; never selected unless asked for.
 */
export class FileEmailSender extends EmailSender {
  constructor(private readonly file: string) {
    super();
  }
  async send(msg: EmailMessage): Promise<void> {
    const { appendFile } = await import('node:fs/promises');
    await appendFile(this.file, `${JSON.stringify({ at: new Date().toISOString(), ...msg })}\n`);
  }
}

/** Test adapter: keeps messages in memory. */
export class MemoryEmailSender extends EmailSender {
  readonly sent: EmailMessage[] = [];
  async send(msg: EmailMessage): Promise<{ messageId?: string } | void> {
    this.sent.push(msg);
  }
  last(kind: EmailMessage['kind'], to: string): EmailMessage | undefined {
    return [...this.sent].reverse().find((m) => m.kind === kind && m.to === to);
  }
}

/** The minimal slice of the SES client the adapter uses, so tests can stand in for AWS. */
export interface SesLike {
  send(command: { input: unknown }): Promise<{ MessageId?: string }>;
}

/**
 * Sends through Amazon SES (plain text only: every message here is a short instruction or a link). The sending identity
 * must be verified in SES. A refusal from SES throws, so the caller records the failure and the person can ask again.
 */
export class SesEmailSender extends EmailSender {
  constructor(
    private readonly ses: SesLike,
    private readonly from: string,
    private readonly makeCommand: (input: unknown) => { input: unknown },
  ) {
    super();
  }
  async send(msg: EmailMessage): Promise<{ messageId?: string }> {
    const res = await this.ses.send(
      this.makeCommand({
        FromEmailAddress: this.from,
        Destination: { ToAddresses: [msg.to] },
        Content: {
          Simple: {
            Subject: { Data: msg.subject, Charset: 'UTF-8' },
            Body: { Text: { Data: msg.text, Charset: 'UTF-8' } },
          },
        },
      }),
    );
    return { messageId: res.MessageId };
  }
}
