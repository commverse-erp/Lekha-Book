import {
  DocStatus,
  ItcEligibility,
  LedgerNature,
  PurchaseDocType,
  ReconStatus,
  SalesChannel,
  SalesDocType,
  type BankAccount,
  type BankTransaction,
  type EcoTransaction,
  type ErpDataBundle,
  type Gstr2bRecord,
  type Ledger,
  type Party,
  type PurchaseRecord,
  type SalesInvoice,
  type Voucher,
} from '../types/erp.ts';
import { isDateInPeriod, round2 } from './format.ts';

export interface TrialBalanceRow {
  ledgerId: string;
  code: string;
  name: string;
  group: string;
  nature: LedgerNature;
  openingDr: number;
  openingCr: number;
  periodDr: number;
  periodCr: number;
  closingDr: number;
  closingCr: number;
  netBalance: number; // positive = natural Dr for Asset/Expense, Cr for Liability/Equity/Income
}

export function computeTrialBalance(
  ledgers: Ledger[],
  vouchers: Voucher[],
  fy: string,
  monthFilter: string
): {
  rows: TrialBalanceRow[];
  totalOpeningDr: number;
  totalOpeningCr: number;
  totalPeriodDr: number;
  totalPeriodCr: number;
  totalClosingDr: number;
  totalClosingCr: number;
  isBalanced: boolean;
  difference: number;
} {
  const periodMap = new Map<string, { dr: number; cr: number }>();

  vouchers
    .filter((v) => v.status === 'POSTED' && isDateInPeriod(v.voucherDate, fy, monthFilter))
    .forEach((v) => {
      (v.lines || []).forEach((ln) => {
        const cur = periodMap.get(ln.ledgerId) || { dr: 0, cr: 0 };
        cur.dr = round2(cur.dr + Number(ln.debit || 0));
        cur.cr = round2(cur.cr + Number(ln.credit || 0));
        periodMap.set(ln.ledgerId, cur);
      });
    });

  const rows: TrialBalanceRow[] = ledgers
    .map((l) => {
      const openingDr = l.balanceType === 'DR' ? round2(l.openingBalance || 0) : 0;
      const openingCr = l.balanceType === 'CR' ? round2(l.openingBalance || 0) : 0;
      const p = periodMap.get(l.id) || { dr: 0, cr: 0 };
      const signedDr = round2(openingDr + p.dr - openingCr - p.cr);
      const closingDr = signedDr > 0 ? signedDr : 0;
      const closingCr = signedDr < 0 ? Math.abs(signedDr) : 0;
      const netBalance =
        l.nature === LedgerNature.ASSET || l.nature === LedgerNature.EXPENSE
          ? signedDr
          : -signedDr;
      return {
        ledgerId: l.id,
        code: l.code,
        name: l.name,
        group: l.group,
        nature: l.nature,
        openingDr,
        openingCr,
        periodDr: p.dr,
        periodCr: p.cr,
        closingDr,
        closingCr,
        netBalance: round2(netBalance),
      };
    })
    .filter(
      (r) =>
        r.openingDr !== 0 ||
        r.openingCr !== 0 ||
        r.periodDr !== 0 ||
        r.periodCr !== 0
    )
    .sort((a, b) => a.code.localeCompare(b.code));

  const totalOpeningDr = round2(rows.reduce((s, r) => s + r.openingDr, 0));
  const totalOpeningCr = round2(rows.reduce((s, r) => s + r.openingCr, 0));
  const totalPeriodDr = round2(rows.reduce((s, r) => s + r.periodDr, 0));
  const totalPeriodCr = round2(rows.reduce((s, r) => s + r.periodCr, 0));
  const totalClosingDr = round2(rows.reduce((s, r) => s + r.closingDr, 0));
  const totalClosingCr = round2(rows.reduce((s, r) => s + r.closingCr, 0));
  const difference = round2(totalClosingDr - totalClosingCr);

  return {
    rows,
    totalOpeningDr,
    totalOpeningCr,
    totalPeriodDr,
    totalPeriodCr,
    totalClosingDr,
    totalClosingCr,
    isBalanced: Math.abs(difference) < 0.05,
    difference,
  };
}

