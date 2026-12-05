import { Router } from "express";
import prisma from "../db/db.js";
import { ItemUnit } from "../db/generated/prisma/client.js";
import multer from "multer";
import path from "path";
import crypto from "crypto";
import fs from "fs";
import { uploadsDir, uploadsRoot } from "../db/uploads.js";
import { emitLiveEvent } from "../events.js";
import { recomputeMenuStockWithSiblings, round2 } from "../pools.js";

const router = Router();

const VALID_UNITS = Object.values(ItemUnit) as string[];

const storage = multer.diskStorage({
  destination: uploadsDir("stock-supplies"),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${crypto.randomUUID()}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ["image/jpeg", "image/png", "image/webp"];
    cb(null, allowed.includes(file.mimetype));
  },
});

function deleteImageFile(imagePath: string | null) {
  if (!imagePath) return;
  const fullPath = path.resolve(uploadsRoot(), imagePath.replace(/^\/+/, ""));
  if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
}

function serializeStockSupply(item: any) {
  return {
    ...item,
    currentStock: Number(item.currentStock),
    reorderLevel: item.reorderLevel != null ? Number(item.reorderLevel) : null,
    isMenuStock: item.isMenuStock ?? false,
    platesPerUnit: item.platesPerUnit != null ? Number(item.platesPerUnit) : null,
    costPrice: item.costPrice != null ? Number(item.costPrice) : null,
    keyedStock: item.keyedStock != null ? Number(item.keyedStock) : 0,
    sourcedStock: item.sourcedStock != null ? Number(item.sourcedStock) : 0,
    cookedAtAllocation: item.cookedAtAllocation != null ? Number(item.cookedAtAllocation) : 0,
    sourceSupplyId: item.sourceSupplyId ?? null,
    sourceSupplyName: item.sourceSupply?.name ?? item.sourceSupplyName ?? null,
    departments: item.DepartmentStockSupply
      ? item.DepartmentStockSupply.map((ds: any) => ({ id: ds.department?.id ?? ds.departmentId, name: ds.department?.name ?? "Unknown" }))
      : item.departments,
    menus: item.menus
      ? item.menus.map((sm: any) => ({ id: sm.menu?.id ?? sm.menuId, name: sm.menu?.name ?? "Unknown" }))
      : [],
  };
}

// GET /api/stock-supplies/low-stock-count - Count of items at or below reorder level
router.get("/low-stock-count", async (_req, res) => {
  const items = await prisma.stockSupply.findMany({
    where: {
      isActive: true,
      reorderLevel: { not: null },
    },
    select: { id: true, currentStock: true, reorderLevel: true },
  });

  const lowStockCount = items.filter(
    (item) => Number(item.currentStock) <= Number(item.reorderLevel!)
  ).length;

  res.json({ count: lowStockCount });
});

// GET /api/stock-supplies/count - Total number of active stock supplies
router.get("/count", async (_req, res) => {
  const count = await prisma.stockSupply.count({
    where: { isActive: true },
  });
  res.json({ count });
});

const SUPPLY_INCLUDE = {
  DepartmentStockSupply: { include: { department: true } },
  menus: { include: { menu: { select: { id: true, name: true } } } },
  sourceSupply: { select: { id: true, name: true, keyedStock: true, sellingMode: true, unit: true } },
} as const;

// GET /api/stock-supplies - List all items (optional ?departmentId filter)
router.get("/", async (req, res) => {
  const { departmentId } = req.query;
  const where: any = { isActive: true };
  if (departmentId) where.DepartmentStockSupply = { some: { departmentId: departmentId as string } };
  const items = await prisma.stockSupply.findMany({ where, include: SUPPLY_INCLUDE, orderBy: { name: "asc" } });
  res.json(items.map(serializeStockSupply));
});

// GET /api/stock-supplies/low-stock - All items at or below reorder level
router.get("/low-stock", async (_req, res) => {
  const items = await prisma.stockSupply.findMany({
    where: {
      isActive: true,
      reorderLevel: { not: null },
    },
    orderBy: { name: "asc" },
  });

  const lowStockItems = items.filter(
    (item) => Number(item.currentStock) <= Number(item.reorderLevel!)
  );

  res.json(lowStockItems.map(serializeStockSupply));
});

