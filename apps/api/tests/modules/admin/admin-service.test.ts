import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockCreateUser,
  mockGetUserById,
  mockGetUserByPhone,
  mockUpdateUserPasswordHash,
} = vi.hoisted(() => ({
  mockCreateUser: vi.fn(),
  mockGetUserById: vi.fn(),
  mockGetUserByPhone: vi.fn(),
  mockUpdateUserPasswordHash: vi.fn(),
}));

vi.mock('#infrastructure/db', () => ({
  createUser: mockCreateUser,
  getUserById: mockGetUserById,
  getUserByPhone: mockGetUserByPhone,
  updateUserPasswordHash: mockUpdateUserPasswordHash,
}));

import {
  createAdminUser,
  resetAdminUserPassword,
} from '#modules/admin/admin-service';

describe('createAdminUser', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUserByPhone.mockResolvedValue(undefined);
    mockCreateUser.mockResolvedValue(undefined);
  });

  it('normalizes phone and persists a hashed admin-created user', async () => {
    const result = await createAdminUser({
      phone: '+86 138-0013-8000',
      password: 'initial-password',
      role: 'creator',
      phoneVerified: true,
    });

    expect(result.id).toEqual(expect.any(String));
    expect(mockGetUserByPhone).toHaveBeenCalledWith('13800138000');
    expect(mockCreateUser).toHaveBeenCalledWith(
      expect.objectContaining({
        id: result.id,
        phone: '13800138000',
        phone_verified: true,
        role: 'creator',
        purchased_coins: 0,
        bonus_coins: 0,
        reserved_coins: 0,
      }),
    );
    const created = mockCreateUser.mock.calls[0]?.[0];
    expect(created.password_hash).not.toBe('initial-password');
    expect(created.password_hash).toEqual(expect.stringMatching(/^\$2/));
  });

  it('rejects duplicate phones before hashing', async () => {
    mockGetUserByPhone.mockResolvedValue({ id: 'existing-user' });

    await expect(
      createAdminUser({
        phone: '13800138000',
        password: 'initial-password',
        role: 'consumer',
        phoneVerified: true,
      }),
    ).rejects.toThrow('该手机号已存在');

    expect(mockCreateUser).not.toHaveBeenCalled();
  });
});

describe('resetAdminUserPassword', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUserById.mockResolvedValue({
      id: 'user-1',
      password_hash: 'old-hash',
      auth_token_version: 2,
    });
    mockUpdateUserPasswordHash.mockResolvedValue({
      id: 'user-1',
      password_hash: 'next-hash',
      auth_token_version: 3,
    });
  });

  it('hashes the new password and returns the bumped auth token version', async () => {
    await expect(
      resetAdminUserPassword({
        userId: 'user-1',
        password: 'new-password',
      }),
    ).resolves.toEqual({
      id: 'user-1',
      auth_token_version: 3,
    });

    expect(mockGetUserById).toHaveBeenCalledWith('user-1');
    expect(mockUpdateUserPasswordHash).toHaveBeenCalledWith(
      'user-1',
      expect.stringMatching(/^\$2/),
    );
    expect(mockUpdateUserPasswordHash.mock.calls[0]?.[1]).not.toBe(
      'new-password',
    );
  });

  it('rejects missing users before hashing', async () => {
    mockGetUserById.mockResolvedValue(undefined);

    await expect(
      resetAdminUserPassword({
        userId: 'missing-user',
        password: 'new-password',
      }),
    ).rejects.toThrow('用户不存在');

    expect(mockUpdateUserPasswordHash).not.toHaveBeenCalled();
  });
});
