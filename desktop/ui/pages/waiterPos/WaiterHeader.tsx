import { ClipboardCheck, LogOut, Receipt, ShoppingBag, Store } from "lucide-react"
import { Link, useLocation } from "react-router-dom"
import { Button } from "@/components/ui/button"
import { Heading } from "@/components/ui/heading"
import { useAuthStore } from "@/stores/auth"
import { WaiterDateTime } from "./WaiterDateTime"
import { useWaiterOrder } from "./WaiterOrderContext"

export function WaiterHeader() {
  const user = useAuthStore((s) => s.user)
  const logout = useAuthStore((s) => s.logout)
  const { items } = useWaiterOrder()
  const location = useLocation()
  const itemCount = items.reduce((n, oi) => n + oi.quantity, 0)
  const mealMatch = location.pathname.match(/^\/waiter\/menu\/([^/]+)$/)
  const mealPeriod = mealMatch?.[1] ?? null
  const userRoles = user?.roles?.length ? user.roles : user ? [user.role] : []
  // Edge-case bridge: waiters normally stay single-role, but a waiter-default
  // hybrid needs a way back to their admin-side journey.
  const adminSideRole = userRoles.find((r) => r !== "waiter")
  const adminSideLabel =
    adminSideRole === "cashier"
      ? "Cashier"
      : adminSideRole === "store"
        ? "Store"
        : adminSideRole === "kitchen"
          ? "Kitchen"
          : "Admin"

  return (
    <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 shrink-0 p-4 pb-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div className="h-10 w-10 rounded-lg bg-brand-maroon flex items-center justify-center text-white">
          <Store size={20} />
        </div>
        <div>
          <span className="text-sm font-semibold text-brand-ebony">Eraeva</span>
          <p className="text-xs text-brand-ebony/60">Catering Services</p>
        </div>
        <div className="h-6 w-px bg-brand-ebony/20 mx-2" />
        <Heading as="h1" className="text-xl text-brand-maroon">Waiter POS</Heading>
        <div className="hidden sm:block h-6 w-px bg-brand-ebony/20 mx-2" />
        <div className="hidden sm:block">
          <WaiterDateTime />
        </div>
        {mealPeriod && (
          <>
            <div className="hidden sm:block h-6 w-px bg-brand-ebony/20 mx-2" />
            <span className="text-xs font-semibold uppercase tracking-wide text-brand-maroon">
              {mealPeriod} Menu
            </span>
          </>
        )}
      </div>

      <div className="flex items-center gap-3">
        {itemCount > 0 && (
          <div className="flex items-center gap-1.5 rounded-full bg-brand-maroon text-white pl-2 pr-2.5 py-1">
            <ShoppingBag size={14} />
            <span className="text-xs font-semibold">{itemCount}</span>
          </div>
        )}
        <div className="flex items-center gap-2">
          <div className="h-8 w-8 rounded-full bg-brand-maroon/10 flex items-center justify-center text-brand-maroon text-sm font-bold">
            {user?.name?.charAt(0)?.toUpperCase() || "W"}
          </div>
          <span className="hidden sm:inline text-sm font-medium text-brand-ebony">{user?.name || "Waiter"}</span>
        </div>
        <Button variant="outline" size="sm" asChild title="View the orders you generated">
          <Link to="/admin/waiter-orders">
            <ClipboardCheck size={16} />
            My Orders
          </Link>
        </Button>
        {adminSideRole && (
          <Button variant="outline" size="sm" asChild title={`Switch to your ${adminSideLabel} journey`}>
            <Link to="/admin">
              <Receipt size={16} />
              {adminSideLabel}
            </Link>
          </Button>
        )}
        <Button variant="ghost" size="icon" onClick={logout}>
          <LogOut size={18} />
        </Button>
      </div>
    </header>
  )
}