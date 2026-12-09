# Waiter Orders Feature Plan

## Overview
Add a "Waiter Orders" link in the Admin sidebar (below "Waiter POS") that navigates to `/waiter/orders` — a page where users with the **waiter role** can view their orders and voided orders with date-based filtering and drill-down detail views.

---

## Navigation
**AdminLayout.tsx** - Add to `allNavItems` array:
```typescript
{ label: "Waiter POS", path: "/waiter", icon: ClipboardList, roles: ["waiter", "admin", "manager"] },
{ label: "Waiter Orders", path: "/waiter/orders", icon: ClipboardList, roles: ["waiter", "admin", "manager"] },
```
- Single new link below "Waiter POS"
- Roles: `["waiter", "admin", "manager"]` (users with waiter role)

---

## Routing
**App.tsx** - Add route under WaiterLayout:
```tsx
<Route path="orders" element={<WaiterOrders />} />
```

---

## Backend API (`backend/routes/orders.ts`)

### 1. GET /api/orders/my-dates?from=YYYY-MM-DD&to=YYYY-MM-DD
Returns per-operation-date summary for authenticated user (aggregated across shifts):
```typescript
interface MyDateSummary {
  date: string;                    // YYYY-MM-DD (operationDay)
  shiftType: string;               // "DAY" | "NIGHT" | "DAY/NIGHT" if multiple
  totalOrders: number;
  unpaidOrders: number;            // !isPaid && !unpaidAcknowledged
  systemMarkedOrders: number;      // unpaidAcknowledged && !customerId
  totalAmount: number;
}
```

### 2. GET /api/orders/my-voided-dates?from=YYYY-MM-DD&to=YYYY-MM-DD
Returns per-operation-date voided summary:
```typescript
interface MyVoidedDateSummary {
  date: string;
  shiftType: string;
  voidedOrders: number;
  totalAmount: number;
}
```

### 3. GET /api/orders/my-detail?operationDay=YYYY-MM-DD
Returns detailed orders for a specific date (all shifts):
```typescript
interface MyOrderDetail {
  orders: Order[];                 // non-void with OrderItem, Customer, shift
  voidedOrders: Order[];           // voided with voidReason, mealType, shift
  summary: {
    totalAmount: number;
    unpaidAmount: number;
    position: number;              // rank among all waiters for this date
  };
}
```

---

## Frontend Types (`desktop/ui/types/electron.d.ts`)
```typescript
interface MyDateSummary { ... }
interface MyVoidedDateSummary { ... }
interface MyOrderDetail { ... }
```

---

## Frontend API (`desktop/ui/lib/api.ts`)
```typescript
export async function getMyOrderDates(from?: string, to?: string): Promise<MyDateSummary[]>
export async function getMyVoidedDates(from?: string, to?: string): Promise<MyVoidedDateSummary[]>
export async function getMyOrderDetail(operationDay: string): Promise<MyOrderDetail>
```

---

## Components (`desktop/ui/components/waiterPos/`)

| Component | Purpose |
|-----------|---------|
| `DateRangePicker.tsx` | Reusable date range selector (last 7 days default) |
| `DateCard.tsx` | Date row card for entry tables (like ShiftEntryCard) |
| `WaiterOrdersEntry.tsx` | Entry view with two cards: "Your Orders" + "Your Voided Orders" |
| `WaiterOrdersDetail.tsx` | Orders detail for selected date |
| `WaiterVoidedDetail.tsx` | Voided orders detail for selected date |
| `WaiterOrderDetailDialog.tsx` | Order items modal |
| `WaiterOrdersEmpty.tsx` | Shared empty state: "You do not have any orders placed today" |

---

## Page (`desktop/ui/pages/waiterPos/WaiterOrders.tsx`)

### State
```typescript
type View = 'entry' | 'orders-detail' | 'voided-detail';

const [view, setView] = useState<View>('entry');
const [orderDateRange, setOrderDateRange] = useState({ from: last7Days, to: today });
const [voidedDateRange, setVoidedDateRange] = useState({ from: last7Days, to: today });
const [selectedOrderDate, setSelectedOrderDate] = useState<string | null>(null);
const [selectedVoidedDate, setSelectedVoidedDate] = useState<string | null>(null);
```