export function computeLedgerStatement(
  ledger: Ledger,
  vouchers: Voucher[],
  fy: string,
  monthFilter: string
) {
  let running = ledger.balanceType === 'DR' ? Number(ledger.openingBalance || 0) : -Number(ledger.openingBalance || 0);
  const openingSigned = running;

  const entries: {
    voucherId: string;
    date: string;
    voucherNumber: string;
    voucherType: string;
    narration: string;
    debit: number;
    credit: number;
    runningBalance: number;
    runningSide: 'Dr' | 'Cr';
  }[] = [];

  const relevant = vouchers
    .filter((v) => v.status === 'POSTED' && isDateInPeriod(v.voucherDate, fy, monthFilter))
    .sort((a, b) => a.voucherDate.localeCompare(b.voucherDate) || a.voucherNumber.localeCompare(b.voucherNumber));

  relevant.forEach((v) => {
    (v.lines || []).forEach((ln) => {
      if (ln.ledgerId === ledger.id) {
        const dr = round2(ln.debit || 0);
        const cr = round2(ln.credit || 0);
        running = round2(running + dr - cr);
        entries.push({
          voucherId: v.id,
          date: v.voucherDate,
          voucherNumber: v.voucherNumber,
          voucherType: v.voucherType,
          narration: ln.narration || v.narration,
          debit: dr,
          credit: cr,
          runningBalance: Math.abs(running),
          runningSide: running >= 0 ? 'Dr' : 'Cr',
        });
      }
    });
  });

  return {
    openingSigned,
    openingSide: (openingSigned >= 0 ? 'Dr' : 'Cr') as 'Dr' | 'Cr',
    openingAbs: Math.abs(openingSigned),
    entries,
    totalDebit: round2(entries.reduce((s, e) => s + e.debit, 0)),
    totalCredit: round2(entries.reduce((s, e) => s + e.credit, 0)),
    closingAbs: Math.abs(running),
    closingSide: (running >= 0 ? 'Dr' : 'Cr') as 'Dr' | 'Cr',
    closingSigned: running,
  };
}

