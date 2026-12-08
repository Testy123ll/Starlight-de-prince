import React from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "@/context/AuthContext";
import { CartProvider } from "@/context/CartContext";
import { OfflineProvider } from "@/context/OfflineContext";
import { canAccessPath } from "@/lib/permissions";
import { AppShell } from "@/components/layout/AppShell";
import { LoadingState } from "@/components/ui/StateViews";
import { LoginPage } from "@/pages/LoginPage";
import { RoleHomePage } from "@/pages/RoleHomePage";
import { BranchesPage } from "@/pages/BranchesPage";
import { StaffManagementPage } from "@/pages/StaffManagementPage";
import { ProductsPage } from "@/pages/ProductsPage";
import { CustomersPage } from "@/pages/CustomersPage";
import { NewSalePage } from "@/pages/NewSalePage";
import { ReceiptsPage } from "@/pages/ReceiptsPage";
import { PaymentQueuePage } from "@/pages/PaymentQueuePage";
import { GoodsReleasePage } from "@/pages/GoodsReleasePage";
import { StockLedgerPage } from "@/pages/StockLedgerPage";
import { CustomerDebtsPage } from "@/pages/CustomerDebtsPage";
import { RefundsPage } from "@/pages/RefundsPage";
import { OwnerDashboardPage } from "@/pages/OwnerDashboardPage";
import { AuditLogPage } from "@/pages/AuditLogPage";
import { AdminPage } from "@/pages/AdminPage";
import { ShopHomePage } from "@/pages/public/ShopHomePage";
import { CataloguePage } from "@/pages/public/CataloguePage";
import { ProductDetailPage } from "@/pages/public/ProductDetailPage";
import { AboutPage } from "@/pages/public/AboutPage";
import { ContactPage } from "@/pages/public/ContactPage";
import { CartCheckoutPage } from "@/pages/public/CartCheckoutPage";
import { OrderTrackingPage } from "@/pages/public/OrderTrackingPage";

function RoleRoute({ path, children }: { path: string; children: React.ReactNode }) {
  const { staff } = useAuth();
  if (!staff) return <Navigate to="/login" replace />;
  if (!canAccessPath(staff.role, path)) {
    return <Navigate to="/overview" replace />;
  }
  return <>{children}</>;
}

function LoginRoute() {
  const { staff, loading } = useAuth();
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF8F5] p-4">
        <div className="w-full max-w-md">
          <LoadingState message="Checking staff session..." />
        </div>
      </div>
    );
  }
  if (staff) return <Navigate to="/overview" replace />;
  return <LoginPage />;
}

function StaffPortalLayout() {
  const { staff, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF8F5] p-4">
        <div className="w-full max-w-md">
          <LoadingState message="Verifying staff session..." />
        </div>
      </div>
    );
  }

  if (!staff) {
    return <Navigate to="/login" replace />;
  }

  return (
    <OfflineProvider>
      <AppShell>
        <Routes>
          <Route path="/overview" element={<RoleHomePage />} />
          <Route
            path="/dashboard"
            element={
              <RoleRoute path="/dashboard">
                <OwnerDashboardPage />
              </RoleRoute>
            }
          />
          <Route
            path="/branches"
            element={
              <RoleRoute path="/branches">
                <BranchesPage />
              </RoleRoute>
            }
          />
          <Route
            path="/staff"
            element={
              <RoleRoute path="/staff">
                <StaffManagementPage />
              </RoleRoute>
            }
          />
          <Route
            path="/products"
            element={
              <RoleRoute path="/products">
                <ProductsPage />
              </RoleRoute>
            }
          />
          <Route
            path="/customers"
            element={
              <RoleRoute path="/customers">
                <CustomersPage />
              </RoleRoute>
            }
          />
          <Route
            path="/sales/new"
            element={
              <RoleRoute path="/sales/new">
                <NewSalePage />
              </RoleRoute>
            }
          />
          <Route
            path="/receipts"
            element={
              <RoleRoute path="/receipts">
                <ReceiptsPage />
              </RoleRoute>
            }
          />
          <Route
            path="/payments"
            element={
              <RoleRoute path="/payments">
                <PaymentQueuePage />
              </RoleRoute>
            }
          />
          <Route
            path="/releases"
            element={
              <RoleRoute path="/releases">
                <GoodsReleasePage />
              </RoleRoute>
            }
          />
          <Route
            path="/stock"
            element={
              <RoleRoute path="/stock">
                <StockLedgerPage />
              </RoleRoute>
            }
          />
          <Route
            path="/refunds"
            element={
              <RoleRoute path="/refunds">
                <RefundsPage />
              </RoleRoute>
            }
          />
          <Route
            path="/debts"
            element={
              <RoleRoute path="/debts">
                <CustomerDebtsPage />
              </RoleRoute>
            }
          />
          <Route
            path="/audit"
            element={
              <RoleRoute path="/audit">
                <AuditLogPage />
              </RoleRoute>
            }
          />
          <Route
            path="/admin"
            element={
              <RoleRoute path="/admin">
                <AdminPage />
              </RoleRoute>
            }
          />
          <Route path="*" element={<Navigate to="/overview" replace />} />
        </Routes>
      </AppShell>
    </OfflineProvider>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <CartProvider>
          <Routes>
            {/* Public Storefront Routes */}
            <Route path="/" element={<ShopHomePage />} />
            <Route path="/catalogue" element={<CataloguePage />} />
            <Route path="/catalogue/:id" element={<ProductDetailPage />} />
            <Route path="/about" element={<AboutPage />} />
            <Route path="/contact" element={<ContactPage />} />
            <Route path="/cart" element={<CartCheckoutPage mode="cart" />} />
            <Route path="/checkout" element={<CartCheckoutPage mode="checkout" />} />
            <Route path="/track" element={<OrderTrackingPage />} />

            {/* Staff Login & Protected Portal */}
            <Route path="/login" element={<LoginRoute />} />
            <Route path="/*" element={<StaffPortalLayout />} />
          </Routes>
        </CartProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
