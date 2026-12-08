## Platform

Not Specified

## Status

Complete

## Goals


## Notes


## History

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
- Ref: `context/fix-plan/reports-ii-sales-by-dish.md`

### frontend + electron + backend - 2026-11-05 — Void Replacement Flow

- **Red void card fixed** — pending voids come from `GET /orders/pending-voids`, refreshed by live events + 15 s polling, scoped by the serving shift instead of the calendar day; the waiter POS shows an error banner with Retry when the fetch fails
- **No more auto-linking** — removed the `voidedOrders[0]` fallback; `resolveReplacementVoid` only links the void the waiter explicitly picked, and the choice is persisted with the cart
- **Server guards + one-to-one** — replacement requires the original waiter, the serving shift, an unreplaced void and an unpaid target; `PATCH /payment` rejects voids, `POST /void` rejects paid orders; `@@unique([voidedOrderId])` added
- **Receipt audit trail** — `** REPLACES ORDER #N **` now prints on both the HTML and thermal customer receipts; Cashier reprint and `lib/receipt.ts` prefer `order.voidedOrder?.orderNumber`
- **Duplicate cleanup** — kept the earliest replacement per void and nulled 12 extra links in `eraevadb` (204 remain), then synced the schema
- **Verified** — `tsc -b` clean; backend 51/51 and frontend 24/24 against `eraevadb`; lint adds no new issues; branch `feature/waiter/void-replacement-flow`

### frontend + electron + backend - 2026-11-04 — Card Grid Emoji Tiles, Receipt Branding + Clean Dev Shutdown

- **Card Grid emoji** — one emoji per category tile, rendered **under the title** on the right of the dish/available wording (`justify-between` row, `text-2xl leading-none`). All 29 live categories mapped and verified against the local DB; matching is case-insensitive substring, most specific first. Card height is unchanged (59.5 px with and without the emoji, A/B measured)
- **Selected-tile ring no longer cropped** — `p-1` on the grid container in `WaiterMenuBrowser.tsx` gives the 2 px `ring-brand-red` shadow room inside the `overflow-y-auto` scroller (4.5 px clearance). Confirmed visually on the card adjacent to CURRENT ORDER at 1180 px
- **Receipt branding** — `Branch: AIRPORT`, `Contact Us: 0729586892` directly below the branch, footer `Tel:` → `Mobile:`, services footer now leads with `AI Integration, IT Consulting`. Applied across all three print paths (HTML customer, thermal customer, HTML + thermal shift report) and all three copies of the restaurant block
- **`contact?: string`** added to `ReceiptData.restaurant` and `ShiftReportData.restaurant` in `receiptTemplate.ts` and `electron.d.ts`
- **Dev startup was broken — root cause found and fixed** — the backend "Process didn't exit in 5s. Force killing…" flood was a *symptom*, not the bug: `tsc --watch` writes `dist-electron/*.js`, nodemon watches that same folder and restarted Electron **9×** at startup; Electron's **GPU process then crashed** (`Graphite insertRecording failed` → `Context was lost` → `exit_code=8704`), killing the app; `concurrently -k` tore the group down and SIGTERM'd the backend, which had **no signal handler**, so Express + the scheduler interval + the Prisma pool kept the event loop alive and tsx force-killed it — then tsx *restarts* its child on kill, printing the message again for every cycle
- **Three fixes** — (1) `package.json`: `nodemon --delay 1` collapses the tsc write-burst into **1** restart instead of 9; (2) `desktop/electron/main.ts`: `app.disableHardwareAcceleration()` in dev → **0** GPU errors; (3) `backend/index.ts`: SIGTERM/SIGINT handler that stops the scheduler, `server.close()` + `closeAllConnections()` (the SSE streams were pinning the port open) and `prisma.$disconnect()` → backend now exits in **386 ms** instead of hanging
- **Verified over 90 s of `npm run dev:all`** — nodemon restarts 9 → **1** · GPU errors 6 → **0** · "Force killing" hundreds → **0** · backend `/health` ok throughout · Vite 200 · Electron alive
- **Checks** — `tsc -b` clean · `npx tsc --project desktop/electron/tsconfig.json` clean · `npm run build --prefix backend` clean · `npm run build` clean · ESLint clean on all changed files · receipt render harness **13/13** assertions (thermal rows sum 1550 == Sub-Total 1550)
- **Deploy notes** — `backend/index.ts` changed, so production needs `npm run build --prefix backend` + a pm2 restart once merged. The installed `.exe` terminals keep their own bundle and need a fresh `npm run build:win` installer (build on Windows — no wine on the Mac). Branch `feature/waiter/menu-layout-card-grid`