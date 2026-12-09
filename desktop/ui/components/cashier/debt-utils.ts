export function money(amount: number): string {
  return `KSH ${Number(amount).toLocaleString("en-KE", { maximumFractionDigits: 2 })}`
}

export function formatTime(iso: string | null | undefined): string {
  if (!iso) return "—"
  return new Date(iso).toLocaleTimeString("en-KE", { hour: "numeric", minute: "2-digit", hour12: true }).toUpperCase()
}

export function formatDateKey(date: Date): string {
  return date.toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" })
}

export function formatDisplayDate(date: Date): string {
  return date.toLocaleDateString("en-KE", { dateStyle: "full", timeZone: "Africa/Nairobi" })
}

export function addDays(date: Date, days: number): Date {
  const result = new Date(date)
  result.setDate(result.getDate() + days)
  return result
}

export function last7Days(): { from: Date; to: Date } {
  const to = new Date()
  to.setHours(0, 0, 0, 0)
  const from = addDays(to, -6)
  return { from, to }
}

export function parseAmountInput(raw: string): number {
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? n : 0
}
