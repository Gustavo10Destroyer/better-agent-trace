import { DomainError } from "./errors.js";

const RANK_STEP = 1024;

export interface RankedItem {
  id: string;
  rank: number;
}

export function rankBetween(left: number, right?: number) {
  const candidate = right === undefined ? left + RANK_STEP : left + Math.floor((right - left) / 2);
  return candidate > left && Number.isSafeInteger(candidate) ? candidate : undefined;
}

export function planInsertion(siblings: RankedItem[], beforeId: string | null) {
  const index = beforeId === null ? siblings.length : siblings.findIndex((item) => item.id === beforeId);
  if (index < 0) throw new DomainError(409, "ORDER_CONFLICT", "The destination item is no longer in this list.");

  const left = siblings[index - 1]?.rank ?? 0;
  const right = siblings[index]?.rank;
  const candidate = rankBetween(left, right);
  if (candidate !== undefined) {
    return { rank: candidate, updates: [] };
  }

  const rank = (index + 1) * RANK_STEP;
  const updates = siblings.map((item, offset) => ({
    id: item.id,
    rank: (offset + (offset >= index ? 2 : 1)) * RANK_STEP,
  }));
  return { rank, updates };
}
