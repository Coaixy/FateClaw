export type ServiceAvailabilityDto = 'operational' | 'unavailable' | 'unknown';

export interface ServiceStatusSampleDto {
  checked_at: string;
  status: ServiceAvailabilityDto;
  latency_ms: number | null;
}

export interface ServiceStatusDetailsDto {
  status: ServiceAvailabilityDto;
  checked_at: string | null;
  latency_ms: number | null;
  check_interval_seconds: number;
  stale_after_seconds: number;
  history: ServiceStatusSampleDto[];
}

export interface ServiceStatusOverviewDto extends ServiceStatusDetailsDto {
  probe_kind?: 'http_head';
  token_usage?: ServiceTokenUsageDto;
}

export interface ServiceTokenUsageDto {
  total_tokens: number;
  today_tokens: number;
  updated_at: string;
  daily: { date: string; tokens: number }[];
}
