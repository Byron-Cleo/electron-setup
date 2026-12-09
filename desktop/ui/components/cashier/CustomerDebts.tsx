import { useEffect, useMemo, useState } from "react"
import { CalendarDays, Moon, Sun } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { DataTable, type Column } from "@/components/ui/data-table"
import { Heading } from "@/components/ui/heading"
import { DatePicker } from "@/components/ui/date-picker"
import BackButton from "@/components/shared/BackButton"
import { getShiftConfigs, listShifts, listShiftsByRange } from "@/lib/api"
import { cn } from "@/lib/utils"
import { money, formatDateKey, formatDisplayDate, last7Days } from "./debt-utils"
import { CustomerDebtDetail } from "./CustomerDebtDetail"

interface Props {
  onBack: () => void
}

type ShiftType = "DAY" | "NIGHT"

const SHIFT_COLUMNS: Column[] = [
  { label: "Date", key: "date", align: "center" },
  { label: "Orders", key: "orders", align: "center" },
  { label: "Unpaid", key: "unpaidOrders", align: "center" },
  { label: "Outstanding", key: "outstanding", align: "center" },
  {
    label: (
      <span className="leading-tight">
        <span className="block">Waiter</span>
        <span className="block">System Marked</span>
      </span>
    ),
    key: "systemMarked",
    align: "center",
  },
]

