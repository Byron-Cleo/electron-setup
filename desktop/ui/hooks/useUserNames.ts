import { useEffect, useState } from "react"
import { getUsers } from "@/lib/api"

/**
 * User id -> display name.
 *
 * `Order.customerAssignedById` is a bare uuid with no relation to User, so
 * the name of the cashier who attached a customer to an order has to be
 * resolved separately. Fetched once on mount and shared by every consumer,
 * because users change far less often than orders do.
 *
 * A failed lookup resolves to an empty map, which makes the callers fall back
 * to their generic label rather than rendering blank.
 */
export function useUserNames(): Map<string, string> {
  const [names, setNames] = useState<Map<string, string>>(new Map())

  useEffect(() => {
    let cancelled = false
    getUsers()
      .then((users) => {
        if (cancelled) return
        setNames(new Map(users.map((u) => [u.id, u.name])))
      })
      .catch(() => {
        /* keep the empty map; callers fall back rather than disappearing */
      })
    return () => {
      cancelled = true
    }
  }, [])

  return names
}
