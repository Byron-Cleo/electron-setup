import { useCallback, useEffect, useState } from "react"
import { AlertTriangle, Printer } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Heading } from "@/components/ui/heading"
import BackButton from "@/components/shared/BackButton"
import { getCustomersOutstanding } from "@/lib/api"
import { useLiveRefresh } from "@/hooks/useLiveRefresh"
import { money, formatDisplayDate } from "./debt-utils"
import { PendingOrdersTable } from "./PendingOrdersTable"

interface Props {
  waiter: SystemMarkedRow
  date: string
  shiftType: string
  onBack: () => void
}

export function WaiterOrderDetail({ waiter, date, shiftType, onBack }: Props) {
  const [rows, setRows] = useState<OutstandingOrderRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const report = await getCustomersOutstanding({
        type: shiftType,
        date,
        waiterId: waiter.waiterId,
      })
      setRows(report.orders ?? [])
      setError(null)
    } catch (err) {
      setRows([])
      setError(err instanceof Error ? err.message : "Failed to load system-marked orders")
    } finally {
      setLoading(false)
    }
  }, [shiftType, date, waiter.waiterId])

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
    ["order.paid", "order.voided", "order.created", "order.unpaid-ack", "order.customer-assigned", "order.customer-unassigned"],
    () => { load() },
  )

  const totalOutstanding = rows.reduce((sum, row) => sum + Number(row.totalPrice), 0)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <BackButton onClick={onBack} label="Back to Customers" className="bg-blue-600 text-white hover:bg-blue-700" />
        <Button variant="outline" onClick={() => window.print()}>
          <Printer className="mr-1 h-4 w-4" />
          Print / Export PDF
        </Button>
      </div>

      <Heading as="h2" className="text-center text-xl text-admin-header-text">
        System Marked Orders — {waiter.waiterName}
      </Heading>
      <p className="text-center text-xs text-admin-muted">
        {shiftType} Shift · {formatDisplayDate(new Date(date))}
      </p>

      {error ? (
        <Card className="border-red-300 bg-red-50/50">
          <CardContent className="flex flex-col items-center gap-2 p-6 text-center">
            <AlertTriangle className="h-6 w-6 text-red-600" />
            <p className="text-sm font-semibold text-red-700">Could not load the system-marked orders</p>
            <p className="text-xs text-red-700/80">{error}</p>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-admin-muted">Pending Orders</p>
                <p className="text-2xl font-bold text-admin-header-text">{rows.length}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-admin-muted">Total Outstanding</p>
                <p className="text-2xl font-bold text-amber-600">{money(totalOutstanding)}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-admin-muted">Recorded Balance</p>
                <p className="text-2xl font-bold text-admin-header-text">{money(waiter.outstanding)}</p>
              </CardContent>
            </Card>
          </div>

          <PendingOrdersTable
            rows={rows}
            loading={loading}
            error={error}
            onRefresh={load}
            allowVoid
            systemMarkedBadge
            allowPastShiftVoid
            emptyMessage="This waiter has no system-marked orders for the selected day."
          />
        </>
      )}
    </div>
  )
}
