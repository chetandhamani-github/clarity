import { getDatabase } from '@/services/database';
import { getAllAccounts } from '@/services/database/account-dao';
import {
    getSpentByCategory,
} from '@/services/database/budget-dao';
import { getGoals } from '@/services/database/goal-dao';
import { getAllInvestmentHoldings } from '@/services/database/investment-dao';
import { computeAdditionalHoldingsValue, computeNetWorth } from '@/utils/account-metrics';
import {
    getMonthlyTotals,
    getTopMerchants,
    getTransactions,
} from '@/services/database/transaction-dao';
import { getLocalTodayYmd } from '@/utils/date';
import { getCurrencySymbol } from '@/utils/format';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';

export interface ExportStats {
  transactionCount: number;
  accountCount: number;
  goalCount: number;
}

export async function getExportStats(): Promise<ExportStats> {
  const db = getDatabase();
  const txRes = await db.getFirstAsync<{ count: number }>(
    'SELECT COUNT(*) as count FROM transactions'
  );
  const accRes = await db.getFirstAsync<{ count: number }>(
    'SELECT COUNT(*) as count FROM accounts'
  );
  const goalRes = await db.getFirstAsync<{ count: number }>('SELECT COUNT(*) as count FROM goals');

  return {
    transactionCount: txRes?.count ?? 0,
    accountCount: accRes?.count ?? 0,
    goalCount: goalRes?.count ?? 0,
  };
}

function escapeCsvCell(val: string | number | undefined | null): string {
  if (val === undefined || val === null) return '""';
  let str = String(val);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

export async function exportTransactionsToCSV(): Promise<{
  success: boolean;
  uri?: string;
  message?: string;
}> {
  try {
    const transactions = await getTransactions();

    // Build CSV header and rows
    const headers = [
      'ID',
      'Date',
      'Type',
      'Account',
      'Destination Account',
      'Category',
      'Merchant',
      'Amount',
      'Recurring',
      'Note',
    ];
    const rows = transactions.map((t) =>
      [
        escapeCsvCell(t.id),
        escapeCsvCell(t.date),
        escapeCsvCell(t.type),
        escapeCsvCell(t.accountName),
        escapeCsvCell(t.toAccountName || ''),
        escapeCsvCell(t.category),
        escapeCsvCell(t.merchant),
        Number(t.amount).toFixed(2),
        t.isRecurring ? 'Yes' : 'No',
        escapeCsvCell(t.note || ''),
      ].join(',')
    );

    const csvContent = [headers.join(','), ...rows].join('\n');
    const filename = `clarity_transactions_${getLocalTodayYmd()}.csv`;
    const fileUri = `${FileSystem.cacheDirectory}${filename}`;

    await FileSystem.writeAsStringAsync(fileUri, csvContent, {
      encoding: FileSystem.EncodingType.UTF8,
    });

    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(fileUri, {
        mimeType: 'text/csv',
        dialogTitle: 'Export Clarity Transactions (CSV)',
        UTI: 'public.comma-separated-values-text',
      });
    }

    return { success: true, uri: fileUri };
  } catch (error: any) {
    return { success: false, message: error?.message || 'Failed to export CSV' };
  }
}

export async function exportFullBackupToJSON(): Promise<{
  success: boolean;
  uri?: string;
  message?: string;
}> {
  try {
    const { generateDatabaseSnapshot } = await import('@/services/database/backup-restore-service');
    const snapshot = await generateDatabaseSnapshot();

    const jsonString = JSON.stringify(snapshot, null, 2);
    const filename = `clarity_full_backup_${getLocalTodayYmd()}.json`;
    const fileUri = `${FileSystem.cacheDirectory}${filename}`;

    await FileSystem.writeAsStringAsync(fileUri, jsonString, {
      encoding: FileSystem.EncodingType.UTF8,
    });

    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(fileUri, {
        mimeType: 'application/json',
        dialogTitle: 'Export Clarity Backup (JSON)',
        UTI: 'public.json',
      });
    }

    return { success: true, uri: fileUri };
  } catch (error: any) {
    return { success: false, message: error?.message || 'Failed to export JSON' };
  }
}

