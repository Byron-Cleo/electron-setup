import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Eye, Ban, Receipt, XCircle, Wallet, ArrowRight, ArrowLeft, ArrowUp, Banknote, Landmark, Lock, Smartphone, Printer, Loader2, AlertTriangle, CheckCircle2 } from "lucide-react"
import { Heading } from "@/components/ui/heading"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { DataTable, type Column } from "@/components/ui/data-table"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { getOrders, getOrder, voidOrder, updateOrderPayment, listShifts, getCurrentShift, getShiftConfigs, getUnpaidOrderCount, markOrderUnpaidWithCustomer, assignOrderCustomer, unassignOrderCustomer, unmarkOrderAsUnpaid, printReceipt } from "@/lib/api"
import { receiptFromOrder } from "@/lib/receipt"
import { cn, formatElapsed, elapsedSeverity, ELAPSED_SEVERITY_CLASS, unpaidMarkedByLabel } from "@/lib/utils"
import { PARTIAL_METHOD, isPartialMethod, formatPaymentMethod, validateSplit, allocateBatchSplit, type PaymentMethodValue } from "@/lib/payment"
import { useAuthStore } from "@/stores/auth"
import { useUserRoles } from "@/hooks/useUserRoles"
import { useUserNames } from "@/hooks/useUserNames"
import { useLiveRefresh } from "@/hooks/useLiveRefresh"
import { useOrderNumberSearch, mergeOrderMatches } from "@/hooks/useOrderNumberSearch"
import { useOrderDateFilter, mergeOrderLists } from "@/hooks/useOrderDateFilter"
import BackButton from "@/components/shared/BackButton"
import CurrentShiftIndicator from "@/components/shared/CurrentShiftIndicator"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { DatePicker } from "@/components/ui/date-picker"
import CustomerPickerDialog from "@/components/admin/CustomerPickerDialog"
import { CustomerDebts } from "@/components/cashier/CustomerDebts"
import { VoidOrderDialog } from "@/components/cashier/VoidOrderDialog"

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

function StatCardSkeleton({ label }: { label: string }) {
  return (
    <Card className="p-6">
      <div className="flex min-h-[88px] items-center justify-center">
        <LoadingSpinner size="md" text={`Loading ${label}...`} className="py-0" />
      </div>
    </Card>
  )
}

function money(amount: number): string {
  return `KSH ${amount.toLocaleString("en-KE")}`
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  const datePart = d.toLocaleDateString("en-KE", { dateStyle: "short" })
  const hour = d.getHours()
  const minute = String(d.getMinutes()).padStart(2, "0")
  const hour12 = hour % 12 === 0 ? 12 : hour % 12
  const suffix = hour < 12 ? "AM" : "PM"
  return `${datePart}, ${hour12}:${minute} ${suffix}`
}

function opDayLabel(iso?: string): string {
  if (!iso) return "—"
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number)
  return `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y}`
}

interface CashierPreloadData {
  orders: Order[]
  shiftTypeById: Map<string, string>
  shiftOpDayById: Map<string, string>
  currentShiftType: string | undefined
  isLoading: boolean
}

const CashierPreloadContext = createContext<CashierPreloadData | null>(null)

function useCashierPreload() {
  const ctx = useContext(CashierPreloadContext)
  if (!ctx) throw new Error("useCashierPreload must be used within CashierPreloadProvider")
  return ctx
}

/** Age of an unpaid event ("45m", "6h 20m", "3d 4h") with chase urgency colouring. */
function ElapsedCell({ from }: { from: string | null }) {
  if (!from) return <span className="text-xs text-muted-foreground">—</span>
  return (
    <span className={`text-xs tabular-nums ${ELAPSED_SEVERITY_CLASS[elapsedSeverity(from)]}`}>
      {formatElapsed(from)}
    </span>
  )
}

function StatusBadge({ isPaid }: { isPaid: boolean }) {
  return isPaid ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-700">
      Paid
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-full bg-orange-100 px-2 py-0.5 text-xs font-semibold text-orange-700">
      Unpaid
    </span>
  )
}

/**
 * Names the person or process that acknowledged an order as unpaid:
 * a cashier during service, a manager during the manual close, or the
 * scheduler when a shift auto-closed with no human actor. Renders nothing
 * for an order that has not been marked.
 *
 * A customer-assigned debt carries the name of the cashier who attached the
 * customer, because that cashier owns the balance — the scheduler may have
 * marked the order unpaid at shift close, but the debt is theirs.
 *
 * Real cashier/manager names render blue; "System Marked" stays red.
 */
