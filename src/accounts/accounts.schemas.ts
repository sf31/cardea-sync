import { z } from 'zod';
import { textField } from '../common/fields.js';

const email = textField.trim().toLowerCase().max(254).pipe(z.email());
const password = textField.min(8).max(128);
const currentPassword = textField.max(128);
export const deviceName = textField.trim().min(1).max(80);
export const code = textField.max(32);
export const passwordResetSchema = z.strictObject({ email });
export type PasswordReset = z.infer<typeof passwordResetSchema>;
export const credentialsSchema = z.strictObject({
  email,
  password,
  deviceName,
});
export type Credentials = z.infer<typeof credentialsSchema>;
export const registrationSchema = z.union([
  passwordResetSchema,
  credentialsSchema,
]);
export const confirmSchema = credentialsSchema.extend({ code });
export const emailSchema = z.strictObject({ email, password: currentPassword });
export const emailConfirmSchema = z.strictObject({ email, code });
export const changePasswordSchema = z.strictObject({
  currentPassword,
  newPassword: password,
  disconnectOthers: z.boolean().default(true),
});
export type ChangePassword = z.infer<typeof changePasswordSchema>;
export const passwordConfirmationSchema = z.strictObject({
  password: currentPassword,
});

export const confirmPasswordResetSchema = z.strictObject({
  email,
  code,
  newPassword: password,
});
export type ConfirmPasswordReset = z.infer<typeof confirmPasswordResetSchema>;
export interface TokenResponse {
  token: string;
  deviceId: string;
}
