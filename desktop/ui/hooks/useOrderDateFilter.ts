import { useEffect, useState } from "react"
import { getOrders } from "@/lib/api"

/**
 * Server-side operation-day lookup.
 *
 * The cashier tabs only hold the newest page of orders in memory and page in
 * the rest on demand, so filtering that in-memory set by date can never reach
 * orders created before the loaded page. This resolves the selected calendar
 * day against the database (by shift operation day) so a date filter always
 * finds its orders no matter how far back they were generated.
 *
 * Only active in "All Shifts" scope (no shiftType) — a shift-scoped view is
 * already bounded to a single operation day.
 */
export function useOrderDateFilter(
  selectedDate: Date | null,
  shiftType?: string,
  delay = 150
): { matches: Order[]; loading: boolean } {
  const [matches, setMatches] = useState<Order[]>([])
  const [loading, setLoading] = useState(false)

  const day = !shiftType && selectedDate
    ? selectedDate.toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" })
    : ""

  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined

    async function run() {
      await Promise.resolve()
      if (cancelled) return

      if (!day) {
        setMatches([])
        setLoading(false)
        return
      }

      setLoading(true)
      timer = setTimeout(async () => {
        try {
          const result = await getOrders({ operationDay: day, limit: 100 })
          const found = "orders" in result ? result.orders : result
          if (!cancelled) setMatches(found)
        } catch {
          if (!cancelled) setMatches([])
        } finally {
          if (!cancelled) setLoading(false)
        }
      }, delay)
    }

    void run()
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [day, delay])

  return { matches, loading }
}

/** Merge date-filter matches into the live list, preserving live rows on collision. */
export function mergeOrderLists(base: Order[], extra: Order[]): Order[] {
  if (extra.length === 0) return base
  const seen = new Set(base.map((o) => o.id))
  const additions = extra.filter((o) => !seen.has(o.id))
  return additions.length === 0 ? base : [...base, ...additions]
}
