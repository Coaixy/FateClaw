/** V2 chart clocks are civil times at UTC+08. Do not inherit the host's time zone. */
export function chartClock(acceptedAt: Date) {
  const stamp = new Date(acceptedAt.getTime() + 8 * 3600_000).toISOString();
  return {
    date: stamp.slice(0, 10),
    hour: Number(stamp.slice(11, 13)),
    minute: Number(stamp.slice(14, 16)),
    dateTime: stamp.slice(0, 16),
  };
}
