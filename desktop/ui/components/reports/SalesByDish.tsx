import { Fragment, useState } from "react"
import { ChevronDown, ChevronRight } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

function money(amount: number): string {
  return `KSH ${Number(amount).toLocaleString("en-KE", { maximumFractionDigits: 2 })}`
}

function periodLabel(mealType: string): string {
  const key = mealType.toUpperCase()
  return key.charAt(0) + key.slice(1).toLowerCase()
}

function isStockPeriod(mealType: string | undefined): boolean {
  return mealType === "PACKAGE" || mealType === "BEVERAGE"
}

function stockLabel(value: number | null): string {
  if (value === null) return "—"
  return Number(value).toLocaleString("en-KE", { maximumFractionDigits: 2 })
}

function periodClasses(mealType: string): { active: string; idle: string } {
  switch (mealType.toUpperCase()) {
    case "BREAKFAST":
      return { active: "border-green-600 bg-green-600 text-white hover:bg-green-700", idle: "border-green-200 bg-green-50 text-green-700 hover:bg-green-100" }
    case "LUNCH":
      return { active: "border-orange-600 bg-orange-600 text-white hover:bg-orange-700", idle: "border-orange-200 bg-orange-50 text-orange-700 hover:bg-orange-100" }
    case "DINNER":
      return { active: "border-red-600 bg-red-600 text-white hover:bg-red-700", idle: "border-red-200 bg-red-50 text-red-700 hover:bg-red-100" }
    default:
      return { active: "border-blue-600 bg-blue-600 text-white hover:bg-blue-700", idle: "border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100" }
  }
}

interface Props {
  data: ShiftSalesByDish
}