export function computeFinancialStatements(
  data: ErpDataBundle,
  fy: string,
  monthFilter: string
) {
  const tb = computeTrialBalance(data.ledgers, data.vouchers, fy, monthFilter);

  const incomeRows = tb.rows.filter((r) => r.nature === LedgerNature.INCOME);
  const expenseRows = tb.rows.filter((r) => r.nature === LedgerNature.EXPENSE);
  const directExpenseRows = expenseRows.filter((r) =>
    r.group.toLowerCase().includes('purchase') || r.group.toLowerCase().includes('direct') || r.group.toLowerCase().includes('cost of goods')
  );
  const indirectExpenseRows = expenseRows.filter(
    (r) => !directExpenseRows.includes(r)
  );

  const totalRevenue = round2(incomeRows.reduce((s, r) => s + r.netBalance, 0));
  const totalDirectExpenses = round2(directExpenseRows.reduce((s, r) => s + r.netBalance, 0));
  const totalIndirectExpenses = round2(indirectExpenseRows.reduce((s, r) => s + r.netBalance, 0));
  const totalExpenses = round2(totalDirectExpenses + totalIndirectExpenses);
  const grossProfit = round2(totalRevenue - totalDirectExpenses);
  const netProfit = round2(grossProfit - totalIndirectExpenses);

  const assetRows = tb.rows.filter((r) => r.nature === LedgerNature.ASSET);
  const liabilityRows = tb.rows.filter((r) => r.nature === LedgerNature.LIABILITY);
  const equityRows = tb.rows.filter((r) => r.nature === LedgerNature.EQUITY);

  const totalAssets = round2(assetRows.reduce((s, r) => s + r.netBalance, 0));
  const totalLiabilities = round2(liabilityRows.reduce((s, r) => s + r.netBalance, 0));
  const totalBaseEquity = round2(equityRows.reduce((s, r) => s + r.netBalance, 0));
  const totalEquityAndProfit = round2(totalBaseEquity + netProfit);
  const totalLiabilitiesAndEquity = round2(totalLiabilities + totalEquityAndProfit);
  const bsDiff = round2(totalAssets - totalLiabilitiesAndEquity);

  // Operational metrics
  const currentAssets = round2(
    assetRows
      .filter((r) => !r.group.toLowerCase().includes('fixed'))
      .reduce((s, r) => s + r.netBalance, 0)
  );
  const currentLiabilities = round2(
    liabilityRows
      .filter((r) => !r.group.toLowerCase().includes('long') && !r.group.toLowerCase().includes('loan'))
      .reduce((s, r) => s + r.netBalance, 0)
  );
  const cashBalance = round2(
    data.ledgers
      .filter((l) => l.isCash)
      .reduce((s, l) => {
        const row = tb.rows.find((r) => r.ledgerId === l.id);
        return s + (row ? row.netBalance : l.balanceType === 'DR' ? l.openingBalance : -l.openingBalance);
      }, 0)
  );
  const bankBalance = round2(
    data.ledgers
      .filter((l) => l.isBank)
      .reduce((s, l) => {
        const row = tb.rows.find((r) => r.ledgerId === l.id);
        return s + (row ? row.netBalance : l.balanceType === 'DR' ? l.openingBalance : -l.openingBalance);
      }, 0)
  );
  const inventoryValue = round2(
    data.items.reduce((s, it) => s + (it.currentStock || 0) * (it.avgCost || it.purchasePrice || 0), 0)
  );

  // Ratios
  const currentRatio = currentLiabilities > 0 ? round2(currentAssets / currentLiabilities) : null;
  const grossMargin = totalRevenue > 0 ? round2((grossProfit / totalRevenue) * 100) : 0;
  const netMargin = totalRevenue > 0 ? round2((netProfit / totalRevenue) * 100) : 0;
  const debtToEquity = totalEquityAndProfit > 0 ? round2(totalLiabilities / totalEquityAndProfit) : null;
  const workingCapital = round2(currentAssets - currentLiabilities);

  // Cash flow summary from bank/cash vouchers
  const cashBankIds = new Set(data.ledgers.filter((l) => l.isCash || l.isBank).map((l) => l.id));
  let operatingIn = 0;
  let operatingOut = 0;
  let financingNet = 0;
  let investingNet = 0;

  data.vouchers
    .filter((v) => v.status === 'POSTED' && isDateInPeriod(v.voucherDate, fy, monthFilter))
    .forEach((v) => {
      const cashLines = v.lines.filter((ln) => cashBankIds.has(ln.ledgerId));
      if (!cashLines.length) return;
      const netCashDelta = cashLines.reduce((s, ln) => s + (ln.debit - ln.credit), 0);
      const otherLedgers = v.lines
        .filter((ln) => !cashBankIds.has(ln.ledgerId))
        .map((ln) => data.ledgers.find((l) => l.id === ln.ledgerId));
      const isEquityOrLoan = otherLedgers.some(
        (l) => l && (l.nature === LedgerNature.EQUITY || l.group.toLowerCase().includes('loan'))
      );
      const isFixedAsset = otherLedgers.some(
        (l) => l && l.group.toLowerCase().includes('fixed')
      );
      if (isFixedAsset) {
        investingNet = round2(investingNet + netCashDelta);
      } else if (isEquityOrLoan) {
        financingNet = round2(financingNet + netCashDelta);
      } else if (netCashDelta > 0) {
        operatingIn = round2(operatingIn + netCashDelta);
      } else {
        operatingOut = round2(operatingOut + Math.abs(netCashDelta));
      }
    });

  return {
    tb,
    incomeRows,
    directExpenseRows,
    indirectExpenseRows,
    totalRevenue,
    totalDirectExpenses,
    totalIndirectExpenses,
    totalExpenses,
    grossProfit,
    netProfit,
    assetRows,
    liabilityRows,
    equityRows,
    totalAssets,
    totalLiabilities,
    totalBaseEquity,
    totalEquityAndProfit,
    totalLiabilitiesAndEquity,
    isBalanced: Math.abs(bsDiff) < 0.05,
    bsDiff,
    currentAssets,
    currentLiabilities,
    workingCapital,
    cashBalance,
    bankBalance,
    inventoryValue,
    ratios: { currentRatio, grossMargin, netMargin, debtToEquity },
    cashFlow: {
      operatingIn,
      operatingOut,
      operatingNet: round2(operatingIn - operatingOut),
      investingNet,
      financingNet,
      netChange: round2(operatingIn - operatingOut + investingNet + financingNet),
    },
  };
}

