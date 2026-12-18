import { createId, round2, round4 } from './portfolio-math';
import {
  ACTIVITY_TYPES,
  ASSET_CLASSES,
  type Account,
  type Activity,
  type ActivityType,
  type AssetClass,
} from './types';

export const ACTIVITY_CSV_HEADERS = [
  'date',
  'account',
  'type',
  'symbol',
  'name',
  'assetClass',
  'quantity',
  'unitPrice',
  'fee',
  'currency',
  'notes',
] as const;

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replaceAll('"', '""')}"`;
  }
  return str;
}

export function exportActivitiesToCsv(
  activities: readonly Activity[],
  accounts: readonly Account[],
): string {
  const accountNameById = new Map(accounts.map((a) => [a.id, a.name]));
  const lines = [ACTIVITY_CSV_HEADERS.join(',')];

  const sorted = [...activities].sort(
    (a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id),
  );

  for (const act of sorted) {
    const accountName = accountNameById.get(act.accountId) ?? act.accountId;
    lines.push(
      [
        act.date,
        accountName,
        act.type,
        act.symbol,
        act.name,
        act.assetClass,
        act.quantity,
        act.unitPrice,
        act.fee,
        act.currency,
        act.notes,
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }

  return lines.join('\n');
}

function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let cell = '';
  let inQuotes = false;

  const normalized = csvText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(cell.trim());
      cell = '';
    } else if (ch === '\n') {
      currentRow.push(cell.trim());
      if (currentRow.some((c) => c.length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  currentRow.push(cell.trim());
  if (currentRow.some((c) => c.length > 0)) {
    rows.push(currentRow);
  }
  return rows;
}

function normalizeActivityType(raw: string): ActivityType | null {
  const upper = raw.trim().toUpperCase();
  if ((ACTIVITY_TYPES as readonly string[]).includes(upper)) {
    return upper as ActivityType;
  }
  if (upper === 'DIV' || upper === 'INTEREST') return 'DIVIDEND';
  if (upper === 'TRANSFER_IN' || upper === 'CONTRIBUTION') return 'DEPOSIT';
  if (upper === 'TRANSFER_OUT') return 'WITHDRAWAL';
  return null;
}

function normalizeAssetClass(raw: string, type: ActivityType): AssetClass {
  const cleaned = raw.trim().toLowerCase();
  for (const cls of ASSET_CLASSES) {
    if (cls.toLowerCase() === cleaned) return cls;
  }
  if (cleaned.includes('etf') || cleaned.includes('fund')) return 'ETFs';
  if (cleaned.includes('bond') || cleaned.includes('treasury') || cleaned.includes('fixed')) {
    return 'Bonds';
  }
  if (cleaned.includes('crypto') || cleaned.includes('btc') || cleaned.includes('eth')) {
    return 'Crypto';
  }
  if (cleaned.includes('real') || cleaned.includes('reit')) return 'Real Estate';
  if (cleaned.includes('cash') || type === 'DEPOSIT' || type === 'WITHDRAWAL' || type === 'FEE') {
    return 'Cash';
  }
  return 'Equities';
}

export interface CsvImportResult {
  readonly activities: readonly Activity[];
  readonly skippedRows: number;
  readonly errors: readonly string[];
}

export function parseActivitiesFromCsv(
  csvText: string,
  accounts: readonly Account[],
  fallbackCurrency: string = 'USD',
): CsvImportResult {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) {
    return {
      activities: [],
      skippedRows: 0,
      errors: ['CSV must include a header row and at least one activity row.'],
    };
  }

  const headerMap = new Map<string, number>();
  rows[0].forEach((col, idx) => {
    headerMap.set(col.toLowerCase().replace(/[^a-z]/g, ''), idx);
  });

  const colIndex = (...aliases: string[]): number => {
    for (const alias of aliases) {
      const idx = headerMap.get(alias);
      if (idx !== undefined) return idx;
    }
    return -1;
  };

  const iDate = colIndex('date', 'activitydate', 'tradedate');
  const iAccount = colIndex('account', 'accountname', 'accountid');
  const iType = colIndex('type', 'activitytype', 'action');
  const iSymbol = colIndex('symbol', 'ticker');
  const iName = colIndex('name', 'assetname', 'description');
  const iClass = colIndex('assetclass', 'class', 'category');
  const iQty = colIndex('quantity', 'shares', 'qty');
  const iPrice = colIndex('unitprice', 'price', 'amount');
  const iFee = colIndex('fee', 'commission', 'fees');
  const iCurrency = colIndex('currency');
  const iNotes = colIndex('notes', 'note', 'comment', 'memo');

  if (iDate < 0 || iType < 0) {
    return {
      activities: [],
      skippedRows: rows.length - 1,
      errors: ['Missing required CSV columns: "date" and "type".'],
    };
  }

  const defaultAccount = accounts[0];
  const activities: Activity[] = [];
  const errors: string[] = [];
  let skippedRows = 0;

  for (let r = 1; r < rows.length; r += 1) {
    const row = rows[r];
    const rawDate = (row[iDate] ?? '').slice(0, 10);
    const type = normalizeActivityType(row[iType] ?? '');

    if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate) || !type) {
      skippedRows += 1;
      errors.push(`Row ${r + 1}: invalid date or activity type.`);
      continue;
    }

    const rawAccount = iAccount >= 0 ? row[iAccount] ?? '' : '';
    const matchedAccount =
      accounts.find(
        (a) =>
          a.id === rawAccount ||
          a.name.toLowerCase() === rawAccount.toLowerCase() ||
          a.name.toLowerCase().includes(rawAccount.toLowerCase()),
      ) ?? defaultAccount;

    if (!matchedAccount) {
      skippedRows += 1;
      errors.push(`Row ${r + 1}: no target account found.`);
      continue;
    }

    const rawSymbol = (iSymbol >= 0 ? row[iSymbol] ?? '' : '').trim().toUpperCase();
    const isCashType = type === 'DEPOSIT' || type === 'WITHDRAWAL' || type === 'FEE';
    const symbol = rawSymbol || (isCashType ? 'CASH' : 'UNKNOWN');

    const rawQty = Number((iQty >= 0 ? row[iQty] ?? '' : '').replace(/[$,]/g, ''));
    const rawPrice = Number((iPrice >= 0 ? row[iPrice] ?? '' : '').replace(/[$,]/g, ''));
    const rawFee = Number((iFee >= 0 ? row[iFee] ?? '0' : '0').replace(/[$,]/g, ''));

    const quantity = Number.isFinite(rawQty) && rawQty > 0 ? round4(rawQty) : 1;
    const unitPrice = Number.isFinite(rawPrice) && rawPrice >= 0 ? round2(rawPrice) : 0;
    const fee = Number.isFinite(rawFee) && rawFee >= 0 ? round2(rawFee) : 0;

    if (quantity * unitPrice <= 0 && fee <= 0) {
      skippedRows += 1;
      errors.push(`Row ${r + 1}: activity amount must be greater than zero.`);
      continue;
    }

    const assetClass = normalizeAssetClass(iClass >= 0 ? row[iClass] ?? '' : '', type);
    const name = (iName >= 0 ? row[iName] ?? '' : '').trim() || symbol;
    const currency =
      (iCurrency >= 0 ? row[iCurrency] ?? '' : '').trim().toUpperCase() ||
      matchedAccount.currency ||
      fallbackCurrency;
    const notes = iNotes >= 0 ? row[iNotes] ?? '' : '';

    activities.push({
      id: createId('act'),
      accountId: matchedAccount.id,
      type,
      date: rawDate,
      symbol,
      name,
      assetClass,
      quantity,
      unitPrice,
      fee,
      currency,
      notes,
    });
  }

  return { activities, skippedRows, errors };
}
