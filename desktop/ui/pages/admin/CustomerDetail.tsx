import { useCallback, useEffect, useState } from "react"
import { useParams, useNavigate } from "react-router-dom"
import { Printer, Wallet } from "lucide-react"
import { Heading } from "@/components/ui/heading"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import BackButton from "@/components/shared/BackButton"
import { getCustomerById, getOrder, updateOrderPayment, type CustomerDetail, type LedgerOrder } from "@/lib/api"
import { formatPaymentMethod, allocateBatchSplit, type PaymentMethodValue } from "@/lib/payment"
import { PaymentMethodDialog, type PaymentDialogOrder } from "@/components/cashier/PaymentMethodDialog"
import { money, parseAmountInput } from "@/components/cashier/debt-utils"
import { useLiveRefresh } from "@/hooks/useLiveRefresh"
import { useAuthStore } from "@/stores/auth"

export default function CustomerDetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const currentUser = useAuthStore((s) => s.user)
  const [customer, setCustomer] = useState<CustomerDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState("")

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [dialogOpen, setDialogOpen] = useState(false)
  const [payingOrderId, setPayingOrderId] = useState<string | null>(null)
  const [payingDetail, setPayingDetail] = useState<PaymentDialogOrder | null>(null)
  const [method, setMethod] = useState<PaymentMethodValue | null>(null)
  const [mpesaAmount, setMpesaAmount] = useState("")
  const [cashAmount, setCashAmount] = useState("")
  const [processing, setProcessing] = useState(false)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!id) return
    try {
      const data = await getCustomerById(id)
      setCustomer(data)
      setLoadError("")
    } catch (e: unknown) {
      setLoadError(e instanceof Error ? e.message : "Failed to load customer")
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    let cancelled = false
    async function initialLoad() {
      await Promise.resolve()
      if (cancelled) return
      await load()
    }
    initialLoad()
    return () => { cancelled = true }
  }, [load])

  useLiveRefresh(
    ["order.paid", "order.voided", "order.created", "order.customer-assigned", "order.customer-unassigned"],
    () => { void load() },
  )

  const openOrders = customer?.orders || []
  const settledOrders = customer?.settledOrders || []
  const cancelledOrders = customer?.cancelledOrders || []

  const selectedRows = openOrders.filter((o) => selectedIds.has(o.id))
  const selectedTotal = selectedRows.reduce((sum, o) => sum + Number(o.totalPrice ?? 0), 0)
  const payingRow = payingOrderId ? openOrders.find((o) => o.id === payingOrderId) ?? null : null
  const payingTotal = payingRow ? Number(payingRow.totalPrice ?? 0) : selectedTotal

  function toggleSelection(orderId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(orderId)) next.delete(orderId)
      else next.add(orderId)
      return next
    })
  }

  async function openSinglePayment(order: LedgerOrder) {
    setPayingOrderId(order.id)
    setMethod(null)
    setMpesaAmount("")
    setCashAmount("")
    setActionError(null)
    setPayingDetail({
      orderNumber: order.orderNumber ?? 0,
      mealType: order.mealType,
      waiterName: "—",
      totalPrice: Number(order.totalPrice ?? 0),
      items: [],
    })
    setDialogOpen(true)
    setLoadingDetail(true)
    try {
      const full = await getOrder(order.id)
      setPayingDetail({
        orderNumber: full.orderNumber,
        mealType: full.mealType,
        waiterName: full.User?.name ?? "—",
        totalPrice: Number(full.totalPrice),
        items: (full.OrderItem ?? []).map((item) => {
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
    } catch {
      // keep the placeholder detail — the order can still be paid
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
    setActionError(null)
  }

  async function handleConfirmPayment() {
    if (!method) return
    setProcessing(true)
    setActionError(null)
    try {
      if (payingRow) {
        const amount = Number(payingRow.totalPrice ?? 0)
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
          selectedRows.map((o) => ({ id: o.id, total: Number(o.totalPrice ?? 0) })),
          parseAmountInput(mpesaAmount),
        )
        for (const order of selectedRows) {
          const allocation = allocations.find((entry) => entry.id === order.id)
          const mpesa = method === "mpesa"
            ? Number(order.totalPrice ?? 0)
            : method === "cash"
              ? 0
              : allocation?.mpesaAmount ?? 0
          const cash = method === "cash"
            ? Number(order.totalPrice ?? 0)
            : method === "mpesa"
              ? 0
              : allocation?.cashAmount ?? 0
          await updateOrderPayment(order.id, method, "BATCH", batchId, mpesa, cash, currentUser?.id)
        }
        setSelectedIds(new Set())
      }
      closeDialog()
      await load()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Payment failed")
    } finally {
      setProcessing(false)
    }
  }

  if (loading) return <p className="text-center py-8">Loading...</p>
  if (!customer) {
    return (
      <div className="space-y-4 p-4 text-center">
        <p className="text-red-500">{loadError || "Customer not found"}</p>
        <BackButton onClick={() => navigate("/admin/customers")} />
      </div>
    )
  }

  return (
    <div className="space-y-6 p-4">
      <div className="flex items-center justify-between">
        <BackButton onClick={() => navigate("/admin/customers")} />
      </div>
      <Heading as="h2" className="text-admin-header-text text-center uppercase">{customer.name}</Heading>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 max-w-4xl mx-auto">
        <div className="border rounded-lg p-4 bg-card">
          <p className="text-xs text-muted-foreground uppercase font-semibold">Phone</p>
          <p className="text-lg font-medium text-admin-header-text">{customer.phone}</p>
        </div>
        <div className="border rounded-lg p-4 bg-card">
          <p className="text-xs text-muted-foreground uppercase font-semibold">Notes</p>
          <p className="text-sm text-admin-header-text/80">{customer.notes || "—"}</p>
        </div>
        <div className="border rounded-lg p-4 bg-brand-green/10">
          <p className="text-xs text-brand-green uppercase font-semibold">Outstanding</p>
          <p className="text-xl font-bold text-brand-green">{Number(customer.outstandingTotal ?? 0).toFixed(0)} KSH</p>
        </div>
      </div>

      {actionError && !dialogOpen && (
        <p className="max-w-4xl mx-auto text-center text-sm text-red-500">{actionError}</p>
      )}

      <div className="max-w-4xl mx-auto space-y-4">
        <section className="border rounded-lg overflow-x-auto">
          <div className="bg-brand-green/10 px-4 py-2">
            <h3 className="font-semibold text-brand-green">Open (Unpaid) — {openOrders.length}</h3>
          </div>
          <table className="w-full text-sm">
            <thead className="bg-muted/40">
              <tr>
                <th className="px-4 py-2 text-center">
                  <span className="sr-only">Select</span>
                </th>
                <th className="text-left px-4 py-2">Order #</th>
                <th className="text-left px-4 py-2">Date</th>
                <th className="text-left px-4 py-2">Shift</th>
                <th className="text-left px-4 py-2">Period</th>
                <th className="text-right px-4 py-2">Total</th>
                <th className="text-right px-4 py-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {openOrders.map((o: LedgerOrder) => (
                <tr key={o.id} className="border-t hover:bg-muted/10">
                  <td className="px-4 py-2 text-center">
                    <Checkbox
                      checked={selectedIds.has(o.id)}
                      onCheckedChange={() => toggleSelection(o.id)}
                      aria-label={`Select order ${o.orderNumber ?? o.id.slice(0, 6)}`}
                    />
                  </td>
                  <td className="px-4 py-2">#{o.orderNumber ?? o.id.slice(0, 6)}</td>
                  <td className="px-4 py-2 text-muted-foreground text-xs">{new Date(o.createdAt).toLocaleDateString()}</td>
                  <td className="px-4 py-2 text-xs">{o.shift?.type || "—"}</td>
                  <td className="px-4 py-2 text-xs">{o.mealType || "—"}</td>
                  <td className="px-4 py-2 text-right font-medium">{Number(o.totalPrice ?? 0).toFixed(0)} KSH</td>
                  <td className="px-4 py-2 text-right">
                    <Button
                      size="sm"
                      className="bg-green-100 text-green-700 hover:bg-green-200 border-green-200"
                      onClick={() => void openSinglePayment(o)}
                    >
                      <Wallet className="mr-1 h-3.5 w-3.5" />
                      Pay
                    </Button>
                  </td>
                </tr>
              ))}
              {openOrders.length === 0 && <tr><td colSpan={7} className="text-center py-4 text-muted-foreground">No open orders</td></tr>}
            </tbody>
          </table>
        </section>

        {selectedRows.length > 0 && (
          <div className="sticky bottom-4 z-10 flex items-center justify-between gap-3 rounded-lg border border-admin-card-border bg-background p-3 shadow-sm">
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

        <section className="border rounded-lg overflow-x-auto">
          <div className="bg-blue-500/10 px-4 py-2">
            <h3 className="font-semibold text-blue-600">Settled (Paid) — {settledOrders.length}</h3>
          </div>
          <table className="w-full text-sm">
            <thead className="bg-muted/40">
              <tr>
                <th className="text-left px-4 py-2">Order #</th>
                <th className="text-left px-4 py-2">Date Paid</th>
                <th className="text-left px-4 py-2">Method</th>
              </tr>
            </thead>
            <tbody>
              {settledOrders.map((o: LedgerOrder) => (
                <tr key={o.id} className="border-t hover:bg-muted/10">
                  <td className="px-4 py-2">#{o.orderNumber ?? o.id.slice(0, 6)}</td>
                  <td className="px-4 py-2 text-muted-foreground text-xs">{o.paidAt ? new Date(o.paidAt).toLocaleString() : "—"}</td>
                  <td className="px-4 py-2 text-xs">{formatPaymentMethod(o.paymentMethod) || "—"}</td>
                </tr>
              ))}
              {settledOrders.length === 0 && <tr><td colSpan={3} className="text-center py-4 text-muted-foreground">No settled orders</td></tr>}
            </tbody>
          </table>
        </section>

        <section className="border rounded-lg overflow-x-auto bg-muted/20">
          <div className="bg-muted px-4 py-2">
            <h3 className="font-semibold text-muted-foreground">Cancelled (Void) — {cancelledOrders.length}</h3>
          </div>
          <table className="w-full text-sm text-muted-foreground">
            <thead className="bg-muted/40">
              <tr>
                <th className="text-left px-4 py-2">Order #</th>
                <th className="text-left px-4 py-2">Replaced By</th>
              </tr>
            </thead>
            <tbody>
              {cancelledOrders.map((o: LedgerOrder) => (
                <tr key={o.id} className="border-t hover:bg-muted/10 line-through">
                  <td className="px-4 py-2">#{o.orderNumber ?? o.id.slice(0, 6)}</td>
                  <td className="px-4 py-2 text-xs">
                    {o.replacedByOrderNumber != null ? `Replaced by #${o.replacedByOrderNumber}` : "—"}
                  </td>
                </tr>
              ))}
              {cancelledOrders.length === 0 && <tr><td colSpan={2} className="text-center py-4">No cancelled orders</td></tr>}
            </tbody>
          </table>
        </section>
      </div>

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
        errorText={actionError}
        title={payingRow ? `Pay Order #${payingRow.orderNumber ?? "—"}` : "Batch Payment"}
        description={payingRow
          ? (loadingDetail ? "Loading order details…" : `Order #${payingRow.orderNumber ?? "—"} · ${money(payingTotal)}`)
          : `${selectedRows.length} orders · ${money(selectedTotal)}`}
      />
    </div>
  )
}
