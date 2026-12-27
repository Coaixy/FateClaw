import { createHash } from 'node:crypto';
import type { AgentCapabilities } from '@fateclaw/contracts/agent';

export function releaseKey(value: unknown) {
  return createHash('sha256')
    .update(
      JSON.stringify(value, (_, v) =>
        v && typeof v === 'object' && !Array.isArray(v)
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, v[k]]),
            )
          : v,
      ),
    )
    .digest('hex');
}
export function liveReleaseKey(
  caps: AgentCapabilities,
  modelRevision?: number,
) {
  return releaseKey([
    12,
    caps.profile.revision,
    modelRevision,
    [...caps.charts].sort(),
    [...caps.skills].sort((a, b) => a.id.localeCompare(b.id)),
  ]);
}
