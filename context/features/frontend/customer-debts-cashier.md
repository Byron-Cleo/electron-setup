# Customer Debts Card in Cashier Section

## Feature Overview

Add a "Customer Debts" card to the Cashier section that mirrors the Reports-II Customers' Outstanding Report structure, enabling cashiers to view and collect outstanding payments from customers and handle system-marked (waiter) unpaid orders.

---

## Platform
`frontend` — React/TypeScript components in `desktop/ui/`

---

## Goals

1. **Customer Debts card** on Cashier dashboard with "Customer Debts" title
2. **Day/Night shift cards** showing outstanding orders grouped by shift (mirroring Reports-II structure)
3. **Customer debt detail view** — click a customer → shows all unpaid orders (oldest first) with per-order payment
4. **System-marked (waiter) debt view** — click "System Marked" → shows waiter's orders with pay/void actions
5. **Payment integration** — individual and batch payments (cash, M-Pesa, partial) using existing Cashier payment flow
6. **Cashier name display** — show which cashier marked each order as unpaid
6. **Void integration** — follow existing void flow for system-marked orders
7. **Live refresh** — auto-update when orders are paid/voided/marked

---

## Detailed Plan

### 1. New Component: `CustomerDebts.tsx` (`desktop/ui/components/cashier/CustomerDebts.tsx`)

**Main view structure** (mirroring `ShiftReportII.tsx` summary tiles + day/night cards):

```
<CustomerDebts>
  ├── Dashboard summary tiles (4 cards):
  │   ├── Total Outstanding (amber)
  │   ├── Customers with Debt
  │   ├── Unpaid Orders Count
  │   └── System Marked Orders Count
  │
  ├── Day Shift Card (if DAY shift has data):
  │   ├── Header: "Day Shift" + status badge (Live/Awaiting/Closed)
  │   ├── "Customer Assigned" section:
  │   │   ├── Customer 1: {name} — {orders} orders — {outstanding}
  │   │   ├── Customer 2: ...
  │   │   └── Click customer → CustomerDebtDetail view
  │   └── "System Marked" subsection:
  │       ├── Waiter 1: {name} — {orders} orders — {outstanding}
  │       └── Click waiter → WaiterDebtDetail view
  │
  ├── Night Shift Card (same structure):
  │   └── ...
  │
  └── (Empty state if no data: "No outstanding orders")
```

**Data source**: `getCustomersOutstanding({ type: "DAY" | "NIGHT", date })` for each shift type

---

### 2. Sub-Component: `CustomerDebtDetail.tsx`

**Trigger**: Click a customer row in shift card

**View structure**:
```
<CustomerDebtDetail>
  ├── Header: "Unpaid Orders — {customerName}" + Back button
  ├── Summary: {orderCount} orders — KSH {totalOutstanding}
  ├── Order list (sorted by createdAt ASC — oldest first):
  │   ├── Order #123 — 2026-12-05 14:30 — Breakfast — KSH 450
  │   │   └─ Marked by: {cashierName}
  │   │   └─ [Pay] button → PaymentMethodDialog
  │   ├── Order #124 — 2026-12-05 15:15 — Lunch — KSH 320
  │   │   └─ Marked by: {cashierName}
  │   │   └─ [Pay] button
  │   └── ...
  │
  └── Batch payment bar (when >1 order selected):
      └─ [Batch Pay] → opens batch payment dialog
```

**Order data per row**:
- Order number
- Created date/time
- Meal type
- Total price
- **Cashier name** who marked unpaid (from `unpaidAcknowledgedBy` → user lookup)
- Pay button per order

---

### 3. Sub-Component: `WaiterDebtDetail.tsx`

**Trigger**: Click "System Marked" waiter row in shift card

**View structure**:
```
<WaiterDebtDetail>
  ├── Header: "System Marked Orders — {waiterName}" + Back button
  ├── Summary: {orderCount} orders — KSH {totalOutstanding}
  ├── Order list (sorted by createdAt ASC):
  │   ├── Order #200 — 2026-12-05 10:00 — Dinner — KSH 680
  │   │   └─ [Pay] button → PaymentMethodDialog
  │   │   └─ [Void] button → Void confirmation
  │   └── ...
  │
  └── Batch payment bar (optional)
```

---

### 4. Payment Integration

**Reuse existing Cashier payment infrastructure**:

| Component | Location | Purpose |
|-----------|----------|---------|
| `PartialSplitFields` | `Cashier.tsx:167` | Cash/M-Pesa/Partial split input |
| `validateSplit` | `lib/payment.ts` | Validates split amounts match total |
| `allocateBatchSplit` | `lib/payment.ts` | Distributes batch payment across orders |
| `updateOrderPayment` | `lib/api.ts` | POST /api/orders/:id/payment |

