# Reports-II: Shift Sales by Dish + Stock Handoff

## Objective

Add a parallel **Reports-II** page (sidebar link) that renders a new shift-report UI while the existing **Reports** page stays unchanged for side-by-side comparison. The new report replaces **Plate Movement** with a period-tabbed **Sales by Dish** table that reconciles quantities and charged sides to paid revenue + outstanding, and moves unassigned carry-over/outgoing into a separate **Stock Handoff** card.

## Confirmed Decisions

- Separate sidebar tab at `/admin/reports-ii`.
- Reports-II includes both **Shift Report** and **Waiters Report** (mirrors Reports).
- Old `Reports.tsx`, `ShiftReport.tsx`, and the close-dialog report/print remain unchanged.
- `ShiftCloseDialog` gets only the `operationDay` → `shiftId` scoping fix.
- No new print/PDF in this iteration; focus on the exact on-screen report.
- One row per dish/portion (split by base price).
- Columns: Dish, Qty, Unit Price, Add-ons, Paid, Outstanding, Total.
- Add-ons include charged starch/vegetable using the same line math as Cashier/orders.
- Only meal periods with sales appear.
- Voids excluded; unpaid orders count as Outstanding.
- Stock Handoff is a separate card (carry-over in + carry-forward out).

## Current Behavior / Problem

- Revenue = Σ paid non-void `Order.totalPrice` for the shift (`shiftId`).
- Plate Movement is plate-derived: `factorForServing × qty` + pre-system. Plate × price does not equal money. Today's DAY shift showed **900.5 plates vs 799 servings**, Chapati **157 plates vs 90 servings**, and **+2,883 phantom revenue**.
- `OrderItem.price` stores only the dish/portion base price. Charged starch/vegetable prices exist only in `Order.totalPrice` and the `OrderItem.Starch` / `OrderItem.Vegetable` relations.
- `ShiftCloseDialog` filters `liveShift.orders` by `operationDay`, which drops night-shift orders after midnight.

## Data Contract (additive to `GET /api/reports/shift/:id`)

```ts
interface ShiftSalesByDishAddOn {
  name: string
  qty: number
  amount: number
}

interface ShiftSalesByDishRow {
  key: string
  menuId: string
  name: string
  portionId: string | null
  portionName: string | null
  unitPrice: number
  quantity: number
  addOns: ShiftSalesByDishAddOn[]
  addOnsTotal: number
  paid: number
  outstanding: number
  total: number
}

interface ShiftSalesByDishPeriod {
  mealType: string
  rows: ShiftSalesByDishRow[]
  totals: {
    quantity: number
    paid: number
    outstanding: number
    total: number
  }
}

interface ShiftSalesByDish {
  periods: ShiftSalesByDishPeriod[]
  totals: {
    quantity: number
    paid: number
    outstanding: number
    total: number
  }
  reconciliation: {
    paid: number
    outstanding: number
    total: number
    cash: number
    mpesa: number
    collected: number
    difference: number
  }
}
```

- `paid` MUST equal existing `revenue.total`.
- `outstanding` MUST equal `payments.unpaid.total`.
- `collected` = `payments.cashTotal + payments.mpesaTotal`; `difference` = `paid - collected`.

## Aggregation Rules

- Source: the same `dayOrders` already fetched by `shiftId`.
- `activeOrders = !isVoid`; `paid = isPaid`; `outstanding = !isPaid`.
- Group key: `menuId + portionId + OrderItem.price` — keeps 1pc/2pc and any price change as separate rows.
- Unit price = stored `OrderItem.price` (portion-aware; already matches the order total).
- Add-ons per line = `Number(Starch.price ?? 0) + Number(Vegetable.price ?? 0)`, only when the stored relation is valid (`category` matches and `linkedMenuId !== menuId`), × `qty`. Free sides add 0. Portion price is already in the unit price — never add it again.
- Row total = `(unitPrice + addOnsPerUnit) × qty` = line total; split into `paid` / `outstanding` by order `isPaid`.
- Period = `Order.mealType`; return only periods with rows, ordered `BREAKFAST, LUNCH, DINNER, PACKAGE, BEVERAGE`.
- Round money to 2 decimals; quantities are numbers (not plate factors).

