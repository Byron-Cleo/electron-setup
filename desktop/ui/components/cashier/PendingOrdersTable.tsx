import { useMemo, useState } from "react"
import { AlertCircle, Printer, Wallet } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { DataTable, type Column } from "@/components/ui/data-table"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { getOrders, updateOrderPayment, voidOrder } from "@/lib/api"
import { allocateBatchSplit, type PaymentMethodValue } from "@/lib/payment"
import { useAuthStore } from "@/stores/auth"
import { money, parseAmountInput } from "./debt-utils"
import { PaymentMethodDialog, type PaymentDialogOrder } from "./PaymentMethodDialog"
import { VoidOrderDialog, type VoidOrderDetails } from "./VoidOrderDialog"

interface Props {
  rows: OutstandingOrderRow[]
  loading: boolean
  error: string | null
  onRefresh: () => void
  allowVoid?: boolean
  /** Renders the unknown-cashier fallback as the red "System Marked" badge. */
  systemMarkedBadge?: boolean
  /**
   * Lets an admin/manager void a system-marked order whose shift has already
   * closed. The backend re-checks the role and the shift window, so this only
   * unlocks the request — it never grants the permission on its own.
   */
  allowPastShiftVoid?: boolean
  emptyMessage: string
}

const COLUMNS: Column[] = [
  { label: "", key: "select", align: "center" },
  { label: "Order #", key: "orderNumber", align: "center" },
  { label: "Time", key: "time", align: "center" },
  { label: "Meal Type", key: "mealType", align: "center" },
  { label: "Waiter", key: "waiter", align: "center" },
  { label: "Cashier", key: "cashier", align: "center" },
  { label: "Amount", key: "amount", align: "center" },
  { label: "Actions", key: "actions", isAction: true, align: "center" },
]

