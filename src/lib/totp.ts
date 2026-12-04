import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const DEFAULT_PERIOD_SECONDS = 30;
const DEFAULT_DIGITS = 6;
const DEFAULT_WINDOW = 1;

export interface TotpVerificationResult {
  valid: boolean;
  step?: number;
}

export function generateTotpSecret(byteLength = 20): string {
  return base32Encode(randomBytes(byteLength));
}

function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';

  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }

  return output;
}

export function base32Decode(input: string): Buffer {
  const normalized = input.trim().replace(/=+$/g, '').replace(/\s+/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const output: number[] = [];

  for (const character of normalized) {
    const index = BASE32_ALPHABET.indexOf(character);
    if (index === -1) throw new Error('Invalid base32 character');

    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return Buffer.from(output);
}

export function currentTimeStep(now = Date.now(), periodSeconds = DEFAULT_PERIOD_SECONDS): number {
  return Math.floor(now / 1000 / periodSeconds);
}

export function generateTotp(
  secret: string,
  step = currentTimeStep(),
  digits = DEFAULT_DIGITS,
): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));

  const digest = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary =
    ((digest[offset]! & 0x7f) << 24) |
    ((digest[offset + 1]! & 0xff) << 16) |
    ((digest[offset + 2]! & 0xff) << 8) |
    (digest[offset + 3]! & 0xff);

  return (binary % 10 ** digits).toString().padStart(digits, '0');
}

export function verifyTotp(
  secret: string,
  token: string,
  options: { window?: number; now?: number; periodSeconds?: number; digits?: number } = {},
): TotpVerificationResult {
  const trimmed = token.trim();
  const digits = options.digits ?? DEFAULT_DIGITS;
  if (!new RegExp(`^\\d{${digits}}$`).test(trimmed)) return { valid: false };

  const periodSeconds = options.periodSeconds ?? DEFAULT_PERIOD_SECONDS;
  const window = options.window ?? DEFAULT_WINDOW;
  const center = currentTimeStep(options.now, periodSeconds);
  const expected = Buffer.from(trimmed);
  let matchedStep: number | undefined;

  for (let offset = -window; offset <= window; offset += 1) {
    const step = center + offset;
    if (step < 0) continue;
    const candidate = Buffer.from(generateTotp(secret, step, digits));
    if (candidate.length === expected.length && timingSafeEqual(candidate, expected)) {
      if (matchedStep === undefined || step > matchedStep) matchedStep = step;
    }
  }

  if (matchedStep === undefined) return { valid: false };
  return { valid: true, step: matchedStep };
}

export function buildOtpAuthUri(params: {
  secret: string;
  accountName: string;
  issuer: string;
  digits?: number;
  periodSeconds?: number;
}): string {
  const digits = params.digits ?? DEFAULT_DIGITS;
  const period = params.periodSeconds ?? DEFAULT_PERIOD_SECONDS;
  const label = `${params.issuer}:${params.accountName}`;
  const query = new URLSearchParams({
    secret: params.secret,
    issuer: params.issuer,
    algorithm: 'SHA1',
    digits: String(digits),
    period: String(period),
  });

  return `otpauth://totp/${encodeURIComponent(label)}?${query.toString()}`;
}
