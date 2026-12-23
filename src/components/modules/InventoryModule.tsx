import React, { useEffect, useMemo, useState } from 'react';
import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Download,
  Eye,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  FY_MONTHS,
  GST_RATES,
  StockMovementType,
  type InventoryItem,
  type StockMovement,
} from '../../types/erp.ts';
import { useErp } from '../../contexts/ErpContext.tsx';
import { db } from '../../lib/firebase.ts';
import { logAudit } from '../../lib/postingEngine.ts';
import {
  exportReportToPdf,
  exportRowsToCsv,
  exportRowsToExcel,
  type TableExportColumn,
} from '../../lib/exportUtils.ts';
import { formatDateDDMMMYYYY, formatINR, round2, todayISO } from '../../lib/format.ts';
import {
  btnPrimary,
  btnSecondary,
  ConfirmModal,
  inputCls,
  KpiTile,
  labelCls,
  PageHeader,
  SectionCard,
  StatusText,
} from '../ui/ErpPrimitives.tsx';
import { DocRefLink, ItemLink } from '../ui/EntityLinks.tsx';

const SUBTABS = [
  { key: 'overview', label: 'Stock Overview' },
  { key: 'items', label: 'Item Master' },
  { key: 'register', label: 'Stock Register' },
  { key: 'in', label: 'Stock In' },
  { key: 'out', label: 'Stock Out' },
  { key: 'adjustment', label: 'Stock Adjustment' },
  { key: 'valuation', label: 'Stock Valuation' },
  { key: 'reports', label: 'Inventory Reports' },
];

const PIE_COLORS = ['#0B5D6B', '#1E3A5F', '#15803D', '#D97706', '#64748B'];

