import React, { useEffect, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import {
  AlertTriangle,
  BarChart3,
  Building2,
  CheckCircle2,
  ClipboardList,
  FileText,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  PlusCircle,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Truck,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useOffline } from "@/context/OfflineContext";
import { getMenuForRole, ROLE_LABELS } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { OfflineBanner } from "@/components/ui/StateViews";

const ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  overview: LayoutDashboard,
  dashboard: BarChart3,
  "new-sale": PlusCircle,
  receipts: FileText,
  customers: Users,
  "payment-queue": CheckCircle2,
  "goods-release": Truck,
  stock: Package,
  refunds: RotateCcw,
  debts: Wallet,
  products: ClipboardList,
  staff: Users,
  branches: Building2,
  audit: History,
  admin: ShieldCheck,
};

export function AppShell({ children }: { children: React.ReactNode }) {
  const { staff, branch, signOut } = useAuth();
  const { online, unsyncedCount, syncingNow, syncNow } = useOffline();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showSignOutWarning, setShowSignOutWarning] = useState(false);
  const location = useLocation();

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  if (!staff) return null;

  const menu = getMenuForRole(staff.role);
  const mobileBottomItems = menu.filter((m) => m.mobilePriority).slice(0, 4);
  const branchLabel = branch ? branch.name : "All Branches";

  const requestSignOut = () => {
    if (unsyncedCount > 0) {
      setShowSignOutWarning(true);
      return;
    }
    void signOut();
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#FAF8F5] text-[#181512] lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden w-64 shrink-0 flex-col border-r border-[#E5DFD7] bg-white lg:flex">
        <div className="border-b border-[#E5DFD7] px-5 py-5">
          <div className="flex items-center gap-2.5">
            <img
              src="/logo.jpg"
              alt="Starlight De Prince"
              className="h-9 w-9 shrink-0 rounded-full border border-[#E5DFD7] object-cover"
            />
            <div className="text-sm font-bold tracking-wide text-[#7C3F1D]">
              STARLIGHT DE PRINCE
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <StatusBadge
              label={`${branchLabel} • ${online ? "Online" : "Offline"}`}
              tone={online ? "success" : "neutral"}
            />
          </div>
          {unsyncedCount > 0 ? (
            <button
              type="button"
              onClick={() => void syncNow()}
              disabled={!online || syncingNow}
              className="mt-2.5 flex w-full items-center justify-between rounded-lg bg-[#FEF3C7] px-3 py-2 text-xs font-semibold text-[#92400E] hover:bg-[#FDE68A] disabled:opacity-60 cursor-pointer"
            >
              <span>
                {syncingNow ? "Syncing..." : `${unsyncedCount} unsynced sale(s)`}
              </span>
              <span className="inline-flex items-center gap-1">
                <RefreshCw className={cn("h-3.5 w-3.5", syncingNow && "animate-spin")} />
                Sync now
              </span>
            </button>
          ) : null}
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="Staff navigation">
          {menu.map((item) => {
            const Icon = ICONS[item.id] ?? ShieldAlert;
            return (
              <NavLink
                key={item.id}
                to={item.path}
                end={item.path === "/overview"}
                className={({ isActive }) =>
                  cn(
                    "flex min-h-11 items-center gap-3 rounded-[10px] px-3.5 text-sm font-semibold transition-colors",
                    isActive
                      ? "bg-[#F7EDE6] text-[#7C3F1D]"
                      : "text-[#181512] hover:bg-[#F3EFEA]"
                  )
                }
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        <div className="border-t border-[#E5DFD7] p-4">
          <div className="mb-3 rounded-lg bg-[#FAF8F5] p-3">
            <div className="truncate text-sm font-semibold text-[#181512]">{staff.full_name}</div>
            <div className="mt-1 flex items-center justify-between gap-2">
              <StatusBadge label={ROLE_LABELS[staff.role]} tone="accent" />
              <span className="truncate text-xs text-[#575049]">{branch?.code ?? "HQ"}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={requestSignOut}
            className="flex min-h-11 w-full items-center justify-center gap-2 rounded-[10px] border border-[#CFC6BA] bg-white px-3 text-sm font-semibold text-[#181512] hover:bg-[#F3EFEA] cursor-pointer"
          >
            <LogOut className="h-4 w-4" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Top Bar */}
      <header className="no-print sticky top-0 z-30 flex items-center justify-between border-b border-[#E5DFD7] bg-white px-4 py-3 lg:hidden">
        <div className="flex min-w-0 items-center gap-2.5">
          <img
            src="/logo.jpg"
            alt="Starlight De Prince"
            className="h-8 w-8 shrink-0 rounded-full border border-[#E5DFD7] object-cover"
          />
          <div className="min-w-0">
            <div className="truncate text-sm font-bold text-[#7C3F1D]">Starlight De Prince</div>
            <div className="truncate text-xs text-[#575049]">
              {staff.full_name} • {ROLE_LABELS[staff.role]}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {unsyncedCount > 0 ? (
            <button
              type="button"
              onClick={() => void syncNow()}
              disabled={!online || syncingNow}
              className="inline-flex min-h-9 items-center gap-1 rounded-full bg-[#FEF3C7] px-2.5 text-xs font-semibold text-[#92400E]"
            >
              <RefreshCw className={cn("h-3 w-3", syncingNow && "animate-spin")} />
              <span>{syncingNow ? "Syncing" : `${unsyncedCount} Sync`}</span>
            </button>
          ) : null}
          <StatusBadge
            label={`${branch?.code ?? "ALL"} • ${online ? "Online" : "Offline"}`}
            tone={online ? "success" : "neutral"}
          />
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label="Toggle menu"
            className="flex h-11 w-11 items-center justify-center rounded-[10px] border border-[#E5DFD7] bg-white text-[#181512]"
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </header>

      {/* Mobile Drawer Menu */}
      {mobileMenuOpen ? (
        <div className="no-print fixed inset-x-0 top-[65px] bottom-0 z-40 overflow-y-auto bg-[#FAF8F5] p-4 lg:hidden">
          <div className="space-y-1.5 rounded-xl border border-[#E5DFD7] bg-white p-3">
            {menu.map((item) => {
              const Icon = ICONS[item.id] ?? ShieldAlert;
              return (
                <NavLink
                  key={item.id}
                  to={item.path}
                  end={item.path === "/overview"}
                  className={({ isActive }) =>
                    cn(
                      "flex min-h-12 items-center gap-3 rounded-[10px] px-3.5 text-sm font-semibold",
                      isActive
                        ? "bg-[#F7EDE6] text-[#7C3F1D]"
                        : "text-[#181512] hover:bg-[#F3EFEA]"
                    )
                  }
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </NavLink>
              );
            })}
            <button
              type="button"
              onClick={requestSignOut}
              className="mt-2 flex min-h-12 w-full items-center justify-center gap-2 rounded-[10px] border border-[#CFC6BA] bg-white px-4 text-sm font-semibold text-[#991B1B]"
            >
              <LogOut className="h-4 w-4" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      ) : null}

      {/* Main Content */}
      <main className="flex-1 pb-24 lg:pb-10">
        <div className="mx-auto max-w-6xl space-y-5 px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
          {!online ? <div className="no-print"><OfflineBanner /></div> : null}
          {children}
        </div>
      </main>

      {/* Mobile Bottom Nav */}
      <nav
        aria-label="Mobile bottom navigation"
        className="no-print fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t border-[#E5DFD7] bg-white px-2 py-1.5 lg:hidden"
      >
        {mobileBottomItems.map((item) => {
          const Icon = ICONS[item.id] ?? ShieldAlert;
          return (
            <NavLink
              key={item.id}
              to={item.path}
              end={item.path === "/"}
              className={({ isActive }) =>
                cn(
                  "flex min-h-12 min-w-[68px] flex-col items-center justify-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium",
                  isActive ? "bg-[#F7EDE6] text-[#7C3F1D]" : "text-[#575049]"
                )
              }
            >
              <Icon className="h-4 w-4" />
              <span className="truncate">{item.label}</span>
            </NavLink>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          className="flex min-h-12 min-w-[68px] flex-col items-center justify-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-[#575049]"
        >
          <Menu className="h-4 w-4" />
          <span>More</span>
        </button>
      </nav>

      {/* Unsynced Sign-Out Warning Modal */}
      {showSignOutWarning ? (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <Card className="w-full max-w-md space-y-4 p-6">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-[#92400E]" />
              <div className="space-y-1">
                <h2 className="text-lg font-bold text-[#181512]">
                  Unsynced Offline Sales ({unsyncedCount})
                </h2>
                <p className="text-sm text-[#575049]">
                  You have {unsyncedCount} offline sale record(s) not yet synced to the server.
                  Connect to the internet and tap <strong>Sync now</strong> before signing out so
                  they receive official receipt numbers.
                </p>
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              <Button
                variant="primary"
                disabled={!online || syncingNow}
                onClick={async () => {
                  await syncNow();
                  setShowSignOutWarning(false);
                }}
              >
                {syncingNow ? "Syncing..." : "Sync Now"}
              </Button>
              <Button variant="outline" onClick={() => setShowSignOutWarning(false)}>
                Stay Signed In
              </Button>
              <Button
                variant="destructive"
                onClick={() => {
                  setShowSignOutWarning(false);
                  void signOut();
                }}
              >
                Sign Out Anyway
              </Button>
            </div>
          </Card>
        </div>
      ) : null}
    </div>
  );
}
