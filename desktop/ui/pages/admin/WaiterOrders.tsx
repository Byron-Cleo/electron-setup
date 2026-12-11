import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import {
  ClipboardList,
  Eye,
  Loader2,
  Users,
} from "lucide-react"
import { Heading } from "@/components/ui/heading"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { DataTable, type Column } from "@/components/ui/data-table"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import BackButton from "@/components/shared/BackButton"
import { useAuthStore } from "@/stores/auth"
import { useUserRoles } from "@/hooks/useUserRoles"
import { useUserNames } from "@/hooks/useUserNames"
import { useLiveRefresh } from "@/hooks/useLiveRefresh"
import {
  getOrder,
  getOrders,
  getWaiterOrderSummary,
  getWaiterRoster,
  type WaiterOrderSummaryRow,
  type WaiterRosterEntry,
} from "@/lib/api"
import { formatPaymentMethod, isPartialMethod } from "@/lib/payment"
import { unpaidMarkedByLabel } from "@/lib/utils"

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

function dayKey(iso: string): string {
  return iso.slice(0, 10)
}

/** Weekday name for an operation day, e.g. "Monday". */
function weekdayLabel(iso: string): string {
  return new Date(`${dayKey(iso)}T00:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "long",
    timeZone: "UTC",
  })
}

function dayLabel(iso: string): string {
  const [y, m, d] = dayKey(iso).split("-")
  return `${weekdayLabel(iso)}, ${d}/${m}/${y}`
}

function todayKey(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" })
}

function LoadingSpinner({ text }: { text: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-10">
      <Loader2 className="h-6 w-6 animate-spin text-admin-muted" />
      <p className="text-sm text-admin-muted">{text}</p>
    </div>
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

function shiftBadgeClass(shift: string): string {
  if (shift === "DAY") return "bg-amber-100 text-amber-700"
  if (shift === "NIGHT") return "bg-indigo-100 text-indigo-700"
  return "bg-blue-100 text-blue-700"
}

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
  ALL: { active: "bg-admin-accent text-admin-accent-text", inactive: "text-admin-muted hover:text-admin-header-text" },
  MPESA: { active: "bg-blue-100 text-blue-700", inactive: "text-blue-400 hover:text-blue-600" },
  CASH: { active: "bg-orange-100 text-orange-700", inactive: "text-orange-400 hover:text-orange-600" },
  PARTIAL: { active: "bg-brown-100 text-brown-700", inactive: "text-brown-400 hover:text-brown-600" },
  VOID: { active: "bg-red-100 text-red-700", inactive: "text-red-400 hover:text-red-600" },
  UNPAID: { active: "bg-green-100 text-green-700", inactive: "text-green-400 hover:text-green-600" },
  MARKED_UNPAID: { active: "bg-red-100 text-red-700", inactive: "text-red-400 hover:text-red-600" },
  BATCH: { active: "bg-purple-100 text-purple-700", inactive: "text-purple-400 hover:text-purple-600" },
}

const ORDER_COLUMNS: Column[] = [
  { label: "Order #", key: "orderNumber", align: "center" },
  { label: "Meal", key: "mealType" },
  { label: "Payment", key: "paymentMethod", align: "center" },
  { label: "Cashier", key: "cashier", align: "center" },
  { label: "Total", key: "totalPrice", align: "center" },
  { label: "Status", key: "status" },
  { label: "Date", key: "createdAt" },
  { label: "Details", key: "details", isAction: true, align: "center" },
]

const DATE_COLUMNS: Column[] = [
  { label: "Date", key: "date" },
  { label: "Shift", key: "shift", align: "center" },
  { label: "Orders", key: "orders", align: "center" },
  { label: "Paid", key: "paid", align: "center" },
  { label: "Paid Amount", key: "paidAmount", align: "right" },
  { label: "Pending Payment", key: "pending", align: "center" },
  { label: "Unpaid", key: "unpaid", align: "right" },
  { label: "Void", key: "void", align: "center" },
]

const ROSTER_COLUMNS: Column[] = [
  { label: "Waiter", key: "name" },
  { label: "Orders Generated", key: "orders", align: "center" },
  { label: "Amount", key: "amount", align: "right" },
  { label: "Pending Payment", key: "pending", align: "center" },
  { label: "Unpaid", key: "unpaid", align: "right" },
]

type View =
  | { kind: "landing" }
  | { kind: "roster" }
  | { kind: "dates"; waiterId: string; waiterName: string }
  | { kind: "orders"; waiterId: string; waiterName: string; operationDay: string }

function WaiterOrderLanding({
  userName,
  onOpenOwn,
  onOpenRoster,
}: {
  userName: string
  onOpenOwn: () => void
  onOpenRoster: () => void
}) {
  return (
    <div className="space-y-4">
      <Heading as="h1" className="text-admin-header-text">My Orders</Heading>
      <div className="mx-auto grid w-full max-w-5xl grid-cols-1 justify-items-center gap-5 md:grid-cols-2">
        <Card
          className="h-full min-h-[168px] w-full cursor-pointer p-6 transition-colors hover:border-admin-accent md:w-[80%]"
          onClick={onOpenOwn}
        >
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-green-500/10">
              <ClipboardList size={24} className="text-green-600" />
            </div>
            <div className="min-w-0">
              <Heading as="h3" className="text-lg text-admin-header-text">My Orders</Heading>
              <p className="mt-1 text-xs text-admin-muted">
                Orders you generated, grouped by day and shift.
              </p>
              <p className="mt-2 text-xs font-medium text-admin-muted">Signed in as {userName}</p>
            </div>
          </div>
        </Card>

        <Card
          className="h-full min-h-[168px] w-full cursor-pointer p-6 transition-colors hover:border-admin-accent md:w-[80%]"
          onClick={onOpenRoster}
        >
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-blue-500/10">
              <Users size={24} className="text-blue-600" />
            </div>
            <div className="min-w-0">
              <Heading as="h3" className="text-lg text-admin-header-text">Waiter Orders</Heading>
              <p className="mt-1 text-xs text-admin-muted">
                Every waiter, the orders they generated and what they are worth.
              </p>
            </div>
          </div>
        </Card>
      </div>
    </div>
  )
}

function WaiterRosterView({ onBack, onSelect }: { onBack: () => void; onSelect: (entry: WaiterRosterEntry) => void }) {
  const [roster, setRoster] = useState<WaiterRosterEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")

  const load = useCallback(async (silent = false) => {
    try {
      const rows = await getWaiterRoster()
      setRoster(rows)
      setError("")
    } catch (err) {
      if (!silent) setError(err instanceof Error ? err.message : "Failed to load waiters")
    } finally {
      if (!silent) setLoading(false)
    }
  }, [])

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load() }, [load])
  useLiveRefresh(["order.created", "order.voided"], () => { void load(true) })

  return (
    <div className="space-y-4">
      <div className="relative flex items-center justify-center">
        <div className="absolute left-0"><BackButton onClick={onBack} /></div>
        <Heading as="h2" className="text-admin-header-text text-center text-xl">Waiter Orders</Heading>
      </div>

      {loading ? (
        <LoadingSpinner text="Loading waiters…" />
      ) : error ? (
        <p className="text-sm text-red-600">{error}</p>
      ) : (
        <DataTable
          columns={ROSTER_COLUMNS}
          data={roster}
          keyExtractor={(entry) => entry.userId}
          emptyMessage="No waiters found"
          onRowClick={onSelect}
          renderCell={(entry, column) => {
            switch (column.key) {
              case "name":
                return <span className="font-medium">{entry.name}</span>
              case "orders":
                return <span className="font-semibold tabular-nums">{entry.orderCount}</span>
              case "amount":
                return (
                  <span className="font-semibold tabular-nums text-green-700">
                    {money(entry.totalAmount)}
                  </span>
                )
              case "pending":
                return (
                  <span className={`inline-flex min-w-12 justify-center rounded-md px-2 py-0.5 font-semibold tabular-nums ${
                    (entry.pendingCount ?? 0) > 0 ? "bg-red-100 text-red-700" : "bg-admin-muted/30 text-admin-muted"
                  }`}>
                    {entry.pendingCount ?? 0}
                  </span>
                )
              case "unpaid":
                return (
                  <span className={`inline-flex justify-end rounded-md px-2 py-0.5 font-semibold tabular-nums ${
                    (entry.pendingAmount ?? 0) > 0 ? "bg-red-100 text-red-700" : "bg-admin-muted/30 text-admin-muted"
                  }`}>
                    {money(entry.pendingAmount ?? 0)}
                  </span>
                )
              default:
                return null
            }
          }}
        />
      )}
    </div>
  )
}

function WaiterDatesView({
  waiterId,
  waiterName,
  title,
  onBack,
  onOpenDay,
}: {
  waiterId: string
  waiterName: string
  title: string
  onBack?: () => void
  onOpenDay: (operationDay: string) => void
}) {
  const [rows, setRows] = useState<WaiterOrderSummaryRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const today = todayKey()

  const load = useCallback(async (silent = false) => {
    try {
      const data = await getWaiterOrderSummary(waiterId)
      setRows(data)
      setError("")
    } catch (err) {
      if (!silent) setError(err instanceof Error ? err.message : "Failed to load orders")
    } finally {
      if (!silent) setLoading(false)
    }
  }, [waiterId])

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load() }, [load])
  useLiveRefresh(
    ["order.created", "order.paid", "order.voided", "order.unpaid-ack", "order.unpaid-ack-undo"],
    () => { void load(true) },
  )

  return (
    <div className="space-y-4">
      <div className="relative flex items-center justify-center">
        {onBack && <div className="absolute left-0"><BackButton onClick={onBack} /></div>}
        <div className="text-center">
          <Heading as="h2" className="text-admin-header-text text-xl">{title}</Heading>
          {title !== "My Orders" && (
            <p className="text-xs text-admin-muted">{waiterName}</p>
          )}
        </div>
      </div>

      {loading ? (
        <LoadingSpinner text="Loading your orders…" />
      ) : error ? (
        <p className="text-sm text-red-600">{error}</p>
      ) : (
        <DataTable
          columns={DATE_COLUMNS}
          data={rows}
          keyExtractor={(row) => row.shiftId}
          emptyMessage="No orders yet"
          onRowClick={(row) => onOpenDay(dayKey(row.operationDay))}
          renderCell={(row, column) => {
            const isToday = dayKey(row.operationDay) === today
            switch (column.key) {
              case "date":
                return isToday ? (
                  <span className="inline-flex items-center gap-1.5 font-semibold text-green-700">
                    <span className="h-1.5 w-1.5 rounded-full bg-green-500 animate-pulse" />
                    Live Today
                  </span>
                ) : (
                  <span className="tabular-nums">{dayLabel(row.operationDay)}</span>
                )
              case "shift":
                return (
                  <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold ${shiftBadgeClass(row.shiftType)}`}>
                    {row.shiftType}
                  </span>
                )
              case "orders":
                return <span className="font-semibold tabular-nums">{row.total}</span>
              case "paid":
                return (
                  <span className={`tabular-nums font-medium ${row.paid === row.total ? "text-green-600" : "text-admin-muted"}`}>
                    {row.paid} / {row.total}
                  </span>
                )
              case "paidAmount":
                return (
                  <span className="tabular-nums font-semibold text-green-700">
                    {money(row.paidAmount)}
                  </span>
                )
              case "pending":
                return (
                  <span className={`inline-flex min-w-12 justify-center rounded-md px-2 py-0.5 font-semibold tabular-nums ${
                    (row.pending ?? 0) > 0 ? "bg-red-100 text-red-700" : "bg-admin-muted/30 text-admin-muted"
                  }`}>
                    {row.pending ?? 0}
                  </span>
                )
              case "unpaid":
                return (
                  <span className={`inline-flex justify-end rounded-md px-2 py-0.5 font-semibold tabular-nums ${
                    (row.pendingAmount ?? 0) > 0 ? "bg-red-100 text-red-700" : "bg-admin-muted/30 text-admin-muted"
                  }`}>
                    {money(row.pendingAmount ?? 0)}
                  </span>
                )
              case "void":
                return (
                  <span className={`tabular-nums font-medium ${row.voided > 0 ? "text-red-600" : "text-admin-muted"}`}>
                    {row.voided}
                  </span>
                )
              default:
                return null
            }
          }}
        />
      )}
    </div>
  )
}

