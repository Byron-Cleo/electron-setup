import {
  AlertTriangle,
  CheckCircle2,
  Coffee,
  Landmark,
  AlertCircle,
  MoonStar,
  Sparkles,
  UtensilsCrossed,
  Wallet,
  type LucideIcon,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { cn } from "@/lib/utils"
import SalesByDish from "./SalesByDish"
import StockHandoff from "./StockHandoff"

function money(amount: number): string {
  return `KSH ${Number(amount).toLocaleString("en-KE", { maximumFractionDigits: 2 })}`
}

function formatTime(iso: string | null | undefined): string {
  if (!iso) return "—"
  return new Date(iso).toLocaleTimeString("en-KE", { hour: "numeric", minute: "2-digit", hour12: true }).toUpperCase()
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-KE", { dateStyle: "medium" })
}

function driftLabel(minutes: number | null, verb: "Opened" | "Closed"): string {
  if (minutes === null) return "—"
  if (minutes === 0) return `${verb} on time`
  const magnitude = Math.abs(minutes)
  const early = minutes < 0
  const hours = Math.floor(magnitude / 60)
  const mins = magnitude % 60
  let duration: string
  if (hours > 0 && mins > 0) duration = `${hours} h ${mins} min`
  else if (hours > 0) duration = `${hours} h`
  else duration = `${mins} min`
  return `${verb} ${duration} ${early ? "early" : "late"}`
}

function mealPeriodPill(mealType: string): {
  name: string
  border: string
  bg: string
  strong: string
  soft: string
  icon: LucideIcon
} {
  const key = mealType.toUpperCase()
  const name = key.charAt(0) + key.slice(1).toLowerCase()
  switch (key) {
    case "BREAKFAST":
      return { name, border: "border-green-200", bg: "bg-green-50", strong: "text-green-700", soft: "text-green-600", icon: Coffee }
    case "LUNCH":
      return { name, border: "border-orange-200", bg: "bg-orange-50", strong: "text-orange-700", soft: "text-orange-600", icon: UtensilsCrossed }
    case "DINNER":
      return { name, border: "border-red-200", bg: "bg-red-50", strong: "text-red-700", soft: "text-red-600", icon: MoonStar }
    default:
      return { name, border: "border-blue-200", bg: "bg-blue-50", strong: "text-blue-700", soft: "text-blue-600", icon: Sparkles }
  }
}

interface Props {
  report: ShiftReport
}

interface RevenueRow {
  mealType: string
  items: number
  total: number
}

function ShiftReportIIView({ report }: Props) {
  const { shift, revenue, production, summary, payments } = report

  // Revenue shown here covers the SAME orders the Orders tile counts, so the
  // amount includes outstanding (unpaid) orders. The paid-only figure stays
  // on the old report and in the payment summary as "System Revenue (Paid
  // Only)".
  const revenueWithOutstanding = report.revenueWithOutstanding
  const revenueTotals: ShiftRevenueWithOutstandingEntry = revenueWithOutstanding
    ? revenueWithOutstanding.total
    : { orders: 0, paid: revenue.total, outstanding: 0, total: revenue.total }
  const revenueEntries: [string, ShiftRevenueWithOutstandingEntry][] = revenueWithOutstanding
    ? (Object.entries(revenueWithOutstanding) as [string, ShiftRevenueWithOutstandingEntry][]).filter(
        ([key]) => key !== "total",
      )
    : (
        Object.entries(revenue) as [string, ShiftRevenueEntry][]
      )
        .filter(([key]) => key !== "total")
        .map(
          ([key, entry]) =>
            [key, { orders: entry.orders, paid: entry.total, outstanding: 0, total: entry.total }] as [
              string,
              ShiftRevenueWithOutstandingEntry,
            ],
        )

  // The Revenue by Meal Period card relays the Sales by Dish tabs, so both
  // sections attribute money the same way. Order-level grouping put cooked
  // food placed on a package/beverage order under PACKAGE/BEVERAGE, which
  // made the package and beverage totals disagree with the dishes actually
  // sold. Sales by Dish already resolves that (package and beverage goods are
  // counted as sold; cooked food falls back to the meal period implied by the
  // order time), so its period totals are the ones shown here.
  const dishPeriods = report.salesByDish?.periods ?? []
  const revenueRows: RevenueRow[] = dishPeriods.length
    ? dishPeriods.map((period) => ({
        mealType: period.mealType,
        items: period.totals.quantity,
        total: period.totals.total,
      }))
    : revenueEntries.map(([mealType, entry]) => ({
        mealType,
        items: entry.orders,
        total: entry.total,
      }))
  const revenueRowsTotal = revenueRows.reduce((sum, row) => sum + row.total, 0)

  return (
    <div className="space-y-4">
      {/* Summary tiles */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-admin-muted">Orders</p>
            <p className="text-2xl font-bold text-admin-header-text">{summary.totalOrders}</p>
            {summary.firstOrderAt && summary.lastOrderAt && (
              <p className="mt-0.5 text-[10px] font-semibold leading-tight text-orange-600">
                Orders Between {formatTime(summary.firstOrderAt)} — {formatTime(summary.lastOrderAt)}
              </p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-admin-muted">Voided</p>
            <p
              className={cn(
                "text-2xl font-bold",
                summary.voidedOrders > 0 ? "text-red-600" : "text-admin-header-text",
              )}
            >
              {summary.voidedOrders}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-admin-muted">Revenue</p>
            <p className="text-2xl font-bold text-admin-header-text">{money(revenueTotals.total)}</p>
            {revenueTotals.outstanding > 0 && (
              <p className="mt-0.5 text-[10px] font-semibold leading-tight text-amber-600">
                incl. {money(revenueTotals.outstanding)} outstanding
              </p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-admin-muted">Drift</p>
            <p
              className={cn(
                "flex items-center gap-1.5 text-lg font-bold",
                shift.driftMinutes > 15 ? "text-amber-600" : "text-green-600",
              )}
            >
              {shift.driftMinutes > 15 && <AlertTriangle className="h-4 w-4" />}
              {shift.isOpen ? "Open" : shift.driftMinutes > 0 ? `${shift.driftMinutes}m late` : "On time"}
            </p>
          </CardContent>
        </Card>
      
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Plate Movement</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-xs text-admin-muted">Plate Movement Overview</p>
              <div className="space-y-2">
                {report.plateMovement.map((item) => (
                  <div key={item.menuId} className="flex items-center gap-2">
                    <span className="font-medium">{item.menuName}</span>
                    <span className="text-xs text-gray-500">(Plates: {item.platesCooked} cooked, {item.platesReceived} received, {item.platesSold} sold)</span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card></div>

      {/* Shift metadata */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Shift Details</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="mb-3 text-sm">
            <span className="text-admin-muted">Period: </span>
            <span className="font-medium">
              {shift.type === "DAY" ? "Day" : "Night"} shift · {formatDate(shift.operationDay)} · opened by{" "}
              <span className="font-bold text-red-600">SYSTEM</span>
            </span>
            {report.shift.isOpen && (
              <span
                className={cn(
                  "ml-3 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold",
                  report.shift.autoClosed
                    ? "bg-amber-100 text-amber-700"
                    : "bg-blue-100 text-blue-700",
                )}
              >
                {report.shift.autoClosed ? (
                  <AlertTriangle className="h-3 w-3" />
                ) : (
                  <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-blue-600" />
                )}
                {report.shift.autoClosed ? "Awaiting Manual Close" : "Live"}
              </span>
            )}
            {report.shift.finalCloseSource === "FORCED" && (
              <span className="ml-3 inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-700">
                <AlertTriangle className="h-3 w-3" />
                System Closed — drift limit reached
              </span>
            )}
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-md border border-admin-card-border p-3">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-admin-muted">
                Configured
              </p>
              <div className="space-y-1 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-admin-muted">Open time</span>
                  <span className="font-medium">{formatTime(shift.autoOpenTime)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-admin-muted">Close time</span>
                  <span className="font-medium">{formatTime(shift.autoCloseTime)}</span>
                </div>
              </div>
            </div>
            <div className="rounded-md border border-admin-card-border p-3">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-admin-muted">
                Actual &amp; Drift
              </p>
              <div className="space-y-1 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-admin-muted">Open time</span>
                  <span className="font-medium">{formatTime(shift.autoOpenTime)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-admin-muted">Opening drift</span>
                  <span
                    className={cn(
                      "font-medium",
                      shift.openingDriftMinutes !== 0 && "text-amber-600",
                    )}
                  >
                    {driftLabel(shift.openingDriftMinutes, "Opened")}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-admin-muted">Close time</span>
                  <span className="font-medium">{formatTime(shift.finalClosedAt ?? shift.autoClosedAt ?? shift.autoCloseTime)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-admin-muted">Closing drift</span>
                  <span
                    className={cn(
                      "font-medium",
                      shift.closingDriftMinutes !== 0 && "text-amber-600",
                    )}
                  >
                    {driftLabel(shift.closingDriftMinutes, "Closed")}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {report.salesByDish && <SalesByDish data={report.salesByDish} />}

      <StockHandoff report={report} />

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Revenue by meal period */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Revenue by Meal Period</CardTitle>
            <p className="text-xs text-admin-muted">
              Amounts follow the Sales by Dish tabs — package and beverage rows show what was sold.
            </p>
          </CardHeader>
          <CardContent>
            {revenueRows.length === 0 ? (
              <p className="text-sm text-admin-muted">No revenue recorded for this shift.</p>
            ) : (
              <div className="space-y-3">
                <div className="grid gap-3">
                  {revenueRows.map((row) => {
                    const pill = mealPeriodPill(row.mealType)
                    const Icon = pill.icon
                    return (
                      <div
                        key={row.mealType}
                        className={cn("flex items-center justify-between gap-2 rounded-lg border p-3 text-sm", pill.border, pill.bg)}
                      >
                        <span className={cn("flex min-w-0 items-center gap-1.5 font-medium", pill.strong)}>
                          <Icon className="h-3.5 w-3.5 shrink-0" /> {pill.name}
                          <span className={cn("whitespace-nowrap text-xs font-normal", pill.soft)}>
                            ({row.items} {row.items === 1 ? "item" : "items"})
                          </span>
                        </span>
                        <span className={cn("shrink-0 font-bold", pill.strong)}>{money(row.total)}</span>
                      </div>
                    )
                  })}
                </div>
                <div className="flex items-center justify-between text-sm font-semibold">
                  <span>Total</span>
                  <span>{money(revenueRowsTotal)}</span>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Production vs Sales */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">
              Production vs Sales <span className="text-sm font-bold text-red-600">(Projection not yet implemented)</span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-1 text-sm">
              <div className="flex items-center justify-between border-b border-admin-card-border py-1">
                <span className="text-admin-muted">Production cost</span>
                <span>{money(production.totalCost)}</span>
              </div>
              <div className="flex items-center justify-between border-b border-admin-card-border py-1">
                <span className="text-admin-muted">Sales</span>
                <span>{money(production.totalSales)}</span>
              </div>
              <div className="flex items-center justify-between border-b border-admin-card-border py-1">
                <span className="font-medium">Variance</span>
                <span
                  className={cn(
                    "font-medium",
                    production.variance < 0 ? "text-red-600" : "text-green-600",
                  )}
                >
                  {money(production.variance)}
                </span>
              </div>
              <div className="flex items-center justify-between py-1">
                <span className="text-admin-muted">Profit margin</span>
                <span className="flex items-center gap-1.5">
                  {production.profitMargin}
                  {production.variance >= 0 && (
                    <CheckCircle2 className="h-4 w-4 text-green-600" />
                  )}
                </span>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Payment Reconciliation */}
      {payments && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Payment Reconciliation</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-lg border border-green-200 bg-green-50 p-3">
              <p className="text-xs text-green-700 font-medium flex items-center gap-1 mb-2">
                <Wallet className="h-3 w-3" /> M-Pesa
              </p>
              <div className="space-y-1 text-sm">
                <div className="flex justify-between">
                  <span className="text-xs text-green-600">Direct M-Pesa Amount:</span>
                  <span className="font-medium text-green-700">{money(payments.mpesaDirect)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-xs text-green-600">From M-Pesa + Cash Orders' Amount:</span>
                  <span className="font-medium text-green-700">{money(payments.mpesaFromPartial)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-xs text-green-600">Manager Declared Amount:</span>
                  <span className="font-medium text-green-700">
                    {payments.declaredMpesa !== null ? money(payments.declaredMpesa) : "—"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="font-bold text-green-600">Total M-Pesa</span>
                  <span className="font-bold text-green-700">{money(payments.mpesaTotal)}</span>
                </div>
                <div className="flex justify-between border-t border-green-200 pt-1">
                  <span className="font-medium text-green-600">Variance</span>
                  <span className={`font-bold ${payments.mpesaVariance !== null && payments.mpesaVariance < 0 ? "text-red-600" : "text-green-700"}`}>
                    {payments.mpesaVariance !== null ? money(payments.mpesaVariance) : "—"}
                  </span>
                </div>
              </div>
            </div>
            <div className="rounded-lg border border-orange-200 bg-orange-50 p-3">
              <p className="text-xs text-orange-700 font-medium flex items-center gap-1 mb-2">
                <Landmark className="h-3 w-3" /> Cash
              </p>
              <div className="space-y-1 text-sm">
                <div className="flex justify-between">
                  <span className="text-xs text-orange-600">Direct Cash Amount:</span>
                  <span className="font-medium text-orange-700">{money(payments.cashDirect)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-xs text-orange-600">From M-Pesa + Cash Orders' Amount:</span>
                  <span className="font-medium text-orange-700">{money(payments.cashFromPartial)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-xs text-orange-600">Manager Declared Amount:</span>
                  <span className="font-medium text-orange-700">
                    {payments.declaredCash !== null ? money(payments.declaredCash) : "—"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="font-bold text-orange-600">Total Cash</span>
                  <span className="font-bold text-orange-700">{money(payments.cashTotal)}</span>
                </div>
                <div className="flex justify-between border-t border-orange-200 pt-1">
                  <span className="font-medium text-orange-600">Variance</span>
                  <span className={`font-bold ${payments.cashVariance !== null && payments.cashVariance < 0 ? "text-red-600" : "text-orange-700"}`}>
                    {payments.cashVariance !== null ? money(payments.cashVariance) : "—"}
                  </span>
                </div>
              </div>
            </div>
            <div className="rounded-lg border border-violet-200 bg-violet-50 p-3">
              <p className="text-xs text-violet-700 font-medium flex items-center gap-1 mb-2">
                <Wallet className="h-3 w-3" /> M-Pesa + Cash
              </p>
              <div className="space-y-1 text-sm">
                <div className="flex justify-between">
                  <span className="text-xs text-violet-600">Total Orders:</span>
                  <span className="font-medium text-violet-700">{payments.partial.count}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-xs text-violet-600">M-Pesa Portion Amount:</span>
                  <span className="font-medium text-green-700">{money(payments.partial.mpesaTotal)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-xs text-violet-600">Cash Portion Amount:</span>
                  <span className="font-medium text-orange-700">{money(payments.partial.cashTotal)}</span>
                </div>
                <div className="flex justify-between border-t border-violet-200 pt-1">
                  <span className="font-bold text-violet-600">Total Partial Amount:</span>
                  <span className="font-bold text-violet-700">{money(payments.partial.total)}</span>
                </div>
              </div>
            </div>
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
              <p className="text-xs text-amber-700 font-medium flex items-center gap-1 mb-2">
                <AlertCircle className="h-3 w-3" /> Unpaid
              </p>
              <div className="space-y-1 text-sm">
                <div className="flex justify-between">
                  <span className="text-amber-600">Unpaid Orders</span>
                  <span className="font-medium text-amber-700">{payments.unpaid.count}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-amber-600">Unpaid Total Amount:</span>
                  <span className="font-medium text-amber-700">{money(payments.unpaid.total)}</span>
                </div>
                <div className="flex justify-between border-t border-amber-200 pt-1">
                  <span className="font-medium text-amber-600">System Revenue (Paid Only)</span>
                  <span className="font-bold text-amber-700">{money(payments.cashTotal + payments.mpesaTotal)}</span>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}

export default ShiftReportIIView
