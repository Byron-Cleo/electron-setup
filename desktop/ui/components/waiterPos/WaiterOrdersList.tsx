import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { DateRangePicker } from "./DateRangePicker"
import { DateCard } from "./DateCard"
import { WaiterOrdersEmpty } from "./WaiterOrdersEmpty"
import { getMyOrderDates } from "@/lib/api"
import { useAuthStore } from "@/stores/auth"

interface WaiterOrdersListProps {
  onSelectDate: (date: MyDateSummary) => void
  onBack: () => void
  dateRange: { from: Date; to: Date }
  onDateRangeChange: (from: Date, to: Date) => void
  title: "Your Orders" | "Your Voided Orders"
}

export function WaiterOrdersList({ onSelectDate, onBack, dateRange, onDateRangeChange, title }: WaiterOrdersListProps) {
  const user = useAuthStore((s) => s.user)
  const [dates, setDates] = useState<MyDateSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!user) return
    let cancelled = false
    setTimeout(() => {
      if (!cancelled) {
        setLoading(true)
        setError(null)
      }
    }, 0)
    getMyOrderDates(user.id, dateRange.from.toISOString().split("T")[0], dateRange.to.toISOString().split("T")[0])
      .then((data) => {
        if (!cancelled) setDates(data)
      })
      .catch((err) => {
        if (!cancelled) setError(err.message)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => { cancelled = true }
  }, [user, dateRange])

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="icon" onClick={onBack}>
            <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
          </Button>
          <div>
            <p className="text-sm font-semibold text-admin-header-text">{title}</p>
            <p className="text-xs text-muted-foreground">Select a date to view details</p>
          </div>
        </div>
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-2">
          <CardTitle className="text-base">Date Range</CardTitle>
          <DateRangePicker
            from={dateRange.from}
            to={dateRange.to}
            onChange={onDateRangeChange}
            placeholder="Last 7 days"
          />
        </CardHeader>
        <CardContent className="pt-0">
          {loading ? (
            <div className="flex items-center justify-center py-8">
              <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-primary" />
            </div>
          ) : error ? (
            <div className="text-center py-8 text-red-600 text-sm">{error}</div>
          ) : dates.length === 0 ? (
            <WaiterOrdersEmpty />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
              {dates.map((date) => (
                <DateCard
                  key={date.date}
                  date={date.date}
                  shiftType={date.shiftType}
                  totalOrders={date.totalOrders}
                  unpaidOrders={date.unpaidOrders}
                  systemMarkedOrders={date.systemMarkedOrders}
                  totalAmount={date.totalAmount}
                  onClick={() => onSelectDate(date)}
                  variant="orders"
                />
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}