const PAGE_SIZE = 15

function WaiterDayOrders({
  waiterId,
  waiterName,
  operationDay,
  onBack,
}: {
  waiterId: string
  waiterName: string
  operationDay: string
  onBack: () => void
}) {
  const [orders, setOrders] = useState<Order[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [search, setSearch] = useState("")
  const [activeTab, setActiveTab] = useState<OrderTab>("ALL")
  const [markedSource, setMarkedSource] = useState<"CASHIER" | "SYSTEM">("CASHIER")
  const [detailOrder, setDetailOrder] = useState<Order | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [currentPage, setCurrentPage] = useState(1)
  const roleByUserId = useUserRoles()
  const nameByUserId = useUserNames()

  const load = useCallback(async (silent = false) => {
    try {
      const result = await getOrders({ userId: waiterId, operationDay, lean: true })
      setOrders("orders" in result ? result.orders : result)
      setError("")
    } catch (err) {
      if (!silent) setError(err instanceof Error ? err.message : "Failed to load orders")
    } finally {
      if (!silent) setLoading(false)
    }
  }, [waiterId, operationDay])

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load() }, [load])
  useLiveRefresh(
    ["order.created", "order.paid", "order.voided", "order.unpaid-ack", "order.unpaid-ack-undo", "order.customer-assigned", "order.customer-unassigned"],
    () => { void load(true) },
  )

  const batchTotals = useMemo(() => {
    const totals: Record<string, number> = {}
    for (const o of orders) {
      if (o.batchId) totals[o.batchId] = (totals[o.batchId] ?? 0) + Number(o.totalPrice)
    }
    return totals
  }, [orders])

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

  const cashierMarkedCount = useMemo(
    () => orders.filter((o) => o.unpaidAcknowledged && !o.isPaid && !o.isVoid && o.unpaidAcknowledgedById != null).length,
    [orders],
  )
  const systemMarkedCount = useMemo(
    () => orders.filter((o) => o.unpaidAcknowledged && !o.isPaid && !o.isVoid && o.unpaidAcknowledgedById == null).length,
    [orders],
  )

  const filtered = useMemo(() => {
    let source = orders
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
        source = source.filter((o) =>
          markedSource === "CASHIER" ? o.unpaidAcknowledgedById != null : o.unpaidAcknowledgedById == null,
        )
        break
    }
    if (search) {
      source = source.filter((o) => String(o.orderNumber).includes(search))
    }
    return [...source].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
  }, [orders, activeTab, markedSource, search])

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const displayed = useMemo(() => {
    const start = (currentPage - 1) * PAGE_SIZE
    return filtered.slice(start, start + PAGE_SIZE)
  }, [filtered, currentPage])

  // The day list loads lean rows (no line items), so open the dialog
  // immediately and swap in the full order once its items arrive.
  async function openDetail(order: Order) {
    setDetailOrder(order)
    setDetailLoading(true)
    try {
      const full = await getOrder(order.id)
      setDetailOrder((current) => (current?.id === full.id ? full : current))
    } catch {
      /* keep the lean row if hydration fails */
    } finally {
      setDetailLoading(false)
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
        if (isPartialMethod(order.paymentMethod)) {
          return (
            <span className="inline-flex items-center rounded-full bg-brown-100 px-2 py-0.5 text-xs font-semibold text-brown-700">
              M-Pesa + Cash
            </span>
          )
        }
        return order.paymentMethod === "mpesa" ? (
          <span className="inline-flex items-center rounded-full bg-blue-100 px-2 py-0.5 text-xs font-semibold text-blue-700">M-Pesa</span>
        ) : (
          <span className="inline-flex items-center rounded-full bg-orange-100 px-2 py-0.5 text-xs font-semibold text-orange-700">Cash</span>
        )
      case "cashier":
        if (!order.isPaid || order.isVoid) {
          return <span className="text-admin-muted">—</span>
        }
        return order.paidBy?.name ? (
          <span className="font-medium">{order.paidBy.name}</span>
        ) : (
          <span className="text-admin-muted" title="Paid before cashier tracking was recorded">
            —
          </span>
        )
      case "totalPrice":
        return <span className="font-medium">{money(order.totalPrice)}</span>
      case "status":
        return <StatusBadge isPaid={order.isPaid} />
      case "createdAt":
        return formatDate(order.createdAt)
      case "details":
        return (
          <Button variant="outline" size="sm" onClick={() => void openDetail(order)}>
            <Eye />
            Details
          </Button>
        )
      default:
        return null
    }
  }

  return (
    <div className="space-y-4">
      <div className="relative flex items-center justify-center">
        <div className="absolute left-0"><BackButton onClick={onBack} /></div>
        <div className="text-center">
          <Heading as="h2" className="text-admin-header-text text-xl">{dayLabel(operationDay)} Orders</Heading>
          <p className="text-xs text-admin-muted">{waiterName}</p>
        </div>
      </div>

      {loading ? (
        <LoadingSpinner text="Loading orders…" />
      ) : error ? (
        <p className="text-sm text-red-600">{error}</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2 justify-center">
            {(Object.keys(TAB_LABELS) as OrderTab[]).map((tab) => (
              <button
                key={tab}
                onClick={() => { setActiveTab(tab); setCurrentPage(1) }}
                className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                  activeTab === tab
                    ? TAB_COLORS[tab].active
                    : `bg-gray-50 ${TAB_COLORS[tab].inactive}`
                }`}
              >
                {TAB_LABELS[tab]}
                {tab === "MARKED_UNPAID" && counts[tab] > 0 ? (
                  <span className="ml-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
                    {counts[tab]}
                  </span>
                ) : (
                  <span className="ml-1.5 opacity-70">({counts[tab]})</span>
                )}
              </button>
            ))}
          </div>

          {activeTab === "MARKED_UNPAID" && (
            <div className="flex items-center justify-center">
              <div className="flex items-center gap-1 rounded-full border border-admin-card-border bg-admin-content p-0.5">
                {([
                  { key: "CASHIER" as const, label: "Cashier Marked", count: cashierMarkedCount },
                  { key: "SYSTEM" as const, label: "System Marked", count: systemMarkedCount },
                ]).map((sub) => (
                  <button
                    key={sub.key}
                    onClick={() => { setMarkedSource(sub.key); setCurrentPage(1) }}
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
                      <span className={`ml-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold ${
                        markedSource === sub.key
                          ? "bg-white/25 text-white"
                          : sub.key === "SYSTEM"
                            ? "bg-red-500 text-white"
                            : "bg-blue-500 text-white"
                      }`}>
                        {sub.count}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          <DataTable
            columns={ORDER_COLUMNS}
            data={displayed}
            renderCell={renderCell}
            keyExtractor={(order) => order.id}
            emptyMessage="No orders found"
            dense
            bodyMaxHeight="calc(100vh - 340px)"
            header={
              <div className="flex items-center justify-between gap-2 w-full">
                <Input
                  placeholder="Search by order number..."
                  value={search}
                  onChange={(e) => { setSearch(e.target.value.replace(/\D/g, "")); setCurrentPage(1) }}
                  className="max-w-sm"
                />
              </div>
            }
            pagination={{
              currentPage,
              totalPages,
              onPrev: () => setCurrentPage((p) => Math.max(1, p - 1)),
              onNext: () => setCurrentPage((p) => Math.min(totalPages, p + 1)),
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
                <div className="font-medium">{detailOrder.User?.name ?? waiterName}</div>
                <div className="text-admin-muted">Cashier</div>
                <div className="font-medium">{detailOrder.paidBy?.name ?? "—"}</div>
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
              </div>

              <div className="space-y-2">
                {detailLoading && !detailOrder.OrderItem && (
                  <div className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-admin-card-border py-6">
                    <Loader2 className="h-4 w-4 animate-spin text-admin-muted" />
                    <span className="text-sm text-admin-muted">Loading order items…</span>
                  </div>
                )}

                {!detailLoading && !detailOrder.OrderItem && (
                  <p className="rounded-lg border border-dashed border-admin-card-border py-6 text-center text-sm text-admin-muted">
                    Order items could not be loaded.
                  </p>
                )}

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
    </div>
  )
}

function WaiterOrders() {
  const user = useAuthStore((s) => s.user)
  const userRoles = user?.roles?.length ? user.roles : user ? [user.role] : []
  const canBrowseWaiters = userRoles.includes("admin") || userRoles.includes("manager")
  const [view, setView] = useState<View>(() =>
    canBrowseWaiters ? { kind: "landing" } : { kind: "dates", waiterId: user?.id ?? "", waiterName: user?.name ?? "" },
  )

  if (!user) return null

  const ownDatesView: View = { kind: "dates", waiterId: user.id, waiterName: user.name }
  const ownOrdersView = (operationDay: string): View => ({
    kind: "orders",
    waiterId: user.id,
    waiterName: user.name,
    operationDay,
  })

  if (!canBrowseWaiters) {
    if (view.kind === "dates") {
      return (
        <WaiterDatesView
          waiterId={view.waiterId}
          waiterName={view.waiterName}
          title="My Orders"
          onOpenDay={(day) => setView(ownOrdersView(day))}
        />
      )
    }
    if (view.kind === "orders") {
      return (
        <WaiterDayOrders
          waiterId={view.waiterId}
          waiterName={view.waiterName}
          operationDay={view.operationDay}
          onBack={() => setView(ownDatesView)}
        />
      )
    }
  }

  switch (view.kind) {
    case "landing":
      return (
        <WaiterOrderLanding
          userName={user.name}
          onOpenOwn={() => setView(ownDatesView)}
          onOpenRoster={() => setView({ kind: "roster" })}
        />
      )
    case "roster":
      return (
        <WaiterRosterView
          onBack={() => setView({ kind: "landing" })}
          onSelect={(entry) =>
            setView({ kind: "dates", waiterId: entry.userId, waiterName: entry.name })
          }
        />
      )
    case "dates":
      return (
        <WaiterDatesView
          waiterId={view.waiterId}
          waiterName={view.waiterName}
          title={view.waiterId === user.id ? "My Orders" : `${view.waiterName}'s Orders`}
          onBack={() =>
            setView(
              view.waiterId === user.id ? { kind: "landing" } : { kind: "roster" },
            )
          }
          onOpenDay={(day) =>
            setView({
              kind: "orders",
              waiterId: view.waiterId,
              waiterName: view.waiterName,
              operationDay: day,
            })
          }
        />
      )
    case "orders":
      return (
        <WaiterDayOrders
          waiterId={view.waiterId}
          waiterName={view.waiterName}
          operationDay={view.operationDay}
          onBack={() =>
            setView({ kind: "dates", waiterId: view.waiterId, waiterName: view.waiterName })
          }
        />
      )
  }
}

export default WaiterOrders
