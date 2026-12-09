# Current Feature

## Platform

frontend + backend

## Status

Complete

## Goals

1. **Customer Debts card** on Cashier dashboard with "Customer Debts" title
2. **Day/Night shift cards** showing outstanding orders grouped by shift (mirroring Reports-II structure)
3. **Day drill-down** — click a shift date → customer table (pending orders, outstanding, last order) + system-marked waiter table + reconciliation footer
4. **Customer order drill-down** — click a customer → every pending order of that customer for that day, listed one by one (order number, time, meal type, waiter, cashier, amount) with a Back button to the day's customer list
5. **System-marked (waiter) drill-down** — click a waiter → that waiter's unassigned orders with pay/void actions
6. **Payment integration** — individual and batch payments (cash, M-Pesa, partial) using existing Cashier payment flow
7. **Cashier name on every row** — the cashier behind each debt, resolved server-side
8. **Live refresh** — auto-update when orders are paid/voided/marked

## Notes

**Components** (`desktop/ui/components/cashier/`):
- `CustomerDebts.tsx` — shell: DAY/NIGHT shift cards → last-7-days shift list
- `CustomerDebtDetail.tsx` — one day: summary tiles, customer table, system-marked table, reconciliation footer
- `CustomerOrderDetail.tsx` — one customer on one day: the pending order list + tiles
- `WaiterOrderDetail.tsx` — one waiter's system-marked orders
- `PendingOrdersTable.tsx` — shared order table (selection, single/batch pay, void)
- `PaymentMethodDialog.tsx` — shadcn `Dialog` payment dialog (cash / M-Pesa / partial split)
- `debt-utils.ts` — shared formatting helpers

**Backend drill-down**: `GET /api/reports/outstanding` accepts `customerId` or `waiterId` and then also returns `orders[]` — every unpaid, non-void order in the same shift scope, each with `orderNumber`, `waiterName`, `cashierName`, `totalPrice`, `createdAt`, `mealType`. The listed orders always sum back to the report row they were opened from.

**Cashier name resolution** (backend, one batched user read per request):
1. A customer-assigned debt belongs to the cashier who attached the customer — `customerAssignedById`
2. else `unpaidAcknowledgedById` — the cashier/manager who marked the order unpaid
3. else null — no customer and no cashier → "System Marked"

The scheduler marks a shift's pending orders unpaid at auto-close with no human actor (`unpaidAcknowledgedById: null`), so a customer-assigned order can be "system marked" and still be owned by the cashier who attached the customer afterwards. That cashier is always the one shown. The same rule applies to the Cashier tabs' badge (`MarkedByBadge`), which shows the assigning cashier's name via `useUserNames()`.

**Order-number search** (`desktop/ui/hooks/useOrderNumberSearch.ts`):
- The cashier tabs hold only the newest page of orders in memory and page the rest in on demand, so filtering that in-memory set could never reach an order created before the loaded page.
- The search box now resolves the typed digits against the database: `GET /api/orders?search=<digits>` (digits-only, `CAST("orderNumber" AS TEXT) LIKE '%q%'`, max 200 hits) and the hits are merged into the displayed rows.
- An explicit order-number lookup wins over the date filter; the active category tab still applies.
- Wired into the Orders, Payment and Void tabs.

**Payment Integration** (reuse existing):
- `validateSplit`, `allocateBatchSplit` from `lib/payment.ts`
- `updateOrderPayment` from `lib/api.ts`

**Void Integration** (reuse existing):
- `voidOrder` from `lib/api.ts`

**Live Refresh Events**:
```typescript
useLiveRefresh(
  ["order.created", "order.paid", "order.voided", "order.unpaid-ack", "order.unpaid-ack-undo", "order.customer-assigned", "order.customer-unassigned"],
  () => { load() }
)
```

**Files**:
- Create: `desktop/ui/components/cashier/{CustomerDebts,CustomerDebtDetail,CustomerOrderDetail,WaiterOrderDetail,PendingOrdersTable,PaymentMethodDialog}.tsx`, `debt-utils.ts`
- Modify: `backend/routes/dailyReport.ts`, `desktop/electron/ipc-handlers.ts`, `desktop/ui/lib/api.ts`, `desktop/ui/types/electron.d.ts`, `desktop/ui/pages/admin/Cashier.tsx`