export async function exportFinancialSummaryReport(
  month?: number,
  year?: number
): Promise<{ success: boolean; uri?: string; message?: string }> {
  try {
    const now = new Date();
    const m = month || now.getMonth() + 1;
    const y = year || now.getFullYear();
    const monthName = new Date(y, m - 1, 1).toLocaleString('default', {
      month: 'long',
      year: 'numeric',
    });

    const accounts = await getAllAccounts();
    const holdings = await getAllInvestmentHoldings().catch(() => []);
    const holdingsValue = holdings.reduce((sum, h) => sum + (h.currentValue || 0), 0);
    const totals = await getMonthlyTotals(m, y);
    const spending = await getSpentByCategory(m, y);
    const topMerchants = await getTopMerchants(m, y, 10);
    const goals = await getGoals();
    const sym = getCurrencySymbol();

    const additionalHoldingsValue = computeAdditionalHoldingsValue(accounts, holdings);
    const { netWorth } = computeNetWorth(accounts, additionalHoldingsValue);
    const cashFlow = totals.income - totals.expenses;
    const savingsRate = totals.income > 0 ? ((cashFlow / totals.income) * 100).toFixed(1) : '0';

    let report = `=================================================\n`;
    report += `           CLARITY FINANCIAL REPORT              \n`;
    report += `               ${monthName}                      \n`;
    report += `=================================================\n\n`;

    report += `1. EXECUTIVE SNAPSHOT\n`;
    report += `-------------------------------------------------\n`;
    report += `Total Net Worth : ${sym}${netWorth.toLocaleString()}\n`;
    if (holdingsValue > 0) {
      report += `Investments     : ${sym}${holdingsValue.toLocaleString()}\n`;
    }
    report += `Monthly Income  : ${sym}${totals.income.toLocaleString()}\n`;
    report += `Monthly Expenses: ${sym}${totals.expenses.toLocaleString()}\n`;
    report += `Net Cash Flow   : ${cashFlow >= 0 ? '+' : ''}${sym}${cashFlow.toLocaleString()}\n`;
    report += `Savings Rate    : ${savingsRate}%\n\n`;

    report += `2. ACCOUNTS SUMMARY\n`;
    report += `-------------------------------------------------\n`;
    for (const acc of accounts) {
      report += `- ${acc.name} (${acc.type}): ${sym}${acc.balance.toLocaleString()} ${acc.institution ? `[${acc.institution}]` : ''}\n`;
    }
    report += `\n`;

    report += `3. SPENDING BY CATEGORY\n`;
    report += `-------------------------------------------------\n`;
    const sortedCategories = Object.entries(spending).sort(([, a], [, b]) => b - a);
    if (sortedCategories.length === 0) {
      report += `No expense records for this month.\n`;
    } else {
      for (const [cat, amt] of sortedCategories) {
        report += `- ${cat.padEnd(20)}: ${sym}${amt.toLocaleString()}\n`;
      }
    }
    report += `\n`;

    report += `4. TOP MERCHANTS\n`;
    report += `-------------------------------------------------\n`;
    if (topMerchants.length === 0) {
      report += `No merchant records for this month.\n`;
    } else {
      for (const tm of topMerchants) {
        report += `- ${tm.merchant.padEnd(20)}: ${sym}${tm.total.toLocaleString()}\n`;
      }
    }
    report += `\n`;

    report += `5. SAVINGS GOALS STATUS\n`;
    report += `-------------------------------------------------\n`;
    for (const g of goals) {
      const pct = g.targetAmount > 0 ? ((g.currentAmount / g.targetAmount) * 100).toFixed(0) : '0';
      report += `- ${g.name}: ${sym}${g.currentAmount.toLocaleString()} / ${sym}${g.targetAmount.toLocaleString()} (${pct}%)\n`;
    }
    report += `\n=================================================\n`;
    report += `Generated on ${new Date().toLocaleString()} by Clarity\n`;

    const filename = `clarity_financial_report_${y}_${m}.txt`;
    const fileUri = `${FileSystem.cacheDirectory}${filename}`;

    await FileSystem.writeAsStringAsync(fileUri, report, {
      encoding: FileSystem.EncodingType.UTF8,
    });

    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(fileUri, {
        mimeType: 'text/plain',
        dialogTitle: `Export Financial Report (${monthName})`,
        UTI: 'public.plain-text',
      });
    }

    return { success: true, uri: fileUri };
  } catch (error: any) {
    return { success: false, message: error?.message || 'Failed to export report' };
  }
}

import * as Print from 'expo-print';

export interface StatementExportOptions {
  format: 'pdf' | 'csv';
  dateFrom?: string;
  dateTo?: string;
  accountId?: string;
  category?: string;
  action?: 'share' | 'print';
}

