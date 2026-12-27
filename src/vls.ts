export interface VlsCellLike {
  index: number;
  bank: "FWD" | "AFT";
}

export interface VlsGeometryConfig {
  columns: number;
  loadingPermutation: number;
  gridSize: number;
  isolationStartsAt: number;
  maximumIsolationFraction: number;
}

export function vlsCellDistance(a: number, b: number, columns: number) {
  if (a < 0 || b < 0) return Number.POSITIVE_INFINITY;
  return Math.max(
    Math.abs(Math.floor(a / columns) - Math.floor(b / columns)),
    Math.abs((a % columns) - (b % columns)),
  );
}

export function vlsLoadOrder<T extends VlsCellLike>(
  cells: T[],
  config: VlsGeometryConfig,
) {
  const bankOrder = (bank: T["bank"]) =>
    cells
      .filter((cell) => cell.bank === bank)
      .sort(
        (a, b) =>
          ((a.index * config.loadingPermutation) % config.gridSize) -
          ((b.index * config.loadingPermutation) % config.gridSize),
      );
  const forward = bankOrder("FWD"),
    aft = bankOrder("AFT"),
    order: T[] = [];
  for (let index = 0; index < Math.max(forward.length, aft.length); index++) {
    if (forward[index]) order.push(forward[index]);
    if (aft[index]) order.push(aft[index]);
  }
  return order;
}

export function allocateVlsLoadout(
  capacity: number,
  requestedMr: number,
  requestedEr: number,
  requestedRcs = 0,
) {
  const mrReq = Math.max(0, requestedMr);
  const erReq = Math.max(0, requestedEr);
  const rcsReq = Math.max(0, requestedRcs);
  const total = mrReq + erReq + rcsReq;
  const scale = total > capacity ? capacity / total : 1;
  const mrTarget = Math.min(capacity, Math.floor(mrReq * scale));
  const erTarget = Math.min(capacity - mrTarget, Math.floor(erReq * scale));
  const rcsTarget = Math.min(capacity - mrTarget - erTarget, Math.floor(rcsReq * scale));
  const remainder = Math.min(
    capacity - mrTarget - erTarget - rcsTarget,
    total > 0 ? Math.round(Math.min(capacity, total) - mrTarget - erTarget - rcsTarget) : 0,
  );
  if (rcsReq === 0) {
    return {
      mr: mrTarget + (mrReq >= erReq ? remainder : 0),
      er: erTarget + (mrReq < erReq ? remainder : 0),
      rcs: 0,
    };
  }
  const addMr = mrReq >= erReq && mrReq >= rcsReq ? remainder : 0;
  const addEr = addMr === 0 && erReq >= rcsReq ? remainder : 0;
  const addRcs = addMr === 0 && addEr === 0 ? remainder : 0;
  return {
    mr: mrTarget + addMr,
    er: erTarget + addEr,
    rcs: rcsTarget + addRcs,
  };
}

export function desiredDisabledCells(
  cellCount: number,
  health: number,
  config: VlsGeometryConfig,
) {
  if (health <= 0.05) return cellCount;
  if (health >= config.isolationStartsAt) return 0;
  return Math.ceil(
    ((config.isolationStartsAt - health) / (config.isolationStartsAt - 0.05)) *
      cellCount *
      config.maximumIsolationFraction,
  );
}
