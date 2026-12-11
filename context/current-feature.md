# Current Feature

## Platform

frontend + backend

## Status

Complete

## Goals

- Waiters see every order they generated, grouped by day and shift, with payment mode, paid amount, void count and the cashier who cleared it
- Admins/managers also get a roster of every waiter with the orders generated and the money they are worth
- Reports-II → Customers' Outstanding: customer and system-marked waiter rows drill down into the individual pending orders behind each balance
- Pending payment is visible: how many generated orders still await payment and what they are worth (red-highlighted)
- Long orders stay usable: the items scroll and the confirm-payment / confirm-void buttons remain on screen

## Notes

- Feature specs: context/features/frontend/waiter-your-orders.md, context/features/frontend/outstanding-drilldown.md
- Branches: feature/waiter/your-orders (merged, kept), feature/admin/outstanding-drilldown (merged, kept)
- New schema column: Order.paidById (nullable uuid) — records the cashier who cleared the order; rows paid before this stay null
- Rule: an order is paid, voided, or awaiting payment — pending = not paid and not voided

## History

### frontend + backend - 2026-12-11 — Pending-payment columns + long-order scroll fixes + 0.0.5 installer

- Pending Payment + Unpaid columns on the waiter day/shift table and the manager roster — backend adds pending/pendingAmount to GET /api/orders/waiter-summary and pendingCount/pendingAmount to GET /api/orders/waiter-roster (orders that are neither paid nor voided), both highlighted with a red badge
- White-screen guard — the roster/day tables fall back to 0 when the backend is older than the UI, so a stale API can no longer blank the page (money(undefined) used to throw)
- Long orders: payment and void dialogs are capped at 85vh with a scrolling body and a pinned footer; an order with more than 5 items scrolls inside its own box so Confirm Payment / Confirm Void stay visible — applies to the shared PaymentMethodDialog, the cashier single-order payment, batch wizard and order-details dialogs
- Backend rebuilt and pm2 restarted (pid 1440), frontend rebuilt (npm run build + build:web --server same-origin), verified live on :3001
- Version bumped to 0.0.5 for the Windows installer

### frontend - 2026-12-11 — Reports-II Outstanding Drill-Down (customer + system-marked waiter rows)

- Root cause: Reports-II → Customers' Outstanding has its own copy of the summary table (CustomersOutstandingDetail) that was never given an onRowClick handler, so customer and system-marked waiter rows were inert — the drill-down only existed on the Cashier → Customer Debts path
- Fix: wired both tables to the existing drill-down components (CustomerOrderDetail / WaiterOrderDetail) with cursor-pointer + hover rows
- No backend change needed — GET /api/reports/outstanding?type=&date=&customerId=|waiterId= already returns the individual orders[]
- Browser-verified on 8 Dec 2026 DAY: AAS → 25 pending orders (KSH 8,310 = recorded balance), back → system-marked Fredrick → 2 orders (KSH 2,290 = recorded balance)

### frontend + backend - 2026-12-11 — Waiter My Orders (day/shift history, roster, cashier column)

- "My Orders" journey: sidebar item below Waiter POS + button in the waiter header, landing cards for admin/manager (My Orders / Waiter Orders)
- Date table per waiter: one row per operation day + shift, weekday + date ("Wednesday, 09/12/2026"), Orders, Paid (paid/total), Paid Amount (KSH), Void
- Day list reuses the cashier Orders tabs/badges/counts (ALL, New Unpaid, M-Pesa, Cash, Partial, Void, Batch, Marked Unpaid) and is details-only — no pay/void/assign/print
- Details dialog hydrates the full order and lists the real menu lines (name, qty, unit price, charged starch/vegetable, line total) that sum to the order total
- Admin/manager roster: every active waiter with orders generated + KSH amount (voided orders excluded from the money)
- Backend: GET /api/orders accepts userId, new GET /api/orders/waiter-summary (per-shift tally incl. paidAmount) and GET /api/orders/waiter-roster
- Cashier attribution: Order.paidById records who cleared an order; every payment route (Cashier, PendingOrdersTable, CustomerDetail ledger) sends the signed-in cashier; the day list shows a Cashier column
- Deployed: backend rebuilt + pm2 restarted (new pid), db:sync applied the nullable paidById column, frontend rebuilt (npm run build + build:web --server same-origin), browser-verified end to end

### frontend + backend - 2026-12-09 — Customer Outstanding Debts drill-down with past-shift void bypass

- Customer Debts card on Cashier dashboard (DAY/NIGHT shift cards → date list → customer/waiter drill-down)
- Backend drill-down: GET /api/reports/outstanding returns individual orders behind each row
- Cashier name resolution: customer-assigned → attaching cashier; system-marked → unpaidAcknowledgedById → "System Marked"
- Order-number search: GET /api/orders?search=<digits> (digits-only, 200 hits) merged into displayed rows
- Date filter: GET /api/orders?operationDay=YYYY-MM-DD for whole-table day filtering
- Payment integration: individual + batch (cash/M-Pesa/partial) reusing existing flow
- Void integration for system-marked orders with details dialog + "cannot be undone" warning step
- Past-shift void bypass for admin/manager on system-marked orders: allowPastShift flag + role gate + shift-window check
- Shared VoidOrderDialog component unifies void UI in Cashier void tab and Customer Debts waiter view
- UI improvements: Day/Night Outstanding Debt cards with all-time totals, time-range labels, centered header/back-button layout

