import { Receipt, XCircle, ArrowRight } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

interface WaiterOrdersDashboardProps {
  onNavigateToOrders: () => void
  onNavigateToVoided: () => void
}

export function WaiterOrdersDashboard({ onNavigateToOrders, onNavigateToVoided }: WaiterOrdersDashboardProps) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      <Card
        className={cn(
          "cursor-pointer transition-colors hover:border-admin-accent",
          "h-full min-h-[160px]"
        )}
        onClick={onNavigateToOrders}
      >
        <CardContent className="p-6 h-full flex flex-col justify-between">
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-blue-500/10">
              <Receipt size={24} className="text-blue-600" />
            </div>
            <div className="min-w-0">
              <h3 className="text-lg font-semibold text-admin-header-text">Your Orders</h3>
              <p className="text-sm text-muted-foreground mt-1">
                View all your orders by date
              </p>
            </div>
          </div>
          <div className="mt-4 flex items-center justify-end">
            <Button variant="ghost" size="sm" className="gap-1">
              View Orders
              <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card
        className={cn(
          "cursor-pointer transition-colors hover:border-admin-accent",
          "h-full min-h-[160px]"
        )}
        onClick={onNavigateToVoided}
      >
        <CardContent className="p-6 h-full flex flex-col justify-between">
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-red-500/10">
              <XCircle size={24} className="text-red-600" />
            </div>
            <div className="min-w-0">
              <h3 className="text-lg font-semibold text-admin-header-text">Your Voided Orders</h3>
              <p className="text-sm text-muted-foreground mt-1">
                View all your voided orders by date
              </p>
            </div>
          </div>
          <div className="mt-4 flex items-center justify-end">
            <Button variant="ghost" size="sm" className="gap-1">
              View Voided
              <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}