export function CustomerDebts({ onBack }: Props) {
  const [view, setView] = useState<"shift-selection" | "date-list" | "customer-detail">("shift-selection")
  const [selectedShiftType, setSelectedShiftType] = useState<ShiftType>("DAY")
  const [from, setFrom] = useState<Date | null>(() => last7Days().from)
  const [to, setTo] = useState<Date | null>(() => last7Days().to)
  const [shifts, setShifts] = useState<Shift[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [shiftTotals, setShiftTotals] = useState<Record<ShiftType, { customer: number; system: number; total: number }>>({
    DAY: { customer: 0, system: 0, total: 0 },
    NIGHT: { customer: 0, system: 0, total: 0 },
  })
  const [shiftTimes, setShiftTimes] = useState<Record<ShiftType, string>>({
    DAY: "6:30 AM – 5:30 PM",
    NIGHT: "5:30 PM – 6:30 AM",
  })

  useEffect(() => {
    let cancelled = false

    async function load() {
      try {
        // All-time totals across every recorded shift (not limited to last 7 days).
        const all = await listShifts()
        if (cancelled) return
        const sum = (rows: Shift[]) => {
          const total = rows.reduce((s, r) => s + Number(r.outstanding ?? 0), 0)
          const system = rows.reduce((s, r) => s + Number(r.unassignedOutstanding ?? 0), 0)
          const customer = Math.max(0, total - system)
          return { customer, system, total }
        }
        setShiftTotals({
          DAY: sum(all.filter((s) => s.type === "DAY")),
          NIGHT: sum(all.filter((s) => s.type === "NIGHT")),
        })
      } catch {
        // totals are advisory; ignore
      }
    }

    load()
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    let cancelled = false

    async function load() {
      try {
        const configs = await getShiftConfigs()
        if (cancelled) return
        const fmt = (t: string) =>
          new Date("1970-01-01T" + t + ":00")
            .toLocaleTimeString("en-KE", { hour: "numeric", minute: "2-digit", hour12: true })
            .replace(/\s?([AP]M)/i, " $1")
            .toUpperCase()
        const range = (type: ShiftType) => {
          const cfg = configs.find((c) => c.type === type)
          return cfg ? `${fmt(cfg.autoOpenTime)} – ${fmt(cfg.autoCloseTime)}` : undefined
        }
        setShiftTimes((prev) => ({
          DAY: range("DAY") ?? prev.DAY,
          NIGHT: range("NIGHT") ?? prev.NIGHT,
        }))
      } catch {
        // fall back to defaults
      }
    }

    load()
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    let cancelled = false

    async function load() {
      if (!selectedShiftType || !from || !to) return
      const type = selectedShiftType
      const fromKey = formatDateKey(from)
      const toKey = formatDateKey(to)

      setLoading(true)
      setError(null)
      try {
        const shiftsData = await listShiftsByRange(type, fromKey, toKey)
        if (!cancelled) {
          shiftsData.sort((a, b) => formatDateKey(new Date(b.operationDay)).localeCompare(formatDateKey(new Date(a.operationDay))))
          setShifts(shiftsData)
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load shifts")
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    load()
    return () => { cancelled = true }
  }, [selectedShiftType, from, to])

  function resetRange() {
    const range = last7Days()
    setFrom(range.from)
    setTo(range.to)
  }

  function handleShiftSelect(shiftType: ShiftType) {
    setSelectedShiftType(shiftType)
    resetRange()
    setView("date-list")
  }

  function handleRowClick(shift: Shift) {
    setSelectedDate(formatDateKey(new Date(shift.operationDay)))
    setView("customer-detail")
  }

  function handleBack() {
    if (view === "customer-detail") setView("date-list")
    else if (view === "date-list") setView("shift-selection")
    else onBack()
  }

  const renderShiftCell = useMemo(() => {
    return (row: Shift, col: Column) => {
      switch (col.key) {
        case "date":
          return <span className="text-center font-medium text-admin-header-text">{formatDisplayDate(new Date(row.operationDay))}</span>
        case "orders":
          return <span className="text-center tabular-nums">{row.orderCount ?? 0}</span>
        case "unpaidOrders":
          return (
            <span className={cn("text-center tabular-nums", (row.unpaidOrders ?? 0) > 0 ? "font-medium text-amber-600" : "")}>
              {row.unpaidOrders ?? 0}
            </span>
          )
        case "outstanding":
          return (
            <span className={cn("text-center font-medium tabular-nums", (row.outstanding ?? 0) > 0 ? "text-amber-600" : "")}>
              {money(row.outstanding ?? 0)}
            </span>
          )
        case "systemMarked":
          return (
            <span className={cn("text-center font-medium tabular-nums", (row.unassignedOutstanding ?? 0) > 0 ? "text-red-600" : "")}>
              {money(row.unassignedOutstanding ?? 0)}
            </span>
          )
        default:
          return null
      }
    }
  }, [])

  if (view === "customer-detail" && selectedDate) {
    return (
      <CustomerDebtDetail
        date={selectedDate}
        shiftType={selectedShiftType}
        onBack={handleBack}
      />
    )
  }

  if (view === "shift-selection") {
    return (
      <div className="space-y-4">
        <div className="relative flex items-center justify-center">
          <div className="absolute left-0">
            <BackButton onClick={onBack} />
          </div>
          <Heading as="h2" className="text-center text-xl text-admin-header-text">
            Select Customer Outstanding Debts
          </Heading>
        </div>

        <div className="mx-auto mt-6 grid w-full max-w-4xl grid-cols-1 justify-items-center gap-5 md:grid-cols-2">
          <ShiftDebtCard shiftType="DAY" totals={shiftTotals.DAY} timeRange={shiftTimes.DAY} onClick={() => handleShiftSelect("DAY")} />
          <ShiftDebtCard shiftType="NIGHT" totals={shiftTotals.NIGHT} timeRange={shiftTimes.NIGHT} onClick={() => handleShiftSelect("NIGHT")} />
        </div>
      </div>
    )
  }

  const isDay = selectedShiftType === "DAY"
  const shiftLabel = isDay ? "Day" : "Night"

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <BackButton onClick={handleBack} />
        <div className="flex-1">
          <Heading as="h2" className="text-center text-xl text-admin-header-text">
            {shiftLabel} Shift Outstanding
          </Heading>
        </div>
      </div>

      <Card className="print:hidden">
        <CardContent className="flex flex-wrap items-center gap-3 p-4">
          <span className={cn(
            "inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold",
            isDay ? "bg-yellow-100 text-yellow-700" : "bg-indigo-100 text-indigo-700",
          )}>
            {shiftLabel} Shift
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <CalendarDays className="h-4 w-4 shrink-0 text-admin-muted" />
            <DatePicker value={from} onChange={setFrom} placeholder="From" className="w-full sm:w-[150px]" />
            <span className="text-admin-muted">→</span>
            <DatePicker value={to} onChange={setTo} placeholder="To" className="w-full sm:w-[150px]" />
          </div>
          <Button variant="outline" size="sm" onClick={resetRange}>Last 7 days</Button>
        </CardContent>
      </Card>

      <DataTable
        columns={SHIFT_COLUMNS}
        data={shifts}
        renderCell={renderShiftCell}
        onRowClick={handleRowClick}
        keyExtractor={(s) => s.id}
        rowClassName={() => "cursor-pointer hover:bg-admin-content/50"}
        emptyMessage={loading ? "Loading shifts..." : `No ${shiftLabel} shifts in the selected range.`}
      />

      {error && (
        <Card>
          <CardContent className="p-6 text-sm text-red-600">{error}</CardContent>
        </Card>
      )}
    </div>
  )
}

interface ShiftDebtCardProps {
  shiftType: ShiftType
  totals: { customer: number; system: number; total: number }
  timeRange: string
  onClick: () => void
}

function ShiftDebtCard({ shiftType, totals, timeRange, onClick }: ShiftDebtCardProps) {
  const isDay = shiftType === "DAY"
  const shiftLabel = isDay ? "Day" : "Night"
  const ShiftIcon = isDay ? Sun : Moon
  const shiftColor = isDay ? "text-amber-500" : "text-indigo-500"
  const shiftBg = isDay ? "bg-amber-50" : "bg-indigo-50"
  const shiftBorder = isDay ? "border-amber-200" : "border-indigo-200"

  return (
    <Card
      className={cn("h-full w-full cursor-pointer p-6 transition-colors hover:border-admin-accent md:w-[80%]", shiftBorder)}
      onClick={onClick}
    >
      <div className="flex items-center gap-4">
        <div className={cn("flex h-12 w-12 items-center justify-center rounded-lg", shiftBg)}>
          <ShiftIcon size={24} className={shiftColor} />
        </div>
        <div className="min-w-0">
          <Heading as="h3" className="text-base text-admin-header-text">{shiftLabel} Outstanding Debt</Heading>
          <p className="mt-1 text-2xl font-bold tabular-nums text-amber-700">{money(totals.total)}</p>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px]">
            <span className="text-amber-700">Customer Amount {money(totals.customer)}</span>
            <span className="text-red-600">System Marked Amount {money(totals.system)}</span>
          </div>
          <p className="mt-1 text-xs font-medium text-admin-muted">{timeRange}</p>
        </div>
      </div>
    </Card>
  )
}
