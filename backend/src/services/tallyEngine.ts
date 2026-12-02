import { getTallySyncDashboard, type DbClient } from '../../../database/src/index.ts';
import type { TallyConnectorClient, TallyPingResult } from '../../../tally-connector/src/index.ts';
import {
  getGroundedSchemaMetadata,
  processGroundedCopilotQuery,
  type CopilotQueryPayload,
  type GroundedSchemaMetadata,
} from './aiAssistant.ts';
import { computeInventoryIntelligence } from './inventoryIntelligence.ts';

export type { CopilotQueryPayload, GroundedSchemaMetadata };

export async function getAiSchemaMetadata(db: DbClient): Promise<GroundedSchemaMetadata> {
  return getGroundedSchemaMetadata(db);
}

export async function getGroundedTallySyncOverview(
  db: DbClient,
  tallyClient: TallyConnectorClient,
  options?: { probeTally?: boolean }
): Promise<Awaited<ReturnType<typeof getTallySyncDashboard>> & { tallyServer?: TallyPingResult }> {
  const dashboard = await getTallySyncDashboard(db);
  if (options?.probeTally) {
    const tallyServer = await tallyClient.ping();
    return { ...dashboard, tallyServer };
  }
  return dashboard;
}

export async function processCopilotQuery(db: DbClient, queryText: string): Promise<CopilotQueryPayload> {
  return processGroundedCopilotQuery(db, queryText);
}

export async function computeInventoryPredictions(
  db: DbClient,
  demandSurgeActive: boolean,
  category: string = 'All',
  lookbackDays: number = 90
) {
  return computeInventoryIntelligence(db, {
    demandSurgeActive,
    category,
    lookbackDays,
  });
}

export interface RoiInput {
  monthlyInvoices: number;
  activeSKUs: number;
  manualHoursPerWeek: number;
  inventoryHoldingLakhs: number;
}

export function computeRoiMetrics(input: RoiInput) {
  const weeksPerYear = 50;
  const accountantHourlyCost = 480;

  const annualManualHours = input.manualHoursPerWeek * weeksPerYear;
  const annualHoursSaved = Math.round(annualManualHours * 0.82);
  const directLaborSaved = annualHoursSaved * accountantHourlyCost;

  const deadStockPercent = 0.14;
  const deadStockReduction = 0.30;
  const unlockedCapitalLakhs = Number((input.inventoryHoldingLakhs * deadStockPercent * deadStockReduction).toFixed(1));
  const unlockedCapitalINR = unlockedCapitalLakhs * 100000;
  const carryingCostSaved = Math.round(unlockedCapitalINR * 0.125);
  const itcLossPrevented = Math.round(input.monthlyInvoices * 12 * 68);
  const totalAnnualValue = directLaborSaved + carryingCostSaved + itcLossPrevented;

  const estimatedAnnualSoftwareCost =
    input.monthlyInvoices < 600 ? 54000 : input.monthlyInvoices < 2500 ? 120000 : 240000;
  const paybackMonths = Number(((estimatedAnnualSoftwareCost / Math.max(1, totalAnnualValue)) * 12).toFixed(1));

  let recommendedStack = {
    tier: 'Tier 1: Tally XML Autonomous Bot',
    summary: 'Local on-premise XML daemon configured with port 9000 connector.',
    deploymentTime: '48 Hours',
    bestFor: 'Micro & Small Distributors (1-2 Accounting seats)',
  };

  if (input.monthlyInvoices >= 2500 || input.inventoryHoldingLakhs >= 600) {
    recommendedStack = {
      tier: 'Tier 3: Enterprise OData & Multi-Branch Cluster',
      summary: 'Distributed Service Layer with real-time webhooks, multi-warehouse sync & SAP/Tally bridge.',
      deploymentTime: '2-3 Weeks',
      bestFor: 'Mid-Market Enterprise (5+ Branches & Regional Hubs)',
    };
  } else if (input.monthlyInvoices >= 600 || input.inventoryHoldingLakhs >= 100) {
    recommendedStack = {
      tier: 'Tier 2: Hybrid TDL & OCR Pipeline',
      summary: 'High-speed OCR parser + TDL event listeners with automated GSTR-2B reconciliation.',
      deploymentTime: '5-7 Days',
      bestFor: 'Growing SMEs (10-50 team members, fast SKU churn)',
    };
  }

  return {
    ...input,
    annualManualHours,
    annualHoursSaved,
    directLaborSaved,
    unlockedCapitalLakhs,
    unlockedCapitalINR,
    carryingCostSaved,
    itcLossPrevented,
    totalAnnualValue,
    paybackMonths,
    recommendedStack,
  };
}
