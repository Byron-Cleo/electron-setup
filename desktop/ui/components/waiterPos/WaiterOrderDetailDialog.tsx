import { useState } from "react"
import { X, ChevronDown, ChevronUp } from "lucide-react"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { money } from "@/lib/utils"

interface WaiterOrderDetailDialogProps {
  order: Order | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

function AccompanimentRow({ name, price }: { name: string; price: number | null }) {
  const charged = price !== null && price > 0
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span className="flex items-center gap-1.5 text-muted-foreground">
        <span className="inline-block h-1 w-1 rounded-full bg-muted-foreground/30" />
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

function OrderItemRow({ item }: { item: Order["OrderItem"][0] }) {
  const [expanded, setExpanded] = useState(false)
  const hasAccompaniments = (item.Starch || item.Vegetable)

  return (
    <div className="border-b border-admin-card-border last:border-0">
      <div className="flex items-start justify-between gap-3 p-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-medium">{item.name}</span>
            <span className="text-xs text-muted-foreground">× {item.qty}</span>
          </div>
          <p className="text-sm text-muted-foreground">
            {money(item.price)} each
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className="font-medium tabular-nums">{money(item.price * item.qty)}</p>
        </div>
      </div>
      {hasAccompaniments && (
        <Button
          variant="ghost"
          size="sm"
          className="mx-3 mb-2 px-2 py-1"
          onClick={() => setExpanded(!expanded)}
          aria-expanded={expanded}
        >
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            Accompaniments
          </span>
        </Button>
      )}
      {expanded && hasAccompaniments && (
        <div className="px-6 pb-3 border-t border-admin-card-border bg-muted/30">
          {item.Starch && <AccompanimentRow name={item.Starch.name} price={item.Starch.price} />}
          {item.Vegetable && <AccompanimentRow name={item.Vegetable.name} price={item.Vegetable.price} />}
        </div>
      )}
    </div>
  )
}

export function WaiterOrderDetailDialog({ order, open, onOpenChange }: WaiterOrderDetailDialogProps) {
  if (!order) return null

  const isPaid = order.isPaid
  const isSystemMarked = order.unpaidAcknowledged && !order.customerId
  const statusLabel = isPaid
    ? "Paid"
    : isSystemMarked
      ? "System Marked"
      : "Unpaid"
  const statusColor = isPaid
    ? "bg-green-100 text-green-700"
    : isSystemMarked
      ? "bg-red-100 text-red-700"
      : "bg-orange-100 text-orange-700"

  const formatDateTime = (iso: string) => {
    const d = new Date(iso)
    const datePart = d.toLocaleDateString("en-KE", { dateStyle: "short" })
    const hour = d.getHours()
    const minute = String(d.getMinutes()).padStart(2, "0")
    const hour12 = hour % 12 === 0 ? 12 : hour % 12
    const suffix = hour < 12 ? "AM" : "PM"
    return `${datePart}, ${hour12}:${minute} ${suffix}`
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
        <DialogHeader className="flex flex-col gap-2 pb-4">
          <div className="flex items-center justify-between">
            <DialogTitle className="text-lg">Order Details</DialogTitle>
            <Button variant="ghost" size="icon" onClick={() => onOpenChange(false)}>
              <X className="h-4 w-4" />
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="font-mono text-admin-header-text">#{order.orderNumber}</span>
            <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${statusColor}`}>
              {statusLabel}
            </span>
            <span className="text-muted-foreground">{formatDateTime(order.createdAt)}</span>
            <span className="text-muted-foreground">{order.mealType}</span>
            {order.shift && (
              <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 text-xs font-medium">
                {order.shift.type}
              </span>
            )}
          </div>
        </DialogHeader>

        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Items</CardTitle>
            </CardHeader>
            <CardContent className="pt-0">
              {order.OrderItem.map((item) => (
                <OrderItemRow key={item.menuId} item={item} />
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardContent className="space-y-3 pt-0">
              <div className="flex justify-between text-sm">
                <span>Items Total</span>
                <span className="font-medium tabular-nums">{money(order.itemsPrice)}</span>
              </div>
              {order.shippingPrice > 0 && (
                <div className="flex justify-between text-sm">
                  <span>Delivery</span>
                  <span className="font-medium tabular-nums">{money(order.shippingPrice)}</span>
                </div>
              )}
              {order.taxPrice > 0 && (
                <div className="flex justify-between text-sm">
                  <span>Tax</span>
                  <span className="font-medium tabular-nums">{money(order.taxPrice)}</span>
                </div>
              )}
              <div className="border-t border-admin-card-border pt-3 flex justify-between text-lg font-bold">
                <span>Total</span>
                <span className="tabular-nums">{money(order.totalPrice)}</span>
              </div>
            </CardContent>
          </Card>

          {order.paymentMethod && order.paymentMethod !== "unpaid" && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Payment</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 pt-0">
                <div className="flex justify-between text-sm">
                  <span>Method</span>
                  <span className="font-medium capitalize">{order.paymentMethod.replace("-", " ")}</span>
                </div>
                {order.paymentType === "BATCH" && order.batchId && (
                  <div className="flex justify-between text-sm">
                    <span>Batch</span>
                    <span className="font-mono text-xs">{order.batchId.slice(0, 8)}...</span>
                  </div>
                )}
                {order.paymentMethod === "mpesa-cash-partial" && (
                  <>
                    <div className="flex justify-between text-sm text-green-700">
                      <span>M-Pesa</span>
                      <span className="font-medium">{money(order.mpesaAmount ?? 0)}</span>
                    </div>
                    <div className="flex justify-between text-sm text-orange-700">
                      <span>Cash</span>
                      <span className="font-medium">{money(order.cashAmount ?? 0)}</span>
                    </div>
                  </>
                )}
                {order.isPaid && order.paidAt && (
                  <div className="flex justify-between text-sm">
                    <span>Paid At</span>
                    <span className="font-medium">{formatDateTime(order.paidAt)}</span>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {order.isVoid && (
            <Card className="border-red-200 bg-red-50/30">
              <CardContent className="pt-0">
                <div className="flex justify-between text-sm text-red-700">
                  <span>Void Reason</span>
                  <span className="font-medium">{order.voidReason ?? "—"}</span>
                </div>
                {order.voidedAt && (
                  <div className="flex justify-between text-sm text-red-700">
                    <span>Voided At</span>
                    <span className="font-medium">{formatDateTime(order.voidedAt)}</span>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {order.customerId && order.Customer && (
            <Card>
              <CardContent className="pt-0">
                <div className="flex justify-between text-sm">
                  <span>Customer</span>
                  <span className="font-medium">{order.Customer.name}</span>
                </div>
                {order.Customer.phone && (
                  <div className="flex justify-between text-sm">
                    <span>Phone</span>
                    <span className="font-medium">{order.Customer.phone}</span>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}