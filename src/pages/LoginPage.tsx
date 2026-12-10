import React, { useState } from "react";
import { Lock } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { StatusBadge } from "@/components/ui/StatusBadge";

export function LoginPage() {
  const { signIn, error: authError } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!email.trim() || !password) {
      setFormError("Please enter your staff email and password.");
      return;
    }

    setSubmitting(true);
    const { error } = await signIn(email, password);
    setSubmitting(false);

    if (error) {
      setFormError(error);
    }
  };

  const displayError = formError ?? authError;

  return (
    <div className="flex min-h-screen flex-col bg-[#FAF8F5]">
      <header className="flex items-center justify-between border-b border-[#E5DFD7] bg-white px-4 py-3.5 lg:hidden">
        <div className="flex items-center gap-2">
          <img
            src="/logo.jpg"
            alt="Starlight De Prince"
            className="h-8 w-8 rounded-full border border-[#E5DFD7] object-cover"
          />
          <span className="text-sm font-bold text-[#7C3F1D]">Starlight De Prince</span>
        </div>
        <StatusBadge label="Private Portal" tone="accent" />
      </header>

      <main className="flex flex-1 items-center justify-center p-4 sm:p-6">
        <Card className="w-full max-w-[440px] p-6 sm:p-8">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <img
                  src="/logo.jpg"
                  alt="Starlight De Prince"
                  className="h-10 w-10 rounded-full border border-[#E5DFD7] object-cover"
                />
                <span className="text-xs font-bold tracking-wider text-[#7C3F1D] uppercase">
                  Starlight De Prince
                </span>
              </div>
              <Lock className="h-4 w-4 text-[#7C3F1D]" />
            </div>
            <h1 className="text-2xl font-bold text-[#181512]">Staff Portal Sign In</h1>
            <p className="text-sm text-[#575049]">
              Private staff system. Accounts are created by the Owner only — there is no public
              staff sign-up.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <Input
              label="Staff Email"
              type="email"
              autoComplete="email"
              placeholder="name@starlightdeprince.ng"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={submitting}
              required
            />

            <Input
              label="Password"
              type="password"
              autoComplete="current-password"
              placeholder="Enter your password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={submitting}
              required
            />

            {displayError ? (
              <div
                role="alert"
                className="rounded-[10px] border border-[#FCA5A5] bg-[#FEE2E2] px-3.5 py-2.5 text-sm font-medium text-[#991B1B]"
              >
                {displayError}
              </div>
            ) : null}

            <Button type="submit" className="w-full" disabled={submitting}>
              {submitting ? "Signing in..." : "Sign In"}
            </Button>
          </form>

          <p className="mt-5 text-center text-xs text-[#857D74]">
            Menus, branch access, and financial permissions are enforced by Supabase Row Level
            Security.
          </p>
        </Card>
      </main>
    </div>
  );
}
