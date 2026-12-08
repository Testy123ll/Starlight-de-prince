import { supabase } from "./supabase";
import type { OfflineSaleRecord } from "./offlineDb";

export interface OfflineSyncStore {
  listSales: () => Promise<OfflineSaleRecord[]>;
  updateSale: (
    clientOfflineId: string,
    patch: Partial<OfflineSaleRecord>
  ) => Promise<OfflineSaleRecord | null>;
}

export interface SyncUploadResult {
  receipt_id: string;
  receipt_number: string;
  deduplicated?: boolean;
}

export type SyncUploader = (record: OfflineSaleRecord) => Promise<SyncUploadResult>;

export function isNetworkInterruptionError(err: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  const msg = err instanceof Error ? err.message : String(err ?? "");
  const lower = msg.toLowerCase();
  return (
    lower.includes("failed to fetch") ||
    lower.includes("networkerror") ||
    lower.includes("network request failed") ||
    lower.includes("err_internet_disconnected") ||
    lower.includes("load failed") ||
    lower.includes("offline")
  );
}

export async function defaultSupabaseUploader(
  record: OfflineSaleRecord
): Promise<SyncUploadResult> {
  const { data, error } = await supabase.rpc("create_staff_receipt", {
    p_branch_id: record.branchId,
    p_customer_id: record.customerId,
    p_items: record.items.map((i) => ({
      product_id: i.productId,
      quantity: i.quantity,
    })),
    p_amount_paid_kobo: record.amountPaidKobo,
    p_payment_method: record.paymentMethod,
    p_payment_reference: record.paymentReference,
    p_is_credit_sale: record.isCreditSale,
    p_allow_oversell: false,
    p_client_offline_id: record.clientOfflineId,
  });

  if (error || !data?.receipt_id) {
    throw new Error(error?.message ?? "Failed to sync offline receipt");
  }

  return data as SyncUploadResult;
}

export interface SyncRunSummary {
  attempted: number;
  synced: number;
  needsReview: number;
  deferredOffline: number;
}

export async function runOfflineSyncBatch(
  store: OfflineSyncStore,
  uploader: SyncUploader = defaultSupabaseUploader,
  isOnlineCheck: () => boolean = () => (typeof navigator !== "undefined" ? navigator.onLine : true),
  onProgress?: () => void
): Promise<SyncRunSummary> {
  const summary: SyncRunSummary = {
    attempted: 0,
    synced: 0,
    needsReview: 0,
    deferredOffline: 0,
  };

  if (!isOnlineCheck()) {
    return summary;
  }

  const all = await store.listSales();
  // Retry not_synced and any interrupted syncing rows in chronological order
  const queue = all
    .filter((r) => r.syncStatus === "not_synced" || r.syncStatus === "syncing")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  for (const record of queue) {
    if (!isOnlineCheck()) {
      summary.deferredOffline += 1;
      break;
    }

    summary.attempted += 1;
    await store.updateSale(record.clientOfflineId, {
      syncStatus: "syncing",
      syncError: undefined,
    });
    onProgress?.();

    try {
      const res = await uploader(record);
      await store.updateSale(record.clientOfflineId, {
        syncStatus: "synced",
        serverReceiptId: res.receipt_id,
        serverReceiptNumber: res.receipt_number,
        syncedAt: new Date().toISOString(),
        syncError: undefined,
      });
      summary.synced += 1;
    } catch (err) {
      if (isNetworkInterruptionError(err) || !isOnlineCheck()) {
        // Network dropped during upload — keep as not_synced so retry uses same clientOfflineId
        await store.updateSale(record.clientOfflineId, {
          syncStatus: "not_synced",
          syncError: "Network dropped during upload. Will retry automatically.",
        });
        summary.deferredOffline += 1;
        onProgress?.();
        break;
      }

      // Business rule / stock failure -> mark Needs review without discarding sale!
      const errMsg = err instanceof Error ? err.message : "Sync failed";
      await store.updateSale(record.clientOfflineId, {
        syncStatus: "needs_review",
        syncError: errMsg,
      });
      summary.needsReview += 1;
    }

    onProgress?.();
  }

  return summary;
}
