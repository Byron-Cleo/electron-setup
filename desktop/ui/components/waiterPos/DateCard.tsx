import { Card } from "@/components/ui/card"

interface DateCardProps {
  date: string
  shiftType: string
  totalOrders?: number
  unpaidOrders?: number
  systemMarkedOrders?: number
  voidedOrders?: number
  totalAmount?: number
  onClick: () => void
  variant?: "orders" | "voided"
}

export function DateCard({
  date,
  shiftType,
  totalOrders,
  unpaidOrders,
  systemMarkedOrders,
  voidedOrders,
  totalAmount,
  onClick,
  variant = "orders",
}: DateCardProps) {
  const formatDate = (d: string) => {
    const [y, m, day] = d.split("-")
    return `${day}/${m}/${y}`
  }

  const formatAmount = (amount: number) => `KSH ${amount.toLocaleString("en-KE")}`

  if (variant === "voided") {
    return (
      <Card
        className="cursor-pointer hover:border-admin-accent transition-colors"
        onClick={onClick}
      >
        <div className="p-4">
          <div className="flex items-center justify-between mb-2">
            <span className="font-medium text-sm">{formatDate(date)}</span>
            <span className="text-xs px-2 py-0.5 rounded-full bg-blue-100 text-blue-700">
              {shiftType}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-center">
            <div>
              <p className="text-2xl font-bold text-admin-header-text">{voidedOrders ?? 0}</p>
              <p className="text-xs text-muted-foreground">Voided Orders</p>
            </div>
            <div>
              <p className="text-2xl font-bold text-admin-header-text">{formatAmount(totalAmount ?? 0)}</p>
              <p className="text-xs text-muted-foreground">Total Amount</p>
            </div>
          </div>
        </div>
      </Card>
    )
  }

  return (
    <Card
      className="cursor-pointer hover:border-admin-accent transition-colors"
      onClick={onClick}
    >
      <div className="p-4">
        <div className="flex items-center justify-between mb-2">
          <span className="font-medium text-sm">{formatDate(date)}</span>
          <span className="text-xs px-2 py-0.5 rounded-full bg-blue-100 text-blue-700">
            {shiftType}
          </span>
        </div>
        <div className="grid grid-cols-4 gap-2 text-center">
          <div>
            <p className="text-2xl font-bold text-admin-header-text">{totalOrders ?? 0}</p>
            <p className="text-xs text-muted-foreground">Total Orders</p>
          </div>
          <div>
            <p className="text-2xl font-bold text-orange-600">{unpaidOrders ?? 0}</p>
            <p className="text-xs text-muted-foreground">Unpaid</p>
          </div>
          <div>
            <p className="text-2xl font-bold text-red-600">{systemMarkedOrders ?? 0}</p>
            <p className="text-xs text-muted-foreground">System Marked</p>
          </div>
          <div>
            <p className="text-2xl font-bold text-admin-header-text">{formatAmount(totalAmount ?? 0)}</p>
            <p className="text-xs text-muted-foreground">Amount</p>
          </div>
        </div>
      </div>
    </Card>
  )
}