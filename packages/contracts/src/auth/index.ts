export type UserRole = 'consumer' | 'admin';

export type AdminScope =
  'admin:*' | 'users:read' | 'users:create' | 'messages:read';

export type AdminPrincipalDto = {
  scopes: AdminScope[];
} & (
  | { role: 'owner'; home_path: '/overview' }
  | { role: 'user_manager'; home_path: '/users' }
);

export type AdminRole = AdminPrincipalDto['role'];
export type AdminHomePath = AdminPrincipalDto['home_path'];

export type AdminSessionDto = AdminPrincipalDto & { success: true };

export interface UserDto {
  id: string;
  phone: string | null;
  phone_masked: string | null;
  phone_verified: boolean;
  has_password: boolean;
  role: UserRole;
  purchased_coins: number;
  bonus_coins: number;
  reserved_coins: number;
  created_at: string;
}

export interface AuthResponseDto {
  token: string;
  user: UserDto;
}

export interface RegisterRequestDto {
  phoneNumber: string;
  password: string;
  smsCaptchaCode: string;
}

/** Sent on both image issuance and submission, scoped to the current page. */
export const CAPTCHA_CLIENT_HEADER = 'x-captcha-client';

export interface CaptchaChallengeDto {
  token: string;
  svg: string;
}

export interface SendSMSCaptchaResponseDto {
  success: true;
}

export interface ChangePasswordRequestDto {
  current_password: string;
  new_password: string;
}

export interface ResetPasswordRequestDto {
  phoneNumber: string;
  newPassword: string;
  smsCaptchaCode: string;
}
