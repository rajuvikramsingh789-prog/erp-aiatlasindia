import { useCallback, useEffect, useState } from 'react';
import {
  activateCompanyMaster,
  deleteGodownMaster,
  deleteInventoryItemMaster,
  deleteLedgerMaster,
  fetchCompanies,
  fetchGodowns,
  fetchInventoryItemsMaster,
  fetchLedgers,
  saveCompanyMaster,
  saveGodownMaster,
  saveInventoryItemMaster,
  saveLedgerMaster,
} from '../../../utils/api';
import type {
  BalanceType,
  CompanyMaster,
  GodownMaster,
  InventoryItemMaster,
  LedgerGroupType,
  LedgerMaster,
} from '../../../types/erp';

export interface CompanyFormState {
  id: number | undefined;
  companyCode: string;
  companyName: string;
  gstin: string;
  city: string;
  stateName: string;
  bankName: string;
  bankAccountNo: string;
  bankIfsc: string;
  upiId: string;
  allowNegativeStock: boolean;
}

export interface LedgerFormState {
  id: number | undefined;
  ledgerName: string;
  ledgerGroup: LedgerGroupType;
  gstin: string;
  stateName: string;
  city: string;
  contactPerson: string;
  phone: string;
  creditLimit: number;
  openingBalance: number;
  openingBalanceType: BalanceType;
}

export interface ItemFormState {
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
  monthlyVelocity: number;
  godownName: string;
  storageBin: string;
}

export interface GodownFormState {
  id: number | undefined;
  godownCode: string;
  name: string;
  city: string;
  stateName: string;
  address: string;
  isPrimary: boolean;
}

export const INITIAL_COMPANY_FORM: CompanyFormState = {
  id: undefined,
  companyCode: '',
  companyName: '',
  gstin: '',
  city: '',
  stateName: '',
  bankName: '',
  bankAccountNo: '',
  bankIfsc: '',
  upiId: '',
  allowNegativeStock: false,
};

export const INITIAL_LEDGER_FORM: LedgerFormState = {
  id: undefined,
  ledgerName: '',
  ledgerGroup: 'Sundry Debtors',
  gstin: '',
  stateName: '',
  city: '',
  contactPerson: '',
  phone: '',
  creditLimit: 0,
  openingBalance: 0,
  openingBalanceType: 'Dr',
};

export const INITIAL_ITEM_FORM: ItemFormState = {
  sku: '',
  itemName: '',
  category: 'Electronics',
  hsnSac: '',
  uom: 'PCS',
  taxRate: 18,
  unitCost: 0,
  sellingPrice: 0,
  reorderLevel: 10,
  safetyStock: 5,
  leadTimeDays: 14,
  openingStock: 0,
  monthlyVelocity: 0,
  godownName: '',
  storageBin: '',
};

export const INITIAL_GODOWN_FORM: GodownFormState = {
  id: undefined,
  godownCode: '',
  name: '',
  city: '',
  stateName: '',
  address: '',
  isPrimary: false,
};

export function useMastersData(onDataChanged?: () => Promise<void>) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [companies, setCompanies] = useState<CompanyMaster[]>([]);
  const [activeCompany, setActiveCompany] = useState<CompanyMaster | null>(null);
  const [ledgers, setLedgers] = useState<LedgerMaster[]>([]);
  const [ledgerGroupFilter, setLedgerGroupFilter] = useState<string>('All');
  const [items, setItems] = useState<InventoryItemMaster[]>([]);
  const [godowns, setGodowns] = useState<GodownMaster[]>([]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [compRes, ledRes, itemRes, godRes] = await Promise.all([
        fetchCompanies(),
        fetchLedgers(ledgerGroupFilter),
        fetchInventoryItemsMaster(),
        fetchGodowns(),
      ]);
      setCompanies(compRes.companies);
      setActiveCompany(compRes.company);
      setLedgers(ledRes);
      setItems(itemRes);
      setGodowns(godRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load master records from backend');
    } finally {
      setLoading(false);
    }
  }, [ledgerGroupFilter]);

  useEffect(() => {
    let mounted = true;
    Promise.all([
      fetchCompanies(),
      fetchLedgers(ledgerGroupFilter),
      fetchInventoryItemsMaster(),
      fetchGodowns(),
    ])
      .then(([compRes, ledRes, itemRes, godRes]) => {
        if (!mounted) return;
        setCompanies(compRes.companies);
        setActiveCompany(compRes.company);
        setLedgers(ledRes);
        setItems(itemRes);
        setGodowns(godRes);
        setError(null);
      })
      .catch((err) => {
        if (mounted) {
          setError(err instanceof Error ? err.message : 'Unable to load master records');
        }
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [ledgerGroupFilter]);

  const notifyRefresh = useCallback(async () => {
    await loadAll();
    if (onDataChanged) await onDataChanged();
  }, [loadAll, onDataChanged]);

  const runMutation = useCallback(
    async (fn: () => Promise<unknown>, fallbackError: string): Promise<boolean> => {
      setError(null);
      try {
        await fn();
        await notifyRefresh();
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : fallbackError);
        return false;
      }
    },
    [notifyRefresh]
  );

  return {
    loading,
    error,
    setError,
    companies,
    activeCompany,
    ledgers,
    ledgerGroupFilter,
    setLedgerGroupFilter,
    items,
    godowns,
    loadAll,
    saveCompany: (form: CompanyFormState) => runMutation(() => saveCompanyMaster(form), 'Failed to save company'),
    activateCompany: (id: number) =>
      runMutation(() => activateCompanyMaster(id), 'Failed to activate company'),
    saveLedger: (form: LedgerFormState) => runMutation(() => saveLedgerMaster(form), 'Failed to save ledger'),
    removeLedger: (id: number) => runMutation(() => deleteLedgerMaster(id), 'Delete failed'),
    saveItem: (form: ItemFormState) =>
      runMutation(
        () => saveInventoryItemMaster({ ...form, currentStock: form.openingStock }),
        'Failed to save inventory item'
      ),
    removeItem: (id: number) => runMutation(() => deleteInventoryItemMaster(id), 'Delete failed'),
    saveGodown: (form: GodownFormState) => runMutation(() => saveGodownMaster(form), 'Failed to save godown'),
    removeGodown: (id: number) => runMutation(() => deleteGodownMaster(id), 'Delete failed'),
  };
}
