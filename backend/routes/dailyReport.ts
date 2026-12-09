import { Router } from "express";
import prisma from "../db/db.js";
import { computeShiftUnassignedBatches } from "./shiftCarryOver.js";
import { round2, factorForServing, ACCOMPANIMENT_PLATES_PER_SERVING } from "../pools.js";
import { aggregateSalesByDish } from "../salesByDish.js";

const router = Router();

// A shift's ACTUAL end time — when it stopped serving. A final close wins
// (MANUAL = manager closed it; FORCED = system closed it at its drift
// deadline — a manager-extended shift owns its drift period either way),
// else the auto-close tick, else the scheduled close time (fallback for a
// shift with no close stamps). Reports pair this with effectiveStart so
// consecutive shifts form mutually exclusive windows and every order
// belongs to exactly one shift. Shared with the shift-list endpoint so its
// orderCount/revenue summaries always match the report.
export function shiftActualEndTime(shift: {
  finalCloseSource: string | null;
  finalClosedAt: Date | null;
  autoClosedAt: Date | null;
  autoCloseTime: Date;
}): Date {
  if (
    (shift.finalCloseSource === "MANUAL" || shift.finalCloseSource === "FORCED") &&
    shift.finalClosedAt
  ) {
    return shift.finalClosedAt;
  }
  if (shift.autoClosedAt) {
    return shift.autoClosedAt;
  }
  return shift.autoCloseTime;
}

