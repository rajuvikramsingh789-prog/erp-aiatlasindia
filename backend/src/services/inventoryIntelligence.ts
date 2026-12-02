import type { DatabaseSync } from 'node:sqlite';
import { getActiveCompany } from '../../../database/src/index.ts';

interface InventoryRow {
  id: number;
  sku: string;
  item_name: string;
  category: string;
  hsn_sac: string;
  uom: string;
  tax_rate: number;
  unit_cost: number;
  reorder_level: number;
  safety_stock: number;
  lead_time_days: number;
  current_stock: number;
  godown_name: string | null;
  storage_bin: string;
}

interface OutMovementAggRow {
  item_id: number;
  total_out_qty: number;
  movement_count: number;
  distinct_days: number;
  first_out_at: string | null;
  last_out_at: string | null;
}

interface InMovementAggRow {
  item_id: number;
  total_in_qty: number;
  movement_count: number;
  last_in_at: string | null;
}

interface DailyOutRow {
  item_id: number;
  move_day: string;
  day_qty: number;
}

export type HistoryConfidenceLevel = 'high' | 'moderate' | 'insufficient' | 'none';

export interface InventoryIntelligenceItem {
  id: string;
  skuCode: string;
  productName: string;
  category: string;
  hsnSac: string;
  unit: string;
  taxRate: number;
  unitCost: number;
  currentStock: number;
  reorderLevel: number;
  leadTimeDays: number;
  safetyStockBuffer: number;
  storageLocation: string;
  lookbackDays: number;
  lookbackStartDate: string;
  lookbackEndDate: string;
  observedSpanDays: number;
  historicalOutQty: number;
  outMovementCount: number;
  distinctOutDays: number;
  historicalInQty: number;
  inMovementCount: number;
  firstOutDate: string | null;
  lastOutDate: string | null;
  lastInDate: string | null;
  actualDailyBurnRate: number;
  effectiveDailyBurnRate: number;
  dailyDemandStdDev: number;
  effectiveMonthlyVelocity: number;
  dailyVelocity: number;
  daysOfInventory: number | null;
  dynamicReorderPoint: number;
  historyConfidence: HistoryConfidenceLevel;
  hasSufficientHistory: boolean;
  insufficientHistoryReason: string | null;
  status: 'critical' | 'reorder' | 'healthy' | 'deadstock' | 'no_burn_history';
  statusLabel: string;
  recommendedOrderQty: number;
  stockoutDateFormatted: string;
  capitalTiedUp: number;
}

function parseMovedAtMs(movedAt: string): number {
  if (/^\d{4}-\d{2}-\d{2}$/.test(movedAt)) {
    return new Date(`${movedAt}T00:00:00.000Z`).getTime();
  }
  return new Date(movedAt.includes('T') ? movedAt : movedAt.replace(' ', 'T') + 'Z').getTime();
}

function assessHistorySufficiency(
  outMovementCount: number,
  distinctOutDays: number,
  observedSpanDays: number,
  lookbackDays: number
): {
  historyConfidence: HistoryConfidenceLevel;
  hasSufficientHistory: boolean;
  insufficientHistoryReason: string | null;
} {
  if (outMovementCount === 0) {
    return {
      historyConfidence: 'none',
      hasSufficientHistory: false,
      insufficientHistoryReason: `No OUT stock_movements recorded in the last ${lookbackDays} days; velocity cannot be projected.`,
    };
  }
  if (outMovementCount < 3 || distinctOutDays < 2 || observedSpanDays < 7) {
    return {
      historyConfidence: 'insufficient',
      hasSufficientHistory: false,
      insufficientHistoryReason: `Insufficient history: ${outMovementCount} OUT movement(s) across ${distinctOutDays} day(s) (${observedSpanDays}d span). Minimum 3 OUT movements over 7+ days recommended for reliable burn rate.`,
    };
  }
  if (outMovementCount >= 5 && distinctOutDays >= 3 && observedSpanDays >= 21) {
    return {
      historyConfidence: 'high',
      hasSufficientHistory: true,
      insufficientHistoryReason: null,
    };
  }
  return {
    historyConfidence: 'moderate',
    hasSufficientHistory: true,
    insufficientHistoryReason: null,
  };
}

/**
 * Calculates actual stock burn rate, demand variability, days-of-cover,
 * reorder points, and history-sufficiency flags directly from `stock_movements`.
 */
