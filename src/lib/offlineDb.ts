import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type {
  Branch,
  BranchStock,
  Customer,
  PaymentMethod,
  Product,
  StaffMember,
} from "@/types/database";

export type OfflineSyncStatus = "not_synced" | "syncing" | "synced" | "needs_review";

export interface OfflineSaleItem {
  productId: string;
  sku: string;
  productName: string;
  dimensions: string;
  quantity: number;
  unitSellingPriceKobo: number;
}

export interface OfflineSaleRecord {
  clientOfflineId: string;
  tempRef: string;
  branchId: string;
  branchName: string;
  branchAddress: string;
  branchPhone: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  createdByStaffId: string;
  createdByName: string;
  items: OfflineSaleItem[];
  totalKobo: number;
  amountPaidKobo: number;
  paymentMethod: PaymentMethod;
  paymentReference: string;
  isCreditSale: boolean;
  syncStatus: OfflineSyncStatus;
  syncError?: string;
  serverReceiptId?: string;
  serverReceiptNumber?: string;
  createdAt: string;
  syncedAt?: string;
}

export interface CachedCatalogSnapshot {
  key: string;
  staff: StaffMember;
  branch: Branch | null;
  branches: Branch[];
  products: Product[];
  customers: Customer[];
  stock: BranchStock[];
  updatedAt: string;
}

interface StarlightOfflineSchema extends DBSchema {
  offline_sales: {
    key: string;
    value: OfflineSaleRecord;
    indexes: { "by-status": OfflineSyncStatus; "by-created": string };
  };
  catalog_cache: {
    key: string;
    value: CachedCatalogSnapshot;
  };
}

let dbPromise: Promise<IDBPDatabase<StarlightOfflineSchema>> | null = null;

function getDb(): Promise<IDBPDatabase<StarlightOfflineSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<StarlightOfflineSchema>("starlight_de_prince_offline", 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains("offline_sales")) {
          const store = db.createObjectStore("offline_sales", { keyPath: "clientOfflineId" });
          store.createIndex("by-status", "syncStatus");
          store.createIndex("by-created", "createdAt");
        }
        if (!db.objectStoreNames.contains("catalog_cache")) {
          db.createObjectStore("catalog_cache", { keyPath: "key" });
        }
      },
    });
  }
  return dbPromise;
}

export function generateTempOfflineRef(clientOfflineId: string): string {
  return `OFFLINE-${clientOfflineId.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
}

export async function saveOfflineSale(record: OfflineSaleRecord): Promise<void> {
  const db = await getDb();
  await db.put("offline_sales", record);
}

export async function updateOfflineSale(
  clientOfflineId: string,
  patch: Partial<OfflineSaleRecord>
): Promise<OfflineSaleRecord | null> {
  const db = await getDb();
  const existing = await db.get("offline_sales", clientOfflineId);
  if (!existing) return null;
  const next = { ...existing, ...patch };
  await db.put("offline_sales", next);
  return next;
}

export async function listOfflineSales(): Promise<OfflineSaleRecord[]> {
  const db = await getDb();
  const all = await db.getAll("offline_sales");
  return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function countUnsyncedSales(): Promise<number> {
  const all = await listOfflineSales();
  return all.filter((s) => s.syncStatus !== "synced").length;
}

export async function saveCatalogSnapshot(snapshot: Omit<CachedCatalogSnapshot, "key">): Promise<void> {
  const db = await getDb();
  await db.put("catalog_cache", { ...snapshot, key: "active" });
}

export async function loadCatalogSnapshot(): Promise<CachedCatalogSnapshot | null> {
  const db = await getDb();
  return (await db.get("catalog_cache", "active")) ?? null;
}

export async function clearSyncedOfflineSales(): Promise<void> {
  const db = await getDb();
  const all = await db.getAll("offline_sales");
  for (const rec of all) {
    if (rec.syncStatus === "synced") {
      await db.delete("offline_sales", rec.clientOfflineId);
    }
  }
}
