import { useCallback, useEffect, useState } from "react"
import { AlertCircle, AlertTriangle, CheckCircle2, Printer } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { DataTable, type Column } from "@/components/ui/data-table"
import { Heading } from "@/components/ui/heading"
import BackButton from "@/components/shared/BackButton"
import { getCustomersOutstanding } from "@/lib/api"
import { useLiveRefresh } from "@/hooks/useLiveRefresh"
import { cn } from "@/lib/utils"
import { money, formatTime, formatDisplayDate } from "./debt-utils"
import { CustomerOrderDetail } from "./CustomerOrderDetail"
import { WaiterOrderDetail } from "./WaiterOrderDetail"

interface Props {
  date: string
  shiftType: string
  onBack: () => void
}

const CUSTOMER_COLUMNS: Column[] = [
  { label: "Customer", key: "customer", align: "left" },
  { label: "Phone", key: "phone", align: "center" },
  { label: "Pending Orders", key: "orders", align: "center" },
  { label: "Outstanding", key: "outstanding", align: "center" },
  { label: "Last Order", key: "lastOrder", align: "center" },
]

const WAITER_COLUMNS: Column[] = [
  { label: "Waiter", key: "waiter", align: "left" },
  { label: "Pending Orders", key: "orders", align: "center" },
  { label: "Outstanding", key: "outstanding", align: "center" },
  { label: "Last Order", key: "lastOrder", align: "center" },
]