// GET /api/stock-supplies/:id/kitchen-inventory - Kitchen inventory for specific item
router.get("/:id/kitchen-inventory", async (req, res) => {
  const { id } = req.params;

  const stockSupply = await prisma.stockSupply.findUnique({
    where: { id },
    select: { id: true, name: true, unit: true, platesPerUnit: true, sourceSupplyId: true, sourcedStock: true },
  });
  if (!stockSupply) return res.status(404).json({ error: "Stock supply not found" });

  // Total received via fulfillments
  const totalFulfilled = await prisma.stockFulfillmentItem.aggregate({
    _sum: { quantityDelivered: true },
    where: { stockRequestItem: { stockSupplyId: id } },
  });

  // Total cooked
  const totalCooked = await prisma.cookingRecord.aggregate({
    _sum: { quantityCooked: true },
    where: { stockSupplyId: id },
  });
  const totalReturned = await prisma.stockReturn.aggregate({
    _sum: { quantityReturned: true },
    where: { stockSupplyId: id },
  });

  const received = Number(totalFulfilled._sum.quantityDelivered ?? 0);
  const cooked = Number(totalCooked._sum.quantityCooked ?? 0);
  const returned = Number(totalReturned._sum.quantityReturned ?? 0);
  const kitchenInventory = stockSupply.sourceSupplyId
    ? Math.max(0, Number(stockSupply.sourcedStock ?? 0) - cooked - returned)
    : received - cooked - returned;

  res.json({
    ...serializeStockSupply(stockSupply),
    totalReceived: received,
    totalCooked: cooked,
    kitchenInventory,
  });
});

// GET /api/stock-supplies/:id - Get single item
router.get("/:id", async (req, res) => {
  const { id } = req.params;
  const item = await prisma.stockSupply.findUnique({
    where: { id },
    include: SUPPLY_INCLUDE,
  });
  if (!item) return res.status(404).json({ error: "Item not found" });
  res.json(serializeStockSupply(item));
});

