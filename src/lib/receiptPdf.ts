import { jsPDF } from "jspdf";
import type { ReceiptDetail } from "@/types/database";
import { formatLagosDateTime, formatNairaFromKobo } from "./format";

export function buildReceiptPdfBlob(receipt: ReceiptDetail): Blob {
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  let y = 48;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("STARLIGHT DE PRINCE", 40, y);
  y += 18;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.text("Plywood, MDF, HDF & Boards Distributor • Nigeria", 40, y);
  y += 14;
  doc.text(`${receipt.branch_name}${receipt.branch_address ? ` — ${receipt.branch_address}` : ""}`, 40, y);
  y += 22;

  doc.setDrawColor(124, 63, 29);
  doc.setLineWidth(1.2);
  doc.line(40, y, pageWidth - 40, y);
  y += 20;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.text(`Receipt No: ${receipt.receipt_number}`, 40, y);
  doc.text(`Status: ${receipt.status.replace(/_/g, " ").toUpperCase()}`, pageWidth - 40, y, {
    align: "right",
  });
  y += 16;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.text(`Date: ${formatLagosDateTime(receipt.created_at)}`, 40, y);
  y += 14;
  doc.text(
    `Customer: ${receipt.customer_name}${receipt.customer_phone ? ` (${receipt.customer_phone})` : ""}`,
    40,
    y
  );
  y += 14;
  doc.text(`Recorded by: ${receipt.created_by_name}`, 40, y);
  y += 24;

  // Table header
  doc.setFont("helvetica", "bold");
  doc.text("Item", 40, y);
  doc.text("Qty", 330, y, { align: "right" });
  doc.text("Unit Price", 435, y, { align: "right" });
  doc.text("Amount", pageWidth - 40, y, { align: "right" });
  y += 8;
  doc.setDrawColor(220, 215, 205);
  doc.line(40, y, pageWidth - 40, y);
  y += 16;

  doc.setFont("helvetica", "normal");
  for (const item of receipt.items) {
    doc.text(`${item.product_name} (${item.dimensions})`, 40, y, { maxWidth: 250 });
    doc.text(String(item.quantity), 330, y, { align: "right" });
    doc.text(formatNairaFromKobo(item.unit_selling_price_kobo), 435, y, { align: "right" });
    doc.text(formatNairaFromKobo(item.line_total_kobo), pageWidth - 40, y, { align: "right" });
    y += 22;
  }

  y += 6;
  doc.line(40, y, pageWidth - 40, y);
  y += 20;

  const balanceKobo = Math.max(receipt.total_kobo - receipt.confirmed_paid_kobo, 0);

  doc.setFont("helvetica", "bold");
  doc.text("Receipt Total:", 340, y);
  doc.text(formatNairaFromKobo(receipt.total_kobo), pageWidth - 40, y, { align: "right" });
  y += 16;

  doc.setFont("helvetica", "normal");
  doc.text("Confirmed Paid:", 340, y);
  doc.text(formatNairaFromKobo(receipt.confirmed_paid_kobo), pageWidth - 40, y, { align: "right" });
  y += 16;

  if (receipt.pending_payment_kobo > 0) {
    doc.text("Awaiting Confirmation:", 340, y);
    doc.text(formatNairaFromKobo(receipt.pending_payment_kobo), pageWidth - 40, y, {
      align: "right",
    });
    y += 16;
  }

  doc.setFont("helvetica", "bold");
  doc.text("Balance Due:", 340, y);
  doc.text(formatNairaFromKobo(balanceKobo), pageWidth - 40, y, { align: "right" });
  y += 26;

  if (receipt.pending_payment_kobo > 0) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.text(
      "NOTICE: Payments awaiting accountant confirmation do not count as paid or authorize goods release.",
      40,
      y,
      { maxWidth: pageWidth - 80 }
    );
  }

  return doc.output("blob");
}

export async function shareOrDownloadReceiptPdf(
  receipt: ReceiptDetail
): Promise<"shared" | "downloaded"> {
  const blob = buildReceiptPdfBlob(receipt);
  const filename = `${receipt.receipt_number}.pdf`;
  const file = new File([blob], filename, { type: "application/pdf" });

  if (
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    typeof navigator.canShare === "function" &&
    navigator.canShare({ files: [file] })
  ) {
    await navigator.share({
      title: `Starlight De Prince Receipt ${receipt.receipt_number}`,
      text: `Receipt ${receipt.receipt_number} — Total ${formatNairaFromKobo(receipt.total_kobo)}`,
      files: [file],
    });
    return "shared";
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return "downloaded";
}