function SalesByDish({ data }: Props) {
  const [activePeriod, setActivePeriod] = useState<string>(data.periods[0]?.mealType ?? "")
  const [expanded, setExpanded] = useState<Set<string>>(new Set())

  const active = data.periods.find((period) => period.mealType === activePeriod) ?? data.periods[0]
  const activeIsStock = isStockPeriod(active?.mealType)
  const activeRemaining = active?.rows.reduce((sum, row) => sum + (row.remaining ?? 0), 0) ?? 0

  function toggleRow(key: string) {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">Sales by Dish</CardTitle>
          <span className="text-xs text-admin-muted">
            {data.totals.quantity} serving{data.totals.quantity === 1 ? "" : "s"} · {money(data.totals.total)}
          </span>
        </div>
      </CardHeader>
      <CardContent>
        {data.periods.length === 0 ? (
          <p className="text-sm text-admin-muted">No sales recorded for this shift.</p>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {data.periods.map((period) => {
                const styles = periodClasses(period.mealType)
                const isActive = active?.mealType === period.mealType
                return (
                  <Button
                    key={period.mealType}
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setActivePeriod(period.mealType)}
                    className={cn(
                      "h-auto rounded-full px-3 py-1 text-xs font-semibold",
                      isActive ? styles.active : styles.idle,
                    )}
                  >
                    {periodLabel(period.mealType)}
                    <span className={cn("ml-1 font-bold", isActive ? "text-white/80" : "opacity-70")}>
                      {period.totals.quantity}
                    </span>
                  </Button>
                )
              })}
            </div>

            {active && (
              <>
                {activeIsStock && (
                  <p className="text-xs text-admin-muted">
                    {active.mealType === "PACKAGE"
                      ? "Package items — sold this shift vs current remaining stock."
                      : "Waiter beverage items — sold this shift vs current remaining stock."}
                  </p>
                )}

                <div className="overflow-x-auto">
                  <table className={cn("w-full text-sm", activeIsStock ? "min-w-[840px]" : "min-w-[760px]")}>
                    <thead>
                      <tr className="border-b border-admin-card-border text-xs text-admin-muted">
                        <th className="px-3 py-2 text-left font-medium">Dish</th>
                        <th className="px-3 py-2 text-right font-medium">{activeIsStock ? "Sold" : "Qty"}</th>
                        {activeIsStock && <th className="px-3 py-2 text-right font-medium">Remaining</th>}
                        <th className="px-3 py-2 text-right font-medium">Unit Price</th>
                        {!activeIsStock && <th className="px-3 py-2 text-right font-medium">Add-ons</th>}
                        <th className="px-3 py-2 text-right font-medium text-green-700">Paid</th>
                        <th className="px-3 py-2 text-right font-medium text-amber-700">Outstanding</th>
                        <th className="px-3 py-2 text-right font-medium">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {active.rows.map((row) => {
                        const canExpand = row.addOns.length > 0
                        const isExpanded = expanded.has(row.key)
                        return (
                          <Fragment key={row.key}>
                            <tr
                              className={cn(
                                "border-b border-admin-card-border last:border-0",
                                activeIsStock && row.quantity === 0 && "bg-admin-content/30",
                              )}
                            >
                              <td className="px-3 py-2">
                                <div className="flex items-start gap-1.5">
                                  {canExpand ? (
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon"
                                      className="mt-0.5 h-5 w-5 shrink-0"
                                      onClick={() => toggleRow(row.key)}
                                      aria-label={isExpanded ? "Hide add-ons" : "Show add-ons"}
                                    >
                                      {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                                    </Button>
                                  ) : (
                                    <span className="mt-0.5 h-5 w-5 shrink-0" />
                                  )}
                                  <div className="min-w-0">
                                    <div className={cn("font-medium", activeIsStock && row.quantity === 0 ? "text-admin-muted" : "text-admin-header-text")}>
                                      {row.name}
                                      {row.portionName ? <span className="text-admin-muted"> — {row.portionName}</span> : null}
                                    </div>
                                    {row.addOns.length > 0 && (
                                      <div className="text-[10px] text-admin-muted">
                                        {row.addOns.map((addOn) => addOn.name).join(", ")}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </td>
                              <td className={cn("px-3 py-2 text-right tabular-nums", activeIsStock && row.quantity === 0 && "text-admin-muted")}>
                                {row.quantity}
                              </td>
                              {activeIsStock && (
                                <td
                                  className={cn(
                                    "px-3 py-2 text-right font-semibold tabular-nums",
                                    row.remaining !== null && row.remaining <= 0 ? "text-red-600" : "text-admin-header-text",
                                  )}
                                >
                                  {stockLabel(row.remaining)}
                                </td>
                              )}
                              <td className="px-3 py-2 text-right tabular-nums">{money(row.unitPrice)}</td>
                              {!activeIsStock && (
                                <td className="px-3 py-2 text-right tabular-nums">
                                  {row.addOnsTotal > 0 ? money(row.addOnsTotal) : row.addOns.length > 0 ? "Free" : "—"}
                                </td>
                              )}
                              <td className="px-3 py-2 text-right tabular-nums text-green-700">{money(row.paid)}</td>
                              <td className="px-3 py-2 text-right tabular-nums text-amber-700">
                                {row.outstanding > 0 ? money(row.outstanding) : "—"}
                              </td>
                              <td className="px-3 py-2 text-right font-semibold tabular-nums">{money(row.total)}</td>
                            </tr>
                            {isExpanded &&
                              row.addOns.map((addOn) => (
                                <tr key={`${row.key}::${addOn.name}`} className="border-b border-admin-card-border bg-admin-content/60 last:border-0">
                                  <td className="py-1.5 pl-12 pr-3 text-xs text-admin-muted">
                                    + {addOn.name} × {addOn.qty}
                                  </td>
                                  <td className="px-3 py-1.5" />
                                  {activeIsStock && <td className="px-3 py-1.5" />}
                                  <td className="px-3 py-1.5" />
                                  {!activeIsStock && (
                                    <td className="px-3 py-1.5 text-right text-xs tabular-nums text-admin-muted">{money(addOn.amount)}</td>
                                  )}
                                  <td className="px-3 py-1.5" />
                                  <td className="px-3 py-1.5" />
                                  <td className="px-3 py-1.5" />
                                </tr>
                              ))}
                          </Fragment>
                        )
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-admin-card-border font-semibold">
                        <td className="px-3 py-2 text-xs uppercase tracking-wide text-admin-muted">
                          {periodLabel(active.mealType)} total
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{active.totals.quantity}</td>
                        {activeIsStock && (
                          <td className="px-3 py-2 text-right tabular-nums">{stockLabel(activeRemaining)}</td>
                        )}
                        <td className="px-3 py-2" />
                        {!activeIsStock && <td className="px-3 py-2" />}
                        <td className="px-3 py-2 text-right tabular-nums text-green-700">{money(active.totals.paid)}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-amber-700">{money(active.totals.outstanding)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{money(active.totals.total)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                <div className="grid gap-2 pt-1 sm:grid-cols-3 lg:grid-cols-7">
                  <Stat label="Paid" value={money(data.reconciliation.paid)} className="text-green-700" />
                  <Stat label="Outstanding" value={money(data.reconciliation.outstanding)} className="text-amber-700" />
                  <Stat label="Total" value={money(data.reconciliation.total)} />
                  <Stat label="Cash" value={money(data.reconciliation.cash)} className="text-orange-700" />
                  <Stat label="M-Pesa" value={money(data.reconciliation.mpesa)} className="text-green-700" />
                  <Stat label="Collected" value={money(data.reconciliation.collected)} />
                  <Stat
                    label="Difference"
                    value={money(data.reconciliation.difference)}
                    className={data.reconciliation.difference === 0 ? "text-green-700" : "text-red-600"}
                  />
                </div>
              </>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function Stat({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className="rounded-lg border border-admin-card-border bg-admin-content/40 px-3 py-2">
      <div className="text-[10px] font-medium uppercase tracking-wide text-admin-muted">{label}</div>
      <div className={cn("text-sm font-bold tabular-nums", className)}>{value}</div>
    </div>
  )
}

export default SalesByDish
