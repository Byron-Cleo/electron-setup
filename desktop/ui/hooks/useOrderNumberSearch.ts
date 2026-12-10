import { useEffect, useState } from "react"
import { getOrders } from "@/lib/api"

/**
 * Server-side order-number lookup.
 *
 * The cashier tabs only hold the newest page of orders in memory and page in
 * the rest on demand, so filtering that in-memory set can never reach an
 * order that was created before the loaded page. This resolves the typed
 * digits against the database instead, so an order number always finds its
 * order no matter how far back it was generated.
 */
export function useOrderNumberSearch(
  searchInput: string,
  delay = 300,
  options?: { unpaidOnly?: boolean },
): {
  matches: Order[]
  searching: boolean
} {
  const unpaidOnly = options?.unpaidOnly === true
  const [matches, setMatches] = useState<Order[]>([])
  const [searching, setSearching] = useState(false)
  const query = searchInput.trim()

  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined

    async function run() {
      await Promise.resolve()
      if (cancelled) return

      if (!/^\d+$/.test(query)) {
        setMatches([])
        setSearching(false)
        return
      }

      setSearching(true)
      timer = setTimeout(async () => {
        try {
          const result = await getOrders({ search: query, limit: 100, unpaidOnly })
          const found = "orders" in result ? result.orders : result
          if (!cancelled) setMatches(found)
        } catch {
          if (!cancelled) setMatches([])
        } finally {
          if (!cancelled) setSearching(false)
        }
      }, delay)
    }

    run()
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [query, delay, unpaidOnly])

  return { matches, searching }
}

/** Loaded rows plus the server-side search hits, de-duplicated by order id. */
export function mergeOrderMatches(loaded: Order[], matches: Order[]): Order[] {
  if (matches.length === 0) return loaded
  const byId = new Map(loaded.map((order) => [order.id, order]))
  for (const match of matches) {
    if (!byId.has(match.id)) byId.set(match.id, match)
  }
  return Array.from(byId.values())
}
