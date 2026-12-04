import type { Response } from 'supertest';

export function setCookieHeader(response: Response): string[] {
  const raw = response.headers['set-cookie'];
  if (!raw) return [];
  return Array.isArray(raw) ? raw : [raw];
}

export function findCookie(response: Response, name = 'refresh_token'): string | undefined {
  return setCookieHeader(response).find((cookie) => cookie.startsWith(`${name}=`));
}

export function cookiePair(cookie: string | undefined): string | undefined {
  return cookie?.split(';')[0];
}

export function refreshCookiePair(response: Response): string | undefined {
  return cookiePair(findCookie(response));
}

export function accessToken(body: unknown): string {
  const token = (body as { accessToken?: unknown }).accessToken;
  if (typeof token !== 'string') throw new Error('Response did not include an access token');
  return token;
}
