import { describe, expect, it } from "vitest";
import type { OfflineSaleRecord } from "../offlineDb";
import { generateTempOfflineRef } from "../offlineDb";
import { runOfflineSyncBatch, type OfflineSyncStore } from "../offlineSync";

function makeRecord(overrides: Partial<OfflineSaleRecord> = {}): OfflineSaleRecord {
  const id = overrides.clientOfflineId ?? "11111111-1111-4111-8111-111111111111";
  return {
    clientOfflineId: id,
    tempRef: generateTempOfflineRef(id),
    branchId: "br-1",
    branchName: "Ikeja Main Yard",
    branchAddress: "",
    branchPhone: "",
    customerId: "cust-1",
    customerName: "Chinedu Okafor",
    customerPhone: "08034128890",
    createdByStaffId: "staff-1",
    createdByName: "Adaobi",
    items: [
      {
        productId: "prod-1",
        sku: "PLY-MAR-18",
        productName: "18mm Marine Plywood",
        dimensions: "2440x1220x18mm",
        quantity: 2,
        unitSellingPriceKobo: 4250000,
      },
    ],
    totalKobo: 8500000,
    amountPaidKobo: 8500000,
    paymentMethod: "cash",
    paymentReference: "",
    isCreditSale: false,
    syncStatus: "not_synced",
    createdAt: "2026-12-08T20:00:00.000Z",
    ...overrides,
  };
}

function createMemoryStore(initial: OfflineSaleRecord[]): OfflineSyncStore & { rows: Map<string, OfflineSaleRecord> } {
  const rows = new Map(initial.map((r) => [r.clientOfflineId, { ...r }]));
  return {
    rows,
    async listSales() {
      return [...rows.values()];
    },
    async updateSale(id, patch) {
      const prev = rows.get(id);
      if (!prev) return null;
      const next = { ...prev, ...patch };
      rows.set(id, next);
      return next;
    },
  };
}

describe("Stage 6 offline recording, network-off during upload, and deduplication", () => {
  it("handles switching network off during upload without losing or duplicating records", async () => {
    const rec = makeRecord();
    const store = createMemoryStore([rec]);
    let networkOnline = true;
    const seenClientIds: string[] = [];

    // Simulate network dropping mid-upload
    const summary1 = await runOfflineSyncBatch(
      store,
      async (r) => {
        seenClientIds.push(r.clientOfflineId);
        networkOnline = false;
        throw new TypeError("Failed to fetch");
      },
      () => networkOnline
    );

    expect(summary1.deferredOffline).toBe(1);
    expect(store.rows.get(rec.clientOfflineId)?.syncStatus).toBe("not_synced");

    // Network comes back; retry uses the exact same clientOfflineId and assigns server receipt number
    networkOnline = true;
    const summary2 = await runOfflineSyncBatch(
      store,
      async (r) => {
        seenClientIds.push(r.clientOfflineId);
        return { receipt_id: "srv-1", receipt_number: "SDP-2026-00099", deduplicated: false };
      },
      () => networkOnline
    );

    expect(summary2.synced).toBe(1);
    expect(seenClientIds).toEqual([rec.clientOfflineId, rec.clientOfflineId]);
    expect(store.rows.get(rec.clientOfflineId)?.syncStatus).toBe("synced");
    expect(store.rows.get(rec.clientOfflineId)?.serverReceiptNumber).toBe("SDP-2026-00099");
  });

  it("marks sale Needs review without discarding it when stock is insufficient on sync", async () => {
    const rec = makeRecord({ clientOfflineId: "22222222-2222-4222-8222-222222222222" });
    const store = createMemoryStore([rec]);

    const summary = await runOfflineSyncBatch(
      store,
      async () => {
        throw new Error("Insufficient available stock for Marine Plywood: available 1, requested 2");
      },
      () => true
    );

    expect(summary.needsReview).toBe(1);
    const saved = store.rows.get(rec.clientOfflineId);
    expect(saved?.syncStatus).toBe("needs_review");
    expect(saved?.syncError).toContain("Insufficient available stock");
    expect(saved?.items).toHaveLength(1);
  });

  it("counts not_synced, syncing, and needs_review records as unsynced before sign-out", () => {
    const records: OfflineSaleRecord[] = [
      makeRecord({ clientOfflineId: "a", syncStatus: "not_synced" }),
      makeRecord({ clientOfflineId: "b", syncStatus: "syncing" }),
      makeRecord({ clientOfflineId: "c", syncStatus: "needs_review" }),
      makeRecord({ clientOfflineId: "d", syncStatus: "synced" }),
    ];
    const unsynced = records.filter((r) => r.syncStatus !== "synced").length;
    expect(unsynced).toBe(3);
  });
});
