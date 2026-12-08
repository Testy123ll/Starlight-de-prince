import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import {
  listOfflineSales,
  saveOfflineSale,
  updateOfflineSale,
  type OfflineSaleRecord,
} from "@/lib/offlineDb";
import { runOfflineSyncBatch, type SyncRunSummary } from "@/lib/offlineSync";
import { useAuth } from "./AuthContext";

interface OfflineContextState {
  online: boolean;
  offlineSales: OfflineSaleRecord[];
  unsyncedCount: number;
  syncingNow: boolean;
  lastSyncSummary: SyncRunSummary | null;
  refreshOfflineQueue: () => Promise<void>;
  enqueueOfflineSale: (record: OfflineSaleRecord) => Promise<void>;
  syncNow: () => Promise<SyncRunSummary | null>;
  retryNeedsReviewSale: (clientOfflineId: string) => Promise<void>;
}

const OfflineContext = createContext<OfflineContextState | undefined>(undefined);

const idbStoreAdapter = {
  listSales: listOfflineSales,
  updateSale: updateOfflineSale,
};

export function OfflineProvider({ children }: { children: React.ReactNode }) {
  const { staff } = useAuth();
  const [online, setOnline] = useState(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true
  );
  const [offlineSales, setOfflineSales] = useState<OfflineSaleRecord[]>([]);
  const [syncingNow, setSyncingNow] = useState(false);
  const [lastSyncSummary, setLastSyncSummary] = useState<SyncRunSummary | null>(null);
  const syncLockRef = useRef(false);

  const refreshOfflineQueue = useCallback(async () => {
    const rows = await listOfflineSales();
    setOfflineSales(rows);
  }, []);

  const syncNow = useCallback(async (): Promise<SyncRunSummary | null> => {
    if (!staff || syncLockRef.current) return null;
    if (typeof navigator !== "undefined" && !navigator.onLine) return null;

    syncLockRef.current = true;
    setSyncingNow(true);
    try {
      const summary = await runOfflineSyncBatch(
        idbStoreAdapter,
        undefined,
        () => (typeof navigator !== "undefined" ? navigator.onLine : true),
        () => {
          void refreshOfflineQueue();
        }
      );
      setLastSyncSummary(summary);
      await refreshOfflineQueue();
      return summary;
    } finally {
      syncLockRef.current = false;
      setSyncingNow(false);
    }
  }, [refreshOfflineQueue, staff]);

  useEffect(() => {
    void refreshOfflineQueue();
  }, [refreshOfflineQueue]);

  useEffect(() => {
    const handleOnline = () => {
      setOnline(true);
      if (staff) {
        void syncNow();
      }
    };
    const handleOffline = () => {
      setOnline(false);
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [staff, syncNow]);

  // Auto-sync when app opens online with pending offline records
  useEffect(() => {
    if (!staff || !online) return;
    const hasPending = offlineSales.some(
      (s) => s.syncStatus === "not_synced" || s.syncStatus === "syncing"
    );
    if (hasPending && !syncLockRef.current) {
      void syncNow();
    }
  }, [offlineSales, online, staff, syncNow]);

  const enqueueOfflineSale = useCallback(
    async (record: OfflineSaleRecord) => {
      await saveOfflineSale(record);
      await refreshOfflineQueue();
    },
    [refreshOfflineQueue]
  );

  const retryNeedsReviewSale = useCallback(
    async (clientOfflineId: string) => {
      await updateOfflineSale(clientOfflineId, {
        syncStatus: "not_synced",
        syncError: undefined,
      });
      await refreshOfflineQueue();
      if (online) {
        await syncNow();
      }
    },
    [online, refreshOfflineQueue, syncNow]
  );

  const unsyncedCount = offlineSales.filter((s) => s.syncStatus !== "synced").length;

  return (
    <OfflineContext.Provider
      value={{
        online,
        offlineSales,
        unsyncedCount,
        syncingNow,
        lastSyncSummary,
        refreshOfflineQueue,
        enqueueOfflineSale,
        syncNow,
        retryNeedsReviewSale,
      }}
    >
      {children}
    </OfflineContext.Provider>
  );
}

export function useOffline(): OfflineContextState {
  const ctx = useContext(OfflineContext);
  if (!ctx) throw new Error("useOffline must be used inside OfflineProvider");
  return ctx;
}