export function computeSalesSummary(
  invoices: SalesInvoice[],
  ecoTransactions: EcoTransaction[],
  fy: string,
  monthFilter: string
) {
  const activeInv = invoices.filter(
    (inv) =>
      inv.status !== DocStatus.DRAFT &&
      inv.status !== DocStatus.CANCELLED &&
      isDateInPeriod(inv.invoiceDate, fy, monthFilter)
  );

  const activeEco = ecoTransactions.filter((t) => isDateInPeriod(t.orderDate, fy, monthFilter));

  let b2bTaxable = 0;
  let b2bGst = 0;
  let directB2cTaxable = 0;
  let directB2cGst = 0;
  let returnsTaxable = 0;
  let returnsGst = 0;
  let outstandingReceivables = 0;

  activeInv.forEach((inv) => {
    if (inv.docType === SalesDocType.CREDIT_NOTE) {
      returnsTaxable += inv.totalTaxable;
      returnsGst += inv.totalGst;
    } else {
      if (inv.channel === SalesChannel.B2B) {
        b2bTaxable += inv.totalTaxable;
        b2bGst += inv.totalGst;
      } else {
        directB2cTaxable += inv.totalTaxable;
        directB2cGst += inv.totalGst;
      }
      outstandingReceivables += Math.max(0, inv.grandTotal - (inv.paidAmount || 0));
    }
  });

  let ecoGrossTaxable = 0;
  let ecoGrossGst = 0;
  let ecoReturnsTaxable = 0;
  let ecoReturnsGst = 0;

  activeEco.forEach((tx) => {
    if (tx.transactionType === 'SALES RETURN') {
      ecoReturnsTaxable += Math.abs(tx.taxableValue);
      ecoReturnsGst += Math.abs(tx.gst);
    } else {
      ecoGrossTaxable += tx.taxableValue;
      ecoGrossGst += tx.gst;
    }
  });

  const grossTaxable = round2(b2bTaxable + directB2cTaxable + ecoGrossTaxable);
  const totalReturnsTaxable = round2(returnsTaxable + ecoReturnsTaxable);
  const netTaxableSales = round2(grossTaxable - totalReturnsTaxable);
  const outputGstCollected = round2(b2bGst + directB2cGst + ecoGrossGst - returnsGst - ecoReturnsGst);
  const netSalesWithGst = round2(netTaxableSales + outputGstCollected);

  return {
    b2bTaxable: round2(b2bTaxable),
    b2bGst: round2(b2bGst),
    directB2cTaxable: round2(directB2cTaxable),
    directB2cGst: round2(directB2cGst),
    ecoGrossTaxable: round2(ecoGrossTaxable),
    ecoGrossGst: round2(ecoGrossGst),
    ecoReturnsTaxable: round2(ecoReturnsTaxable),
    ecoReturnsGst: round2(ecoReturnsGst),
    ecoNetTaxable: round2(ecoGrossTaxable - ecoReturnsTaxable),
    returnsTaxable: round2(totalReturnsTaxable),
    returnsGst: round2(returnsGst + ecoReturnsGst),
    grossTaxable,
    netTaxableSales,
    outputGstCollected,
    netSalesWithGst,
    outstandingReceivables: round2(outstandingReceivables),
  };
}

export function computePurchaseSummary(
  purchases: PurchaseRecord[],
  fy: string,
  monthFilter: string
) {
  const active = purchases.filter(
    (p) =>
      p.status !== DocStatus.DRAFT &&
      p.status !== DocStatus.CANCELLED &&
      isDateInPeriod(p.invoiceDate, fy, monthFilter)
  );

  let totalPurchases = 0;
  let totalExpenses = 0;
  let totalReturns = 0;
  let eligibleItc = 0;
  let ineligibleItc = 0;
  let blockedItc = 0;
  let pendingReconItc = 0;
  let rcmLiability = 0;
  let accountsPayable = 0;

  active.forEach((p) => {
    if (p.docType === PurchaseDocType.PURCHASE_RETURN || p.docType === PurchaseDocType.DEBIT_NOTE) {
      totalReturns += p.totalTaxable;
      if (p.itcEligibility === ItcEligibility.ELIGIBLE) eligibleItc -= p.totalGst;
    } else if (p.docType === PurchaseDocType.EXPENSE_BILL) {
      totalExpenses += p.totalTaxable;
      accountsPayable += Math.max(0, p.grandTotal - (p.paidAmount || 0));
      if (p.itcEligibility === ItcEligibility.ELIGIBLE) eligibleItc += p.totalGst;
      else if (p.itcEligibility === ItcEligibility.BLOCKED) blockedItc += p.totalGst;
      else if (p.itcEligibility === ItcEligibility.PENDING_RECON) pendingReconItc += p.totalGst;
      else ineligibleItc += p.totalGst;
    } else {
      totalPurchases += p.totalTaxable;
      accountsPayable += Math.max(0, p.grandTotal - (p.paidAmount || 0));
      if (p.itcEligibility === ItcEligibility.ELIGIBLE) eligibleItc += p.totalGst;
      else if (p.itcEligibility === ItcEligibility.BLOCKED) blockedItc += p.totalGst;
      else if (p.itcEligibility === ItcEligibility.PENDING_RECON) pendingReconItc += p.totalGst;
      else ineligibleItc += p.totalGst;
    }
    if (p.reverseCharge) rcmLiability += p.totalGst;
  });

  return {
    totalPurchases: round2(totalPurchases),
    totalExpenses: round2(totalExpenses),
    totalReturns: round2(totalReturns),
    netPurchases: round2(totalPurchases - totalReturns),
    eligibleItc: round2(eligibleItc),
    ineligibleItc: round2(ineligibleItc),
    blockedItc: round2(blockedItc),
    pendingReconItc: round2(pendingReconItc),
    rcmLiability: round2(rcmLiability),
    accountsPayable: round2(accountsPayable),
  };
}

