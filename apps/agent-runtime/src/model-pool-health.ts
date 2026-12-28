import type { RoutingSample } from '@fateclaw/contracts/model-settings';
export function routingFactor(sample?: RoutingSample) {
  if (!sample) return 1;
  const { samples, failures, throttled, firstMs, pending, consecutive } =
    sample;
  const reliability = (samples - failures + 4) / (samples + 4 + 2 * throttled);
  const latency =
    firstMs === null
      ? 1
      : 1 /
        (1 + (Math.max(0, firstMs - 1000) / 3500) * Math.min(1, samples / 5));
  const pressure = 1 / (1 + pending * 0.25 + consecutive * 0.5);
  return Math.max(0.05, Math.min(1, reliability * latency * pressure));
}
