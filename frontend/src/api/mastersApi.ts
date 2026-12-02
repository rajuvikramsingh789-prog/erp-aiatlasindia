import type {
  BalanceType,
  CompanyMaster,
  GodownMaster,
  InventoryItemMaster,
  LedgerGroupType,
  LedgerMaster,
} from '../types/erp';
import { fetchJson } from './client';

export async function saveCompanyProfile(payload: {
  companyName: string;
  gstin?: string;
  address?: string;
  stateName?: string;
  bankName?: string;
  bankAccountNo?: string;
  bankIfsc?: string;
  upiId?: string;
}): Promise<unknown> {
  return fetchJson('/api/company', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchCompanies(): Promise<{ company: CompanyMaster | null; companies: CompanyMaster[] }> {
  return fetchJson('/api/companies');
}

export async function saveCompanyMaster(payload: {
  id?: number;
  companyCode?: string;
  companyName: string;
  gstin?: string;
  address?: string;
  city?: string;
  stateName?: string;
  bankName?: string;
  bankAccountNo?: string;
  bankIfsc?: string;
  upiId?: string;
  allowNegativeStock?: boolean;
}): Promise<{ company: CompanyMaster }> {
  if (payload.id) {
    return fetchJson(`/api/companies/${payload.id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }
  return fetchJson('/api/companies', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function activateCompanyMaster(companyId: number): Promise<{ company: CompanyMaster }> {
  return fetchJson(`/api/companies/${companyId}/activate`, { method: 'PATCH' });
}

export async function fetchLedgers(group?: string): Promise<LedgerMaster[]> {
  const query = group && group !== 'All' ? `?group=${encodeURIComponent(group)}` : '';
  const res = await fetchJson<{ ledgers: LedgerMaster[] }>(`/api/ledgers${query}`);
  return res.ledgers || [];
}

export async function saveLedgerMaster(payload: {
  id?: number;
  ledgerName: string;
  ledgerGroup: LedgerGroupType;
  gstin?: string;
  stateName?: string;
  city?: string;
  contactPerson?: string;
  phone?: string;
  email?: string;
  creditLimit?: number;
  creditDays?: number;
  openingBalance?: number;
  openingBalanceType?: BalanceType;
}): Promise<unknown> {
  if (payload.id) {
    return fetchJson(`/api/ledgers/${payload.id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }
  return fetchJson('/api/ledgers', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function deleteLedgerMaster(id: number): Promise<void> {
  await fetchJson(`/api/ledgers/${id}`, { method: 'DELETE' });
}

export async function fetchGodowns(): Promise<GodownMaster[]> {
  const res = await fetchJson<{ godowns: GodownMaster[] }>('/api/godowns');
  return res.godowns || [];
}

export async function saveGodownMaster(payload: {
  id?: number;
  godownCode?: string;
  name: string;
  address?: string;
  city?: string;
  stateName?: string;
  isPrimary?: boolean;
}): Promise<unknown> {
  if (payload.id) {
    return fetchJson(`/api/godowns/${payload.id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }
  return fetchJson('/api/godowns', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function deleteGodownMaster(id: number): Promise<void> {
  await fetchJson(`/api/godowns/${id}`, { method: 'DELETE' });
}

export async function fetchInventoryItemsMaster(): Promise<InventoryItemMaster[]> {
  const res = await fetchJson<{ items: InventoryItemMaster[] }>('/api/inventory/items');
  return res.items || [];
}

export async function saveInventoryItemMaster(payload: {
  sku: string;
  itemName: string;
  category: string;
  hsnSac: string;
  uom: string;
  taxRate: number;
  unitCost: number;
  sellingPrice: number;
  reorderLevel: number;
  safetyStock: number;
  leadTimeDays: number;
  openingStock: number;
  currentStock: number;
  monthlyVelocity: number;
  godownName?: string;
  storageBin?: string;
}): Promise<unknown> {
  return fetchJson('/api/inventory/items', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function deleteInventoryItemMaster(id: number): Promise<void> {
  await fetchJson(`/api/inventory/items/${id}`, { method: 'DELETE' });
}

export async function upsertInventorySku(payload: {
  skuCode: string;
  productName: string;
  category: string;
  unit: string;
  unitCost: number;
  currentStock: number;
  monthlyVelocity: number;
  leadTimeDays: number;
  safetyStockBuffer: number;
  storageLocation?: string;
}): Promise<{ id: string; skuCode: string }> {
  return fetchJson('/api/inventory/skus', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