export function computeInventoryIntelligence(
  db: DatabaseSync,
  options?: { demandSurgeActive?: boolean; category?: string; lookbackDays?: number }
): InventoryIntelligenceItem[] {
  const company = getActiveCompany(db);
  if (!company) return [];

  const demandSurgeActive = Boolean(options?.demandSurgeActive);
  const category = options?.category || 'All';
  const lookbackDays = Math.min(365, Math.max(7, Number(options?.lookbackDays || 90)));

  const clauses = ['i.company_id = ?'];
  const params: (string | number)[] = [company.id];
  if (category !== 'All') {
    clauses.push('i.category = ?');
    params.push(category);
  }

  const rows = db
    .prepare(
      `SELECT i.*, g.name as godown_name
       FROM inventory_items i
       LEFT JOIN godowns g ON g.id = i.primary_godown_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY i.sku ASC`
    )
    .all(...params) as unknown as InventoryRow[];

  const nowMs = Date.now();
  const lookbackEndDate = new Date(nowMs).toISOString().slice(0, 10);
  const lookbackStartDate = new Date(nowMs - lookbackDays * 86400000).toISOString().slice(0, 10);

  const outAggRows = db
    .prepare(
      `SELECT
         item_id,
         COALESCE(SUM(quantity), 0) as total_out_qty,
         COUNT(*) as movement_count,
         COUNT(DISTINCT substr(moved_at, 1, 10)) as distinct_days,
         MIN(moved_at) as first_out_at,
         MAX(moved_at) as last_out_at
       FROM stock_movements
       WHERE company_id = ? AND movement_type = 'OUT' AND substr(moved_at, 1, 10) >= ?
       GROUP BY item_id`
    )
    .all(company.id, lookbackStartDate) as unknown as OutMovementAggRow[];

  const inAggRows = db
    .prepare(
      `SELECT
         item_id,
         COALESCE(SUM(quantity), 0) as total_in_qty,
         COUNT(*) as movement_count,
         MAX(moved_at) as last_in_at
       FROM stock_movements
       WHERE company_id = ? AND movement_type = 'IN' AND substr(moved_at, 1, 10) >= ?
       GROUP BY item_id`
    )
    .all(company.id, lookbackStartDate) as unknown as InMovementAggRow[];

  const dailyOutRows = db
    .prepare(
      `SELECT
         item_id,
         substr(moved_at, 1, 10) as move_day,
         COALESCE(SUM(quantity), 0) as day_qty
       FROM stock_movements
       WHERE company_id = ? AND movement_type = 'OUT' AND substr(moved_at, 1, 10) >= ?
       GROUP BY item_id, substr(moved_at, 1, 10)`
    )
    .all(company.id, lookbackStartDate) as unknown as DailyOutRow[];

  const outAggMap = new Map(outAggRows.map((a) => [a.item_id, a]));
  const inAggMap = new Map(inAggRows.map((a) => [a.item_id, a]));
  const dailyOutMap = new Map<number, number[]>();
  for (const d of dailyOutRows) {
    const arr = dailyOutMap.get(d.item_id) ?? [];
    arr.push(Number(d.day_qty));
    dailyOutMap.set(d.item_id, arr);
  }

  const surgeMultiplier = demandSurgeActive ? 1.4 : 1.0;

  return rows.map((sku) => {
    const outAgg = outAggMap.get(sku.id);
    const inAgg = inAggMap.get(sku.id);
    const historicalOutQty = outAgg ? Number(outAgg.total_out_qty) : 0;
    const outMovementCount = outAgg ? Number(outAgg.movement_count) : 0;
    const distinctOutDays = outAgg ? Number(outAgg.distinct_days) : 0;
    const historicalInQty = inAgg ? Number(inAgg.total_in_qty) : 0;
    const inMovementCount = inAgg ? Number(inAgg.movement_count) : 0;

    let observedSpanDays = 0;
    let actualDailyBurnRate = 0;
    if (outMovementCount > 0 && outAgg?.first_out_at) {
      const firstMs = parseMovedAtMs(outAgg.first_out_at);
      const elapsedDays = Number.isNaN(firstMs)
        ? lookbackDays
        : Math.max(1, Math.ceil((nowMs - firstMs) / 86400000));
      observedSpanDays = Math.min(lookbackDays, elapsedDays);
      actualDailyBurnRate = Number((historicalOutQty / observedSpanDays).toFixed(4));
    }

    const dayBuckets = dailyOutMap.get(sku.id) ?? [];
    let dailyDemandStdDev = 0;
    if (dayBuckets.length >= 2) {
      const mean = dayBuckets.reduce((s, v) => s + v, 0) / dayBuckets.length;
      const variance = dayBuckets.reduce((s, v) => s + (v - mean) ** 2, 0) / dayBuckets.length;
      dailyDemandStdDev = Number(Math.sqrt(variance).toFixed(3));
    }

    const { historyConfidence, hasSufficientHistory, insufficientHistoryReason } = assessHistorySufficiency(
      outMovementCount,
      distinctOutDays,
      observedSpanDays,
      lookbackDays
    );

    const effectiveDailyBurnRate = Number((actualDailyBurnRate * surgeMultiplier).toFixed(4));
    const effectiveMonthlyVelocity = Math.round(effectiveDailyBurnRate * 30);

    const daysOfInventory =
      effectiveDailyBurnRate > 0 ? Math.max(0, Math.round(sku.current_stock / effectiveDailyBurnRate)) : null;

    const variabilitySafety =
      hasSufficientHistory && dailyDemandStdDev > 0
        ? Math.round(dailyDemandStdDev * Math.sqrt(Math.max(1, sku.lead_time_days)))
        : 0;
    const effectiveSafetyStock = Math.max(
      sku.safety_stock,
      variabilitySafety > 0 ? Math.min(sku.safety_stock + variabilitySafety, Math.max(sku.safety_stock * 2, variabilitySafety)) : 0
    );

    const dynamicReorderPoint = Math.max(
      sku.reorder_level,
      Math.round(
        effectiveDailyBurnRate * sku.lead_time_days +
          effectiveSafetyStock * (demandSurgeActive ? 1.3 : 1.0)
      )
    );

    let status: InventoryIntelligenceItem['status'];
    let statusLabel: string;

    if (sku.current_stock <= 0) {
      status = 'critical';
      statusLabel = 'Out of Stock';
    } else if (
      (dynamicReorderPoint > 0 && sku.current_stock <= dynamicReorderPoint * 0.75) ||
      (daysOfInventory !== null && daysOfInventory <= sku.lead_time_days)
    ) {
      status = 'critical';
      statusLabel = 'Critical Reorder';
    } else if (dynamicReorderPoint > 0 && sku.current_stock <= dynamicReorderPoint) {
      status = 'reorder';
      statusLabel = 'Reorder Advised';
    } else if (daysOfInventory !== null && daysOfInventory > 180) {
      status = 'deadstock';
      statusLabel = 'Overstock / Slow Mover';
    } else if (outMovementCount === 0) {
      status = 'no_burn_history';
      statusLabel = 'No OUT Movements';
    } else {
      status = 'healthy';
      statusLabel = hasSufficientHistory ? 'Healthy Cover' : 'Healthy (Low History)';
    }

    const targetCycleDays = Math.max(45, sku.lead_time_days + 30);
    let recommendedOrderQty = 0;
    if (status === 'critical' || status === 'reorder') {
      if (effectiveDailyBurnRate > 0) {
        recommendedOrderQty = Math.max(
          1,
          Math.ceil(targetCycleDays * effectiveDailyBurnRate + effectiveSafetyStock - sku.current_stock)
        );
      } else if (sku.reorder_level + sku.safety_stock > sku.current_stock) {
        recommendedOrderQty = Math.max(
          1,
          Math.ceil(sku.reorder_level + sku.safety_stock - sku.current_stock)
        );
      }
    }

    const stockoutDateFormatted =
      daysOfInventory !== null
        ? new Date(nowMs + daysOfInventory * 86400000).toLocaleDateString('en-IN', {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
          })
        : 'No OUT Burn Data';

    const storageLocation = [sku.godown_name, sku.storage_bin].filter(Boolean).join(' • ');

    return {
      id: String(sku.id),
      skuCode: sku.sku,
      productName: sku.item_name,
      category: sku.category,
      hsnSac: sku.hsn_sac,
      unit: sku.uom,
      taxRate: sku.tax_rate,
      unitCost: sku.unit_cost,
      currentStock: sku.current_stock,
      reorderLevel: sku.reorder_level,
      leadTimeDays: sku.lead_time_days,
      safetyStockBuffer: sku.safety_stock,
      storageLocation,
      lookbackDays,
      lookbackStartDate,
      lookbackEndDate,
      observedSpanDays,
      historicalOutQty,
      outMovementCount,
      distinctOutDays,
      historicalInQty,
      inMovementCount,
      firstOutDate: outAgg?.first_out_at ?? null,
      lastOutDate: outAgg?.last_out_at ?? null,
      lastInDate: inAgg?.last_in_at ?? null,
      actualDailyBurnRate,
      effectiveDailyBurnRate,
      dailyDemandStdDev,
      effectiveMonthlyVelocity,
      dailyVelocity: effectiveDailyBurnRate,
      daysOfInventory,
      dynamicReorderPoint,
      historyConfidence,
      hasSufficientHistory,
      insufficientHistoryReason,
      status,
      statusLabel,
      recommendedOrderQty,
      stockoutDateFormatted,
      capitalTiedUp: Math.round(sku.current_stock * sku.unit_cost * 100) / 100,
    };
  });
}
