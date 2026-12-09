import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { PublicProduct } from "@/types/database";

export interface CartItem {
  product: PublicProduct;
  quantity: number;
  selectedColor?: string;
}

interface CartState {
  items: CartItem[];
  totalCount: number;
  totalKobo: number;
  addItem: (product: PublicProduct, qty?: number, selectedColor?: string) => void;
  updateQty: (productId: string, qty: number, selectedColor?: string) => void;
  removeItem: (productId: string, selectedColor?: string) => void;
  clearCart: () => void;
}

const STORAGE_KEY = "starlight_public_cart_v1";
const CartContext = createContext<CartState | undefined>(undefined);

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<CartItem[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? (JSON.parse(raw) as CartItem[]) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch {
      // ignore storage quota errors
    }
  }, [items]);

  const addItem = useCallback((product: PublicProduct, qty = 1, selectedColor?: string) => {
    const color = (selectedColor ?? product.colors?.[0] ?? "").trim();
    setItems((prev) => {
      const idx = prev.findIndex(
        (i) => i.product.id === product.id && (i.selectedColor ?? "") === color
      );
      if (idx >= 0) {
        return prev.map((it, i) =>
          i === idx ? { ...it, product, quantity: it.quantity + qty } : it
        );
      }
      return [...prev, { product, quantity: qty, selectedColor: color }];
    });
  }, []);

  const updateQty = useCallback((productId: string, qty: number, selectedColor = "") => {
    if (qty <= 0) {
      setItems((prev) =>
        prev.filter((i) => !(i.product.id === productId && (i.selectedColor ?? "") === selectedColor))
      );
      return;
    }
    setItems((prev) =>
      prev.map((it) =>
        it.product.id === productId && (it.selectedColor ?? "") === selectedColor
          ? { ...it, quantity: qty }
          : it
      )
    );
  }, []);

  const removeItem = useCallback((productId: string, selectedColor = "") => {
    setItems((prev) =>
      prev.filter((i) => !(i.product.id === productId && (i.selectedColor ?? "") === selectedColor))
    );
  }, []);

  const clearCart = useCallback(() => setItems([]), []);

  const totalCount = items.reduce((s, i) => s + i.quantity, 0);
  const totalKobo = items.reduce((s, i) => s + i.product.selling_price_kobo * i.quantity, 0);

  return (
    <CartContext.Provider
      value={{ items, totalCount, totalKobo, addItem, updateQty, removeItem, clearCart }}
    >
      {children}
    </CartContext.Provider>
  );
}

export function useCart(): CartState {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used inside CartProvider");
  return ctx;
}
