import type { UserDto } from '@fateclaw/contracts/auth';

import type { User } from '#shared/types';
import { maskPhoneNumber } from '#modules/user/phone';

export function toUserDto(user: User): UserDto {
  const phoneMasked = user.phone ? maskPhoneNumber(user.phone) : null;
  return {
    id: user.id,
    phone: phoneMasked,
    phone_masked: phoneMasked,
    phone_verified: user.phone_verified,
    has_password: Boolean(user.password_hash),
    role: user.role,
    purchased_coins: user.purchased_coins,
    bonus_coins: user.bonus_coins,
    reserved_coins: user.reserved_coins,
    created_at: user.created_at,
  };
}
