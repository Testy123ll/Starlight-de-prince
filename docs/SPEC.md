# Starlight De Prince — Master Specification

You are a senior full-stack engineer. Build a system for Starlight De Prince, a major distributor of local and imported plywood, MDF, HDF and other boards in Nigeria. It has a private staff system and, later, a public website, sharing one database.

**Do not build everything at once.** Read this specification, confirm your understanding, list any unclear points, and wait for my stage prompt.

### Stack
- React with TypeScript, Tailwind CSS and shadcn/ui built with Vite
- Supabase: PostgreSQL, Auth, Storage, Row Level Security, database functions and Edge Functions
- Installable PWA with IndexedDB for offline recording
- Paystack for website payments
- Currency in Naira, stored as integer kobo. Timezone Africa/Lagos
- Mobile first. Large buttons, plain English, usable on low-cost Android phones and slow networks

### Roles
No public staff sign-up. The owner or an admin creates staff accounts.

| Role | Can do |
|---|---|
| Sales | Record receipts and customers, request refunds |
| Accountant | Confirm or reject payments, record refund payouts, view debts |
| Storekeeper | Release goods, receive stock, inspect returns |
| Manager | Approve refunds, credit sales, cancellations and stock adjustments, view reports |
| Owner | See everything, manage staff and prices, all manager approvals |

No one may confirm a payment or approve a refund on a record they created.

### Core workflow
1. Sales staff create a sale in the system with the customer and one or more items. Totals calculate automatically.
2. The system numbers the receipt and shows it at once, with Print, Share and Done buttons.
3. The accountant checks that the money has arrived and confirms the payment.
4. The storekeeper releases the goods, fully or partly.
5. Stock updates and the owner sees who did each step and when.

There are no handwritten receipts. The receipt shows paid, balance and "Awaiting confirmation" where it applies, so an unconfirmed payment never appears as paid. Printing works through the browser print dialog with layouts for A4 and 80mm or 58mm paper. Sharing uses the phone's share menu (WhatsApp, email), with PDF download as a fallback.

### Business rules
- The server assigns a unique, sequential receipt number. Users cannot type or change it.
- Goods can be released only when payment is confirmed in full, or a manager has approved a credit sale.
- Available stock = stock on hand minus quantities sold and not yet collected. Warn and block overselling unless a manager approves.
- Stock is calculated from a movements ledger (opening, purchase, collection, return, adjustment, damage). Never overwrite a stock number.
- Debt is calculated from receipts, confirmed payments and refunds.
- Part payments are allowed.
- Refunds: staff request with a reason, storekeeper inspects returned goods, manager approves, accountant pays. Full or partial. Never more than was paid or more items than were collected. Good items return to stock; damaged items are recorded separately.
- A refund creates its own refund note, linked to the original receipt.
- Nothing financial is hard-deleted. Cancel with a reason and approval.
- Every create, change, approval and cancellation goes into an audit log that users cannot edit.

### Database
Design migrations for: branches, staff, customers, products (type, brand, length, width, thickness, grade, local or imported, selling price, cost price, low-stock level), receipts (number; source: staff or website; status; created_by), receipt_items (price at time of sale), payments, collections, collection_items, refunds, refund_items, stock_movements, website_orders, audit_log.

Website orders get their own order reference and receive a receipt number once accepted or paid.

### Security
- Enable Row Level Security on every table and storage bucket. Deny by default.
- Enforce roles and business rules in the database or server functions, not only in the interface.
- Payment confirmation, goods release and refunds must run as atomic database transactions that are safe against double taps and simultaneous users.
- Receipts are private. Shared copies are PDF files, not public links to the database.
- Cost price and profit are visible only to the owner and manager.
- Never put the Supabase service role key or Paystack secret key in frontend code.
- Validate all input on the server. Limit the type and size of uploaded product images.

### Quality
- TypeScript strict mode, reusable components, clear folder structure
- Loading, empty and error states on every screen
- Automated tests for money, stock and permission rules
- A README explaining setup, environment variables, backups and deployment

### Confirmed Decisions (Setup)
- **Exact Company Name:** `Starlight De Prince`
- **Branch Scoping:** Staff (Sales, Accountant, Storekeeper) are assigned to 1 branch; `Owner` and `Manager` can view and operate across all branches.
- **Self-Approval Rule:** Strict for all roles including `Owner` — no user may confirm a payment or approve a refund on a record they created.
- **UI Theme & Accent Colour:** White, light theme with **brown** as the single brand accent colour.
