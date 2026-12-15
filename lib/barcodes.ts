import Papa from "papaparse";

export type BarcodeFormat = "code128" | "ean13" | "upca";
export type PreparedRow = {
  originalRow: number;
  value: string;
  caption: string;
  valid: boolean;
  errors: string[];
};

const checksum = (digits: string) => {
  let sum = 0;
  for (let index = digits.length - 1, weight = 3; index >= 0; index -= 1, weight = weight === 3 ? 1 : 3) {
    sum += Number(digits[index]) * weight;
  }
  return String((10 - (sum % 10)) % 10);
};

export function normalizeBarcodeValue(raw: string, format: BarcodeFormat): PreparedRow["value"] {
  return raw.trim().replace(/[\s-]/g, "");
}

export function validateBarcode(value: string, format: BarcodeFormat): { value: string; errors: string[] } {
  const normalized = normalizeBarcodeValue(value, format);
  const errors: string[] = [];
  if (format === "code128") {
    if (!normalized) errors.push("Code 128 requires a value.");
    else if (!/^[\x20-\x7E]+$/.test(normalized)) errors.push("Code 128 accepts printable ASCII characters only.");
    return { value: normalized, errors };
  }
  if (!/^\d+$/.test(normalized)) return { value: normalized, errors: [`${format === "ean13" ? "EAN-13" : "UPC-A"} accepts digits only.`] };
  const target = format === "ean13" ? 13 : 12;
  if (![target - 1, target].includes(normalized.length)) return { value: normalized, errors: [`Enter ${target - 1} digits to calculate the check digit, or ${target} digits including it.`] };
  if (normalized.length === target - 1) return { value: normalized + checksum(normalized), errors };
  if (checksum(normalized.slice(0, -1)) !== normalized.at(-1)) errors.push("The check digit is incorrect. Remove it to have the correct digit calculated.");
  return { value: normalized, errors };
}

export function prepareRows(source: string[][], format: BarcodeFormat): PreparedRow[] {
  return source.filter((fields) => fields.some((field) => String(field ?? "").trim())).map((fields, index) => {
    const checked = validateBarcode(String(fields[0] ?? ""), format);
    return {
      originalRow: index + 1,
      value: checked.value,
      caption: String(fields[1] ?? "").trim(),
      valid: checked.errors.length === 0,
      errors: checked.errors,
    };
  });
}

export async function parseSpreadsheet(file: File): Promise<string[][]> {
  const extension = file.name.toLowerCase().split(".").pop();
  if (!extension || !["csv", "xls", "xlsx"].includes(extension)) throw new Error("Choose a CSV, XLS or XLSX file.");
  if (file.size > 5 * 1024 * 1024) throw new Error("Spreadsheet files must be 5 MB or smaller.");
  if (extension === "csv") return parseCsvText(await file.text());
  const XLSX = await import("xlsx");
  const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const first = workbook.SheetNames[0];
  if (!first) throw new Error("The workbook has no worksheets.");
  return XLSX.utils.sheet_to_json<string[]>(workbook.Sheets[first], { header: 1, raw: false, defval: "" });
}

export const rowIsValid = (row: PreparedRow) => row.valid;

export function parseCsvText(text: string): string[][] {
  // A list with one value per line has no delimiter to detect. Specify
  // CSV for that case and keep quoted fields and malformed-quote errors.
  const parsed = Papa.parse<string[]>(text, {
    delimiter: /[,\t;|]/.test(text) ? "" : ",",
    skipEmptyLines: "greedy",
  });
  const error = parsed.errors.find(issue => issue.code !== "UndetectableDelimiter");
  if (error) throw new Error(error.message);
  return parsed.data;
}

export function rowsAsCsv(rows: string[][]): string {
  return Papa.unparse(rows, { newline: "\n", quotes: true });
}