**Branch**: `feature/cashier/customer-debts`

## History

### frontend + backend - 2026-12-08 — Cashier Debt Ownership + Order-Number Search

- **Cashier ownership rule** — a customer-assigned debt is labelled with the cashier who attached the customer (`customerAssignedById`), falling back to whoever marked the order unpaid (`unpaidAcknowledgedById`), then to "System Marked". This covers orders the scheduler marked unpaid at shift auto-close with no human actor, which are still owned by the cashier who assigned the customer afterwards
- **Orders tab badge** — `MarkedByBadge` shows the assigning cashier's name (resolved through the new `useUserNames()` hook) for customer-assigned orders instead of the generic "System Marked" label
- **Order-number search fixed** — the cashier Orders/Payment/Void tabs only held the newest page of orders in memory and filtered that set client-side, so an order created before the loaded page (e.g. #22070 on 8 Dec, 160 orders back) could never be found. The search now resolves against the database: `GET /api/orders?search=<digits>` (digits-only, text-cast contains-match, max 200 hits) merged into the displayed rows, with an explicit lookup winning over the date filter
- **Verified** — `search=22070` returns exactly order #22070 (AAS, KSH 500, unpaid) and it renders in the All Shifts orders tab with the "Damah" badge; the AAS customer drill-down still lists all 25 orders for 8 Dec with Damah on every row

### frontend + backend - 2026-12-08 — Customer Debts Drill-Down (per-customer order list)

- **Customer Debts card** on Cashier dashboard, DAY/NIGHT shift cards → last-7-days shift list → per-day customer table
- **Customer drill-down** — clicking a customer lists all of their pending orders for that day one by one: order number, time, meal type, waiter, cashier, amount, with Pay per order and a select-and-batch-pay bar. Back button returns to the day's customer list, and another customer can be picked from there
- **Waiter drill-down** — clicking a waiter in the System Marked table lists that waiter's unassigned orders with Pay and Void
- **Backend drill-down** — `GET /api/reports/outstanding?type=&date=&customerId=|waiterId=` now also returns the individual `orders[]` behind the row (server-side, no 100-record client-side page limit)
- **Cashier name on every row** — resolved server-side from `unpaidAcknowledgedById`, falling back to `customerAssignedById` for orders the scheduler marked unpaid at shift auto-close (no human actor); verified on AAS / 8 Dec 2026 — all 25 rows now show the cashier
- **File split** — the single 1332-line `CustomerDebts.tsx` (which did not compile) is now 7 focused files; `tsc -b`, `vite build`, backend `tsc` and scoped ESLint are clean
- **Browser-verified** — Day Debt → 8 Dec 2026 → AAS (25 orders, KSH 8,310) → back → CALLFAST (5 orders) → back → Caterina system-marked (4 orders)

### frontend - 2026-12-08 — Customer Debts Card in Cashier Section

- **Customer Debts card** on Cashier dashboard with summary tiles (Total Outstanding, Customers with Debt, Unpaid Orders, System Marked)
- **Day/Night shift cards** mirroring Reports-II structure showing customer-assigned and system-marked (waiter) outstanding orders
- **Customer debt detail view** — click a customer → shows all unpaid orders (oldest first) with per-order pay buttons and batch payment
- **System-marked (waiter) debt view** — click "System Marked" → shows waiter's orders with pay/void actions
- **Payment integration** — individual and batch payments (cash, M-Pesa, partial) reusing existing Cashier payment infrastructure
- **Void integration** for system-marked orders following existing void flow
- **Cashier name display** on each order (from `unpaidAcknowledgedById` → `useUserRoles()` hook)
- **Live refresh** via `useLiveRefresh` on order events

- **Files created**: `desktop/ui/components/cashier/CustomerDebts.tsx` (main component with sub-components: CustomerDebtDetail, WaiterDebtDetail, PaymentMethodDialog)
- **Files modified**: `desktop/ui/pages/admin/Cashier.tsx` (added Customer Debts card to dashboard, added customer-debts view)
- **Build passes**: frontend `tsc -b` + `vite build` clean, backend `tsc` clean
- **Branch**: `feature/cashier/customer-debts`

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