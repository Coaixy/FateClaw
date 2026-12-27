import type { AgentProfile, PiThinkingLevel } from './index.js';
import type { ModelPreflight } from '../model-settings/index.js';

export interface SiteRoute {
  id: string;
  revision: string;
  scope: string;
  priority: number;
  chart: string;
  aliases: string[];
  isDefault: boolean;
}
export interface SitePlan {
  profile: Omit<AgentProfile, 'revision'>;
  skills: SiteRoute[];
  pool: {
    name: string;
    thinking: PiThinkingLevel;
    primary: string;
    input: number;
    output: number;
    nodes: Array<{
      id: string;
      weight: number;
      enabled: boolean;
      window: number | null;
    }>;
  };
}
export interface SiteReleaseList {
  version: string;
  current?: string;
  profile: number;
  model: number;
  plan: SitePlan;
  charts: string[];
  skills: Array<{
    id: string;
    name: string;
    draft: string;
    current: string | null;
    routing: number;
    description: string;
  }>;
  nodes: Array<{ id: string; name: string; model: string; ready: boolean }>;
  history: Array<{
    id: string;
    label: string;
    created: string;
    source: string | null;
    profile: number;
    model: number;
    skill_count: number;
    turns: number;
  }>;
}
export interface SitePreview {
  confirm: string;
  check: ModelPreflight;
  changes: string[];
  target: {
    primary: string;
    skills: string[];
    input: number;
    output: number;
    nodes: number;
  };
  released?: string;
}