export function computePartyAgeing(
  partyType: 'CUSTOMER' | 'VENDOR',
  parties: Party[],
  invoices: SalesInvoice[],
  purchases: PurchaseRecord[]
) {
  const today = new Date().getTime();
  const rows = parties
    .filter((p) => p.partyType === partyType || p.partyType === 'BOTH')
    .map((p) => {
      let b0_30 = 0;
      let b31_60 = 0;
      let b61_90 = 0;
      let b90plus = 0;
      let overdueCount = 0;

      if (partyType === 'CUSTOMER') {
        invoices
          .filter(
            (inv) =>
              inv.customerId === p.id &&
              inv.docType !== SalesDocType.CREDIT_NOTE &&
              inv.status !== DocStatus.DRAFT &&
              inv.status !== DocStatus.CANCELLED
          )
          .forEach((inv) => {
            const bal = round2(inv.grandTotal - (inv.paidAmount || 0));
            if (bal <= 0.01) return;
            const ageDays = Math.floor((today - new Date(inv.dueDate || inv.invoiceDate).getTime()) / 86400000);
            if (ageDays > 0) overdueCount++;
            if (ageDays <= 30) b0_30 += bal;
            else if (ageDays <= 60) b31_60 += bal;
            else if (ageDays <= 90) b61_90 += bal;
            else b90plus += bal;
          });
      } else {
        purchases
          .filter(
            (pr) =>
              pr.supplierId === p.id &&
              pr.docType !== PurchaseDocType.PURCHASE_RETURN &&
              pr.status !== DocStatus.DRAFT &&
              pr.status !== DocStatus.CANCELLED
          )
          .forEach((pr) => {
            const bal = round2(pr.grandTotal - (pr.paidAmount || 0));
            if (bal <= 0.01) return;
            const ageDays = Math.floor((today - new Date(pr.dueDate || pr.invoiceDate).getTime()) / 86400000);
            if (ageDays > 0) overdueCount++;
            if (ageDays <= 30) b0_30 += bal;
            else if (ageDays <= 60) b31_60 += bal;
            else if (ageDays <= 90) b61_90 += bal;
            else b90plus += bal;
          });
      }

      const total = round2(b0_30 + b31_60 + b61_90 + b90plus);
      return {
        party: p,
        b0_30: round2(b0_30),
        b31_60: round2(b31_60),
        b61_90: round2(b61_90),
        b90plus: round2(b90plus),
        total,
        overdueCount,
      };
    });

  return rows;
}

