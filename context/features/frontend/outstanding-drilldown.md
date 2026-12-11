# Reports-II Outstanding Drill-Down

## Platform

frontend

## Problem

The Reports-II → Customers' Outstanding report listed every customer with a balance and
every system-marked (unassigned) waiter, but the rows were inert: clicking did nothing.

The drill-down itself already existed for the Cashier → Customer Debts card
(`desktop/ui/components/cashier/CustomerDebtDetail.tsx` → `CustomerOrderDetail` /
`WaiterOrderDetail`), and the backend already answered the drill-down query
(`GET /api/reports/outstanding?type=&date=&customerId=|waiterId=` → `orders[]`).

Reports-II has its own copy of the summary table
(`CustomersOutstandingDetail` in `desktop/ui/pages/admin/ReportsII.tsx`) that was never
given the `onRowClick` wiring, so the feature was simply missing on that screen.

## Goals

- Clicking a customer row in Reports-II → Customers' Outstanding opens that customer's
  pending orders (order #, time, meal type, waiter, cashier, amount) for the shift
- Clicking a system-marked waiter row opens that waiter's unassigned orders
- Both drill-downs reconcile with the balance shown in the summary row
- A Back button returns to the shift's outstanding summary

## Notes

- Reuses the Cashier drill-down components (`CustomerOrderDetail`, `WaiterOrderDetail`)
  and the existing `getCustomersOutstanding({ customerId | waiterId })` API helper —
  no backend change needed
- Rows get `cursor-pointer` + hover styling so clickability is visible
- Platform: frontend only (no schema, no backend routes)
