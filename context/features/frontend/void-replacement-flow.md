# Void Replacement Flow — red card, explicit link, correct receipt

## Platform

frontend + electron + backend

## Status

Complete

## Goals

- A manager voids an unpaid order in Cashier; the **original waiter** sees a red `VOID` card on the waiter POS.
- Tapping the card opens an **explicit picker** — the waiter chooses which void to replace. No order is ever auto-linked to "the oldest void".
- Placing the replacement writes `Order.voidedOrderId` **once**, links it to the void, and removes that void from the pending list.
- Only the waiter who placed the void may replace it, only on the serving shift, and only once.
- The customer receipt and the Cashier reprint print `** REPLACES ORDER #N **` so the remake is auditable.
- A void can never be paid; a paid order can never be voided.

## Background — root causes found

| # | Cause | Where |
|---|---|---|
| 1 | A plain order was auto-linked to `replacementTargetId ?? voidedOrders[0]?.id` — the oldest void — consuming the card and stamping the wrong "Replaces #". | `WaiterMenu.tsx` (place order / preview) |
| 2 | Pending voids were fetched only on provider mount; no live refresh and no polling, and the fetch failed silently. | `WaiterOrderContext.tsx` |
| 3 | Voids were filtered by calendar day, so a night shift crossing midnight lost its card. | `WaiterOrderContext.tsx` |
| 4 | The thermal receipt never printed the replacement line (HTML only). | `desktop/electron/receipt.ts` |
| 5 | `GET /orders` returned the whole table — no waiter/shift-scoped pending-void query. | `backend/routes/orders.ts` |
| 6 | No server guards: pay a void, void a paid order, replace another waiter's void, replace twice. | `backend/routes/orders.ts` |

## Decisions (operator-confirmed)

| Decision | Choice |
|---|---|
| Void semantics | Cancel the order and return its plates to the pool/stock. A replacement is an optional follow-up, not mandatory. |
| Who can replace | **Original waiter only** (`403` otherwise) |
| One-to-one | **DB-enforced** via `@@unique([voidedOrderId])`; Postgres treats NULLs as distinct so normal orders are unaffected |
| Card lifetime | Stays until replaced or the shift ends — no dismissal flag |
| Historical duplicates | Keep the **earliest** replacement link, null the rest (no orders deleted) |
| Receipt wording | `** REPLACES ORDER #N **` on both HTML and thermal paths |

## Implementation

### Backend — `backend/routes/orders.ts`

- **`GET /api/orders/pending-voids?userId=<uuid>`** (new, before `GET /`)
  - `400` for a malformed `userId`
  - resolves the serving shift with the shared `resolveCurrentShift()`; returns `[]` when no shift is open
  - returns only `shiftId = current shift`, `userId = waiter`, `isVoid = true`, `replacementOrders: { none: {} }`, with `OrderItem`, oldest first
  - not scoped by calendar day (fixes the midnight shift case)
- **`GET /api/orders`** — include `voidedOrder: { select: { id, orderNumber } }`
- **`POST /api/orders`** — optional `voidedOrderId`
  - valid UUID, exists and `isVoid` → else `400`
  - `isPaid` → `400` "Paid orders cannot be replaced"
  - different waiter → `403`
  - different serving shift → `400`
  - already replaced → `409`
  - Prisma `P2002` during create → `409` (unique-index backstop)
  - successful response includes `voidedOrder`
- **`PATCH /api/orders/:id/payment`** — `isVoid` → `400` "Voided orders cannot be paid"
- **`POST /api/orders/:id/void`** — `isPaid` → `400` "Paid orders cannot be voided"

### Schema — `backend/prisma/schema.prisma`

```prisma
voidedOrderId String? @db.Uuid
voidedOrder   Order?  @relation("VoidedFrom", fields: [voidedOrderId], references: [id])
replacementOrders Order[] @relation("VoidedFrom")

@@unique([voidedOrderId])
```

### Bridge / API layer

- `desktop/electron/ipc-handlers.ts` — `order:get-pending-voids`
- `desktop/electron/preload.cts` — `order.getPendingVoids(userId)`
- `desktop/ui/types/electron.d.ts` — `getPendingVoids`; `Order.voidedOrder?: { id, orderNumber } | null`
- `desktop/ui/lib/api.ts` — `getPendingVoids(userId)` Electron-first, `apiFetch` fallback

