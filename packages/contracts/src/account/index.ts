export interface AccountDto {
  id: string;
  user_id: string;
  name: string;
  base_url: string;
  enabled: boolean;
  created_at: string;
  owner_id: string | null;
}

export interface AccountSoulDto {
  sha256?: string;
  edit_enabled: boolean;
  content: string;
}

export interface QrCodeResultDto {
  qrcode: string;
  qrcode_url: string;
}

export type QrCodeStatus = 'wait' | 'scaned' | 'expired' | 'confirmed';

export interface QrCodeStatusResultDto {
  status: QrCodeStatus;
}
