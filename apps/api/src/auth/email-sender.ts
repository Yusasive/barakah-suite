import { Inject, Injectable } from '@nestjs/common';
import { type Env, ENV } from '../config/env.js';
import { Logger } from '../logger/logger.js';

import { renderEmailHtml } from './email-html.js';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;

  kind: 'verify_email' | 'reset_password' | 'invitation' | 'notification' | 'document_share';

  brand?: { name: string };

  html?: string;

  token: string;

  attachments?: EmailAttachment[];
}

export interface EmailAttachment {
  filename: string;
  contentType: string;
  content: Buffer;
}

export abstract class EmailSender {
  abstract send(msg: EmailMessage): Promise<{ messageId?: string } | void>;
}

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

export class FileEmailSender extends EmailSender {
  constructor(private readonly file: string) {
    super();
  }
  async send(msg: EmailMessage): Promise<void> {
    const { appendFile } = await import('node:fs/promises');
    const attachments = msg.attachments?.map((f) => ({
      filename: f.filename,
      contentType: f.contentType,
      bytes: f.content.length,
    }));
    await appendFile(
      this.file,
      `${JSON.stringify({ at: new Date().toISOString(), ...msg, attachments })}\n`,
    );
  }
}

export class MemoryEmailSender extends EmailSender {
  readonly sent: EmailMessage[] = [];
  async send(msg: EmailMessage): Promise<{ messageId?: string } | void> {
    this.sent.push(msg);
  }
  last(kind: EmailMessage['kind'], to: string): EmailMessage | undefined {
    return [...this.sent].reverse().find((m) => m.kind === kind && m.to === to);
  }
}

export interface SesLike {
  send(command: { input: unknown }): Promise<{ MessageId?: string }>;
}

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
            Body: {
              Text: { Data: msg.text, Charset: 'UTF-8' },
              Html: { Data: msg.html ?? renderEmailHtml(msg), Charset: 'UTF-8' },
            },
            ...(msg.attachments?.length
              ? {
                  Attachments: msg.attachments.map((f) => ({
                    FileName: f.filename,
                    ContentType: f.contentType,
                    ContentDisposition: 'ATTACHMENT',
                    ContentTransferEncoding: 'BASE64',
                    RawContent: f.content,
                  })),
                }
              : {}),
          },
        },
      }),
    );
    return { messageId: res.MessageId };
  }
}

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export class ResendEmailSender extends EmailSender {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
    private readonly http: FetchLike = (url, init) => fetch(url, init),
    private readonly base = 'https://api.resend.com',
  ) {
    super();
  }
  async send(msg: EmailMessage): Promise<{ messageId?: string }> {
    const res = await this.http(`${this.base}/emails`, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: this.from,
        to: [msg.to],
        subject: msg.subject,
        text: msg.text,
        html: msg.html ?? renderEmailHtml(msg),
        ...(msg.attachments?.length
          ? {
              attachments: msg.attachments.map((f) => ({
                filename: f.filename,
                content: f.content.toString('base64'),
                content_type: f.contentType,
              })),
            }
          : {}),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    // never put the provider's words or the message in the error: they can carry the recipient and the secret link
    if (!res.ok) throw new Error(`Resend refused the message (HTTP ${res.status})`);
    return { messageId: body.id };
  }
}

export function parseSender(from: string): { address: string; name?: string } {
  const m = /^\s*(?:"?([^"<]*?)"?\s*)?<([^<>\s]+)>\s*$/.exec(from);
  if (m) return m[1]?.trim() ? { address: m[2]!, name: m[1].trim() } : { address: m[2]! };
  return { address: from.trim() };
}

export class ZeptoMailEmailSender extends EmailSender {
  private readonly auth: string;
  constructor(
    token: string,
    private readonly from: string,
    private readonly http: FetchLike = (url, init) => fetch(url, init),
    private readonly base = 'https://api.zeptomail.com/v1.1/email',
  ) {
    super();
    this.auth = /^zoho-enczapikey\s/i.test(token.trim())
      ? token.trim()
      : `Zoho-enczapikey ${token.trim()}`;
  }
  async send(msg: EmailMessage): Promise<{ messageId?: string }> {
    const res = await this.http(this.base, {
      method: 'POST',
      headers: {
        authorization: this.auth,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        from: parseSender(this.from),
        to: [{ email_address: { address: msg.to } }],
        subject: msg.subject,
        textbody: msg.text,
        htmlbody: msg.html ?? renderEmailHtml(msg),
        ...(msg.attachments?.length
          ? {
              attachments: msg.attachments.map((f) => ({
                name: f.filename,
                mime_type: f.contentType,
                content: f.content.toString('base64'),
              })),
            }
          : {}),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await res.json().catch(() => ({}))) as { request_id?: string };
    // never put the provider's words or the message in the error: they can carry the recipient and the secret link
    if (!res.ok) throw new Error(`ZeptoMail refused the message (HTTP ${res.status})`);
    return { messageId: body.request_id };
  }
}

export class HtmlEmailSender extends EmailSender {
  constructor(
    private readonly inner: EmailSender,
    private readonly appUrl: string,
  ) {
    super();
  }
  send(msg: EmailMessage) {
    return this.inner.send({ ...msg, html: renderEmailHtml(msg, this.appUrl) });
  }
}
