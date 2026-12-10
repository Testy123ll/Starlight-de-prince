import React, { useState } from "react";
import { Link, NavLink } from "react-router-dom";
import { Menu, MessageCircle, ShoppingCart, X } from "lucide-react";
import { useCart } from "@/context/CartContext";
import { formatNairaFromKobo } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/Button";

const PUBLIC_LINKS = [
  { to: "/", label: "Home" },
  { to: "/catalogue", label: "Catalogue" },
  { to: "/about", label: "About" },
  { to: "/contact", label: "Contact" },
  { to: "/track", label: "Track Order" },
];

export const WHATSAPP_LINK =
  "https://wa.me/2348074809067?text=Hello%20Starlight%20De%20Prince%2C%20I%20would%20like%20to%20inquire%20about%20boards.";

export function PublicShell({ children }: { children: React.ReactNode }) {
  const { totalCount, totalKobo } = useCart();
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="flex min-h-screen flex-col bg-[#FAF8F5] text-[#181512]">
      <header className="sticky top-0 z-30 border-b border-[#E5DFD7] bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6 lg:px-10">
          <Link to="/" className="flex items-center gap-2.5 text-base font-bold tracking-wide text-[#7C3F1D]">
            <img
              src="/logo.jpg"
              alt="Starlight De Prince Nigeria Ltd."
              className="h-9 w-9 rounded-full border border-[#E5DFD7] object-cover"
            />
            <span>STARLIGHT DE PRINCE</span>
          </Link>

          <nav className="hidden items-center gap-7 md:flex" aria-label="Storefront navigation">
            {PUBLIC_LINKS.map((l) => (
              <NavLink
                key={l.to}
                to={l.to}
                end={l.to === "/"}
                className={({ isActive }) =>
                  cn(
                    "text-sm font-semibold transition-colors",
                    isActive ? "text-[#7C3F1D]" : "text-[#181512] hover:text-[#7C3F1D]"
                  )
                }
              >
                {l.label}
              </NavLink>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <Link to="/cart">
              <Button size="sm" className="min-h-11 px-3.5 text-xs sm:text-sm">
                <ShoppingCart className="h-4 w-4" />
                <span>
                  Cart ({totalCount})
                  {totalCount > 0 ? ` • ${formatNairaFromKobo(totalKobo)}` : ""}
                </span>
              </Button>
            </Link>
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              aria-label="Toggle storefront menu"
              className="flex h-11 w-11 items-center justify-center rounded-[10px] border border-[#E5DFD7] bg-white md:hidden"
            >
              {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {mobileOpen ? (
          <nav className="space-y-1 border-t border-[#E5DFD7] bg-white px-4 py-3 md:hidden">
            {PUBLIC_LINKS.map((l) => (
              <NavLink
                key={l.to}
                to={l.to}
                end={l.to === "/"}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) =>
                  cn(
                    "flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold",
                    isActive ? "bg-[#F7EDE6] text-[#7C3F1D]" : "text-[#181512]"
                  )
                }
              >
                {l.label}
              </NavLink>
            ))}
          </nav>
        ) : null}
      </header>

      <main className="flex-1">{children}</main>

      <footer className="border-t border-[#E5DFD7] bg-white">
        <div className="mx-auto flex max-w-7xl flex-col justify-between gap-6 px-4 py-8 sm:px-6 lg:flex-row lg:items-center lg:px-10">
          <div className="flex items-center gap-3">
            <img
              src="/logo.jpg"
              alt="Starlight De Prince Nigeria Ltd."
              className="h-10 w-10 rounded-full border border-[#E5DFD7] object-cover"
            />
            <div className="space-y-1">
              <div className="text-sm font-bold text-[#7C3F1D]">STARLIGHT DE PRINCE</div>
              <p className="text-xs text-[#575049]">
                Major distributor of local &amp; imported plywood, MDF, HDF, and boards across Nigeria.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs font-semibold">
            <a
              href={WHATSAPP_LINK}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-[#166534] hover:underline"
            >
              <MessageCircle className="h-4 w-4" />
              WhatsApp Sales
            </a>
            <Link to="/track" className="text-[#181512] hover:text-[#7C3F1D]">
              Track Order
            </Link>
            <Link to="/contact" className="text-[#181512] hover:text-[#7C3F1D]">
              Request Quote
            </Link>
            <Link to="/login" className="text-[#575049] hover:text-[#7C3F1D]">
              Staff Portal
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
