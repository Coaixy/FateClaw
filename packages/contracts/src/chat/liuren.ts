function fields(v: unknown) {
  return v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}
/** Each general map is indexed by earth palace. Find the sky branch over it first.
 * The engine's current general is not necessarily the daytime general. */
export function liurenGenerals(data: unknown, branch: string | undefined) {
  const board = fields(data);
  const sky = fields(fields(board.tianDiPan).tianPan);
  const keys = branch ? Object.keys(sky).filter((k) => sky[k] === branch) : [];
  const byTime = fields(board.yinYangGuiRen);
  function lookup(raw: unknown) {
    const row = fields(raw),
      key = keys[0];
    if (keys.length !== 1 || !Object.hasOwn(row, key)) return;
    return typeof row[key] === 'string' ? row[key] : undefined;
  }
  return { day: lookup(byTime.yangGuiRen), night: lookup(byTime.yinGuiRen) };
}
