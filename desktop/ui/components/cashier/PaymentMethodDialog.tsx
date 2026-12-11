import { Banknote, Smartphone } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { cn } from "@/lib/utils"
import { isPartialMethod, validateSplit, PARTIAL_METHOD, type PaymentMethodValue } from "@/lib/payment"
import { money, parseAmountInput } from "./debt-utils"

export interface PaymentDialogOrderItem {
  key: string
  name: string
  qty: number
  price: number
  accompaniments?: string
}

export interface PaymentDialogOrder {
  orderNumber: number
  mealType: string
  waiterName: string
  items: PaymentDialogOrderItem[]
  totalPrice: number
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
  method: PaymentMethodValue | null
  onMethodChange: (method: PaymentMethodValue) => void
  mpesaAmount: string
  onMpesaChange: (value: string) => void
  cashAmount: string
  onCashAmountChange: (value: string) => void
  total: number
  processing?: boolean
  /** When provided, renders the single-order detail layout (matches Payment card). */
  order?: PaymentDialogOrder | null
  /** Fallback title used when no single order is provided (batch). */
  title?: string
  description?: string
  /** Optional inline error (e.g. a failed payment) shown above the footer. */
  errorText?: string | null
}

export function PaymentMethodDialog({
  open,
  onOpenChange,
  onConfirm,
  method,
  onMethodChange,
  mpesaAmount,
  onMpesaChange,
  cashAmount,
  onCashAmountChange,
  total,
  processing = false,
  order,
  title = "Payment",
  description,
  errorText,
}: Props) {
  const keyedMpesa = parseAmountInput(mpesaAmount)
  const keyedCash = parseAmountInput(cashAmount)
  const split = validateSplit(keyedMpesa, keyedCash, total)
  const canConfirm = !!method && !processing && (!isPartialMethod(method) || split.ok)

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!processing) onOpenChange(next) }}>
      <DialogContent className="flex max-h-[85vh] flex-col overflow-hidden sm:max-w-xl">
        <DialogHeader className="shrink-0">
          <DialogTitle className={cn("text-center text-xs font-black uppercase tracking-widest", order ? "text-green-600" : "text-blue-600")}>
            {order ? `Pay Order #${order.orderNumber}` : title}
          </DialogTitle>
          {description && !order ? <DialogDescription className="text-center">{description}</DialogDescription> : null}
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
          {order ? (
            <>
              <div className="grid grid-cols-1 gap-x-4 gap-y-2 rounded-lg border border-admin-card-border bg-admin-content p-4 text-sm sm:grid-cols-2">
                <div className="text-admin-muted">Meal</div>
                <div className="font-medium">{order.mealType}</div>
                <div className="text-admin-muted">Waiter</div>
                <div className="font-medium">{order.waiterName || "—"}</div>
              </div>

              <div className={cn("space-y-2", order.items.length > 5 && "max-h-[40vh] overflow-y-auto pr-1")}>
                {order.items.map((item) => (
                  <div
                    key={item.key}
                    className="flex items-start justify-between gap-3 rounded-lg border border-admin-card-border p-3"
                  >
                    <div>
                      <div className="font-medium">{item.name}</div>
                      <div className="mt-0.5 text-xs text-admin-muted">
                        {item.qty} x {money(item.price)}
                        {item.accompaniments ? ` — ${item.accompaniments}` : ""}
                      </div>
                    </div>
                    <div className="font-semibold">{money(item.qty * item.price)}</div>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-between rounded-lg bg-admin-accent/10 p-4">
                <span className="font-medium text-admin-header-text">Total</span>
                <span className="text-lg font-bold text-admin-header-text">{money(order.totalPrice)}</span>
              </div>
            </>
          ) : (
            <div className="flex items-center justify-between rounded-lg border border-admin-card-border bg-admin-content px-3 py-2">
              <span className="text-sm text-admin-muted">Total</span>
              <span className="text-lg font-bold tabular-nums">{money(total)}</span>
            </div>
          )}

          <p className="mb-2 text-sm font-medium text-admin-header-text">Select payment method</p>
          <RadioGroup value={method ?? ""} onValueChange={(v) => onMethodChange(v as PaymentMethodValue)} className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <Label
              htmlFor="pay-mpesa"
              className="flex cursor-pointer items-start gap-2 rounded-lg border border-admin-card-border p-2.5 transition-colors has-[button[data-state=checked]]:border-2 has-[button[data-state=checked]]:border-blue-500"
            >
              <RadioGroupItem value="mpesa" id="pay-mpesa" className="mt-0.5" />
              <span className="flex min-w-0 flex-col items-start gap-1">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-green-100 text-[11px] font-bold text-green-700">M</span>
                <span className="text-xs font-medium leading-tight text-admin-header-text">M-Pesa</span>
                <span className="text-[10px] leading-snug text-admin-muted">Mobile money payment</span>
              </span>
            </Label>
            <Label
              htmlFor="pay-cash"
              className="flex cursor-pointer items-start gap-2 rounded-lg border border-admin-card-border p-2.5 transition-colors has-[button[data-state=checked]]:border-2 has-[button[data-state=checked]]:border-blue-500"
            >
              <RadioGroupItem value="cash" id="pay-cash" className="mt-0.5" />
              <span className="flex min-w-0 flex-col items-start gap-1">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-100 text-[11px] font-bold text-blue-700">C</span>
                <span className="text-xs font-medium leading-tight text-admin-header-text">Cash</span>
                <span className="text-[10px] leading-snug text-admin-muted">Physical cash payment</span>
              </span>
            </Label>
            <Label
              htmlFor="pay-partial"
              className="flex cursor-pointer items-start gap-2 rounded-lg border border-admin-card-border p-2.5 transition-colors has-[button[data-state=checked]]:border-2 has-[button[data-state=checked]]:border-violet-500"
            >
              <RadioGroupItem value={PARTIAL_METHOD} id="pay-partial" className="mt-0.5" />
              <span className="flex min-w-0 flex-col items-start gap-1">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-violet-100 text-[11px] font-bold text-violet-700">MC</span>
                <span className="text-xs font-medium leading-tight text-admin-header-text">M-Pesa + Cash</span>
                <span className="text-[10px] leading-snug text-admin-muted">Split payment — enter both amounts</span>
              </span>
            </Label>
          </RadioGroup>

          {isPartialMethod(method) && (
            <div
              className={cn(
                "space-y-2 rounded-lg border p-3 transition-colors",
                split.ok ? "border-green-300 bg-green-50/60" : "border-red-300 bg-red-50/60",
              )}
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="pay-mpesa-amount" className="flex items-center gap-1.5 text-xs font-medium text-green-700">
                    <Smartphone className="h-3.5 w-3.5" />
                    M-Pesa amount
                  </Label>
                  <Input
                    id="pay-mpesa-amount"
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0.00"
                    value={mpesaAmount}
                    onChange={(e) => onMpesaChange(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="pay-cash-amount" className="flex items-center gap-1.5 text-xs font-medium text-orange-700">
                    <Banknote className="h-3.5 w-3.5" />
                    Cash amount
                  </Label>
                  <Input
                    id="pay-cash-amount"
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0.00"
                    value={cashAmount}
                    onChange={(e) => onCashAmountChange(e.target.value)}
                  />
                </div>
              </div>
              {split.ok ? (
                <p className="text-xs font-semibold text-green-600">
                  Balanced — {money(keyedMpesa + keyedCash)} of {money(total)}
                </p>
              ) : (
                <p className="text-xs font-semibold">
                  <span className={split.difference > 0 ? "text-amber-600" : "text-red-600"}>
                    {split.difference > 0 ? `Remaining: ${money(split.difference)}` : `Over by ${money(-split.difference)}`}
                  </span>
                  <span className="text-red-600"> — keyed {money(keyedMpesa + keyedCash)} of {money(total)}</span>
                </p>
              )}
            </div>
          )}
        </div>

        {errorText ? <p className="shrink-0 text-center text-sm font-medium text-red-600">{errorText}</p> : null}

        <DialogFooter className="shrink-0">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={processing}>
            Cancel
          </Button>
          <Button
            type="button"
            className="bg-red-100 text-red-700 hover:bg-red-200 border-red-200"
            disabled={!canConfirm}
            onClick={onConfirm}
          >
            {processing ? "Processing..." : "Confirm Payment"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