// POST /api/stock-supplies - Create item
router.post("/", upload.single("image"), async (req, res) => {
  const { name, slug, description, unit, currentStock, reorderLevel, isMenuStock, departmentIds, menuIds, costPrice, sourceSupplyId } = req.body;
  const image = req.file ? `/uploads/stock-supplies/${req.file.filename}` : null;
  
  if (!name || !unit) {
    return res.status(400).json({ error: "name and unit are required" });
  }
  
  if (!VALID_UNITS.includes(unit)) {
    return res.status(400).json({ error: `Invalid unit: ${unit}. Must be one of: ${VALID_UNITS.join(", ")}` });
  }

  const parsedDeptIds = (() => {
    if (!departmentIds) return [];
    try {
      const parsed = typeof departmentIds === "string" ? JSON.parse(departmentIds) : departmentIds;
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  })();

  const parsedMenuIds = (() => {
    if (!menuIds) return [];
    try {
      const parsed = typeof menuIds === "string" ? JSON.parse(menuIds) : menuIds;
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  })();
  
  const generatedSlug = slug || name.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "");
  
  try {
    const item = await prisma.stockSupply.create({
      data: {
        name,
        slug: generatedSlug,
        description,
        unit,
        currentStock: currentStock ?? 0,
        reorderLevel,
        isMenuStock: isMenuStock === "true" || isMenuStock === true,
        image,
        costPrice: costPrice ? Number(costPrice) : null,
        ...(sourceSupplyId ? { sourceSupplyId: String(sourceSupplyId) } : {}),
        ...(parsedDeptIds.length > 0 && {
          DepartmentStockSupply: {
            create: parsedDeptIds.map((deptId: string) => ({ departmentId: deptId })),
          },
        }),
        ...(parsedMenuIds.length > 0 && {
          menus: {
            create: parsedMenuIds.map((menuId: string) => ({ menuId })),
          },
        }),
      },
      include: {
        DepartmentStockSupply: { include: { department: true } },
        menus: { include: { menu: { select: { id: true, name: true } } } },
      },
    });
    emitLiveEvent({ type: "stock.created", at: new Date().toISOString() });
    res.status(201).json(serializeStockSupply(item));
  } catch (e: any) {
    if (e.code === "P2002") return res.status(409).json({ error: "Item slug already exists" });
    console.error("Failed to create stock supply:", e);
    return res.status(500).json({ error: "Failed to create stock item" });
  }
});

// PUT /api/stock-supplies/:id - Update item
router.put("/:id", upload.single("image"), async (req, res) => {
  const { id } = req.params;
  const { name, slug, description, unit, currentStock, reorderLevel, isActive, isMenuStock, departmentIds, menuIds, costPrice, sourceSupplyId } = req.body;
  
  if (unit && !VALID_UNITS.includes(unit)) {
    return res.status(400).json({ error: `Invalid unit: ${unit}. Must be one of: ${VALID_UNITS.join(", ")}` });
  }
  
  const existing = await prisma.stockSupply.findUnique({ where: { id } });
  if (!existing) return res.status(404).json({ error: "Item not found" });
  
  let newImage = existing.image;
  
  if (req.file) {
    const uploaded = `/uploads/stock-supplies/${req.file.filename}`;
    if (existing.image) deleteImageFile(existing.image);
    newImage = uploaded;
  }
  
  const parsedDeptIds = (() => {
    if (!departmentIds) return null;
    try {
      const parsed = typeof departmentIds === "string" ? JSON.parse(departmentIds) : departmentIds;
      return Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  })();

  const parsedMenuIds = (() => {
    if (!menuIds) return null;
    try {
      const parsed = typeof menuIds === "string" ? JSON.parse(menuIds) : menuIds;
      return Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  })();

  try {
    const item = await prisma.$transaction(async (tx) => {
      await tx.stockSupply.update({
        where: { id },
        data: {
          ...(name !== undefined && { name }),
          ...(slug !== undefined && { slug }),
          ...(description !== undefined && { description }),
          ...(unit !== undefined && { unit }),
          ...(currentStock !== undefined && { currentStock }),
          ...(reorderLevel !== undefined && { reorderLevel }),
          ...(isActive !== undefined && { isActive }),
          ...(isMenuStock !== undefined && { isMenuStock: isMenuStock === "true" || isMenuStock === true }),
          ...(costPrice !== undefined && { costPrice: costPrice ? Number(costPrice) : null }),
          ...(sourceSupplyId !== undefined && { sourceSupplyId: sourceSupplyId ? String(sourceSupplyId) : null }),
          image: newImage,
          ...(parsedDeptIds !== null && {
            DepartmentStockSupply: {
              deleteMany: {},
              create: parsedDeptIds.map((deptId: string) => ({ departmentId: deptId })),
            },
          }),
        },
        include: {
          DepartmentStockSupply: { include: { department: true } },
          menus: { include: { menu: { select: { id: true, name: true } } } },
        },
      });

      if (parsedMenuIds !== null) {
        await tx.stockSupplyMenu.deleteMany({ where: { stockSupplyId: id } });
        if (parsedMenuIds.length > 0) {
          await tx.stockSupplyMenu.createMany({
            data: parsedMenuIds.map((menuId: string) => ({ stockSupplyId: id, menuId })),
          });
        }
      }

      return tx.stockSupply.findUnique({
        where: { id },
        include: {
          DepartmentStockSupply: { include: { department: true } },
          menus: { include: { menu: { select: { id: true, name: true } } } },
        },
      });
    });

    emitLiveEvent({ type: "stock.updated", at: new Date().toISOString() });
    res.json(serializeStockSupply(item));
  } catch (e: any) {
    if (e.code === "P2025") return res.status(404).json({ error: "Item not found" });
    if (e.code === "P2002") return res.status(409).json({ error: "Item slug already exists" });
    console.error("Failed to update stock supply:", e);
    return res.status(500).json({ error: "Failed to update stock item" });
  }
});

// POST /api/stock-supplies/:id/source-allocation - Allocate sourced stock from a KEYED parent
router.post("/:id/source-allocation", async (req, res) => {
  const { id } = req.params;
  const { amount, reason, userId } = req.body;

  try {
    const parsed = Number(amount);
    if (!Number.isFinite(parsed) || parsed < 0) {
      return res.status(400).json({ error: "amount must be a non-negative number" });
    }

    const child = await prisma.stockSupply.findUnique({
      where: { id },
      include: { sourceSupply: { include: { menus: { select: { menuId: true } } } } },
    });
    if (!child) return res.status(404).json({ error: "Stock supply not found" });
    if (!child.sourceSupplyId || !child.sourceSupply) {
      return res.status(400).json({ error: "This stock item is not sourced from a parent supply", code: "NOT_SOURCED" });
    }
    const parent = child.sourceSupply;
    if (parent.sellingMode !== "KEYED") {
      return res.status(400).json({ error: "Source parent must be a KEYED supply", code: "PARENT_NOT_KEYED" });
    }

    const amountAfter = round2(parsed);
    const amountBefore = round2(Number(child.sourcedStock));
    const delta = round2(amountAfter - amountBefore);
    if (delta === 0) {
      return res.json({ id: child.id, sourcedStock: amountAfter, parentKeyedStock: round2(Number(parent.keyedStock)) });
    }

    const parentBefore = round2(Number(parent.keyedStock));
    if (delta > 0 && delta > parentBefore) {
      return res.status(409).json({
        error: `Cannot allocate more than available eggs. Available: ${parentBefore}, Requested extra: ${delta}`,
        code: "INSUFFICIENT_SOURCE_POOL",
        max: round2(parentBefore + amountBefore),
        available: parentBefore,
      });
    }

    const parentAfter = round2(parentBefore - delta);

    // Get current total cooked for the child to set as baseline
    const totalCookedAgg = await prisma.cookingRecord.aggregate({
      _sum: { quantityCooked: true },
      where: { stockSupplyId: child.id },
    });
    const cookedAtAllocation = round2(Number(totalCookedAgg._sum.quantityCooked ?? 0));

    // Get current total returned for the child to set as baseline
    const totalReturnedAgg = await prisma.stockReturn.aggregate({
      _sum: { quantityReturned: true },
      where: { stockSupplyId: child.id },
    });
    const returnedAtAllocation = round2(Number(totalReturnedAgg._sum.quantityReturned ?? 0));

    const result = await prisma.$transaction(async (tx) => {
      await tx.stockSupply.update({ where: { id: parent.id }, data: { keyedStock: parentAfter, currentStock: parentAfter } });
      const updatedChild = await tx.stockSupply.update({
        where: { id: child.id },
        data: { sourcedStock: amountAfter, currentStock: amountAfter, cookedAtAllocation, returnedAtAllocation },
        include: SUPPLY_INCLUDE,
      });

      await tx.stockAdjustment.create({
        data: {
          stockSupplyId: parent.id,
          userId: userId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId) ? userId : null,
          action: delta > 0 ? "ALLOCATE_TO_SOURCED" : "RETURN_FROM_SOURCED",
          delta: round2(-delta),
          amountBefore: parentBefore,
          amountAfter: parentAfter,
          reason: typeof reason === "string" && reason.trim()
            ? reason.trim()
            : `${delta > 0 ? "Allocated" : "Returned"} ${Math.abs(delta)} to ${child.name}`,
        },
      });

      return updatedChild;
    });

    for (const m of parent.menus) {
      await recomputeMenuStockWithSiblings(prisma, m.menuId);
    }
    const childMenus = await prisma.stockSupplyMenu.findMany({ where: { stockSupplyId: child.id }, select: { menuId: true } });
    for (const m of childMenus) {
      await recomputeMenuStockWithSiblings(prisma, m.menuId);
    }

    emitLiveEvent({ type: "pool.updated", at: new Date().toISOString() });
    emitLiveEvent({ type: "stock.updated", at: new Date().toISOString() });
    res.json({
      item: serializeStockSupply(result),
      sourcedStock: amountAfter,
      parentKeyedStock: parentAfter,
      parentCurrentStock: parentAfter,
      delta,
    });
  } catch (e) {
    console.error("Error allocating sourced stock:", e);
    res.status(500).json({ error: "Failed to allocate sourced stock" });
  }
});

// DELETE /api/stock-supplies/:id - Soft delete (set isActive = false)
router.delete("/:id", async (req, res) => {
  const { id } = req.params;
  try {
    const item = await prisma.stockSupply.findUnique({ where: { id } });
    if (!item) return res.status(404).json({ error: "Item not found" });
    
    if (item.image) deleteImageFile(item.image);
    
    await prisma.stockSupply.update({
      where: { id },
      data: { isActive: false },
    });
    emitLiveEvent({ type: "stock.deleted", at: new Date().toISOString() });
    res.json({ message: "Item deactivated", id });
  } catch (e: any) {
    if (e.code === "P2025") return res.status(404).json({ error: "Item not found" });
    throw e;
  }
});

export default router;