**Flow**:
1. User clicks [Pay] on order → opens `PaymentMethodDialog`
2. Dialog shows: Cash | M-Pesa | Partial (split) radio group
3. If Partial → shows `PartialSplitFields` with live validation
4. Submit → calls `updateOrderPayment(orderId, method, mpesaAmount, cashAmount)`
5. On success → refresh data via live events

**Batch payment**:
- Checkbox on each order row → multi-select
- Bottom bar shows: "{n} selected — KSH {sum}"
- [Batch Pay] → same dialog, applies `allocateBatchSplit()` across selected orders

---

### 5. Void Integration (System Marked Orders Only)

**Reuse existing void flow** from `Cashier.tsx`:
- `voidOrder(orderId)` → DELETE /api/orders/:id
- Only enabled for system-marked orders (no customer assigned)
- Confirmation dialog before void

---

### 6. Cashier Name Display

**Source**: Order field `unpaidAcknowledgedById` → resolve via user lookup

**Implementation**:
- Pass `roleByUserId` map (from `useUserRoles()` hook) to detail views
- Display: "Marked by: {cashierName}" under each order
- If null → "Marked by: SYSTEM" (auto-close)

---

### 7. Data Fetching & Live Refresh

**API calls**:
```typescript
// Per shift type
const dayReport = await getCustomersOutstanding({ type: "DAY", date: operationDay })
const nightReport = await getCustomersOutstanding({ type: "NIGHT", date: operationDay })
```

**Live refresh events** (from Reports-II pattern):
```typescript
useLiveRefresh(
  ["order.created", "order.paid", "order.voided", "order.unpaid-ack", "order.unpaid-ack-undo", "order.customer-assigned", "order.customer-unassigned"],
  () => setRefreshTick(n => n + 1)
)
```

---

### 8. UI/Styling Conventions

| Element | Pattern |
|---------|---------|
| Cards | `Card`, `CardHeader`, `CardContent`, `CardTitle` from `@/components/ui/card` |
| Buttons | `Button` from `@/components/ui/button` (variants: default, outline, destructive) |
| Badges | `span` with `inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold` |
| Colors | M-Pesa=green, Cash=orange, Partial=brown, Outstanding=amber, System=red |
| Money | `money(amount)` helper → `KSH 1,234.56` |
| Icons | `lucide-react` (Wallet, CreditCard, Banknote, AlertCircle, etc.) |
| Tables | `DataTable` from `@/components/ui/data-table` |

---

### 9. Files to Create/Modify

| File | Action | Description |
|------|--------|-------------|
| `desktop/ui/components/cashier/CustomerDebts.tsx` | **Create** | Main component with day/night shift cards |
| `desktop/ui/components/cashier/CustomerDebtDetail.tsx` | **Create** | Customer debt detail view |
| `desktop/ui/components/cashier/WaiterDebtDetail.tsx` | **Create** | Waiter (system marked) debt detail view |
| `desktop/ui/components/cashier/PaymentMethodDialog.tsx` | **Create** | Reusable payment method selection dialog |
| `desktop/ui/pages/admin/Cashier.tsx` | **Modify** | Add CustomerDebts to dashboard views, wire navigation |
| `desktop/ui/lib/api.ts` | **Verify** | `getCustomersOutstanding` already exists |
| `desktop/ui/types/electron.d.ts` | **Verify** | Types already exist: `CustomerOutstandingRow`, `CustomersOutstandingReport` |

---

### 10. Branch & Workflow

**Branch**: `feature/cashier/customer-debts`

**Commands**:
```bash
# Development
npm run dev:backend   # Terminal 1 (port 3111)
npm run dev           # Terminal 2 (React + Electron)

# Build verification
npm run lint
npm run build --prefix backend
npm run build
```

---

### 11. Acceptance Criteria

- [ ] Customer Debts card appears on Cashier dashboard
- [ ] Day/Night shift cards show correct outstanding data
- [ ] Click customer → shows all unpaid orders with pay buttons
- [ ] Click system marked → shows waiter orders with pay/void
- [ ] Pay button opens payment dialog (cash/mpesa/partial)
- [ ] Batch payment works for multiple selected orders
- [ ] Cashier name displayed on each order
- [ ] Live refresh updates UI when orders paid/voided
- [ ] Back navigation works (detail → main card)
- [ ] Build passes: `npm run lint`, `npm run build`, backend `tsc`

---

### 12. Risks & Mitigations

| Risk | Mitigation |
|------|------------|
| Payment dialog duplication | Extract `PaymentMethodDialog` as shared component |
| Live refresh conflicts | Use same event list as Reports-II (`order.*` events) |
| Cashier name resolution | Reuse `useUserRoles()` hook from Cashier.tsx |
| Empty states | Handle null/empty data gracefully in all views |

---

### 13. Future Enhancements (Not in Scope)

- Print receipt for paid debt orders
- Customer debt history / statement view
- Partial payment per order (pay portion now, rest later)
- Debt aging report (30/60/90 days)