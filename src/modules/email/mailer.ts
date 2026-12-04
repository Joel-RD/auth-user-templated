import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../../config/env.js';
import { logger } from '../../lib/logger.js';

export interface VerificationEmailInput {
  to: string;
  token: string;
  expiresAt: Date;
}

export interface PasswordResetEmailInput {
  to: string;
  token: string;
  expiresAt: Date;
}

export interface PasswordChangedEmailInput {
  to: string;
  occurredAt: Date;
}

export interface Mailer {
  sendVerificationEmail(input: VerificationEmailInput): Promise<void>;
  sendPasswordResetEmail(input: PasswordResetEmailInput): Promise<void>;
  sendPasswordChangedEmail(input: PasswordChangedEmailInput): Promise<void>;
}

function buildLink(path: string, token: string): string {
  const url = new URL(path, env.APP_URL);
  url.searchParams.set('token', token);
  return url.toString();
}

function formatDate(date: Date): string {
  return date.toISOString();
}

class ConsoleMailer implements Mailer {
  async sendVerificationEmail(input: VerificationEmailInput): Promise<void> {
    logger.info(
      {
        to: input.to,
        verificationUrl: buildLink('/verify-email', input.token),
        token: input.token,
        expiresAt: formatDate(input.expiresAt),
      },
      'Email verification message (console transport)',
    );
  }

  async sendPasswordResetEmail(input: PasswordResetEmailInput): Promise<void> {
    logger.info(
      {
        to: input.to,
        resetUrl: buildLink('/reset-password', input.token),
        token: input.token,
        expiresAt: formatDate(input.expiresAt),
      },
      'Password reset message (console transport)',
    );
  }

  async sendPasswordChangedEmail(input: PasswordChangedEmailInput): Promise<void> {
    logger.info(
      { to: input.to, occurredAt: formatDate(input.occurredAt) },
      'Password changed notification (console transport)',
    );
  }
}

class SmtpMailer implements Mailer {
  private readonly transporter: Transporter;

  constructor() {
    this.transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      ...(env.SMTP_USER && env.SMTP_PASS
        ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASS } }
        : {}),
    });
  }

  private async send(to: string, subject: string, text: string, html: string): Promise<void> {
    await this.transporter.sendMail({
      from: env.SMTP_FROM,
      to,
      subject,
      text,
      html,
    });
  }

  async sendVerificationEmail(input: VerificationEmailInput): Promise<void> {
    const link = buildLink('/verify-email', input.token);
    await this.send(
      input.to,
      'Verify your email address',
      [
        'Welcome! Confirm your email address to activate your account.',
        '',
        link,
        '',
        `This link expires at ${formatDate(input.expiresAt)}.`,
        `Verification token: ${input.token}`,
      ].join('\n'),
      `<p>Welcome! Confirm your email address to activate your account.</p>
       <p><a href="${link}">Verify my email</a></p>
       <p>This link expires at ${formatDate(input.expiresAt)}.</p>
       <p>Verification token: <code>${input.token}</code></p>`,
    );
  }

  async sendPasswordResetEmail(input: PasswordResetEmailInput): Promise<void> {
    const link = buildLink('/reset-password', input.token);
    await this.send(
      input.to,
      'Reset your password',
      [
        'A password reset was requested for your account.',
        '',
        link,
        '',
        `This link expires at ${formatDate(input.expiresAt)}.`,
        `Reset token: ${input.token}`,
        '',
        'If you did not request this, you can ignore this message.',
      ].join('\n'),
      `<p>A password reset was requested for your account.</p>
       <p><a href="${link}">Reset my password</a></p>
       <p>This link expires at ${formatDate(input.expiresAt)}.</p>
       <p>Reset token: <code>${input.token}</code></p>
       <p>If you did not request this, you can ignore this message.</p>`,
    );
  }

  async sendPasswordChangedEmail(input: PasswordChangedEmailInput): Promise<void> {
    await this.send(
      input.to,
      'Your password was changed',
      `Your account password was changed at ${formatDate(input.occurredAt)}. If this was not you, reset your password immediately.`,
      `<p>Your account password was changed at ${formatDate(input.occurredAt)}.</p>
       <p>If this was not you, reset your password immediately.</p>`,
    );
  }
}

export const mailer: Mailer =
  env.MAIL_TRANSPORT === 'smtp' ? new SmtpMailer() : new ConsoleMailer();

export async function sendMailSafely(operation: () => Promise<void>): Promise<void> {
  try {
    await operation();
  } catch (error) {
    // A mail outage must not turn a successful state transition into a 500.
    logger.error({ error }, 'Failed to send email');
  }
}
