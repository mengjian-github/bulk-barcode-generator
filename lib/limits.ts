// The free batch allowance is kept per device, in the browser's local storage,
// so the tool works without an account and the numbers stay honest offline.
// The books tool reads the same allowance as the home tool: one shared pool.

export const MAX_FREE_ROWS_PER_BATCH = 100;
export const MONTHLY_FREE_BATCH_LIMIT = 20;

type MonthRecord = { year: number; month: number; used: number };
type RecordPair = { monthly: MonthRecord; session: { used: number } };

const KEY = "bulk-barcode-limits-v1";

const emptyPair = (): RecordPair => ({
  monthly: { year: new Date().getUTCFullYear(), month: new Date().getUTCMonth(), used: 0 },
  session: { used: 0 },
});

/** Read the stored allowance, rolling the monthly counter over into a new calendar month. */
export function readStoredLimits(): RecordPair {
  try {
    const saved = localStorage.getItem(KEY);
    if (!saved) return emptyPair();
    const parsed = JSON.parse(saved) as Partial<RecordPair>;
    const now = new Date();
    const monthly: MonthRecord = {
      year: parsed.monthly?.year ?? now.getUTCFullYear(),
      month: parsed.monthly?.month ?? now.getUTCMonth(),
      used: parsed.monthly?.used ?? 0,
    };
    if (monthly.year !== now.getUTCFullYear() || monthly.month !== now.getUTCMonth()) {
      const fresh = { ...emptyPair(), monthly: { ...monthly, year: now.getUTCFullYear(), month: now.getUTCMonth(), used: 0 } };
      try { localStorage.setItem(KEY, JSON.stringify(fresh)); } catch { /* storage unavailable */ }
      return fresh;
    }
    return { monthly, session: { used: parsed.session?.used ?? 0 } };
  } catch {
    return emptyPair();
  }
}

/** One scan record per generated batch, holding the rows the print check fills in. */
export type ScanRecord = {
  id: number;
  format: string;
  completed: boolean;
  first: string;
  middle: string;
  last: string;
};

const SCAN_KEY = "bulk-barcode-scans-v1";

export function loadScanRecords(): ScanRecord[] {
  try {
    const saved = localStorage.getItem(SCAN_KEY);
    if (!saved) return [];
    const parsed = JSON.parse(saved) as ScanRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function storeScanRecords(records: ScanRecord[]) {
  try {
    localStorage.setItem(SCAN_KEY, JSON.stringify(records.slice(-50)));
  } catch {
    /* storage unavailable */
  }
}

/** Create the record for a batch that was just generated (one counted batch). */
export function createScanRecord(batchNumber: number, format: string): ScanRecord {
  const record: ScanRecord = { id: batchNumber, format, completed: false, first: "", middle: "", last: "" };
  storeScanRecords([...loadScanRecords(), record]);
  return record;
}

export function scanRecordComplete(record: ScanRecord): boolean {
  return Boolean(record.first && record.middle && record.last);
}

/** Store one scan entry and return the updated record. */
export function updateScanRecord(id: number, field: "first" | "middle" | "last", value: string): ScanRecord | null {
  const records = loadScanRecords();
  const index = records.findIndex((record) => record.id === id);
  if (index < 0) return null;
  const updated: ScanRecord = { ...records[index]!, [field]: value, completed: scanRecordComplete({ ...records[index]!, [field]: value }) };
  records[index] = updated;
  storeScanRecords(records);
  return updated;
}
