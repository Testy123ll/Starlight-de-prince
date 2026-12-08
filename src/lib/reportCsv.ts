import { formatLagosDateTime } from "./format";

export interface ReportExportRow {
  receipt_number: string;
  created_at: string;
  branch_name: string;
  customer_name: string;
  status: string;
  total_kobo: number;
  confirmed_paid_kobo: number;
  balance_kobo: number;
  created_by_name: string;
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? "");
  if (str.includes(",") || str.includes('"') || str.includes("\n")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildSalesReportCsv(rows: ReportExportRow[]): string {
  const header = [
    "Receipt Number",
    "Date (WAT)",
    "Branch",
    "Customer",
    "Status",
    "Total (Naira)",
    "Confirmed Paid (Naira)",
    "Balance Due (Naira)",
    "Recorded By",
  ].join(",");

  const body = rows.map((r) =>
    [
      escapeCsvCell(r.receipt_number),
      escapeCsvCell(formatLagosDateTime(r.created_at)),
      escapeCsvCell(r.branch_name),
      escapeCsvCell(r.customer_name),
      escapeCsvCell(r.status),
      (r.total_kobo / 100).toFixed(2),
      (r.confirmed_paid_kobo / 100).toFixed(2),
      (r.balance_kobo / 100).toFixed(2),
      escapeCsvCell(r.created_by_name),
    ].join(",")
  );

  return [header, ...body].join("\n");
}

export function downloadCsvFile(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
