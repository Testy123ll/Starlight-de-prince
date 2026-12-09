import { nairaToKobo } from "./format";

export interface ParsedCsvProductRow {
  sku: string;
  name: string;
  board_type: string;
  variant: string;
  thickness: string;
  size: string;
  brand: string;
  origin: "local" | "imported";
  selling_price_kobo: number | null;
  cost_price_kobo: number | null;
  low_stock_level: number;
  opening_stock: number;
  show_on_website: boolean;
}

export interface CsvParseResult {
  rows: ParsedCsvProductRow[];
  errors: string[];
}

export const SAMPLE_PRODUCT_CSV = `board_type,variant,thickness,size,origin,selling_price_naira,cost_price_naira,low_stock_level,opening_stock,show_on_website
MDF,,3/4 inch,,local,,,,0,0,false
HDF,straight,,,imported,,,,0,0,false
Plywood,,1/2 inch,4x8 ft,local,18500,15000,10,40,true`;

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
  const hasType = headers.includes("board_type") || headers.includes("type");
  if (!hasType) {
    return { rows: [], errors: ["Missing required CSV column: board_type (or type)"] };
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

    const boardType = (rec.board_type || rec.type || "").trim();
    const variant = (rec.variant || "").trim();
    const thickness = (rec.thickness || (rec.thickness_mm ? `${rec.thickness_mm}mm` : "")).trim();
    const size = (
      rec.size ||
      (rec.length_mm && rec.width_mm ? `${rec.length_mm}x${rec.width_mm}mm` : "")
    ).trim();
    const name = (
      rec.name ||
      [boardType, variant, thickness].filter(Boolean).join(" ")
    ).trim();
    const sku = (rec.sku || "").trim().toUpperCase();
    const originRaw = (rec.origin || "local").toLowerCase();

    const sellingRaw = (rec.selling_price_naira ?? "").trim();
    const costRaw = (rec.cost_price_naira ?? "").trim();
    const sellingNaira = sellingRaw === "" ? null : Number(sellingRaw);
    const costNaira = costRaw === "" ? null : Number(costRaw);
    const lowStock = Number(rec.low_stock_level || "0");
    const openingStock = Number(rec.opening_stock || "0");

    if (boardType.length < 2) {
      errors.push(`Row ${lineNo}: board_type is required.`);
      continue;
    }
    if (originRaw !== "local" && originRaw !== "imported") {
      errors.push(`Row ${lineNo}: origin must be 'local' or 'imported'.`);
      continue;
    }
    if (sellingNaira !== null && (!Number.isFinite(sellingNaira) || sellingNaira < 0)) {
      errors.push(`Row ${lineNo}: selling_price_naira must be blank or non-negative.`);
      continue;
    }
    if (costNaira !== null && (!Number.isFinite(costNaira) || costNaira < 0)) {
      errors.push(`Row ${lineNo}: cost_price_naira must be blank or non-negative.`);
      continue;
    }
    if (!Number.isInteger(lowStock) || lowStock < 0 || !Number.isInteger(openingStock) || openingStock < 0) {
      errors.push(`Row ${lineNo}: low_stock_level and opening_stock must be non-negative integers.`);
      continue;
    }

    const sellingKobo = sellingNaira === null ? null : nairaToKobo(sellingNaira);
    const costKobo = costNaira === null ? null : nairaToKobo(costNaira);
    const wantsPublish = (rec.show_on_website || "").toLowerCase() === "true";

    rows.push({
      sku,
      name,
      board_type: boardType,
      variant,
      thickness,
      size,
      brand: (rec.brand || "").trim(),
      origin: originRaw,
      selling_price_kobo: sellingKobo,
      cost_price_kobo: costKobo,
      low_stock_level: lowStock,
      opening_stock: openingStock,
      show_on_website: Boolean(wantsPublish && sellingKobo !== null && sellingKobo > 0),
    });
  }

  return { rows, errors };
}
