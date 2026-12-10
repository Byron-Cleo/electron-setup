import { useState } from "react"
import { AlertTriangle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { money } from "./debt-utils"

export interface VoidOrderItem {
  key: string
  name: string
  qty: number
  price: number
  accompaniments?: string
}

export interface VoidOrderDetails {
  orderNumber: number
  waiterName: string
  totalPrice: number
  items: VoidOrderItem[]
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  order: VoidOrderDetails | null
  reason: string
  onReasonChange: (reason: string) => void
  onConfirm: () => void
  processing?: boolean
  /** Shows the "cannot be undone" warning step before the void is sent. */
  confirmWarningStep?: boolean
}

const REASONS = ["Customer changed order", "Wrong item served", "Other"]

export function VoidOrderDialog({
  open,
  onOpenChange,
  order,
  reason,
  onReasonChange,
  onConfirm,
  processing = false,
  confirmWarningStep = false,
}: Props) {
  const [warningOpen, setWarningOpen] = useState(false)

  function handleOpenChange(next: boolean) {
    if (!next) {
      setWarningOpen(false)
      onReasonChange("")
    }
    onOpenChange(next)
  }

  function handleConfirmClick() {
    if (confirmWarningStep) {
      setWarningOpen(true)
      return
    }
    onConfirm()
  }

  const itemTotal = order?.items.reduce((sum, item) => sum + item.qty * item.price, 0) ?? 0
  const total = order ? Number(order.totalPrice) : 0

  return (
    <>
      <Dialog open={open && !warningOpen} onOpenChange={handleOpenChange}>
        <DialogContent className="flex max-h-[85vh] flex-col overflow-hidden sm:max-w-md">
          <DialogHeader className="shrink-0">
            <DialogTitle>Void Order #{order?.orderNumber}</DialogTitle>
            <DialogDescription>
              This will void the entire order and restore all items to stock. This action cannot be undone.
            </DialogDescription>
          </DialogHeader>

          {order && (
            <div className="flex min-h-0 flex-1 flex-col gap-4">
              <div className="grid shrink-0 grid-cols-1 gap-x-4 gap-y-2 rounded-lg border border-admin-card-border bg-admin-content p-4 text-sm sm:grid-cols-2">
                <div className="text-admin-muted">Waiter</div>
                <div className="font-medium">{order.waiterName}</div>
                <div className="text-admin-muted">Total</div>
                <div className="font-medium">{money(total)}</div>
                <div className="text-admin-muted">Items</div>
                <div className="font-medium">{order.items.length}</div>
              </div>

              <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
                {order.items.map((item) => (
                  <div
                    key={item.key}
                    className="flex items-start justify-between gap-3 rounded-lg border-2 border-red-300 bg-red-50/50 p-3"
                  >
                    <div>
                      <div className="font-medium text-red-700">{item.name}</div>
                      <div className="mt-0.5 text-xs text-red-600">
                        {item.qty} x {money(item.price)}
                        {item.accompaniments ? ` — ${item.accompaniments}` : ""}
                      </div>
                    </div>
                    <div className="font-semibold text-red-700">{money(item.qty * item.price)}</div>
                  </div>
                ))}
              </div>

              <div className="flex shrink-0 items-center justify-between rounded-lg bg-red-100 p-4">
                <span className="font-medium text-admin-header-text">Total</span>
                <span className="text-lg font-bold text-admin-header-text">{money(total)}</span>
              </div>

              <div className="shrink-0 space-y-2">
                <label className="text-sm font-medium text-admin-header-text">Reason (optional)</label>
                <div className="flex flex-wrap gap-2">
                  {REASONS.map((item) => (
                    <Button
                      key={item}
                      type="button"
                      variant={reason === item ? "default" : "outline"}
                      size="sm"
                      onClick={() => onReasonChange(reason === item ? "" : item)}
                    >
                      {item}
                    </Button>
                  ))}
                </div>
              </div>

              <DialogFooter className="shrink-0">
                <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  onClick={handleConfirmClick}
                  disabled={processing}
                >
                  {processing ? "Voiding..." : "Confirm Void"}
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={warningOpen} onOpenChange={(next) => { if (!next) setWarningOpen(false) }}>
        <DialogContent className="border-red-300 bg-red-50 sm:max-w-md">
          <DialogHeader className="items-center text-center sm:text-center">
            <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-red-100 text-red-600">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <DialogTitle className="w-full text-center text-red-700">
              Void Order #{order?.orderNumber}?
            </DialogTitle>
            <DialogDescription className="w-full text-center text-red-700/90">
              This action cannot be undone. All food items in this order will be returned to stock and the
              order will be marked as voided.
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-lg border border-red-200 bg-white/70 p-3 text-center text-sm text-admin-header-text">
            {order?.items.length ?? 0} items · {money(itemTotal)}
          </div>
          <DialogFooter className="sm:justify-center">
            <Button variant="outline" onClick={() => setWarningOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => { setWarningOpen(false); onConfirm() }}
              disabled={processing}
            >
              {processing ? "Voiding..." : "Yes, Void Order"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
