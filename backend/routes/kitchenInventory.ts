import { Router } from "express";
import prisma from "../db/db.js";

const router = Router();

// GET /api/kitchen/inventory - Kitchen inventory with PENDING stock items (isMenuStock = true)
router.get("/", async (req, res) => {
  // Get all stock supplies with isMenuStock = true
  const stockSupplies = await prisma.stockSupply.findMany({
    where: {
      isMenuStock: true,
      isActive: true,
    },
    include: {
      menus: { include: { menu: { select: { id: true, name: true, slug: true, images: true } } } },
      sourceSupply: { select: { id: true, name: true, keyedStock: true, unit: true } },
    },
    orderBy: { name: "asc" },
  });

  // For each item, calculate inventory metrics
  const inventory = await Promise.all(
    stockSupplies.map(async (item) => {
      // All fulfillments for this stock supply, oldest first
      const fulfillments = await prisma.stockFulfillmentItem.findMany({
        where: { stockRequestItem: { stockSupplyId: item.id } },
        orderBy: { createdAt: "asc" },
        select: { quantityDelivered: true },
      });

      // Total all-time cooked
      const totalCookedAllTime = await prisma.cookingRecord.aggregate({
        _sum: { quantityCooked: true },
        where: { stockSupplyId: item.id },
      });

      // Stock returned to the store is no longer raw stock the kitchen holds.
      const returnedAgg = await prisma.stockReturn.aggregate({
        _sum: { quantityReturned: true },
        where: { stockSupplyId: item.id },
      });
      const totalReturned = Number(returnedAgg._sum.quantityReturned ?? 0);

      // Walk through fulfillments oldest-first, consuming them against cooked amount
      let remainingToConsume = Number(totalCookedAllTime._sum.quantityCooked ?? 0)
      let activeOrdered = 0
      let activeCooked = 0

      for (const f of fulfillments) {
        const qty = Number(f.quantityDelivered)
        if (remainingToConsume >= qty) {
          // This fulfillment is fully consumed by cooking
          remainingToConsume -= qty
        } else {
          // This fulfillment is partially or not yet consumed — it's the active batch
          const consumedFromThis = remainingToConsume
          activeOrdered += qty
          activeCooked += consumedFromThis
          remainingToConsume = 0
        }
      }

      const totalCookedAll = Number(totalCookedAllTime._sum.quantityCooked ?? 0);
      // Sourced supplies (e.g. Pancake Eggs carved from keyed Eggs): use cookedAtAllocation
      // and returnedAtAllocation baselines to compute "from current allocation".
      // totalOrdered = sourcedStock + cookedFromCurrent + returnedFromCurrent (all units allocated).
      // totalCooked = cooked from current allocation.
      // totalReturned = returned from current allocation.
      // rawStockPending = sourcedStock (current pool size).
      const cookedAtAllocation = Number(item.cookedAtAllocation ?? 0);
      const returnedAtAllocation = Number(item.returnedAtAllocation ?? 0);
      const cookedFromCurrentAllocation = Math.max(0, totalCookedAll - cookedAtAllocation);
      const returnedFromCurrentAllocation = Math.max(0, totalReturned - returnedAtAllocation);
      const rawStockPending = item.sourceSupplyId
        ? Number(item.sourcedStock ?? 0)
        : activeOrdered - activeCooked - totalReturned
      const effectiveCooked = item.sourceSupplyId ? cookedFromCurrentAllocation : activeCooked
      const totalOrdered = item.sourceSupplyId
        ? Number(item.sourcedStock ?? 0) + cookedFromCurrentAllocation + returnedFromCurrentAllocation
        : activeOrdered
      const totalCooked = effectiveCooked
      const totalReturnedCurrent = item.sourceSupplyId ? returnedFromCurrentAllocation : totalReturned
      // Plates made = cooked × platesPerUnit (configured yield)
      const totalPlatesProduced = Number(item.platesPerUnit ?? 0) * effectiveCooked

      // Get the latest cooking record date for this item
      const latestRecord = await prisma.cookingRecord.findFirst({
        where: { stockSupplyId: item.id },
        orderBy: { createdAt: "desc" },
        select: {
          createdAt: true,
          batchNumber: true,
          shift: { select: { type: true } },
        },
      });

      return {
        id: item.id,
        name: item.name,
        slug: item.slug,
        unit: item.unit,
        sellingMode: item.sellingMode,
        // The actual moment production was recorded — `cookedDate` is a
        // date-only bucket (midnight), which rendered as a bogus 03:00.
        lastCookedDate: latestRecord?.createdAt.toISOString() ?? null,
        lastShiftType: latestRecord?.shift?.type ?? null,
        platesPerUnit: item.platesPerUnit,
        image: item.image,
        menus: item.menus.map((sm) => sm.menu),
        totalOrdered,
        totalCooked,
        totalReturned: totalReturnedCurrent,
        rawStockPending,
        totalPlatesProduced,
        latestBatchNumber: latestRecord?.batchNumber ?? null,
      };
    })
  );

  res.json(inventory);
});

export default router;
