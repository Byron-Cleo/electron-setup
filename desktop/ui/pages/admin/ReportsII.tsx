import { useEffect, useMemo, useState } from "react"
import { CalendarDays, ShieldX, ClipboardList, Eye, AlertTriangle, Lock, Users, Printer } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Heading } from "@/components/ui/heading"
import { Button } from "@/components/ui/button"
import { DatePicker } from "@/components/ui/date-picker"
import { DataTable } from "@/components/ui/data-table"
import BackButton from "@/components/shared/BackButton"
import ShiftCloseDialog from "@/components/shift/ShiftCloseDialog"
import ShiftReportIIView from "@/components/reports/ShiftReportII"
import { CustomerOrderDetail } from "@/components/cashier/CustomerOrderDetail"
import { WaiterOrderDetail } from "@/components/cashier/WaiterOrderDetail"
import { WaitersReportDetail } from "./Reports"
import { getShiftReport, listShiftsByRange, getShiftConfigs, getShift, getCustomersOutstanding } from "@/lib/api"
import { useAuthStore } from "@/stores/auth"
import { useLiveRefresh } from "@/hooks/useLiveRefresh"
import { cn } from "@/lib/utils"

type ActiveView = "shift-report" | "waiters-report" | "customers-outstanding" | null
type ShiftSubView = "types" | "list" | "detail"

const cards: {
  title: string
  description: string
  icon: typeof ClipboardList
  view: NonNullable<ActiveView>
}[] = [
  {
    title: "Shift Report",
    description: "New sales-by-dish view with paid and outstanding reconciliation",
    icon: ClipboardList,
    view: "shift-report",
  },
  {
    title: "Waiters Report",
    description: "Void analytics per waiter for a selected date",
    icon: ShieldX,
    view: "waiters-report",
  },
  {
    title: "Customers' Outstanding Report",
    description: "Outstanding balances per customer, reconciled to the shift total",
    icon: Users,
    view: "customers-outstanding",
  },
]

function todayStart(): Date {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate())
}

function dateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

function formatDateKey(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso) : iso
  return d.toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" })
}