export function InventoryModule() {
  const {
    activeCompany,
    activeSubtab,
    data,
    financialYear,
    currencySymbol,
    user,
    navigate,
    refreshData,
    notify,
    can,
    openItemDrilldown,
    selectedItemFocusId,
    setSelectedItemFocusId,
  } = useErp();
  const curSymTrim = (currencySymbol || '₹').trim();

  const canCreate = can('inventory', 'create');
  const canEdit = can('inventory', 'edit');
  const canDelete = can('inventory', 'delete');

  // Create / Edit Item form state
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [itemType, setItemType] = useState<'GOODS' | 'SERVICE'>('GOODS');
  const [hsnSac, setHsnSac] = useState('');
  const [unit, setUnit] = useState('PCS');
  const [gstRate, setGstRate] = useState(18);
  const [salePrice, setSalePrice] = useState(0);
  const [purchasePrice, setPurchasePrice] = useState(0);
  const [openingStock, setOpeningStock] = useState(0);
  const [reorderLevel, setReorderLevel] = useState(10);
  const [itemStatus, setItemStatus] = useState<'ACTIVE' | 'INACTIVE'>('ACTIVE');
  const [savingItem, setSavingItem] = useState(false);

  // Filters
  const [itemSearch, setItemSearch] = useState('');
  const [itemTypeFilter, setItemTypeFilter] = useState<'ALL' | 'GOODS' | 'SERVICE'>('ALL');
  const [stockFilter, setStockFilter] = useState<'ALL' | 'LOW' | 'ZERO' | 'OK'>('ALL');

  const [regSearch, setRegSearch] = useState('');
  const [regItemFilter, setRegItemFilter] = useState('ALL');
  const [regTypeFilter, setRegTypeFilter] = useState('ALL');

  const [reportTab, setReportTab] = useState<'VALUE' | 'MARGIN' | 'SLOW'>('VALUE');

  // Stock Movement form
  const [mvItemId, setMvItemId] = useState('');
  const [mvQty, setMvQty] = useState(0);
  const [mvRate, setMvRate] = useState(0);
  const [mvNotes, setMvNotes] = useState('');
  const [mvDate, setMvDate] = useState(todayISO());
  const [mvKind, setMvKind] = useState<StockMovementType>(StockMovementType.ADJUSTMENT);
  const [savingMv, setSavingMv] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<InventoryItem | null>(null);
  const [deleteMoveTarget, setDeleteMoveTarget] = useState<StockMovement | null>(null);

  useEffect(() => {
    if (selectedItemFocusId) {
      if (activeSubtab === 'register') {
        setRegItemFilter(selectedItemFocusId);
      } else if (activeSubtab === 'in' || activeSubtab === 'out' || activeSubtab === 'adjustment') {
        setMvItemId(selectedItemFocusId);
      }
      setSelectedItemFocusId(null);
    }
  }, [selectedItemFocusId, activeSubtab, setSelectedItemFocusId]);

  const valuationMethod = activeCompany?.valuationMethod || 'WEIGHTED_AVG';

  // Per-item aggregated In/Out stats
  const itemMovementStats = useMemo(() => {
    const map = new Map<string, { qtyIn: number; qtyOut: number; count: number; lastDate: string }>();
    data.stockMovements.forEach((m) => {
      const cur = map.get(m.itemId) || { qtyIn: 0, qtyOut: 0, count: 0, lastDate: '' };
      cur.qtyIn = round2(cur.qtyIn + (m.qtyIn || 0));
      cur.qtyOut = round2(cur.qtyOut + (m.qtyOut || 0));
      cur.count += 1;
      if (m.movementDate > cur.lastDate) cur.lastDate = m.movementDate;
      map.set(m.itemId, cur);
    });
    return map;
  }, [data.stockMovements]);

  const goodsItems = useMemo(() => data.items.filter((i) => i.itemType === 'GOODS'), [data.items]);
  const serviceItems = useMemo(() => data.items.filter((i) => i.itemType === 'SERVICE'), [data.items]);
  const lowStock = useMemo(
    () => goodsItems.filter((i) => i.currentStock > 0 && i.currentStock <= i.reorderLevel),
    [goodsItems]
  );
  const zeroStock = useMemo(() => goodsItems.filter((i) => i.currentStock <= 0), [goodsItems]);
  const totalValue = useMemo(
    () => round2(goodsItems.reduce((s, i) => s + (i.currentStock || 0) * (i.avgCost || i.purchasePrice || 0), 0)),
    [goodsItems]
  );
  const totalQtyIn = useMemo(
    () => round2(data.stockMovements.reduce((s, m) => s + (m.qtyIn || 0), 0)),
    [data.stockMovements]
  );
  const totalQtyOut = useMemo(
    () => round2(data.stockMovements.reduce((s, m) => s + (m.qtyOut || 0), 0)),
    [data.stockMovements]
  );
  const totalInValue = useMemo(
    () => round2(data.stockMovements.reduce((s, m) => (m.qtyIn > 0 ? s + (m.value || 0) : s), 0)),
    [data.stockMovements]
  );
  const totalOutValue = useMemo(
    () => round2(data.stockMovements.reduce((s, m) => (m.qtyOut > 0 ? s + (m.value || 0) : s), 0)),
    [data.stockMovements]
  );

  // Charts data
  const topStockValueChart = useMemo(
    () =>
      goodsItems
        .map((i) => ({
          name: i.name.length > 18 ? `${i.name.slice(0, 17)}…` : i.name,
          fullName: i.name,
          id: i.id,
          Value: round2(Math.max(0, i.currentStock) * (i.avgCost || i.purchasePrice || 0)),
        }))
        .sort((a, b) => b.Value - a.Value)
        .slice(0, 8),
    [goodsItems]
  );

  const monthlyMovementChart = useMemo(
    () =>
      FY_MONTHS.map((m) => {
        const rows = data.stockMovements.filter((r) => r.movementDate.slice(5, 7) === m.key);
        return {
          month: m.label,
          InQty: round2(rows.reduce((s, r) => s + (r.qtyIn || 0), 0)),
          OutQty: round2(rows.reduce((s, r) => s + (r.qtyOut || 0), 0)),
          InVal: round2(rows.reduce((s, r) => (r.qtyIn > 0 ? s + (r.value || 0) : s), 0)),
          OutVal: round2(rows.reduce((s, r) => (r.qtyOut > 0 ? s + (r.value || 0) : s), 0)),
        };
      }),
    [data.stockMovements]
  );

  const typeSplitPie = useMemo(
    () => [
      { name: 'Healthy Stock Goods', value: goodsItems.filter((i) => i.currentStock > i.reorderLevel).length },
      { name: 'Low Stock Goods', value: lowStock.length },
      { name: 'Out of Stock Goods', value: zeroStock.length },
      { name: 'Services', value: serviceItems.length },
    ].filter((x) => x.value > 0),
    [goodsItems, lowStock.length, zeroStock.length, serviceItems.length]
  );

  const resetItemForm = () => {
    setEditingItemId(null);
    setCode('');
    setName('');
    setDescription('');
    setItemType('GOODS');
    setHsnSac('');
    setUnit('PCS');
    setGstRate(18);
    setSalePrice(0);
    setPurchasePrice(0);
    setOpeningStock(0);
    setReorderLevel(10);
    setItemStatus('ACTIVE');
  };

  const loadItemIntoForm = (it: InventoryItem) => {
    setEditingItemId(it.id);
    setCode(it.code);
    setName(it.name);
    setDescription(it.description || '');
    setItemType(it.itemType);
    setHsnSac(it.hsnSac || '');
    setUnit(it.unit || 'PCS');
    setGstRate(Number(it.gstRate || 0));
    setSalePrice(Number(it.salePrice || 0));
    setPurchasePrice(Number(it.purchasePrice || 0));
    setOpeningStock(Number(it.openingStock || 0));
    setReorderLevel(Number(it.reorderLevel || 0));
    setItemStatus(it.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE');
    navigate('inventory', 'items');
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompany || !user || !name.trim() || !code.trim()) {
      notify('error', 'Item code and name are required.');
      return;
    }
    setSavingItem(true);
    try {
      if (editingItemId) {
        const existing = data.items.find((x) => x.id === editingItemId);
        const openingDelta = Number(openingStock || 0) - Number(existing?.openingStock || 0);
        const nextCurrent = round2(Number(existing?.currentStock || 0) + openingDelta);
        await updateDoc(doc(db, 'companies', activeCompany.id, 'items', editingItemId), {
          code: code.trim().toUpperCase(),
          name: name.trim(),
          description: description.trim(),
          itemType,
          hsnSac: hsnSac.trim(),
          unit,
          gstRate,
          salePrice: Number(salePrice || 0),
          purchasePrice: Number(purchasePrice || 0),
          openingStock: Number(openingStock || 0),
          openingRate: Number(purchasePrice || existing?.openingRate || 0),
          currentStock: existing ? nextCurrent : Number(openingStock || 0),
          avgCost:
            existing?.avgCost && existing.avgCost > 0
              ? existing.avgCost
              : Number(purchasePrice || 0),
          reorderLevel: Number(reorderLevel || 0),
          status: itemStatus,
          updatedAt: serverTimestamp(),
        });
        await logAudit(
          activeCompany.id,
          financialYear,
          'Inventory',
          'ITEM_UPDATED',
          editingItemId,
          `Updated item "${code.trim().toUpperCase()} — ${name.trim()}" (Sale: ${salePrice}, Purchase: ${purchasePrice}, Status: ${itemStatus}).`,
          user.uid,
          user.email || ''
        );
        notify('success', `Updated item "${name.trim()}".`);
      } else {
        const id = `itm_${Date.now().toString(36)}`;
        await setDoc(doc(db, 'companies', activeCompany.id, 'items', id), {
          companyId: activeCompany.id,
          code: code.trim().toUpperCase(),
          name: name.trim(),
          description: description.trim(),
          itemType,
          hsnSac: hsnSac.trim(),
          unit,
          gstRate,
          salePrice: Number(salePrice || 0),
          purchasePrice: Number(purchasePrice || 0),
          openingStock: Number(openingStock || 0),
          openingRate: Number(purchasePrice || 0),
          currentStock: Number(openingStock || 0),
          avgCost: Number(purchasePrice || 0),
          reorderLevel: Number(reorderLevel || 0),
          status: itemStatus,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await logAudit(
          activeCompany.id,
          financialYear,
          'Inventory',
          'ITEM_CREATED',
          id,
          `Added item "${code.trim().toUpperCase()} — ${name.trim()}" (Opening Qty: ${openingStock} ${unit}).`,
          user.uid,
          user.email || ''
        );
        notify('success', `Added item "${name.trim()}".`);
      }
      resetItemForm();
      await refreshData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save item.');
    } finally {
      setSavingItem(false);
    }
  };

  const handleDeleteItem = async () => {
    if (!activeCompany || !user || !deleteTarget) return;
    const hasMoves = data.stockMovements.some((m) => m.itemId === deleteTarget.id);
    if (hasMoves) {
      notify('error', 'Cannot delete an item that has stock movements. Edit it and set Status to INACTIVE instead.');
      setDeleteTarget(null);
      return;
    }
    try {
      await deleteDoc(doc(db, 'companies', activeCompany.id, 'items', deleteTarget.id));
      await logAudit(
        activeCompany.id,
        financialYear,
        'Inventory',
        'ITEM_DELETED',
        deleteTarget.id,
        `Deleted item "${deleteTarget.code} — ${deleteTarget.name}".`,
        user.uid,
        user.email || ''
      );
      const nm = deleteTarget.name;
      setDeleteTarget(null);
      await refreshData();
      notify('success', `Deleted item "${nm}".`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to delete item.');
    }
  };

  const handleDeleteMovement = async () => {
    if (!activeCompany || !user || !deleteMoveTarget) return;
    try {
      const item = data.items.find((i) => i.id === deleteMoveTarget.itemId);
      const b = writeBatch(db);
      b.delete(doc(db, 'companies', activeCompany.id, 'stockMovements', deleteMoveTarget.id));
      if (item) {
        const netChange = round2(Number(deleteMoveTarget.qtyIn || 0) - Number(deleteMoveTarget.qtyOut || 0));
        b.update(doc(db, 'companies', activeCompany.id, 'items', item.id), {
          currentStock: round2(Number(item.currentStock || 0) - netChange),
          updatedAt: serverTimestamp(),
        });
      }
      await b.commit();
      await logAudit(
        activeCompany.id,
        financialYear,
        'Inventory',
        'STOCK_MOVEMENT_DELETED',
        deleteMoveTarget.id,
        `Deleted stock movement ${deleteMoveTarget.referenceNo} (${deleteMoveTarget.movementType}) for "${deleteMoveTarget.itemName}" (In: ${deleteMoveTarget.qtyIn}, Out: ${deleteMoveTarget.qtyOut}).`,
        user.uid,
        user.email || ''
      );
      setDeleteMoveTarget(null);
      await refreshData();
      notify('success', 'Stock movement deleted and item stock balance reversed.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to delete stock movement.');
    }
  };

  const handleStockMovement = async (type: 'IN' | 'OUT' | 'ADJ') => {
    if (!activeCompany || !user || !mvItemId || mvQty <= 0) {
      notify('error', 'Select an item and enter a valid positive quantity.');
      return;
    }
    const item = data.items.find((i) => i.id === mvItemId);
    if (!item) return;

    const isOut = type === 'OUT' || (type === 'ADJ' && mvKind === StockMovementType.DAMAGED);
    const delta = isOut ? -mvQty : mvQty;
    const newStock = round2(item.currentStock + delta);
    if (newStock < 0 && !activeCompany.allowNegativeStock) {
      notify(
        'error',
        `Insufficient stock (${item.currentStock} ${item.unit} available). Enable negative stock in Company Settings if required.`
      );
      return;
    }
    const rate = mvRate > 0 ? mvRate : item.avgCost || item.purchasePrice || 0;
    const newAvg =
      !isOut && newStock > 0
        ? round2(
            (Math.max(0, item.currentStock) * (item.avgCost || item.purchasePrice) + mvQty * rate) /
              (Math.max(0, item.currentStock) + mvQty)
          )
        : item.avgCost || item.purchasePrice;

    setSavingMv(true);
    try {
      const b = writeBatch(db);
      b.update(doc(db, 'companies', activeCompany.id, 'items', item.id), {
        currentStock: newStock,
        avgCost: newAvg,
        updatedAt: serverTimestamp(),
      });
      b.set(doc(db, 'companies', activeCompany.id, 'stockMovements', `stk_${Date.now().toString(36)}`), {
        companyId: activeCompany.id,
        financialYear,
        itemId: item.id,
        itemCode: item.code,
        itemName: item.name,
        movementType:
          type === 'IN' ? StockMovementType.STOCK_IN : type === 'OUT' ? StockMovementType.STOCK_OUT : mvKind,
        movementDate: mvDate,
        qtyIn: isOut ? 0 : mvQty,
        qtyOut: isOut ? mvQty : 0,
        rate,
        value: round2(mvQty * rate),
        sourceType: 'MANUAL',
        sourceId: item.id,
        referenceNo: `STK-${type}-${Date.now().toString().slice(-4)}`,
        notes: mvNotes.trim(),
        status: 'POSTED',
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await b.commit();
      setMvQty(0);
      setMvNotes('');
      await refreshData();
      notify('success', `Updated stock for ${item.name}. New balance: ${newStock} ${item.unit}.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to record stock movement.');
    } finally {
      setSavingMv(false);
    }
  };

  // Filtered items list
  const filteredItems = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    return data.items.filter((i) => {
      if (itemTypeFilter !== 'ALL' && i.itemType !== itemTypeFilter) return false;
      if (stockFilter === 'LOW' && !(i.itemType === 'GOODS' && i.currentStock > 0 && i.currentStock <= i.reorderLevel)) return false;
      if (stockFilter === 'ZERO' && !(i.itemType === 'GOODS' && i.currentStock <= 0)) return false;
      if (stockFilter === 'OK' && !(i.itemType === 'SERVICE' || i.currentStock > i.reorderLevel)) return false;
      if (q) {
        const hay = `${i.code} ${i.name} ${i.hsnSac} ${i.description || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data.items, itemSearch, itemTypeFilter, stockFilter]);

  // Filtered stock movements
  const filteredMovements = useMemo(() => {
    const q = regSearch.trim().toLowerCase();
    return [...data.stockMovements]
      .filter((m) => {
        if (regItemFilter !== 'ALL' && m.itemId !== regItemFilter) return false;
        if (regTypeFilter !== 'ALL' && m.movementType !== regTypeFilter) return false;
        if (q) {
          const hay = `${m.itemName} ${m.itemCode} ${m.referenceNo} ${m.movementType} ${m.notes || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => b.movementDate.localeCompare(a.movementDate));
  }, [data.stockMovements, regSearch, regItemFilter, regTypeFilter]);

  const selectedMvItem = useMemo(
    () => (mvItemId ? data.items.find((i) => i.id === mvItemId) || null : null),
    [mvItemId, data.items]
  );

  const selectedMvHistory = useMemo(
    () =>
      mvItemId
        ? [...data.stockMovements]
            .filter((m) => m.itemId === mvItemId)
            .sort((a, b) => b.movementDate.localeCompare(a.movementDate))
        : [],
    [mvItemId, data.stockMovements]
  );

  const valuationCols: TableExportColumn[] = [
    { header: 'Code', key: 'code' },
    { header: 'Item', key: 'name' },
    { header: 'HSN/SAC', key: 'hsnSac' },
    { header: 'Unit', key: 'unit' },
    { header: 'In Qty', key: 'qtyIn', align: 'right' },
    { header: 'Out Qty', key: 'qtyOut', align: 'right' },
    { header: 'Closing Qty', key: 'currentStock', align: 'right' },
    { header: 'Unit Cost', key: 'unitCost', align: 'right' },
    { header: 'Sale Price', key: 'salePrice', align: 'right' },
    { header: 'Stock Value', key: 'stockValue', align: 'right' },
  ];

  const valuationRows = useMemo(
    () =>
      data.items.map((i) => {
        const st = itemMovementStats.get(i.id);
        const unitCost = i.avgCost || i.purchasePrice || 0;
        const stockValue = round2(i.currentStock * unitCost);
        const margin = i.salePrice > 0 ? round2(((i.salePrice - unitCost) / i.salePrice) * 100) : 0;
        return {
          ...i,
          qtyIn: st?.qtyIn || 0,
          qtyOut: st?.qtyOut || 0,
          lastDate: st?.lastDate || '',
          unitCost,
          stockValue,
          margin,
          potentialRev: round2(Math.max(0, i.currentStock) * i.salePrice),
        };
      }),
    [data.items, itemMovementStats]
  );

  const movementCols: TableExportColumn[] = [
    { header: 'Date', key: 'date' },
    { header: 'SKU', key: 'itemCode' },
    { header: 'Item', key: 'itemName' },
    { header: 'Movement', key: 'typeLabel' },
    { header: 'Ref No', key: 'referenceNo' },
    { header: 'Qty In', key: 'qtyIn', align: 'right' },
    { header: 'Qty Out', key: 'qtyOut', align: 'right' },
    { header: 'Rate', key: 'rate', align: 'right' },
    { header: 'Value', key: 'value', align: 'right' },
    { header: 'Notes', key: 'notes' },
  ];

  const movementExportRows = useMemo(
    () =>
      filteredMovements.map((m) => ({
        ...m,
        date: formatDateDDMMMYYYY(m.movementDate),
        typeLabel: m.movementType.replace(/_/g, ' '),
      })),
    [filteredMovements]
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="Inventory & Stock"
        subtitle={`Valuation Method: ${valuationMethod === 'FIFO' ? 'FIFO' : 'Weighted Average'} · ${data.items.length} SKUs · Click any item or ref no. for full history`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => exportRowsToExcel(`Stock_Valuation_${financialYear}`, 'Inventory', valuationCols, valuationRows)}
              className={btnSecondary}
            >
              <Download className="w-3.5 h-3.5" />
              Excel
            </button>
            <button
              type="button"
              onClick={() => exportRowsToCsv(`Stock_Valuation_${financialYear}`, valuationCols, valuationRows)}
              className={btnSecondary}
            >
              CSV
            </button>
            <button
              type="button"
              onClick={() =>
                exportReportToPdf(
                  `Stock Summary & Valuation (${valuationMethod})`,
                  `FY ${financialYear} · Total Value: ${formatINR(totalValue)}`,
                  activeCompany,
                  valuationCols,
                  valuationRows,
                  `Stock_Valuation_${financialYear}`
                )
              }
              className={btnSecondary}
            >
              PDF
            </button>
            {canCreate && (
              <button
                type="button"
                onClick={() => {
                  resetItemForm();
                  navigate('inventory', 'items');
                }}
                className={btnPrimary}
              >
                <Plus className="w-3.5 h-3.5" />
                Add Item
              </button>
            )}
          </div>
        }
      />

      <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-slate-200">
        {SUBTABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => navigate('inventory', t.key)}
            className={`px-3 py-2 text-[12.5px] font-medium whitespace-nowrap shrink-0 border-b-2 ${
              activeSubtab === t.key
                ? 'border-[#0B5D6B] text-[#0B5D6B]'
                : 'border-transparent text-slate-600 hover:text-[#0F1F2E]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* OVERVIEW */}
      {activeSubtab === 'overview' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
            <KpiTile label="Total Stock Value" value={formatINR(totalValue)} tone="accent" />
            <KpiTile label="Active SKUs" value={String(data.items.length)} subtext={`${goodsItems.length} Goods · ${serviceItems.length} Svc`} />
            <KpiTile label="Low-Stock Alerts" value={String(lowStock.length)} tone={lowStock.length > 0 ? 'warning' : 'positive'} onClick={() => { setStockFilter('LOW'); navigate('inventory', 'items'); }} />
            <KpiTile label="Out of Stock" value={String(zeroStock.length)} tone={zeroStock.length > 0 ? 'negative' : 'positive'} onClick={() => { setStockFilter('ZERO'); navigate('inventory', 'items'); }} />
            <KpiTile label="Total Units In" value={String(totalQtyIn)} subtext={formatINR(totalInValue, false)} tone="positive" onClick={() => navigate('inventory', 'register')} />
            <KpiTile label="Total Units Out" value={String(totalQtyOut)} subtext={formatINR(totalOutValue, false)} onClick={() => navigate('inventory', 'register')} />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            <SectionCard title="Monthly Stock In vs Out (Qty)" meta={`FY ${financialYear}`} className="xl:col-span-2">
              <div className="h-[240px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={monthlyMovementChart}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#526275' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#526275' }} width={48} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="InQty" name="Qty In" fill="#15803D" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="OutQty" name="Qty Out" fill="#B91C1C" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </SectionCard>

            <SectionCard title="Catalogue Health Split" meta="Goods & Services breakdown">
              <div className="h-[240px]">
                {typeSplitPie.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-[12.5px] text-slate-500">
                    Add items to view stock health.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={typeSplitPie} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={78} innerRadius={42} paddingAngle={2}>
                        {typeSplitPie.map((_, i) => (
                          <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: 10.5 }} />
                    </PieChart>
                  </ResponsiveContainer>
                )}
              </div>
            </SectionCard>
          </div>

          <SectionCard title="Top Items by Stock Value" meta="Click any item below for full In/Out movement history">
            <div className="h-[240px]">
              {topStockValueChart.length === 0 ? (
                <div className="h-full flex items-center justify-center text-[12.5px] text-slate-500">
                  No stock valuation data yet.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={topStockValueChart} layout="vertical" margin={{ left: 20 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis type="number" tick={{ fontSize: 11, fill: '#526275' }} />
                    <YAxis type="category" dataKey="name" tick={{ fontSize: 11, fill: '#0F1F2E' }} width={140} />
                    <Tooltip formatter={(val: unknown) => formatINR(Number(val))} />
                    <Bar dataKey="Value" fill="#0B5D6B" radius={[0, 3, 3, 0]} barSize={22} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </SectionCard>

          {(lowStock.length > 0 || zeroStock.length > 0) && (
            <SectionCard title="Stock Alerts (Low / Out of Stock)" noPad>
              <div className="overflow-x-auto">
                <table className="w-full text-[12.5px]">
                  <thead className="bg-amber-50 border-b border-amber-200 text-amber-900">
                    <tr>
                      <th className="px-4 py-2 text-left font-medium">SKU</th>
                      <th className="px-3 py-2 text-left font-medium">Item</th>
                      <th className="px-3 py-2 text-right font-medium">Current</th>
                      <th className="px-3 py-2 text-right font-medium">Reorder Level</th>
                      <th className="px-4 py-2 text-right font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {[...zeroStock, ...lowStock].map((i) => (
                      <tr key={i.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2 font-mono">{i.code}</td>
                        <td className="px-3 py-2"><ItemLink itemId={i.id} name={i.name} /></td>
                        <td className="px-3 py-2 text-right font-mono text-red-700 font-semibold tabular-nums">{i.currentStock} {i.unit}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{i.reorderLevel} {i.unit}</td>
                        <td className="px-4 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setMvItemId(i.id);
                              navigate('inventory', 'in');
                            }}
                            className="text-[11.5px] font-medium text-[#0B5D6B] hover:underline"
                          >
                            Stock In →
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </SectionCard>
          )}
        </div>
      )}

      {/* ITEM MASTER */}
      {activeSubtab === 'items' && (
        <div className="space-y-4">
          {(canCreate || (editingItemId && canEdit)) && (
            <SectionCard
              title={editingItemId ? `Edit Item — ${code}` : 'Add Item / Service Master'}
              meta={editingItemId ? 'Updating Opening Stock automatically adjusts Current Stock by the difference' : undefined}
              actions={
                editingItemId ? (
                  <button type="button" onClick={resetItemForm} className={btnSecondary}>
                    <X className="w-3.5 h-3.5" /> Cancel Edit
                  </button>
                ) : undefined
              }
            >
              <form onSubmit={handleSaveItem} className="grid grid-cols-2 md:grid-cols-6 gap-3">
                <div>
                  <label className={labelCls}>SKU / Code *</label>
                  <input className={`${inputCls} font-mono uppercase`} value={code} onChange={(e) => setCode(e.target.value)} required placeholder="SKU-001" />
                </div>
                <div className="md:col-span-2">
                  <label className={labelCls}>Item Name *</label>
                  <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} required placeholder="e.g. Leather Wallet" />
                </div>
                <div>
                  <label className={labelCls}>Type</label>
                  <select className={inputCls} value={itemType} onChange={(e) => setItemType(e.target.value as 'GOODS' | 'SERVICE')}>
                    <option value="GOODS">Goods</option>
                    <option value="SERVICE">Service</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>HSN / SAC</label>
                  <input className={`${inputCls} font-mono`} value={hsnSac} onChange={(e) => setHsnSac(e.target.value)} />
                </div>
                <div>
                  <label className={labelCls}>Unit</label>
                  <select className={inputCls} value={unit} onChange={(e) => setUnit(e.target.value)}>
                    {['PCS', 'BOX', 'KG', 'KGS', 'SET', 'LTR', 'MTR', 'NOS', 'HRS', 'PAIR'].map((u) => (
                      <option key={u} value={u}>{u}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>GST Rate</label>
                  <select className={inputCls} value={gstRate} onChange={(e) => setGstRate(Number(e.target.value))}>
                    {GST_RATES.map((r) => (
                      <option key={r} value={r}>{r}%</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Sale Price ({curSymTrim})</label>
                  <input type="number" step="0.01" className={`${inputCls} font-mono`} value={salePrice} onChange={(e) => setSalePrice(Number(e.target.value))} />
                </div>
                <div>
                  <label className={labelCls}>Purchase Rate ({curSymTrim})</label>
                  <input type="number" step="0.01" className={`${inputCls} font-mono`} value={purchasePrice} onChange={(e) => setPurchasePrice(Number(e.target.value))} />
                </div>
                <div>
                  <label className={labelCls}>Opening Stock</label>
                  <input type="number" step="0.01" className={`${inputCls} font-mono`} value={openingStock} onChange={(e) => setOpeningStock(Number(e.target.value))} />
                </div>
                <div>
                  <label className={labelCls}>Reorder Level</label>
                  <input type="number" step="0.01" className={`${inputCls} font-mono`} value={reorderLevel} onChange={(e) => setReorderLevel(Number(e.target.value))} />
                </div>
                <div>
                  <label className={labelCls}>Status</label>
                  <select className={inputCls} value={itemStatus} onChange={(e) => setItemStatus(e.target.value as 'ACTIVE' | 'INACTIVE')}>
                    <option value="ACTIVE">Active</option>
                    <option value="INACTIVE">Inactive</option>
                  </select>
                </div>
                <div className="col-span-2 md:col-span-4">
                  <label className={labelCls}>Description / Specs (Optional)</label>
                  <input className={inputCls} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional colour, size, grade, or packaging notes" />
                </div>
                <div className="col-span-2 flex items-end justify-end">
                  <button type="submit" disabled={savingItem} className={btnPrimary}>
                    {editingItemId ? <Pencil className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                    {savingItem ? 'Saving...' : editingItemId ? 'Update Item' : 'Add Item'}
                  </button>
                </div>
              </form>
            </SectionCard>
          )}

          <SectionCard
            title={`Item Master Catalogue (${filteredItems.length})`}
            meta="Click any item name to view full In/Out history, running stock balance & monthly chart"
            noPad
          >
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={itemSearch}
                  onChange={(e) => setItemSearch(e.target.value)}
                  placeholder="Search SKU, name, HSN..."
                  className="w-full pl-8 pr-7 py-1.5 text-[12.5px] bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0B5D6B]"
                />
                {itemSearch && (
                  <button type="button" onClick={() => setItemSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400">
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <select
                value={itemTypeFilter}
                onChange={(e) => setItemTypeFilter(e.target.value as typeof itemTypeFilter)}
                className="px-2.5 py-1.5 text-[12px] bg-white border border-slate-300 rounded-md"
              >
                <option value="ALL">All Types</option>
                <option value="GOODS">Goods</option>
                <option value="SERVICE">Services</option>
              </select>
              <select
                value={stockFilter}
                onChange={(e) => setStockFilter(e.target.value as typeof stockFilter)}
                className="px-2.5 py-1.5 text-[12px] bg-white border border-slate-300 rounded-md"
              >
                <option value="ALL">All Stock Status</option>
                <option value="OK">Healthy</option>
                <option value="LOW">Low Stock</option>
                <option value="ZERO">Out of Stock</option>
              </select>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-[12.5px]">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-2 text-left font-medium">SKU</th>
                    <th className="px-3 py-2 text-left font-medium">Name</th>
                    <th className="px-3 py-2 text-left font-medium">HSN/SAC</th>
                    <th className="px-3 py-2 text-right font-medium">GST%</th>
                    <th className="px-3 py-2 text-right font-medium">Sale Price</th>
                    <th className="px-3 py-2 text-right font-medium">In</th>
                    <th className="px-3 py-2 text-right font-medium">Out</th>
                    <th className="px-3 py-2 text-right font-medium">On Hand</th>
                    <th className="px-3 py-2 text-right font-medium">Value</th>
                    <th className="px-3 py-2 text-left font-medium">Status</th>
                    <th className="px-4 py-2 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredItems.map((i) => {
                    const st = itemMovementStats.get(i.id);
                    const val = round2(i.currentStock * (i.avgCost || i.purchasePrice || 0));
                    return (
                      <tr key={i.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2 font-mono">{i.code}</td>
                        <td className="px-3 py-2">
                          <ItemLink itemId={i.id} name={i.name} />
                          {i.description && <div className="text-[11px] text-slate-500 truncate max-w-[200px]">{i.description}</div>}
                        </td>
                        <td className="px-3 py-2 font-mono">{i.hsnSac || '—'}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{i.gstRate}%</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(i.salePrice)}</td>
                        <td className="px-3 py-2 text-right font-mono text-emerald-700 tabular-nums">{st?.qtyIn || 0}</td>
                        <td className="px-3 py-2 text-right font-mono text-red-700 tabular-nums">{st?.qtyOut || 0}</td>
                        <td className={`px-3 py-2 text-right font-mono font-semibold tabular-nums ${i.itemType === 'GOODS' && i.currentStock <= i.reorderLevel ? 'text-red-700' : ''}`}>
                          {i.currentStock} {i.unit}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-medium tabular-nums">{formatINR(val)}</td>
                        <td className="px-3 py-2">
                          <StatusText status={i.status === 'INACTIVE' ? 'CANCELLED' : i.itemType === 'GOODS' && i.currentStock <= i.reorderLevel ? 'LOW STOCK' : 'ACTIVE'} />
                        </td>
                        <td className="px-4 py-2 text-right">
                          <div className="inline-flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => openItemDrilldown(i.id)}
                              className="p-1.5 text-slate-500 hover:text-[#0B5D6B] hover:bg-slate-100 rounded"
                              title="View In/Out Details"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => loadItemIntoForm(i)}
                                className="p-1.5 text-slate-500 hover:text-[#0B5D6B] hover:bg-slate-100 rounded"
                                title="Edit Item"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {i.itemType === 'GOODS' && canCreate && (
                              <button
                                type="button"
                                onClick={() => {
                                  setMvItemId(i.id);
                                  navigate('inventory', 'in');
                                }}
                                className="p-1.5 text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 rounded"
                                title="Manual Stock In"
                              >
                                <ArrowDownLeft className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {i.itemType === 'GOODS' && canCreate && (
                              <button
                                type="button"
                                onClick={() => {
                                  setMvItemId(i.id);
                                  navigate('inventory', 'out');
                                }}
                                className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded"
                                title="Manual Stock Out"
                              >
                                <ArrowUpRight className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(i)}
                                className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded"
                                title="Delete Item"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredItems.length === 0 && (
                    <tr>
                      <td colSpan={11} className="px-4 py-8 text-center text-slate-500">
                        No items match your search or filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </div>
      )}

      {/* STOCK IN / OUT / ADJUSTMENT */}
      {(activeSubtab === 'in' || activeSubtab === 'out' || activeSubtab === 'adjustment') && (
        <div className="space-y-4">
          <SectionCard
            title={
              activeSubtab === 'in'
                ? 'Manual Stock In'
                : activeSubtab === 'out'
                  ? 'Manual Stock Out'
                  : 'Stock Adjustment / Damaged Goods'
            }
          >
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div className="sm:col-span-2">
                <label className={labelCls}>Select Item *</label>
                <select className={inputCls} value={mvItemId} onChange={(e) => setMvItemId(e.target.value)}>
                  <option value="">— Select item —</option>
                  {goodsItems.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.code} — {i.name} (On Hand: {i.currentStock} {i.unit})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Date</label>
                <input type="date" className={inputCls} value={mvDate} onChange={(e) => setMvDate(e.target.value)} />
              </div>
              {activeSubtab === 'adjustment' && (
                <div>
                  <label className={labelCls}>Adjustment Type</label>
                  <select className={inputCls} value={mvKind} onChange={(e) => setMvKind(e.target.value as StockMovementType)}>
                    <option value={StockMovementType.ADJUSTMENT}>Stock Increase Adjustment</option>
                    <option value={StockMovementType.DAMAGED}>Damaged / Shrinkage (Out)</option>
                  </select>
                </div>
              )}
              <div>
                <label className={labelCls}>Quantity</label>
                <input type="number" min="0" step="0.01" className={`${inputCls} font-mono`} value={mvQty} onChange={(e) => setMvQty(Number(e.target.value))} />
              </div>
              <div>
                <label className={labelCls}>Unit Rate ({curSymTrim})</label>
                <input type="number" min="0" step="0.01" className={`${inputCls} font-mono`} value={mvRate} onChange={(e) => setMvRate(Number(e.target.value))} />
              </div>
              <div className="sm:col-span-2">
                <label className={labelCls}>Remarks</label>
                <input className={inputCls} value={mvNotes} onChange={(e) => setMvNotes(e.target.value)} placeholder="Reference / reason" />
              </div>
            </div>
            <div className="mt-4">
              <button
                type="button"
                disabled={savingMv || !canCreate}
                onClick={() => handleStockMovement(activeSubtab === 'in' ? 'IN' : activeSubtab === 'out' ? 'OUT' : 'ADJ')}
                className={btnPrimary}
              >
                {savingMv ? 'Recording...' : 'Record Movement'}
              </button>
            </div>
          </SectionCard>

          {/* Selected Item Live In/Out Summary */}
          {selectedMvItem && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                <KpiTile label="Selected Item" value={selectedMvItem.code} subtext={selectedMvItem.name} tone="accent" onClick={() => openItemDrilldown(selectedMvItem.id)} />
                <KpiTile label="Current On Hand" value={`${selectedMvItem.currentStock} ${selectedMvItem.unit}`} subtext={`Reorder: ${selectedMvItem.reorderLevel}`} />
                <KpiTile label="Total In" value={`${itemMovementStats.get(selectedMvItem.id)?.qtyIn || 0} ${selectedMvItem.unit}`} tone="positive" />
                <KpiTile label="Total Out" value={`${itemMovementStats.get(selectedMvItem.id)?.qtyOut || 0} ${selectedMvItem.unit}`} />
                <KpiTile label="Avg Cost" value={formatINR(selectedMvItem.avgCost || selectedMvItem.purchasePrice)} subtext={`Sale: ${formatINR(selectedMvItem.salePrice, false)}`} />
              </div>

              <SectionCard
                title={`Movement History for ${selectedMvItem.name}`}
                meta="Click any reference number to preview & download the source document PDF"
                noPad
              >
                <div className="overflow-x-auto max-h-64">
                  <table className="w-full text-[12px]">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                      <tr>
                        <th className="px-4 py-2 text-left font-medium">Date</th>
                        <th className="px-3 py-2 text-left font-medium">Type</th>
                        <th className="px-3 py-2 text-left font-medium">Ref No.</th>
                        <th className="px-3 py-2 text-right font-medium">Qty In</th>
                        <th className="px-3 py-2 text-right font-medium">Qty Out</th>
                        <th className="px-3 py-2 text-right font-medium">Value</th>
                        <th className="px-4 py-2 text-left font-medium">Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedMvHistory.map((m) => (
                        <tr key={m.id} className="hover:bg-slate-50">
                          <td className="px-4 py-2 font-mono whitespace-nowrap">{formatDateDDMMMYYYY(m.movementDate)}</td>
                          <td className="px-3 py-2">{m.movementType.replace(/_/g, ' ')}</td>
                          <td className="px-3 py-2"><DocRefLink label={m.referenceNo} target={{ kind: 'AUTO', ref: m.referenceNo }} /></td>
                          <td className="px-3 py-2 text-right font-mono text-emerald-700">{m.qtyIn || '—'}</td>
                          <td className="px-3 py-2 text-right font-mono text-red-700">{m.qtyOut || '—'}</td>
                          <td className="px-3 py-2 text-right font-mono">{formatINR(m.value)}</td>
                          <td className="px-4 py-2 text-slate-600">{m.notes || '—'}</td>
                        </tr>
                      ))}
                      {selectedMvHistory.length === 0 && (
                        <tr><td colSpan={7} className="px-4 py-6 text-center text-slate-500">No movements yet for this item.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </SectionCard>
            </div>
          )}
        </div>
      )}

      {/* STOCK REGISTER */}
      {activeSubtab === 'register' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <KpiTile label="Filtered Movements" value={String(filteredMovements.length)} tone="accent" />
            <KpiTile label="Qty In" value={String(round2(filteredMovements.reduce((s, m) => s + (m.qtyIn || 0), 0)))} tone="positive" />
            <KpiTile label="Qty Out" value={String(round2(filteredMovements.reduce((s, m) => s + (m.qtyOut || 0), 0)))} />
            <KpiTile label="Total Movement Value" value={formatINR(round2(filteredMovements.reduce((s, m) => s + (m.value || 0), 0)))} />
          </div>

          <SectionCard
            title="Stock Movement Register"
            meta="Click any item name for stock ledger or any Ref No. to preview & download PDF"
            actions={
              <div className="flex items-center gap-1.5">
                <button type="button" onClick={() => exportRowsToExcel(`Stock_Register_${financialYear}`, 'Movements', movementCols, movementExportRows)} className={btnSecondary}>Excel</button>
                <button type="button" onClick={() => exportRowsToCsv(`Stock_Register_${financialYear}`, movementCols, movementExportRows)} className={btnSecondary}>CSV</button>
                <button type="button" onClick={() => exportReportToPdf('Stock Movement Register', `FY ${financialYear}`, activeCompany, movementCols.slice(0, 9), movementExportRows, `Stock_Register_${financialYear}`)} className={btnSecondary}>PDF</button>
              </div>
            }
            noPad
          >
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={regSearch}
                  onChange={(e) => setRegSearch(e.target.value)}
                  placeholder="Search item, SKU, ref no., notes..."
                  className="w-full pl-8 pr-7 py-1.5 text-[12.5px] bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0B5D6B]"
                />
              </div>
              <select
                value={regItemFilter}
                onChange={(e) => setRegItemFilter(e.target.value)}
                className="px-2.5 py-1.5 text-[12px] bg-white border border-slate-300 rounded-md max-w-[220px]"
              >
                <option value="ALL">All Items</option>
                {data.items.map((i) => (
                  <option key={i.id} value={i.id}>{i.code} — {i.name}</option>
                ))}
              </select>
              <select
                value={regTypeFilter}
                onChange={(e) => setRegTypeFilter(e.target.value)}
                className="px-2.5 py-1.5 text-[12px] bg-white border border-slate-300 rounded-md"
              >
                <option value="ALL">All Movement Types</option>
                {Object.values(StockMovementType).map((t) => (
                  <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>
                ))}
              </select>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-[12.5px]">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-2 text-left font-medium">Date</th>
                    <th className="px-3 py-2 text-left font-medium">Item</th>
                    <th className="px-3 py-2 text-left font-medium">Movement</th>
                    <th className="px-3 py-2 text-left font-medium">Ref No.</th>
                    <th className="px-3 py-2 text-right font-medium">Qty In</th>
                    <th className="px-3 py-2 text-right font-medium">Qty Out</th>
                    <th className="px-3 py-2 text-right font-medium">Rate</th>
                    <th className="px-3 py-2 text-right font-medium">Value</th>
                    <th className="px-4 py-2 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredMovements.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2 font-mono whitespace-nowrap">{formatDateDDMMMYYYY(m.movementDate)}</td>
                      <td className="px-3 py-2"><ItemLink itemId={m.itemId} name={m.itemName} /></td>
                      <td className="px-3 py-2 text-slate-600">{m.movementType.replace(/_/g, ' ')}</td>
                      <td className="px-3 py-2"><DocRefLink label={m.referenceNo} target={{ kind: 'AUTO', ref: m.referenceNo }} /></td>
                      <td className="px-3 py-2 text-right font-mono text-emerald-700 tabular-nums">{m.qtyIn || '—'}</td>
                      <td className="px-3 py-2 text-right font-mono text-red-700 tabular-nums">{m.qtyOut || '—'}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(m.rate)}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(m.value)}</td>
                      <td className="px-4 py-2 text-right">
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => setDeleteMoveTarget(m)}
                            className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded"
                            title="Delete Stock Movement"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {filteredMovements.length === 0 && (
                    <tr>
                      <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                        No stock movements recorded yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </div>
      )}

      {/* VALUATION & REPORTS */}
      {(activeSubtab === 'valuation' || activeSubtab === 'reports') && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <KpiTile label="Cost Valuation" value={formatINR(totalValue)} tone="accent" />
            <KpiTile
              label="Potential Retail Value"
              value={formatINR(round2(valuationRows.filter((i) => i.itemType === 'GOODS').reduce((s, i) => s + i.potentialRev, 0)))}
              tone="positive"
            />
            <KpiTile
              label="Unrealised Margin"
              value={formatINR(
                round2(
                  valuationRows
                    .filter((i) => i.itemType === 'GOODS')
                    .reduce((s, i) => s + Math.max(0, i.potentialRev - i.stockValue), 0)
                )
              )}
            />
            <KpiTile
              label="Zero-Movement SKUs"
              value={String(goodsItems.filter((i) => !itemMovementStats.has(i.id)).length)}
              tone="warning"
            />
          </div>

          <SectionCard
            title={
              activeSubtab === 'valuation'
                ? `Stock Valuation (${valuationMethod})`
                : reportTab === 'MARGIN'
                  ? 'Item Margin Analysis'
                  : reportTab === 'SLOW'
                    ? 'Slow / Non-Moving Items'
                    : 'Inventory Valuation Report'
            }
            actions={
              activeSubtab === 'reports' ? (
                <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded text-[11.5px]">
                  {[
                    { k: 'VALUE', l: 'Valuation' },
                    { k: 'MARGIN', l: 'Margin Analysis' },
                    { k: 'SLOW', l: 'Non-Moving' },
                  ].map((t) => (
                    <button
                      key={t.k}
                      type="button"
                      onClick={() => setReportTab(t.k as typeof reportTab)}
                      className={`px-2.5 py-1 rounded font-medium ${reportTab === t.k ? 'bg-white shadow-sm text-[#0F1F2E]' : 'text-slate-600'}`}
                    >
                      {t.l}
                    </button>
                  ))}
                </div>
              ) : undefined
            }
            noPad
          >
            <div className="overflow-x-auto">
              <table className="w-full text-[12.5px]">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-2 text-left font-medium">SKU</th>
                    <th className="px-3 py-2 text-left font-medium">Item</th>
                    <th className="px-3 py-2 text-right font-medium">In</th>
                    <th className="px-3 py-2 text-right font-medium">Out</th>
                    <th className="px-3 py-2 text-right font-medium">Closing Qty</th>
                    <th className="px-3 py-2 text-right font-medium">Unit Cost</th>
                    <th className="px-3 py-2 text-right font-medium">{reportTab === 'MARGIN' && activeSubtab === 'reports' ? 'Sale / Margin' : 'Stock Value'}</th>
                    <th className="px-4 py-2 text-left font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {valuationRows
                    .filter((i) => i.itemType === 'GOODS')
                    .filter((i) => (activeSubtab === 'reports' && reportTab === 'SLOW' ? i.qtyOut === 0 : true))
                    .map((i) => (
                      <tr key={i.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2 font-mono">{i.code}</td>
                        <td className="px-3 py-2"><ItemLink itemId={i.id} name={i.name} /></td>
                        <td className="px-3 py-2 text-right font-mono text-emerald-700 tabular-nums">{i.qtyIn}</td>
                        <td className="px-3 py-2 text-right font-mono text-red-700 tabular-nums">{i.qtyOut}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{i.currentStock} {i.unit}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(i.unitCost)}</td>
                        <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                          {reportTab === 'MARGIN' && activeSubtab === 'reports'
                            ? `${formatINR(i.salePrice, false)} (${i.margin}%)`
                            : formatINR(i.stockValue)}
                        </td>
                        <td className="px-4 py-2">
                          <StatusText status={i.currentStock <= i.reorderLevel ? 'LOW STOCK' : 'ACTIVE'} />
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title={`Delete Item "${deleteTarget?.name}"?`}
        message="Items without stock movements can be permanently removed. Items with transaction history should be set to Inactive instead. This action is recorded in the Audit Log."
        confirmLabel="Delete Item"
        destructive
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDeleteItem}
      />

      <ConfirmModal
        open={Boolean(deleteMoveTarget)}
        title={`Delete Stock Movement "${deleteMoveTarget?.referenceNo}"?`}
        message={`This will permanently remove this ${deleteMoveTarget?.movementType?.replace(/_/g, ' ')} entry for "${deleteMoveTarget?.itemName}" and reverse its quantity impact on current stock. This action is recorded in the Audit Log.`}
        confirmLabel="Delete & Reverse"
        destructive
        onCancel={() => setDeleteMoveTarget(null)}
        onConfirm={handleDeleteMovement}
      />
    </div>
  );
}