// GET /api/reports/shift/:id - Full shift report
router.get("/shift/:id", async (req, res) => {
  const { id } = req.params;

  try {
    const shift = await prisma.shift.findUnique({
      where: { id },
      include: {
        finalClosedBy: { select: { id: true, name: true } },
        snapshots: { include: { menu: { select: { id: true, name: true, price: true, stock: true, requiresCooking: true } } } },
      },
    });

    if (!shift) {
      return res.status(404).json({ error: "Shift not found" });
    }

    // Orders are attributed by the FK stamped at creation time (shiftId) —
    // the same rule the Cashier UI joins on — so the report and every UI tab
    // can never disagree about which shift owns an order. resolveCurrentShift
    // stamps the actually-serving shift (including the extending shift during
    // drift), so this stays correct even when a shift is late-created or
    // manager-extended; a one-off reassignment of misattributed orders also
    // takes effect here immediately.
    //
    // The effective window below is still used for COOKING records and drift
    // stamps (kitchen production is timed, not order-linked): the window
    // opens at this shift's start time, or later when the IMMEDIATELY
    // PRECEDING shift is still serving (manual or forced deadline) and
    // actually ended, and closes at this shift's actual end (exclusive).
    // Only the immediate predecessor clamps the start — an OLDER shift
    // closed out of order must not swallow this shift's window.
    const precedingShift = await prisma.shift.findFirst({
      where: { autoOpenTime: { lt: shift.autoOpenTime } },
      orderBy: { autoOpenTime: "desc" },
      select: { finalCloseSource: true, finalClosedAt: true, autoClosedAt: true, autoCloseTime: true },
    });

    const effectiveEnd = shiftActualEndTime(shift);
    const effectiveStart = precedingShift
      ? new Date(Math.max(shift.autoOpenTime.getTime(), shiftActualEndTime(precedingShift).getTime()))
      : shift.autoOpenTime;

    const dayOrders = await prisma.order.findMany({
      where: {
        shiftId: shift.id,
      },
      include: {
        OrderItem: {
          include: {
            Starch: { select: { id: true, name: true, price: true, category: true, linkedMenuId: true } },
            Vegetable: { select: { id: true, name: true, price: true, category: true, linkedMenuId: true } },
            Portion: { select: { id: true, name: true, price: true, category: true } },
          },
        },
        User: { select: { name: true } },
      },
    });

    // Revenue is computed from paid non-void orders only. Unpaid (including
    // manager-marked-unpaid) orders stay in the total count but are excluded
    // from revenue and reported separately in the payment summary.
    const activeOrders = dayOrders.filter((o) => !o.isVoid);
    const paidOrders = activeOrders.filter((o) => o.isPaid);
    const unpaidOrders = activeOrders.filter((o) => !o.isPaid);

    // Calculate revenue breakdown by meal period
    const revenueByMealType: Record<string, { orders: number; total: number }> = {};

    for (const order of paidOrders) {
      const mealType = order.mealType;
      if (!revenueByMealType[mealType]) {
        revenueByMealType[mealType] = { orders: 0, total: 0 };
      }
      revenueByMealType[mealType].orders += 1;
      revenueByMealType[mealType].total += Number(order.totalPrice);
    }

    // Revenue including outstanding. `revenue` above is paid-only (it feeds the
    // old report's "System Revenue (Paid Only)" line and the production cost
    // maths), but the Reports-II revenue column shows the SAME orders the
    // Orders tile counts, so its amount must include the unpaid ones instead
    // of silently dropping them. The unpaid part is broken out per period so
    // nothing is hidden.
    const revenueWithOutstandingByMealType: Record<string, { orders: number; paid: number; outstanding: number; total: number }> = {};
    const revenueWithOutstandingTotals = { orders: 0, paid: 0, outstanding: 0, total: 0 };

    for (const order of activeOrders) {
      const mealType = order.mealType;
      if (!revenueWithOutstandingByMealType[mealType]) {
        revenueWithOutstandingByMealType[mealType] = { orders: 0, paid: 0, outstanding: 0, total: 0 };
      }
      const entry = revenueWithOutstandingByMealType[mealType];
      const amount = Number(order.totalPrice);
      entry.orders += 1;
      entry.total = round2(entry.total + amount);
      if (order.isPaid) {
        entry.paid = round2(entry.paid + amount);
      } else {
        entry.outstanding = round2(entry.outstanding + amount);
      }

      revenueWithOutstandingTotals.orders += 1;
      revenueWithOutstandingTotals.total = round2(revenueWithOutstandingTotals.total + amount);
      if (order.isPaid) {
        revenueWithOutstandingTotals.paid = round2(revenueWithOutstandingTotals.paid + amount);
      } else {
        revenueWithOutstandingTotals.outstanding = round2(revenueWithOutstandingTotals.outstanding + amount);
      }
    }

    // Calculate production cost
    const totalSales = paidOrders.reduce((sum, order) => sum + Number(order.totalPrice), 0);

    // Payment summary: cash / mpesa collected per system, unpaid tracked amount,
    // manager-declared amounts and per-mode variance. Partial (mpesa-cash)
    // payments contribute their keyed portions to both mode totals; the
    // direct / from-partial breakdown is exposed so reports can show which
    // money came from each mode. cashTotal / mpesaTotal are ALL-IN (direct +
    // partial portions) so cashTotal + mpesaTotal keeps equaling paid revenue
    // and the declared-vs-system variance stays correct.
    const cashDirect = paidOrders
      .filter((o) => o.paymentMethod === "cash")
      .reduce((sum, o) => sum + Number(o.totalPrice), 0);
    const mpesaDirect = paidOrders
      .filter((o) => o.paymentMethod === "mpesa")
      .reduce((sum, o) => sum + Number(o.totalPrice), 0);
    const partialOrders = paidOrders.filter((o) => o.paymentMethod === "mpesa-cash-partial");
    const cashFromPartial = partialOrders.reduce((sum, o) => sum + Number(o.cashAmount ?? 0), 0);
    const mpesaFromPartial = partialOrders.reduce((sum, o) => sum + Number(o.mpesaAmount ?? 0), 0);
    const cashTotal = cashDirect + cashFromPartial;
    const mpesaTotal = mpesaDirect + mpesaFromPartial;
    const unpaidTotal = unpaidOrders.reduce((sum, o) => sum + Number(o.totalPrice), 0);
    const declaredCash = shift.declaredCash !== null && shift.declaredCash !== undefined
      ? Number(shift.declaredCash)
      : null;
    const declaredMpesa = shift.declaredMpesa !== null && shift.declaredMpesa !== undefined
      ? Number(shift.declaredMpesa)
      : null;
    const payments = {
      cashTotal,
      mpesaTotal,
      cashDirect,
      cashFromPartial,
      mpesaDirect,
      mpesaFromPartial,
      partial: {
        count: partialOrders.length,
        total: cashFromPartial + mpesaFromPartial,
        mpesaTotal: mpesaFromPartial,
        cashTotal: cashFromPartial,
      },
      unpaid: {
        count: unpaidOrders.length,
        total: unpaidTotal,
      },
      declaredCash,
      declaredMpesa,
      cashVariance: declaredCash !== null ? declaredCash - cashTotal : null,
      mpesaVariance: declaredMpesa !== null ? declaredMpesa - mpesaTotal : null,
    };

    // Sales by Dish is derived from the SAME non-void orders the revenue above
    // comes from. It adds the charged starch/vegetable prices (which are not
    // stored on OrderItem.price) and splits each line into paid / outstanding.
    // Menu metadata lets package/beverage lines stay in their own tabs and
    // cooked food from those orders fall back to the order-time meal period.
    const salesMenus = await prisma.menu.findMany({
      select: {
        id: true,
        name: true,
        category: true,
        price: true,
        stock: true,
        isAvailable: true,
        MenuMealType: { select: { mealType: true } },
      },
    });
    const salesByDish = aggregateSalesByDish(
      dayOrders,
      {
        cash: cashTotal,
        mpesa: mpesaTotal,
      },
      salesMenus.map((menu) => ({
        ...menu,
        mealTypes: menu.MenuMealType.map((entry) => entry.mealType),
      })),
    );

    // Core cooking records: within the shift's effective window, so drift-period
    // cooking stays with the extending shift instead of leaking to the next one
    const cookingRecords = await prisma.cookingRecord.findMany({
      where: {
        createdAt: {
          gte: effectiveStart,
          lt: effectiveEnd,
        },
      },
      include: {
        stockSupply: { select: { costPrice: true } },
        cookingRecordMenus: { select: { menuId: true, platesAllocated: true, platesPreSystemSold: true } },
      },
    });

    // Production = the raw-material cost of the menus sold. Raw-material
    // costing is NOT implemented yet, so the figure is deliberately projected
    // as 0 (the UI marks the card "(Projection not yet implemented)") and
    // variance/margin stay consistent with the zero cost basis until real
    // costing lands later.

    // Aggregate plates cooked per menu item. Kitchen production records the
    // produced amount on the BATCH (platesActual, falling back to
    // platesExpected); the per-dish split (platesAllocated) is only filled in
    // when the batch is explicitly allocated. Most batches have no split, so
    // reading splits alone reported "Cooked 0" for food that was actually
    // produced. Resolve each batch's linked dishes once, then attribute:
    //   - SHARED: the whole pool output is mirrored onto every linked dish
    //     (totals dedupe the mirrors).
    //   - ALLOCATED: use the per-dish split when present; otherwise attribute
    //     to the single linked dish (an allocated supply is one dish's own
    //     plates, so this is unambiguous when it feeds exactly one dish).
    const platesCookedByMenu = new Map<string, number>();
    const supplyIdsWithRecords = [...new Set(cookingRecords.map((r) => r.stockSupplyId))];
    const menusBySupply = new Map<string, string[]>();
    if (supplyIdsWithRecords.length > 0) {
      const links = await prisma.stockSupplyMenu.findMany({
        where: { stockSupplyId: { in: supplyIdsWithRecords } },
        select: { stockSupplyId: true, menuId: true },
      });
      for (const link of links) {
        const list = menusBySupply.get(link.stockSupplyId) ?? [];
        list.push(link.menuId);
        menusBySupply.set(link.stockSupplyId, list);
      }
    }
    // Frozen engine per supply, from the batches themselves (the snapshot's
    // sellingMode defaults to ALLOCATED and is not reliable for this).
    const recordModeBySupply = new Map<string, string>();
    // Go-live pre-system sales: ALLOCATED batches carry a per-dish figure on
    // each split; SHARED batches carry one batch-level figure per pool, which
    // must be counted once per supply (not once per mirrored dish) — so it is
    // tracked by supply and folded onto the pool's first (non-mirror) row.
    const preSoldByMenu = new Map<string, number>();
    const preSoldBySupply = new Map<string, number>();
    const addCooked = (menuId: string, plates: number) => {
      if (plates <= 0) return;
      platesCookedByMenu.set(menuId, round2((platesCookedByMenu.get(menuId) ?? 0) + plates));
    };
    for (const record of cookingRecords) {
      recordModeBySupply.set(record.stockSupplyId, record.sellingMode);
      const produced = round2(Number(record.platesActual ?? record.platesExpected));
      const linkedMenus = menusBySupply.get(record.stockSupplyId) ?? [];
      if (record.sellingMode === "SHARED") {
        for (const menuId of linkedMenus) addCooked(menuId, produced);
        const pre = Number(record.platesPreSystemSold ?? 0);
        if (pre > 0) {
          preSoldBySupply.set(
            record.stockSupplyId,
            round2((preSoldBySupply.get(record.stockSupplyId) ?? 0) + pre),
          );
        }
        continue;
      }
      for (const crm of record.cookingRecordMenus) {
        addCooked(crm.menuId, Number(crm.platesAllocated));
        const pre = Number(crm.platesPreSystemSold ?? 0);
        if (pre > 0) {
          preSoldByMenu.set(crm.menuId, round2((preSoldByMenu.get(crm.menuId) ?? 0) + pre));
        }
      }
      if (record.cookingRecordMenus.length === 0 && linkedMenus.length === 1) {
        addCooked(linkedMenus[0], produced);
      }
    }

    // Plate sales are DERIVED from the same window orders the revenue comes
    // from — plate movement is order placement, so the report can never
    // disagree with its own orders (the snapshot tick tallies stay as the
    // structural record). Same weight as at placement: factor × qty per
    // OrderItem, non-void only (voids restore plates).
    const salesByMenu = new Map<string, { sold: number; soldBeforeAutoClose: number }>();
    const factorCache = new Map<string, number>();
    // A linked accompaniment shares its dish's pool, so its plates must count on
    // the LINKED DISH's row — the same central movement line orders.ts consumes.
    const linkedByAccompaniment = new Map<string, string>();
    for (const acc of await prisma.menuAccompaniment.findMany({
      where: { linkedMenuId: { not: null } },
      select: { id: true, linkedMenuId: true },
    })) {
      if (acc.linkedMenuId) linkedByAccompaniment.set(acc.id, acc.linkedMenuId);
    }
    const addSale = (menuId: string, plates: number, beforeAutoClose: boolean) => {
      const entry = salesByMenu.get(menuId) ?? { sold: 0, soldBeforeAutoClose: 0 };
      entry.sold = round2(entry.sold + plates);
      if (beforeAutoClose) {
        entry.soldBeforeAutoClose = round2(entry.soldBeforeAutoClose + plates);
      }
      salesByMenu.set(menuId, entry);
    };
    for (const order of dayOrders) {
      if (order.isVoid) continue;
      const beforeAutoClose = order.createdAt.getTime() < shift.autoCloseTime.getTime();
      for (const item of order.OrderItem) {
        const factorKey = `${item.menuId}|${item.portionId ?? ""}`;
        let factor = factorCache.get(factorKey);
        if (factor === undefined) {
          factor = await factorForServing(prisma, item.menuId, item.portionId);
          factorCache.set(factorKey, factor);
        }
        addSale(item.menuId, round2(factor * item.qty), beforeAutoClose);

        // Fold each linked side's plates (1 per serving) onto its dish's row.
        const sideIds = [item.starchId, item.vegetableId].filter((v): v is string => !!v);
        for (const sideId of sideIds) {
          const linkedMenuId = linkedByAccompaniment.get(sideId);
          if (!linkedMenuId) continue;
          // A side that links back to this same dish IS the dish — folding it in
          // would count the dish's own plates twice on its row.
          if (linkedMenuId === item.menuId) continue;
          addSale(linkedMenuId, round2(ACCOMPANIMENT_PLATES_PER_SERVING * item.qty), beforeAutoClose);
        }
      }
    }

    // Calculate plate movement — only items that were cooked or sold.
    // For an open shift (live or awaiting manual close) there is no final
    // closingStockAtManualClose yet, so use the current live menu stock as the
    // "Final Closing Stock" value and flag it so the UI can label it "Current".
    const isOpenShift = shift.isOpen;
    const plateMovement = shift.snapshots
      .map((snapshot) => {
        // Sales figures are DERIVED from the window orders (salesByMenu) so
        // plate movement matches order placement exactly; opening/closing
        // stock and waste stay from the snapshot tick-stamps (they are stock
        // photos, attachment-independent). Coerce once so the arithmetic
        // below stays exact.
        const opening = Number(snapshot.openingPlates);
        const derived = salesByMenu.get(snapshot.menuId);
        // Go-live pre-system sales (ALLOCATED only here; SHARED folds onto the
        // pool's first row in the dedup step below). They reduce closing stock
        // and show as their own figure, but never add revenue.
        const soldPreSystem = round2(preSoldByMenu.get(snapshot.menuId) ?? 0);
        const sold = round2((derived?.sold ?? 0) + soldPreSystem);
        // Pre-drift sales only exist once the shift was auto-captured — the
        // same derivation cut at the scheduled close time. Pre-system plates
        // are a fixed go-live deduction, counted on both sides of the tick.
        const soldAtAutoClose = shift.autoClosed
          ? round2((derived?.soldBeforeAutoClose ?? 0) + soldPreSystem)
          : null;
        const platesCooked = platesCookedByMenu.get(snapshot.menuId) ?? 0;
        // Direct-sale inflow keyed in while this shift was running. Cooked
        // items keep 0 (their inflow is the batches counted as Cooked above),
        // so one uniform movement formula covers both kinds:
        // closing = opening + cooked + received − sold.
        const platesReceived = Number(snapshot.platesReceived ?? 0);
        const isDirectSale = snapshot.menu.requiresCooking === false;
        const closingStock = round2(opening + platesCooked + platesReceived - sold);
        const closingStockAtManualClose = isOpenShift
          ? Number(snapshot.menu.stock ?? 0)
          : snapshot.closingStockAtManualClose !== null && snapshot.closingStockAtManualClose !== undefined
            ? Number(snapshot.closingStockAtManualClose)
            : null;
        const driftSold = soldAtAutoClose !== null ? round2(sold - soldAtAutoClose) : null;
        // Auto closing stock = remaining plates after opening + cooked + received − sold before auto-close
        const closingStockAtAutoClose =
          soldAtAutoClose !== null
            ? round2(opening + platesCooked + platesReceived - soldAtAutoClose)
            : snapshot.closingStockAtAutoClose !== null && snapshot.closingStockAtAutoClose !== undefined
              ? Number(snapshot.closingStockAtAutoClose)
              : null;
        const isLiveCurrent = isOpenShift;

        return {
          menuId: snapshot.menuId,
          menuName: snapshot.menu.name,
          sellingMode: snapshot.sellingMode,
          openingPlates: opening,
          platesCooked,
          platesReceived,
          requiresCooking: snapshot.menu.requiresCooking,
          isDirectSale,
          platesSold: sold,
          soldPreSystem,
          platesSoldAtAutoClose: soldAtAutoClose,
          driftSold,
          closingStock,
          platesWasted: Number(snapshot.platesWasted ?? 0),
          closingStockAtAutoClose,
          driftMinutes: snapshot.driftMinutes ?? null,
          closingStockAtManualClose,
          isLiveCurrent,
        };
      })
      .filter((row) => row.platesSold > 0 || row.platesCooked > 0 || row.platesReceived !== 0);

    // Menus sold in the window but absent from this shift's snapshots — a
    // dish added mid-shift (created with no opening stock, e.g. Matumbo CFF
    // on 10-07) or one whose historical orders attached to a different
    // shift. It still sold on this shift, so it still gets a row: opening 0
    // (nothing existed when the shift opened), cooked from the window's
    // cooking records, sold derived from the window orders.
    const snapshotMenuIds = new Set(shift.snapshots.map((s) => s.menuId));
    const missingMenuIds = [...salesByMenu.keys()].filter((id) => !snapshotMenuIds.has(id));
    let plateMovementAll = plateMovement;
    if (missingMenuIds.length > 0) {
      const missingMenus = await prisma.menu.findMany({
        where: { id: { in: missingMenuIds } },
        select: { id: true, name: true, stock: true, requiresCooking: true },
      });
      const missingLinks = await prisma.stockSupplyMenu.findMany({
        where: { menuId: { in: missingMenuIds } },
        select: { menuId: true, stockSupply: { select: { sellingMode: true } } },
      });
      const modeByMenu = new Map(missingLinks.map((l) => [l.menuId, l.stockSupply.sellingMode]));
      const appendedRows = missingMenus.map((menu) => {
        const derived = salesByMenu.get(menu.id);
        const soldPreSystem = round2(preSoldByMenu.get(menu.id) ?? 0);
        const sold = round2((derived?.sold ?? 0) + soldPreSystem);
        const soldAtAutoClose = shift.autoClosed
          ? round2((derived?.soldBeforeAutoClose ?? 0) + soldPreSystem)
          : null;
        const platesCooked = platesCookedByMenu.get(menu.id) ?? 0;
        const opening = 0;
        return {
          menuId: menu.id,
          menuName: menu.name,
          sellingMode: modeByMenu.get(menu.id) ?? "ALLOCATED",
          openingPlates: opening,
          platesCooked,
          // No snapshot row exists for these, so no keyed top-up was stamped
          // mid-shift; any pre-shift top-up folded into opening at auto-open.
          platesReceived: 0,
          requiresCooking: menu.requiresCooking,
          isDirectSale: menu.requiresCooking === false,
          platesSold: sold,
          soldPreSystem,
          platesSoldAtAutoClose: soldAtAutoClose,
          driftSold: soldAtAutoClose !== null ? round2(sold - soldAtAutoClose) : null,
          closingStock: round2(opening + platesCooked - sold),
          platesWasted: 0,
          closingStockAtAutoClose:
            soldAtAutoClose !== null
              ? round2(opening + platesCooked - soldAtAutoClose)
              : null,
          driftMinutes: null,
          closingStockAtManualClose: isOpenShift ? Number(menu.stock ?? 0) : null,
          isLiveCurrent: isOpenShift,
        };
      });
      plateMovementAll = [...plateMovement, ...appendedRows];
    }

    // A SHARED pool is one set of plates mirrored onto every dish it feeds, so
    // summing its figures per dish would report 4x the food that was actually
    // cooked. Count each shared pool once (on its first dish) and mark the
    // other dishes as mirrors, which the UI shows but the totals skip. A KEYED
    // supply is the same shape of shared pool (one hand-keyed amount feeding
    // every dish), so it is deduped identically.
    const sharedSupplyByMenu = new Map<string, string>();
    // The snapshot's sellingMode defaults to ALLOCATED (shift auto-creation
    // never stamps it), so it cannot be trusted to detect a shared pool. Use
    // the engine frozen onto this shift's batches; when a supply produced
    // nothing this shift, keep the snapshot's value rather than the supply's
    // CURRENT mode (which may have changed since the shift ran).
    const effectiveModeByMenu = new Map<string, string>();
    const supplyLinks = await prisma.stockSupplyMenu.findMany({
      where: { menuId: { in: plateMovementAll.map((r) => r.menuId) } },
      select: { menuId: true, stockSupplyId: true },
    });
    for (const link of supplyLinks) {
      if (sharedSupplyByMenu.has(link.menuId)) continue;
      sharedSupplyByMenu.set(link.menuId, link.stockSupplyId);
      const mode = recordModeBySupply.get(link.stockSupplyId);
      if (mode) effectiveModeByMenu.set(link.menuId, mode);
    }
    const countedSharedPools = new Set<string>();
    const plateMovementDeduped = plateMovementAll
      .map((row) => {
        // Direct-sale items are their own ledger, never a shared mirror.
        const effectiveMode = row.isDirectSale
          ? "ALLOCATED"
          : (effectiveModeByMenu.get(row.menuId) ?? row.sellingMode);
        if (effectiveMode !== "SHARED" && effectiveMode !== "KEYED") {
          return { ...row, isSharedMirror: false };
        }
      const supplyId = sharedSupplyByMenu.get(row.menuId) ?? row.menuId;
      const first = !countedSharedPools.has(supplyId);
      countedSharedPools.add(supplyId);
      if (first) {
        // A shared batch's go-live pre-system plates are a pool-level figure:
        // fold them onto the pool's first (non-mirror) row so they are counted
        // exactly once, and keep closing = opening + cooked + received − sold.
        const extra = round2(preSoldBySupply.get(supplyId) ?? 0);
        if (extra > 0) {
          const sold = round2(row.platesSold + extra);
          return {
            ...row,
            soldPreSystem: round2(row.soldPreSystem + extra),
            platesSold: sold,
            platesSoldAtAutoClose:
              row.platesSoldAtAutoClose !== null
                ? round2(row.platesSoldAtAutoClose + extra)
                : null,
            closingStock: round2(row.closingStock - extra),
            closingStockAtAutoClose:
              row.closingStockAtAutoClose !== null
                ? round2(row.closingStockAtAutoClose - extra)
                : null,
            isSharedMirror: false,
          };
        }
      }
      return { ...row, isSharedMirror: !first };
      })
      // A shared mirror with no movement of its own adds nothing to show —
      // the pool's produced plates already appear on the primary dish row.
      .filter(
        (row) =>
          !row.isSharedMirror ||
          row.platesSold !== 0 ||
          row.platesReceived !== 0 ||
          row.platesWasted !== 0,
      );

    // Calculate drift
    const driftMinutes = shift.autoClosedAt
      ? Math.round((shift.autoClosedAt.getTime() - shift.autoCloseTime.getTime()) / 60000)
      : 0;

    // Clocking drift (signed, early = negative / late = positive) for the Shift Clocking Summary.
    // A final close (MANUAL or FORCED) is when the shift actually stopped, so
    // its drift is measured against that moment — an auto-close tick alone
    // would report 0 for a shift that was actually closed hours late.
    const msPerMinute = 60000;
    const openingDriftMinutes = shift.createdAt
      ? Math.round((shift.createdAt.getTime() - shift.autoOpenTime.getTime()) / msPerMinute)
      : null;
    const finalCloseMs =
      (shift.finalCloseSource === "MANUAL" || shift.finalCloseSource === "FORCED") && shift.finalClosedAt
        ? shift.finalClosedAt.getTime()
        : null;
    const closingDriftMinutes = finalCloseMs !== null
      ? Math.round((finalCloseMs - shift.autoCloseTime.getTime()) / msPerMinute)
      : shift.autoClosedAt
        ? Math.round((shift.autoClosedAt.getTime() - shift.autoCloseTime.getTime()) / msPerMinute)
        : null;

    // Drift records: created after autoCloseTime but before actualCloseTime (carried forward to next shift)
    let driftRecords: { menuName: string; quantityCooked: number; platesProduced: number; costPrice: number }[] = [];
    if (driftMinutes > 0 && shift.autoClosedAt) {
      const driftCookingRecords = await prisma.cookingRecord.findMany({
        where: {
          createdAt: {
            gte: shift.autoCloseTime,
            lt: shift.autoClosedAt,
          },
        },
        include: {
          stockSupply: { select: { name: true, costPrice: true } },
        },
      });

      driftRecords = driftCookingRecords.map((record) => ({
        menuName: record.stockSupply.name,
        quantityCooked: Number(record.quantityCooked),
        platesProduced: Number(record.platesActual ?? record.platesExpected),
        costPrice: Number(record.stockSupply.costPrice ?? 0),
      }));
    }

    // Unassigned plates brought IN from the previous shift. These plates are
    // produced but not yet allocated, and stay independent until assigned via the
    // cooking-record allocation UI.
    const previousShift = await prisma.shift.findFirst({
      where: { isOpen: false, autoOpenTime: { lt: shift.autoOpenTime } },
      orderBy: { autoOpenTime: "desc" },
      include: { snapshots: { select: { menuId: true, closingStockAtManualClose: true } } },
    });
    let unassignedCarryOver: {
      total: number;
      batches: { stockSupplyName: string; totalProduced: number; totalAssigned: number; unassigned: number }[];
    } = { total: 0, batches: [] };
    if (previousShift) {
      const prevBatches = await computeShiftUnassignedBatches(previousShift);
      unassignedCarryOver = {
        total: prevBatches.total,
        batches: prevBatches.batches.map((b) => ({
          stockSupplyName: b.stockSupplyName,
          totalProduced: b.totalProduced,
          totalAssigned: b.totalAssigned,
          unassigned: b.unassigned,
        })),
      };
    }

    // Unassigned plates produced by THIS shift that are still not allocated to
    // any menu — these carry OUT to the next shift. Mirror of the incoming
    // block above so the report shows both sides of the handoff.
    const currentUnassigned = await computeShiftUnassignedBatches(shift);
    const unassignedOutgoing = {
      total: currentUnassigned.total,
      batches: currentUnassigned.batches.map((b) => ({
        stockSupplyName: b.stockSupplyName,
        totalProduced: b.totalProduced,
        totalAssigned: b.totalAssigned,
        unassigned: b.unassigned,
      })),
    };

    // Actual capture span of the window's orders — the exact createdAt of the
    // first and last order, so the report shows the timing the orders were
    // gathered between (always under this shift's operationDay).
    const orderTimes = dayOrders.map((o) => o.createdAt.getTime());
    const firstOrderAt = orderTimes.length > 0 ? new Date(Math.min(...orderTimes)) : null;
    const lastOrderAt = orderTimes.length > 0 ? new Date(Math.max(...orderTimes)) : null;

    res.json({
      shift: {
        id: shift.id,
        type: shift.type,
        operationDay: shift.operationDay,
        autoOpenTime: shift.autoOpenTime,
        autoCloseTime: shift.autoCloseTime,
        openingDriftMinutes,
        closingDriftMinutes,
        driftMinutes,
        isOpen: shift.isOpen,
        autoClosed: shift.autoClosed,
        autoClosedAt: shift.autoClosedAt,
        finalClosedAt: shift.finalClosedAt,
        finalCloseSource: shift.finalCloseSource,
        finalClosedBy: shift.finalClosedBy,
      },
      plateMovement: plateMovementDeduped,
      // Summed from non-mirror rows only, so a shared pool counted once.
      plates: {
        cooked: round2(plateMovementDeduped.reduce((s, r) => s + (r.isSharedMirror ? 0 : r.platesCooked), 0)),
        // Direct-sale units keyed in while this shift ran (top-up deltas).
        received: round2(plateMovementDeduped.reduce((s, r) => s + (r.isSharedMirror ? 0 : r.platesReceived), 0)),
        sold: round2(plateMovementDeduped.reduce((s, r) => s + (r.isSharedMirror ? 0 : r.platesSold), 0)),
        // Go-live pre-system portion of `sold` (off-system paper sales, no revenue).
        soldPreSystem: round2(plateMovementDeduped.reduce((s, r) => s + (r.isSharedMirror ? 0 : (r.soldPreSystem ?? 0)), 0)),
        opening: round2(plateMovementDeduped.reduce((s, r) => s + (r.isSharedMirror ? 0 : r.openingPlates), 0)),
        closing: round2(plateMovementDeduped.reduce((s, r) => s + (r.isSharedMirror ? 0 : r.closingStock), 0)),
      },
      revenue: {
        ...revenueByMealType,
        total: totalSales,
      },
      revenueWithOutstanding: {
        ...revenueWithOutstandingByMealType,
        total: revenueWithOutstandingTotals,
      },
      salesByDish,
      production: {
        totalCost: 0,
        totalSales,
        variance: totalSales,
        profitMargin: totalSales > 0 ? "100.0%" : "0%",
      },
      summary: {
        totalOrders: dayOrders.length,
        voidedOrders: dayOrders.filter((o) => o.isVoid).length,
        firstOrderAt,
        lastOrderAt,
      },
      payments,
      drift: {
        minutes: driftMinutes,
        records: driftRecords,
      },
      unassignedCarryOver,
      unassignedOutgoing,
    });
  } catch (e) {
    console.error("Error getting shift report:", e);
    res.status(500).json({ error: "Failed to get shift report" });
  }
});

