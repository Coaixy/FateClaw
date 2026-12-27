export const MAX_API_KEYS_PER_USER = 10;

export const API_KEY_LIVE_PREFIX = 'fc_live_';

export type ApiKeyStatus = 'active' | 'revoked';

export interface ApiKeyDto {
  id: string;
  name: string;
  key_prefix: string;
  last_four: string;
  status: ApiKeyStatus;
  last_used_at: string | null;
  created_at: string;
  expires_at: string | null;
}

export interface ApiKeyCreatedDto extends ApiKeyDto {
  key: string;
}

export interface CreateApiKeyRequest {
  name: string;
  expires_at?: string | null;
}

export interface ListApiKeysResponse {
  api_keys: ApiKeyDto[];
}
