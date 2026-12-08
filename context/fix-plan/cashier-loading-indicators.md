# Implementation Plan: Cashier Section Loading Indicators + Pagination

## Overview
Add consistent, well-positioned loading indicators across all 7 cashier views to improve perceived performance and eliminate "what's happening?" uncertainty. Additionally, implement **100-record batch-limited pagination** for faster initial loads with "Load more" capability beyond 100 records.

---

## Components Requiring Changes

| # | Component | File Location | Current State | Changes Needed |
|---|-----------|---------------|---------------|----------------|
| 1 | **DashboardView** | `Cashier.tsx:422-585` | Has loading state + skeleton cards | ✅ Already implemented |
| 2 | **OrdersEntryView** | `Cashier.tsx:691-798` | Has loading state + "Loading shifts…" | ✅ Already implemented |
| 3 | **PaymentEntryView** | `Cashier.tsx:1812-1918` | Has loading state + "Loading shifts…" | ✅ Already implemented |
| 4 | **VoidEntryView** | `Cashier.tsx:1397-1484` | Has loading state + "Loading shifts…" | ✅ Already implemented |
| 5 | **OrdersView** | `Cashier.tsx:800-1395` | Has loading state + "Loading Orders" | ✅ Already implemented; add 100-record pagination |
| 6 | **PaymentView** | `Cashier.tsx:1920-2789` | Has loading state + "Loading Payments" | ✅ Already implemented; add 100-record pagination |
| 7 | **VoidView** | `Cashier.tsx:1486-1810` | Has loading state + "Loading Voids" | ✅ Already implemented; add 100-record pagination |
| 8 | **CurrentShiftIndicator** | `components/shared/CurrentShiftIndicator.tsx` | Has 300ms delayed spinner | ✅ Already implemented |

---

## Design Specifications

### Spinner Component (Reusable) - Already Implemented
```tsx
function LoadingSpinner({
  size = "md",
  text,
  className,
}: {
  size?: "sm" | "md" | "lg"
  text?: string
  className?: string
}) {
  const sizeClass = size === "sm" ? "h-4 w-4" : size === "lg" ? "h-8 w-8" : "h-6 w-6"
  return (
    <div className={cn("flex flex-col items-center justify-center gap-2 py-4", className)}>
      <Loader2 className={cn("animate-spin text-admin-muted", sizeClass)} />
      {text && <p className="text-sm text-admin-muted">{text}</p>}
    </div>
  )
}
```

### Skeleton Card Pattern (DashboardView) - Already Implemented
```tsx
function StatCardSkeleton({ label }: { label: string }) {
  return (
    <Card className="p-6">
      <div className="flex min-h-[88px] items-center justify-center">
        <LoadingSpinner size="md" text={`Loading ${label}...`} className="py-0" />
      </div>
    </Card>
  )
}
```

### 100-Record Batch-Limited Pagination (NEW)

#### API Changes (`desktop/ui/lib/api.ts`)

Add `limit` and `offset` parameters to order/shift query functions:

```tsx
// In getOrders, listShifts, getCurrentShift, etc.
export async function getOrders(
  filter?: { shiftId?: string; createdAt?: string; limit?: number; offset?: number }
): Promise<Order[]> {
  const query = new URLSearchParams()
  if (filter?.shiftId) query.append('shiftId', filter.shiftId)
  if (filter?.createdAt) query.append('createdAt', filter.createdAt)
  if (filter?.limit) query.append('limit', String(filter.limit))
  if (filter?.offset) query.append('offset', String(filter.offset))
  return apiFetch(`/orders?${query.toString()}`)
}
```

#### Backend Route Changes (`backend/routes/orders.ts`)

```ts
router.get('/', async (req, res) => {
  const limit = Number(req.query.limit) || 100
  const offset = Number(req.query.offset) || 0
  const shiftId = req.query.shiftId as string | undefined
  const where = shiftId ? { shiftId, isVoid: false } : { isVoid: false }
  const orders = await prisma.order.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: limit,
    skip: offset,
    include: { ... }
  })
  const total = await prisma.order.count({ where })
  res.json({ orders, total })
})
```

#### Frontend State Pattern (Cashier.tsx)