export function PendingOrdersTable({
  rows,
  loading,
  error,
  onRefresh,
  allowVoid = false,
  systemMarkedBadge = false,
  allowPastShiftVoid = false,
  emptyMessage,
}: Props) {
  const currentUser = useAuthStore((s) => s.user)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [dialogOpen, setDialogOpen] = useState(false)
  const [method, setMethod] = useState<PaymentMethodValue | null>(null)
  const [mpesaAmount, setMpesaAmount] = useState("")
  const [cashAmount, setCashAmount] = useState("")
  const [payingOrderId, setPayingOrderId] = useState<string | null>(null)
  const [payingDetail, setPayingDetail] = useState<PaymentDialogOrder | null>(null)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [voidingOrderId, setVoidingOrderId] = useState<string | null>(null)
  const [voidDeniedOpen, setVoidDeniedOpen] = useState(false)
  const [voidDeniedOrderNumber, setVoidDeniedOrderNumber] = useState<number | null>(null)
  const [voidTarget, setVoidTarget] = useState<OutstandingOrderRow | null>(null)
  const [voidDetail, setVoidDetail] = useState<VoidOrderDetails | null>(null)
  const [voidDetailLoading, setVoidDetailLoading] = useState(false)
  const [voidReason, setVoidReason] = useState("")
  const [processing, setProcessing] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const isCashierOnly = useMemo(() => {
    const roles = (currentUser?.roles && currentUser.roles.length > 0 ? currentUser.roles : [currentUser?.role]).filter(Boolean) as string[]
    return roles.length > 0 && roles.every((r) => r === "cashier")
  }, [currentUser])

  // Only managers and admins may void. A cashier (or any other role) sees a
  // locked control instead of the Void button and is told to alert a manager.
  const canVoid = useMemo(() => {
    const roles = (currentUser?.roles && currentUser.roles.length > 0 ? currentUser.roles : [currentUser?.role]).filter(Boolean) as string[]
    return roles.includes("admin") || roles.includes("manager")
  }, [currentUser])

  const selectedRows = useMemo(() => rows.filter((row) => selectedIds.has(row.id)), [rows, selectedIds])
  const selectedTotal = selectedRows.reduce((sum, row) => sum + Number(row.totalPrice), 0)
  const payingRow = payingOrderId ? rows.find((row) => row.id === payingOrderId) ?? null : null
  const payingTotal = payingRow ? Number(payingRow.totalPrice) : selectedTotal

  function toggleSelection(orderId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(orderId)) next.delete(orderId)
      else next.add(orderId)
      return next
    })
  }

  async function openSinglePayment(row: OutstandingOrderRow) {
    setPayingOrderId(row.id)
    setMethod(null)
    setMpesaAmount("")
    setCashAmount("")
    setActionError(null)
    setPayingDetail({
      orderNumber: row.orderNumber,
      mealType: row.mealType,
      waiterName: row.waiterName ?? "—",
      totalPrice: Number(row.totalPrice),
      items: [],
    })
    setDialogOpen(true)
    setLoadingDetail(true)
    try {
      const result = await getOrders({ orderNumber: row.orderNumber, limit: 1 })
      const list = Array.isArray(result) ? result : result.orders
      const order = list.find((o) => o.id === row.id) ?? list[0]
      if (order) {
        setPayingDetail({
          orderNumber: order.orderNumber,
          mealType: order.mealType,
          waiterName: order.User?.name ?? row.waiterName ?? "—",
          totalPrice: Number(order.totalPrice),
          items: (order.OrderItem ?? []).map((item) => {
            const accomp = [item.Starch?.name, item.Vegetable?.name].filter(Boolean).join(", ")
            return {
              key: `${item.orderId}-${item.menuId}-${item.starchId ?? ""}-${item.vegetableId ?? ""}`,
              name: item.name,
              qty: item.qty,
              price: Number(item.price),
              accompaniments: accomp || undefined,
            }
          }),
        })
      }
    } catch {
      // keep placeholder detail
    } finally {
      setLoadingDetail(false)
    }
  }

  function openBatchPayment() {
    setPayingOrderId(null)
    setPayingDetail(null)
    setMethod(null)
    setMpesaAmount("")
    setCashAmount("")
    setActionError(null)
    setDialogOpen(true)
  }

  function closeDialog() {
    setDialogOpen(false)
    setPayingOrderId(null)
    setPayingDetail(null)
  }

  async function handleConfirmPayment() {
    if (!method) return
    setProcessing(true)
    setActionError(null)
    try {
      if (payingRow) {
        const amount = Number(payingRow.totalPrice)
        const mpesa = method === "mpesa" ? amount : method === "cash" ? 0 : parseAmountInput(mpesaAmount)
        const cash = method === "cash" ? amount : method === "mpesa" ? 0 : parseAmountInput(cashAmount)
        await updateOrderPayment(payingRow.id, method, "SINGLE", undefined, mpesa, cash, currentUser?.id)
        setSelectedIds((prev) => {
          const next = new Set(prev)
          next.delete(payingRow.id)
          return next
        })
      } else if (selectedRows.length > 0) {
        const batchId = crypto.randomUUID()
        const allocations = allocateBatchSplit(
          selectedRows.map((row) => ({ id: row.id, total: Number(row.totalPrice) })),
          parseAmountInput(mpesaAmount),
        )
        for (const row of selectedRows) {
          const allocation = allocations.find((entry) => entry.id === row.id)
          const mpesa = method === "mpesa"
            ? Number(row.totalPrice)
            : method === "cash"
              ? 0
              : allocation?.mpesaAmount ?? 0
          const cash = method === "cash"
            ? Number(row.totalPrice)
            : method === "mpesa"
              ? 0
              : allocation?.cashAmount ?? 0
          await updateOrderPayment(row.id, method, "BATCH", batchId, mpesa, cash, currentUser?.id)
        }
        setSelectedIds(new Set())
      }
      closeDialog()
      onRefresh()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Payment failed")
    } finally {
      setProcessing(false)
    }
  }

  // Step 1 of the void: open the order-details dialog (same design as the
  // Void card) and pull the food items so the manager sees what is being
  // voided before committing.
  async function openVoidDialog(row: OutstandingOrderRow) {
    if (!canVoid) {
      setVoidDeniedOrderNumber(row.orderNumber)
      setVoidDeniedOpen(true)
      return
    }
    setVoidTarget(row)
    setVoidReason("")
    setActionError(null)
    setVoidDetail({
      orderNumber: row.orderNumber,
      waiterName: row.waiterName ?? "—",
      totalPrice: Number(row.totalPrice),
      items: [],
    })
    setVoidDetailLoading(true)
    try {
      const result = await getOrders({ orderNumber: row.orderNumber, limit: 1 })
      const list = Array.isArray(result) ? result : result.orders
      const order = list.find((o) => o.id === row.id) ?? list[0]
      if (order) {
        setVoidDetail({
          orderNumber: order.orderNumber,
          waiterName: order.User?.name ?? row.waiterName ?? "—",
          totalPrice: Number(order.totalPrice),
          items: (order.OrderItem ?? []).map((item) => {
            const accomp = [item.Starch?.name, item.Vegetable?.name].filter(Boolean).join(", ")
            return {
              key: `${item.orderId}-${item.menuId}-${item.starchId ?? ""}-${item.vegetableId ?? ""}`,
              name: item.name,
              qty: item.qty,
              price: Number(item.price),
              accompaniments: accomp || undefined,
            }
          }),
        })
      }
    } catch {
      // keep the placeholder detail — the order can still be voided
    } finally {
      setVoidDetailLoading(false)
    }
  }

  // Step 2: the warning step has been confirmed, so the void really happens.
  async function handleVoid() {
    if (!voidTarget) return
    setVoidingOrderId(voidTarget.id)
    setActionError(null)
    try {
      await voidOrder(
        voidTarget.id,
        currentUser?.id ?? "unknown",
        voidReason || undefined,
        allowPastShiftVoid ? { allowPastShift: true } : undefined,
      )
      setSelectedIds((prev) => {
        const next = new Set(prev)
        next.delete(voidTarget.id)
        return next
      })
      setVoidTarget(null)
      setVoidDetail(null)
      setVoidReason("")
      onRefresh()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Void failed")
    } finally {
      setVoidingOrderId(null)
    }
  }

  function renderCell(row: OutstandingOrderRow, col: Column) {
    switch (col.key) {
      case "select":
        return (
          <Checkbox
            checked={selectedIds.has(row.id)}
            onCheckedChange={() => toggleSelection(row.id)}
            aria-label={`Select order ${row.orderNumber}`}
          />
        )
      case "orderNumber":
        return <span className="font-semibold tabular-nums">#{row.orderNumber}</span>
      case "time":
        return <span className="text-admin-muted">{new Date(row.createdAt).toLocaleTimeString("en-KE", { hour: "numeric", minute: "2-digit", hour12: true }).toUpperCase()}</span>
      case "mealType":
        return <span className="rounded bg-admin-muted/40 px-2 py-0.5 text-xs">{row.mealType}</span>
      case "waiter":
        return <span className="text-admin-header-text">{row.waiterName}</span>
      case "cashier":
        return row.cashierName
          ? <span className="inline-flex items-center rounded-full bg-blue-100 px-2 py-0.5 text-xs font-semibold text-blue-700">{row.cashierName}</span>
          : systemMarkedBadge
            ? <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">System Marked</span>
            : <span className="rounded-full bg-admin-muted/40 px-2 py-0.5 text-xs font-medium text-admin-muted">Not recorded</span>
      case "amount":
        return <span className="font-semibold tabular-nums text-amber-700">{money(row.totalPrice)}</span>
      case "actions":
        return (
          <div className="flex items-center justify-end gap-2">
            <Button
              size="sm"
              className="bg-green-100 text-green-700 hover:bg-green-200 border-green-200"
              onClick={() => void openSinglePayment(row)}
            >
              <Wallet className="mr-1 h-3.5 w-3.5" />
              Pay
            </Button>
            {allowVoid && (
              <Button
                size="sm"
                variant="destructive"
                onClick={() => openVoidDialog(row)}
                disabled={voidingOrderId === row.id}
                title={canVoid ? undefined : `Cashiers cannot void orders. Alert a manager to void order #${row.orderNumber}.`}
              >
                {voidingOrderId === row.id ? "Voiding…" : "Void"}
              </Button>
            )}
          </div>
        )
      default:
        return null
    }
  }

  return (
    <div className="space-y-3">
      {actionError && (
        <Card className="border-red-300 bg-red-50/50">
          <CardContent className="flex items-center gap-2 p-3 text-sm text-red-700">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {actionError}
          </CardContent>
        </Card>
      )}

      <DataTable
        columns={COLUMNS}
        data={rows}
        renderCell={renderCell}
        keyExtractor={(row) => row.id}
        dense
        bodyMaxHeight="calc(100vh - 320px)"
        emptyMessage={loading ? "Loading orders..." : error ?? emptyMessage}
      />

      {selectedRows.length > 0 && (
        <div className="sticky bottom-4 flex items-center justify-between gap-3 rounded-lg border border-admin-card-border bg-background p-3 shadow-sm">
          <span className="font-medium">
            {selectedRows.length} selected — {money(selectedTotal)}
          </span>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => window.print()}>
              <Printer className="mr-1 h-3.5 w-3.5" />
              Print
            </Button>
            <Button onClick={openBatchPayment} className="bg-blue-600 hover:bg-blue-700">
              Batch Pay
            </Button>
          </div>
        </div>
      )}

      <PaymentMethodDialog
        open={dialogOpen}
        onOpenChange={(open) => { if (!open) closeDialog() }}
        onConfirm={handleConfirmPayment}
        method={method}
        onMethodChange={setMethod}
        mpesaAmount={mpesaAmount}
        onMpesaChange={setMpesaAmount}
        cashAmount={cashAmount}
        onCashAmountChange={setCashAmount}
        total={payingTotal}
        processing={processing || loadingDetail}
        order={payingDetail}
        title={payingRow ? `Pay Order #${payingRow.orderNumber}` : "Batch Payment"}
        description={payingRow
          ? (loadingDetail ? "Loading order details…" : `Order #${payingRow.orderNumber} · ${money(payingRow.totalPrice)}`)
          : `${selectedRows.length} orders · ${money(selectedTotal)}`}
      />

      <VoidOrderDialog
        open={voidTarget !== null}
        onOpenChange={(open) => { if (!open) { setVoidTarget(null); setVoidDetail(null); setVoidReason("") } }}
        order={voidDetail}
        reason={voidReason}
        onReasonChange={setVoidReason}
        onConfirm={handleVoid}
        processing={voidingOrderId !== null || voidDetailLoading}
        confirmWarningStep
      />

      <Dialog open={voidDeniedOpen} onOpenChange={(open) => { setVoidDeniedOpen(open); if (!open) setVoidDeniedOrderNumber(null) }}>
        <DialogContent className="sm:max-w-md border-red-300 bg-red-50">
          <DialogHeader className="items-center text-center sm:text-center">
            <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-red-100 text-red-600">
              <AlertCircle className="h-6 w-6" />
            </div>
            <DialogTitle className="w-full text-center text-red-700">Void Not Allowed</DialogTitle>
            <DialogDescription className="w-full text-center text-red-700/90">
              {isCashierOnly
                ? `You are a Cashier and are NOT allowed to void Order #${voidDeniedOrderNumber}. Please alert the manager to void this order instead.`
                : `Your account is NOT allowed to void Order #${voidDeniedOrderNumber}. Please alert the manager to void this order instead.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="sm:justify-center">
            <Button className="bg-red-600 text-white hover:bg-red-700" onClick={() => { setVoidDeniedOpen(false); setVoidDeniedOrderNumber(null) }}>OK</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
