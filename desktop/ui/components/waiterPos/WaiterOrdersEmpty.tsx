import { Receipt } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"

export function WaiterOrdersEmpty() {
  return (
    <Card className="border-dashed border-admin-card-border">
      <CardContent className="py-12 text-center">
        <Receipt className="h-12 w-12 mx-auto text-muted-foreground/30 mb-3" />
        <p className="text-admin-header-text font-medium">
          You do not have any orders placed today
        </p>
      </CardContent>
    </Card>
  )
}