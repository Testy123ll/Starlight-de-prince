import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { formatLagosDateTime } from "@/lib/format";
import type { Branch } from "@/types/database";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/StateViews";

interface AuditEntry {
  id: string;
  actor_name: string;
  actor_role: string;
  branch_name: string;
  action: string;
  entity_table: string;
  entity_id: string | null;
  before_data: Record<string, unknown> | null;
  after_data: Record<string, unknown> | null;
  created_at: string;
}

export function AuditLogPage() {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState("");
  const [entityTable, setEntityTable] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [brRes, logRes] = await Promise.all([
      supabase.from("branches").select("*").order("name"),
      supabase.rpc("list_audit_log", {
        p_branch_id: branchId || null,
        p_entity_table: entityTable,
        p_start_date: startDate || null,
        p_end_date: endDate || null,
      }),
    ]);

    if (brRes.error || logRes.error) {
      setError(brRes.error?.message ?? logRes.error?.message ?? "Failed to load audit log");
      setLoading(false);
      return;
    }

    setBranches((brRes.data as Branch[]) ?? []);
    setEntries((logRes.data as AuditEntry[]) ?? []);
    setLoading(false);
  }, [branchId, endDate, entityTable, startDate]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-[#181512]">Immutable Audit Log</h1>
        <p className="text-sm text-[#575049]">
          Append-only history of creates, updates, approvals, and cancellations. Users cannot edit or delete entries.
        </p>
      </div>

      <Card className="grid gap-3 sm:grid-cols-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="aud-br" className="text-xs font-medium text-[#181512]">Branch</label>
          <select
            id="aud-br"
            value={branchId}
            onChange={(e) => setBranchId(e.target.value)}
            className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-sm"
          >
            <option value="">All Branches</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="aud-tbl" className="text-xs font-medium text-[#181512]">Table</label>
          <select
            id="aud-tbl"
            value={entityTable}
            onChange={(e) => setEntityTable(e.target.value)}
            className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-sm"
          >
            <option value="">All Tables</option>
            <option value="receipts">receipts</option>
            <option value="payments">payments</option>
            <option value="refunds">refunds</option>
            <option value="receipt_cancellations">receipt_cancellations</option>
            <option value="products">products</option>
            <option value="product_costs">product_costs</option>
            <option value="staff">staff</option>
            <option value="branches">branches</option>
          </select>
        </div>

        <Input label="From Date" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        <Input label="To Date" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
      </Card>

      {loading ? (
        <LoadingState message="Loading audit log..." />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void loadLogs()} />
      ) : entries.length === 0 ? (
        <EmptyState title="No audit events match filters" description="Clear date or table filters to see all events." />
      ) : (
        <div className="space-y-2.5">
          {entries.map((e) => {
            const isOpen = expandedId === e.id;
            return (
              <Card key={e.id} className="space-y-2">
                <button
                  type="button"
                  onClick={() => setExpandedId(isOpen ? null : e.id)}
                  className="flex w-full flex-col justify-between gap-2 text-left sm:flex-row sm:items-center cursor-pointer"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge label={e.action} tone="accent" />
                      <span className="font-mono-tabular text-xs font-semibold text-[#181512]">
                        {e.entity_table}
                      </span>
                      <StatusBadge label={e.actor_role} tone="neutral" />
                    </div>
                    <div className="text-xs text-[#575049]">
                      {formatLagosDateTime(e.created_at)} • <strong>{e.actor_name}</strong> •{" "}
                      {e.branch_name}
                    </div>
                  </div>
                  <span className="text-xs font-semibold text-[#7C3F1D]">
                    {isOpen ? "Hide payload ▲" : "Inspect payload ▼"}
                  </span>
                </button>

                {isOpen ? (
                  <pre className="overflow-x-auto rounded-lg bg-[#FAF8F5] p-3 font-mono-tabular text-[11px] text-[#181512]">
                    {JSON.stringify({ before: e.before_data, after: e.after_data }, null, 2)}
                  </pre>
                ) : null}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
