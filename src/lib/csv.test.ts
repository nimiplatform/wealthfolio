import { describe, expect, it } from 'vitest';
import { exportActivitiesToCsv, parseActivitiesFromCsv } from './csv';
import { createStarterWorkspace } from './starter-data';
import { parseWorkspaceJson, serializeWorkspaceJson } from './storage';

describe('CSV activity import/export and JSON workspace backup', () => {
  it('round-trips exported activities cleanly including commas and quotes in notes', () => {
    const ws = createStarterWorkspace();
    const activitiesWithQuotes = [
      {
        ...ws.activities[4],
        notes: 'Quarterly rebalance, "core ETF", zero fee',
      },
      ws.activities[16],
    ];

    const csv = exportActivitiesToCsv(activitiesWithQuotes, ws.accounts);
    expect(csv).toContain('"Quarterly rebalance, ""core ETF"", zero fee"');

    const imported = parseActivitiesFromCsv(csv, ws.accounts, 'USD');
    expect(imported.errors).toHaveLength(0);
    expect(imported.skippedRows).toBe(0);
    expect(imported.activities).toHaveLength(2);

    const buyRow = imported.activities.find((a) => a.type === 'BUY');
    expect(buyRow?.symbol).toBe('VTI');
    expect(buyRow?.accountId).toBe('acc-vanguard-taxable');
    expect(buyRow?.quantity).toBe(220);
    expect(buyRow?.unitPrice).toBe(252.4);
    expect(buyRow?.notes).toBe('Quarterly rebalance, "core ETF", zero fee');
  });

  it('rejects CSV missing required columns and skips malformed rows cleanly', () => {
    const ws = createStarterWorkspace();
    const badHeaders = parseActivitiesFromCsv('symbol,amount\nVTI,500', ws.accounts);
    expect(badHeaders.activities).toHaveLength(0);
    expect(badHeaders.errors[0]).toContain('Missing required CSV columns');

    const mixedCsv = [
      'date,account,type,symbol,name,assetClass,quantity,unitPrice,fee,currency,notes',
      '2026-12-01,Fidelity Roth IRA,DIV,SCHD,Schwab Dividend ETF,ETFs,1,245.50,0,USD,Q4 dividend',
      'not-a-date,Vanguard Taxable Brokerage,BUY,VTI,VTI,ETFs,5,280,0,USD,Bad date row',
    ].join('\n');

    const mixed = parseActivitiesFromCsv(mixedCsv, ws.accounts);
    expect(mixed.activities).toHaveLength(1);
    expect(mixed.skippedRows).toBe(1);
    expect(mixed.activities[0].type).toBe('DIVIDEND');
    expect(mixed.activities[0].accountId).toBe('acc-fidelity-roth');
    expect(mixed.activities[0].unitPrice).toBe(245.5);
  });

  it('serializes and restores valid JSON workspace backups while rejecting corrupt payloads', () => {
    const ws = createStarterWorkspace();
    const json = serializeWorkspaceJson(ws);
    const restored = parseWorkspaceJson(json);

    expect(restored).not.toBeNull();
    expect(restored!.accounts).toHaveLength(ws.accounts.length);
    expect(restored!.activities).toHaveLength(ws.activities.length);
    expect(restored!.targetAllocation.ETFs).toBe(42);

    expect(parseWorkspaceJson('{invalid json')).toBeNull();
    expect(parseWorkspaceJson('{"accounts":"not-an-array"}')).toBeNull();
  });
});
