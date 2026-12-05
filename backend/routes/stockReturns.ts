import { Router } from "express";
import prisma from "../db/db.js";
import { round2 } from "../pools.js";

const router = Router();

// Uncooked remainder for a supply: everything ever delivered to the kitchen
// minus everything cooked minus everything already returned. This is the only
// raw stock that can physically go back to the store — clamped at 0 because
// cooked > delivered means the kitchen owes stock, not the other way round.
// For sourced supplies (SHARED with sourceSupplyId), use the new model:
// returnable = sourcedStock - cookedFromCurrentAllocation = rawStockPending
async function uncookedRemainder(stockSupplyId: string): Promise<number> {
  const [supply, deliveredAgg, cookedAgg, returnedAgg] = await Promise.all([
    prisma.stockSupply.findUnique({
      where: { id: stockSupplyId },
      select: { sourceSupplyId: true, sourcedStock: true, cookedAtAllocation: true, returnedAtAllocation: true },
    }),
    prisma.stockFulfillmentItem.aggregate({
      _sum: { quantityDelivered: true },
      where: { stockRequestItem: { stockSupplyId } },
    }),
    prisma.cookingRecord.aggregate({
      _sum: { quantityCooked: true },
      where: { stockSupplyId },
    }),
    prisma.stockReturn.aggregate({
      _sum: { quantityReturned: true },
      where: { stockSupplyId },
    }),
  ]);

  const delivered = Number(deliveredAgg._sum.quantityDelivered ?? 0);
  const cookedAll = Number(cookedAgg._sum.quantityCooked ?? 0);
  const returnedAll = Number(returnedAgg._sum.quantityReturned ?? 0);

  // For sourced supplies, use the new baseline model
  if (supply?.sourceSupplyId) {
    const sourcedStock = Number(supply.sourcedStock ?? 0);
    const cookedAtAllocation = Number(supply.cookedAtAllocation ?? 0);
    const returnedAtAllocation = Number(supply.returnedAtAllocation ?? 0);
    const cookedFromCurrent = Math.max(0, cookedAll - cookedAtAllocation);
    const returnedFromCurrent = Math.max(0, returnedAll - returnedAtAllocation);
    // Returnable = current pool - cooked from current allocation
    return Math.max(0, sourcedStock - cookedFromCurrent);
  }

  // Non-sourced: original logic
  return Math.max(0, delivered - cookedAll - returnedAll);
}

// GET /api/stock-returns - Return ledger, newest first
router.get("/", async (_req, res) => {
  const returns = await prisma.stockReturn.findMany({
    include: {
      stockSupply: { select: { id: true, name: true, unit: true } },
      returnedBy: { select: { id: true, name: true } },
      stockRequestItem: { select: { id: true, stockRequestId: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  res.json(returns);
});

// POST /api/stock-returns - Kitchen returns an uncooked remainder to the store
router.post("/", async (req, res) => {
  const { stockSupplyId, quantityReturned, returnedById, notes } = req.body;

  if (!stockSupplyId || !returnedById || quantityReturned === undefined) {
    return res.status(400).json({ error: "stockSupplyId, quantityReturned, and returnedById are required" });
  }

  const supply = await prisma.stockSupply.findUnique({ where: { id: stockSupplyId } });
  if (!supply || !supply.isActive) {
    return res.status(400).json({ error: "Stock supply not found or inactive" });
  }

  const user = await prisma.user.findUnique({ where: { id: returnedById } });
  if (!user) return res.status(400).json({ error: "User not found" });

  const qty = Number(quantityReturned);
  if (!Number.isFinite(qty) || qty <= 0) {
    return res.status(400).json({ error: "quantityReturned must be more than 0 (decimals allowed)" });
  }

  const remainder = await uncookedRemainder(stockSupplyId);
  if (qty > remainder) {
    return res.status(400).json({
      error: `Cannot return more than the uncooked remainder for "${supply.name}". Returnable: ${remainder}`,
    });
  }

  const result = await prisma.$transaction(async (tx) => {
    const supply = await tx.stockSupply.findUnique({
      where: { id: stockSupplyId },
      select: { id: true, sourceSupplyId: true, name: true },
    });
    const isSourced = !!supply?.sourceSupplyId;
    const row = await tx.stockReturn.create({
      data: { stockSupplyId, stockRequestItemId: null, quantityReturned: qty, returnedById, notes },
      include: {
        stockSupply: { select: { id: true, name: true, unit: true } },
        returnedBy: { select: { id: true, name: true } },
        stockRequestItem: { select: { id: true, stockRequestId: true } },
      },
    });

    if (isSourced && supply) {
      const childName = supply.name;
      // For sourced supplies (e.g. Pancake Eggs): return goes back to parent KEYED pool
      // Decrement child sourcedStock and currentStock
      await tx.stockSupply.update({
        where: { id: stockSupplyId },
        data: {
          sourcedStock: { decrement: qty },
          currentStock: { decrement: qty },
        },
      });

      // Increment parent keyedStock and currentStock
      const parent = await tx.stockSupply.findUnique({
        where: { id: supply.sourceSupplyId! },
        select: { id: true, name: true, keyedStock: true, currentStock: true },
      });
      if (parent) {
        await tx.stockSupply.update({
          where: { id: parent.id },
          data: {
            keyedStock: { increment: qty },
            currentStock: { increment: qty },
          },
        });

        // Audit trail on parent
        await tx.stockAdjustment.create({
          data: {
            stockSupplyId: parent.id,
            userId: returnedById || undefined,
            action: "RETURN_FROM_SOURCED",
            delta: qty,
            amountBefore: round2(Number(parent.keyedStock)),
            amountAfter: round2(Number(parent.keyedStock) + qty),
            reason: `Returned ${qty} from ${childName} to ${parent.name}`,
          },
        });
      }
    } else {
      // Non-sourced: just increment currentStock
      await tx.stockSupply.update({
        where: { id: stockSupplyId },
        data: { currentStock: { increment: qty } },
      });
    }
    return row;
  });

  res.status(201).json(result);
});

export default router;