### View Flow
```
Entry View (two cards with date pickers)
  ├─ Your Orders → click date → Orders Detail View
  │                    └─ click "Details" → Order Detail Dialog
  └─ Your Voided Orders → click date → Voided Detail View
                               └─ click "Details" → Order Detail Dialog
```

---

## Entry View — `WaiterOrdersEntry.tsx`

### Card 1: "Your Orders"
- Top: DateRangePicker (last 7 days default)
- DataTable columns: **Date** \| **Total Orders** \| **Unpaid Orders** \| **System Marked**
- One row per operation date (aggregated across shifts)
- Row click → navigate to detail view for that date
- Empty: `WaiterOrdersEmpty`

### Card 2: "Your Voided Orders"
- Top: DateRangePicker (last 7 days default)
- DataTable columns: **Date** \| **Voided Orders** \| **Amount**
- One row per operation date
- Row click → voided detail view for that date
- Empty: `WaiterOrdersEmpty`

---

## Orders Detail View — `WaiterOrdersDetail.tsx`

### Top Summary Cards (3)
| Total Sales Amount | Remaining Unpaid | Position (Rank) |
|-------------------|------------------|-----------------|
| KSH 125,000 | KSH 15,000 | #3 of 12 |

### Orders Table (DataTable)
| Order # | Time | Meal Type | Cashier / Status | Amount | Shift | Actions |
|---------|------|-----------|------------------|--------|-------|---------|
| 22070 | 12:34 PM | LUNCH | Jane (Cashier) | KSH 500 | DAY | Details |
| 22071 | 12:45 PM | LUNCH | System Marked | KSH 300 | NIGHT | Details |

- **Shift column**: Shows shift type (DAY/NIGHT) for each order
- **Cashier/Status**: 
  - Paid → cashier name
  - Unpaid + unpaidAcknowledged + no customer → "System Marked"
  - Unpaid + not acknowledged → "Unpaid"
- **Actions**: "Details" button → `WaiterOrderDetailDialog`
- No checkbox column

---

## Voided Detail View — `WaiterVoidedDetail.tsx`

### Table (DataTable)
| Order # | Time | Meal Type | Shift | Void Reason | Details |

---

## Order Detail Dialog — `WaiterOrderDetailDialog.tsx`

Shows all `OrderItem`s:
- Dish name × quantity × unit price
- Starch/Vegetable: charged = `+ KSH X`, free = `FREE`
- Line total = (unit + accompaniments) × qty
- Order totals: Items + Tax + Shipping = Total
- Payment info: method, status, paidAt

---

## Key Decisions

| Decision | Detail |
|----------|--------|
| Date range default | Last 7 days (like Cashier dashboard) |
| Position scope | Rank among all waiters for the **selected date** |
| Void detail pattern | Same as "Your Orders": date picker → date list → click date → voided list |
| Shift type in date cards | **One card per date** (aggregated). Shift shown as column in detail table. |
| Authentication | Endpoints use `req.user.id` (no userId param) |
| Empty state text | "You do not have any orders placed today" |

---

## Implementation Order

| Phase | Tasks |
|-------|-------|
| **1. Backend** | Add 3 endpoints to `orders.ts` with date-aggregation and position ranking |
| **2. Types/API** | Types in `electron.d.ts`, functions in `api.ts` |
| **3. Navigation** | Add "Waiter Orders" nav item in `AdminLayout.tsx` |
| **4. Routing** | Add `/waiter/orders` route in `App.tsx` |
| **5. Components** | Create 7 components in `components/waiterPos/` |
| **6. Page** | Create `WaiterOrders.tsx` in `pages/waiterPos/` |
| **7. Verify** | `npm run lint`, `npm run build`, manual test |

---

## File Structure
```
desktop/ui/
├── pages/waiterPos/
│   └── WaiterOrders.tsx
├── components/waiterPos/
│   ├── DateRangePicker.tsx
│   ├── DateCard.tsx
│   ├── WaiterOrdersEntry.tsx
│   ├── WaiterOrdersDetail.tsx
│   ├── WaiterVoidedDetail.tsx
│   ├── WaiterOrderDetailDialog.tsx
│   └── WaiterOrdersEmpty.tsx
```

---

*Created: 2026-12-09*
*Status: Ready for implementation*