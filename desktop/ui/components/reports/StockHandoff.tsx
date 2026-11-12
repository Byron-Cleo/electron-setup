import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"

interface Props {
  report: ShiftReport
}

function StockHandoff({ report }: Props) {
  const carryOver = report.unassignedCarryOver
  const carryForward = report.unassignedOutgoing
  const empty = (carryOver?.total ?? 0) === 0 && (carryForward?.total ?? 0) === 0

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Stock Handoff</CardTitle>
      </CardHeader>
      <CardContent>
        {empty ? (
          <p className="text-sm text-admin-muted">No unassigned plates carried in or out.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-orange-200 bg-orange-50 p-3">
              <div className="text-sm font-semibold text-orange-700">
                Unassigned Carry-Over (In): {carryOver?.total ?? 0} plates
              </div>
              <p className="text-[11px] text-admin-muted">Brought in from the previous shift</p>
              <div className="mt-2 space-y-1">
                {(carryOver?.batches ?? []).map((batch, index) => (
                  <div key={`${batch.stockSupplyName}-${index}`} className="text-xs text-admin-muted">
                    {batch.stockSupplyName}: {batch.unassigned} of {batch.totalProduced} produced still unassigned
                  </div>
                ))}
                {(carryOver?.batches ?? []).length === 0 && <div className="text-xs text-admin-muted">None</div>}
              </div>
            </div>
            <div className="rounded-lg border border-blue-200 bg-blue-50 p-3">
              <div className="text-sm font-semibold text-blue-700">
                Unassigned Carry-Forward (Out): {carryForward?.total ?? 0} plates
              </div>
              <p className="text-[11px] text-admin-muted">Handed to the next shift</p>
              <div className="mt-2 space-y-1">
                {(carryForward?.batches ?? []).map((batch, index) => (
                  <div key={`${batch.stockSupplyName}-${index}`} className="text-xs text-admin-muted">
                    {batch.stockSupplyName}: {batch.unassigned} of {batch.totalProduced} produced still unassigned
                  </div>
                ))}
                {(carryForward?.batches ?? []).length === 0 && <div className="text-xs text-admin-muted">None</div>}
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

export default StockHandoff
