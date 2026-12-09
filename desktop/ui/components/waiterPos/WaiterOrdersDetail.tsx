import { useState, useEffect } from "react"
import { Eye } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { DataTable, type Column } from "@/components/ui/data-table"
import BackButton from "@/components/shared/BackButton"
import { WaiterOrderDetailDialog } from "./WaiterOrderDetailDialog"
import { getMyOrderDetail } from "@/lib/api"
import { useAuthStore } from "@/stores/auth"
import { money } from "@/lib/utils"

const ORDER_DETAIL_COLUMNS: Column[] = [
  { label: "Order #", key: "orderNumber", align: "center" },
  { label: "Time", key: "createdAt", align: "center" },
  { label: "Meal Type", key: "mealType" },
  { label: "Cashier / Status", key: "status", align: "center" },
  { label: "Amount", key: "totalPrice", align: "center" },
  { label: "Shift", key: "shift", align: "center" },
  { label: "Actions", key: "actions", isAction: true, align: "center" },
]

interface WaiterOrdersDetailProps {
  selectedDate: string
  onBack: () => void
  onViewDetail: (order: Order) => void
}

export function WaiterOrdersDetail({ selectedDate, onBack, onViewDetail }: WaiterOrdersDetailProps) {
  const user = useAuthStore((s) => s.user)
  const [detail, setDetail] = useState<MyOrderDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [detailOrder, setDetailOrder] = useState<Order | null>(null)

  useEffect(() => {
    if (!user || !selectedDate) return
    let cancelled = false
    setTimeout(() => {
      if (!cancelled) {
        setLoading(true)
        setError(null)
      }
    }, 0)
    getMyOrderDetail(user.id, selectedDate)
      .then((data) => {
        if (!cancelled) setDetail(data)
      })
      .catch((err) => {
        if (!cancelled) setError(err.message)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => { cancelled = true }
  }, [user, selectedDate])

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[300px]">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    )
  }

  if (error) {
    return (
      <Card className="border-red-200 bg-red-50/40">
        <CardContent className="p-6 text-center text-red-600">
          {error}
        </CardContent>
      </Card>
    )
  }

  if (!detail) {
    return null
  }

  const formatDateTime = (iso: string) => {
    const d = new Date(iso)
    const hour = d.getHours()
    const minute = String(d.getMinutes()).padStart(2, "0")
    const hour12 = hour % 12 === 0 ? 12 : hour % 12
    const suffix = hour < 12 ? "AM" : "PM"
    return `${hour12}:${minute} ${suffix}`
  }

  const getStatusCell = (order: Order) => {
    if (order.isPaid) {
      const cashierName = order.User?.name ?? "Cashier"
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-700">
          {cashierName}
        </span>
      )
    }
    if (order.unpaidAcknowledged && !order.customerId) {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">
          System Marked
        </span>
      )
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-orange-100 px-2 py-0.5 text-xs font-semibold text-orange-700">
        Unpaid
      </span>
    )
  }

  const getShiftCell = (order: Order) => {
    if (!order.shift) return <span className="text-muted-foreground">—</span>
    return (
      <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 text-xs font-medium">
        {order.shift.type}
      </span>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <BackButton onClick={onBack} />
          <div>
            <p className="text-sm font-semibold text-admin-header-text">Orders for {selectedDate}</p>
            <p className="text-xs text-muted-foreground">All shifts combined</p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card>
          <CardContent className="p-4 text-center">
            <p className="text-xs text-muted-foreground mb-1">Total Sales Amount</p>
            <p className="text-2xl font-bold text-admin-header-text">{money(detail.summary.totalAmount)}</p>
          </CardContent>
        </Card>
        <Card className="border-orange-200 bg-orange-50/30">
          <CardContent className="p-4 text-center">
            <p className="text-xs text-orange-700 mb-1">Remaining Unpaid</p>
            <p className="text-2xl font-bold text-orange-600">{money(detail.summary.unpaidAmount)}</p>
          </CardContent>
        </Card>
        <Card className="border-blue-200 bg-blue-50/30">
          <CardContent className="p-4 text-center">
            <p className="text-xs text-blue-700 mb-1">Position (Rank)</p>
            <p className="text-2xl font-bold text-blue-600">
              {detail.summary.position > 0 ? `#${detail.summary.position}` : "—"}
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardContent className="pt-0">
          {detail.orders.length === 0 ? (
            <div className="py-8 text-center text-muted-foreground">
              No orders for this date
            </div>
          ) : (
            <DataTable<Order>
              columns={ORDER_DETAIL_COLUMNS}
              data={detail.orders}
              renderCell={(item, column) => {
                switch (column.key) {
                  case "orderNumber":
                    return <span className="font-mono">#{item.orderNumber}</span>
                  case "createdAt":
                    return <span className="text-sm">{formatDateTime(item.createdAt)}</span>
                  case "mealType":
                    return <span className="text-sm">{item.mealType}</span>
                  case "status":
                    return getStatusCell(item)
                  case "totalPrice":
                    return <span className="font-medium tabular-nums">{money(item.totalPrice)}</span>
                  case "shift":
                    return getShiftCell(item)
                  case "actions":
                    return (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => onViewDetail(item)}
                        className="h-7 px-2"
                      >
                        <Eye className="h-3.5 w-3.5" />
                      </Button>
                    )
                  default:
                    return null
                }
              }}
              keyExtractor={(item) => item.id}
              dense
              bodyMaxHeight="calc(100vh - 400px)"
            />
          )}
        </CardContent>
      </Card>

      {detail.voidedOrders.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base text-red-700">Voided Orders ({detail.voidedOrders.length})</CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <DataTable<Order>
              columns={[
                { label: "Order #", key: "orderNumber", align: "center" },
                { label: "Time", key: "createdAt", align: "center" },
                { label: "Meal Type", key: "mealType" },
                { label: "Shift", key: "shift", align: "center" },
                { label: "Void Reason", key: "voidReason" },
                { label: "Details", key: "actions", isAction: true, align: "center" },
              ]}
              data={detail.voidedOrders}
              renderCell={(item, column) => {
                switch (column.key) {
                  case "orderNumber":
                    return <span className="font-mono">#{item.orderNumber}</span>
                  case "createdAt":
                    return <span className="text-sm">{formatDateTime(item.createdAt)}</span>
                  case "mealType":
                    return <span className="text-sm">{item.mealType}</span>
                  case "shift":
                    return getShiftCell(item)
                  case "voidReason":
                    return <span className="text-sm text-red-600">{item.voidReason ?? "—"}</span>
                  case "actions":
                    return (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => onViewDetail(item)}
                        className="h-7 px-2"
                      >
                        <Eye className="h-3.5 w-3.5" />
                      </Button>
                    )
                  default:
                    return null
                }
              }}
              keyExtractor={(item) => item.id}
              dense
            />
          </CardContent>
        </Card>
      )}

      <WaiterOrderDetailDialog
        order={detailOrder}
        open={!!detailOrder}
        onOpenChange={(open) => { if (!open) setDetailOrder(null) }}
      />
    </div>
  )
}