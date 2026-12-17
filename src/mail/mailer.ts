import nodemailer, { type Transporter } from 'nodemailer';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

/** Sends email. Tests replace it with a fake that records messages. */
export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

/**
 * Injection token for the mailer, or `null` when email is not configured.
 * Password reset is enabled exactly when it is not `null`.
 */
export const MAILER = Symbol('MAILER');

/** Sends through SMTP. TLS is required: `smtps://`, or STARTTLS on `smtp://`. */
export class SmtpMailer implements Mailer {
  private readonly transport: Transporter;

  constructor(url: string, from: string) {
    this.transport = nodemailer.createTransport(
      { url, requireTLS: true },
      { from },
    );
  }

  async send(message: MailMessage): Promise<void> {
    await this.transport.sendMail(message);
  }
}
