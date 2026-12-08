# Starlight De Prince — Staff, Inventory & Storefront System

System for **Starlight De Prince**, a distributor of local and imported plywood, MDF, HDF, and other boards in Nigeria.

## Tech Stack
- **Frontend:** React 19, TypeScript (strict), Tailwind CSS v4, Vite
- **Backend:** Supabase (PostgreSQL 17, Auth, Storage, Row Level Security, Edge Functions)
- **Conventions:** Currency stored as integer **kobo** (NGN), timestamps displayed in **`Africa/Lagos` (WAT)**

## Setup

### 1. Environment Variables
Copy `.env.example` to `.env.local` and set your Supabase project credentials:

```bash
cp .env.example .env.local
```

| Variable | Where Used | Notes |
|---|---|---|
| `VITE_SUPABASE_URL` | Frontend (`.env.local`) | Supabase Project URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Frontend (`.env.local`) | Publishable/anon key only (never service role key) |
| `SUPABASE_SERVICE_ROLE_KEY` | Edge Functions only | Managed automatically in Supabase Edge Function secrets |
| `PAYSTACK_SECRET_KEY` | Edge Functions only | Paystack Secret Key (`sk_test_...` / `sk_live_...`) for checkout initialization and webhook HMAC-SHA512 signature verification |

### 2. Install & Run Locally
```bash
npm install
npm run dev
```

### 3. Build, Lint & Tests
```bash
npm run build
npm run lint
npm test
```

### 4. Database Migrations & Seed
Migrations live in `supabase/migrations/`:
1. `0001_foundation_schema.sql` — Tables, enums, sequential receipt/refund/order number triggers, immutability triggers.
2. `0002_rls_and_security.sql` — `private` schema helpers, automatic `audit_log` triggers, strict RLS policies on all 15 tables + storage buckets.
3. `0003_seed_sample_data.sql` — Clearly labelled `[Sample]` branches, boards, cost prices, and customers.

### 5. Backups & Deployment
- **Backups:** Enable Supabase Point-in-Time Recovery (PITR) or scheduled `pg_dump` exports before moving to production data. Never use `TRUNCATE` or hard-delete financial records.
- **Deployment:** Deploy the Vite build (`npm run build` → `dist/`) to Vercel or Cloudflare Pages with `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` configured, and deploy Edge Functions via `supabase functions deploy`.