function escapeHtml(value: unknown): string {
  if (value === undefined || value === null) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function exportCustomStatement(options: StatementExportOptions): Promise<{
  success: boolean;
  uri?: string;
  message?: string;
}> {
  try {
    const transactions = await getTransactions({
      dateFrom: options.dateFrom,
      dateTo: options.dateTo,
      accountId: options.accountId,
      category: options.category,
    });

    const accounts = await getAllAccounts();
    const selectedAccount = options.accountId
      ? accounts.find((a) => a.id === options.accountId)
      : null;

    const sym = getCurrencySymbol();
    const safeSym = escapeHtml(sym);
    const totalIncome = transactions
      .filter((t) => t.type === 'income')
      .reduce((sum, t) => sum + t.amount, 0);
    const totalExpense = transactions
      .filter((t) => t.type === 'expense')
      .reduce((sum, t) => sum + t.amount, 0);
    const netCashFlow = totalIncome - totalExpense;

    const dateRangeLabel =
      options.dateFrom && options.dateTo
        ? `${options.dateFrom} to ${options.dateTo}`
        : options.dateFrom
          ? `From ${options.dateFrom}`
          : options.dateTo
            ? `Up to ${options.dateTo}`
            : 'All Time';

    if (options.format === 'csv') {
      const headers = [
        'ID',
        'Date',
        'Type',
        'Account',
        'Destination Account',
        'Category',
        'Merchant',
        'Amount',
        'Recurring',
        'Note',
      ];
      const rows = transactions.map((t) =>
        [
          escapeCsvCell(t.id),
          escapeCsvCell(t.date),
          escapeCsvCell(t.type),
          escapeCsvCell(t.accountName),
          escapeCsvCell(t.toAccountName || ''),
          escapeCsvCell(t.category),
          escapeCsvCell(t.merchant),
          t.amount,
          t.isRecurring ? 'Yes' : 'No',
          escapeCsvCell(t.note || ''),
        ].join(',')
      );

      const csvContent = [headers.join(','), ...rows].join('\n');
      const filename = `clarity_statement_${getLocalTodayYmd()}.csv`;
      const fileUri = `${FileSystem.cacheDirectory}${filename}`;

      await FileSystem.writeAsStringAsync(fileUri, csvContent, {
        encoding: FileSystem.EncodingType.UTF8,
      });

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(fileUri, {
          mimeType: 'text/csv',
          dialogTitle: 'Export Clarity Statement (CSV)',
          UTI: 'public.comma-separated-values-text',
        });
      }

      return { success: true, uri: fileUri };
    } else {
      // Formatted HTML/PDF Statement
      const rowsHtml = transactions
        .map((t) => {
          const isIncome = t.type === 'income';
          const sign = isIncome ? '+' : t.type === 'expense' ? '-' : '';
          const color = isIncome ? '#10B981' : '#111827';
          const displayMerchant = escapeHtml(t.type === 'transfer' ? 'Transfer' : t.merchant);
          const accountLabel = `${escapeHtml(t.accountName)}${t.toAccountName ? ` → ${escapeHtml(t.toAccountName)}` : ''}`;
          return `
            <tr>
              <td>${escapeHtml(t.date)}</td>
              <td>${displayMerchant}</td>
              <td><span class="badge">${escapeHtml(t.category)}</span></td>
              <td>${accountLabel}</td>
              <td style="text-align: right; color: ${color}; font-weight: 600;">${sign}${safeSym}${t.amount.toFixed(2)}</td>
            </tr>
          `;
        })
        .join('');

      const safeDateRangeLabel = escapeHtml(dateRangeLabel);
      const safeAccountSummary = selectedAccount
        ? `${escapeHtml(selectedAccount.name)} (${escapeHtml(selectedAccount.type)})`
        : 'All Accounts';

      const htmlContent = `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <title>Clarity Financial Statement</title>
          <style>
            @page { margin: 20mm; }
            body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #111827; margin: 0; padding: 24px; line-height: 1.5; }
            .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #E5E7EB; padding-bottom: 20px; margin-bottom: 25px; }
            .brand { font-size: 26px; font-weight: 800; color: #4F46E5; letter-spacing: -0.5px; }
            .title { font-size: 13px; text-transform: uppercase; color: #6B7280; letter-spacing: 0.8px; margin-top: 4px; font-weight: 600; }
            .meta { text-align: right; font-size: 13px; color: #4B5563; line-height: 1.6; }
            .summary-cards { display: flex; gap: 15px; margin-bottom: 25px; }
            .card { flex: 1; background: #F9FAFB; border: 1px solid #E5E7EB; border-radius: 10px; padding: 15px; }
            .card-label { font-size: 11px; text-transform: uppercase; color: #6B7280; font-weight: 700; letter-spacing: 0.5px; }
            .card-value { font-size: 20px; font-weight: 700; margin-top: 5px; color: #111827; }
            table { width: 100%; border-collapse: collapse; margin-top: 15px; font-size: 13px; }
            th { text-align: left; background: #F3F4F6; padding: 10px 12px; color: #374151; font-weight: 600; border-bottom: 1px solid #E5E7EB; }
            td { padding: 10px 12px; border-bottom: 1px solid #F3F4F6; }
            .badge { background: #E0E7FF; color: #4338CA; padding: 2px 8px; border-radius: 4px; font-size: 11px; font-weight: 600; }
            .footer { margin-top: 40px; font-size: 11px; color: #9CA3AF; text-align: center; border-top: 1px solid #E5E7EB; padding-top: 15px; }
          </style>
        </head>
        <body>
          <div class="header">
            <div>
              <div class="brand">CLARITY</div>
              <div class="title">Official Financial Statement</div>
            </div>
            <div class="meta">
              <div><strong>Period:</strong> ${safeDateRangeLabel}</div>
              <div><strong>Account:</strong> ${safeAccountSummary}</div>
              <div><strong>Generated:</strong> ${escapeHtml(new Date().toLocaleDateString())}</div>
            </div>
          </div>

          <div class="summary-cards">
            <div class="card">
              <div class="card-label">Total Income</div>
              <div class="card-value" style="color: #10B981;">+${safeSym}${totalIncome.toFixed(2)}</div>
            </div>
            <div class="card">
              <div class="card-label">Total Expenses</div>
              <div class="card-value" style="color: #EF4444;">-${safeSym}${totalExpense.toFixed(2)}</div>
            </div>
            <div class="card">
              <div class="card-label">Net Cash Flow</div>
              <div class="card-value" style="color: ${netCashFlow >= 0 ? '#10B981' : '#EF4444'};">
                ${netCashFlow >= 0 ? '+' : ''}${safeSym}${netCashFlow.toFixed(2)}
              </div>
            </div>
          </div>

          <div style="font-weight: 700; font-size: 15px; margin-bottom: 5px; color: #374151;">Transaction History (${transactions.length})</div>
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Description / Merchant</th>
                <th>Category</th>
                <th>Account</th>
                <th style="text-align: right;">Amount</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml || '<tr><td colspan="5" style="text-align: center; color: #9CA3AF;">No transactions in this period</td></tr>'}
            </tbody>
          </table>

          <div class="footer">
            Generated securely by Clarity Personal Finance App on ${escapeHtml(new Date().toLocaleString())}
          </div>
        </body>
        </html>
      `;

      if (options.action === 'print') {
        await Print.printAsync({ html: htmlContent });
        return { success: true };
      }

      // Convert HTML into actual binary PDF file
      const { uri: pdfUri } = await Print.printToFileAsync({
        html: htmlContent,
      });

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(pdfUri, {
          mimeType: 'application/pdf',
          dialogTitle: 'Clarity Statement (PDF)',
          UTI: 'com.adobe.pdf',
        });
      }

      return { success: true, uri: pdfUri };
    }
  } catch (error: any) {
    return { success: false, message: error?.message || 'Failed to export statement' };
  }
}