function operationDayKey(value: string | Date): string {
  const d = typeof value === "string" ? new Date(value) : value
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`
}

function last7Days(): { from: Date; to: Date } {
  const to = todayStart()
  const from = new Date(to)
  from.setDate(from.getDate() - 6)
  return { from, to }
}

function formatTime(iso: string | null): string {
  if (!iso) return "—"
  return new Date(iso).toLocaleTimeString("en-KE", { hour: "2-digit", minute: "2-digit" })
}

function formatHm(hhmm: string | null | undefined): string {
  if (!hhmm) return "—"
  const [h, m] = hhmm.split(":")
  const hour = Number(h)
  if (Number.isNaN(hour)) return hhmm
  const period = hour >= 12 ? "PM" : "AM"
  const displayHour = hour % 12 === 0 ? 12 : hour % 12
  return `${displayHour}:${m ?? "00"} ${period}`
}

function money(amount: number): string {
  return `KSH ${Number(amount).toLocaleString("en-KE", { maximumFractionDigits: 2 })}`
}

function shiftStatus(shift: Shift): { label: string; cls: string } {
  if (shift.isOpen && !shift.autoClosed) {
    return { label: "Live", cls: "bg-blue-100 text-blue-700" }
  }
  if (shift.isOpen && shift.autoClosed) {
    return { label: "Awaiting Manual Close", cls: "bg-amber-100 text-amber-700" }
  }
  if (shift.finalCloseSource === "AUTO") {
    return { label: "Closed (Auto)", cls: "bg-slate-100 text-slate-600" }
  }
  return { label: "Closed (Manual)", cls: "bg-green-100 text-green-700" }
}

function ReportsII() {
  const [activeView, setActiveView] = useState<ActiveView>(null)

  return (
    <div>
      <Heading as="h1" className="mb-4 text-admin-header-text">Reports-II</Heading>

      {!activeView && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {cards.map((card) => (
            <Card
              key={card.view}
              className="p-6 cursor-pointer hover:border-admin-accent transition-colors"
              onClick={() => setActiveView(card.view)}
            >
              <div className="flex items-center gap-4">
                <div className="h-12 w-12 rounded-lg bg-green-500/10 flex items-center justify-center">
                  <card.icon size={24} className="text-green-600" />
                </div>
                <div>
                  <Heading as="h3" className="text-lg text-admin-header-text">{card.title}</Heading>
                  <p className="text-sm text-admin-muted mt-1">{card.description}</p>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {activeView === "shift-report" && (
        <ShiftReportSection onBackHome={() => setActiveView(null)} />
      )}
      {activeView === "waiters-report" && (
        <WaitersReportFlow onBackHome={() => setActiveView(null)} />
      )}
      {activeView === "customers-outstanding" && (
        <CustomersOutstandingFlow onBackHome={() => setActiveView(null)} />
      )}
    </div>
  )
}

function ShiftReportSection({ onBackHome }: { onBackHome: () => void }) {
  const user = useAuthStore((s) => s.user)
  const [subview, setSubview] = useState<ShiftSubView>("types")
  const [selectedShiftType, setSelectedShiftType] = useState<string | null>(null)
  const [shiftConfigs, setShiftConfigs] = useState<{ id: string; type: string; autoOpenTime: string; autoCloseTime: string; isActive: boolean }[]>([])
  const [from, setFrom] = useState<Date | null>(() => {
    const d = todayStart()
    d.setDate(d.getDate() - 6)
    return d
  })
  const [to, setTo] = useState<Date | null>(() => todayStart())
  const [shifts, setShifts] = useState<Shift[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [report, setReport] = useState<ShiftReport | null>(null)
  const [viewedShift, setViewedShift] = useState<Shift | null>(null)
  const [closeShift, setCloseShift] = useState<Shift | null>(null)
  const [closeShiftOpen, setCloseShiftOpen] = useState(false)

  useEffect(() => {
    getShiftConfigs().then(setShiftConfigs).catch(() => {})
  }, [])

  useEffect(() => {
    if (subview !== "list" || !selectedShiftType || !from || !to) {
      return
    }
    const shiftType = selectedShiftType
    const fromKey = dateKey(from)
    const toKey = dateKey(to)
    let cancelled = false

    async function loadShifts() {
      setLoading(true)
      setError(null)
      setReport(null)
      setViewedShift(null)
      try {
        const data = await listShiftsByRange(shiftType, fromKey, toKey)
        if (cancelled) return
        setShifts(data)
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load shifts")
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    loadShifts()
    return () => {
      cancelled = true
    }
  }, [subview, selectedShiftType, from, to])

  function resetToLast7Days() {
    const end = todayStart()
    const start = new Date(end)
    start.setDate(start.getDate() - 6)
    setTo(end)
    setFrom(start)
  }

  async function handleSelectShiftType(type: string) {
    setSelectedShiftType(type)
    resetToLast7Days()
    setSubview("list")
  }

  async function handleRowClick(shift: Shift) {
    setReport(null)
    setError(null)
    setSubview("detail")
    setViewedShift(shift)
    try {
      const data = await getShiftReport(shift.id)
      setReport(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load report")
    }
  }

  async function handleCloseClick(shift: Shift) {
    try {
      // ShiftCloseDialog wants a shift with its orders included.
      const full = await getShift(shift.id)
      setCloseShift(full)
      setCloseShiftOpen(true)
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to load shift")
    }
  }

  async function refreshReport() {
    if (!viewedShift) return
    try {
      const data = await getShiftReport(viewedShift.id)
      setReport(data)
    } catch { /* keep the last good report */ }
  }

  // Live report: while the viewed shift is still open, orders arriving on any
  // terminal refresh revenue / sales by dish / production in place.
  useLiveRefresh(
    ["order.created", "order.paid", "order.voided", "order.unpaid-ack", "order.unpaid-ack-undo"],
    () => {
      if (viewedShift?.isOpen) void refreshReport()
    }
  )

  // When the viewed shift is finalized, push its final report through once and
  // refresh the shift metadata so the isOpen gate stops further live refetches.
  useLiveRefresh(["shift.closed"], (event) => {
    if (!viewedShift || !viewedShift.isOpen) return
    if (event.shiftId && event.shiftId !== viewedShift.id) return
    void refreshReport()
    getShift(viewedShift.id)
      .then((fresh) => setViewedShift((prev) => (prev && prev.id === fresh.id ? fresh : prev)))
      .catch(() => {})
  })

  const shiftColumns = useMemo(
    () => [
      { label: "Date", key: "date", align: "left" as const },
      { label: "Open → Close", key: "window", align: "left" as const },
      { label: "Status", key: "status", align: "left" as const },
      { label: "Orders", key: "orders", align: "right" as const },
      { label: "Revenue", key: "revenue", align: "right" as const },
      { label: "Drift", key: "drift", align: "right" as const },
      { label: "Closed By", key: "closedBy", align: "left" as const },
      { label: "", key: "actions", isAction: true },
    ],
    [],
  )

  function renderShiftCell(shift: Shift, col: { key: string }) {
    const status = shiftStatus(shift)
    switch (col.key) {
      case "date":
        return <span className="font-medium text-admin-header-text">{formatDateKey(shift.operationDay)}</span>
      case "window":
        return (
          <span className="text-admin-muted">
            {formatTime(shift.autoOpenTime)} → {formatTime(shift.autoCloseTime)}
          </span>
        )
      case "status":
        return (
          <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold", status.cls)}>
            {shift.isOpen && shift.autoClosed && <AlertTriangle className="h-3 w-3" />}
            {status.label}
          </span>
        )
      case "orders":
        return <span className="tabular-nums">{shift.orderCount ?? shift.orders?.length ?? 0}</span>
      case "revenue":
        return <span className="tabular-nums font-medium">{money(shift.revenueTotal ?? shift.revenue ?? 0)}</span>
      case "drift":
        if (shift.driftMinutes === null || shift.driftMinutes === undefined) return <span className="text-admin-muted">—</span>
        return (
          <span className={cn("tabular-nums", shift.driftMinutes > 15 ? "text-amber-600 font-medium" : "text-admin-muted")}>
            {shift.driftMinutes > 0 ? `${shift.driftMinutes}m` : "On time"}
          </span>
        )
      case "closedBy":
        return <span className="text-admin-muted">{shift.finalClosedBy?.name ?? "—"}</span>
      case "actions":
        if (shift.isOpen && shift.autoClosed) {
          return (
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs text-amber-700 border-amber-300 hover:bg-amber-50"
              onClick={(e) => {
                e.stopPropagation()
                handleCloseClick(shift)
              }}
            >
              <Eye className="mr-1 h-3 w-3" />
              Review &amp; Close
            </Button>
          )
        }
        if (shift.isOpen) {
          return (
            <span className="text-xs text-blue-600 font-medium flex items-center gap-1">
              <Eye className="h-3 w-3" /> Live
            </span>
          )
        }
        return null
      default:
        return null
    }
  }

  if (subview === "types") {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3 print:hidden">
          <BackButton onClick={onBackHome} />
        </div>
        <Heading as="h2" className="text-admin-header-text text-center text-xl">Select Shift Report</Heading>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 max-w-xl mx-auto">
          {shiftConfigs.filter((c) => c.isActive).length === 0 && (
            <Card className="col-span-full border-red-500/30 bg-red-50/40 shadow-red-100/40">
              <CardContent className="p-5 flex flex-col items-center gap-2 text-center">
                <Lock className="h-6 w-6 text-red-600" />
                <p className="text-sm font-semibold text-red-700">No shifts configured</p>
                <p className="text-xs text-red-600/80">Contact manager to configure shift schedules.</p>
              </CardContent>
            </Card>
          )}
          {shiftConfigs.filter((c) => c.isActive).map((c, idx) => (
            <Card key={c.id} className="p-6 text-center transition-colors cursor-pointer hover:border-admin-accent" onClick={() => handleSelectShiftType(c.type)}>
              <div className={`h-16 w-16 rounded-lg flex items-center justify-center mx-auto mb-4 ${idx === 0 ? "bg-yellow-500/10" : idx === 1 ? "bg-indigo-500/10" : "bg-blue-500/10"}`}>
                <ClipboardList size={32} className={idx === 0 ? "text-yellow-600" : idx === 1 ? "text-indigo-600" : "text-blue-600"} />
              </div>
              <Heading as="h3" className="text-lg text-admin-header-text mb-2">{c.type} Shift Report</Heading>
              <p className="text-sm text-admin-muted">View {c.type.toLowerCase()} shift report ({new Date("1970-01-01T" + c.autoOpenTime + ":00").toLocaleTimeString("en-KE", { hour: "numeric", minute: "2-digit", hour12: true }).toUpperCase()} — {new Date("1970-01-01T" + c.autoCloseTime + ":00").toLocaleTimeString("en-KE", { hour: "numeric", minute: "2-digit", hour12: true }).toUpperCase()})</p>
            </Card>
          ))}
        </div>
      </div>
    )
  }

  if (subview === "detail") {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3 print:hidden">
          <BackButton onClick={() => { setSubview("list"); setReport(null); setViewedShift(null) }} />
        </div>

        {error && (
          <Card>
            <CardContent className="p-6 text-sm text-red-600">{error}</CardContent>
          </Card>
        )}

        {!error && !report && (
          <Card>
            <CardContent className="p-6 text-sm text-admin-muted">Loading report...</CardContent>
          </Card>
        )}

        {report && <ShiftReportIIView report={report} />}
      </div>
    )
  }

  const activeConfig = shiftConfigs.find((c) => c.type === selectedShiftType)
  const totalRevenue = shifts.reduce((sum, s) => sum + (s.revenueTotal ?? s.revenue ?? 0), 0)
  const awaitingCount = shifts.filter((s) => s.isOpen && s.autoClosed).length
  const liveCount = shifts.filter((s) => s.isOpen && !s.autoClosed).length

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 print:hidden">
        <BackButton onClick={() => { setSubview("types"); setSelectedShiftType(null); setShifts([]); setReport(null); setViewedShift(null) }} />
      </div>

      {/* Range picker bar */}
      <Card className="print:hidden">
        <CardContent className="flex flex-wrap items-center gap-3 p-4">
          <span className={cn(
            "inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold",
            selectedShiftType === "DAY" ? "bg-yellow-100 text-yellow-700" : selectedShiftType === "NIGHT" ? "bg-indigo-100 text-indigo-700" : "bg-blue-100 text-blue-700",
          )}>
            {selectedShiftType} Shift{activeConfig ? ` · ${formatHm(activeConfig.autoOpenTime)}–${formatHm(activeConfig.autoCloseTime)}` : ""}
          </span>

          <div className="flex flex-wrap items-center gap-2">
            <CalendarDays className="h-4 w-4 text-admin-muted shrink-0" />
            <DatePicker value={from} onChange={setFrom} placeholder="From" className="w-full sm:w-[150px]" />
            <span className="text-admin-muted">→</span>
            <DatePicker value={to} onChange={setTo} placeholder="To" className="w-full sm:w-[150px]" />
          </div>

          <Button variant="outline" size="sm" onClick={resetToLast7Days}>Last 7 days</Button>

          <div className="ml-auto flex items-center gap-2 text-xs">
            {liveCount > 0 && (
              <span className="inline-flex items-center rounded-full bg-blue-100 px-2 py-0.5 font-semibold text-blue-700">
                <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-blue-600" /> {liveCount} live
              </span>
            )}
            {awaitingCount > 0 && (
              <span className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-700">
                <AlertTriangle className="mr-1 h-3 w-3" /> {awaitingCount} awaiting close
              </span>
            )}
            <span className="text-admin-muted">Revenue:</span>
            <span className="font-semibold tabular-nums text-admin-header-text">{money(totalRevenue)}</span>
          </div>
        </CardContent>
      </Card>

      {/* Shift list */}
      <DataTable
        columns={shiftColumns}
        data={shifts}
        renderCell={renderShiftCell}
        onRowClick={handleRowClick}
        keyExtractor={(s) => s.id}
        emptyMessage={
          loading
            ? "Loading shifts..."
            : from && to
              ? `No ${selectedShiftType} shifts in ${dateKey(from)} – ${dateKey(to)}`
              : "Pick a range to view shifts."
        }
      />

      {error && (
        <Card>
          <CardContent className="p-6 text-sm text-red-600">{error}</CardContent>
        </Card>
      )}

      {/* Review & Close dialog */}
      {closeShift && user && (
        <ShiftCloseDialog
          shift={closeShift}
          finalClosedById={user.id}
          open={closeShiftOpen}
          onOpenChange={setCloseShiftOpen}
          onClosed={() => {
            setCloseShift(null)
            setCloseShiftOpen(false)
            resetToLast7Days()
          }}
        />
      )}
    </div>
  )
}

type ReportFlowView = "types" | "list" | "detail"

function ShiftTypePicker({
  title,
  onSelect,
  onBack,
}: {
  title: string
  onSelect: (type: string) => void
  onBack: () => void
}) {
  const [shiftConfigs, setShiftConfigs] = useState<{ id: string; type: string; autoOpenTime: string; autoCloseTime: string; isActive: boolean }[]>([])

  useEffect(() => {
    getShiftConfigs()
      .then(setShiftConfigs)
      .catch(() => {})
  }, [])

  const active = shiftConfigs.filter((c) => c.isActive)
  const options =
    active.length > 0
      ? active
      : [
          { id: "DAY", type: "DAY", autoOpenTime: "", autoCloseTime: "", isActive: true },
          { id: "NIGHT", type: "NIGHT", autoOpenTime: "", autoCloseTime: "", isActive: true },
        ]

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 print:hidden">
        <BackButton onClick={onBack} />
      </div>
      <Heading as="h2" className="text-admin-header-text text-center text-xl">{title}</Heading>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 max-w-xl mx-auto">
        {options.map((c, idx) => (
          <Card
            key={c.type}
            className="p-6 text-center transition-colors cursor-pointer hover:border-admin-accent"
            onClick={() => onSelect(c.type)}
          >
            <div className={`h-16 w-16 rounded-lg flex items-center justify-center mx-auto mb-4 ${idx === 0 ? "bg-yellow-500/10" : idx === 1 ? "bg-indigo-500/10" : "bg-blue-500/10"}`}>
              <ClipboardList size={32} className={idx === 0 ? "text-yellow-600" : idx === 1 ? "text-indigo-600" : "text-blue-600"} />
            </div>
            <Heading as="h3" className="text-lg text-admin-header-text mb-2">{c.type} Report</Heading>
            <p className="text-sm text-admin-muted">
              View {c.type.toLowerCase()} report
              {c.autoOpenTime && c.autoCloseTime ? ` (${formatHm(c.autoOpenTime)} — ${formatHm(c.autoCloseTime)})` : ""}
            </p>
          </Card>
        ))}
      </div>
    </div>
  )
}

const waitersListColumns = [
  { label: "Date", key: "date", align: "left" as const },
  { label: "Orders", key: "orders", align: "right" as const },
  { label: "Voided", key: "voided", align: "right" as const },
  { label: "Void Rate", key: "voidRate", align: "right" as const },
  { label: "Revenue", key: "revenue", align: "right" as const },
]

const outstandingListColumns = [
  { label: "Date", key: "date", align: "left" as const },
  { label: "Orders", key: "orders", align: "right" as const },
  { label: "Unpaid Orders", key: "unpaidOrders", align: "right" as const },
  { label: "Outstanding", key: "outstanding", align: "right" as const },
  { label: "Revenue", key: "revenue", align: "right" as const },
]

const systemMarkedColumns = [
  { label: "Waiter", key: "waiter", align: "left" as const },
  { label: "Orders", key: "orders", align: "right" as const },
  { label: "Amount", key: "outstanding", align: "right" as const },
  { label: "Last Order", key: "lastOrder", align: "left" as const },
]

function renderSystemMarkedCell(row: SystemMarkedRow, col: { key: string }) {
  switch (col.key) {
    case "waiter":
      return <span className="font-medium text-admin-header-text">{row.waiterName}</span>
    case "orders":
      return <span className="tabular-nums">{row.orders}</span>
    case "outstanding":
      return <span className="font-medium tabular-nums text-amber-600">{money(row.outstanding)}</span>
    case "lastOrder":
      return <span className="text-admin-muted">{formatTime(row.lastOrderAt)}</span>
    default:
      return null
  }
}

function voidRateLabel(shift: Shift): string {
  const orders = shift.orderCount ?? 0
  const voids = shift.voidCount ?? 0
  return orders > 0 ? `${((voids / orders) * 100).toFixed(1)}%` : "0%"
}

function WaitersReportFlow({ onBackHome }: { onBackHome: () => void }) {
  const [subview, setSubview] = useState<ReportFlowView>("types")
  const [shiftType, setShiftType] = useState<string | null>(null)
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [from, setFrom] = useState<Date | null>(() => last7Days().from)
  const [to, setTo] = useState<Date | null>(() => last7Days().to)
  const [shifts, setShifts] = useState<Shift[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (subview !== "list" || !shiftType || !from || !to) return
    const type = shiftType
    const fromKey = dateKey(from)
    const toKey = dateKey(to)
    let cancelled = false

    async function loadShifts() {
      setLoading(true)
      setError(null)
      try {
        const data = await listShiftsByRange(type, fromKey, toKey)
        if (!cancelled) setShifts(data)
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load shifts")
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    loadShifts()
    return () => {
      cancelled = true
    }
  }, [subview, shiftType, from, to])

  function resetRange() {
    const range = last7Days()
    setFrom(range.from)
    setTo(range.to)
  }

  function renderCell(shift: Shift, col: { key: string }) {
    switch (col.key) {
      case "date":
        return <span className="font-medium text-admin-header-text">{formatDateKey(shift.operationDay)}</span>
      case "orders":
        return <span className="tabular-nums">{shift.orderCount ?? 0}</span>
      case "voided":
        return (
          <span className={cn("tabular-nums", (shift.voidCount ?? 0) > 0 ? "font-medium text-red-600" : "")}>
            {shift.voidCount ?? 0}
          </span>
        )
      case "voidRate":
        return <span className="tabular-nums">{voidRateLabel(shift)}</span>
      case "revenue":
        return <span className="font-medium tabular-nums">{money(shift.revenueTotal ?? shift.revenue ?? 0)}</span>
      default:
        return null
    }
  }

  if (subview === "types") {
    return (
      <ShiftTypePicker
        title="Select Waiters Report"
        onBack={onBackHome}
        onSelect={(type) => {
          setShiftType(type)
          resetRange()
          setSubview("list")
        }}
      />
    )
  }

  if (subview === "detail" && shiftType && selectedDate) {
    return (
      <WaitersReportDetail
        date={selectedDate}
        shiftType={shiftType}
        onBack={() => setSubview("list")}
        title={`${shiftType} Waiters Report — ${formatDateKey(selectedDate)}`}
      />
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 print:hidden">
        <BackButton onClick={() => { setSubview("types"); setShiftType(null); setShifts([]) }} />
      </div>
      <Heading as="h2" className="text-admin-header-text text-center text-xl">{shiftType} Waiters Report</Heading>

      <Card className="print:hidden">
        <CardContent className="flex flex-wrap items-center gap-3 p-4">
          <span className={cn(
            "inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold",
            shiftType === "DAY" ? "bg-yellow-100 text-yellow-700" : "bg-indigo-100 text-indigo-700",
          )}>
            {shiftType} Shift
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <CalendarDays className="h-4 w-4 text-admin-muted shrink-0" />
            <DatePicker value={from} onChange={setFrom} placeholder="From" className="w-full sm:w-[150px]" />
            <span className="text-admin-muted">→</span>
            <DatePicker value={to} onChange={setTo} placeholder="To" className="w-full sm:w-[150px]" />
          </div>
          <Button variant="outline" size="sm" onClick={resetRange}>Last 7 days</Button>
        </CardContent>
      </Card>

      <DataTable
        columns={waitersListColumns}
        data={shifts}
        renderCell={renderCell}
        onRowClick={(shift) => {
          setSelectedDate(operationDayKey(shift.operationDay))
          setSubview("detail")
        }}
        keyExtractor={(s) => s.id}
        emptyMessage={loading ? "Loading shifts..." : `No ${shiftType} shifts in the selected range.`}
      />

      {error && (
        <Card>
          <CardContent className="p-6 text-sm text-red-600">{error}</CardContent>
        </Card>
      )}
    </div>
  )
}

function CustomersOutstandingDetail({
  date,
  shiftType,
  onBack,
  title,
}: {
  date: string
  shiftType: string
  onBack?: () => void
  title?: string
}) {
  const [report, setReport] = useState<CustomersOutstandingReport | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [refreshTick, setRefreshTick] = useState(0)
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerOutstandingRow | null>(null)
  const [selectedWaiter, setSelectedWaiter] = useState<SystemMarkedRow | null>(null)

  useEffect(() => {
    let cancelled = false

    async function loadReport() {
      setLoading(true)
      setError(null)
      try {
        const data = await getCustomersOutstanding({ type: shiftType, date })
        if (!cancelled) setReport(data)
      } catch (err) {
        if (!cancelled) {
          setReport(null)
          setError(err instanceof Error ? err.message : "Failed to load outstanding report")
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    loadReport()
    return () => {
      cancelled = true
    }
  }, [shiftType, date, refreshTick])

  useLiveRefresh(
    ["order.created", "order.paid", "order.voided", "order.unpaid-ack", "order.unpaid-ack-undo"],
    () => setRefreshTick((n) => n + 1)
  )

  const rowsTotal = report?.totals.customerOutstanding ?? 0
  const systemMarkedTotal = report?.totals.unassignedOutstanding ?? 0
  const reconciles = report
    ? Math.abs(rowsTotal + systemMarkedTotal - report.totals.outstanding) < 0.01
    : false

  const columns = useMemo(
    () => [
      { label: "Customer", key: "customer", align: "left" as const },
      { label: "Phone", key: "phone", align: "left" as const },
      { label: "Orders", key: "orders", align: "right" as const },
      { label: "Outstanding", key: "outstanding", align: "right" as const },
      { label: "Last Order", key: "lastOrder", align: "left" as const },
    ],
    []
  )

  function renderCell(row: CustomerOutstandingRow, col: { key: string }) {
    switch (col.key) {
      case "customer":
        return <span className="font-medium text-admin-header-text">{row.customerName}</span>
      case "phone":
        return <span className="text-admin-muted">{row.phone || "—"}</span>
      case "orders":
        return <span className="tabular-nums">{row.orders}</span>
      case "outstanding":
        return <span className="tabular-nums font-medium">{money(row.outstanding)}</span>
      case "lastOrder":
        return <span className="text-admin-muted">{formatTime(row.lastOrderAt)}</span>
      default:
        return null
    }
  }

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

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        {onBack ? <BackButton onClick={onBack} /> : <span />}
        <Button variant="outline" onClick={() => window.print()}>
          <Printer className="h-4 w-4" />
          Print / Export PDF
        </Button>
      </div>

      {title && <Heading as="h2" className="text-admin-header-text text-center text-xl">{title}</Heading>}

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
                <p className="text-xs text-admin-muted">Unpaid Orders</p>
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
            columns={columns}
            data={report?.customers ?? []}
            renderCell={renderCell}
            onRowClick={(row) => setSelectedCustomer(row)}
            rowClassName={() => "cursor-pointer hover:bg-admin-content/50"}
            keyExtractor={(row) => row.customerId ?? "__unassigned__"}
            emptyMessage={
              loading ? "Loading report..." : "No outstanding balances for the selected shift."
            }
          />

          <Card>
            <CardContent className="space-y-2 p-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-admin-muted">
                  Orders listed for customers ({report?.totals.customers ?? 0})
                </span>
                <span className="font-semibold tabular-nums">
                  {report?.totals.customerOrders ?? 0} · {money(rowsTotal)}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-admin-muted">System-captured unpaid orders</span>
                <span className="font-semibold tabular-nums">
                  {report?.totals.orders ?? 0} · {money(report?.totals.outstanding ?? 0)}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
                <span className="font-medium text-amber-700">System marked (unassigned)</span>
                <span
                  className={cn(
                    "font-semibold tabular-nums",
                    (report?.totals.unassignedOrders ?? 0) > 0 ? "text-amber-600" : "text-green-600"
                  )}
                >
                  {report?.totals.unassignedOrders ?? 0} · {money(systemMarkedTotal)}
                </span>
              </div>
              <p className={cn("text-xs", reconciles ? "text-green-600" : "text-red-600")}>
                {reconciles
                  ? "Customer balances + system-marked orders match the shift outstanding."
                  : "Customer balances + system-marked orders do not match the shift outstanding."}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="space-y-3 p-4">
              <div>
                <Heading as="h3" className="text-base text-admin-header-text">
                  System Marked (Unassigned)
                </Heading>
                <p className="text-xs text-admin-muted">
                  Unpaid orders with no customer assigned — not captured by the cashier.
                </p>
              </div>
              <DataTable
                columns={systemMarkedColumns}
                data={report?.systemMarked ?? []}
                renderCell={renderSystemMarkedCell}
                onRowClick={(row) => setSelectedWaiter(row)}
                rowClassName={() => "cursor-pointer hover:bg-red-50/50"}
                keyExtractor={(row) => row.waiterId}
                emptyMessage={loading ? "Loading report..." : "No system-marked orders for this shift."}
              />
              <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-sm">
                <span className="text-admin-muted">Total system marked</span>
                <span className="font-semibold tabular-nums text-amber-600">
                  {report?.totals.unassignedOrders ?? 0} orders · {money(systemMarkedTotal)}
                </span>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}

function CustomersOutstandingFlow({ onBackHome }: { onBackHome: () => void }) {
  const [subview, setSubview] = useState<ReportFlowView>("types")
  const [shiftType, setShiftType] = useState<string | null>(null)
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [from, setFrom] = useState<Date | null>(() => last7Days().from)
  const [to, setTo] = useState<Date | null>(() => last7Days().to)
  const [shifts, setShifts] = useState<Shift[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [refreshTick, setRefreshTick] = useState(0)

  useLiveRefresh(
    ["order.created", "order.paid", "order.voided", "order.unpaid-ack", "order.unpaid-ack-undo"],
    () => setRefreshTick((n) => n + 1)
  )

  useEffect(() => {
    if (subview !== "list" || !shiftType || !from || !to) return
    const type = shiftType
    const fromKey = dateKey(from)
    const toKey = dateKey(to)
    let cancelled = false

    async function loadShifts() {
      setLoading(true)
      setError(null)
      try {
        const data = await listShiftsByRange(type, fromKey, toKey)
        if (!cancelled) setShifts(data)
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load shifts")
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    loadShifts()
    return () => {
      cancelled = true
    }
  }, [subview, shiftType, from, to, refreshTick])

  function resetRange() {
    const range = last7Days()
    setFrom(range.from)
    setTo(range.to)
  }

  function renderCell(shift: Shift, col: { key: string }) {
    switch (col.key) {
      case "date":
        return <span className="font-medium text-admin-header-text">{formatDateKey(shift.operationDay)}</span>
      case "orders":
        return <span className="tabular-nums">{shift.orderCount ?? 0}</span>
      case "unpaidOrders":
        return (
          <span className={cn("tabular-nums", (shift.unpaidOrders ?? 0) > 0 ? "font-medium text-amber-600" : "")}>
            {shift.unpaidOrders ?? 0}
          </span>
        )
      case "outstanding":
        return (
          <span className={cn("font-medium tabular-nums", (shift.outstanding ?? 0) > 0 ? "text-amber-600" : "")}>
            {money(shift.outstanding ?? 0)}
          </span>
        )
      case "revenue":
        return <span className="tabular-nums">{money(shift.revenueTotal ?? shift.revenue ?? 0)}</span>
      default:
        return null
    }
  }

  if (subview === "types") {
    return (
      <ShiftTypePicker
        title="Select Customers' Outstanding Report"
        onBack={onBackHome}
        onSelect={(type) => {
          setShiftType(type)
          resetRange()
          setSubview("list")
        }}
      />
    )
  }

  if (subview === "detail" && shiftType && selectedDate) {
    return (
      <CustomersOutstandingDetail
        date={selectedDate}
        shiftType={shiftType}
        onBack={() => setSubview("list")}
        title={`${shiftType} Customers' Outstanding — ${formatDateKey(selectedDate)}`}
      />
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 print:hidden">
        <BackButton onClick={() => { setSubview("types"); setShiftType(null); setShifts([]) }} />
      </div>
      <Heading as="h2" className="text-admin-header-text text-center text-xl">{shiftType} Customers' Outstanding</Heading>

      <Card className="print:hidden">
        <CardContent className="flex flex-wrap items-center gap-3 p-4">
          <span className={cn(
            "inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold",
            shiftType === "DAY" ? "bg-yellow-100 text-yellow-700" : "bg-indigo-100 text-indigo-700",
          )}>
            {shiftType} Shift
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <CalendarDays className="h-4 w-4 text-admin-muted shrink-0" />
            <DatePicker value={from} onChange={setFrom} placeholder="From" className="w-full sm:w-[150px]" />
            <span className="text-admin-muted">→</span>
            <DatePicker value={to} onChange={setTo} placeholder="To" className="w-full sm:w-[150px]" />
          </div>
          <Button variant="outline" size="sm" onClick={resetRange}>Last 7 days</Button>
        </CardContent>
      </Card>

      <DataTable
        columns={outstandingListColumns}
        data={shifts}
        renderCell={renderCell}
        onRowClick={(shift) => {
          setSelectedDate(operationDayKey(shift.operationDay))
          setSubview("detail")
        }}
        keyExtractor={(s) => s.id}
        emptyMessage={loading ? "Loading shifts..." : `No ${shiftType} shifts in the selected range.`}
      />

      {error && (
        <Card>
          <CardContent className="p-6 text-sm text-red-600">{error}</CardContent>
        </Card>
      )}
    </div>
  )
}

export default ReportsII
