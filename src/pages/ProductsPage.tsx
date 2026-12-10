import React, { useCallback, useEffect, useState } from "react";
import { Download, Eye, EyeOff, FileSpreadsheet, ImagePlus, PackagePlus, Pencil } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { supabase } from "@/lib/supabase";
import { formatNairaFromKobo, nairaToKobo } from "@/lib/format";
import {
  parseProductsCsv,
  SAMPLE_PRODUCT_CSV,
  type ParsedCsvProductRow,
} from "@/lib/csv";
import type { Branch, BranchStock, Product } from "@/types/database";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/StateViews";

interface ProductRow extends Product {
  cost_price_kobo: number | null;
  signedImageUrl?: string;
}

const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

export function ProductsPage() {
  const { staff } = useAuth();
  const [products, setProducts] = useState<ProductRow[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [stockByProduct, setStockByProduct] = useState<Map<string, number>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  // Product Form State (no invented defaults)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [sku, setSku] = useState("");
  const [name, setName] = useState("");
  const [boardType, setBoardType] = useState("MDF");
  const [variant, setVariant] = useState("");
  const [thickness, setThickness] = useState("");
  const [size, setSize] = useState("");
  const [origin, setOrigin] = useState<"local" | "imported">("local");
  const [sellingNaira, setSellingNaira] = useState("");
  const [costNaira, setCostNaira] = useState("");
  const [lowStockLevel, setLowStockLevel] = useState("0");
  const [openingStock, setOpeningStock] = useState("");
  const [colorsInput, setColorsInput] = useState("");
  const [publishOnWebsite, setPublishOnWebsite] = useState(false);
  const [targetBranchId, setTargetBranchId] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [formMsg, setFormMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // CSV Import State
  const [csvBranchId, setCsvBranchId] = useState("");
  const [csvRows, setCsvRows] = useState<ParsedCsvProductRow[]>([]);
  const [csvErrors, setCsvErrors] = useState<string[]>([]);
  const [importing, setImporting] = useState(false);
  const [csvMsg, setCsvMsg] = useState<string | null>(null);

  const loadProducts = useCallback(async () => {
    setLoading(true);
    setError(null);

    const [prodRes, costRes, branchRes, stockRes] = await Promise.all([
      supabase.from("products").select("*").eq("is_active", true).order("board_type").order("name"),
      supabase.from("product_costs").select("product_id, cost_price_kobo"),
      supabase.from("branches").select("*").eq("is_active", true).order("name"),
      supabase.rpc("get_branch_stock", { p_branch_id: null }),
    ]);

    if (prodRes.error || costRes.error || branchRes.error) {
      setError(
        prodRes.error?.message ?? costRes.error?.message ?? branchRes.error?.message ?? "Load failed"
      );
      setLoading(false);
      return;
    }

    const costMap = new Map<string, number | null>();
    for (const c of costRes.data ?? []) {
      costMap.set(c.product_id, c.cost_price_kobo ?? null);
    }

    const stkMap = new Map<string, number>();
    for (const s of (stockRes.data as BranchStock[] | null) ?? []) {
      stkMap.set(s.product_id, (stkMap.get(s.product_id) ?? 0) + s.available_stock);
    }
    setStockByProduct(stkMap);

    const branchRows = (branchRes.data as Branch[]) ?? [];
    setBranches(branchRows);
    setTargetBranchId((prev) => prev || branchRows[0]?.id || "");
    setCsvBranchId((prev) => prev || branchRows[0]?.id || "");

    const rawProducts = (prodRes.data as Product[]) ?? [];
    const withUrls: ProductRow[] = await Promise.all(
      rawProducts.map(async (p) => {
        let signedImageUrl = "";
        if (p.image_url) {
          const { data: signed } = await supabase.storage
            .from("product-images")
            .createSignedUrl(p.image_url, 3600);
          signedImageUrl = signed?.signedUrl ?? "";
        }
        return {
          ...p,
          cost_price_kobo: costMap.has(p.id) ? costMap.get(p.id)! : null,
          signedImageUrl,
        };
      })
    );

    setProducts(withUrls);
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadProducts();
  }, [loadProducts]);

  const resetForm = () => {
    setEditingId(null);
    setSku("");
    setName("");
    setBoardType("MDF");
    setVariant("");
    setThickness("");
    setSize("");
    setOrigin("local");
    setSellingNaira("");
    setCostNaira("");
    setLowStockLevel("0");
    setOpeningStock("");
    setColorsInput("");
    setPublishOnWebsite(false);
    setImageFile(null);
  };

  const handleEdit = (p: ProductRow) => {
    setEditingId(p.id);
    setSku(p.sku);
    setName(p.name);
    setBoardType(p.board_type);
    setVariant(p.variant ?? "");
    setThickness(p.thickness ?? (p.thickness_mm ? `${p.thickness_mm}mm` : ""));
    setSize(p.size ?? (p.length_mm && p.width_mm ? `${p.length_mm}x${p.width_mm}mm` : ""));
    setOrigin(p.origin);
    setSellingNaira(p.selling_price_kobo !== null ? String(p.selling_price_kobo / 100) : "");
    setCostNaira(p.cost_price_kobo !== null ? String(p.cost_price_kobo / 100) : "");
    setLowStockLevel(String(p.low_stock_level ?? 0));
    setOpeningStock("");
    setColorsInput((p.colors ?? []).join(", "));
    setPublishOnWebsite(Boolean(p.show_on_website));
    setImageFile(null);
    setFormMsg(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleImagePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    if (!file) {
      setImageFile(null);
      return;
    }
    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      setFormMsg({ type: "err", text: "Image must be JPEG, PNG, or WebP." });
      e.target.value = "";
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setFormMsg({ type: "err", text: "Image must be 2 MB or smaller." });
      e.target.value = "";
      return;
    }
    setFormMsg(null);
    setImageFile(file);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!staff) return;
    setFormMsg(null);

    let uploadedPath = "";
    setSaving(true);
    try {
      if (imageFile) {
        const ext = imageFile.name.split(".").pop()?.toLowerCase() || "jpg";
        const path = `${(sku.trim() || boardType.trim()).toUpperCase()}-${Date.now()}.${ext}`;
        const { error: upErr } = await supabase.storage
          .from("product-images")
          .upload(path, imageFile, { contentType: imageFile.type, upsert: true });
        if (upErr) throw new Error(upErr.message);
        uploadedPath = path;
      }

      const sellingKobo = sellingNaira.trim() === "" ? null : nairaToKobo(Number(sellingNaira));
      const costKobo = costNaira.trim() === "" ? null : nairaToKobo(Number(costNaira));
      const openQty = openingStock.trim() === "" ? 0 : Number(openingStock);

      const { data: savedProdId, error: rpcErr } = await supabase.rpc("upsert_product_catalog_v2", {
        p_product_id: editingId,
        p_sku: sku,
        p_name: name,
        p_board_type: boardType,
        p_variant: variant,
        p_thickness: thickness,
        p_size: size,
        p_origin: origin,
        p_selling_price_kobo: sellingKobo,
        p_cost_price_kobo: costKobo,
        p_low_stock_level: Number(lowStockLevel || "0"),
        p_image_url: uploadedPath,
        p_show_on_website: Boolean(publishOnWebsite && sellingKobo !== null && sellingKobo > 0),
        p_details_confirmed: thickness.trim().length > 0,
        p_opening_stock: editingId ? 0 : openQty,
        p_branch_id: targetBranchId || null,
      });

      if (rpcErr) throw new Error(rpcErr.message);

      const targetProdId = editingId ?? (savedProdId as string);
      const parsedColors = colorsInput
        .split(",")
        .map((c) => c.trim())
        .filter((c) => c.length > 0);
      if (parsedColors.length > 0 || editingId) {
        const { error: colErr } = await supabase.rpc("set_product_colors", {
          p_product_id: targetProdId,
          p_colors: parsedColors,
        });
        if (colErr) throw new Error(colErr.message);
      }

      setFormMsg({
        type: "ok",
        text: editingId ? "Product updated." : "Product saved.",
      });
      resetForm();
      await loadProducts();
    } catch (err) {
      setFormMsg({
        type: "err",
        text: err instanceof Error ? err.message : "Could not save product",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCsvFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setCsvMsg(null);
    if (!file) return;
    const text = await file.text();
    const parsed = parseProductsCsv(text);
    setCsvRows(parsed.rows);
    setCsvErrors(parsed.errors);
  };

  const handleDownloadSampleCsv = () => {
    const blob = new Blob([SAMPLE_PRODUCT_CSV], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "starlight-products-template.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleImportCsv = async () => {
    if (csvRows.length === 0) return;
    setImporting(true);
    setCsvMsg(null);
    const { data, error: impErr } = await supabase.rpc("import_products_csv", {
      p_branch_id: csvBranchId || null,
      p_rows: csvRows,
    });
    setImporting(false);
    if (impErr) {
      setCsvErrors([impErr.message]);
      return;
    }
    setCsvMsg(
      `Imported ${data.products_processed} products and added ${data.opening_units_added} opening units.`
    );
    setCsvRows([]);
    await loadProducts();
  };

  const filtered = products.filter((p) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      p.name.toLowerCase().includes(q) ||
      p.sku.toLowerCase().includes(q) ||
      p.board_type.toLowerCase().includes(q) ||
      (p.variant ?? "").toLowerCase().includes(q) ||
      (p.thickness ?? "").toLowerCase().includes(q)
    );
  });

  const handleToggleWebsite = async (p: ProductRow) => {
    const nextVal = !(p.show_on_website ?? false);
    const { error: rpcErr } = await supabase.rpc("set_product_website_visibility", {
      p_product_id: p.id,
      p_show_on_website: nextVal,
    });
    if (rpcErr) {
      setError(rpcErr.message);
      return;
    }
    await loadProducts();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-[#181512]">Products, Prices &amp; CSV Import</h1>
          <p className="text-sm text-[#575049]">
            Add products quickly by type, variant, thickness, size, origin, price, and opening
            stock (recorded as an opening movement in the ledger).
          </p>
        </div>
        <StatusBadge label={`${products.length} Products`} tone="accent" />
      </div>

      {/* Create / Edit Product */}
      <Card>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-base font-semibold text-[#181512]">
            <PackagePlus className="h-4 w-4 text-[#7C3F1D]" />
            {editingId ? "Edit Product" : "Quick Add Product"}
          </h2>
          {editingId ? (
            <Button variant="ghost" size="sm" onClick={resetForm}>
              Cancel Edit
            </Button>
          ) : null}
        </div>

        <form onSubmit={handleSaveProduct} className="grid gap-4 sm:grid-cols-3">
          <Input
            label="Board Type"
            value={boardType}
            onChange={(e) => setBoardType(e.target.value)}
            placeholder="MDF / HDF / Plywood / Backboard"
            required
          />
          <Input
            label="Variant (Optional)"
            value={variant}
            onChange={(e) => setVariant(e.target.value)}
            placeholder="straight, block, H/G"
          />
          <Input
            label="Thickness (Exact text)"
            value={thickness}
            onChange={(e) => setThickness(e.target.value)}
            placeholder="e.g. 3/4 inch, 1/2 inch, 5mm"
          />
          <Input
            label="Size (Optional)"
            value={size}
            onChange={(e) => setSize(e.target.value)}
            placeholder="e.g. 4x8 ft"
          />
          <Input
            label="Product Name (Auto if blank)"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. HDF straight"
          />
          <Input
            label="SKU (Auto if blank)"
            value={sku}
            onChange={(e) => setSku(e.target.value)}
            placeholder="Auto-generated if empty"
          />

          <div className="flex flex-col gap-1.5">
            <label htmlFor="origin" className="text-xs font-medium text-[#181512]">Origin</label>
            <select
              id="origin"
              value={origin}
              onChange={(e) => setOrigin(e.target.value as "local" | "imported")}
              className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-[15px]"
            >
              <option value="local">Local</option>
              <option value="imported">Imported</option>
            </select>
          </div>

          <Input
            label="Selling Price (₦, blank if unpriced)"
            type="number"
            value={sellingNaira}
            onChange={(e) => setSellingNaira(e.target.value)}
            placeholder="Leave empty until confirmed"
          />
          <Input
            label="Cost Price (₦, Owner/Manager only)"
            type="number"
            value={costNaira}
            onChange={(e) => setCostNaira(e.target.value)}
            placeholder="Optional"
          />
          <Input
            label="Low-Stock Alert Level"
            type="number"
            min={0}
            value={lowStockLevel}
            onChange={(e) => setLowStockLevel(e.target.value)}
          />

          {!editingId ? (
            <>
              <Input
                label="Opening Stock (Sheets)"
                type="number"
                min={0}
                value={openingStock}
                onChange={(e) => setOpeningStock(e.target.value)}
                placeholder="0"
              />
              <div className="flex flex-col gap-1.5">
                <label htmlFor="open-branch" className="text-xs font-medium text-[#181512]">
                  Opening Stock Branch
                </label>
                <select
                  id="open-branch"
                  value={targetBranchId}
                  onChange={(e) => setTargetBranchId(e.target.value)}
                  className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-[15px]"
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.code})
                    </option>
                  ))}
                </select>
              </div>
            </>
          ) : null}

          <div className="sm:col-span-2 flex flex-col gap-1.5">
            <Input
              label="Available Colors (type with keyboard, comma-separated)"
              placeholder="e.g. White, Walnut, Black, Mahogany, Teak"
              value={colorsInput}
              onChange={(e) => setColorsInput(e.target.value)}
            />
            <div className="flex flex-wrap gap-1.5">
              {["White", "Black", "Walnut", "Mahogany", "Teak", "Oak", "Cream"].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    const current = colorsInput
                      .split(",")
                      .map((c) => c.trim())
                      .filter(Boolean);
                    if (!current.includes(preset)) {
                      setColorsInput([...current, preset].join(", "));
                    }
                  }}
                  className="rounded-full border border-[#CFC6BA] bg-[#FAF8F5] px-2.5 py-0.5 text-[11px] font-medium text-[#181512] hover:bg-[#F7EDE6] cursor-pointer"
                >
                  + {preset}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="prod-img" className="text-xs font-medium text-[#181512]">
              Product Image (JPEG/PNG/WebP, max 2MB)
            </label>
            <label
              htmlFor="prod-img"
              className="flex min-h-12 cursor-pointer items-center gap-2 rounded-[10px] border border-dashed border-[#CFC6BA] bg-[#FAF8F5] px-3 text-sm text-[#575049]"
            >
              <ImagePlus className="h-4 w-4 text-[#7C3F1D]" />
              <span className="truncate">{imageFile ? imageFile.name : "Choose image file..."}</span>
              <input id="prod-img" type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={handleImagePick} />
            </label>
          </div>

          <label className="flex items-center gap-2 text-xs font-medium text-[#181512] sm:col-span-3">
            <input
              type="checkbox"
              checked={publishOnWebsite}
              onChange={(e) => setPublishOnWebsite(e.target.checked)}
              disabled={!sellingNaira || Number(sellingNaira) <= 0}
            />
            Publish on public website (requires a selling price)
          </label>

          {formMsg ? (
            <p className={`text-sm font-medium sm:col-span-3 ${formMsg.type === "ok" ? "text-[#166534]" : "text-[#991B1B]"}`}>
              {formMsg.text}
            </p>
          ) : null}

          <div className="sm:col-span-3">
            <Button type="submit" disabled={saving}>
              {saving ? "Saving Product..." : editingId ? "Update Product" : "Save Product"}
            </Button>
          </div>
        </form>
      </Card>

      {/* CSV Import */}
      <Card className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-[#181512]">
              <FileSpreadsheet className="h-4 w-4 text-[#7C3F1D]" />
              CSV Product &amp; Opening Stock Import
            </h2>
            <p className="text-xs text-[#575049]">
              Bulk-import products (board_type, variant, thickness, size, origin, price) and append
              opening stock movements to a selected branch.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={handleDownloadSampleCsv}>
            <Download className="h-4 w-4" />
            Download Template CSV
          </Button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="csv-branch" className="text-xs font-medium text-[#181512]">Opening Stock Branch</label>
            <select
              id="csv-branch"
              value={csvBranchId}
              onChange={(e) => setCsvBranchId(e.target.value)}
              className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-[15px]"
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.code})
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="csv-file" className="text-xs font-medium text-[#181512]">Select CSV File</label>
            <input
              id="csv-file"
              type="file"
              accept=".csv,text/csv"
              onChange={handleCsvFile}
              className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 py-2.5 text-sm"
            />
          </div>
        </div>

        {csvErrors.length > 0 ? (
          <div className="rounded-lg border border-[#FCA5A5] bg-[#FEE2E2] p-3 text-xs text-[#991B1B]">
            {csvErrors.map((err, i) => (
              <div key={i}>• {err}</div>
            ))}
          </div>
        ) : null}

        {csvRows.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#F7EDE6] p-3">
            <span className="text-sm font-medium text-[#7C3F1D]">
              Ready to import {csvRows.length} validated product rows.
            </span>
            <Button onClick={handleImportCsv} disabled={importing}>
              {importing ? "Importing..." : `Import ${csvRows.length} Products`}
            </Button>
          </div>
        ) : null}

        {csvMsg ? <p className="text-sm font-medium text-[#166534]">{csvMsg}</p> : null}
      </Card>

      {/* Catalog List */}
      <div className="space-y-3">
        <Input
          placeholder="Search products by type, variant, thickness, SKU, or name..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />

        {loading ? (
          <LoadingState message="Loading products..." />
        ) : error ? (
          <ErrorState message={error} onRetry={() => void loadProducts()} />
        ) : filtered.length === 0 ? (
          <EmptyState title="No matching products" description="Add a product above or clear your search filter." />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((p) => {
              const avail = stockByProduct.get(p.id) ?? 0;
              const noPrice = p.selling_price_kobo === null || p.selling_price_kobo <= 0;
              const needsPriceAndStock = noPrice || avail <= 0;
              const needsConfirm = p.details_confirmed === false || !(p.thickness ?? "").trim();
              const displayThickness = (p.thickness ?? "").trim() || (p.thickness_mm ? `${p.thickness_mm}mm` : "Thickness unconfirmed");
              const displaySize = (p.size ?? "").trim() || (p.length_mm && p.width_mm ? `${p.length_mm} × ${p.width_mm} mm` : "Size not set");

              return (
                <Card key={p.id} className="flex flex-col justify-between gap-3">
                  <div className="space-y-2.5">
                    {p.signedImageUrl ? (
                      <img
                        src={p.signedImageUrl}
                        alt={p.name}
                        className="h-36 w-full rounded-lg object-cover border border-[#E5DFD7]"
                      />
                    ) : (
                      <div className="flex h-36 w-full flex-col items-center justify-center rounded-lg bg-[#F3EFEA] text-center px-3">
                        <span className="text-[11px] font-medium text-[#857D74]">NO PRODUCT PHOTO</span>
                        <span className="mt-1 text-xs text-[#575049]">
                          {p.board_type}
                          {p.variant ? ` • ${p.variant}` : ""}
                          {p.thickness ? ` • ${p.thickness}` : ""}
                        </span>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono-tabular text-xs font-semibold text-[#7C3F1D]">{p.sku}</span>
                      {needsPriceAndStock ? (
                        <StatusBadge label="Needs price and stock" tone="warning" />
                      ) : (
                        <StatusBadge label={`${avail} available`} tone="success" />
                      )}
                      {needsConfirm ? <StatusBadge label="Confirm details" tone="danger" /> : null}
                      <StatusBadge
                        label={p.show_on_website ? "Published" : "Not published"}
                        tone={p.show_on_website ? "info" : "neutral"}
                      />
                    </div>

                    <h3 className="text-base font-semibold text-[#181512]">{p.name}</h3>
                    <p className="text-xs text-[#575049]">
                      {p.board_type}
                      {p.variant ? ` • Variant: ${p.variant}` : ""} • {displayThickness} • {displaySize} • {p.origin}
                    </p>
                    {p.colors && p.colors.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {p.colors.map((c) => (
                          <span
                            key={c}
                            className="rounded-full border border-[#E5DFD7] bg-[#FAF8F5] px-2 py-0.5 text-[11px] font-medium text-[#575049]"
                          >
                            {c}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>

                  <div className="flex items-center justify-between border-t border-[#E5DFD7] pt-3">
                    <div>
                      <div className="font-mono-tabular text-base font-bold text-[#181512]">
                        {noPrice ? "Price not set" : formatNairaFromKobo(p.selling_price_kobo!)}
                      </div>
                      <div className="font-mono-tabular text-xs text-[#575049]">
                        Cost: {p.cost_price_kobo !== null ? formatNairaFromKobo(p.cost_price_kobo) : "Not set"}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={noPrice && !p.show_on_website}
                        onClick={() => void handleToggleWebsite(p)}
                        title={
                          noPrice
                            ? "Enter a selling price before publishing"
                            : p.show_on_website
                              ? "Unpublish from Website"
                              : "Publish on Website"
                        }
                      >
                        {p.show_on_website ? (
                          <>
                            <Eye className="h-3.5 w-3.5 text-[#166534]" />
                            <span className="text-xs text-[#166534]">Published</span>
                          </>
                        ) : (
                          <>
                            <EyeOff className="h-3.5 w-3.5 text-[#575049]" />
                            <span className="text-xs text-[#575049]">Not published</span>
                          </>
                        )}
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => handleEdit(p)}>
                        <Pencil className="h-3.5 w-3.5" />
                        Edit
                      </Button>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
