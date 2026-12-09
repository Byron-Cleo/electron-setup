import { useState } from "react"
import { useAuthStore } from "@/stores/auth"
import { Heading } from "@/components/ui/heading"
import { WaiterOrdersDashboard } from "@/components/waiterPos/WaiterOrdersDashboard"
import { WaiterOrdersList } from "@/components/waiterPos/WaiterOrdersList"
import { WaiterVoidedList } from "@/components/waiterPos/WaiterVoidedList"
import { WaiterOrdersDetail } from "@/components/waiterPos/WaiterOrdersDetail"
import { WaiterVoidedDetail } from "@/components/waiterPos/WaiterVoidedDetail"
import { WaiterOrderDetailDialog } from "@/components/waiterPos/WaiterOrderDetailDialog"

type View = "dashboard" | "orders-list" | "voided-list" | "orders-detail" | "voided-detail"

export function WaiterOrders() {
  const user = useAuthStore((s) => s.user)
  const [view, setView] = useState<View>("dashboard")
  const [orderDateRange, setOrderDateRange] = useState<{ from: Date; to: Date }>(() => {
    const today = new Date()
    const last7Days = new Date(today)
    last7Days.setDate(today.getDate() - 6)
    last7Days.setHours(0, 0, 0, 0)
    today.setHours(23, 59, 59, 999)
    return { from: last7Days, to: today }
  })
  const [voidedDateRange, setVoidedDateRange] = useState<{ from: Date; to: Date }>(() => {
    const today = new Date()
    const last7Days = new Date(today)
    last7Days.setDate(today.getDate() - 6)
    last7Days.setHours(0, 0, 0, 0)
    today.setHours(23, 59, 59, 999)
    return { from: last7Days, to: today }
  })
  const [selectedOrderDate, setSelectedOrderDate] = useState<MyDateSummary | null>(null)
  const [selectedVoidedDate, setSelectedVoidedDate] = useState<MyVoidedDateSummary | null>(null)
  const [detailOrder, setDetailOrder] = useState<Order | null>(null)

  const handleOrderDateRangeChange = (from: Date, to: Date) => {
    setOrderDateRange({ from, to })
    setSelectedOrderDate(null)
    setView("orders-list")
  }

  const handleVoidedDateRangeChange = (from: Date, to: Date) => {
    setVoidedDateRange({ from, to })
    setSelectedVoidedDate(null)
    setView("voided-list")
  }

  const handleSelectOrderDate = (date: MyDateSummary) => {
    setSelectedOrderDate(date)
    setView("orders-detail")
  }

  const handleSelectVoidedDate = (date: MyVoidedDateSummary) => {
    setSelectedVoidedDate(date)
    setView("voided-detail")
  }

  const handleBackFromList = () => {
    setView("dashboard")
  }

  const handleViewDetail = (order: Order) => {
    setDetailOrder(order)
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <Heading as="h1" className="text-admin-header-text">
            Waiter Orders
          </Heading>
          <p className="text-sm text-muted-foreground">
            View your orders and voided orders across shifts
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="h-8 w-8 rounded-full bg-brand-maroon/10 flex items-center justify-center text-brand-maroon text-sm font-bold">
            {user?.name?.charAt(0)?.toUpperCase() || "W"}
          </div>
          <span className="hidden sm:inline text-sm font-medium text-admin-header-text">
            {user?.name || "Waiter"}
          </span>
        </div>
      </div>

      {view === "dashboard" && (
        <WaiterOrdersDashboard
          onNavigateToOrders={() => setView("orders-list")}
          onNavigateToVoided={() => setView("voided-list")}
        />
      )}

      {view === "orders-list" && (
        <WaiterOrdersList
          onSelectDate={handleSelectOrderDate}
          onBack={handleBackFromList}
          dateRange={orderDateRange}
          onDateRangeChange={handleOrderDateRangeChange}
          title="Your Orders"
        />
      )}

      {view === "voided-list" && (
        <WaiterVoidedList
          onSelectDate={handleSelectVoidedDate}
          onBack={handleBackFromList}
          dateRange={voidedDateRange}
          onDateRangeChange={handleVoidedDateRangeChange}
        />
      )}

      {view === "orders-detail" && selectedOrderDate && (
        <WaiterOrdersDetail
          selectedDate={selectedOrderDate.date}
          onBack={() => setView("orders-list")}
          onViewDetail={handleViewDetail}
        />
      )}

      {view === "voided-detail" && selectedVoidedDate && (
        <WaiterVoidedDetail
          selectedDate={selectedVoidedDate.date}
          onBack={() => setView("voided-list")}
          onViewDetail={handleViewDetail}
        />
      )}

      {detailOrder && (
        <WaiterOrderDetailDialog
          order={detailOrder}
          open={true}
          onOpenChange={(open) => { if (!open) setDetailOrder(null) }}
        />
      )}
    </div>
  )
}

export default WaiterOrders