import {
  deleteGodownById,
  deleteInventoryItemById,
  deleteLedgerById,
  getActiveCompany,
  recordAiAuditLog,
  recordStockMovement,
  setActiveCompany,
  updateCompanyById,
  updateGodownById,
  updateLedgerById,
  upsertCompany,
  upsertGodown,
  upsertInventoryItem,
  upsertLedger,
  upsertUser,
  type LedgerGroup,
  type MovementType,
  type RoleName,
} from '../../../database/src/index.ts';
import {
  ensureActiveCompanyOrError,
  readJsonBody,
  sendJson,
  type RouteContext,
} from '../http/context.ts';
import { assertStrongPassword, hashPassword } from '../security/auth.ts';
import {
  assertEmail,
  assertEnum,
  assertNonEmptyString,
} from '../security/validation.ts';

export async function handleMastersRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, url, method, pathname, db, config, authUser } = ctx;

  // Companies
  if (method === 'GET' && (pathname === '/api/company' || pathname === '/api/companies')) {
    const companies = await db.queryAll('SELECT * FROM companies ORDER BY id ASC');
    const company = await getActiveCompany(db);
    sendJson(req, res, 200, { company, companies }, config);
    return true;
  }

  if (method === 'POST' && (pathname === '/api/company' || pathname === '/api/companies')) {
    const body = await readJsonBody<{
      companyCode?: string;
      companyName?: string;
      name?: string;
      gstin?: string;
      address?: string;
      city?: string;
      stateName?: string;
      bankName?: string;
      bankAccountNo?: string;
      bankIfsc?: string;
      upiId?: string;
      tallyVersion?: string;
      allowNegativeStock?: boolean;
    }>(req);

    const companyName = (body.companyName || body.name || '').trim();
    if (!companyName) {
      sendJson(req, res, 400, { error: 'companyName is required' }, config);
      return true;
    }

    const company = await upsertCompany(db, {
      companyCode: body.companyCode,
      name: companyName,
      gstin: body.gstin,
      address: body.address,
      city: body.city,
      stateName: body.stateName,
      bankName: body.bankName,
      bankAccountNo: body.bankAccountNo,
      bankIfsc: body.bankIfsc,
      upiId: body.upiId,
      tallyVersion: body.tallyVersion,
      allowNegativeStock: body.allowNegativeStock,
    });

    await recordAiAuditLog(db, {
      companyId: company.id,
      userId: authUser?.sub ?? null,
      module: 'company',
      action: 'configure',
      outputSummary: `Configured company profile: ${company.name}`,
      referencedEntityType: 'companies',
      referencedEntityId: String(company.id),
    });

    sendJson(req, res, 200, { company }, config);
    return true;
  }

  const companyActivateMatch = /^\/api\/companies\/(\d+)\/activate$/.exec(pathname);
  if (method === 'PATCH' && companyActivateMatch) {
    try {
      const company = await setActiveCompany(db, Number(companyActivateMatch[1]));
      sendJson(req, res, 200, { company }, config);
    } catch (err) {
      sendJson(req, res, 404, { error: err instanceof Error ? err.message : 'Company not found' }, config);
    }
    return true;
  }

  const companyIdMatch = /^\/api\/companies\/(\d+)$/.exec(pathname);
  if (method === 'PUT' && companyIdMatch) {
    const body = await readJsonBody<{
      companyName?: string;
      name?: string;
      gstin?: string;
      address?: string;
      city?: string;
      stateName?: string;
      bankName?: string;
      bankAccountNo?: string;
      bankIfsc?: string;
      upiId?: string;
      tallyVersion?: string;
      allowNegativeStock?: boolean;
    }>(req);
    try {
      const company = await updateCompanyById(db, Number(companyIdMatch[1]), {
        name: body.companyName || body.name,
        gstin: body.gstin,
        address: body.address,
        city: body.city,
        stateName: body.stateName,
        bankName: body.bankName,
        bankAccountNo: body.bankAccountNo,
        bankIfsc: body.bankIfsc,
        upiId: body.upiId,
        tallyVersion: body.tallyVersion,
        allowNegativeStock: body.allowNegativeStock,
      });
      sendJson(req, res, 200, { company }, config);
    } catch (err) {
      sendJson(req, res, 404, { error: err instanceof Error ? err.message : 'Company not found' }, config);
    }
    return true;
  }

  // Roles & Users
  if (method === 'GET' && pathname === '/api/roles') {
    const roles = await db.queryAll('SELECT * FROM roles ORDER BY id ASC');
    sendJson(req, res, 200, { roles }, config);
    return true;
  }

  if (method === 'GET' && pathname === '/api/users') {
    const users = await db.queryAll(
      'SELECT u.id, u.company_id, u.full_name, u.email, u.phone, u.is_active, r.name as role_name, u.created_at FROM users u JOIN roles r ON r.id = u.role_id ORDER BY u.id ASC'
    );
    sendJson(req, res, 200, { users }, config);
    return true;
  }

  if (method === 'POST' && pathname === '/api/users') {
    const company = await ensureActiveCompanyOrError(db, req, res, config);
    if (!company) return true;
    const body = await readJsonBody<{
      fullName?: string;
      email?: string;
      roleName?: RoleName;
      phone?: string;
      password?: string;
    }>(req);
    const fullName = assertNonEmptyString(body.fullName, 'fullName', 120);
    const email = assertEmail(body.email);
    const roleName = assertEnum<RoleName>(body.roleName, ['Admin', 'Accountant', 'Inventory Manager'], 'roleName');

    let passwordHash: string | undefined;
    if (body.password !== undefined && body.password !== '') {
      const pwd = assertStrongPassword(body.password, 'password');
      passwordHash = hashPassword(pwd);
    }

    const user = await upsertUser(db, {
      companyId: company.id,
      fullName,
      email,
      roleName,
      phone: body.phone,
      passwordHash,
    });

    await recordAiAuditLog(db, {
      companyId: company.id,
      userId: authUser?.sub ?? null,
      module: 'users',
      action: 'upsert_user',
      outputSummary: `Provisioned ${roleName} user ${email}`,
      referencedEntityType: 'users',
      referencedEntityId: email,
    });

    sendJson(req, res, 201, { user }, config);
    return true;
  }

  // Ledgers
  if (method === 'GET' && pathname === '/api/ledgers') {
    const company = await getActiveCompany(db);
    const group = url.searchParams.get('group');
    const search = url.searchParams.get('search')?.trim().toLowerCase();
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (company) {
      clauses.push('company_id = ?');
      params.push(company.id);
    }
    if (group && group !== 'All') {
      clauses.push('ledger_group = ?');
      params.push(group);
    }
    if (search) {
      clauses.push('(LOWER(ledger_name) LIKE ? OR LOWER(gstin) LIKE ?)');
      params.push(`%${search}%`, `%${search}%`);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const ledgers = await db.queryAll(
      `SELECT * FROM ledgers ${whereSql} ORDER BY ledger_group ASC, ledger_name ASC`,
      params
    );
    sendJson(req, res, 200, { ledgers }, config);
    return true;
  }

  if (method === 'POST' && pathname === '/api/ledgers') {
    const company = await ensureActiveCompanyOrError(db, req, res, config);
    if (!company) return true;
    const body = await readJsonBody<{
      ledgerName?: string;
      ledgerGroup?: LedgerGroup;
      gstin?: string;
      stateName?: string;
      city?: string;
      contactPerson?: string;
      phone?: string;
      email?: string;
      creditLimit?: number;
      creditDays?: number;
      openingBalance?: number;
      openingBalanceType?: 'Dr' | 'Cr';
      overdueAmount?: number;
      oldestBillRef?: string;
      oldestBillDate?: string;
      daysOverdue?: number;
    }>(req);
    if (!body.ledgerName?.trim() || !body.ledgerGroup) {
      sendJson(req, res, 400, { error: 'ledgerName and ledgerGroup are required' }, config);
      return true;
    }
    const saved = await upsertLedger(db, {
      companyId: company.id,
      ledgerName: body.ledgerName,
      ledgerGroup: body.ledgerGroup,
      gstin: body.gstin,
      stateName: body.stateName,
      city: body.city,
      contactPerson: body.contactPerson,
      phone: body.phone,
      email: body.email,
      creditLimit: body.creditLimit,
      creditDays: body.creditDays,
      openingBalance: body.openingBalance,
      openingBalanceType: body.openingBalanceType,
      overdueAmount: body.overdueAmount,
      oldestBillRef: body.oldestBillRef,
      oldestBillDate: body.oldestBillDate,
      daysOverdue: body.daysOverdue,
    });
    sendJson(req, res, 201, saved, config);
    return true;
  }

  const ledgerIdMatch = /^\/api\/ledgers\/(\d+)$/.exec(pathname);
  if (ledgerIdMatch && method === 'PUT') {
    const body = await readJsonBody<Record<string, unknown>>(req);
    try {
      const updated = await updateLedgerById(db, Number(ledgerIdMatch[1]), body as Parameters<typeof updateLedgerById>[2]);
      sendJson(req, res, 200, { ledger: updated }, config);
    } catch (err) {
      sendJson(req, res, 404, { error: err instanceof Error ? err.message : 'Ledger not found' }, config);
    }
    return true;
  }
  if (ledgerIdMatch && method === 'DELETE') {
    try {
      await deleteLedgerById(db, Number(ledgerIdMatch[1]));
      sendJson(req, res, 200, { deleted: true }, config);
    } catch (err) {
      sendJson(req, res, 400, { error: err instanceof Error ? err.message : 'Cannot delete ledger' }, config);
    }
    return true;
  }

  // Godowns
  if (method === 'GET' && pathname === '/api/godowns') {
    const company = await getActiveCompany(db);
    const godowns = company
      ? await db.queryAll('SELECT * FROM godowns WHERE company_id = ? ORDER BY is_primary DESC, name ASC', [company.id])
      : await db.queryAll('SELECT * FROM godowns ORDER BY is_primary DESC, name ASC');
    sendJson(req, res, 200, { godowns }, config);
    return true;
  }

  if (method === 'POST' && pathname === '/api/godowns') {
    const company = await ensureActiveCompanyOrError(db, req, res, config);
    if (!company) return true;
    const body = await readJsonBody<{
      godownCode?: string;
      name?: string;
      address?: string;
      city?: string;
      stateName?: string;
      isPrimary?: boolean;
    }>(req);
    if (!body.name?.trim()) {
      sendJson(req, res, 400, { error: 'Godown name is required' }, config);
      return true;
    }
    const saved = await upsertGodown(db, {
      companyId: company.id,
      godownCode: body.godownCode,
      name: body.name,
      address: body.address,
      city: body.city,
      stateName: body.stateName,
      isPrimary: body.isPrimary,
    });
    sendJson(req, res, 201, saved, config);
    return true;
  }

  const godownIdMatch = /^\/api\/godowns\/(\d+)$/.exec(pathname);
  if (godownIdMatch && method === 'PUT') {
    const body = await readJsonBody<Record<string, unknown>>(req);
    try {
      const updated = await updateGodownById(db, Number(godownIdMatch[1]), body as Parameters<typeof updateGodownById>[2]);
      sendJson(req, res, 200, { godown: updated }, config);
    } catch (err) {
      sendJson(req, res, 404, { error: err instanceof Error ? err.message : 'Godown not found' }, config);
    }
    return true;
  }
  if (godownIdMatch && method === 'DELETE') {
    try {
      await deleteGodownById(db, Number(godownIdMatch[1]));
      sendJson(req, res, 200, { deleted: true }, config);
    } catch (err) {
      sendJson(req, res, 400, { error: err instanceof Error ? err.message : 'Cannot delete godown' }, config);
    }
    return true;
  }

  // Units & Stock Movements
  if (method === 'GET' && pathname === '/api/units') {
    const company = await getActiveCompany(db);
    const units = company
      ? await db.queryAll('SELECT * FROM units WHERE company_id = ? ORDER BY symbol ASC', [company.id])
      : [];
    sendJson(req, res, 200, { units }, config);
    return true;
  }

  if (method === 'GET' && pathname === '/api/stock-movements') {
    const movements = await db.queryAll(`
        SELECT sm.*, i.sku, i.item_name, sg.name as source_godown_name, dg.name as destination_godown_name
        FROM stock_movements sm
        JOIN inventory_items i ON i.id = sm.item_id
        LEFT JOIN godowns sg ON sg.id = sm.source_godown_id
        LEFT JOIN godowns dg ON dg.id = sm.destination_godown_id
        ORDER BY sm.moved_at DESC, sm.id DESC
        LIMIT 50
      `);
    sendJson(req, res, 200, { movements }, config);
    return true;
  }

  if (method === 'POST' && pathname === '/api/stock-movements') {
    const company = await ensureActiveCompanyOrError(db, req, res, config);
    if (!company) return true;
    const body = await readJsonBody<{
      sku?: string;
      movementType?: MovementType;
      quantity?: number;
      unitRate?: number;
      sourceGodownName?: string;
      destinationGodownName?: string;
      referenceType?: string;
      referenceId?: string;
      narration?: string;
    }>(req);
    if (!body.sku?.trim() || !body.movementType || body.quantity === undefined) {
      sendJson(req, res, 400, { error: 'sku, movementType, and quantity are required' }, config);
      return true;
    }
    try {
      const result = await recordStockMovement(db, {
        companyId: company.id,
        sku: body.sku,
        movementType: body.movementType,
        quantity: Number(body.quantity),
        unitRate: body.unitRate,
        sourceGodownName: body.sourceGodownName,
        destinationGodownName: body.destinationGodownName,
        referenceType: body.referenceType,
        referenceId: body.referenceId,
        narration: body.narration,
      });
      sendJson(req, res, 201, result, config);
    } catch (err) {
      sendJson(req, res, 400, { error: err instanceof Error ? err.message : 'Movement failed' }, config);
    }
    return true;
  }

  // Inventory Items Master CRUD (supports canonical /api/inventory/items and alias /api/inventory/skus)
  if (method === 'GET' && pathname === '/api/inventory/items') {
    const company = await getActiveCompany(db);
    const items = company
      ? await db.queryAll(
          `SELECT i.*, COALESCE(g.name, '') as godown_name FROM inventory_items i LEFT JOIN godowns g ON g.id = i.primary_godown_id WHERE i.company_id = ? ORDER BY i.sku ASC`,
          [company.id]
        )
      : [];
    sendJson(req, res, 200, { items }, config);
    return true;
  }

  if (method === 'POST' && (pathname === '/api/inventory/items' || pathname === '/api/inventory/skus')) {
    const company = await ensureActiveCompanyOrError(db, req, res, config);
    if (!company) return true;
    const isSkuAlias = pathname === '/api/inventory/skus';
    const body = await readJsonBody<{
      sku?: string;
      skuCode?: string;
      itemName?: string;
      productName?: string;
      category?: string;
      hsnSac?: string;
      uom?: string;
      unit?: string;
      taxRate?: number;
      unitCost?: number;
      sellingPrice?: number;
      reorderLevel?: number;
      safetyStock?: number;
      safetyStockBuffer?: number;
      leadTimeDays?: number;
      openingStock?: number;
      currentStock?: number;
      monthlyVelocity?: number;
      godownName?: string;
      storageBin?: string;
      storageLocation?: string;
    }>(req);

    const sku = (body.sku || body.skuCode || '').trim();
    const itemName = (body.itemName || body.productName || '').trim();
    if (!sku || !itemName) {
      sendJson(
        req,
        res,
        400,
        { error: isSkuAlias ? 'skuCode and productName are required' : 'sku and itemName are required' },
        config
      );
      return true;
    }

    const saved = await upsertInventoryItem(db, {
      companyId: company.id,
      sku,
      itemName,
      category: body.category || (isSkuAlias ? 'Electronics' : undefined),
      hsnSac: body.hsnSac,
      uom: body.uom || body.unit || (isSkuAlias ? 'PCS' : undefined),
      taxRate: body.taxRate ?? (isSkuAlias ? 18 : undefined),
      unitCost: body.unitCost ?? (isSkuAlias ? 0 : undefined),
      sellingPrice: body.sellingPrice,
      reorderLevel: body.reorderLevel ?? body.safetyStockBuffer,
      safetyStock: body.safetyStock ?? body.safetyStockBuffer,
      leadTimeDays: body.leadTimeDays ?? (isSkuAlias ? 14 : undefined),
      openingStock: body.openingStock ?? body.currentStock,
      currentStock: body.currentStock,
      monthlyVelocity: body.monthlyVelocity,
      godownName: body.godownName,
      storageBin: body.storageBin ?? body.storageLocation,
    });

    if (isSkuAlias) {
      await recordAiAuditLog(db, {
        companyId: company.id,
        userId: authUser?.sub ?? null,
        module: 'inventory',
        action: 'upsert_sku',
        outputSummary: `Upserted SKU ${sku.toUpperCase()}`,
        referencedEntityType: 'inventory_items',
        referencedEntityId: String(saved.id),
      });
      sendJson(req, res, 201, { id: String(saved.id), skuCode: sku.toUpperCase() }, config);
    } else {
      sendJson(req, res, 201, saved, config);
    }
    return true;
  }

  const invItemMatch = /^\/api\/inventory\/items\/(\d+)$/.exec(pathname);
  if (invItemMatch && method === 'DELETE') {
    try {
      await deleteInventoryItemById(db, Number(invItemMatch[1]));
      sendJson(req, res, 200, { deleted: true }, config);
    } catch (err) {
      sendJson(req, res, 400, { error: err instanceof Error ? err.message : 'Cannot delete item' }, config);
    }
    return true;
  }

  return false;
}
