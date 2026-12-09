import { useCallback, useEffect, useState } from "react"
import { AlertTriangle, Phone, Printer } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Heading } from "@/components/ui/heading"
import BackButton from "@/components/shared/BackButton"
import { getCustomersOutstanding } from "@/lib/api"
import { useLiveRefresh } from "@/hooks/useLiveRefresh"
import { money, formatDisplayDate } from "./debt-utils"
import { PendingOrdersTable } from "./PendingOrdersTable"

interface Props {
  customer: CustomerOutstandingRow
  date: string
  shiftType: string
  onBack: () => void
}

export function CustomerOrderDetail({ customer, date, shiftType, onBack }: Props) {
  const [rows, setRows] = useState<OutstandingOrderRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const report = await getCustomersOutstanding({
        type: shiftType,
        date,
        customerId: customer.customerId ?? undefined,
      })
      setRows(report.orders ?? [])
      setError(null)
    } catch (err) {
      setRows([])
      setError(err instanceof Error ? err.message : "Failed to load customer orders")
    } finally {
      setLoading(false)
    }
  }, [shiftType, date, customer.customerId])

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
        Pending Orders — {customer.customerName}
      </Heading>
      <p className="text-center text-xs text-admin-muted">
        {shiftType} Shift · {formatDisplayDate(new Date(date))}
      </p>

      {error ? (
        <Card className="border-amber-300 bg-amber-50/50">
          <CardContent className="flex flex-col items-center gap-2 p-6 text-center">
            <AlertTriangle className="h-6 w-6 text-amber-600" />
            <p className="text-sm font-semibold text-amber-800">Could not load the customer orders</p>
            <p className="text-xs text-amber-700/80">{error}</p>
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
                <p className="text-2xl font-bold text-admin-header-text">{money(customer.outstanding)}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-admin-muted">Phone</p>
                <p className="flex items-center gap-1 text-sm font-medium text-admin-header-text">
                  <Phone className="h-3.5 w-3.5 text-admin-muted" />
                  {customer.phone || "—"}
                </p>
              </CardContent>
            </Card>
          </div>

          <PendingOrdersTable
            rows={rows}
            loading={loading}
            error={error}
            onRefresh={load}
            emptyMessage="This customer has no pending orders for the selected day."
          />
        </>
      )}
    </div>
  )
}
