import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { loadCatalogSnapshot } from "@/lib/offlineDb";
import type { Branch, StaffMember } from "@/types/database";

interface AuthState {
  session: Session | null;
  staff: StaffMember | null;
  branch: Branch | null;
  loading: boolean;
  error: string | null;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthState | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [staff, setStaff] = useState<StaffMember | null>(null);
  const [branch, setBranch] = useState<Branch | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadStaffProfile = useCallback(async (authUserId: string) => {
    setError(null);

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      const cached = await loadCatalogSnapshot();
      if (cached?.staff && cached.staff.auth_user_id === authUserId && cached.staff.is_active) {
        setStaff(cached.staff);
        setBranch(cached.branch ?? null);
        return;
      }
    }

    try {
      const { data: staffRow, error: staffErr } = await supabase
        .from("staff")
        .select(
          "id, auth_user_id, full_name, email, phone, role, branch_id, is_active, created_at, updated_at"
        )
        .eq("auth_user_id", authUserId)
        .maybeSingle();

      if (staffErr) {
        const cached = await loadCatalogSnapshot();
        if (cached?.staff && cached.staff.auth_user_id === authUserId && cached.staff.is_active) {
          setStaff(cached.staff);
          setBranch(cached.branch ?? null);
          return;
        }
        setStaff(null);
        setBranch(null);
        setError("Could not load staff profile. Contact the Owner.");
        return;
      }

      if (!staffRow || !staffRow.is_active) {
        await supabase.auth.signOut();
        setSession(null);
        setStaff(null);
        setBranch(null);
        setError("Your account is inactive or not registered as Starlight De Prince staff.");
        return;
      }

      setStaff(staffRow as StaffMember);

      if (staffRow.branch_id) {
        const { data: branchRow } = await supabase
          .from("branches")
          .select("*")
          .eq("id", staffRow.branch_id)
          .maybeSingle();
        setBranch((branchRow as Branch | null) ?? null);
      } else {
        setBranch(null);
      }
    } catch {
      const cached = await loadCatalogSnapshot();
      if (cached?.staff && cached.staff.auth_user_id === authUserId && cached.staff.is_active) {
        setStaff(cached.staff);
        setBranch(cached.branch ?? null);
      } else {
        setError("Unable to verify profile while offline.");
      }
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!session?.user?.id) return;
    await loadStaffProfile(session.user.id);
  }, [loadStaffProfile, session?.user?.id]);

  useEffect(() => {
    let mounted = true;

    supabase.auth
      .getSession()
      .then(async ({ data }) => {
        if (!mounted) return;
        setSession(data.session);
        if (data.session?.user?.id) {
          await loadStaffProfile(data.session.user.id);
        }
        if (mounted) setLoading(false);
      })
      .catch(() => {
        if (mounted) {
          setError("Unable to verify session. Please check your internet connection.");
          setLoading(false);
        }
      });

    const { data: subscription } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!mounted) return;
      setSession(nextSession);
      if (nextSession?.user?.id) {
        setLoading(true);
        loadStaffProfile(nextSession.user.id).finally(() => {
          if (mounted) setLoading(false);
        });
      } else {
        setStaff(null);
        setBranch(null);
        setLoading(false);
      }
    });

    return () => {
      mounted = false;
      subscription.subscription.unsubscribe();
    };
  }, [loadStaffProfile]);

  const signIn = async (email: string, password: string) => {
    setError(null);
    const { data, error: authErr } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (authErr) {
      return { error: authErr.message };
    }
    if (data.user?.id) {
      await loadStaffProfile(data.user.id);
    }
    return { error: null };
  };

  const signOut = async () => {
    await supabase.auth.signOut({ scope: "local" });
    setSession(null);
    setStaff(null);
    setBranch(null);
  };

  return (
    <AuthContext.Provider
      value={{
        session,
        staff,
        branch,
        loading,
        error,
        signIn,
        signOut,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
