# Pancake Eggs Sourced from Keyed Eggs Pool

## Problem
Eggs are a KEYED supply (`StockSupply.keyedStock`) shared by all egg menu items; waiter orders deduct the keyed pool (`backend/pools.ts`). Pancake eggs must be a separate cookable stock supply derived from the Eggs keyed pool, cooked in kitchen to produce pancake menu items, and never manually deducted from Eggs.

## Confirmed behavior
- `Eggs` = KEYED parent/source of truth (`keyedStock` = shared remainder). Other egg menu items remain linked to Eggs and keep shared keyed deduction.
- `Pancake Eggs` = separate supply record (ALLOCATED/SHARED, `isMenuStock=true`, `platesPerUnit` set), linked to Pancake menu only (not Eggs). Pancake is produced by cooking (`cookingRecords`) and sold from cooked production.
- Defining/allocating Pancake Eggs reserves `N` (pieces) from Eggs atomically: `delta = N - currentAlloc`. `delta>0` => deduct from `Eggs.keyedStock` (block if `delta > eggs.keyedStock`); `delta<0` => return delta to `Eggs.keyedStock`. No manual deduction. Reservation fixed unless explicitly changed; increasing Eggs total grows shared remainder only.
- Cap invariant: Pancake Eggs allocation never exceeds available Eggs keyed pool; server enforces (never negative keyedStock).
- Request creation for Pancake Eggs does NOT deduct Eggs pool. Deduction happens on procurement approval only; approval blocked if pool insufficient.

## Implementation

1. **Schema (`backend/prisma/schema.prisma`)**
   - `StockSupply`: add `sourceSupplyId String? @db.Uuid` self-relation (`sourceSupply` / `sourcedChildren`) and `sourcedStock Decimal @default(0) @db.Decimal(12,2)` (sourced balance for child supplies). Migration + prisma generate. Update TS types (`desktop/ui/types/electron.d.ts`, API types).

2. **Backend allocation (atomic)**
   - Add `POST /api/stock-supplies/:id/source-allocation` (or equivalent) `{ amount, reason?, userId? }`.
   - Tx: load child+parent; require parent `sellingMode=KEYED` and `child.sourceSupplyId==parent.id`; compute delta vs `child.sourcedStock`; if delta>0 require `parent.keyedStock >= delta` else 409 `{error,max}`; update `parent.keyedStock -=/+ delta`, `child.sourcedStock +=/- delta`; create `StockAdjustment` on parent (delta/before/after/reason "Allocated to <child>"). Emit `pool.updated`.
   - Serialize `sourceSupplyId/sourceSupplyName/sourcedStock/keyedStock` in stock-supply responses (`backend/routes/items.ts`).

3. **Procurement UI — entry point 1 (define Pancake Eggs)**
   - Store/stock-supply add-edit (`desktop/ui/pages/Store.tsx`, `desktop/ui/components/admin/StockSupplyEditDialog.tsx`): allow setting source supply (KEYED supplies only) for a menu stock item.
   - New `SourceAllocationModal` (shadcn Dialog, pattern like `AssignmentModal`): shows Eggs pool (available), current Pancake Eggs allocation, input/adjust for new value, preview after-save remainder; max-capped; save calls source-allocation endpoint. Open when defining/editing sourced Pancake Eggs value.

4. **Kitchen request / procurement approval — entry point 2**
   - `backend/routes/stockRequests.ts` POST: for items whose supply has `sourceSupplyId`, skip `currentStock` availability check and skip `currentStock` decrement on create (no Eggs pool deduction).
   - Fulfill/approve (`PUT /:id/fulfill`, `FulfillRequest.tsx`, `FulfillItemDialog.tsx`): for sourced-supply items, show allocation modal/confirmation with Eggs pool + max; on submit tx deduct `parent.keyedStock` by approved qty (block 409 if insufficient), increment `child.sourcedStock`, write `StockAdjustment`, then record fulfillment. Non-sourced items unchanged.
   - `RequestStockForm.tsx`: when selected supply is sourced, show "sourced from Eggs (pool X)" and use modal to pick requested amount (no deduction).

5. **Kitchen inventory / cooking**
   - `backend/routes/kitchenInventory.ts`: for sourced supply, available raw = `sourcedStock - totalCooked - totalReturned` (not fulfillment/currentStock path).
   - `backend/routes/cookingRecords.ts`: validate cook qty against sourced-aware available inventory; cooking consumes sourced allocation via cooked totals (no keyed-pool touch). Existing non-sourced logic unchanged.
   - `backend/pools.ts` unchanged for Eggs keyed sharing; Pancake menu continues using cooked batch pool.

6. **Verify**
   - Eggs=50 keyed; allocate Pancake Eggs=8 => Eggs 42, Pancake Eggs 8. Cook 3 => 5 left. Other egg menus see only 42. Over-allocate blocked. Request create no deduction; approval deducts/blocks correctly. `npm run lint` / typecheck (touched packages).
