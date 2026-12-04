import { z } from 'zod';

export const enrollTwoFactorSchema = z.object({});

export const confirmTwoFactorSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, 'Code must be 6 digits'),
});

export const verifyTwoFactorSchema = z.object({
  challengeToken: z.string().min(16).max(512),
  code: z.string().trim().min(6).max(32),
});

export const disableTwoFactorSchema = z.object({
  password: z.string().min(1).max(128),
  code: z.string().trim().min(6).max(32),
});

export const regenerateRecoveryCodesSchema = z.object({
  password: z.string().min(1).max(128),
});

export type ConfirmTwoFactorInput = z.infer<typeof confirmTwoFactorSchema>;
export type VerifyTwoFactorInput = z.infer<typeof verifyTwoFactorSchema>;
export type DisableTwoFactorInput = z.infer<typeof disableTwoFactorSchema>;
export type RegenerateRecoveryCodesInput = z.infer<typeof regenerateRecoveryCodesSchema>;