// GET /api/reports/voids?date=YYYY-MM-DD&type=DAY|NIGHT - Void summary by waiter
router.get("/voids", async (req, res) => {
  const { date, type } = req.query;

  if (!date) {
    return res.status(400).json({ error: "date query parameter is required (YYYY-MM-DD)" });
  }

  // Attribute orders the same way the shift report does: by the shift's
  // operationDay (UTC-midnight @db.Date), not by createdAt. A NIGHT shift that
  // runs past midnight therefore keeps all of its orders on one report date.
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date));
  if (!match) {
    return res.status(400).json({ error: "Invalid date format. Use YYYY-MM-DD" });
  }
  const [, year, month, day] = match.map(Number);
  const dayStart = new Date(Date.UTC(year, month - 1, day));
  const dayEnd = new Date(Date.UTC(year, month - 1, day + 1));
  const targetDate = new Date(Date.UTC(year, month - 1, day));

  try {
    // Get all orders for the day, optionally scoped to one shift type.
    const orders = await prisma.order.findMany({
      where: {
        shift: {
          operationDay: { gte: dayStart, lt: dayEnd },
          ...(type ? { type: String(type) } : {}),
        },
      },
      include: {
        User: { select: { id: true, name: true } },
      },
    });

    // Reconciled voids = a replacement order exists whose voidedOrderId points
    // at them (searched by link, so replacements placed after midnight still count)
    const voidedIds = orders.filter((o) => o.isVoid).map((o) => o.id);
    const replacements =
      voidedIds.length > 0
        ? await prisma.order.findMany({
            where: { voidedOrderId: { in: voidedIds } },
            select: { id: true, voidedOrderId: true },
          })
        : [];
    const replacedVoidIds = new Set(replacements.map((r) => r.voidedOrderId as string));

    // Aggregate by waiter
    const waiterStats = new Map<string, { name: string; totalOrders: number; voidedOrders: number; replacedVoids: number; voidReasons: string[] }>();

    for (const order of orders) {
      const waiterId = order.userId;
      const existing = waiterStats.get(waiterId);

      if (existing) {
        existing.totalOrders += 1;
        if (order.isVoid) {
          existing.voidedOrders += 1;
          if (replacedVoidIds.has(order.id)) {
            existing.replacedVoids += 1;
          }
          if (order.voidReason && !existing.voidReasons.includes(order.voidReason)) {
            existing.voidReasons.push(order.voidReason);
          }
        }
      } else {
        waiterStats.set(waiterId, {
          name: order.User?.name ?? "Unknown",
          totalOrders: 1,
          voidedOrders: order.isVoid ? 1 : 0,
          replacedVoids: order.isVoid && replacedVoidIds.has(order.id) ? 1 : 0,
          voidReasons: order.voidReason ? [order.voidReason] : [],
        });
      }
    }

    const waiters = Array.from(waiterStats.entries())
      .map(([id, stats]) => ({
        waiterId: id,
        name: stats.name,
        totalOrders: stats.totalOrders,
        voidedOrders: stats.voidedOrders,
        replacedVoids: stats.replacedVoids,
        pendingVoids: stats.voidedOrders - stats.replacedVoids,
        voidRate: stats.totalOrders > 0 ? `${((stats.voidedOrders / stats.totalOrders) * 100).toFixed(1)}%` : "0%",
        commonReasons: stats.voidReasons,
      }))
      // Most orders placed first; ties fall back to the waiter's name.
      .sort(
        (a, b) => b.totalOrders - a.totalOrders || a.name.localeCompare(b.name)
      );

    res.json({ date: targetDate, waiters });
  } catch (e) {
    console.error("Error getting void report:", e);
    res.status(500).json({ error: "Failed to get void report" });
  }
});