```tsx
const [orders, setOrders] = useState<Order[]>([])
const [loadedCount, setLoadedCount] = useState(0)  // tracks how many records fetched
const [hasMore, setHasMore] = useState(true)
const PAGE_SIZE = 20

// Initial load: first 20
useEffect(() => {
  getOrders({ shiftId, limit: PAGE_SIZE, offset: 0 }).then(setOrders)
}, [shiftId])

// "Load more" click handler
function handleLoadMore() {
  const nextOffset = loadedCount
  getOrders({ shiftId, limit: PAGE_SIZE, offset: nextOffset })
    .then(newOrders => {
      setOrders(prev => [...prev, ...newOrders])
      setLoadedCount(prev => prev + PAGE_SIZE)
      if (newOrders.length < PAGE_SIZE) setHasMore(false)
    })
}

// In render:
{orders.slice(0, loadedCount + PAGE_SIZE).map(...)}
{hasMore && <button onClick={handleLoadMore}>Load next 20 of 100...</button>}
// After 100 loaded (loadedCount >= 100), still allow loading more:
{loadedCount >= 100 && <button onClick={handleLoadMore}>Load next 20 (past 100)...</button>}
```

#### Pagination Milestone Behaviour

| Clicks | `loadedCount` | Records Fetched | Behaviour |
|--------|--------------|-----------------|-----------|
| 0 (mount) | 0 | First 20 (offset=0) | Rendered instantly |
| 1 | 20 | Next 20 (offset=20) | Shown |
| 2 | 40 | Next 20 (offset=40) | Shown |
| 3 | 60 | Next 20 (offset=60) | Shown |
| 4 | 80 | Next 20 (offset=80) | Shown |
| 5 | 100 | Next 20 (offset=100) | **Milestone** – optional note "100 loaded" |
| 5+ | 120+ | Still fetch next 20 (offset=120, 140, …) | **No cap** – user can continue |

---

## Positioning Guidelines

| Location | Position Strategy |
|----------|-------------------|
| **Dashboard stat cards** | Each card shows its own skeleton — maintains grid layout, no layout shift |
| **Entry views (shift cards)** | Centered in `ShiftEntryRow` — spinner sits in horizontal scroll area, perfectly centered |
| **View pages (Orders/Payment/Void)** | Centered above table, replacing current text — `flex items-center justify-center py-8` on full width |
| **CurrentShiftIndicator** | Inline with shift badge, right-aligned — minimal, non-intrusive |

---

## Implementation Order

### Phase 1: Core Loading Infrastructure (Cashier.tsx) - ✅ DONE
1. Add `Loader2` import
2. Create `LoadingSpinner` component (local to file)
3. Create `StatCardSkeleton` component (local to file)

### Phase 2: DashboardView - ✅ DONE
1. Add `const [loading, setLoading] = useState(true)`
2. Set `loading = false` after data fetch in both `useEffect` and `refreshCounts`
3. Conditional render: `loading ? <><StatCardSkeleton /><StatCardSkeleton /><StatCardSkeleton /></> : <real cards />`

### Phase 3: Entry Views (3 components) - ✅ DONE
For each of OrdersEntryView, PaymentEntryView, VoidEntryView:
1. Add `const [loading, setLoading] = useState(true)`
2. Set `loading = false` in `useEffect` after all fetches complete
3. Wrap `ShiftEntryRow` in conditional with centered spinner

### Phase 4: View Pages (3 components) - ✅ DONE
For each of OrdersView, PaymentView, VoidView:
1. Locate existing loading text: `{loading && <p className="text-sm text-admin-muted">Loading orders...</p>}`
2. Replace with centered `LoadingSpinner` with specific text

### Phase 5: CurrentShiftIndicator - ✅ DONE
1. Added delayed spinner (shows only if fetch > 300ms)

### Phase 6: 100-Record Batch-Limited Pagination (NEW)
1. **Backend**: Add `limit`/`offset` to order list route in `backend/routes/orders.ts`
2. **API Layer**: Update `getOrders()` in `desktop/ui/lib/api.ts` to accept `limit`/`offset`
3. **Frontend OrdersView**: Add `loadedCount` state, "Load more" button, milestone at 100
4. **Frontend PaymentView**: Same pagination pattern for unpaid orders
5. **Frontend VoidView**: Same pagination pattern for voidable orders
6. **DB Index**: Ensure `(shiftId, createdAt DESC)` exists for fast 20-row fetches

### Phase 7: Verification
1. Run `npm run lint` — ensure no TypeScript/ESLint errors
2. Run `npm run build` — ensure production build succeeds
3. Run Playwright tests to visually verify all 7 loading states + pagination

---

## Playwright Test Plan

Create test file: `tests/cashier-loading.spec.ts`