export function reconcileGstr2bAgainstPurchases(
  gstr2b: Gstr2bRecord[],
  purchases: PurchaseRecord[]
): {
  status: ReconStatus;
  record?: Gstr2bRecord;
  purchase?: PurchaseRecord;
  taxDiff: number;
  taxableDiff: number;
  issueSummary: string;
  issueDetails: string[];
}[] {
  const matchedPurchaseIds = new Set<string>();
  const results: {
    status: ReconStatus;
    record?: Gstr2bRecord;
    purchase?: PurchaseRecord;
    taxDiff: number;
    taxableDiff: number;
    issueSummary: string;
    issueDetails: string[];
  }[] = [];

  const norm = (s?: string) => (s || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const fmtSigned = (n: number) => `${n >= 0 ? '+' : '-'}${Math.abs(n).toFixed(2)}`;

  const collectDiffs = (rec: Gstr2bRecord, p: PurchaseRecord): string[] => {
    const details: string[] = [];
    if (norm(rec.supplierGstin) !== norm(p.supplierGstin)) {
      details.push(`GSTIN differs: 2B "${rec.supplierGstin}" vs Books "${p.supplierGstin || 'Blank'}"`);
    }
    if (norm(rec.invoiceNumber) !== norm(p.invoiceNumber)) {
      details.push(`Invoice No. differs: 2B "${rec.invoiceNumber}" vs Books "${p.invoiceNumber}"`);
    }
    const taxableDiff = round2(rec.taxableValue - p.totalTaxable);
    if (Math.abs(taxableDiff) > 2) {
      details.push(`Taxable differs by ${fmtSigned(taxableDiff)} (2B: ${rec.taxableValue.toFixed(2)} vs Books: ${p.totalTaxable.toFixed(2)})`);
    }
    const taxDiff = round2(rec.totalGst - p.totalGst);
    if (Math.abs(taxDiff) > 2) {
      details.push(`Total GST differs by ${fmtSigned(taxDiff)} (2B: ${rec.totalGst.toFixed(2)} vs Books: ${p.totalGst.toFixed(2)})`);
    }
    const cgstDiff = round2(rec.cgst - p.totalCgst);
    const sgstDiff = round2(rec.sgst - p.totalSgst);
    const igstDiff = round2(rec.igst - p.totalIgst);
    if (Math.abs(taxDiff) <= 2 && (Math.abs(cgstDiff) > 2 || Math.abs(sgstDiff) > 2 || Math.abs(igstDiff) > 2)) {
      details.push(
        `Tax head split differs (CGST/SGST vs IGST): 2B (${rec.cgst.toFixed(2)}/${rec.sgst.toFixed(2)}/${rec.igst.toFixed(2)}) vs Books (${p.totalCgst.toFixed(2)}/${p.totalSgst.toFixed(2)}/${p.totalIgst.toFixed(2)})`
      );
    } else if (Math.abs(cgstDiff) > 2 || Math.abs(sgstDiff) > 2 || Math.abs(igstDiff) > 2) {
      if (Math.abs(cgstDiff) > 2) details.push(`CGST diff ${fmtSigned(cgstDiff)}`);
      if (Math.abs(sgstDiff) > 2) details.push(`SGST diff ${fmtSigned(sgstDiff)}`);
      if (Math.abs(igstDiff) > 2) details.push(`IGST diff ${fmtSigned(igstDiff)}`);
    }
    if (rec.invoiceDate && p.invoiceDate && rec.invoiceDate !== p.invoiceDate) {
      details.push(`Date differs: 2B ${rec.invoiceDate} vs Books ${p.invoiceDate}`);
    }
    if (rec.itcAvailable === 'NO') {
      details.push('Marked ITC Unavailable ("NO") in GSTR-2B');
    }
    return details;
  };

  gstr2b.forEach((rec) => {
    if (rec.reconStatus === ReconStatus.MANUALLY_MATCHED && rec.matchedPurchaseId) {
      const p = purchases.find((x) => x.id === rec.matchedPurchaseId);
      if (p) matchedPurchaseIds.add(p.id);
      const details = p ? collectDiffs(rec, p) : ['Manually accepted without a linked purchase entry'];
      results.push({
        status: ReconStatus.MANUALLY_MATCHED,
        record: rec,
        purchase: p,
        taxDiff: p ? round2(rec.totalGst - p.totalGst) : 0,
        taxableDiff: p ? round2(rec.taxableValue - p.totalTaxable) : 0,
        issueSummary: details.length ? `Accepted (${details[0]})` : 'Manually matched — no variance',
        issueDetails: details,
      });
      return;
    }

    const byGstinAndInv = purchases.find(
      (p) =>
        norm(p.supplierGstin) === norm(rec.supplierGstin) &&
        norm(p.invoiceNumber) === norm(rec.invoiceNumber)
    );
    if (byGstinAndInv) {
      matchedPurchaseIds.add(byGstinAndInv.id);
      const taxableDiff = round2(rec.taxableValue - byGstinAndInv.totalTaxable);
      const taxDiff = round2(rec.totalGst - byGstinAndInv.totalGst);
      const details = collectDiffs(rec, byGstinAndInv);
      let status = ReconStatus.EXACT_MATCH;
      if (Math.abs(taxableDiff) > 2 && Math.abs(taxDiff) > 2) status = ReconStatus.PARTIAL_MATCH;
      else if (Math.abs(taxableDiff) > 2) status = ReconStatus.TAXABLE_MISMATCH;
      else if (Math.abs(taxDiff) > 2) status = ReconStatus.GST_MISMATCH;
      else if (rec.invoiceDate !== byGstinAndInv.invoiceDate) status = ReconStatus.DATE_MISMATCH;
      results.push({
        status,
        record: rec,
        purchase: byGstinAndInv,
        taxDiff,
        taxableDiff,
        issueSummary:
          status === ReconStatus.EXACT_MATCH
            ? details.length
              ? details[0]
              : 'All fields match'
            : details[0] || 'Value mismatch detected',
        issueDetails: details,
      });
      return;
    }

    const byInvOnly = purchases.find((p) => norm(p.invoiceNumber) === norm(rec.invoiceNumber));
    if (byInvOnly) {
      matchedPurchaseIds.add(byInvOnly.id);
      const details = collectDiffs(rec, byInvOnly);
      results.push({
        status: ReconStatus.GSTIN_MISMATCH,
        record: rec,
        purchase: byInvOnly,
        taxDiff: round2(rec.totalGst - byInvOnly.totalGst),
        taxableDiff: round2(rec.taxableValue - byInvOnly.totalTaxable),
        issueSummary: details[0] || `GSTIN differs from Books (${byInvOnly.supplierGstin || 'Blank'})`,
        issueDetails: details,
      });
      return;
    }

    const byGstinAndAmt = purchases.find(
      (p) =>
        norm(p.supplierGstin) === norm(rec.supplierGstin) &&
        Math.abs(p.totalTaxable - rec.taxableValue) <= 5
    );
    if (byGstinAndAmt) {
      matchedPurchaseIds.add(byGstinAndAmt.id);
      const details = collectDiffs(rec, byGstinAndAmt);
      results.push({
        status: ReconStatus.INVOICE_NO_MISMATCH,
        record: rec,
        purchase: byGstinAndAmt,
        taxDiff: round2(rec.totalGst - byGstinAndAmt.totalGst),
        taxableDiff: round2(rec.taxableValue - byGstinAndAmt.totalTaxable),
        issueSummary: details[0] || `Invoice No. differs from Books (${byGstinAndAmt.invoiceNumber})`,
        issueDetails: details,
      });
      return;
    }

    results.push({
      status: ReconStatus.MISSING_IN_BOOKS,
      record: rec,
      taxDiff: rec.totalGst,
      taxableDiff: rec.taxableValue,
      issueSummary: 'Found in GSTR-2B but not entered in Purchase Register',
      issueDetails: [
        `No matching purchase found for GSTIN ${rec.supplierGstin} / Invoice ${rec.invoiceNumber}.`,
        'Check if bill is missing, recorded under a different invoice number/GSTIN, or belongs to a prior period.',
        ...(rec.itcAvailable === 'NO' ? ['Marked ITC Unavailable ("NO") in GSTR-2B.'] : []),
      ],
    });
  });

  // Purchases missing in GSTR-2B
  purchases
    .filter((p) => p.status !== DocStatus.DRAFT && p.status !== DocStatus.CANCELLED && p.supplierGstin && !matchedPurchaseIds.has(p.id))
    .forEach((p) => {
      results.push({
        status: ReconStatus.MISSING_IN_2B,
        purchase: p,
        taxDiff: -p.totalGst,
        taxableDiff: -p.totalTaxable,
        issueSummary: 'Recorded in Books but not reflected in supplier GSTR-2B',
        issueDetails: [
          `Purchase ${p.invoiceNumber} (${p.supplierName}, GSTIN ${p.supplierGstin}) is absent from uploaded GSTR-2B.`,
          'Verify whether supplier has filed GSTR-1 or filed quarterly (QRMP). ITC cannot be claimed until reflected in 2B.',
        ],
      });
    });

  return results;
}

export function suggestBankMatches(
  txs: BankTransaction[],
  vouchers: Voucher[],
  account: BankAccount
): Map<string, Voucher> {
  const suggestions = new Map<string, Voucher>();
  const usedVouchers = new Set<string>(
    txs.filter((t) => t.matchStatus === 'MATCHED' && t.matchedVoucherId).map((t) => t.matchedVoucherId!)
  );

  txs
    .filter((t) => t.matchStatus !== 'MATCHED')
    .forEach((tx) => {
      const targetAmt = tx.credit > 0 ? tx.credit : tx.debit;
      const isDeposit = tx.credit > 0;
      const candidate = vouchers.find((v) => {
        if (usedVouchers.has(v.id)) return false;
        const bankLine = v.lines.find((l) => l.ledgerId === account.ledgerId);
        if (!bankLine) return false;
        const lineAmt = isDeposit ? bankLine.debit : bankLine.credit;
        if (Math.abs(lineAmt - targetAmt) > 1) return false;
        const dayDiff = Math.abs(
          (new Date(tx.txDate).getTime() - new Date(v.voucherDate).getTime()) / 86400000
        );
        return dayDiff <= 7;
      });
      if (candidate) {
        suggestions.set(tx.id, candidate);
      }
    });

  return suggestions;
}

export function computeGstr1Summary(
  invoices: SalesInvoice[],
  ecoTransactions: EcoTransaction[],
  fy: string,
  monthFilter: string
) {
  const activeInv = invoices.filter(
    (i) =>
      i.status !== DocStatus.DRAFT &&
      i.status !== DocStatus.CANCELLED &&
      isDateInPeriod(i.invoiceDate, fy, monthFilter)
  );
  const activeEco = ecoTransactions.filter((t) => isDateInPeriod(t.orderDate, fy, monthFilter));

  const b2b = activeInv.filter((i) => i.docType !== SalesDocType.CREDIT_NOTE && i.docType !== SalesDocType.DEBIT_NOTE && i.channel === SalesChannel.B2B);
  const b2cDirect = activeInv.filter((i) => i.docType !== SalesDocType.CREDIT_NOTE && i.docType !== SalesDocType.DEBIT_NOTE && i.channel !== SalesChannel.B2B);
  const cdnr = activeInv.filter((i) => (i.docType === SalesDocType.CREDIT_NOTE || i.docType === SalesDocType.DEBIT_NOTE) && Boolean(i.customerGstin));
  const cdnur = activeInv.filter((i) => (i.docType === SalesDocType.CREDIT_NOTE || i.docType === SalesDocType.DEBIT_NOTE) && !i.customerGstin);

  // Consolidate B2CS by State + GST rate
  const b2csMap = new Map<string, { state: string; stateCode: string; rate: number; taxable: number; cgst: number; sgst: number; igst: number; source: string }>();
  b2cDirect.forEach((inv) => {
    inv.items.forEach((it) => {
      const k = `DIRECT_${inv.placeOfSupplyCode}_${it.gstRate}`;
      const c = b2csMap.get(k) || { state: inv.placeOfSupply, stateCode: inv.placeOfSupplyCode, rate: it.gstRate, taxable: 0, cgst: 0, sgst: 0, igst: 0, source: 'Direct B2C' };
      c.taxable += it.taxableValue;
      c.cgst += it.cgst;
      c.sgst += it.sgst;
      c.igst += it.igst;
      b2csMap.set(k, c);
    });
  });
  activeEco.forEach((tx) => {
    const sign = tx.transactionType === 'SALES RETURN' ? -1 : 1;
    const k = `ECO_${tx.eco}_${tx.stateCode}_${tx.gstRate}`;
    const c = b2csMap.get(k) || { state: tx.state, stateCode: tx.stateCode, rate: tx.gstRate, taxable: 0, cgst: 0, sgst: 0, igst: 0, source: `ECO (${tx.eco})` };
    c.taxable += sign * Math.abs(tx.taxableValue);
    c.cgst += sign * Math.abs(tx.cgst);
    c.sgst += sign * Math.abs(tx.sgst);
    c.igst += sign * Math.abs(tx.igst);
    b2csMap.set(k, c);
  });

  // HSN Summary
  const hsnMap = new Map<string, { hsn: string; qty: number; rate: number; taxable: number; cgst: number; sgst: number; igst: number }>();
  activeInv.forEach((inv) => {
    const sign = inv.docType === SalesDocType.CREDIT_NOTE ? -1 : 1;
    inv.items.forEach((it) => {
      const k = `${it.hsnSac || 'NA'}_${it.gstRate}`;
      const c = hsnMap.get(k) || { hsn: it.hsnSac || 'NA', qty: 0, rate: it.gstRate, taxable: 0, cgst: 0, sgst: 0, igst: 0 };
      c.qty += sign * it.qty;
      c.taxable += sign * it.taxableValue;
      c.cgst += sign * it.cgst;
      c.sgst += sign * it.sgst;
      c.igst += sign * it.igst;
      hsnMap.set(k, c);
    });
  });
  activeEco.forEach((tx) => {
    const sign = tx.transactionType === 'SALES RETURN' ? -1 : 1;
    const k = `${tx.hsn || 'NA'}_${tx.gstRate}`;
    const c = hsnMap.get(k) || { hsn: tx.hsn || 'NA', qty: 0, rate: tx.gstRate, taxable: 0, cgst: 0, sgst: 0, igst: 0 };
    c.qty += sign * Math.abs(tx.qty);
    c.taxable += sign * Math.abs(tx.taxableValue);
    c.cgst += sign * Math.abs(tx.cgst);
    c.sgst += sign * Math.abs(tx.sgst);
    c.igst += sign * Math.abs(tx.igst);
    hsnMap.set(k, c);
  });

  return {
    b2b,
    b2cDirect,
    b2cs: Array.from(b2csMap.values()),
    cdnr,
    cdnur,
    hsnSummary: Array.from(hsnMap.values()),
  };
}