/** One pending order behind a customer (or waiter) balance in the outstanding report. */
interface OutstandingOrderRow {
  id: string;
  orderNumber: number;
  customerId: string | null;
  customerName: string;
  customerPhone: string | null;
  waiterId: string;
  waiterName: string;
  cashierId: string | null;
  cashierName: string | null;
  unpaidAcknowledged: boolean;
  totalPrice: number;
  createdAt: string;
  mealType: string;
  paymentMethod: string;
}

// GET /api/reports/outstanding?type=DAY&from=YYYY-MM-DD&to=YYYY-MM-DD
// Customers' outstanding report: every UNPAID, non-void order that belongs to a
// shift of the selected type in the date range, grouped by the customer assigned
// to it. Attribution uses the order's shiftId FK — the same rule the shift list
// and shift report use for their `outstanding` figure — so the per-customer rows
// (including an "Unassigned" bucket) always sum exactly to that outstanding.
router.get("/outstanding", async (req, res) => {
  const { type, date, from, to, customerId, waiterId } = req.query;

  const customerIdFilter = customerId ? String(customerId) : null;
  const waiterIdFilter = waiterId ? String(waiterId) : null;

  // Shift types are configured as free strings (DAY/NIGHT today); filter by the
  // exact value the caller passed so custom configurations keep working.
  const shiftType = type ? String(type) : null;

  // UTC-midnight boundaries so the @db.Date operationDay column matches
  // regardless of timezone (same convention as the shifts list route).
  const parseDay = (value: unknown): { gte: Date; lt: Date } | null => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? ""));
    if (!match) return null;
    const [, y, m, d] = match.map(Number);
    const start = new Date(Date.UTC(y, m - 1, d));
    const end = new Date(Date.UTC(y, m - 1, d + 1));
    return { gte: start, lt: end };
  };

  let operationDay: { gte?: Date; lt?: Date } | undefined;
  if (date) {
    const range = parseDay(date);
    if (!range) return res.status(400).json({ error: "Invalid date format. Use YYYY-MM-DD" });
    operationDay = range;
  } else if (from || to) {
    let gte: Date | undefined;
    let lt: Date | undefined;
    if (from) {
      const range = parseDay(from);
      if (!range) return res.status(400).json({ error: "Invalid from format. Use YYYY-MM-DD" });
      gte = range.gte;
    }
    if (to) {
      const range = parseDay(to);
      if (!range) return res.status(400).json({ error: "Invalid to format. Use YYYY-MM-DD" });
      lt = range.lt;
    }
    operationDay = { ...(gte ? { gte } : {}), ...(lt ? { lt } : {}) };
  }

  try {
    const shifts = await prisma.shift.findMany({
      where: {
        ...(shiftType ? { type: shiftType } : {}),
        ...(operationDay ? { operationDay } : {}),
      },
      select: { id: true, type: true, operationDay: true },
      orderBy: { operationDay: "desc" },
    });

    const shiftIds = shifts.map((shift) => shift.id);
    const orders =
      shiftIds.length > 0
        ? await prisma.order.findMany({
            where: { shiftId: { in: shiftIds }, isPaid: false, isVoid: false },
            select: {
              customerId: true,
              totalPrice: true,
              createdAt: true,
              userId: true,
              Customer: { select: { id: true, name: true, phone: true } },
              User: { select: { id: true, name: true } },
            },
          })
        : [];

    const byCustomer = new Map<
      string,
      {
        customerId: string;
        customerName: string;
        phone: string | null;
        orders: number;
        outstanding: number;
        lastOrderAt: Date;
      }
    >();
    const byWaiter = new Map<
      string,
      {
        waiterId: string;
        waiterName: string;
        orders: number;
        outstanding: number;
        lastOrderAt: Date;
      }
    >();
    let unassignedOrders = 0;
    let unassignedOutstanding = 0;

    for (const order of orders) {
      const amount = Number(order.totalPrice ?? 0);

      // "System marked": an unpaid order that was never assigned to a customer.
      // The cashier cannot reconcile it against a customer balance, so it is
      // traced by the waiter who served it instead.
      if (order.customerId === null) {
        unassignedOrders += 1;
        unassignedOutstanding += amount;
        const existingWaiter = byWaiter.get(order.userId);
        if (existingWaiter) {
          existingWaiter.orders += 1;
          existingWaiter.outstanding += amount;
          if (order.createdAt > existingWaiter.lastOrderAt) existingWaiter.lastOrderAt = order.createdAt;
        } else {
          byWaiter.set(order.userId, {
            waiterId: order.userId,
            waiterName: order.User?.name ?? "Unknown",
            orders: 1,
            outstanding: amount,
            lastOrderAt: order.createdAt,
          });
        }
        continue;
      }

      const existing = byCustomer.get(order.customerId);
      if (existing) {
        existing.orders += 1;
        existing.outstanding += amount;
        if (order.createdAt > existing.lastOrderAt) existing.lastOrderAt = order.createdAt;
      } else {
        byCustomer.set(order.customerId, {
          customerId: order.customerId,
          customerName: order.Customer?.name ?? "Unknown customer",
          phone: order.Customer?.phone ?? null,
          orders: 1,
          outstanding: amount,
          lastOrderAt: order.createdAt,
        });
      }
    }

    const customers = Array.from(byCustomer.values())
      .map((row) => ({
        customerId: row.customerId,
        customerName: row.customerName,
        phone: row.phone,
        orders: row.orders,
        outstanding: round2(row.outstanding),
        lastOrderAt: row.lastOrderAt.toISOString(),
      }))
      // Most orders first (largest to least), then largest balance, then name.
      .sort(
        (a, b) =>
          b.orders - a.orders ||
          b.outstanding - a.outstanding ||
          a.customerName.localeCompare(b.customerName)
      );

    const systemMarked = Array.from(byWaiter.values())
      .map((row) => ({
        waiterId: row.waiterId,
        waiterName: row.waiterName,
        orders: row.orders,
        outstanding: round2(row.outstanding),
        lastOrderAt: row.lastOrderAt.toISOString(),
      }))
      // Largest exposure first so the biggest unreconciled loss is on top.
      .sort(
        (a, b) =>
          b.outstanding - a.outstanding ||
          b.orders - a.orders ||
          a.waiterName.localeCompare(b.waiterName)
      );

    const customerOrders = customers.reduce((sum, row) => sum + row.orders, 0);
    const customerOutstanding = round2(
      customers.reduce((sum, row) => sum + row.outstanding, 0)
    );

    let orderRows: OutstandingOrderRow[] = [];
    if (customerIdFilter || waiterIdFilter) {
      const detailOrders =
        shiftIds.length > 0
          ? await prisma.order.findMany({
              where: {
                shiftId: { in: shiftIds },
                isPaid: false,
                isVoid: false,
                ...(customerIdFilter ? { customerId: customerIdFilter } : {}),
                ...(waiterIdFilter ? { customerId: null, userId: waiterIdFilter } : {}),
              },
              select: {
                id: true,
                orderNumber: true,
                customerId: true,
                totalPrice: true,
                createdAt: true,
                mealType: true,
                paymentMethod: true,
                unpaidAcknowledged: true,
                unpaidAcknowledgedById: true,
                customerAssignedById: true,
                userId: true,
                Customer: { select: { id: true, name: true, phone: true } },
                User: { select: { id: true, name: true } },
              },
              orderBy: { createdAt: "asc" },
            })
          : [];

      const cashierIds = Array.from(
        new Set(
          detailOrders
            .flatMap((order) => [order.unpaidAcknowledgedById, order.customerAssignedById])
            .filter((id): id is string => Boolean(id))
        )
      );
      const cashiers =
        cashierIds.length > 0
          ? await prisma.user.findMany({
              where: { id: { in: cashierIds } },
              select: { id: true, name: true },
            })
          : [];
      const cashierNameById = new Map(cashiers.map((user) => [user.id, user.name]));

      orderRows = detailOrders.map((order) => {
        // The cashier behind a debt is whoever assigned the customer to it.
        // The scheduler marks orders unpaid at shift auto-close with no human
        // actor, so an order can be "system marked" and still be owned by the
        // cashier who attached the customer afterwards — that cashier is the
        // one shown. A customer-assigned order without a recorded assigner
        // falls back to whoever marked it unpaid; an order with neither (no
        // customer, no marker) stays nameless and renders as System Marked.
        const cashierId = order.customerId
          ? order.customerAssignedById ?? order.unpaidAcknowledgedById ?? null
          : order.unpaidAcknowledgedById ?? null;
        return {
          id: order.id,
          orderNumber: order.orderNumber,
          customerId: order.customerId,
          customerName: order.Customer?.name ?? "Unknown customer",
          customerPhone: order.Customer?.phone ?? null,
          waiterId: order.userId,
          waiterName: order.User?.name ?? "Unknown",
          cashierId,
          cashierName: cashierId ? cashierNameById.get(cashierId) ?? "Unknown" : null,
          unpaidAcknowledged: order.unpaidAcknowledged,
          totalPrice: round2(Number(order.totalPrice ?? 0)),
          createdAt: order.createdAt.toISOString(),
          mealType: order.mealType,
          paymentMethod: order.paymentMethod,
        };
      });
    }

    res.json({
      shiftType,
      from: from ? String(from) : date ? String(date) : null,
      to: to ? String(to) : date ? String(date) : null,
      totals: {
        outstanding: round2(customerOutstanding + unassignedOutstanding),
        orders: orders.length,
        customers: customers.length,
        shifts: shifts.length,
        customerOrders,
        customerOutstanding,
        unassignedOrders,
        unassignedOutstanding: round2(unassignedOutstanding),
      },
      customers,
      systemMarked,
      orders: orderRows,
    });
  } catch (e) {
    console.error("Error getting customers outstanding report:", e);
    res.status(500).json({ error: "Failed to get customers outstanding report" });
  }
});

export default router;
