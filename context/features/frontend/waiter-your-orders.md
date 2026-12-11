# Waiter My Orders

## Platform

frontend + backend (small API additions)

## Goal

Waiters can see every order they generated, its payment status/mode and whether
it was voided, using the same order-card design as the cashier Orders page.

## Behaviour

- `WaiterHeader` gains a **My Orders** button beside the user name.
- Admin sidebar gains **My Orders** directly below **Waiter POS**
  (roles: waiter, cashier, admin, manager) at `/admin/waiter-orders`.
- Landing:
  - admin/manager → two cards: **My Orders** (own date table) and
    **Waiter Orders** (roster of active waiters sorted by generated order count).
  - plain waiter / cashier → own date table directly.
- Date table: one row per date + shift, newest first, today's row reads
  "Live Today". Columns: Date (weekday + date, e.g. "Wednesday, 09/12/2026"),
  Shift, Orders, Paid (paid / total), Paid Amount (KSH collected), Void.
  Clicking a row opens that day's full order list (both shifts).
- Day order list: cashier Orders tabs (ALL default, New Unpaid, M-Pesa, Cash,
  Partial, Void, Batch, Marked Unpaid with Cashier Marked / System Marked
  sub-tabs), same badges and counts. Columns: Order #, Meal, Payment (mode
  only — M-Pesa / Cash / M-Pesa + Cash), Cashier (who cleared it), Total,
  Status, Date, Details. Details dialog only — no pay/void/assign/print
  actions. The dialog hydrates the full order and lists the actual menu
  lines (name, qty, unit price, charged starch/vegetable, line total) that sum
  up to the order total.
- Live refresh on order.created/paid/voided/unpaid-ack/... events.

## Backend

- `GET /api/orders` accepts `userId` (validated UUID) in the shared filter and
  returns `paidBy` (the cashier who cleared the order).
- `GET /api/orders/waiter-summary?userId=` → per-shift rows
  `{ shiftId, shiftType, operationDay, total, paid, voided, paidAmount }`.
- `GET /api/orders/waiter-roster` → active waiter users with all-time generated
  order counts and the money those orders are worth, sorted desc then name.
- `PATCH /api/orders/:id/payment` accepts an optional `paidById` (validated
  UUID + existing user) and stores it on the order.
- `Order.paidById` (nullable uuid) — added to the schema; orders paid before it
  existed have no cashier and render as "—".

## Files

- `backend/routes/orders.ts`
- `desktop/electron/preload.cts`, `desktop/electron/ipc-handlers.ts`
- `desktop/ui/lib/api.ts`
- `desktop/ui/pages/admin/WaiterOrders.tsx` (new)
- `desktop/ui/App.tsx`, `desktop/ui/components/admin/AdminLayout.tsx`,
  `desktop/ui/pages/waiterPos/WaiterHeader.tsx`

## Notes

- Shift types are arbitrary configurable strings; render as-is.
- Backend has no auth middleware; role gating is client-side only (as today).
- Date boundaries use the shift's `operationDay` (Africa/Nairobi operation day).