```typescript
import { test, expect } from '@playwright/test'

test.describe('Cashier Loading Indicators + Pagination', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/admin/cashier')
    await page.waitForLoadState('networkidle')
  })

  test('DashboardView shows skeleton cards while loading', async ({ page }) => {
    await page.route('**/api/orders', async route => {
      await new Promise(r => setTimeout(r, 1000))
      route.continue()
    })
    await page.route('**/api/shifts', async route => {
      await new Promise(r => setTimeout(r, 1000))
      route.continue()
    })
    await page.reload()
    const skeletons = page.locator('.animate-pulse:has(.bg-gray-200)')
    await expect(skeletons).toHaveCount(3)
  })

  test('OrdersEntryView shows "Loading shifts…" spinner', async ({ page }) => {
    await page.route('**/api/shift-config', async route => {
      await new Promise(r => setTimeout(r, 1000))
      route.continue()
    })
    await page.route('**/api/shifts', async route => {
      await new Promise(r => setTimeout(r, 1000))
      route.continue()
    })
    await page.click('text=Orders')
    await expect(page.locator('text=Loading shifts…')).toBeVisible()
    await expect(page.locator('.animate-spin')).toBeVisible()
  })

  test('OrdersView shows "Loading Orders" spinner', async ({ page }) => {
    await page.route('**/api/orders', async route => {
      await new Promise(r => setTimeout(r, 1000))
      route.continue()
    })
    await page.route('**/api/shifts', async route => {
      await new Promise(r => setTimeout(r, 1000))
      route.continue()
    })
    await page.click('text=Orders')
    await page.click('[role="button"]:has-text("DAY Shift Orders")')
    await expect(page.locator('text=Loading Orders')).toBeVisible()
    await expect(page.locator('.animate-spin')).toBeVisible()
  })

  test('OrdersView pagination loads 20 records per click', async ({ page }) => {
    // Navigate to OrdersView
    await page.click('text=Orders')
    await page.click('[role="button"]:has-text("DAY Shift Orders")')
    await page.waitForLoadState('networkidle')
    
    // Count initial rows (should be 20)
    let rows = page.locator('tbody tr')
    await expect(rows).toHaveCount(20)
    
    // Click "Load more"
    await page.click('button:has-text("Load next 20")')
    await page.waitForLoadState('networkidle')
    
    // Should have 40 rows now
    rows = page.locator('tbody tr')
    await expect(rows).toHaveCount(40)
  })

  test('PaymentView pagination works', async ({ page }) => {
    // Similar test for PaymentView
  })

  test('VoidView pagination works', async ({ page }) => {
    // Similar test for VoidView
  })

  test('CurrentShiftIndicator shows delayed spinner', async ({ page }) => {
    await page.route('**/api/shifts/current', async route => {
      await new Promise(r => setTimeout(r, 500))
      route.continue()
    })
    await page.reload()
    await expect(page.locator('text=Checking current shift…')).toBeVisible()
  })
})
```

---

## Files to Modify

1. **`desktop/ui/pages/admin/Cashier.tsx`** — Add pagination state + "Load more" buttons to OrdersView, PaymentView, VoidView
2. **`desktop/ui/lib/api.ts`** — Update `getOrders()` to accept `limit`/`offset`
3. **`backend/routes/orders.ts`** — Add `limit`/`offset` query params to order list endpoint
4. **`desktop/ui/components/shared/CurrentShiftIndicator.tsx`** — Already done
5. **`tests/cashier-loading.spec.ts`** — New test file

---

## Success Criteria

- [x] All 7 views show loading indicator on initial data fetch
- [x] Spinners are centered and clearly visible (no layout shift)
- [x] Text is specific: "Loading shifts…", "Loading Orders", "Loading Payments", "Loading Voids"
- [x] Dashboard uses skeleton cards (animate-pulse) maintaining grid structure
- [x] Entry views center spinner in horizontal scroll container
- [x] View pages center spinner above table with specific text
- [ ] OrdersView implements 100-record batch pagination (20 per click, no cap after 100)
- [ ] PaymentView implements 100-record batch pagination
- [ ] VoidView implements 100-record batch pagination
- [ ] `npm run lint` passes with 0 errors
- [ ] `npm run build` passes
- [ ] Playwright tests pass for all 7 loading states + pagination

---

## Questions for Review

1. **Dashboard skeleton timing**: Should skeletons show immediately, or only if fetch > 200ms? (Immediate is simpler and matches current pattern in other views)

2. **Entry view loading text**: "Loading shifts…" vs "Loading shift schedules…" — Using "Loading shifts…" as it's concise and matches the shift card terminology

3. **CurrentShiftIndicator**: The component fetches current shift on mount. If it typically resolves in <100ms, a spinner may be distracting. Added 300ms delay so it only shows on slow connections.

4. **Pagination limit**: 100 is the initial batch ceiling. After 100 records loaded, user can still click "Load more" to fetch beyond 100. The 100 is just a milestone marker, not a wall.

5. **Playwright test environment**: Tests need a running dev backend (port 3111) and frontend. Test command: `npm run dev:all` in one terminal + `npx playwright test tests/cashier-loading.spec.ts` in another.