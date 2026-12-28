export interface ProfileSoulDto {
  sha256: string;
  edit_enabled: boolean;
  content: string;
}

export interface TurnPermissionsDto {
  memory: boolean;
  soul: boolean;
}