### frontend + backend - 2026-12-08 — Cashier Debt Ownership + Order-Number Search

- Cashier ownership rule — a customer-assigned debt is labelled with the cashier who attached the customer (customerAssignedById), falling back to whoever marked the order unpaid (unpaidAcknowledgedById), then to "System Marked". This covers orders the scheduler marked unpaid at shift auto-close with no human actor, which are still owned by the cashier who assigned the customer afterwards
- Orders tab badge — MarkedByBadge shows the assigning cashier's name (resolved through the new useUserNames() hook) for customer-assigned orders instead of the generic "System Marked" label
- Order-number search fixed — the cashier Orders/Payment/Void tabs only held the newest page of orders in memory and filtered that set client-side, so an order created before the loaded page (e.g. #22070 on 8 Dec, 160 orders back) could never be found. The search now resolves against the database: GET /api/orders?search=<digits> (digits-only, text-cast contains-match, max 200 hits) merged into the displayed rows, with an explicit lookup winning over the date filter
- Verified — search=22070 returns exactly order #22070 (AAS, KSH 500, unpaid) and it renders in the All Shifts orders tab with the "Damah" badge; the AAS customer drill-down still lists all 25 orders for 8 Dec with Damah on every row

### frontend + backend - 2026-12-08 — Customer Debts Drill-Down (per-customer order list)

- Customer Debts card on Cashier dashboard, DAY/NIGHT shift cards → last-7-days shift list → per-day customer table
- Customer drill-down — clicking a customer lists all of their pending orders for that day one by one: order number, time, meal type, waiter, cashier, amount, with Pay per order and a select-and-batch-pay bar. Back button returns to the day's customer list, and another customer can be picked from there
- Waiter drill-down — clicking a waiter in the System Marked table lists that waiter's unassigned orders with Pay and Void
- Backend drill-down — GET /api/reports/outstanding?type=&date=&customerId=|waiterId= now also returns the individual orders[] behind the row (server-side, no 100-record client-side page limit)
- Cashier name on every row — resolved server-side from unpaidAcknowledgedById, falling back to customerAssignedById for orders the scheduler marked unpaid at shift auto-close (no human actor); verified on AAS / 8 Dec 2026 — all 25 rows now show the cashier
- File split — the single 1332-line CustomerDebts.tsx (which did not compile) is now 7 focused files; tsc -b, vite build, backend tsc and scoped ESLint are clean
- Browser-verified — Day Debt → 8 Dec 2026 → AAS (25 orders, KSH 8,310) → back → CALLFAST (5 orders) → back → Caterina system-marked (4 orders)

### frontend - 2026-12-08 — Customer Debts Card in Cashier Section

- Customer Debts card on Cashier dashboard with summary tiles (Total Outstanding, Customers with Debt, Unpaid Orders, System Marked)
- Day/Night shift cards mirroring Reports-II structure showing customer-assigned and system-marked (waiter) outstanding orders
- Customer debt detail view — click a customer → shows all unpaid orders (oldest first) with per-order pay buttons and batch payment
- System-marked (waiter) debt view — click "System Marked" → shows waiter's orders with pay/void actions
- Payment integration — individual and batch payments (cash, M-Pesa, partial) reusing existing Cashier payment infrastructure
- Void integration for system-marked orders following existing void flow
- Cashier name display on each order (from unpaidAcknowledgedById → useUserRoles() hook)
- Live refresh via useLiveRefresh on order events
- Files created: desktop/ui/components/cashier/CustomerDebts.tsx (main component with sub-components: CustomerDebtDetail, WaiterDebtDetail, PaymentMethodDialog)
- Files modified: desktop/ui/pages/admin/Cashier.tsx (added Customer Debts card to dashboard, added customer-debts view)
- Build passes: frontend tsc -b + vite build clean, backend tsc clean
- Branch: feature/cashier/customer-debts

### frontend + backend - 2026-12-08 — Cashier Loading Indicators & 100-Record Batch Pagination

- DashboardView loading skeletons — 3 stat cards (Orders, Payment, Void) show animated skeletons while counts load from database
- Entry views loading spinners — OrdersEntryView, PaymentEntryView, VoidEntryView show centered "Loading shifts…" instead of premature "No shifts configured" message
- View pages loading indicators — OrdersView, PaymentView, VoidView show specific loading messages ("Loading Orders", "Loading Payments", "Loading Voids") with centered spinners
- CurrentShiftIndicator delayed spinner — 300ms delay before showing "Checking current shift…" to avoid flicker on fast loads
- 100-record batch-limited pagination — OrdersView, PaymentView, VoidView fetch 20 records per click, show "Load next 20 of 100..." button; milestone at 100 records then allow loading beyond 100 without cap
- Backend API pagination — GET /api/orders supports limit/offset query params (max 100), returns { orders, total }
- Frontend API update — getOrders() accepts limit, offset, shiftId, createdAt options
- Files: backend/routes/orders.ts, desktop/ui/lib/api.ts, desktop/ui/components/shared/CurrentShiftIndicator.tsx, desktop/ui/pages/admin/Cashier.tsx
- Build passes: backend tsc clean, frontend tsc -b + vite build clean
- Branch: feature/cashier/loading-indicators merged --no-ff into restaurant-build (kept, not deleted)

### frontend + backend - 2026-12-05 — Pancake Eggs Sourced Allocation from Keyed Eggs Pool

- Self-relation on StockSupply — sourceSupplyId + sourcedStock for child supplies carved from KEYED parent (Eggs)
- Source allocation endpoint — POST /api/stock-supplies/:id/source-allocation atomically transfers pool: parent.keyedStock -= delta, child.sourcedStock += delta (blocked if parent insufficient)
- Procurement UI — two-column Add/Edit Stock forms (grid-cols-1 md:grid-cols-[2fr_3fr]) with "Sourced from" field highlighted red (warning icon, red label/border)
- SourceAllocationModal — orange-red Allocate button (solid default, outline hover), pool preview, max cap = parent pool + current allocation
- Kitchen inventory — baselines cookedAtAllocation + returnedAtAllocation track current cycle only; totalOrdered = sourcedStock + cooked + returned, totalCooked = cooked from current, totalReturned = returned from current, rawStockPending = sourcedStock
- Cooking flow — decrements sourcedStock + currentStock on child; returns flow back to parent KEYED pool (increment parent keyedStock + currentStock, decrement child)
- Opening/leftover adjustments — sync child sourcedStock + parent keyedStock by delta in pool remaining (converted via platesPerUnit)
- Validation — allocation blocked with INSUFFICIENT_SOURCE_POOL if parent pool insufficient; return below delivered blocked for sourced supplies
- Integer stock counts — no decimals for eggs/pancake eggs
- Build passes — backend tsc clean, frontend tsc -b + vite build clean
- Branch feature/store/pancake-eggs-sourced-allocation merged --no-ff into restaurant-build (kept, not deleted)

### frontend + backend - 2026-11-12 — Reports-II Sales by Dish, Waiters/Customers Outstanding, Void-Replacement Reconcile

- Sales by Dish replaces Plate Movement — period-tabbed (BREAKFAST/LUNCH/DINNER/PACKAGE/BEVERAGE) one-row-per-dish/portion table with Qty, Unit Price, Add-ons, Paid, Outstanding and Total; charged starch/vegetable prices folded into the line, free sides add 0. Plate Movement survives as a tab inside the same table. Cooked column now shows actual plates produced (platesActual, falling back to platesExpected) instead of the plate-factor estimate.
- Shift list revenue — GET /api/shifts now returns revenueTotal (paid + outstanding) and outstanding; the shift-list Revenue column shows the total and the footer sums it.
- Waiters Report — DAY/NIGHT filter on GET /api/reports/voids, attributed by the shift's operationDay (UTC-midnight range) instead of createdAt, so a night shift crossing midnight stays on one report date; waiters sorted by totalOrders desc, then name.
- Customers' Outstanding Report — GET /api/reports/outstanding groups unpaid non-void orders by customer (sorted orders desc → outstanding desc → name) and separates system-marked orders: unpaid orders with no customer, traced by the waiter who served them (count, amount, last order), biggest exposure first. Totals expose customerOrders / customerOutstanding / unassignedOrders / unassignedOutstanding so the footer can compare customer orders vs system-captured unpaid vs system marked and always reconcile to the shift outstanding.
- 3-level report flow — Waiters and Customers' Outstanding now follow the Shift Report pattern: home card → DAY/NIGHT cards → last-7-days list → full report, with contextual Back buttons; the Shift Report's DAY/NIGHT page gained a Back button to the 3-card home.
- Unpaid Orders column — the shift list aggregation counts non-void unpaid orders, surfaced as a column on the outstanding report's 7-day list.
- Void-replacement reconcile script — backend/scripts/reconcile-void-links.ts (dry-run by default, --apply to write, refuses any DB other than eraevadb, aborts on a receipt with more than one live replacement, nulls pointers only). Local run cleared 2 stale links (replacements that were themselves voided) → 340 links, 0 stale, 0 orphan, 0 duplicate groups; second run is a no-op.
- Checks — backend tsc --noEmit, frontend tsc -b, scoped ESLint on every changed file, npm run build, npm run build:web -- --server same-origin, npm run build --prefix backend all green; browser-verified end to end (card → types → list → detail → Back, DAY/NIGHT totals, customer ordering, system-marked section).
- Branch feature/waiter/void-replacement-flow
