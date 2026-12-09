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
  cost_price_kobo: number;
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

  // Product Form State
  const [editingId, setEditingId] = useState<string | null>(null);
  const [sku, setSku] = useState("");
  const [name, setName] = useState("");
  const [boardType, setBoardType] = useState("Plywood");
  const [brand, setBrand] = useState("");
  const [lengthMm, setLengthMm] = useState("2440");
  const [widthMm, setWidthMm] = useState("1220");
  const [thicknessMm, setThicknessMm] = useState("18");
  const [grade, setGrade] = useState("A");
  const [origin, setOrigin] = useState<"local" | "imported">("local");
  const [sellingNaira, setSellingNaira] = useState("");
  const [costNaira, setCostNaira] = useState("");
  const [lowStockLevel, setLowStockLevel] = useState("15");
  const [openingStock, setOpeningStock] = useState("0");
  const [colorsInput, setColorsInput] = useState("");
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
      supabase.from("products").select("*").order("name"),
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

    const costMap = new Map<string, number>();
    for (const c of costRes.data ?? []) {
      costMap.set(c.product_id, c.cost_price_kobo);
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
          cost_price_kobo: costMap.get(p.id) ?? 0,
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
    setBoardType("Plywood");
    setBrand("");
    setLengthMm("2440");
    setWidthMm("1220");
    setThicknessMm("18");
    setGrade("A");
    setOrigin("local");
    setSellingNaira("");
    setCostNaira("");
    setLowStockLevel("15");
    setOpeningStock("0");
    setColorsInput("");
    setImageFile(null);
  };

  const handleEdit = (p: ProductRow) => {
    setEditingId(p.id);
    setSku(p.sku);
    setName(p.name);
    setBoardType(p.board_type);
    setBrand(p.brand);
    setLengthMm(String(p.length_mm));
    setWidthMm(String(p.width_mm));
    setThicknessMm(String(p.thickness_mm));
    setGrade(p.grade);
    setOrigin(p.origin);
    setSellingNaira(String(p.selling_price_kobo / 100));
    setCostNaira(String(p.cost_price_kobo / 100));
    setLowStockLevel(String(p.low_stock_level));
    setOpeningStock("0");
    setColorsInput((p.colors ?? []).join(", "));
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
        const path = `${sku.trim().toUpperCase()}-${Date.now()}.${ext}`;
        const { error: upErr } = await supabase.storage
          .from("product-images")
          .upload(path, imageFile, { contentType: imageFile.type, upsert: true });
        if (upErr) throw new Error(upErr.message);
        uploadedPath = path;
      }

      const { data: savedProdId, error: rpcErr } = await supabase.rpc("upsert_product_with_cost", {
        p_product_id: editingId,
        p_sku: sku,
        p_name: name,
        p_board_type: boardType,
        p_brand: brand,
        p_length_mm: Number(lengthMm),
        p_width_mm: Number(widthMm),
        p_thickness_mm: Number(thicknessMm),
        p_grade: grade,
        p_origin: origin,
        p_selling_price_kobo: nairaToKobo(Number(sellingNaira)),
        p_cost_price_kobo: nairaToKobo(Number(costNaira || "0")),
        p_low_stock_level: Number(lowStockLevel || "10"),
        p_image_url: uploadedPath,
        p_is_active: true,
        p_opening_stock: editingId ? 0 : Number(openingStock || "0"),
        p_branch_id: targetBranchId || null,
      });

      if (rpcErr) throw new Error(rpcErr.message);

      const targetProdId = editingId ?? (savedProdId as string);
      const parsedColors = colorsInput
        .split(",")
        .map((c) => c.trim())
        .filter((c) => c.length > 0);
      const { error: colErr } = await supabase.rpc("set_product_colors", {
        p_product_id: targetProdId,
        p_colors: parsedColors,
      });
      if (colErr) throw new Error(colErr.message);

      setFormMsg({
        type: "ok",
        text: editingId ? "Product updated." : "Product created.",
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
      p.board_type.toLowerCase().includes(q)
    );
  });

  const handleToggleWebsite = async (p: ProductRow) => {
    const nextVal = !(p.show_on_website ?? true);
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
            Owner-only management of board catalog, selling &amp; cost prices, product photos, and CSV opening stock.
          </p>
        </div>
        <StatusBadge label={`${products.length} Products`} tone="accent" />
      </div>

      {/* Create / Edit Product */}
      <Card>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-base font-semibold text-[#181512]">
            <PackagePlus className="h-4 w-4 text-[#7C3F1D]" />
            {editingId ? "Edit Product" : "Add New Board"}
          </h2>
          {editingId ? (
            <Button variant="ghost" size="sm" onClick={resetForm}>
              Cancel Edit
            </Button>
          ) : null}
        </div>

        <form onSubmit={handleSaveProduct} className="grid gap-4 sm:grid-cols-3">
          <Input label="SKU" value={sku} onChange={(e) => setSku(e.target.value)} placeholder="PLY-MAR-18" required />
          <Input label="Product Name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Royal Marine Plywood 18mm" required />
          <Input label="Board Type" value={boardType} onChange={(e) => setBoardType(e.target.value)} placeholder="Plywood / MDF / HDF" required />
          <Input label="Brand" value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="Royal Timber" />
          <Input label="Length (mm)" type="number" value={lengthMm} onChange={(e) => setLengthMm(e.target.value)} required />
          <Input label="Width (mm)" type="number" value={widthMm} onChange={(e) => setWidthMm(e.target.value)} required />
          <Input label="Thickness (mm)" type="number" step="0.1" value={thicknessMm} onChange={(e) => setThicknessMm(e.target.value)} required />
          <Input label="Grade" value={grade} onChange={(e) => setGrade(e.target.value)} placeholder="A" />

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

          <Input label="Selling Price (₦)" type="number" value={sellingNaira} onChange={(e) => setSellingNaira(e.target.value)} required />
          <Input label="Cost Price (₦ — Owner/Manager only)" type="number" value={costNaira} onChange={(e) => setCostNaira(e.target.value)} required />
          <Input label="Low-Stock Alert Level" type="number" value={lowStockLevel} onChange={(e) => setLowStockLevel(e.target.value)} required />

          {!editingId ? (
            <>
              <Input label="Opening Stock (Sheets)" type="number" value={openingStock} onChange={(e) => setOpeningStock(e.target.value)} />
              <div className="flex flex-col gap-1.5">
                <label htmlFor="open-branch" className="text-xs font-medium text-[#181512]">Opening Stock Branch</label>
                <select
                  id="open-branch"
                  value={targetBranchId}
                  onChange={(e) => setTargetBranchId(e.target.value)}
                  className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-[15px]"
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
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
              Bulk-import products and append opening stock movements to a selected branch.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={handleDownloadSampleCsv}>
            <Download className="h-4 w-4" />
            Download Template CSV
          </Button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="csv-branch" className="text-xs font-medium text-[#181512]">Target Branch for Opening Stock</label>
            <select
              id="csv-branch"
              value={csvBranchId}
              onChange={(e) => setCsvBranchId(e.target.value)}
              className="min-h-12 rounded-[10px] border border-[#E5DFD7] bg-white px-3 text-[15px]"
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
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
          placeholder="Search products by SKU, name, or board type..."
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
                        <span className="text-[11px] font-medium text-[#857D74]">SAMPLE PHOTO PLACEHOLDER</span>
                        <span className="mt-1 text-xs text-[#575049]">{p.board_type} • {p.thickness_mm}mm</span>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono-tabular text-xs font-semibold text-[#7C3F1D]">{p.sku}</span>
                      <StatusBadge
                        label={`${avail} available`}
                        tone={avail <= p.low_stock_level ? "warning" : "success"}
                      />
                    </div>
                    <h3 className="text-base font-semibold text-[#181512]">{p.name}</h3>
                    <p className="text-xs text-[#575049]">
                      {p.length_mm} × {p.width_mm} × {p.thickness_mm} mm • {p.origin} • Grade {p.grade}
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
                      <div className="font-mono-tabular text-lg font-bold text-[#181512]">
                        {formatNairaFromKobo(p.selling_price_kobo)}
                      </div>
                      <div className="font-mono-tabular text-xs text-[#166534]">
                        Cost: {formatNairaFromKobo(p.cost_price_kobo)}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void handleToggleWebsite(p)}
                        title={p.show_on_website === false ? "Show on Website" : "Hide from Website"}
                      >
                        {p.show_on_website === false ? (
                          <>
                            <EyeOff className="h-3.5 w-3.5 text-[#991B1B]" />
                            <span className="text-xs text-[#991B1B]">Hidden</span>
                          </>
                        ) : (
                          <>
                            <Eye className="h-3.5 w-3.5 text-[#166534]" />
                            <span className="text-xs text-[#166534]">Website</span>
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
