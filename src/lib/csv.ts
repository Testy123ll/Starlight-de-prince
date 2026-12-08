import { nairaToKobo } from "./format";

export interface ParsedCsvProductRow {
  sku: string;
  name: string;
  board_type: string;
  brand: string;
  length_mm: number;
  width_mm: number;
  thickness_mm: number;
  grade: string;
  origin: "local" | "imported";
  selling_price_kobo: number;
  cost_price_kobo: number;
  low_stock_level: number;
  opening_stock: number;
}

export interface CsvParseResult {
  rows: ParsedCsvProductRow[];
  errors: string[];
}

export const SAMPLE_PRODUCT_CSV = `sku,name,board_type,brand,length_mm,width_mm,thickness_mm,grade,origin,selling_price_naira,cost_price_naira,low_stock_level,opening_stock
PLY-MAR-18,[Sample] Royal Marine Plywood 18mm,Plywood,Royal Timber,2440,1220,18,A,imported,42500,35000,20,50
MDF-OAK-16,[Sample] Oak Veneer MDF 16mm,MDF,EuroPanel,2440,1220,16,A,imported,36500,29000,15,30`;

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

export function parseProductsCsv(csvText: string): CsvParseResult {
  const lines = csvText
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    return { rows: [], errors: ["CSV must include a header row and at least one product row."] };
  }

  const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const required = [
    "sku",
    "name",
    "board_type",
    "length_mm",
    "width_mm",
    "thickness_mm",
    "origin",
    "selling_price_naira",
  ];
  const missing = required.filter((col) => !headers.includes(col));
  if (missing.length > 0) {
    return { rows: [], errors: [`Missing required CSV columns: ${missing.join(", ")}`] };
  }

  const rows: ParsedCsvProductRow[] = [];
  const errors: string[] = [];

  for (let idx = 1; idx < lines.length; idx += 1) {
    const lineNo = idx + 1;
    const values = splitCsvLine(lines[idx]);
    const rec: Record<string, string> = {};
    headers.forEach((h, i) => {
      rec[h] = values[i] ?? "";
    });

    const sku = (rec.sku ?? "").toUpperCase();
    const name = rec.name ?? "";
    const boardType = rec.board_type ?? "";
    const lengthMm = Number(rec.length_mm);
    const widthMm = Number(rec.width_mm);
    const thicknessMm = Number(rec.thickness_mm);
    const originRaw = (rec.origin ?? "local").toLowerCase();
    const sellingNaira = Number(rec.selling_price_naira);
    const costNaira = Number(rec.cost_price_naira || "0");
    const lowStock = Number(rec.low_stock_level || "10");
    const openingStock = Number(rec.opening_stock || "0");

    if (sku.length < 2) {
      errors.push(`Row ${lineNo}: SKU must be at least 2 characters.`);
      continue;
    }
    if (name.length < 2 || boardType.length < 2) {
      errors.push(`Row ${lineNo}: name and board_type are required.`);
      continue;
    }
    if (!Number.isInteger(lengthMm) || lengthMm <= 0 || !Number.isInteger(widthMm) || widthMm <= 0) {
      errors.push(`Row ${lineNo}: length_mm and width_mm must be positive integers.`);
      continue;
    }
    if (!Number.isFinite(thicknessMm) || thicknessMm <= 0) {
      errors.push(`Row ${lineNo}: thickness_mm must be a positive number.`);
      continue;
    }
    if (originRaw !== "local" && originRaw !== "imported") {
      errors.push(`Row ${lineNo}: origin must be 'local' or 'imported'.`);
      continue;
    }
    if (!Number.isFinite(sellingNaira) || sellingNaira < 0 || !Number.isFinite(costNaira) || costNaira < 0) {
      errors.push(`Row ${lineNo}: prices must be non-negative numbers.`);
      continue;
    }
    if (!Number.isInteger(openingStock) || openingStock < 0) {
      errors.push(`Row ${lineNo}: opening_stock must be a non-negative integer.`);
      continue;
    }

    rows.push({
      sku,
      name,
      board_type: boardType,
      brand: rec.brand ?? "",
      length_mm: lengthMm,
      width_mm: widthMm,
      thickness_mm: thicknessMm,
      grade: rec.grade || "A",
      origin: originRaw,
      selling_price_kobo: nairaToKobo(sellingNaira),
      cost_price_kobo: nairaToKobo(costNaira),
      low_stock_level: Number.isInteger(lowStock) && lowStock >= 0 ? lowStock : 10,
      opening_stock: openingStock,
    });
  }

  return { rows, errors };
}
