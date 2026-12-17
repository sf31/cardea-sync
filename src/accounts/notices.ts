import { Injectable, Inject, Logger } from '@nestjs/common';
import { MAILER, type Mailer } from '../mail/mailer.js';

/** Account emails that are not codes. */
export type Notice =
  | 'passwordChanged'
  | 'passwordReset'
  | 'emailChanged'
  | 'accountDeleted'
  | 'accountExpired'
  | 'accountExists';

const resetAdvice =
  "If this wasn't you, reset the password with \"Forgot password\" on Cardea's sign-in screen, then disconnect any devices you don't recognise.";

const notices: Record<
  Notice,
  { subject: string; body: (at: string) => string[] }
> = {
  passwordChanged: {
    subject: 'Your Cardea password changed',
    body: (at) => [
      `The shared password of your Cardea sync account was changed on ${at}.`,
      resetAdvice,
    ],
  },
  passwordReset: {
    subject: 'Your Cardea password was reset',
    body: (at) => [
      `The shared password of your Cardea sync account was reset with an emailed code on ${at}. All devices were disconnected and must sign in with the new password.`,
      resetAdvice,
    ],
  },
  emailChanged: {
    subject: 'Your Cardea email changed',
    body: (at) => [
      `The email address of your Cardea sync account was changed from this address on ${at}. This address no longer receives account emails or password reset codes.`,
      "If this wasn't you, contact the operator of your sync server.",
    ],
  },
  accountDeleted: {
    subject: 'Your Cardea account was deleted',
    body: (at) => [
      `Your Cardea sync account and its household data were deleted from the server on ${at}. All devices were disconnected. Local copies stay on each device; the server data cannot be recovered.`,
      "If this wasn't you, someone knew the shared password. Don't reuse it.",
    ],
  },
  accountExpired: {
    subject: 'Your Cardea account was deleted',
    body: (at) => [
      `Your inactive Cardea sync account and its household data were deleted from the server on ${at}, as announced in an earlier warning. Local copies stay on each device; the server data cannot be recovered.`,
    ],
  },
  accountExists: {
    subject: 'Your Cardea account already exists',
    body: (at) => [
      `Someone asked to register a Cardea sync account with this email address on ${at}, but this server already has an account for it. No new account was created.`,
      'To use the existing account, sign in with its shared password, or use "Forgot password" on the sign-in screen. If this wasn\'t you, you can ignore this email.',
    ],
  },
};

/** "2026-12-13 10:22 UTC" */
function now(): string {
  return new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
}

@Injectable()
export class Notices {
  constructor(@Inject(MAILER) private readonly mailer: Mailer | null) {}
  get enabled() {
    return this.mailer !== null;
  }
  /** Sends an account notice without waiting for delivery. */
  notify(to: string, notice: Notice) {
    const { subject, body } = notices[notice];
    void this.deliver(to, subject, body(now()).join('\n\n') + '\n');
  }
  async deliver(to: string, subject: string, text: string) {
    if (!this.mailer) return false;
    try {
      await this.mailer.send({ to, subject, text });
      return true;
    } catch {
      Logger.error('Email delivery failed', 'Notices');
      return false;
    }
  }
  code(to: string, subject: string, code: string) {
    void this.deliver(
      to,
      subject,
      [
        subject,
        '',
        code,
        '',
        'This code expires in 30 minutes. If you did not request it, ignore this email.',
      ].join('\n'),
    );
  }
}