## UI

- `desktop/ui/pages/admin/ReportsII.tsx` — mirror Reports (shift type cards → date-range shift list → detail + Waiters Report), heading “Reports-II”. Reuse the existing `WaitersReportSection` by exporting it from `Reports.tsx` (no behavior change).
- `desktop/ui/components/reports/ShiftReportII.tsx` — copy of `ShiftReport` minus print/preview and minus Plate Movement; keep header, Revenue by Meal Period, Payment Reconciliation, Production, Drift; add `SalesByDish` and `StockHandoff`.
- `SalesByDish.tsx` — period pill tabs (only periods with sales), table with Dish, Qty, Unit Price, Add-ons, Paid, Outstanding, Total; expandable row lists selected sides; period totals + overall reconciliation strip (paid, outstanding, total, cash, M-Pesa, collected, difference).
- `StockHandoff.tsx` — two blocks (Unassigned Carry-Over In, Unassigned Carry-Forward Out) lifted from the old plate-movement card.
- No print/preview buttons in Reports-II this iteration.
- Add nav item `Reports-II` (`FileBarChart2`) after `Reports` in `AdminLayout.tsx`, roles `admin`/`manager`; route `/admin/reports-ii` in `App.tsx` with the same guard.
- `desktop/ui/types/electron.d.ts` — add the new interfaces and `salesByDish` to `ShiftReport`.

## Files to Change

- `backend/routes/dailyReport.ts` — extend `dayOrders` include with `Starch` / `Vegetable` / `Portion` (`id`, `name`, `price`, `category`, `linkedMenuId`); call `aggregateSalesByDish()`; append `salesByDish` to the response.
- `backend/salesByDish.ts` (new) — exported pure aggregation helper.
- `backend/tests/sales-by-dish.test.ts` (new) — pure aggregation tests.
- `desktop/ui/pages/admin/ReportsII.tsx` (new) — new page.
- `desktop/ui/pages/admin/Reports.tsx` — export `WaitersReportSection` only.
- `desktop/ui/components/reports/ShiftReportII.tsx` (new) — new detail view.
- `desktop/ui/components/reports/SalesByDish.tsx` (new) — new table/tabs.
- `desktop/ui/components/reports/StockHandoff.tsx` (new) — new card.
- `desktop/ui/components/admin/AdminLayout.tsx` — nav item.
- `desktop/ui/App.tsx` — route.
- `desktop/ui/types/electron.d.ts` — types.
- `desktop/ui/components/shift/ShiftCloseDialog.tsx` — replace `operationDay` filter with `liveShift.orders`; remove unused `operationDayStart`.
- No schema change; no electron/print changes.

## Validation

- `npx tsc -b`, `npm run build --prefix backend`, `npm run lint`.
- Backend tests against local/scratch DB only (vitest setup wipes tables).
- Live read-only production validation on DAY shift `f6e69ae6-b6df-44fe-a83f-fcabcd83d96a` (2026-11-06):
  - old Reports revenue = **124,560**
  - Reports-II paid = **124,560**, outstanding = **25,110**, total = **149,670**
  - cash = **31,830**, M-Pesa = **92,730**, collected = **124,560**, difference = **0.00**
  - period rows sum to the same; only periods with sales appear.
- Test 2026-11-05 DAY (117,550 / 18 voids) and NIGHT (17,780) for parity.
- Confirm the old Reports page rendering remains unchanged (plate movement/print untouched).
- Close dialog: night-shift orders after midnight are included (no `operationDay` drop).

## Deployment

- Backend changed → `npm run build --prefix backend` + `schtasks /run /tn pos-backend-restart` + `/health` check before calling it shipped (per AGENTS.md).
- Frontend change → `npm run build`, then `npm run build:web -- --server same-origin` for the browser live view. Installed Electron terminals need a new installer only if the UI is to be used there (no electron changes).
- No `db:sync` (no schema change).
