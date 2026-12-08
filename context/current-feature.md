# Current Feature

## Platform

Not Specified

## Status

Complete

## Goals


## Notes


## History

### frontend + backend - 2026-12-08 — Cashier Loading Indicators & 100-Record Batch Pagination

- **DashboardView loading skeletons** — 3 stat cards (Orders, Payment, Void) show animated skeletons while counts load from database
- **Entry views loading spinners** — OrdersEntryView, PaymentEntryView, VoidEntryView show centered "Loading shifts…" instead of premature "No shifts configured" message
- **View pages loading indicators** — OrdersView, PaymentView, VoidView show specific loading messages ("Loading Orders", "Loading Payments", "Loading Voids") with centered spinners
- **CurrentShiftIndicator delayed spinner** — 300ms delay before showing "Checking current shift…" to avoid flicker on fast loads
- **100-record batch-limited pagination** — OrdersView, PaymentView, VoidView fetch 20 records per click, show "Load next 20 of 100..." button; milestone at 100 records then allow loading beyond 100 without cap
- **Backend API pagination** — GET /api/orders supports limit/offset query params (max 100), returns { orders, total }
- **Frontend API update** — getOrders() accepts limit, offset, shiftId, createdAt options

- **Files**: backend/routes/orders.ts, desktop/ui/lib/api.ts, desktop/ui/components/shared/CurrentShiftIndicator.tsx, desktop/ui/pages/admin/Cashier.tsx
- **Build passes**: backend `tsc` clean, frontend `tsc -b` + `vite build` clean
- **Branch**: `feature/cashier/loading-indicators` merged `--no-ff` into `restaurant-build` (kept, not deleted)

### frontend + backend - 2026-12-05 — Pancake Eggs Sourced Allocation from Keyed Eggs Pool

- **Self-relation on StockSupply** — `sourceSupplyId` + `sourcedStock` for child supplies carved from KEYED parent (Eggs)
- **Source allocation endpoint** — `POST /api/stock-supplies/:id/source-allocation` atomically transfers pool: `parent.keyedStock -= delta`, `child.sourcedStock += delta` (blocked if parent insufficient)
- **Procurement UI** — two-column Add/Edit Stock forms (`grid-cols-1 md:grid-cols-[2fr_3fr]`) with "Sourced from" field highlighted red (warning icon, red label/border)
- **SourceAllocationModal** — orange-red Allocate button (solid default, outline hover), pool preview, max cap = parent pool + current allocation
- **Kitchen inventory** — baselines `cookedAtAllocation` + `returnedAtAllocation` track current cycle only; `totalOrdered = sourcedStock + cooked + returned`, `totalCooked = cooked from current`, `totalReturned = returned from current`, `rawStockPending = sourcedStock`
- **Cooking flow** — decrements `sourcedStock` + `currentStock` on child; returns flow back to parent KEYED pool (increment parent `keyedStock` + `currentStock`, decrement child)
- **Opening/leftover adjustments** — sync child `sourcedStock` + parent `keyedStock` by delta in pool remaining (converted via `platesPerUnit`)
- **Validation** — allocation blocked with `INSUFFICIENT_SOURCE_POOL` if parent pool insufficient; return below delivered blocked for sourced supplies
- **Integer stock counts** — no decimals for eggs/pancake eggs
- **Build passes** — backend `tsc` clean, frontend `tsc -b` + `vite build` clean
- **Branch** `feature/store/pancake-eggs-sourced-allocation` merged `--no-ff` into `restaurant-build` (kept, not deleted)

### frontend + backend - 2026-11-12 — Reports-II Sales by Dish, Waiters/Customers Outstanding, Void-Replacement Reconcile

- **Sales by Dish replaces Plate Movement** — period-tabbed (BREAKFAST/LUNCH/DINNER/PACKAGE/BEVERAGE) one-row-per-dish/portion table with Qty, Unit Price, Add-ons, Paid, Outstanding and Total; charged starch/vegetable prices folded into the line, free sides add 0. Plate Movement survives as a tab inside the same table. Cooked column now shows **actual plates produced** (`platesActual`, falling back to `platesExpected`) instead of the plate-factor estimate.
- **Shift list revenue** — `GET /api/shifts` now returns `revenueTotal` (paid + outstanding) and `outstanding`; the shift-list Revenue column shows the total and the footer sums it.
- **Waiters Report** — DAY/NIGHT filter on `GET /api/reports/voids`, attributed by the shift's `operationDay` (UTC-midnight range) instead of `createdAt`, so a night shift crossing midnight stays on one report date; waiters sorted by `totalOrders` desc, then name.
- **Customers' Outstanding Report** — `GET /api/reports/outstanding` groups unpaid non-void orders by customer (sorted orders desc → outstanding desc → name) and **separates system-marked orders**: unpaid orders with no customer, traced by the waiter who served them (count, amount, last order), biggest exposure first. Totals expose `customerOrders` / `customerOutstanding` / `unassignedOrders` / `unassignedOutstanding` so the footer can compare customer orders vs system-captured unpaid vs system marked and always reconcile to the shift outstanding.
- **3-level report flow** — Waiters and Customers' Outstanding now follow the Shift Report pattern: home card → DAY/NIGHT cards → last-7-days list → full report, with contextual Back buttons; the Shift Report's DAY/NIGHT page gained a Back button to the 3-card home.
- **Unpaid Orders column** — the shift list aggregation counts non-void unpaid orders, surfaced as a column on the outstanding report's 7-day list.
- **Void-replacement reconcile script** — `backend/scripts/reconcile-void-links.ts` (dry-run by default, `--apply` to write, refuses any DB other than `eraevadb`, aborts on a receipt with more than one live replacement, nulls pointers only). Local run cleared 2 stale links (replacements that were themselves voided) → 340 links, 0 stale, 0 orphan, 0 duplicate groups; second run is a no-op.
- **Checks** — backend `tsc --noEmit`, frontend `tsc -b`, scoped ESLint on every changed file, `npm run build`, `npm run build:web -- --server same-origin`, `npm run build --prefix backend` all green; browser-verified end to end (card → types → list → detail → Back, DAY/NIGHT totals, customer ordering, system-marked section).
- **Branch** `feature/waiter/void-replacement-flow`