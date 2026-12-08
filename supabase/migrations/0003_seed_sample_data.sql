-- Starlight De Prince — Sample Seed Data (Stage 1, clearly labelled sample data)
-- Idempotent seed for branches, sample boards, cost prices, customers, and opening stock.

INSERT INTO public.branches (code, name, address, phone, is_active)
VALUES
  ('IKJ', 'Ikeja Main Yard (Sample)', 'Plot 14, Oba Akran Avenue, Ikeja, Lagos', '0800-782-7544', true),
  ('ABJ', 'Abuja Depot (Sample)', 'Km 8, Kubwa Express, Dei-Dei Timber Market, Abuja', '0800-782-7545', true)
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.products (
  sku, name, board_type, brand, length_mm, width_mm, thickness_mm, grade, origin, selling_price_kobo, low_stock_level, is_active
)
VALUES
  ('PLY-MAR-18', '[Sample] Royal Marine Plywood 18mm', 'Plywood', 'Royal Timber', 2440, 1220, 18.00, 'A', 'imported', 4250000, 20, true),
  ('PLY-LOC-12', '[Sample] Standard Hardwood Plywood 12mm', 'Plywood', 'Delta Wood', 2440, 1220, 12.00, 'B', 'local', 1850000, 25, true),
  ('PLY-LOC-09', '[Sample] Economy Plywood 9mm', 'Plywood', 'Delta Wood', 2440, 1220, 9.00, 'B', 'local', 1420000, 20, true),
  ('MDF-WHT-16', '[Sample] Gloss White Laminated MDF 16mm', 'MDF', 'EuroPanel', 2440, 1220, 16.00, 'A', 'imported', 3400000, 15, true),
  ('MDF-RAW-18', '[Sample] Plain Raw MDF 18mm', 'MDF', 'StarBoard', 2440, 1220, 18.00, 'A', 'imported', 2950000, 15, true),
  ('HDF-LAM-03', '[Sample] High-Density HDF Door Skin 3mm', 'HDF', 'Lagos Boards', 2440, 1220, 3.00, 'A', 'local', 980000, 30, true)
ON CONFLICT (sku) DO NOTHING;

-- Cost prices strictly isolated in product_costs (Owner & Manager only)
INSERT INTO public.product_costs (product_id, cost_price_kobo)
SELECT p.id, v.cost_kobo
FROM public.products p
JOIN (
  VALUES
    ('PLY-MAR-18', 3500000::bigint),
    ('PLY-LOC-12', 1480000::bigint),
    ('PLY-LOC-09', 1120000::bigint),
    ('MDF-WHT-16', 2750000::bigint),
    ('MDF-RAW-18', 2380000::bigint),
    ('HDF-LAM-03', 760000::bigint)
) AS v(sku, cost_kobo) ON v.sku = p.sku
ON CONFLICT (product_id) DO NOTHING;

-- Sample customers (scoped to branches)
INSERT INTO public.customers (branch_id, full_name, phone, email, address, notes)
SELECT b.id, c.full_name, c.phone, c.email, c.address, '[Sample Data]'
FROM public.branches b
JOIN (
  VALUES
    ('IKJ', 'Chinedu Okafor (Sample)', '08034128890', 'chinedu@example.com', '12 Mushin Timber Shed, Lagos'),
    ('IKJ', 'Alhaji Musa Timber Ltd (Sample)', '08052219901', 'musa@example.com', 'Oko-Baba Sawmill, Ebute Metta'),
    ('ABJ', 'Gracewood Interiors (Sample)', '08097714432', 'gracewood@example.com', 'Wuse Zone 5, Abuja')
) AS c(branch_code, full_name, phone, email, address) ON c.branch_code = b.code
WHERE NOT EXISTS (
  SELECT 1 FROM public.customers existing WHERE existing.phone = c.phone
);
