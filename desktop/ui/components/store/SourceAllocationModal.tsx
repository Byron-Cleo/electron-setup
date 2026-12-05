import { useEffect, useState } from "react"
import { RefreshCw, Plus, Minus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { allocateSourceSupply, getStockSupplyById } from "@/lib/api"

interface Props {
  open: boolean
  onClose: () => void
  supplyId: string | null
  title: string
  onSaved: () => void
}

export default function SourceAllocationModal({ open, onClose, supplyId, title, onSaved }: Props) {
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [parentName, setParentName] = useState("Eggs")
  const [parentPool, setParentPool] = useState(0)
  const [current, setCurrent] = useState(0)
  const [amount, setAmount] = useState(0)

  useEffect(() => {
    if (!open || !supplyId) return
    let cancelled = false
    setLoading(true)
    setError("")
    getStockSupplyById(supplyId)
      .then((s: any) => {
        if (cancelled) return
        const parent = s.sourceSupply
        const pool = Number(parent?.keyedStock ?? 0)
        const allocated = Number(s.sourcedStock ?? 0)
        setParentName(parent?.name ?? s.sourceSupplyName ?? "Source eggs")
        setParentPool(pool)
        setCurrent(allocated)
        setAmount(allocated)
      })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load") })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [open, supplyId])

  if (!open) return null

  const max = Math.max(0, parentPool + current)
  const delta = amount - current
  const parentAfter = Math.max(0, parentPool - delta)
  const over = amount > max
  const invalid = amount < 0 || Number.isNaN(amount)
  const negative = amount < 0

  function clamp(n: number) {
    if (Number.isNaN(n)) return 0
    return Math.min(max, Math.max(0, Math.round(n * 100) / 100))
  }

  async function handleSave() {
    if (!supplyId || over || invalid) return
    setSaving(true)
    setError("")
    try {
      await allocateSourceSupply(supplyId, clamp(amount))
      onSaved()
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save allocation")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-sm text-admin-header-text">
            Allocate Eggs: <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-orange-100 text-orange-700 font-semibold">{title}</span>
          </DialogTitle>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center gap-2 text-admin-muted text-sm">
            <RefreshCw size={14} className="animate-spin" /> Loading...
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-md bg-muted p-3 text-sm space-y-2">
              <div className="text-[11px] text-admin-muted">Source of truth: keyed {parentName} pool. Saving deducts/returns automatically.</div>
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div><div className="text-xs text-admin-muted">{parentName} pool (available)</div><div className="font-bold text-lg">{parentPool}</div></div>
                <div><div className="text-xs text-admin-muted">{parentName} pool after save</div><div className={`font-bold text-lg ${over ? "text-red-600" : "text-blue-600"}`}>{parentAfter}</div></div>
                <div><div className="text-xs text-admin-muted">Current allocated to {title}</div><div className="font-bold text-lg text-green-700">{current}</div></div>
                <div><div className="text-xs text-admin-muted">Max allocatable</div><div className="font-bold text-lg">{max}</div></div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-admin-header-text">Pancake eggs to allocate</div>
                <div className="text-xs text-admin-muted">Pieces deducted from {parentName} pool (cannot exceed available).</div>
              </div>
              <div className="flex items-center gap-2">
                <Button type="button" variant="outline" size="sm" className="h-8 w-8 p-0" onClick={() => setAmount((v) => clamp(v - 1))} disabled={amount <= 0}><Minus size={14} /></Button>
                <Input
                  type="number"
                  min={0}
                  max={max}
                  step="1"
                  value={amount}
                  onChange={(e) => {
                    const v = Number(e.target.value)
                    if (v < 0) return
                    setAmount(clamp(v))
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "-" || e.key === "Minus") e.preventDefault()
                  }}
                  inputMode="numeric"
                  className={`w-24 text-right ${over || negative ? "border-red-500" : ""}`}
                />
                <Button type="button" variant="outline" size="sm" className="h-8 w-8 p-0" onClick={() => setAmount((v) => clamp(v + 1))} disabled={amount >= max}><Plus size={14} /></Button>
              </div>
            </div>

            {over && <p className="text-xs text-red-600">Cannot exceed {max} (only {parentPool} available in {parentName} pool).</p>}
            {negative && <p className="text-xs text-red-600">Negative values are not allowed. Enter 0 or a positive number.</p>}
            {error && <p className="text-xs text-red-600">{error}</p>}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={handleSave} disabled={loading || saving || over || invalid} className="bg-orange-600 hover:bg-orange-700 text-white font-semibold px-6 py-2.5 rounded-lg shadow-lg shadow-orange-600/30 transition-all hover:shadow-orange-600/50 active:scale-[0.98]">
            {saving ? "Saving..." : "Save Allocation"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