function MarkedByBadge({ order, roles, names }: { order: Order; roles: Map<string, string>; names: Map<string, string> }) {
  const label = unpaidMarkedByLabel(
    order.unpaidAcknowledged,
    order.unpaidAcknowledgedById,
    order.unpaidAcknowledgedById ? roles.get(order.unpaidAcknowledgedById) : undefined,
  )
  if (!label) return null
  const ownerName = order.customerAssignedById ? names.get(order.customerAssignedById) : undefined
  const text = ownerName ?? label
  const isSystem = text === "System Marked"
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${
      isSystem ? "bg-red-100 text-red-700" : "bg-blue-100 text-blue-700"
    }`}>
      {text}
    </span>
  )
}

function AccompanimentLine({ name, price }: { name: string; price: number }) {
  const charged = price > 0
  return (
    <div className="flex items-center justify-between gap-3 text-xs">
      <span className="flex items-center gap-1.5 text-admin-muted">
        <span className="inline-block h-1 w-1 rounded-full bg-admin-header-text/30" />
        {name}
      </span>
      {charged ? (
        <span className="font-medium tabular-nums text-admin-header-text">+ {money(price)}</span>
      ) : (
        <span className="font-medium text-green-600">FREE</span>
      )}
    </div>
  )
}

/** Cashier-keyed amount from a number input: blank or invalid reads as 0. */
function parseAmountInput(raw: string): number {
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? n : 0
}

/**
 * The two keyed portions of an M-Pesa + Cash partial payment, with live
 * reconciliation against the expected total. The Confirm buttons are gated on
 * the same validateSplit() call, so the feedback shown here can never
 * disagree with the gating.
 */
function PartialSplitFields({
  idPrefix,
  mpesa,
  cash,
  onMpesaChange,
  onCashChange,
  total,
}: {
  idPrefix: string
  mpesa: string
  cash: string
  onMpesaChange: (v: string) => void
  onCashChange: (v: string) => void
  total: number
}) {
  const keyedMpesa = parseAmountInput(mpesa)
  const keyedCash = parseAmountInput(cash)
  const { ok, difference } = validateSplit(keyedMpesa, keyedCash, total)
  return (
    <div
      className={`space-y-2 rounded-lg border p-3 transition-colors ${
        ok ? "border-green-300 bg-green-50/60" : "border-red-300 bg-red-50/60"
      }`}
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-mpesa-amount`} className="flex items-center gap-1.5 text-xs font-medium text-green-700">
            <Smartphone className="h-3.5 w-3.5" />
            M-Pesa amount
          </Label>
          <Input
            id={`${idPrefix}-mpesa-amount`}
            type="number"
            min="0"
            step="0.01"
            placeholder="0.00"
            value={mpesa}
            onChange={(e) => onMpesaChange(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-cash-amount`} className="flex items-center gap-1.5 text-xs font-medium text-orange-700">
            <Banknote className="h-3.5 w-3.5" />
            Cash amount
          </Label>
          <Input
            id={`${idPrefix}-cash-amount`}
            type="number"
            min="0"
            step="0.01"
            placeholder="0.00"
            value={cash}
            onChange={(e) => onCashChange(e.target.value)}
          />
        </div>
      </div>
      {ok ? (
        <p className="text-xs font-semibold text-green-600">
          Balanced — {money(keyedMpesa + keyedCash)} of {money(total)}
        </p>
      ) : (
        <p className="text-xs font-semibold">
          <span className={difference > 0 ? "text-amber-600" : "text-red-600"}>
            {difference > 0 ? `Remaining: ${money(difference)}` : `Over by ${money(-difference)}`}
          </span>
          <span className="text-red-600"> — keyed {money(keyedMpesa + keyedCash)} of {money(total)}</span>
        </p>
      )}
    </div>
  )
}

type CashierView = "dashboard" | "orders-entry" | "orders" | "payment-entry" | "payment" | "void-entry" | "void" | "customer-debts"

type OrderTab = "ALL" | "MPESA" | "CASH" | "PARTIAL" | "VOID" | "UNPAID" | "MARKED_UNPAID" | "BATCH"

const TAB_LABELS: Record<OrderTab, string> = {
  ALL: "All",
  MPESA: "M-Pesa",
  CASH: "Cash",
  PARTIAL: "Partial",
  VOID: "Void",
  UNPAID: "New Unpaid",
  MARKED_UNPAID: "Marked Unpaid",
  BATCH: "Batch",
}

const TAB_COLORS: Record<OrderTab, { active: string; inactive: string }> = {
  ALL: {
    active: "bg-admin-accent text-admin-accent-text",
    inactive: "text-admin-muted hover:text-admin-header-text",
  },
  MPESA: {
    active: "bg-blue-100 text-blue-700",
    inactive: "text-blue-400 hover:text-blue-600",
  },
  CASH: {
    active: "bg-orange-100 text-orange-700",
    inactive: "text-orange-400 hover:text-orange-600",
  },
  PARTIAL: {
    active: "bg-brown-100 text-brown-700",
    inactive: "text-brown-400 hover:text-brown-600",
  },
  VOID: {
    active: "bg-red-100 text-red-700",
    inactive: "text-red-400 hover:text-red-600",
  },
  UNPAID: {
    active: "bg-green-100 text-green-700",
    inactive: "text-green-400 hover:text-green-600",
  },
  BATCH: {
    active: "bg-purple-100 text-purple-700",
    inactive: "text-purple-400 hover:text-purple-600",
  },
  MARKED_UNPAID: {
    active: "bg-red-100 text-red-700",
    inactive: "text-red-400 hover:text-red-600",
  },
}

const ORDER_COLUMNS: Column[] = [
  { label: "Order #", key: "orderNumber", align: "center" },
  { label: "Meal", key: "mealType" },
  { label: "Payment", key: "paymentMethod", align: "center" },
  { label: "Total", key: "totalPrice", align: "center" },
  { label: "Status", key: "status" },
  { label: "Date", key: "createdAt" },
  { label: "Details", key: "details", isAction: true, align: "center" },
]

// Money still owed but not yet chased: the useful signal is how long the table
// has been sitting there, so swap the plain Date for a live Waiting age.
const UNPAID_COLUMNS: Column[] = [
  { label: "Order #", key: "orderNumber", align: "center" },
  { label: "Meal", key: "mealType" },
  { label: "Payment", key: "paymentMethod", align: "center" },
  { label: "Total", key: "totalPrice", align: "center" },
  { label: "Date", key: "createdAt" },
  { label: "Waiting", key: "waiting", align: "center" },
  { label: "Details", key: "details", isAction: true, align: "center" },
]

// Settled orders are audited by when the money actually landed, which is not
// the order's createdAt.
const PAID_COLUMNS: Column[] = [
  { label: "Order #", key: "orderNumber", align: "center" },
  { label: "Meal", key: "mealType" },
  { label: "Payment", key: "paymentMethod", align: "center" },
  { label: "Total", key: "totalPrice", align: "center" },
  { label: "Paid At", key: "paidAt", align: "center" },
  { label: "Details", key: "details", isAction: true, align: "center" },
]

// The Marked Unpaid tab is a chase list, not a ledger: it only needs to answer
// which order, whose it is, how much is owed, who parked it, and what can be
// done about it. Meal and the live age are read off the details dialog instead,
// so both views keep this identical column set.
const MARKED_UNPAID_COLUMNS: Column[] = [
  { label: "Order #", key: "orderNumber", align: "center" },
  { label: "Customer", key: "customer" },
  { label: "Total", key: "totalPrice", align: "center" },
  { label: "Marked By", key: "markedBy", align: "center" },
  { label: "Details", key: "details", isAction: true, align: "center" },
]

// Entered from a shift card, every row belongs to that one operation day, so the
// Date column repeats the same value on each line and is dropped. All Shifts
// spans every operation day and filters by date, so there it stays. All Shifts
// also carries the row-level Print button, so its action header reads "Actions".
function columnsForOrdersTab(tab: OrderTab, scopedToOperationDay: boolean): Column[] {
  const base = (() => {
    switch (tab) {
      case "UNPAID":
        return UNPAID_COLUMNS
      case "MPESA":
      case "CASH":
      case "PARTIAL":
      case "BATCH":
        return PAID_COLUMNS
      case "MARKED_UNPAID":
        return MARKED_UNPAID_COLUMNS
      default:
        return ORDER_COLUMNS
    }
  })()
  const filtered = scopedToOperationDay ? base.filter((c) => c.key !== "createdAt") : base
  return scopedToOperationDay
    ? filtered
    : filtered.map((c) => (c.key === "details" ? { ...c, label: "Actions" } : c))
}

// Multi-role aware "plain cashier" check: a user who holds admin or manager
// among their roles keeps the void / any-shift capabilities those roles grant
// (any-held-role wins), everyone else on this page behaves as a cashier.
function isPlainCashier(user: User | null): boolean {
  const roles = user?.roles?.length ? user.roles : user ? [user.role] : []
  return !roles.includes("admin") && !roles.includes("manager")
}

// The Electron IPC layer rethrows the server message as a plain Error ("Error
// invoking remote method ...: Order is already voided"), so the browser-only
// `ApiError` instanceof check cannot be relied on. Match the message text.
function isAlreadyVoidedError(error: unknown): boolean {
  return error instanceof Error && /already voided/i.test(error.message)
}

// The backend refuses to void an order that belongs to a shift which is not
// the active one (and an unshifted order while a shift is open).
function isClosedShiftVoidError(error: unknown): boolean {
  return error instanceof Error && /different shift|unshifted order/i.test(error.message)
}

function Cashier() {
  const [view, setView] = useState<CashierView>("dashboard")
  const [selectedstring, setSelectedstring] = useState<string | undefined>()
  const [selectedPaymentstring, setSelectedPaymentstring] = useState<string | undefined>()
  const [selectedVoidstring, setSelectedVoidstring] = useState<string | undefined>()
  const [selectedOperationDay, setSelectedOperationDay] = useState<string | undefined>()
  const [currentstring, setCurrentstring] = useState<string | undefined>()
  const [preloadOrders] = useState<Order[]>([])
  const [preloadShiftTypeById, setPreloadShiftTypeById] = useState<Map<string, string>>(new Map())
  const [preloadShiftOpDayById, setPreloadShiftOpDayById] = useState<Map<string, string>>(new Map())
  const [preloadLoading, setPreloadLoading] = useState(true)
  const user = useAuthStore((s) => s.user)
  const isCashier = isPlainCashier(user)

  const refreshCurrentShift = useCallback(async () => {
    try {
      const shift = await getCurrentShift()
      setCurrentstring(shift?.type)
    } catch {
      setCurrentstring(undefined)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    getCurrentShift()
      .then((shift) => {
        if (!cancelled) setCurrentstring(shift?.type)
      })
      .catch(() => {
        if (!cancelled) setCurrentstring(undefined)
      })
    return () => { cancelled = true }
  }, [])

  useLiveRefresh(["shift.opened", "shift.closed"], refreshCurrentShift)

  // Uniform preload: fetch the shift map once on Cashier mount. Orders are
  // loaded by each view on demand (lean, uncapped) so a 50-row preload can no
  // longer cap the counts or the tables.
  useEffect(() => {
    let cancelled = false
    async function preloadCurrentShift() {
      setPreloadLoading(true)
      try {
        const shiftsData = await listShifts()
        if (cancelled) return
        const shiftTypeById = new Map(shiftsData.map((s) => [s.id, s.type]))
        const shiftOpDayById = new Map(shiftsData.map((s) => [s.id, s.operationDay.split("T")[0]]))
        setPreloadShiftTypeById(shiftTypeById)
        setPreloadShiftOpDayById(shiftOpDayById)
      } catch (err) {
        console.warn("Failed to preload shifts:", err)
      } finally {
        if (!cancelled) setPreloadLoading(false)
      }
    }
    preloadCurrentShift()
    return () => { cancelled = true }
  }, [currentstring])

  const preloadData = useMemo(() => ({
    orders: preloadOrders,
    shiftTypeById: preloadShiftTypeById,
    shiftOpDayById: preloadShiftOpDayById,
    currentShiftType: currentstring,
    isLoading: preloadLoading,
  }), [preloadOrders, preloadShiftTypeById, preloadShiftOpDayById, currentstring, preloadLoading])

  const backToDashboard = useCallback(() => {
    setView("dashboard")
    setSelectedstring(undefined)
    setSelectedPaymentstring(undefined)
    setSelectedVoidstring(undefined)
  }, [])

  return (
    <CashierPreloadContext.Provider value={preloadData}>
      <div className="space-y-2">
        <Heading as="h1" className="text-admin-header-text">
          Cashier
        </Heading>

        <div className="flex items-center justify-between gap-4">
          {(view === "orders" || view === "payment" || view === "void") && (
            <BackButton onClick={() => {
              if (view === "orders") {
                setView("orders-entry")
              } else if (view === "payment") {
                setView("payment-entry")
              } else {
                setView("void-entry")
              }
            }} />
          )}
          {view !== "customer-debts" && (
            <div className="flex-1">
              <CurrentShiftIndicator roles={["cashier", "admin", "manager"]} />
            </div>
          )}
        </div>

        {view === "dashboard" && <DashboardView onNavigate={(v, s) => { setView(v); if (v === "orders-entry") setSelectedstring(s); if (v === "payment-entry") setSelectedPaymentstring(s); if (v === "void-entry") setSelectedVoidstring(s); }} />}
        {view === "orders-entry" && <OrdersEntryView isCashier={isCashier} currentstring={currentstring} onBack={backToDashboard} onSelectShift={(s, op) => { setSelectedstring(s); setSelectedOperationDay(op); setView("orders") }} />}
        {view === "orders" && <OrdersView shiftType={selectedstring} operationDay={selectedOperationDay} />}
        {view === "payment-entry" && <PaymentEntryView isCashier={isCashier} currentstring={currentstring} onBack={backToDashboard} onSelectShift={(s, op) => { setSelectedPaymentstring(s); setSelectedOperationDay(op); setView("payment") }} />}
        {view === "payment" && <PaymentView shiftType={selectedPaymentstring} operationDay={selectedOperationDay} />}
        {view === "void-entry" && <VoidEntryView isCashier={isCashier} currentstring={currentstring} onBack={backToDashboard} onSelectShift={(s, op) => { setSelectedVoidstring(s); setSelectedOperationDay(op); setView("void") }} />}
        {view === "void" && <VoidView shiftType={selectedVoidstring} operationDay={selectedOperationDay} />}
        {view === "customer-debts" && <CustomerDebts onBack={() => setView("dashboard")} />}
      </div>
    </CashierPreloadContext.Provider>
  )
}

function DashboardView({ onNavigate }: { onNavigate: (v: CashierView, shiftType?: string) => void }) {
  const [counts, setCounts] = useState({ total: 0, unpaid: 0, voided: 0, dayShift: 0, nightShift: 0, debt: 0 })
  const [loading, setLoading] = useState(true)
  const user = useAuthStore((s) => s.user)
  const isCashier = isPlainCashier(user)
  const { shiftTypeById: preloadShiftTypeById } = useCashierPreload()

  const refreshCounts = useCallback(async () => {
    try {
      const [result, shifts] = await Promise.all([getOrders({ limit: 10000, lean: true }), listShifts()])
      const orders = 'orders' in result ? result.orders : result

      const shiftTypeById = new Map(shifts.map((s) => [s.id, s.type]))

      const dayShiftOrders = orders.filter((o) => o.shiftId && shiftTypeById.get(o.shiftId) === "DAY")
      const nightShiftOrders = orders.filter((o) => o.shiftId && shiftTypeById.get(o.shiftId) === "NIGHT")

      const debt = shifts.reduce((sum, s) => sum + Number(s.outstanding ?? 0), 0)
      setCounts({
        total: orders.length,
        unpaid: orders.filter((o) => !o.isPaid && !o.isVoid).length,
        voided: orders.filter((o) => o.isVoid).length,
        dayShift: dayShiftOrders.length,
        nightShift: nightShiftOrders.length,
        debt,
      })
    } catch { /* ignore */ }
  }, [])

  useEffect(() => {
    let cancelled = false
    async function loadData() {
      setLoading(true)
      try {
        // Use preloaded shift data if available to avoid calling listShifts()
        let shiftTypeById: Map<string, string>
        if (preloadShiftTypeById.size > 0) {
          shiftTypeById = preloadShiftTypeById
          // Orders for counts + full shift list for the all-time outstanding debt
          const [result, shifts] = await Promise.all([getOrders({ limit: 10000, lean: true }), listShifts()])
          const orders = 'orders' in result ? result.orders : result

          if (cancelled) return

          const dayShiftOrders = orders.filter((o) => o.shiftId && shiftTypeById.get(o.shiftId) === "DAY")
          const nightShiftOrders = orders.filter((o) => o.shiftId && shiftTypeById.get(o.shiftId) === "NIGHT")

          const debt = shifts.reduce((sum, s) => sum + Number(s.outstanding ?? 0), 0)
          setCounts({
            total: orders.length,
            unpaid: orders.filter((o) => !o.isPaid && !o.isVoid).length,
            voided: orders.filter((o) => o.isVoid).length,
            dayShift: dayShiftOrders.length,
            nightShift: nightShiftOrders.length,
            debt,
          })
        } else {
          // Fallback: fetch both orders and shifts
          const [result, shifts] = await Promise.all([getOrders({ limit: 10000, lean: true }), listShifts()])
          if (cancelled) return
          const orders = 'orders' in result ? result.orders : result

          shiftTypeById = new Map(shifts.map((s) => [s.id, s.type]))

          const dayShiftOrders = orders.filter((o) => o.shiftId && shiftTypeById.get(o.shiftId) === "DAY")
          const nightShiftOrders = orders.filter((o) => o.shiftId && shiftTypeById.get(o.shiftId) === "NIGHT")

          const debt = shifts.reduce((sum, s) => sum + Number(s.outstanding ?? 0), 0)
          setCounts({
            total: orders.length,
            unpaid: orders.filter((o) => !o.isPaid && !o.isVoid).length,
            voided: orders.filter((o) => o.isVoid).length,
            dayShift: dayShiftOrders.length,
            nightShift: nightShiftOrders.length,
            debt,
          })
        }
      } catch { /* ignore */ } finally {
        if (!cancelled) setLoading(false)
      }
    }
    loadData()
    return () => { cancelled = true }
  }, [preloadShiftTypeById])

  useLiveRefresh(
    ["order.created", "order.paid", "order.voided", "order.unpaid-ack", "order.unpaid-ack-undo", "shift.opened", "shift.closed", "order.customer-assigned", "order.customer-unassigned"],
    refreshCounts
  )

  if (loading) {
    return (
      <div className="mx-auto grid w-full max-w-5xl grid-cols-1 justify-items-center gap-x-5 gap-y-5 md:grid-cols-2">
        <div className="w-full md:w-[80%]"><StatCardSkeleton label="Payment" /></div>
        <div className="w-full md:w-[80%]"><StatCardSkeleton label="Customer Debts" /></div>
        <div className="w-full md:w-[80%]"><StatCardSkeleton label="Orders" /></div>
        <div className="w-full md:w-[80%]"><StatCardSkeleton label="Voids" /></div>
      </div>
    )
  }

  return (
    <div className="mx-auto grid w-full max-w-5xl grid-cols-1 justify-items-center gap-x-5 gap-y-5 md:grid-cols-2">
        <Card
          className="h-full min-h-[168px] w-full cursor-pointer p-6 transition-colors hover:border-admin-accent md:w-[80%]"
          onClick={() => onNavigate("payment-entry")}
        >
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-blue-500/10">
              <Wallet size={24} className="text-blue-600" />
            </div>
            <div className="min-w-0">
              <Heading as="h3" className="text-lg text-admin-header-text">Payment</Heading>
              <div className="mt-1 flex items-center gap-2">
                {counts.unpaid > 0 ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-orange-100 px-2 py-0.5 text-xs font-semibold text-orange-700">
                    <span className="h-1.5 w-1.5 rounded-full bg-orange-500" />
                    {counts.unpaid} unpaid
                  </span>
                ) : (
                  <span className="text-sm text-admin-muted">All orders paid</span>
                )}
              </div>
              <p className="mt-1 text-xs text-admin-muted">Mark an order as paid via M-Pesa, Cash, or a split of both.</p>
            </div>
          </div>
        </Card>

        <Card
          className="h-full min-h-[168px] w-full cursor-pointer border-2 border-red-400 bg-amber-50/50 p-6 transition-colors hover:border-red-600 md:w-[80%]"
          onClick={() => onNavigate("customer-debts")}
        >
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-amber-500/10">
              <AlertTriangle size={24} className="text-amber-600" />
            </div>
            <div className="min-w-0">
              <Heading as="h3" className="text-lg text-amber-700">Customer Debts</Heading>
              <div className="mt-1 flex items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                  Debt {money(counts.debt)}
                </span>
              </div>
              <p className="mt-1 text-xs text-admin-muted">Review and collect outstanding debts, then confirm pending orders with waiters at shift end.</p>
            </div>
          </div>
        </Card>

        <Card
          className="h-full min-h-[168px] w-full cursor-pointer p-6 transition-colors hover:border-admin-accent md:w-[80%]"
          onClick={() => onNavigate("orders-entry")}
        >
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-green-500/10">
              <Receipt size={24} className="text-green-600" />
            </div>
            <div className="min-w-0">
              <Heading as="h3" className="text-lg text-admin-header-text">Orders</Heading>
              <div className="mt-1 flex items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-700">
                  <span className="h-1.5 w-1.5 rounded-full bg-green-500" />
                  {counts.total} total
                </span>
                {counts.unpaid > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-orange-100 px-2 py-0.5 text-xs font-semibold text-orange-700">
                    {counts.unpaid} unpaid
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-admin-muted">View all orders with filters and search.</p>
            </div>
          </div>
        </Card>

        <Card
          className={`h-full min-h-[168px] w-full p-6 transition-colors md:w-[80%] ${
            isCashier
              ? "cursor-not-allowed border-2 border-red-300 bg-red-200/60 opacity-40"
              : "cursor-pointer border-2 border-red-400 bg-red-50/50 hover:border-red-600"
          }`}
          onClick={isCashier ? undefined : () => onNavigate("void-entry")}
        >
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-red-500/10">
              <XCircle size={24} className="text-red-600" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <Heading as="h3" className="text-lg text-red-700">Void Order</Heading>
                {isCashier && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-gray-200 px-2 py-0.5 text-xs font-semibold text-gray-600">
                    <Lock size={10} />
                    Manager only
                  </span>
                )}
              </div>
              <div className="mt-1 flex items-center gap-2">
                {isCashier ? (
                  <span className="text-sm text-admin-muted">Requires manager role</span>
                ) : counts.unpaid > 0 ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700">
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                    {counts.unpaid} voidable
                  </span>
                ) : (
                  <span className="text-sm text-admin-muted">No voidable orders</span>
                )}
              </div>
              <p className="mt-1 text-xs text-admin-muted">
                {isCashier ? "Contact manager to void orders." : "Select and void an unpaid order."}
              </p>
            </div>
          </div>
        </Card>
      </div>
    )
  }

function shiftTimeRange(autoOpenTime: string, autoCloseTime: string): string {
  const fmt = (t: string) =>
    new Date("1970-01-01T" + t + ":00")
      .toLocaleTimeString("en-KE", { hour: "numeric", minute: "2-digit", hour12: true })
      .toUpperCase()
  return `${fmt(autoOpenTime)} — ${fmt(autoCloseTime)}`
}

/**
 * Single-row container for the shift entry cards. flex-nowrap keeps every card on
 * one line; each card has a fixed width plus shrink-0 so it can never be squashed
 * into an overlap. `w-fit` + `mx-auto` centres the row as a group when it fits and
 * `overflow-x-auto` lets it scroll sideways when it cannot — deliberately not
 * `justify-center`, because a centred flex row that overflows clips its first card
 * and makes it unreachable.
 */
function ShiftEntryRow({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex w-fit max-w-full flex-nowrap items-stretch gap-3 overflow-x-auto pb-1">
      {children}
    </div>
  )
}

interface ShiftEntryCardProps {
  title: string
  description: string
  icon: typeof Receipt
  iconWrapClassName: string
  iconClassName: string
  operationDay?: string
  /** The All Shifts card has no date concept, so it hides the row entirely. */
  showDate?: boolean
  timeRange: string
  isOpen: boolean
  disabled: boolean
  onClick?: () => void
  /**
   * Marked-unpaid backlog (the sidebar cashier badge number). Rendered as a
   * red attention badge so the figure can be traced: sidebar → All Shifts
   * card → Marked Unpaid tab. Hidden when 0/undefined.
   */
  badge?: number
}

/**
 * Shared by the Orders, Payments and Voids entry views so the three stay visually
 * identical — previously each view had its own copy of this markup, which is how
 * the three drifted apart.
 */
function ShiftEntryCard({
  title,
  description,
  icon: Icon,
  iconWrapClassName,
  iconClassName,
  operationDay,
  showDate = true,
  timeRange,
  isOpen,
  disabled,
  onClick,
  badge,
}: ShiftEntryCardProps) {
  return (
    <Card
      className={cn(
        "relative w-60 shrink-0 snap-start p-4 text-center transition-colors",
        disabled
          ? "cursor-not-allowed border-2 border-red-300 bg-red-50 opacity-60"
          : "cursor-pointer hover:border-admin-accent",
      )}
      onClick={disabled ? undefined : onClick}
    >
      {badge !== undefined && badge > 0 && (
        <span
          title={`${badge} marked-unpaid order${badge !== 1 ? "s" : ""} awaiting reconciliation`}
          className="absolute right-2 top-2 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1.5 text-[10px] font-bold text-white shadow-sm"
        >
          {badge}
        </span>
      )}
      <div className={cn("mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-lg", iconWrapClassName)}>
        <Icon size={24} className={iconClassName} />
      </div>
      <Heading as="h3" className="truncate text-sm text-admin-header-text">{title}</Heading>
      {showDate && (
        <p className="mt-1 text-xs font-semibold whitespace-nowrap text-blue-600">
          {operationDay ? `Date: ${opDayLabel(operationDay)}` : "Date: —"}
        </p>
      )}
      <p className="text-xs whitespace-nowrap text-admin-muted tabular-nums">{timeRange}</p>
      <p className="mt-1 text-xs text-admin-muted">{description}</p>
      {isOpen && (
        <span className="mt-2 flex justify-center">
          <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-2 py-0.5 text-[10px] font-bold text-green-700 ring-1 ring-green-300">
            <span className="h-1.5 w-1.5 rounded-full bg-green-500 animate-pulse" /> OPEN
          </span>
        </span>
      )}
    </Card>
  )
}

function OrdersEntryView({ onSelectShift, onBack, isCashier, currentstring }: { onSelectShift: (shiftType: string | undefined, operationDay?: string) => void; onBack: () => void; isCashier: boolean; currentstring?: string }) {
  const [shiftConfigs, setShiftConfigs] = useState<{ id: string; type: string; autoOpenTime: string; autoCloseTime: string; isActive: boolean }[]>([])
  const [opDays, setOpDays] = useState<Record<string, string>>({})
  const [unpaidCount, setUnpaidCount] = useState(0)
  const [configsLoading, setConfigsLoading] = useState(true)
  const { orders: preloadOrders, shiftTypeById: preloadShiftTypeById, shiftOpDayById: preloadShiftOpDayById, isLoading: preloadLoading } = useCashierPreload()

  // Fetch shift configs (always needed for schedules) - independent of preload
  useEffect(() => {
    let cancelled = false
    async function loadConfigs() {
      setConfigsLoading(true)
      try {
        const configs = await getShiftConfigs()
        if (cancelled) return
        setShiftConfigs(configs)
      } catch {
        /* ignore */
      } finally {
        if (!cancelled) setConfigsLoading(false)
      }
    }
    void loadConfigs()
    return () => { cancelled = true }
  }, [])

  // Use preloaded data for shifts and unpaid count when available
  useEffect(() => {
    if (preloadOrders.length > 0 && preloadShiftTypeById.size > 0 && preloadShiftOpDayById.size > 0) {
      // Calculate unpaid count from preloaded orders
      const unpaid = preloadOrders.filter((o) => !o.isPaid && !o.isVoid).length
      setUnpaidCount(unpaid)

      // Build opDays from preloaded shift data
      const byType: Record<string, string> = {}
      preloadShiftTypeById.forEach((type, shiftId) => {
        const day = preloadShiftOpDayById.get(shiftId)
        if (day) {
          const existing = byType[type]
          if (!existing || day > existing) byType[type] = day
        }
      })
      setOpDays(byType)
    }
  }, [preloadOrders, preloadShiftTypeById, preloadShiftOpDayById])

  // Fallback: if preload never completes, fetch shifts and count
  useEffect(() => {
    if (preloadLoading) return // wait for preload to finish or fail
    if (preloadOrders.length === 0 || preloadShiftTypeById.size === 0 || preloadShiftOpDayById.size === 0) {
      let cancelled = false
      async function fallbackLoad() {
        try {
          const [count, shifts] = await Promise.all([
            getUnpaidOrderCount(),
            listShifts(),
          ])
          if (cancelled) return
          setUnpaidCount(count)
          const byType: Record<string, string> = {}
          for (const s of shifts) {
            const existing = byType[s.type]
            if (!existing || s.operationDay > existing) byType[s.type] = s.operationDay
          }
          for (const s of shifts) {
            if (s.isOpen) byType[s.type] = s.operationDay
          }
          setOpDays(byType)
        } catch {
          /* ignore */
        }
      }
      void fallbackLoad()
      return () => { cancelled = true }
    }
  }, [preloadLoading, preloadOrders, preloadShiftTypeById, preloadShiftOpDayById])

  function isDisabled(shift: string) {
    if (isCashier && !!currentstring && shift !== currentstring) return true
    if (!opDays[shift]) return true
    return false
  }
  const activeConfigs = shiftConfigs
    .filter((c) => c.isActive)
    .sort((a, b) => {
      if (currentstring && a.type === currentstring) return -1
      if (currentstring && b.type === currentstring) return 1
      return b.autoOpenTime.localeCompare(a.autoOpenTime)
    })
  // Show loading only while shift configs are loading AND preload data isn't ready
  const showLoading = configsLoading && (preloadLoading || preloadOrders.length === 0)

  return (
    <div className="space-y-4">
      {showLoading ? (
        <div className="flex items-center justify-center min-h-[220px]">
          <LoadingSpinner size="lg" text="Loading shifts…" />
        </div>
      ) : (
        <>
          <div className="relative flex items-center justify-center">
            <div className="absolute left-0">
              <BackButton onClick={onBack} />
            </div>
            {activeConfigs.length > 0 && <Heading as="h2" className="text-admin-header-text text-center text-xl">Select Shift Orders</Heading>}
          </div>
          {activeConfigs.length === 0 && (
            <Card className="border-red-500/30 bg-red-50/40 shadow-red-100/40">
              <CardContent className="p-5 flex flex-col items-center gap-2 text-center">
                <Lock className="h-6 w-6 text-red-600" />
                <p className="text-sm font-semibold text-red-700">No shifts configured</p>
                <p className="text-xs text-red-600/80">Contact manager to configure shift schedules.</p>
              </CardContent>
            </Card>
          )}
          {activeConfigs.length > 0 && (
            <ShiftEntryRow>
          {activeConfigs.map((c) => (
            <ShiftEntryCard
              key={c.id}
              title={`${c.type} Shift Orders`}
              description="Every order from this shift"
              icon={Receipt}
              iconWrapClassName="bg-blue-500/10"
              iconClassName="text-blue-600"
              operationDay={opDays[c.type]}
              timeRange={shiftTimeRange(c.autoOpenTime, c.autoCloseTime)}
              isOpen={currentstring === c.type}
              disabled={isDisabled(c.type)}
              onClick={() => onSelectShift(c.type, opDays[c.type])}
            />
          ))}
          <ShiftEntryCard
            title="All Shifts"
            description="Every order from every shift"
            icon={Receipt}
            iconWrapClassName="bg-brand-green/10"
            iconClassName="text-brand-green"
            showDate={false}
            timeRange="No shift scope"
            isOpen={false}
            disabled={false}
            badge={unpaidCount}
            onClick={() => onSelectShift(undefined, undefined)}
          />
        </ShiftEntryRow>
          )}
        </>
      )}
    </div>
  )
}

function OrdersView({ shiftType, operationDay }: { shiftType?: string; operationDay?: string }) {
  const [orders, setOrders] = useState<Order[]>([])
  const [shiftOpDayById, setShiftOpDayById] = useState<Map<string, string>>(new Map())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [searchInput, setSearchInput] = useState("")
  const [selectedDate, setSelectedDate] = useState<Date | null>(null)
  const [detailOrder, setDetailOrder] = useState<Order | null>(null)
  const [activeTab, setActiveTab] = useState<OrderTab>("ALL")
  const [pickerOrder, setPickerOrder] = useState<Order | null>(null)
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null)
  const [printingOrderId, setPrintingOrderId] = useState<string | null>(null)
  const [printNotice, setPrintNotice] = useState("")
  const [currentPage, setCurrentPage] = useState(1)
  const DISPLAY_PAGE_SIZE = 15
  const user = useAuthStore((s) => s.user)
  const roleByUserId = useUserRoles()
  const nameByUserId = useUserNames()
  const scopedDay = operationDay?.split("T")[0]

  // Load every order in this view's scope once (lean — no line items) so the
  // table paginates in memory: Previous/Next then spans all orders instead of
  // making the cashier press "load more". Line items are fetched per-order
  // only when a detail or reprint view needs them.
  const loadOrders = useCallback(async (options?: { silent?: boolean }) => {
    const silent = options?.silent === true
    if (!silent) {
      setLoading(true)
      setError("")
    }
    try {
      const [result, shiftsData] = await Promise.all([
        getOrders({ operationDay: scopedDay, lean: true }),
        listShifts()
      ])
      const allOrders = 'orders' in result ? result.orders : result
      const shiftTypeById = new Map(shiftsData.map((s) => [s.id, s.type]))
      const shiftOpDayByIdMap = new Map(shiftsData.map((s) => [s.id, s.operationDay.split("T")[0]]))
      const filteredOrders = shiftType
        ? allOrders.filter(
            (o) =>
              o.shiftId &&
              shiftTypeById.get(o.shiftId) === shiftType &&
              (!scopedDay || shiftOpDayByIdMap.get(o.shiftId) === scopedDay)
          )
        : allOrders

      setOrders(filteredOrders)
      setShiftOpDayById(shiftOpDayByIdMap)
    } catch (err) {
      // A failed background refresh keeps the last good rows on screen.
      if (!silent) setError(err instanceof Error ? err.message : "Failed to load orders")
      else console.warn("Silent orders refresh failed:", err)
    } finally {
      if (!silent) setLoading(false)
    }
  }, [shiftType, scopedDay])

  useEffect(() => {
    void loadOrders()
  }, [loadOrders])

  useLiveRefresh(
    ["order.created", "order.paid", "order.voided", "order.unpaid-ack", "order.unpaid-ack-undo", "order.customer-assigned", "order.customer-unassigned"],
    () => { void loadOrders({ silent: true }) }
  )

  const batchTotals = useMemo(() => {
    const totals: Record<string, number> = {}
    for (const o of orders) {
      if (o.batchId) {
        totals[o.batchId] = (totals[o.batchId] ?? 0) + Number(o.totalPrice)
      }
    }
    return totals
  }, [orders])

  const { matches: searchMatches } = useOrderNumberSearch(searchInput)
  const searchMatchIds = useMemo(() => new Set(searchMatches.map((o) => o.id)), [searchMatches])
  const { matches: dateMatches } = useOrderDateFilter(selectedDate, shiftType)
  const dateMatchIds = useMemo(() => new Set(dateMatches.map((o) => o.id)), [dateMatches])
  const searchableOrders = useMemo(
    () => mergeOrderLists(mergeOrderMatches(orders, searchMatches), dateMatches),
    [orders, searchMatches, dateMatches]
  )

  const filtered = useMemo(() => {
    let source = searchableOrders
    switch (activeTab) {
      case "MPESA":
        source = source.filter((o) => o.isPaid && o.paymentMethod === "mpesa")
        break
      case "CASH":
        source = source.filter((o) => o.isPaid && o.paymentMethod === "cash")
        break
      case "PARTIAL":
        source = source.filter((o) => o.isPaid && isPartialMethod(o.paymentMethod))
        break
      case "VOID":
        source = source.filter((o) => o.isVoid)
        break
      case "UNPAID":
        source = source.filter((o) => !o.isPaid && !o.isVoid && !o.unpaidAcknowledged)
        break
      case "BATCH":
        source = source.filter((o) => o.isPaid && o.paymentType === "BATCH")
        break
      case "MARKED_UNPAID":
        source = source.filter((o) => o.unpaidAcknowledged && !o.isPaid && !o.isVoid)
        break
    }
    if (searchInput) {
      const q = searchInput.toLowerCase()
      source = source.filter((o) => {
        if (String(o.orderNumber).includes(q)) return true
        if (o.batchId) {
          const batchTotal = batchTotals[o.batchId]
          if (batchTotal !== undefined && String(Math.round(batchTotal)).includes(q)) return true
        }
        return false
      })
    }
    if (!shiftType && selectedDate) {
      const selectedStr = selectedDate.toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" })
      source = source.filter((o) => {
        // An explicit order-number lookup wins over the date filter.
        if (searchMatchIds.has(o.id)) return true
        // Server-resolved date matches are trusted for this operation day.
        if (dateMatchIds.has(o.id)) return true
        const orderShiftOpDay = o.shiftId ? shiftOpDayById.get(o.shiftId) : undefined
        return orderShiftOpDay === selectedStr
      })
    }
    source.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    return source
  }, [searchableOrders, activeTab, searchInput, batchTotals, selectedDate, shiftType, shiftOpDayById, searchMatchIds, dateMatchIds])

  const counts = useMemo(() => ({
    ALL: orders.length,
    MPESA: orders.filter((o) => o.isPaid && o.paymentMethod === "mpesa").length,
    CASH: orders.filter((o) => o.isPaid && o.paymentMethod === "cash").length,
    PARTIAL: orders.filter((o) => o.isPaid && isPartialMethod(o.paymentMethod)).length,
    VOID: orders.filter((o) => o.isVoid).length,
    UNPAID: orders.filter((o) => !o.isPaid && !o.isVoid && !o.unpaidAcknowledged).length,
    MARKED_UNPAID: orders.filter((o) => o.unpaidAcknowledged && !o.isPaid && !o.isVoid).length,
    BATCH: orders.filter((o) => o.isPaid && o.paymentType === "BATCH").length,
  }), [orders])

  // Pagination: slice filtered data for current page
  const totalPages = Math.max(1, Math.ceil(filtered.length / DISPLAY_PAGE_SIZE))
  const displayedOrders = useMemo(() => {
    const start = (currentPage - 1) * DISPLAY_PAGE_SIZE
    return filtered.slice(start, start + DISPLAY_PAGE_SIZE)
  }, [filtered, currentPage])

  const goToPrevPage = () => setCurrentPage(p => Math.max(1, p - 1))
  const goToNextPage = () => setCurrentPage(p => Math.min(totalPages, p + 1))

  // Reset to page 1 when filters change (activeTab, search, date)
  useEffect(() => {
    setCurrentPage(1)
  }, [activeTab, searchInput, selectedDate, shiftType, operationDay])

  async function handleAssignCustomer(customerId: string) {
    if (!pickerOrder || !user) return
    setBusyOrderId(pickerOrder.id)
    setError("")
    try {
      await assignOrderCustomer(pickerOrder.id, customerId, user.id)
      setPickerOrder(null)
      await loadOrders({ silent: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to assign customer")
    } finally {
      setBusyOrderId(null)
    }
  }

  async function handleUnassignCustomer(order: Order) {
    setBusyOrderId(order.id)
    setError("")
    try {
      await unassignOrderCustomer(order.id)
      await loadOrders({ silent: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove customer")
    } finally {
      setBusyOrderId(null)
    }
  }

  // Undo clears the manager's unpaid mark AND the customer link, returning the
  // order to the "New Unpaid" tab.
  async function handleUndoMarkUnpaid(order: Order) {
    setBusyOrderId(order.id)
    setError("")
    try {
      await unmarkOrderAsUnpaid(order.id)
      await loadOrders({ silent: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to undo mark unpaid")
    } finally {
      setBusyOrderId(null)
    }
  }

  // All-Shifts only: reissue an existing receipt (paid, unpaid or voided) with
  // a REPRINT COPY stamp. Best-effort like the waiter flow — a missing or
  // offline printer reports back instead of blocking, and failures never touch
  // `error` (a non-empty error hides the whole table).
  // List rows are lean; open the dialog immediately, then swap in the full
  // order (with line items) once it arrives.
  async function openDetail(order: Order) {
    setDetailOrder(order)
    if (order.OrderItem) return
    try {
      const full = await getOrder(order.id)
      setDetailOrder((current) => (current?.id === full.id ? full : current))
    } catch {
      /* keep the lean row if hydration fails */
    }
  }

  async function handlePrintReceipt(order: Order) {
    if (printingOrderId) return
    setPrintingOrderId(order.id)
    setPrintNotice("")
    try {
      const full = order.OrderItem ? order : await getOrder(order.id)
      const replacesOrderNumber =
        full.voidedOrder?.orderNumber ??
        (full.voidedOrderId
          ? orders.find((o) => o.id === full.voidedOrderId)?.orderNumber
          : undefined)
      const receipt = receiptFromOrder(full, { isReprint: true, replacesOrderNumber })
      const result = await printReceipt(receipt)
      if (result.skipped) {
        setPrintNotice(`Not printed: ${result.reason ?? "no connected printer"}`)
      } else if (!result.ok) {
        setPrintNotice(`Print failed: ${result.error ?? "unknown error"}`)
      }
    } catch (err) {
      setPrintNotice(`Print failed: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setPrintingOrderId(null)
    }
  }

  function renderCell(order: Order, column: Column): ReactNode {
    switch (column.key) {
      case "orderNumber":
        return (
          <div className="flex items-center justify-center gap-2">
            <span className="font-semibold">#{order.orderNumber}</span>
            {!order.isVoid && !order.isPaid && !order.unpaidAcknowledged && (
              <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-700">
                NEW
              </span>
            )}
            {!order.isVoid && !order.isPaid && order.unpaidAcknowledged && (
              <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">
                CLOSED
              </span>
            )}
            {order.isVoid && (
              <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">
                VOIDED
              </span>
            )}
            {order.isPaid && order.paymentType === "BATCH" && order.batchId && (
              <span className="inline-flex items-center rounded-full bg-purple-100 px-2 py-0.5 text-xs font-semibold text-purple-700">
                {money(batchTotals[order.batchId] ?? 0)}
              </span>
            )}
          </div>
        )
      case "mealType":
        return order.mealType
      case "paymentMethod":
        if (order.isVoid) {
          return (
            <span className="inline-flex items-center rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">
              Cancelled
            </span>
          )
        }
        if (!order.isPaid) {
          if (!order.unpaidAcknowledged) {
            return (
              <span className="inline-flex items-center rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-700">
                NOT YET
              </span>
            )
          }
          return (
            <div className="flex items-center justify-center gap-1.5">
              <span className="inline-flex items-center rounded-full bg-gray-100 px-2 py-0.5 text-xs font-semibold text-gray-700">
                Unpaid
              </span>
              <MarkedByBadge order={order} roles={roleByUserId} names={nameByUserId} />
            </div>
          )
        }
        return (
          <div className="flex items-center justify-center gap-1.5">
            {isPartialMethod(order.paymentMethod) ? (
              <span className="inline-flex items-center rounded-full bg-brown-100 px-2 py-0.5 text-xs font-semibold text-brown-700">M-Pesa + Cash</span>
            ) : order.paymentMethod === "mpesa" ? (
              <span className="inline-flex items-center rounded-full bg-blue-100 px-2 py-0.5 text-xs font-semibold text-blue-700">M-Pesa</span>
            ) : (
              <span className="inline-flex items-center rounded-full bg-orange-100 px-2 py-0.5 text-xs font-semibold text-orange-700">Cash</span>
            )}
            {order.paymentType === "BATCH" && (
              <span className="inline-flex items-center rounded-full bg-purple-100 px-2 py-0.5 text-xs font-semibold text-purple-700">
                Batch
              </span>
            )}
          </div>
        )
      case "totalPrice":
        return <span className="font-medium">{money(order.totalPrice)}</span>
      case "customer":
        return order.Customer ? (
          <div className="flex flex-col items-center">
            <span className="text-sm font-medium text-brand-green">{order.Customer.name}</span>
            <span className="text-xs text-muted-foreground">{order.Customer.phone}</span>
          </div>
        ) : (
          <span className="text-xs font-semibold text-amber-600">Not assigned</span>
        )
      case "status":
        return <StatusBadge isPaid={order.isPaid} />
      case "createdAt":
        return formatDate(order.createdAt)
      case "paidAt":
        return order.paidAt ? formatDate(order.paidAt) : "—"
      case "waiting":
        return <ElapsedCell from={order.createdAt} />
      case "marked":
        return <ElapsedCell from={order.unpaidAcknowledgedAt} />
      case "markedBy":
        return <MarkedByBadge order={order} roles={roleByUserId} names={nameByUserId} />
      case "details":
        if (activeTab === "MARKED_UNPAID") {
          return (
            <div className="flex items-center justify-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPickerOrder(order)}
                disabled={busyOrderId === order.id}
              >
                {order.Customer ? "Change Customer" : "Assign Customer"}
              </Button>
              {order.Customer && (
                <Button
                  variant="outline"
                  size="sm"
                  className="text-red-600 hover:bg-red-50 hover:text-red-700"
                  onClick={() => handleUnassignCustomer(order)}
                  disabled={busyOrderId === order.id}
                >
                  Remove
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                className="text-amber-700 hover:bg-amber-50 hover:text-amber-800"
                onClick={() => handleUndoMarkUnpaid(order)}
                disabled={busyOrderId === order.id}
              >
                Undo Mark
              </Button>
              <Button variant="outline" size="sm" onClick={() => void openDetail(order)}>
                <Eye />
              </Button>
              {!shiftType && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handlePrintReceipt(order)}
                  disabled={printingOrderId !== null}
                  title="Reprint this receipt (REPRINT COPY)"
                >
                  <Printer />
                  {printingOrderId === order.id ? "..." : "Print"}
                </Button>
              )}
            </div>
          )
        }
        return (
          <div className="flex items-center justify-center gap-1.5">
            <Button variant="outline" size="sm" onClick={() => void openDetail(order)}>
              <Eye />
              Details
            </Button>
            {!shiftType && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => handlePrintReceipt(order)}
                disabled={printingOrderId !== null}
                title="Reprint this receipt (REPRINT COPY)"
              >
                <Printer />
                {printingOrderId === order.id ? "..." : "Print"}
              </Button>
            )}
          </div>
        )
      default:
        return null
    }
  }

  return (
    <div className="space-y-4">
      {loading && (
        <div className="flex items-center justify-center py-8">
          <LoadingSpinner text="Loading Orders" />
        </div>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
      {printNotice && <p className="text-sm text-amber-600">{printNotice}</p>}

      {!loading && !error && (
        <div className="flex items-center justify-center gap-2 mb-4">
          <Heading as="h2" className="text-admin-header-text text-xl">
            {shiftType ? `${shiftType} Shift Orders` : "All Shift Orders"}
          </Heading>
          {shiftType && (
            <span className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-semibold ${
              shiftType === "DAY" ? "bg-yellow-100 text-yellow-700" : "bg-indigo-100 text-indigo-700"
            }`}>
              {shiftType} Shift
            </span>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-2 justify-center">
        {(["ALL", "UNPAID", "MPESA", "CASH", "PARTIAL", "VOID", "BATCH", "MARKED_UNPAID"] as OrderTab[]).map((tab) => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
              activeTab === tab
                ? TAB_COLORS[tab].active
                : `bg-gray-50 ${TAB_COLORS[tab].inactive}`
            }`}
          >
            {TAB_LABELS[tab]}
            {tab === "MARKED_UNPAID" && counts[tab] > 0 ? (
              <span
                title={`${counts[tab]} marked-unpaid order${counts[tab] !== 1 ? "s" : ""} awaiting reconciliation`}
                className="ml-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white"
              >
                {counts[tab]}
              </span>
            ) : (
              <span className="ml-1.5 opacity-70">({counts[tab]})</span>
            )}
          </button>
        ))}
      </div>

      {!loading && !error && (
        <>
          <DataTable
            columns={columnsForOrdersTab(activeTab, Boolean(shiftType))}
            data={displayedOrders}
            renderCell={renderCell}
            keyExtractor={(order) => order.id}
            emptyMessage="No orders found"
            header={
              <div className="flex items-center justify-between gap-2 w-full">
                <div className="flex items-center gap-2 flex-1">
                  <Input
                    placeholder="Search by order number..."
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    className="max-w-sm"
                  />
                  {!shiftType && (
                    <DatePicker
                      value={selectedDate}
                      onChange={setSelectedDate}
                      placeholder="Filter by date"
                    />
                  )}
                </div>

              </div>
            }
            pagination={{
              currentPage,
              totalPages,
              onPrev: goToPrevPage,
              onNext: goToNextPage,
              canPrev: currentPage > 1,
              canNext: currentPage < totalPages,
            }}
          />
        </>
      )}

      <Dialog open={detailOrder !== null} onOpenChange={(open) => { if (!open) setDetailOrder(null) }}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Order #{detailOrder?.orderNumber}</DialogTitle>
            <DialogDescription>Order details and items</DialogDescription>
          </DialogHeader>

          {detailOrder && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 rounded-lg border border-admin-card-border bg-admin-content p-4 text-sm">
                <div className="text-admin-muted">Meal</div>
                <div className="font-medium">{detailOrder.mealType}</div>
                <div className="text-admin-muted">Waiter</div>
                <div className="font-medium">{detailOrder.User?.name ?? "—"}</div>
                <div className="text-admin-muted">Date</div>
                <div className="font-medium">{formatDate(detailOrder.createdAt)}</div>
                <div className="text-admin-muted">Payment</div>
                <div className="font-medium">
                  {formatPaymentMethod(detailOrder.paymentMethod)}
                  {isPartialMethod(detailOrder.paymentMethod) && detailOrder.isPaid && (
                    <span className="block text-xs font-normal text-admin-muted">
                      M-Pesa {money(detailOrder.mpesaAmount ?? 0)} · Cash {money(detailOrder.cashAmount ?? 0)}
                    </span>
                  )}
                </div>
                <div className="text-admin-muted">Status</div>
                <div className="font-medium">
                  <div className="flex items-center gap-1.5">
                    <StatusBadge isPaid={detailOrder.isPaid} />
                    <MarkedByBadge order={detailOrder} roles={roleByUserId} names={nameByUserId} />
                  </div>
                </div>
                <div className="text-admin-muted">Customer</div>
                <div className="font-medium">
                  {detailOrder.Customer
                    ? detailOrder.Customer.phone
                      ? `${detailOrder.Customer.name} (${detailOrder.Customer.phone})`
                      : detailOrder.Customer.name
                    : "—"}
                </div>
              </div>

              <div className="space-y-2">
                {(detailOrder.OrderItem ?? []).map((item) => {
                  const starch = item.Starch
                  const vegetable = item.Vegetable
                  const unitPrice = Number(item.price)
                  const starchPrice = Number(starch?.price ?? 0)
                  const vegetablePrice = Number(vegetable?.price ?? 0)
                  const lineTotal = (unitPrice + starchPrice + vegetablePrice) * item.qty
                  return (
                    <div
                      key={`${item.orderId}-${item.menuId}`}
                      className="rounded-lg border border-admin-card-border p-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="font-medium">{item.name}</div>
                          <div className="mt-0.5 text-xs text-admin-muted">
                            {item.qty} x {money(unitPrice)}
                          </div>
                        </div>
                        <div className="font-semibold shrink-0">{money(lineTotal)}</div>
                      </div>
                      {(starch || vegetable) && (
                        <div className="mt-2 space-y-1 border-t border-admin-card-border/70 pt-2">
                          {starch && <AccompanimentLine name={starch.name} price={starchPrice} />}
                          {vegetable && <AccompanimentLine name={vegetable.name} price={vegetablePrice} />}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>

              <div className="space-y-1 rounded-lg bg-admin-accent/10 p-4">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-admin-muted">Sub-Total</span>
                  <span className="font-medium">{money(detailOrder.itemsPrice)}</span>
                </div>
                <div className="flex items-center justify-between border-t border-admin-accent/20 pt-2">
                  <span className="font-medium text-admin-header-text">Total</span>
                  <span className="text-lg font-bold text-admin-header-text">{money(detailOrder.totalPrice)}</span>
                </div>
              </div>
            </div>
          )}

          <DialogFooter showCloseButton />
        </DialogContent>
      </Dialog>

      <CustomerPickerDialog
        open={pickerOrder !== null}
        onOpenChange={(next) => { if (!next) setPickerOrder(null) }}
        onSelect={(customer) => handleAssignCustomer(customer.id)}
        disabledReason={pickerOrder?.isPaid || pickerOrder?.isVoid
          ? "This order is already settled or voided, so a customer cannot be attached."
          : undefined}
      />
    </div>
  )
}

function VoidEntryView({ onSelectShift, onBack, isCashier, currentstring }: { onSelectShift: (shiftType: string | undefined, operationDay?: string) => void; onBack: () => void; isCashier: boolean; currentstring?: string }) {
  const [shiftConfigs, setShiftConfigs] = useState<{ id: string; type: string; autoOpenTime: string; autoCloseTime: string; isActive: boolean }[]>([])
  const [opDays, setOpDays] = useState<Record<string, string>>({})
  const [configsLoading, setConfigsLoading] = useState(true)
  const { shiftTypeById: preloadShiftTypeById, shiftOpDayById: preloadShiftOpDayById, isLoading: preloadLoading } = useCashierPreload()

  // Fetch shift configs (always needed for schedules) - independent of preload
  useEffect(() => {
    let cancelled = false
    async function loadConfigs() {
      setConfigsLoading(true)
      try {
        const configs = await getShiftConfigs()
        if (cancelled) return
        setShiftConfigs(configs)
      } catch {
        /* ignore */
      } finally {
        if (!cancelled) setConfigsLoading(false)
      }
    }
    void loadConfigs()
    return () => { cancelled = true }
  }, [])

  // Use preloaded data for shifts when available
  useEffect(() => {
    if (preloadShiftTypeById.size > 0 && preloadShiftOpDayById.size > 0) {
      // Build opDays from preloaded shift data
      const byType: Record<string, string> = {}
      preloadShiftTypeById.forEach((type, shiftId) => {
        const day = preloadShiftOpDayById.get(shiftId)
        if (day) {
          const existing = byType[type]
          if (!existing || day > existing) byType[type] = day
        }
      })
      setOpDays(byType)
    }
  }, [preloadShiftTypeById, preloadShiftOpDayById])

  // Fallback: if preload never completes, fetch shifts
  useEffect(() => {
    if (preloadLoading) return // wait for preload to finish or fail
    if (preloadShiftTypeById.size === 0 || preloadShiftOpDayById.size === 0) {
      let cancelled = false
      async function fallbackLoad() {
        try {
          const shifts = await listShifts()
          if (cancelled) return
          const byType: Record<string, string> = {}
          for (const s of shifts) {
            const existing = byType[s.type]
            if (!existing || s.operationDay > existing) byType[s.type] = s.operationDay
          }
          for (const s of shifts) {
            if (s.isOpen) byType[s.type] = s.operationDay
          }
          setOpDays(byType)
        } catch {
          /* ignore */
        }
      }
      void fallbackLoad()
      return () => { cancelled = true }
    }
  }, [preloadLoading, preloadShiftTypeById, preloadShiftOpDayById])

  function isDisabled(shift: string) {
    if (isCashier && !!currentstring && shift !== currentstring) return true
    if (!opDays[shift]) return true
    return false
  }
  const activeConfigs = shiftConfigs
    .filter((c) => c.isActive)
    .sort((a, b) => {
      if (currentstring && a.type === currentstring) return -1
      if (currentstring && b.type === currentstring) return 1
      return b.autoOpenTime.localeCompare(a.autoOpenTime)
    })
  // Show loading only while shift configs are loading AND preload data isn't ready
  const showLoading = configsLoading && (preloadLoading || preloadShiftTypeById.size === 0)

  return (
    <div className="space-y-4">
      {showLoading ? (
        <div className="flex items-center justify-center min-h-[220px]">
          <LoadingSpinner size="lg" text="Loading shifts…" />
        </div>
      ) : (
        <>
          <div className="relative flex items-center justify-center">
            <div className="absolute left-0">
              <BackButton onClick={onBack} />
            </div>
            {activeConfigs.length > 0 && <Heading as="h2" className="text-admin-header-text text-center text-xl">Select Shift Voids</Heading>}
          </div>
          {activeConfigs.length === 0 && (
            <Card className="border-red-500/30 bg-red-50/40 shadow-red-100/40">
              <CardContent className="p-5 flex flex-col items-center gap-2 text-center">
                <Lock className="h-6 w-6 text-red-600" />
                <p className="text-sm font-semibold text-red-700">No shifts configured</p>
                <p className="text-xs text-red-600/80">Contact manager to configure shift schedules.</p>
              </CardContent>
            </Card>
          )}
          {activeConfigs.length > 0 && (
            <ShiftEntryRow>
          {activeConfigs.map((c) => (
            <ShiftEntryCard
              key={c.id}
              title={`${c.type} Shift Voids`}
              description="Voidable orders for this shift"
              icon={XCircle}
              iconWrapClassName="bg-red-500/10"
              iconClassName="text-red-600"
              operationDay={opDays[c.type]}
              timeRange={shiftTimeRange(c.autoOpenTime, c.autoCloseTime)}
              isOpen={currentstring === c.type}
              disabled={isDisabled(c.type)}
              onClick={() => onSelectShift(c.type, opDays[c.type])}
            />
          ))}
        </ShiftEntryRow>
          )}
        </>
      )}
    </div>
  )
}

type VoidFeedbackKind = "success" | "already" | "closed-shift" | "error"

interface VoidFeedback {
  kind: VoidFeedbackKind
  orderNumber?: number
  message?: string
}

const VOID_FEEDBACK_STYLES: Record<VoidFeedbackKind, {
  content: string
  iconWrap: string
  icon: string
  title: string
  desc: string
  button: string
}> = {
  success: {
    content: "border-green-300 bg-green-50",
    iconWrap: "bg-green-100",
    icon: "text-green-600",
    title: "text-green-700",
    desc: "text-green-700/90",
    button: "bg-green-600 text-white hover:bg-green-700",
  },
  already: {
    content: "border-amber-300 bg-amber-50",
    iconWrap: "bg-amber-100",
    icon: "text-amber-600",
    title: "text-amber-700",
    desc: "text-amber-700/90",
    button: "bg-amber-600 text-white hover:bg-amber-700",
  },
  "closed-shift": {
    content: "border-amber-300 bg-amber-50",
    iconWrap: "bg-amber-100",
    icon: "text-amber-600",
    title: "text-amber-700",
    desc: "text-amber-700/90",
    button: "bg-amber-600 text-white hover:bg-amber-700",
  },
  error: {
    content: "border-red-300 bg-red-50",
    iconWrap: "bg-red-100",
    icon: "text-red-600",
    title: "text-red-700",
    desc: "text-red-700/90",
    button: "bg-red-600 text-white hover:bg-red-700",
  },
}

function VoidFeedbackDialog({ feedback, onClose }: { feedback: VoidFeedback | null; onClose: () => void }) {
  const kind = feedback?.kind ?? "success"
  const styles = VOID_FEEDBACK_STYLES[kind]
  const title =
    kind === "success" ? "Order Voided"
      : kind === "already" ? "Order Already Voided"
        : kind === "closed-shift" ? "Closed Shift — Void Not Allowed"
          : "Void Failed"
  const description =
    kind === "success" ? `Order #${feedback?.orderNumber} was successfully voided.`
      : kind === "already" ? `Order #${feedback?.orderNumber} was already voided and has been removed from the list of voidable orders.`
        : kind === "closed-shift"
          ? `Order #${feedback?.orderNumber} does not belong to the active shift, so it cannot be voided here.`
          : feedback?.message ?? "The order could not be voided."

  return (
    <Dialog open={feedback !== null} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className={cn("sm:max-w-md", styles.content)}>
        <DialogHeader className="items-center text-center sm:text-center">
          <div className={cn("mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full", styles.iconWrap)}>
            {kind === "success"
              ? <CheckCircle2 className={cn("h-6 w-6", styles.icon)} />
              : <AlertTriangle className={cn("h-6 w-6", styles.icon)} />}
          </div>
          <DialogTitle className={cn("w-full text-center", styles.title)}>{title}</DialogTitle>
          <DialogDescription className={cn("w-full text-center", styles.desc)}>{description}</DialogDescription>
        </DialogHeader>
        {kind === "closed-shift" && (
          <div className="rounded-lg border border-amber-200 bg-white/70 p-3 text-left text-xs text-amber-800">
            <p className="font-semibold">Next steps for the manager:</p>
            <ol className="mt-1 list-decimal space-y-1 pl-4">
              <li>Wait for the current shift to close. This order will then be marked as <strong>System Marked</strong> (unpaid).</li>
              <li>Open <strong>Cashier → Customer Debts</strong> and select the shift and date.</li>
              <li>Open the <strong>System Marked</strong> waiter list, then void the order from there.</li>
            </ol>
          </div>
        )}
        <DialogFooter className="sm:justify-center">
          <Button className={styles.button} onClick={onClose}>OK</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function VoidView({ shiftType, operationDay }: { shiftType?: string; operationDay?: string }) {
  const user = useAuthStore((s) => s.user)
  const isCashier = isPlainCashier(user)

  const [orders, setOrders] = useState<Order[]>([])
  const [shiftOpDayById, setShiftOpDayById] = useState<Map<string, string>>(new Map())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [searchInput, setSearchInput] = useState("")
  const [selectedDate, setSelectedDate] = useState<Date | null>(null)
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null)
  const [voidReason, setVoidReason] = useState("")
  const [voiding, setVoiding] = useState(false)
  const [voidFeedback, setVoidFeedback] = useState<VoidFeedback | null>(null)
  const [currentPage, setCurrentPage] = useState(1)
  const DISPLAY_PAGE_SIZE = 15
  const scopedDay = operationDay?.split("T")[0]

  // Load all voidable orders for the scope once (lean), then paginate in
  // memory. Silent on live events so a new order never blanks the list the
  // manager is working through.
  const loadVoid = useCallback(async (options?: { silent?: boolean }) => {
    const silent = options?.silent === true
    if (!silent) setLoading(true)
    try {
      const [result, shiftsData] = await Promise.all([
        getOrders({ operationDay: scopedDay, lean: true, unpaidOnly: true }),
        listShifts()
      ])
      const allOrders = 'orders' in result ? result.orders : result
      const shiftTypeById = new Map(shiftsData.map((s) => [s.id, s.type]))
      const shiftOpDayByIdMap = new Map(shiftsData.map((s) => [s.id, s.operationDay.split("T")[0]]))
      const voidableOrders = allOrders.filter((o) => !o.isPaid && !o.isVoid)
      const filteredOrders = shiftType
        ? voidableOrders.filter(
            (o) =>
              o.shiftId &&
              shiftTypeById.get(o.shiftId) === shiftType &&
              (!scopedDay || shiftOpDayByIdMap.get(o.shiftId) === scopedDay)
          )
        : voidableOrders

      setOrders(filteredOrders)
      setShiftOpDayById(shiftOpDayByIdMap)
    } catch (err) {
      if (!silent) setError(err instanceof Error ? err.message : "Failed to load orders")
      else console.warn("Silent void-list refresh failed:", err)
    } finally {
      if (!silent) setLoading(false)
    }
  }, [shiftType, scopedDay])

  useEffect(() => {
    if (isCashier) return
    void loadVoid()
  }, [isCashier, loadVoid])

  useLiveRefresh(
    ["order.created", "order.paid", "order.voided", "order.unpaid-ack", "order.unpaid-ack-undo", "order.customer-assigned", "order.customer-unassigned"],
    isCashier ? () => {} : () => { void loadVoid({ silent: true }) }
  )

  const { matches: searchMatches } = useOrderNumberSearch(searchInput, 300, { unpaidOnly: true })
  const searchMatchIds = useMemo(() => new Set(searchMatches.map((o) => o.id)), [searchMatches])
  const { matches: dateMatches } = useOrderDateFilter(selectedDate, shiftType)
  const dateMatchIds = useMemo(() => new Set(dateMatches.map((o) => o.id)), [dateMatches])
  const searchableOrders = useMemo(
    () => mergeOrderLists(mergeOrderMatches(orders, searchMatches), dateMatches)
      .filter((o) => !o.isPaid && !o.isVoid),
    [orders, searchMatches, dateMatches]
  )

  const filtered = useMemo(() => {
    let source = searchableOrders
    if (searchInput) {
      const q = searchInput.toLowerCase()
      source = source.filter((o) => String(o.orderNumber).includes(q))
    }
    if (!shiftType && selectedDate) {
      const selectedStr = selectedDate.toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" })
      source = source.filter((o) => {
        if (searchMatchIds.has(o.id)) return true
        if (dateMatchIds.has(o.id)) return true
        const orderShiftOpDay = o.shiftId ? shiftOpDayById.get(o.shiftId) : undefined
        return orderShiftOpDay === selectedStr
      })
    }
    source.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    return source
  }, [searchableOrders, searchInput, selectedDate, shiftType, shiftOpDayById, searchMatchIds, dateMatchIds])

  // Pagination: slice filtered data for current page
  const totalPages = Math.max(1, Math.ceil(filtered.length / DISPLAY_PAGE_SIZE))
  const displayedOrders = useMemo(() => {
    const start = (currentPage - 1) * DISPLAY_PAGE_SIZE
    return filtered.slice(start, start + DISPLAY_PAGE_SIZE)
  }, [filtered, currentPage])

  const goToPrevPage = () => setCurrentPage(p => Math.max(1, p - 1))
  const goToNextPage = () => setCurrentPage(p => Math.min(totalPages, p + 1))

  // Reset to page 1 when filters change (search, date)
  useEffect(() => {
    setCurrentPage(1)
  }, [searchInput, selectedDate, shiftType, operationDay])

  if (isCashier) {
    return (
      <div className="space-y-4">
        <Heading as="h2" className="text-admin-header-text text-center text-xl">Void Order</Heading>
        <Card className="p-6 text-center border-gray-300 bg-gray-50">
          <Lock size={48} className="mx-auto text-gray-400 mb-4" />
          <Heading as="h3" className="text-lg text-gray-600 mb-2">Manager Only</Heading>
          <p className="text-gray-500">Void order functionality requires manager role.</p>
          <p className="text-xs text-gray-400 mt-2">Contact your manager to void orders.</p>
        </Card>
      </div>
  )
}

  // List rows are lean; show the dialog immediately, then load line items.
  async function openVoid(order: Order) {
    setSelectedOrder(order)
    if (order.OrderItem) return
    try {
      const full = await getOrder(order.id)
      setSelectedOrder((current) => (current?.id === full.id ? full : current))
    } catch {
      /* keep the lean row if hydration fails */
    }
  }

  async function handleVoidOrder() {
    if (!selectedOrder || !user) return
    const orderId = selectedOrder.id
    const orderNumber = selectedOrder.orderNumber
    setVoiding(true)
    try {
      await voidOrder(orderId, user.id, voidReason || undefined)
      // Drop the row locally and clear the search so a server-side search hit
      // (which still holds the pre-void snapshot) cannot merge it back in.
      setOrders((prev) => prev.filter((o) => o.id !== orderId))
      setSelectedOrder(null)
      setVoidReason("")
      setSearchInput("")
      setVoidFeedback({ kind: "success", orderNumber })
    } catch (err) {
      setSelectedOrder(null)
      setVoidReason("")
      if (isAlreadyVoidedError(err)) {
        setOrders((prev) => prev.filter((o) => o.id !== orderId))
        setSearchInput("")
        void loadVoid({ silent: true })
        setVoidFeedback({ kind: "already", orderNumber })
      } else if (isClosedShiftVoidError(err)) {
        setVoidFeedback({ kind: "closed-shift", orderNumber })
      } else {
        setVoidFeedback({
          kind: "error",
          orderNumber,
          message: err instanceof Error ? err.message : "Failed to void order",
        })
      }
    } finally {
      setVoiding(false)
    }
  }

  const VOID_COLUMNS: Column[] = [
    { label: "Order #", key: "orderNumber" },
    { label: "Meal", key: "mealType" },
    { label: "Waiter", key: "waiter" },
    { label: "Total", key: "totalPrice", align: "right" },
    { label: "Date", key: "createdAt" },
    { label: "Void Order", key: "action", isAction: true, align: "center" },
  ]

  function renderCell(order: Order, column: Column): ReactNode {
    switch (column.key) {
      case "orderNumber":
        return <span className="font-semibold">#{order.orderNumber}</span>
      case "mealType":
        return order.mealType
      case "waiter":
        return order.User?.name ?? "—"
      case "totalPrice":
        return <span className="font-medium">{money(order.totalPrice)}</span>
      case "createdAt":
        return formatDate(order.createdAt)
      case "action":
        return (
          <div className="flex justify-center">
            <Button
              variant="destructive"
              size="sm"
              onClick={() => void openVoid(order)}
            >
              <Ban />
              Void
            </Button>
          </div>
        )
      default:
        return null
    }
  }

  return (
    <div className="space-y-4">
      {loading && (
        <div className="flex items-center justify-center py-8">
          <LoadingSpinner text="Loading Voids" />
        </div>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}

      {!loading && !error && (
        <div className="flex items-center justify-center gap-2 mb-4">
          <Heading as="h2" className="text-admin-header-text text-xl">
            {shiftType ? `${shiftType} Shift Voids` : "Void Order"}
          </Heading>
          {shiftType && (
            <span className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-semibold ${
              shiftType === "DAY" ? "bg-yellow-100 text-yellow-700" : "bg-indigo-100 text-indigo-700"
            }`}>
              {shiftType} Shift
            </span>
          )}
        </div>
      )}

      {!loading && !error && (
        <>
          <DataTable
            columns={VOID_COLUMNS}
            data={displayedOrders}
            renderCell={renderCell}
            keyExtractor={(order) => order.id}
            emptyMessage="No voidable orders found"
            header={
              <div className="flex items-center justify-between gap-2 w-full">
                <div className="flex items-center gap-2 flex-1">
                  <Input
                    placeholder="Search by order number..."
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    className="max-w-sm"
                  />
                  {!shiftType && (
                    <DatePicker
                      value={selectedDate}
                      onChange={setSelectedDate}
                      placeholder="Filter by date"
                    />
                  )}
                </div>

              </div>
            }
            pagination={{
              currentPage,
              totalPages,
              onPrev: goToPrevPage,
              onNext: goToNextPage,
              canPrev: currentPage > 1,
              canNext: currentPage < totalPages,
            }}
          />
        </>
      )}

      <VoidOrderDialog
        open={selectedOrder !== null}
        onOpenChange={(open) => { if (!open) { setSelectedOrder(null); setVoidReason("") } }}
        order={selectedOrder ? {
          orderNumber: selectedOrder.orderNumber,
          waiterName: selectedOrder.User?.name ?? "—",
          totalPrice: Number(selectedOrder.totalPrice),
          items: (selectedOrder.OrderItem ?? []).map((item) => {
            const accomp = [item.Starch?.name, item.Vegetable?.name].filter(Boolean).join(", ")
            return {
              key: `${item.orderId}-${item.menuId}-${item.starchId ?? ""}-${item.vegetableId ?? ""}`,
              name: item.name,
              qty: item.qty,
              price: Number(item.price),
              accompaniments: accomp || undefined,
            }
          }),
        } : null}
        reason={voidReason}
        onReasonChange={setVoidReason}
        onConfirm={handleVoidOrder}
        processing={voiding}
      />

      <VoidFeedbackDialog feedback={voidFeedback} onClose={() => setVoidFeedback(null)} />
    </div>
  )
}

function PaymentEntryView({ onSelectShift, onBack, isCashier, currentstring }: { onSelectShift: (shiftType: string | undefined, operationDay?: string) => void; onBack: () => void; isCashier: boolean; currentstring?: string }) {
  const [shiftConfigs, setShiftConfigs] = useState<{ id: string; type: string; autoOpenTime: string; autoCloseTime: string; isActive: boolean }[]>([])
  const [opDays, setOpDays] = useState<Record<string, string>>({})
  const [unpaidCount, setUnpaidCount] = useState(0)
  const [configsLoading, setConfigsLoading] = useState(true)
  const { orders: preloadOrders, shiftTypeById: preloadShiftTypeById, shiftOpDayById: preloadShiftOpDayById, isLoading: preloadLoading } = useCashierPreload()

  // Fetch shift configs (always needed for schedules) - independent of preload
  useEffect(() => {
    let cancelled = false
    async function loadConfigs() {
      setConfigsLoading(true)
      try {
        const configs = await getShiftConfigs()
        if (cancelled) return
        setShiftConfigs(configs)
      } catch {
        /* ignore */
      } finally {
        if (!cancelled) setConfigsLoading(false)
      }
    }
    void loadConfigs()
    return () => { cancelled = true }
  }, [])

  // Use preloaded data for shifts and unpaid count when available
  useEffect(() => {
    if (preloadOrders.length > 0 && preloadShiftTypeById.size > 0 && preloadShiftOpDayById.size > 0) {
      // Calculate unpaid count from preloaded orders
      const unpaid = preloadOrders.filter((o) => !o.isPaid && !o.isVoid).length
      setUnpaidCount(unpaid)

      // Build opDays from preloaded shift data
      const byType: Record<string, string> = {}
      preloadShiftTypeById.forEach((type, shiftId) => {
        const day = preloadShiftOpDayById.get(shiftId)
        if (day) {
          const existing = byType[type]
          if (!existing || day > existing) byType[type] = day
        }
      })
      setOpDays(byType)
    }
  }, [preloadOrders, preloadShiftTypeById, preloadShiftOpDayById])

  // Fallback: if preload never completes, fetch shifts and count
  useEffect(() => {
    if (preloadLoading) return // wait for preload to finish or fail
    if (preloadOrders.length === 0 || preloadShiftTypeById.size === 0 || preloadShiftOpDayById.size === 0) {
      let cancelled = false
      async function fallbackLoad() {
        try {
          const [count, shifts] = await Promise.all([
            getUnpaidOrderCount(),
            listShifts(),
          ])
          if (cancelled) return
          setUnpaidCount(count)
          const byType: Record<string, string> = {}
          for (const s of shifts) {
            const existing = byType[s.type]
            if (!existing || s.operationDay > existing) byType[s.type] = s.operationDay
          }
          for (const s of shifts) {
            if (s.isOpen) byType[s.type] = s.operationDay
          }
          setOpDays(byType)
        } catch {
          /* ignore */
        }
      }
      void fallbackLoad()
      return () => { cancelled = true }
    }
  }, [preloadLoading, preloadOrders, preloadShiftTypeById, preloadShiftOpDayById])

  function isDisabled(shift: string) {
    if (isCashier && !!currentstring && shift !== currentstring) return true
    if (!opDays[shift]) return true
    return false
  }
  const activeConfigs = shiftConfigs
    .filter((c) => c.isActive)
    .sort((a, b) => {
      if (currentstring && a.type === currentstring) return -1
      if (currentstring && b.type === currentstring) return 1
      return b.autoOpenTime.localeCompare(a.autoOpenTime)
    })
  // Show loading only while shift configs are loading AND preload data isn't ready
  const showLoading = configsLoading && (preloadLoading || preloadOrders.length === 0)

  return (
    <div className="space-y-4">
      {showLoading ? (
        <div className="flex items-center justify-center min-h-[220px]">
          <LoadingSpinner size="lg" text="Loading shifts…" />
        </div>
      ) : (
        <>
          <div className="relative flex items-center justify-center">
            <div className="absolute left-0">
              <BackButton onClick={onBack} />
            </div>
            {activeConfigs.length > 0 && <Heading as="h2" className="text-admin-header-text text-center text-xl">Select Shift Payments</Heading>}
          </div>
          {activeConfigs.length === 0 && (
            <Card className="border-red-500/30 bg-red-50/40 shadow-red-100/40">
              <CardContent className="p-5 flex flex-col items-center gap-2 text-center">
                <Lock className="h-6 w-6 text-red-600" />
                <p className="text-sm font-semibold text-red-700">No shifts configured</p>
                <p className="text-xs text-red-600/80">Contact manager to configure shift schedules.</p>
              </CardContent>
            </Card>
          )}
          {activeConfigs.length > 0 && (
            <ShiftEntryRow>
          {activeConfigs.map((c) => (
            <ShiftEntryCard
              key={c.id}
              title={`${c.type} Shift Payments`}
              description="New, unpaid & dept orders"
              icon={Wallet}
              iconWrapClassName="bg-yellow-500/10"
              iconClassName="text-yellow-600"
              operationDay={opDays[c.type]}
              timeRange={shiftTimeRange(c.autoOpenTime, c.autoCloseTime)}
              isOpen={currentstring === c.type}
              disabled={isDisabled(c.type)}
              onClick={() => onSelectShift(c.type, opDays[c.type])}
            />
          ))}
          <ShiftEntryCard
            title="All Shifts"
            description="Every unpaid order from every shift"
            icon={Wallet}
            iconWrapClassName="bg-brand-green/10"
            iconClassName="text-brand-green"
            showDate={false}
            timeRange="No shift scope"
            isOpen={false}
            disabled={false}
            badge={unpaidCount}
            onClick={() => onSelectShift(undefined, undefined)}
          />
        </ShiftEntryRow>
          )}
        </>
      )}
    </div>
  )
}

function PaymentView({ shiftType, operationDay }: { shiftType?: string; operationDay?: string }) {
  const [orders, setOrders] = useState<Order[]>([])
  const [shiftOpDayById, setShiftOpDayById] = useState<Map<string, string>>(new Map())
  const [shiftTypeById, setShiftTypeById] = useState<Map<string, string>>(new Map())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [wizardOpen, setWizardOpen] = useState(false)
  const [wizardStep, setWizardStep] = useState<1 | 2>(1)
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodValue | null>(null)
  const [selectedOrders, setSelectedOrders] = useState<Order[]>([])
  const [orderSearch, setOrderSearch] = useState("")
  const [selectedDate, setSelectedDate] = useState<Date | null>(null)
  const [processing, setProcessing] = useState(false)
  const [payOrder, setPayOrder] = useState<Order | null>(null)
  const [payMethod, setPayMethod] = useState<PaymentMethodValue | null>(null)
  const [payProcessing, setPayProcessing] = useState(false)
  // Keyed portions for M-Pesa + Cash partial payments, as raw input strings;
  // blank reads as 0 and they must reconcile with the total to confirm.
  const [payMpesaAmount, setPayMpesaAmount] = useState("")
  const [payCashAmount, setPayCashAmount] = useState("")
  const [batchMpesaTotal, setBatchMpesaTotal] = useState("")
  const [batchCashTotal, setBatchCashTotal] = useState("")
  const [payCategory, setPayCategory] = useState<"NEW" | "MARKED">("NEW")
  // Inside the Marked Unpaid tab: split by who acknowledged the debt — a user
  // (cashier/manager) during service, or the scheduler at shift close.
  const [markedSource, setMarkedSource] = useState<"CASHIER" | "SYSTEM">("CASHIER")
  const [unpaidPickerOrder, setUnpaidPickerOrder] = useState<Order | null>(null)
  const [markingUnpaidId, setMarkingUnpaidId] = useState<string | null>(null)
  // Orders view exposes assign/remove/undo on its marked-unpaid rows; Payment
  // mirrors it so the cashier can act on a parked order from either table.
  const [customerPickerOrder, setCustomerPickerOrder] = useState<Order | null>(null)
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null)
  // Arrivals that landed while the cashier was scrolled away from the newest
  // row — surfaced as a jump button instead of a forced scroll.
  const [newOrderCount, setNewOrderCount] = useState(0)
  const tableBodyRef = useRef<HTMLDivElement | null>(null)
  const user = useAuthStore((s) => s.user)
  const roleByUserId = useUserRoles()
  const nameByUserId = useUserNames()
  // Refs keep loadPayment stable (no `orders` dep → no reload loop) while still
  // letting the arrival counter diff against the rows currently on screen.
  const ordersRef = useRef<Order[]>([])
  const payCategoryRef = useRef(payCategory)
  const markedSourceRef = useRef(markedSource)
  useEffect(() => { ordersRef.current = orders }, [orders])
  useEffect(() => { payCategoryRef.current = payCategory }, [payCategory])
  useEffect(() => { markedSourceRef.current = markedSource }, [markedSource])

  // Load every unpaid order for the scope once (lean), then paginate in
  // memory. Silent on live events: a waiter placing an order adds a row to the
  // table in place, with no unmount, no "Loading orders..." flash, and no
  // interruption to a payment dialog the cashier already has open.
  // Returns how many rows newly appeared in the category the cashier is
  // looking at, so a caller can tell a genuinely new order from a row that
  // was already listed (an order for another shift, or one that belongs to
  // the other category, must not count).
  const loadPayment = useCallback(async (options?: { silent?: boolean }): Promise<number> => {
    const silent = options?.silent === true
    if (!silent) setLoading(true)
    try {
      const scopedDay = operationDay?.split("T")[0]
      const [result, shiftsData] = await Promise.all([
        getOrders({ operationDay: scopedDay, lean: true, unpaidOnly: true }),
        listShifts()
      ])
      const allOrders = 'orders' in result ? result.orders : result

      const shiftTypeById = new Map(shiftsData.map((s) => [s.id, s.type]))
      const shiftOpDayByIdMap = new Map(shiftsData.map((s) => [s.id, s.operationDay.split("T")[0]]))
      const unpaidOrders = allOrders.filter((o) => !o.isPaid && !o.isVoid)
      const filteredOrders = shiftType
        ? unpaidOrders.filter(
            (o) =>
              o.shiftId &&
              shiftTypeById.get(o.shiftId) === shiftType &&
              (!scopedDay || shiftOpDayByIdMap.get(o.shiftId) === scopedDay)
          )
        : unpaidOrders

      // Rows the cashier can actually see in the active category, before and
      // after the refresh — the difference is what genuinely arrived.
      const inCategory = (rows: Order[]) =>
        payCategoryRef.current === "NEW"
          ? rows.filter((o) => !o.unpaidAcknowledged)
          : rows.filter((o) => o.unpaidAcknowledged)
      const visibleBefore = new Set(inCategory(ordersRef.current).map((o) => o.id))
      const added = inCategory(filteredOrders).filter((o) => !visibleBefore.has(o.id)).length

      setOrders(filteredOrders)
      setShiftOpDayById(shiftOpDayByIdMap)
      setShiftTypeById(shiftTypeById)
      return added
    } catch (err) {
      if (!silent) setError(err instanceof Error ? err.message : "Failed to load orders")
      else console.warn("Silent payment-list refresh failed:", err)
      return 0
    } finally {
      if (!silent) setLoading(false)
    }
  }, [shiftType, operationDay])

  // Full reload whenever the scope changes (tab/shift/day); live events use the
  // silent refresh inside useLiveRefresh below.
  useEffect(() => {
    void loadPayment()
  }, [loadPayment])

  // New orders sort newest-first, so a fresh order lands on row 1. When the
  // cashier has scrolled down inside the list they would not see it —
  // and auto-scrolling would re-create the very interruption we removed. So we
  // count arrivals instead and offer a "N new orders" button to jump to them.
  // A brand-new order only needs the one row: fetch it and prepend, instead of
  // re-querying the whole list on every arrival. All other events change rows
  // already on screen (paid/voided/ack/customer), so they do a scoped refetch.
  useLiveRefresh(
    ["order.created", "order.paid", "order.voided", "order.unpaid-ack", "order.unpaid-ack-undo", "order.customer-assigned", "order.customer-unassigned"],
    (event) => {
      if (event.type === "order.created" && event.orderId) {
        void prependNewOrder(event.orderId)
        return
      }
      void loadPayment({ silent: true })
    }
  )

  async function prependNewOrder(orderId: string) {
    try {
      const full = await getOrder(orderId)
      if (full.isPaid || full.isVoid) return
      const scopedDay = operationDay?.split("T")[0]
      const belongsToScope =
        (!shiftType || (full.shiftId ? shiftTypeById.get(full.shiftId) === shiftType : false)) &&
        (!scopedDay || (full.shiftId ? shiftOpDayById.get(full.shiftId) === scopedDay : false))
      if (!belongsToScope) return
      const inThisCategory =
        payCategoryRef.current === "NEW"
          ? !full.unpaidAcknowledged
          : full.unpaidAcknowledged &&
            (markedSourceRef.current === "CASHIER"
              ? full.unpaidAcknowledgedById != null
              : full.unpaidAcknowledgedById == null)
      if (!inThisCategory) return
      if (ordersRef.current.some((o) => o.id === full.id)) return
      setOrders((prev) => (prev.some((o) => o.id === full.id) ? prev : [full, ...prev]))
      const body = tableBodyRef.current
      if (body && body.scrollTop > 0) setNewOrderCount((n) => n + 1)
      else setNewOrderCount(0)
    } catch {
      /* fall back to a scoped refresh if the single-row fetch fails */
      void loadPayment({ silent: true })
    }
  }

  function scrollToNewestOrders() {
    tableBodyRef.current?.scrollTo({ top: 0, behavior: "smooth" })
    setNewOrderCount(0)
  }

  // List rows are lean; open the dialog immediately, then load line items.
  async function openPay(order: Order) {
    setPayOrder(order)
    setPayMethod(null)
    setPayMpesaAmount("")
    setPayCashAmount("")
    if (order.OrderItem) return
    try {
      const full = await getOrder(order.id)
      setPayOrder((current) => (current?.id === full.id ? full : current))
    } catch {
      /* keep the lean row if hydration fails */
    }
  }

  // Scrolling back to the top means the newest rows are visible again, so the
  // jump button has nothing left to offer.
  useEffect(() => {
    const body = tableBodyRef.current
    if (!body) return
    const onScroll = () => {
      if (body.scrollTop <= 0) setNewOrderCount(0)
    }
    body.addEventListener("scroll", onScroll, { passive: true })
    return () => body.removeEventListener("scroll", onScroll)
  }, [loading])

  const { matches: orderSearchMatches } = useOrderNumberSearch(orderSearch)
  const orderSearchMatchIds = useMemo(() => new Set(orderSearchMatches.map((o) => o.id)), [orderSearchMatches])
  const { matches: dateMatches } = useOrderDateFilter(selectedDate, shiftType)
  const dateMatchIds = useMemo(() => new Set(dateMatches.map((o) => o.id)), [dateMatches])
  const searchableOrders = useMemo(
    () => mergeOrderLists(mergeOrderMatches(orders, orderSearchMatches), dateMatches),
    [orders, orderSearchMatches, dateMatches]
  )

  const filtered = useMemo(() => {
    let source = searchableOrders
    if (payCategory === "NEW") {
      source = source.filter((o) => !o.unpaidAcknowledged)
    } else if (payCategory === "MARKED") {
      // Two origins of a parked debt: a human acknowledged it (cashier marking
      // the order unpaid + attaching a customer) or the scheduler auto-marked it
      // at shift close when the cashier never settled it.
      source = source.filter((o) =>
        o.unpaidAcknowledged &&
        (markedSource === "CASHIER"
          ? o.unpaidAcknowledgedById != null
          : o.unpaidAcknowledgedById == null)
      )
    }
    if (orderSearch) {
      const q = orderSearch.toLowerCase()
      source = source.filter((o) => String(o.orderNumber).includes(q))
    }
    if (!shiftType && selectedDate) {
      const selectedStr = selectedDate.toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" })
      source = source.filter((o) => {
        if (orderSearchMatchIds.has(o.id)) return true
        if (dateMatchIds.has(o.id)) return true
        const orderShiftOpDay = o.shiftId ? shiftOpDayById.get(o.shiftId) : undefined
        return orderShiftOpDay === selectedStr
      })
    }
    source.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    return source
  }, [searchableOrders, orderSearch, selectedDate, payCategory, markedSource, shiftType, shiftOpDayById, orderSearchMatchIds, dateMatchIds])

  // The marked-unpaid chase count — the same figure as the sidebar cashier
  // badge, so the number can be traced: sidebar → All Shifts card → this
  // category. Payment view orders are already !isPaid && !isVoid.
  // The marked-unpaid chase counts, split by origin so the two sub-tabs can
  // badge how many debts each holds. Payment view orders are already
  // !isPaid && !isVoid, so only the acknowledgement flag/origin matters.
  const cashierMarkedCount = useMemo(
    () => orders.filter((o) => o.unpaidAcknowledged && o.unpaidAcknowledgedById != null).length,
    [orders]
  )
  const systemMarkedCount = useMemo(
    () => orders.filter((o) => o.unpaidAcknowledged && o.unpaidAcknowledgedById == null).length,
    [orders]
  )
  const markedCount = cashierMarkedCount + systemMarkedCount

  // Payment view shows every order for the scope and keeps growing — nothing is
  // dropped or paged. The body scrolls on small displays, and SSE prepends new
  // arrivals at the top without reloading the page.
  const displayedOrders = filtered

  const accumulatedTotal = useMemo(
    () => selectedOrders.reduce((sum, o) => sum + Number(o.totalPrice), 0),
    [selectedOrders]
  )

  // Live reconciliation of the keyed partial splits; the Confirm buttons stay
  // disabled until these balance, mirroring the PartialSplitFields feedback.
  const singleSplit = validateSplit(
    parseAmountInput(payMpesaAmount),
    parseAmountInput(payCashAmount),
    payOrder ? Number(payOrder.totalPrice) : 0,
  )
  const batchSplit = validateSplit(
    parseAmountInput(batchMpesaTotal),
    parseAmountInput(batchCashTotal),
    accumulatedTotal,
  )

  function openWizard() {
    setWizardStep(1)
    setPaymentMethod(null)
    setSelectedOrders([])
    setOrderSearch("")
    setBatchMpesaTotal("")
    setBatchCashTotal("")
    setWizardOpen(true)
  }

  function toggleOrder(order: Order) {
    setSelectedOrders((prev) =>
      prev.some((o) => o.id === order.id)
        ? prev.filter((o) => o.id !== order.id)
        : [...prev, order]
    )
  }

  async function handleConfirmPayment() {
    if (!paymentMethod || selectedOrders.length === 0) return
    // Partial batch: the keyed totals are poured across the selected orders
    // (sequential fill) so every order row carries its own M-Pesa/cash
    // portions — the report then reads its split straight off the orders.
    const allocationById = isPartialMethod(paymentMethod)
      ? new Map(
          allocateBatchSplit(
            selectedOrders.map((o) => ({ id: o.id, total: Number(o.totalPrice) })),
            parseAmountInput(batchMpesaTotal),
          ).map((a) => [a.id, a]),
        )
      : null
    setProcessing(true)
    try {
      const batchId = crypto.randomUUID()
      await Promise.all(
        selectedOrders.map((o) => {
          const split = allocationById?.get(o.id)
          return updateOrderPayment(
            o.id,
            paymentMethod,
            "BATCH",
            batchId,
            split?.mpesaAmount,
            split?.cashAmount,
          )
        })
      )
      const paidIds = new Set(selectedOrders.map((o) => o.id))
      setOrders((prev) => prev.filter((o) => !paidIds.has(o.id)))
      setWizardOpen(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to process payment")
    } finally {
      setProcessing(false)
    }
  }

  // Marks the order unpaid and attaches the chosen customer in a single call.
  async function handleMarkUnpaidWithCustomer(customerId: string) {
    if (!unpaidPickerOrder || !user) return
    const orderId = unpaidPickerOrder.id
    setMarkingUnpaidId(orderId)
    setError("")
    try {
      await markOrderUnpaidWithCustomer(orderId, user.id, customerId)
      setUnpaidPickerOrder(null)
      await loadPayment({ silent: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to mark order unpaid")
    } finally {
      setMarkingUnpaidId(null)
    }
  }

  async function handleAssignCustomer(customerId: string) {
    if (!customerPickerOrder || !user) return
    setBusyOrderId(customerPickerOrder.id)
    setError("")
    try {
      await assignOrderCustomer(customerPickerOrder.id, customerId, user.id)
      setCustomerPickerOrder(null)
      await loadPayment({ silent: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to assign customer")
    } finally {
      setBusyOrderId(null)
    }
  }

  async function handleUnassignCustomer(order: Order) {
    setBusyOrderId(order.id)
    setError("")
    try {
      await unassignOrderCustomer(order.id)
      await loadPayment({ silent: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove customer")
    } finally {
      setBusyOrderId(null)
    }
  }

  // Undo clears the mark AND the customer link, dropping the order back to the
  // "New Unpaid" category, where it can be re-marked.
  async function handleUndoMarkUnpaid(order: Order) {
    setBusyOrderId(order.id)
    setError("")
    try {
      await unmarkOrderAsUnpaid(order.id)
      await loadPayment({ silent: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to undo mark unpaid")
    } finally {
      setBusyOrderId(null)
    }
  }

  // The New Orders tab never carries an acknowledged-unpaid order, so
  // "Marked By" would always be blank there — it is left out of this set and
  // kept only on the Marked Unpaid columns below.
  const PAYMENT_COLUMNS: Column[] = [
    { label: "Order #", key: "orderNumber" },
    { label: "Meal", key: "mealType" },
    { label: "Waiter", key: "waiter" },
    { label: "Customer", key: "customer" },
    { label: "Total", key: "totalPrice", align: "right" },
    { label: "Date", key: "createdAt" },
    { label: "Action", key: "action", isAction: true },
  ]

  // Mirrors MARKED_UNPAID_COLUMNS in the Orders view so both tables present a
  // parked order identically. Not shared with PAYMENT_COLUMNS, which the New
  // Unpaid category still uses.
  const PAYMENT_MARKED_COLUMNS: Column[] = [
    { label: "Order #", key: "orderNumber" },
    { label: "Customer", key: "customer" },
    { label: "Total", key: "totalPrice", align: "right" },
    { label: "Marked By", key: "markedBy", align: "center" },
    { label: "Action", key: "action", isAction: true },
  ]

  // A shift card scopes to one operation day, so Date repeats the same value on
  // every row. All Shifts spans days and filters by date, so there it stays.
  const newUnpaidColumns = shiftType
    ? PAYMENT_COLUMNS.filter((c) => c.key !== "createdAt")
    : PAYMENT_COLUMNS
  const paymentColumns = payCategory === "MARKED" ? PAYMENT_MARKED_COLUMNS : newUnpaidColumns

  function renderCell(order: Order, column: Column): ReactNode {
    switch (column.key) {
      case "orderNumber":
        return <span className="font-semibold">#{order.orderNumber}</span>
      case "mealType":
        return order.mealType
      case "waiter":
        return order.User?.name ?? "—"
      case "customer":
        return order.Customer ? (
          <span className="text-xs font-medium text-brand-green">{order.Customer.name}</span>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        )
      case "totalPrice":
        return <span className="font-medium">{money(order.totalPrice)}</span>
      case "createdAt":
        return formatDate(order.createdAt)
      case "markedBy":
        return <MarkedByBadge order={order} roles={roleByUserId} names={nameByUserId} />
      case "action":
        return (
          <div className="flex justify-center gap-2">
            <Button
              size="sm"
              className="bg-green-100 text-green-700 hover:bg-green-200 border-green-200"
              onClick={() => { void openPay(order) }}
            >
              <Banknote />
              Pay
            </Button>
            {!order.isPaid && !order.isVoid && !order.unpaidAcknowledged && (
              <Button
                size="sm"
                className="bg-red-600 text-white hover:bg-red-700 border-red-600"
                onClick={() => setUnpaidPickerOrder(order)}
                disabled={markingUnpaidId === order.id}
              >
                {markingUnpaidId === order.id ? "Marking..." : "Mark Unpaid"}
              </Button>
            )}
            {order.unpaidAcknowledged && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setCustomerPickerOrder(order)}
                  disabled={busyOrderId === order.id}
                >
                  {order.Customer ? "Change Customer" : "Assign Customer"}
                </Button>
                {order.Customer && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-red-600 hover:bg-red-50 hover:text-red-700"
                    onClick={() => handleUnassignCustomer(order)}
                    disabled={busyOrderId === order.id}
                  >
                    Remove
                  </Button>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  className="text-amber-700 hover:bg-amber-50 hover:text-amber-800"
                  onClick={() => handleUndoMarkUnpaid(order)}
                  disabled={busyOrderId === order.id}
                >
                  Undo Mark
                </Button>
              </>
            )}
          </div>
        )
      default:
        return null
    }
  }

  const stepLabels = ["Method", "Orders"]

  return (
    <div className="space-y-4">
      {loading && (
        <div className="flex items-center justify-center py-8">
          <LoadingSpinner text="Loading Payments" />
        </div>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}

      {!loading && !error && (
        <>
          <DataTable
            columns={paymentColumns}
            data={displayedOrders}
            renderCell={renderCell}
            keyExtractor={(order) => order.id}
            emptyMessage={
              payCategory === "MARKED"
                ? markedSource === "SYSTEM"
                  ? "No system-marked unpaid orders"
                  : "No cashier-marked unpaid orders"
                : "No unpaid orders found"
            }
            dense
            bodyMaxHeight="calc(100vh - 320px)"
            bodyRef={tableBodyRef}
            header={
              // Row 1: category tabs left, search + actions anchored right. Row 2
              // (Marked Unpaid only): the origin sub-tabs, so the extra controls
              // take their own line instead of crowding the search/Batch row.
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {([
                      { key: "NEW" as const, label: "New Orders" },
                      { key: "MARKED" as const, label: "Marked Unpaid" },
                    ]).map((tab) => (
                      <button
                        key={tab.key}
                        onClick={() => setPayCategory(tab.key)}
                        className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold uppercase transition-colors ${
                          payCategory === tab.key
                            ? tab.key === "NEW"
                              ? "bg-green-100 text-green-700"
                              : "bg-red-100 text-red-700"
                            : tab.key === "NEW"
                            ? "text-green-400 hover:text-green-600"
                            : "text-red-400 hover:text-red-600"
                        }`}
                      >
                        {tab.label}
                        {tab.key === "MARKED" && markedCount > 0 && (
                          <span
                            title={`${markedCount} marked-unpaid order${markedCount !== 1 ? "s" : ""} awaiting reconciliation`}
                            className="ml-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white"
                          >
                            {markedCount}
                          </span>
                        )}
                      </button>
                    ))}

                    {newOrderCount > 0 && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={scrollToNewestOrders}
                        className="border-green-200 bg-green-50 text-green-700 hover:bg-green-100 hover:text-green-800"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                        {newOrderCount} new order{newOrderCount !== 1 ? "s" : ""}
                      </Button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      placeholder="Search by order number..."
                      value={orderSearch}
                      onChange={(e) => setOrderSearch(e.target.value)}
                      className="w-56 sm:w-64"
                    />
                    {!shiftType && (
                      <DatePicker
                        value={selectedDate}
                        onChange={setSelectedDate}
                        placeholder="Filter by date"
                      />
                    )}
                    <Button
                      className="bg-blue-100 text-blue-700 hover:bg-blue-200 border-blue-200"
                      onClick={openWizard}
                    >
                      <Landmark />
                      Batch Payment
                    </Button>
                  </div>
                </div>

                {payCategory === "MARKED" && (
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1 rounded-full border border-admin-card-border bg-admin-content p-0.5">
                      {([
                        { key: "CASHIER" as const, label: "Cashier Marked", count: cashierMarkedCount },
                        { key: "SYSTEM" as const, label: "System Marked", count: systemMarkedCount },
                      ]).map((sub) => (
                        <button
                          key={sub.key}
                          onClick={() => setMarkedSource(sub.key)}
                          aria-pressed={markedSource === sub.key}
                          title={
                            sub.key === "CASHIER"
                              ? "Marked unpaid by a cashier during service (customer attached)"
                              : "Auto-marked unpaid by the system at shift close"
                          }
                          className={`inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase transition-all ${
                            markedSource === sub.key
                              ? sub.key === "SYSTEM"
                                ? "bg-red-600 text-white shadow-sm ring-1 ring-inset ring-red-800/30"
                                : "bg-blue-600 text-white shadow-sm ring-1 ring-inset ring-blue-800/30"
                              : "text-admin-muted hover:bg-admin-card hover:text-admin-header-text"
                          }`}
                        >
                          {sub.label}
                          {sub.count > 0 && (
                            <span
                              className={`ml-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold ${
                                markedSource === sub.key
                                  ? "bg-white/25 text-white"
                                  : sub.key === "SYSTEM"
                                  ? "bg-red-500 text-white"
                                  : "bg-blue-500 text-white"
                              }`}
                            >
                              {sub.count}
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            }
          />
        </>
      )}

      {/* Single Order Payment Dialog */}
      <Dialog open={payOrder !== null} onOpenChange={(open) => { if (!open) setPayOrder(null) }}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="text-center text-xs font-black uppercase tracking-widest text-green-600">Pay Order #{payOrder?.orderNumber}</DialogTitle>
          </DialogHeader>

          {payOrder && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 rounded-lg border border-admin-card-border bg-admin-content p-4 text-sm">
                <div className="text-admin-muted">Meal</div>
                <div className="font-medium">{payOrder.mealType}</div>
                <div className="text-admin-muted">Waiter</div>
                <div className="font-medium">{payOrder.User?.name ?? "—"}</div>
              </div>

              <div className="space-y-2">
                {(payOrder.OrderItem ?? []).map((item) => {
                  const accomp = [item.Starch?.name, item.Vegetable?.name].filter(Boolean).join(", ")
                  return (
                    <div
                      key={`${item.orderId}-${item.menuId}`}
                      className="flex items-start justify-between gap-3 rounded-lg border border-admin-card-border p-3"
                    >
                      <div>
                        <div className="font-medium">{item.name}</div>
                        <div className="mt-0.5 text-xs text-admin-muted">
                          {item.qty} x {money(item.price)}
                          {accomp ? ` — ${accomp}` : ""}
                        </div>
                      </div>
                      <div className="font-semibold">{money(item.qty * item.price)}</div>
                    </div>
                  )
                })}
              </div>

              <div className="flex items-center justify-between rounded-lg bg-admin-accent/10 p-4">
                <span className="font-medium text-admin-header-text">Total</span>
                <span className="text-lg font-bold text-admin-header-text">{money(payOrder.totalPrice)}</span>
              </div>

              <p className="text-sm font-medium text-admin-header-text mb-2">Select payment method</p>
              <RadioGroup value={payMethod ?? ""} onValueChange={(v) => setPayMethod(v as PaymentMethodValue)} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <Label
                  htmlFor="single-mpesa"
                  className="flex cursor-pointer items-start gap-2 rounded-lg border border-admin-card-border p-2.5 transition-colors has-[button[data-state=checked]]:border-2 has-[button[data-state=checked]]:border-blue-500"
                >
                  <RadioGroupItem value="mpesa" id="single-mpesa" className="mt-0.5" />
                  <span className="flex min-w-0 flex-col items-start gap-1">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-green-100 text-[11px] font-bold text-green-700">M</span>
                    <span className="text-xs font-medium leading-tight text-admin-header-text">M-Pesa</span>
                    <span className="text-[10px] leading-snug text-admin-muted">Mobile money payment</span>
                  </span>
                </Label>
                <Label
                  htmlFor="single-cash"
                  className="flex cursor-pointer items-start gap-2 rounded-lg border border-admin-card-border p-2.5 transition-colors has-[button[data-state=checked]]:border-2 has-[button[data-state=checked]]:border-blue-500"
                >
                  <RadioGroupItem value="cash" id="single-cash" className="mt-0.5" />
                  <span className="flex min-w-0 flex-col items-start gap-1">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-100 text-[11px] font-bold text-blue-700">C</span>
                    <span className="text-xs font-medium leading-tight text-admin-header-text">Cash</span>
                    <span className="text-[10px] leading-snug text-admin-muted">Physical cash payment</span>
                  </span>
                </Label>
                <Label
                  htmlFor="single-partial"
                  className="flex cursor-pointer items-start gap-2 rounded-lg border border-admin-card-border p-2.5 transition-colors has-[button[data-state=checked]]:border-2 has-[button[data-state=checked]]:border-violet-500"
                >
                  <RadioGroupItem value={PARTIAL_METHOD} id="single-partial" className="mt-0.5" />
                  <span className="flex min-w-0 flex-col items-start gap-1">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-violet-100 text-[11px] font-bold text-violet-700">MC</span>
                    <span className="text-xs font-medium leading-tight text-admin-header-text">M-Pesa + Cash</span>
                    <span className="text-[10px] leading-snug text-admin-muted">Split payment — enter both amounts</span>
                  </span>
                </Label>
              </RadioGroup>

              {isPartialMethod(payMethod) && (
                <PartialSplitFields
                  idPrefix="single"
                  mpesa={payMpesaAmount}
                  cash={payCashAmount}
                  onMpesaChange={setPayMpesaAmount}
                  onCashChange={setPayCashAmount}
                  total={Number(payOrder.totalPrice)}
                />
              )}
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              className="bg-red-100 text-red-700 hover:bg-red-200 border-red-200"
              disabled={!payMethod || payProcessing || (isPartialMethod(payMethod) && !singleSplit.ok)}
              onClick={async () => {
                if (!payOrder || !payMethod) return
                setPayProcessing(true)
                try {
                  await updateOrderPayment(
                    payOrder.id,
                    payMethod,
                    "SINGLE",
                    undefined,
                    isPartialMethod(payMethod) ? parseAmountInput(payMpesaAmount) : undefined,
                    isPartialMethod(payMethod) ? parseAmountInput(payCashAmount) : undefined,
                  )
                  setOrders((prev) => prev.filter((o) => o.id !== payOrder.id))
                  setPayOrder(null)
                } catch (err) {
                  setError(err instanceof Error ? err.message : "Failed to process payment")
                } finally {
                  setPayProcessing(false)
                }
              }}
            >
              {payProcessing ? "Processing..." : "Confirm Payment"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Batch Payment Wizard */}
      <Dialog open={wizardOpen} onOpenChange={(open) => { if (!open) setWizardOpen(false) }}>
        <DialogContent className="sm:max-w-xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-center text-xs font-black uppercase tracking-widest text-blue-600">Batch Payment</DialogTitle>
          </DialogHeader>

          {/* Step Indicators */}
          <div className="flex items-center justify-center gap-2 py-2">
            {stepLabels.map((label, i) => {
              const step = (i + 1) as 1 | 2
              const isActive = wizardStep === step
              const isDone = wizardStep > step
              return (
                <div key={label} className="flex items-center gap-2">
                  {i > 0 && <div className={`w-8 h-px ${isDone ? "bg-blue-500" : "bg-gray-300"}`} />}
                  <div className={`flex items-center gap-1.5 text-xs font-semibold ${isActive ? "text-blue-600" : isDone ? "text-blue-600" : "text-admin-muted"}`}>
                    <span className={`flex h-6 w-6 items-center justify-center rounded-full text-xs ${isDone ? "bg-blue-100 text-blue-700" : isActive ? "bg-blue-600 text-white" : "bg-gray-100 text-admin-muted"}`}>
                      {isDone ? "✓" : step}
                    </span>
                    {label}
                  </div>
                </div>
              )
            })}
          </div>

          {/* Step 1: Payment Method */}
          {wizardStep === 1 && (
            <div className="space-y-3 py-2">
              <p className="text-sm font-medium text-admin-header-text mb-2">Select payment method</p>
              <RadioGroup value={paymentMethod ?? ""} onValueChange={(v) => setPaymentMethod(v as PaymentMethodValue)} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <Label
                  htmlFor="pay-mpesa"
                  className="flex cursor-pointer items-start gap-2 rounded-lg border border-admin-card-border p-2.5 transition-colors has-[button[data-state=checked]]:border-2 has-[button[data-state=checked]]:border-blue-500"
                >
                  <RadioGroupItem value="mpesa" id="pay-mpesa" className="mt-0.5" />
                  <span className="flex min-w-0 flex-col items-start gap-1">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-green-100 text-[11px] font-bold text-green-700">M</span>
                    <span className="text-xs font-medium leading-tight text-admin-header-text">M-Pesa</span>
                    <span className="text-[10px] leading-snug text-admin-muted">Mobile money payment</span>
                  </span>
                </Label>
                <Label
                  htmlFor="pay-cash"
                  className="flex cursor-pointer items-start gap-2 rounded-lg border border-admin-card-border p-2.5 transition-colors has-[button[data-state=checked]]:border-2 has-[button[data-state=checked]]:border-blue-500"
                >
                  <RadioGroupItem value="cash" id="pay-cash" className="mt-0.5" />
                  <span className="flex min-w-0 flex-col items-start gap-1">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-100 text-[11px] font-bold text-blue-700">C</span>
                    <span className="text-xs font-medium leading-tight text-admin-header-text">Cash</span>
                    <span className="text-[10px] leading-snug text-admin-muted">Physical cash payment</span>
                  </span>
                </Label>
                <Label
                  htmlFor="pay-partial"
                  className="flex cursor-pointer items-start gap-2 rounded-lg border border-admin-card-border p-2.5 transition-colors has-[button[data-state=checked]]:border-2 has-[button[data-state=checked]]:border-violet-500"
                >
                  <RadioGroupItem value={PARTIAL_METHOD} id="pay-partial" className="mt-0.5" />
                  <span className="flex min-w-0 flex-col items-start gap-1">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-violet-100 text-[11px] font-bold text-violet-700">MC</span>
                    <span className="text-xs font-medium leading-tight text-admin-header-text">M-Pesa + Cash</span>
                    <span className="text-[10px] leading-snug text-admin-muted">Split payment — enter both amounts</span>
                  </span>
                </Label>
              </RadioGroup>
            </div>
          )}

          {/* Step 2: Select Orders */}
          {wizardStep === 2 && (
            <div className="space-y-3 py-2">
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium text-admin-header-text">
                  Select orders to pay
                </p>
                {selectedOrders.length > 0 && (
                  <span className="text-xs font-semibold text-blue-600">{selectedOrders.length} selected</span>
                )}
              </div>
              <Input
                placeholder="Search by order number..."
                value={orderSearch}
                onChange={(e) => setOrderSearch(e.target.value)}
                className="max-w-sm"
              />
              <div className="max-h-72 overflow-y-auto rounded-lg border border-admin-card-border divide-y divide-admin-card-border">
                {filtered.length === 0 ? (
                  <p className="text-sm text-admin-muted text-center py-4">No orders found</p>
                ) : (
                  (() => {
                    const showSearchResults = orderSearch.trim() !== ""
                    const displayOrders = showSearchResults
                      ? filtered
                      : filtered.slice(0, 10)
                    const hiddenCount = showSearchResults ? 0 : Math.max(0, filtered.length - 10)

                    return (
                      <>
                        {displayOrders.map((order) => {
                          const isSelected = selectedOrders.some((o) => o.id === order.id)
                          return (
                            <label
                              key={order.id}
                              className={`flex items-center gap-3 px-3 py-2.5 cursor-pointer transition-colors hover:bg-muted/50 ${
                                isSelected ? "bg-blue-50" : ""
                              }`}
                            >
                              <Checkbox
                                checked={isSelected}
                                onCheckedChange={() => toggleOrder(order)}
                              />
                              <div className="flex-1 min-w-0">
                                <span className="text-sm font-semibold">#{order.orderNumber}</span>
                                <span className="ml-2 text-xs text-admin-muted">{order.mealType}</span>
                                <span className="ml-2 text-xs text-admin-muted">{order.User?.name ?? "—"}</span>
                              </div>
                              <span className="text-sm font-medium shrink-0">{money(order.totalPrice)}</span>
                            </label>
                          )
                        })}
                        {hiddenCount > 0 && (
                          <p className="text-xs text-admin-muted text-center py-2">
                            + {hiddenCount} more — use search to find
                          </p>
                        )}
                      </>
                    )
                  })()
                )}
              </div>
              {selectedOrders.length > 0 && (
                <div className="flex items-center justify-between rounded-lg bg-blue-50 border border-blue-200 p-3">
                  <span className="text-sm font-medium text-admin-header-text">
                    Total ({selectedOrders.length} {selectedOrders.length === 1 ? "order" : "orders"})
                  </span>
                  <span className="text-lg font-bold text-blue-700">{money(accumulatedTotal)}</span>
                </div>
              )}
              {isPartialMethod(paymentMethod) && selectedOrders.length > 0 && (
                <PartialSplitFields
                  idPrefix="batch"
                  mpesa={batchMpesaTotal}
                  cash={batchCashTotal}
                  onMpesaChange={setBatchMpesaTotal}
                  onCashChange={setBatchCashTotal}
                  total={accumulatedTotal}
                />
              )}
            </div>
          )}

          <DialogFooter>
            <div className="flex items-center justify-between w-full">
              <div>
                {wizardStep > 1 && (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setWizardStep((s) => (s - 1) as 1 | 2)}
                  >
                    <ArrowLeft className="h-4 w-4 mr-2" />
                    Back
                  </Button>
                )}
              </div>
              <div className="flex gap-2">
                {wizardStep < 2 ? (
                  <Button
                    type="button"
                    className="bg-blue-100 text-blue-700 hover:bg-blue-200 border-blue-200"
                    disabled={!paymentMethod}
                    onClick={() => setWizardStep((s) => (s + 1) as 1 | 2)}
                  >
                    Next
                    <ArrowRight className="h-4 w-4 ml-2" />
                  </Button>
                ) : (
                  <Button
                    type="button"
                    className="bg-red-100 text-red-700 hover:bg-red-200 border-red-200"
                    disabled={selectedOrders.length === 0 || processing || (isPartialMethod(paymentMethod) && !batchSplit.ok)}
                    onClick={handleConfirmPayment}
                  >
                    {processing ? "Processing..." : `Confirm Payment`}
                  </Button>
                )}
              </div>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <CustomerPickerDialog
        open={unpaidPickerOrder !== null}
        onOpenChange={(next) => { if (!next) setUnpaidPickerOrder(null) }}
        onSelect={(customer) => handleMarkUnpaidWithCustomer(customer.id)}
      />

      <CustomerPickerDialog
        open={customerPickerOrder !== null}
        onOpenChange={(next) => { if (!next) setCustomerPickerOrder(null) }}
        onSelect={(customer) => handleAssignCustomer(customer.id)}
      />
    </div>
  )
}

export default Cashier