export function CustomerDebtDetail({ date, shiftType, onBack }: Props) {
  const [report, setReport] = useState<CustomersOutstandingReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerOutstandingRow | null>(null)
  const [selectedWaiter, setSelectedWaiter] = useState<SystemMarkedRow | null>(null)

  const load = useCallback(async () => {
    try {
      const data = await getCustomersOutstanding({ type: shiftType, date })
      setReport(data)
      setError(null)
    } catch (err) {
      setReport(null)
      setError(err instanceof Error ? err.message : "Failed to load outstanding report")
    } finally {
      setLoading(false)
    }
  }, [shiftType, date])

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
    ["order.created", "order.paid", "order.voided", "order.unpaid-ack", "order.unpaid-ack-undo", "order.customer-assigned", "order.customer-unassigned"],
    () => { load() },
  )

  if (selectedCustomer) {
    return (
      <CustomerOrderDetail
        customer={selectedCustomer}
        date={date}
        shiftType={shiftType}
        onBack={() => setSelectedCustomer(null)}
      />
    )
  }

  if (selectedWaiter) {
    return (
      <WaiterOrderDetail
        waiter={selectedWaiter}
        date={date}
        shiftType={shiftType}
        onBack={() => setSelectedWaiter(null)}
      />
    )
  }

  const customerOutstanding = report?.totals.customerOutstanding ?? 0
  const systemMarkedTotal = report?.totals.unassignedOutstanding ?? 0
  const reconciles = report
    ? Math.abs(customerOutstanding + systemMarkedTotal - report.totals.outstanding) < 0.01
    : false

  function renderCustomerCell(row: CustomerOutstandingRow, col: Column) {
    switch (col.key) {
      case "customer":
        return <span className="font-medium text-admin-header-text">{row.customerName}</span>
      case "phone":
        return <span className="text-admin-muted">{row.phone || "—"}</span>
      case "orders":
        return <span className="tabular-nums">{row.orders}</span>
      case "outstanding":
        return <span className="font-medium tabular-nums text-amber-700">{money(row.outstanding)}</span>
      case "lastOrder":
        return <span className="text-admin-muted">{formatTime(row.lastOrderAt)}</span>
      default:
        return null
    }
  }

  function renderWaiterCell(row: SystemMarkedRow, col: Column) {
    switch (col.key) {
      case "waiter":
        return <span className="font-medium text-red-700">{row.waiterName}</span>
      case "orders":
        return <span className="tabular-nums">{row.orders}</span>
      case "outstanding":
        return <span className="font-medium tabular-nums text-red-600">{money(row.outstanding)}</span>
      case "lastOrder":
        return <span className="text-red-500">{formatTime(row.lastOrderAt)}</span>
      default:
        return null
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <BackButton onClick={onBack} />
        <Button variant="outline" onClick={() => window.print()}>
          <Printer className="mr-1 h-4 w-4" />
          Print / Export PDF
        </Button>
      </div>

      <Heading as="h2" className="text-center text-xl text-admin-header-text">
        {shiftType} Customers&apos; Outstanding — {formatDisplayDate(new Date(date))}
      </Heading>
      <p className="text-center text-xs text-admin-muted">
        Select a customer to list every pending order behind their balance.
      </p>

      {error ? (
        <Card className="border-amber-300 bg-amber-50/50">
          <CardContent className="flex flex-col items-center gap-2 p-6 text-center">
            <AlertTriangle className="h-6 w-6 text-amber-600" />
            <p className="text-sm font-semibold text-amber-800">No outstanding report available</p>
            <p className="text-xs text-amber-700/80">{error}</p>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-admin-muted">Total Outstanding</p>
                <p className="text-2xl font-bold text-amber-600">{money(report?.totals.outstanding ?? 0)}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-admin-muted">Customers</p>
                <p className="text-2xl font-bold text-admin-header-text">{report?.totals.customers ?? 0}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-admin-muted">Pending Orders</p>
                <p className="text-2xl font-bold text-admin-header-text">{report?.totals.orders ?? 0}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-admin-muted">Shifts</p>
                <p className="text-2xl font-bold text-admin-header-text">{report?.totals.shifts ?? 0}</p>
              </CardContent>
            </Card>
          </div>

          <DataTable
            columns={CUSTOMER_COLUMNS}
            data={report?.customers ?? []}
            renderCell={renderCustomerCell}
            onRowClick={(row) => setSelectedCustomer(row)}
            rowClassName={() => "cursor-pointer hover:bg-admin-content/50"}
            keyExtractor={(row) => row.customerId ?? "__unassigned__"}
            emptyMessage={loading ? "Loading report..." : "No outstanding balances for the selected day."}
          />

          {(report?.systemMarked?.length ?? 0) > 0 && (
            <>
              <p className="mt-4 flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-admin-muted">
                <AlertCircle className="h-3 w-3 text-red-500" />
                System Marked ({report?.totals.unassignedOrders ?? 0} orders)
              </p>
              <DataTable
                columns={WAITER_COLUMNS}
                data={report?.systemMarked ?? []}
                renderCell={renderWaiterCell}
                onRowClick={(row) => setSelectedWaiter(row)}
                rowClassName={() => "cursor-pointer hover:bg-red-50/50"}
                keyExtractor={(row) => row.waiterId}
                emptyMessage="No system-marked orders"
              />
            </>
          )}

          <Card>
            <CardContent className="space-y-2 p-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-admin-muted">
                  Orders listed for customers ({report?.totals.customers ?? 0})
                </span>
                <span className="font-semibold tabular-nums">
                  {report?.totals.customerOrders ?? 0} · {money(customerOutstanding)}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-admin-muted">System-marked (unassigned) orders</span>
                <span className={cn("font-semibold tabular-nums", systemMarkedTotal > 0 ? "text-amber-600" : "")}>
                  {report?.totals.unassignedOrders ?? 0} · {money(systemMarkedTotal)}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className={cn("font-medium", reconciles ? "text-green-600" : "text-red-600")}>
                  {reconciles ? (
                    <>
                      <CheckCircle2 className="inline h-4 w-4" /> Customer balances + system-marked orders match the shift outstanding
                    </>
                  ) : (
                    <>
                      <AlertCircle className="inline h-4 w-4" /> Mismatch: customer + system ≠ shift outstanding
                    </>
                  )}
                </span>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}