### Waiter POS

- `WaiterOrderContext.tsx`
  - `resolveReplacementVoid(voidedOrders, replacementTargetId)` — the only link resolver
  - `replacementTargetId` is persisted with the cart (`{ waiterId, items, replacementTargetId }`) so navigation/reload cannot lose it
  - `fetchPendingVoids` with request-id guard, `voidsLoaded`, `voidsError`
  - `useLiveRefresh(["order.voided","order.created","order.paid","shift.opened","shift.closed"])` plus a 15 s fallback poll
  - a target that is no longer pending is cleared inside the fetch response (not via a render effect)
- `WaiterMenu.tsx` — **auto-link fallback removed**; place-order and preview both resolve the target explicitly; receipt uses `order.voidedOrder?.orderNumber ?? replacesOrderNumber`
- `WaiterPOS.tsx` — red `VOID` card, `1 void needs replacement` / `N voids need replacement`, amber error banner with **Retry**
- `VoidOrdersDialog.tsx` — no default selection; the waiter must pick the void

### Receipts / Cashier

- `desktop/electron/receipt.ts` — thermal `plainTextLines` prints `** REPLACES ORDER #N **`
- `desktop/electron/receiptTemplate.ts` — HTML `stationBody` prints the same line
- `desktop/ui/pages/admin/Cashier.tsx` — reprint prefers `order.voidedOrder?.orderNumber`, falls back to the loaded orders
- `desktop/ui/lib/receipt.ts` — defaults `replacesOrderNumber` from `opts.replacesOrderNumber ?? order.voidedOrder?.orderNumber`

## Invariants

- A plain order must never link to a void (`resolveReplacementVoid` returns `undefined` without an explicit target).
- A void can be replaced once only — enforced by the API **and** `Order_voidedOrderId_key`.
- A void can never enter the paid/revenue path.
- Menu pricing is untouched: `(unit + charged starch + charged vegetable) × qty`.
- Historical orders are not deleted; only duplicate replacement links were nulled.

## Verification

- `npx tsc -b` — clean
- `npm run lint` — no new issues; the only error in a changed file is the pre-existing `@typescript-eslint/no-explicit-any` at `backend/routes/orders.ts:564` (identical in `restaurant-build`)
- Backend tests against **`eraevadb`** (operator instruction): **51/51 pass**, including new `backend/tests/void-replacement.test.ts` (14 tests)
- Frontend tests: **24/24 pass**, including new `desktop/ui/tests/void-replacement.test.ts` (4 tests)
- Test server: `PORT=3199 DATABASE_URL=.../eraevadb NODE_ENV=test ENABLE_SCHEDULER=false npx tsx index.ts`, `TEST_API_BASE=http://localhost:3199/api`
- **Note:** `backend/tests/` and `desktop/ui/tests/` are gitignored in this repo (`.gitignore:47-48`), so the new test files stay local and are not part of the merge.

## Data migration performed on `eraevadb`

- Pre-change dump: `/tmp/eraevadb-pre-void-tests.dump`
- Duplicate audit found 10 groups (2–3 replacements per void)
- Kept the earliest replacement per void, nulled **12** extra links; **204** linked replacements remain; zero duplicates
- `npx prisma db push --accept-data-loss` → `Order_voidedOrderId_key` created

> The test harness wipes fixture tables in `beforeEach`. The operator explicitly approved running it against `eraevadb` because the dev data can be re-pulled from production.

## Deployment

```bash
# on the restaurant server, as ops
git pull origin restaurant-build
npm run db:sync                # generate + push (schema has the new unique index)
npm run build --prefix backend
schtasks /run /tn pos-backend-restart
curl http://localhost:3001/health

# terminals (must be built on Windows — no wine on the Mac)
npm run build:win
# after any plain build, restore the browser bundle
npm run build:web -- --server same-origin
```

Before `db:sync` on production, run the duplicate audit; if it returns rows, apply the same keep-earliest/null-the-rest cleanup first or `db push` will fail.

## Handoff

- Branch: `feature/waiter/void-replacement-flow`
- Parent: `restaurant-build`
- Spec: `context/features/frontend/void-replacement-flow.md`
- Installed `.exe` terminals keep their own bundle — a fresh `npm run build:win` installer is required before waiters see the card/receipt changes.