const EXPORT_CACHE_FILE_PREFIX = 'clarity_';

/**
 * Deletes temporary exported CSV/JSON/report/PDF statement files created in cache storage.
 */
export async function clearCachedExportFiles(): Promise<void> {
  const cacheDir = FileSystem.cacheDirectory;
  if (!cacheDir) return;

  try {
    const entries = await FileSystem.readDirectoryAsync(cacheDir);
    await Promise.all(
      entries
        .filter((name) => name.startsWith(EXPORT_CACHE_FILE_PREFIX))
        .map((name) =>
          FileSystem.deleteAsync(`${cacheDir}${name}`, { idempotent: true }).catch(() => {})
        )
    );

    const printDir = `${cacheDir}Print/`;
    const printInfo = await FileSystem.getInfoAsync(printDir).catch(() => ({ exists: false }));
    if (printInfo.exists) {
      const printFiles = await FileSystem.readDirectoryAsync(printDir).catch(() => []);
      await Promise.all(
        printFiles
          .filter((name) => name.toLowerCase().endsWith('.pdf'))
          .map((name) =>
            FileSystem.deleteAsync(`${printDir}${name}`, { idempotent: true }).catch(() => {})
          )
      );
    }
  } catch {
    // Ignore cache cleanup errors in headless/test environments
  }
}
