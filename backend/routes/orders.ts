import { Router } from "express";
import prisma from "../db/db.js";
import { emitLiveEvent } from "../events.js";
import { Prisma, ServiceTime } from "../db/generated/prisma/client.js";
import {
  InsufficientPoolError,
  assertLinesServable,
  consumeForOrderItem,
  consumedPoolsForOrderItem,
  recomputeMenuStockWithSiblings,
  restoreForOrderItem,
  sellableForMenu,
} from "../pools.js";

const router = Router();

// Every `*ById` column is a uuid, so a malformed value would otherwise surface
// as an opaque Prisma P2007 500.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID_RE.test(v);
}

// Build operationDay as UTC midnight of the local calendar date, matching the
// scheduler's dateOnly convention so order attribution aligns with shift dates.
function dateOnly(d: Date): Date {
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
}

// The shift new orders attach to — shared by order creation and the void
// guard so both always agree. A shift still inside its allowed drift window
// AND belonging to the current operation day is the one actually serving, so
// orders attach to IT (the oldest such shift if several), keeping snapshot
// tallies, unpaid scoping and close-gate figures coherent with the window-based
// report attribution. The operation-day bound prevents a stale shift left open
// across days (misconfig / unrestarted drift) from capturing today's orders.
// Once it closes (manually or at its drift deadline), attachment falls back to
// the newest open shift of the current operation day.
// Exported for menu.ts: direct-sale stock top-ups stamp the shift currently
// taking orders, so "Received" in the report matches the shift that sells them.
export async function resolveCurrentShift(): Promise<{
  id: string;
  type: string;
  operationDay: Date;
} | null> {
  const now = new Date();
  const operationDay = dateOnly(now);

  const drifting = await prisma.shift.findMany({
    where: {
      isOpen: true,
      autoClosed: true,
      finalCloseSource: null,
      autoCloseTime: { lte: now },
      operationDay,
    },
    orderBy: { autoOpenTime: "asc" },
    select: { id: true, type: true, operationDay: true, autoCloseTime: true },
  });

  if (drifting.length > 0) {
    const configs = await prisma.shiftConfig.findMany({
      where: { type: { in: drifting.map((s) => s.type) } },
    });
    const policyByType = new Map(configs.map((c) => [c.type, c]));
    for (const candidate of drifting) {
      const cfg = policyByType.get(candidate.type);
      if (cfg?.manual !== true) continue; // auto shifts never sit open in drift
      if (cfg.strictClose) continue; // strict shifts never sit open
      if (cfg.maxDriftMinutes === null || cfg.maxDriftMinutes === undefined) {
        return candidate; // unlimited — in its drift until closed
      }
      if (now.getTime() <= candidate.autoCloseTime.getTime() + cfg.maxDriftMinutes * 60_000) {
        return candidate;
      }
    }
  }

  return (
    (await prisma.shift.findFirst({
      where: { isOpen: true, operationDay },
      orderBy: { createdAt: "desc" },
      select: { id: true, type: true, operationDay: true },
    })) ??
    (await prisma.shift.findFirst({
      where: { isOpen: true },
      orderBy: { createdAt: "desc" },
      select: { id: true, type: true, operationDay: true },
    }))
  );
}

// `Menu.stock` is a mirror maintained by recomputeMenuStock() in pools.ts —
// which knows about both engines and weighted portions. It is deliberately not
// decremented here.

router.get("/count", async (_req, res) => {
  try {
    const count = await prisma.order.count();
    res.json({ count });
  } catch (e) {
    console.error("Error counting orders:", e);
    res.status(500).json({ error: "Failed to count orders" });
  }
});

router.get("/unpaid-count", async (_req, res) => {
  try {
    // Unpaid backlog: orders the customer walked out on, whether or not a
    // customer has since been attached. Deliberately excludes unmarked orders
    // still pending collection on the running shift, so the badge reads 0
    // during quiet service and only rises when money is actually owed.
    const count = await prisma.order.count({
      where: { unpaidAcknowledged: true, isPaid: false, isVoid: false },
    });
    res.json({ count });
  } catch (e) {
    console.error("Error counting unpaid orders:", e);
    res.status(500).json({ error: "Failed to count unpaid orders" });
  }
});

// Pending voids for one waiter on the shift that is currently taking orders.
// A void stays here until it is replaced or its shift ends — the card must not
// be scoped by calendar day (a night shift crosses midnight) and must not fall
// back to "the oldest void" when a plain order is placed.
router.get("/pending-voids", async (req, res) => {
  const { userId } = req.query;
  if (typeof userId !== "string" || !isUuid(userId)) {
    return res.status(400).json({ error: "userId must be a valid user id" });
  }

  try {
    const currentShift = await resolveCurrentShift();
    if (!currentShift) return res.json([]);

    const voids = await prisma.order.findMany({
      where: {
        shiftId: currentShift.id,
        userId,
        isVoid: true,
        replacementOrders: { none: {} },
      },
      include: { OrderItem: true },
      orderBy: { createdAt: "asc" },
    });
    res.json(voids);
  } catch (e) {
    console.error("Error listing pending voids:", e);
    res.status(500).json({ error: "Failed to list pending voids" });
  }
});

router.get("/", async (req, res) => {
  const where: Prisma.OrderWhereInput = {};
  if (req.query.orderNumber !== undefined) {
    const n = Number(req.query.orderNumber);
    if (!Number.isInteger(n) || n < 1) {
      return res.status(400).json({ error: "orderNumber must be a positive integer" });
    }
    where.orderNumber = n;
  }

  // Partial order-number search across the WHOLE table, not just the loaded
  // page. The cashier tabs only hold the newest orders in memory, so an order
  // created before that page is invisible to a client-side filter. "orderNumber"
  // is an Int column, so a contains-match has to be done on its text form.
  if (req.query.search !== undefined) {
    const q = String(req.query.search).trim();
    if (q !== "") {
      if (!/^\d+$/.test(q)) {
        return res.status(400).json({ error: "search must contain digits only" });
      }
      const matches = await prisma.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT id FROM "Order" WHERE CAST("orderNumber" AS TEXT) LIKE ${`%${q}%`} ORDER BY "createdAt" DESC LIMIT 200`
      );
      where.id = { in: matches.map((match) => match.id) };
    }
  }

  // Date filter across the WHOLE table (by shift operation day). The cashier
  // tabs only hold the newest page in memory, so a client-side date filter can
  // never surface orders from an earlier day. "operationDay" is stored as a
  // UTC-midnight @db.Date, so we match it exactly.
  if (req.query.operationDay !== undefined) {
    const day = String(req.query.operationDay).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      return res.status(400).json({ error: "operationDay must be YYYY-MM-DD" });
    }
    const opDay = new Date(`${day}T00:00:00.000Z`);
    const shifts = await prisma.shift.findMany({
      where: { operationDay: opDay },
      select: { id: true },
    });
    const shiftIds = shifts.map((s) => s.id);
    // No shift for that day -> no orders for that day.
    where.shiftId = { in: shiftIds.length > 0 ? shiftIds : ["00000000-0000-0000-0000-000000000000"] };
  }

  // Pagination params: limit (default 100), offset (default 0)
  const limit = Math.min(Number(req.query.limit) || 100, 100);
  const offset = Number(req.query.offset) || 0;

  try {
    const [orders, total] = await Promise.all([
      prisma.order.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: limit,
        skip: offset,
        include: {
          OrderItem: { include: { Starch: true, Vegetable: true } },
          User: { select: { name: true } },
          Customer: { select: { id: true, name: true, phone: true } },
          voidedOrder: { select: { id: true, orderNumber: true } },
        },
      }),
      prisma.order.count({ where }),
    ]);
    res.json({ orders, total });
  } catch (e) {
    console.error("Error listing orders:", e);
    res.status(500).json({ error: "Failed to list orders" });
  }
});

// GET /api/orders/my-dates?userId=UUID&from=YYYY-MM-DD&to=YYYY-MM-DD
// Per-operation-date summary for a specific waiter (aggregated across shifts)
router.get("/my-dates", async (req, res) => {
  const { userId, from, to } = req.query;
  if (!userId || typeof userId !== "string") {
    return res.status(400).json({ error: "userId is required" });
  }

  const where: Prisma.OrderWhereInput = {
    userId,
    isVoid: false,
  };

  if (from) {
    const day = String(from).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      return res.status(400).json({ error: "from must be YYYY-MM-DD" });
    }
    const opDay = new Date(`${day}T00:00:00.000Z`);
    const shifts = await prisma.shift.findMany({
      where: { operationDay: opDay },
      select: { id: true },
    });
    const shiftIds = shifts.map((s) => s.id);
    where.shiftId = { in: shiftIds.length > 0 ? shiftIds : ["00000000-0000-0000-0000-000000000000"] };
  }

  if (to) {
    const day = String(to).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      return res.status(400).json({ error: "to must be YYYY-MM-DD" });
    }
    const opDay = new Date(`${day}T00:00:00.000Z`);
    const endDay = new Date(opDay);
    endDay.setDate(endDay.getDate() + 1);
    const shifts = await prisma.shift.findMany({
      where: { operationDay: { gte: opDay, lt: endDay } },
      select: { id: true },
    });
    const shiftIds = shifts.map((s) => s.id);
    if (where.shiftId && typeof where.shiftId === "object" && "in" in where.shiftId) {
      where.shiftId = { in: [...(where.shiftId.in as string[]), ...shiftIds] };
    } else {
      where.shiftId = { in: shiftIds.length > 0 ? shiftIds : ["00000000-0000-0000-0000-000000000000"] };
    }
  }

  try {
    const orders = await prisma.order.findMany({
      where,
      include: {
        shift: { select: { id: true, type: true, operationDay: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    const byDate = new Map<string, { totalOrders: number; unpaidOrders: number; systemMarkedOrders: number; totalAmount: number; shiftTypes: Set<string> }>();
    for (const order of orders) {
      const date = order.shift?.operationDay?.toISOString().split("T")[0] ?? "unknown";
      const shiftType = order.shift?.type ?? "unknown";
      const entry = byDate.get(date) ?? { totalOrders: 0, unpaidOrders: 0, systemMarkedOrders: 0, totalAmount: 0, shiftTypes: new Set() };
      entry.totalOrders += 1;
      entry.totalAmount += Number(order.totalPrice);
      if (!order.isPaid && !order.unpaidAcknowledged) entry.unpaidOrders += 1;
      if (order.unpaidAcknowledged && !order.customerId) entry.systemMarkedOrders += 1;
      entry.shiftTypes.add(shiftType);
      byDate.set(date, entry);
    }

    const result = Array.from(byDate.entries())
      .map(([date, data]) => ({
        date,
        shiftType: Array.from(data.shiftTypes).join("/"),
        totalOrders: data.totalOrders,
        unpaidOrders: data.unpaidOrders,
        systemMarkedOrders: data.systemMarkedOrders,
        totalAmount: Math.round(data.totalAmount * 100) / 100,
      }))
      .sort((a, b) => b.date.localeCompare(a.date));

    res.json(result);
  } catch (e) {
    console.error("Error listing my dates:", e);
    res.status(500).json({ error: "Failed to list my dates" });
  }
});

// GET /api/orders/my-voided-dates?userId=UUID&from=YYYY-MM-DD&to=YYYY-MM-DD
// Per-operation-date voided summary for a specific waiter
router.get("/my-voided-dates", async (req, res) => {
  const { userId, from, to } = req.query;
  if (!userId || typeof userId !== "string") {
    return res.status(400).json({ error: "userId is required" });
  }

  const where: Prisma.OrderWhereInput = {
    userId,
    isVoid: true,
  };

  if (from) {
    const day = String(from).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      return res.status(400).json({ error: "from must be YYYY-MM-DD" });
    }
    const opDay = new Date(`${day}T00:00:00.000Z`);
    const shifts = await prisma.shift.findMany({
      where: { operationDay: opDay },
      select: { id: true },
    });
    const shiftIds = shifts.map((s) => s.id);
    where.shiftId = { in: shiftIds.length > 0 ? shiftIds : ["00000000-0000-0000-0000-000000000000"] };
  }

  if (to) {
    const day = String(to).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      return res.status(400).json({ error: "to must be YYYY-MM-DD" });
    }
    const opDay = new Date(`${day}T00:00:00.000Z`);
    const endDay = new Date(opDay);
    endDay.setDate(endDay.getDate() + 1);
    const shifts = await prisma.shift.findMany({
      where: { operationDay: { gte: opDay, lt: endDay } },
      select: { id: true },
    });
    const shiftIds = shifts.map((s) => s.id);
    if (where.shiftId && typeof where.shiftId === "object" && "in" in where.shiftId) {
      where.shiftId = { in: [...(where.shiftId.in as string[]), ...shiftIds] };
    } else {
      where.shiftId = { in: shiftIds.length > 0 ? shiftIds : ["00000000-0000-0000-0000-000000000000"] };
    }
  }

  try {
    const orders = await prisma.order.findMany({
      where,
      include: {
        shift: { select: { id: true, type: true, operationDay: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    const byDate = new Map<string, { voidedOrders: number; totalAmount: number; shiftTypes: Set<string> }>();
    for (const order of orders) {
      const date = order.shift?.operationDay?.toISOString().split("T")[0] ?? "unknown";
      const shiftType = order.shift?.type ?? "unknown";
      const entry = byDate.get(date) ?? { voidedOrders: 0, totalAmount: 0, shiftTypes: new Set() };
      entry.voidedOrders += 1;
      entry.totalAmount += Number(order.totalPrice);
      entry.shiftTypes.add(shiftType);
      byDate.set(date, entry);
    }

    const result = Array.from(byDate.entries())
      .map(([date, data]) => ({
        date,
        shiftType: Array.from(data.shiftTypes).join("/"),
        voidedOrders: data.voidedOrders,
        totalAmount: Math.round(data.totalAmount * 100) / 100,
      }))
      .sort((a, b) => b.date.localeCompare(a.date));

    res.json(result);
  } catch (e) {
    console.error("Error listing my voided dates:", e);
    res.status(500).json({ error: "Failed to list my voided dates" });
  }
});

// GET /api/orders/my-detail?userId=UUID&operationDay=YYYY-MM-DD
// Detailed orders for a specific date (all shifts)
router.get("/my-detail", async (req, res) => {
  const { userId, operationDay } = req.query;
  if (!userId || typeof userId !== "string") {
    return res.status(400).json({ error: "userId is required" });
  }
  if (!operationDay || typeof operationDay !== "string") {
    return res.status(400).json({ error: "operationDay is required" });
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(operationDay)) {
    return res.status(400).json({ error: "operationDay must be YYYY-MM-DD" });
  }

  try {
    const opDay = new Date(`${operationDay}T00:00:00.000Z`);
    const endDay = new Date(opDay);
    endDay.setDate(endDay.getDate() + 1);

    const shifts = await prisma.shift.findMany({
      where: { operationDay: { gte: opDay, lt: endDay } },
      select: { id: true, type: true },
    });
    const shiftIds = shifts.map((s) => s.id);

    if (shiftIds.length === 0) {
      return res.json({ orders: [], voidedOrders: [], summary: { totalAmount: 0, unpaidAmount: 0, position: 0 } });
    }

    const where: Prisma.OrderWhereInput = {
      userId,
      shiftId: { in: shiftIds },
    };

    const [orders, voidedOrders] = await Promise.all([
      prisma.order.findMany({
        where: { ...where, isVoid: false },
        include: {
          OrderItem: { include: { Starch: true, Vegetable: true, Portion: true } },
          Customer: { select: { id: true, name: true, phone: true } },
          shift: { select: { id: true, type: true } },
        },
        orderBy: { createdAt: "desc" },
      }),
      prisma.order.findMany({
        where: { ...where, isVoid: true },
        include: {
          shift: { select: { id: true, type: true } },
        },
        orderBy: { createdAt: "desc" },
      }),
    ]);

    const totalAmount = orders.reduce((sum, o) => sum + Number(o.totalPrice), 0);
    const unpaidAmount = orders.filter((o) => !o.isPaid).reduce((sum, o) => sum + Number(o.totalPrice), 0);

    // Position: rank among all waiters for this date by totalAmount
    const allWaiterTotals = await prisma.order.groupBy({
      by: ["userId"],
      where: {
        shiftId: { in: shiftIds },
        isVoid: false,
      },
      _sum: { totalPrice: true },
    });
    const sorted = allWaiterTotals
      .map((w) => ({ userId: w.userId, total: Number(w._sum.totalPrice ?? 0) }))
      .sort((a, b) => b.total - a.total);
    const position = sorted.findIndex((w) => w.userId === userId) + 1;

    res.json({
      orders,
      voidedOrders,
      summary: {
        totalAmount: Math.round(totalAmount * 100) / 100,
        unpaidAmount: Math.round(unpaidAmount * 100) / 100,
        position: position > 0 ? position : 0,
      },
    });
  } catch (e) {
    console.error("Error getting my detail:", e);
    res.status(500).json({ error: "Failed to get my detail" });
  }
});

router.post("/", async (req, res) => {
  const { userId, items, mealType, voidedOrderId } = req.body;

  if (!userId || !items?.length || !mealType) {
    return res.status(400).json({ error: "userId, items, and mealType are required" });
  }

  if (!Object.values(ServiceTime).includes(mealType)) {
    return res.status(400).json({ error: `Invalid mealType. Must be one of: ${Object.values(ServiceTime).join(", ")}` });
  }

  // Portion is part of the line's identity: one dish ordered as 1pc and as 2pc
// is two different lines (they cost different amounts of pool), matching the
// OrderItem unique index.
const lineKey = (item: {
    menuId: string;
    starchId?: string | null;
    vegetableId?: string | null;
    portionId?: string | null;
  }) => `${item.menuId}|${item.starchId ?? ""}|${item.vegetableId ?? ""}|${item.portionId ?? ""}`;
  const merged = new Map<string, (typeof items)[number]>();
  for (const item of items) {
    const key = lineKey(item);
    const existing = merged.get(key);
    if (existing) {
      existing.qty += item.qty;
    } else {
      merged.set(key, { ...item });
    }
  }
  const lines = [...merged.values()];

  const shippingPrice = 0;
  const taxPrice = 0;

  // Every order must link to an open shift (no orphaned orders) and is
  // attributed to the shift actually serving at placement time — a shift
  // inside its allowed drift window wins over the newest open shift (see
  // resolveCurrentShift), so attachment matches the report's window
  // attribution. Fall back to the newest open shift of the current operation
  // day once nothing is drifting.
  const currentShift = await resolveCurrentShift();
  if (!currentShift) {
    return res.status(400).json({ error: "No active shift. The system cannot take orders without an active shift. Please contact the manager." });
  }

  try {
    // Optional replacement link: new order replaces an existing VOIDED order.
    // A void can be replaced once, by the waiter who placed it, on the shift
    // that is still serving. These checks keep the card, the report and the
    // receipt from disagreeing (and the unique index backs them up).
    let replacementOf: { id: string } | null = null;
    if (voidedOrderId) {
      if (!isUuid(voidedOrderId)) {
        return res.status(400).json({ error: "voidedOrderId must be a valid order id" });
      }
      const voided = await prisma.order.findFirst({
        where: { id: voidedOrderId, isVoid: true },
        select: {
          id: true,
          userId: true,
          shiftId: true,
          isPaid: true,
          replacementOrders: { select: { id: true }, take: 1 },
        },
      });
      if (!voided) {
        return res.status(400).json({ error: "voidedOrderId must reference an existing voided order" });
      }
      if (voided.isPaid) {
        return res.status(400).json({ error: "Paid orders cannot be replaced" });
      }
      if (voided.userId !== userId) {
        return res.status(403).json({ error: "Only the waiter who placed the voided order can replace it" });
      }
      if (voided.shiftId !== currentShift.id) {
        return res.status(400).json({ error: "Cannot replace a voided order from a different shift" });
      }
      if (voided.replacementOrders.length > 0) {
        return res.status(409).json({ error: "This voided order already has a replacement" });
      }
      replacementOf = { id: voided.id };
    }

    const order = await prisma.$transaction(async (tx) => {
      let itemsPrice = 0;
      const resolvedAccompaniments: { starchId: string | null; vegetableId: string | null; portionId: string | null }[] = [];
      // Resolved unit price per line (portion-aware), persisted on the OrderItem
      // so the stored line price matches the order total exactly.
      const lineUnitPrices: number[] = [];
      for (const item of lines) {
        const [starchRow, vegetableRow, portion] = await Promise.all([
          item.starchId
            ? tx.menuAccompaniment.findUnique({
                where: { id: item.starchId },
                select: { price: true, category: true, linkedMenuId: true },
              })
            : Promise.resolve(null),
          item.vegetableId
            ? tx.menuAccompaniment.findUnique({
                where: { id: item.vegetableId },
                select: { price: true, category: true, linkedMenuId: true },
              })
            : Promise.resolve(null),
          item.portionId
            ? tx.menuAccompaniment.findUnique({
                where: { id: item.portionId },
                select: { price: true, category: true },
              })
            : Promise.resolve(null),
        ]);
        // A dish must never carry itself as an accompaniment. A side whose
        // `linkedMenuId` points back at this dish shares its pool, so counting it
        // here would double both the stored price and the plate movement. A side
        // of the wrong category is likewise rejected. `linkedMenuId` is used ONLY
        // to identify the side — never as part of the price itself.
        const starch =
          starchRow && starchRow.category === "STARCH" && starchRow.linkedMenuId !== item.menuId
            ? starchRow
            : null;
        const vegetable =
          vegetableRow && vegetableRow.category === "VEGETABLE" && vegetableRow.linkedMenuId !== item.menuId
            ? vegetableRow
            : null;
        // A portion prices the serving (2 eggs is not "1 egg plus 1"), so its
        // price replaces the dish price rather than adding to it.
        // Prefer the DB price for a portion; otherwise trust the client's dish
        // price. `basePrice` is what the order total below is built from, and it
        // is ALSO what gets persisted on the line (see orderItem.create), so the
        // stored line price and the order total can never disagree.
        const basePrice = portion?.category === "PORTION" ? Number(portion.price ?? 0) : Number(item.price);
        itemsPrice += (basePrice + Number(starch?.price ?? 0) + Number(vegetable?.price ?? 0)) * item.qty;
        lineUnitPrices.push(basePrice);
        resolvedAccompaniments.push({
          starchId: starch ? item.starchId ?? null : null,
          vegetableId: vegetable ? item.vegetableId ?? null : null,
          portionId: portion?.category === "PORTION" ? item.portionId ?? null : null,
        });
      }
      const totalPrice = itemsPrice + shippingPrice + taxPrice;

      // Fail the whole order before writing anything, so the waiter is told
      // about every shortfall at once and a rejection leaves no partial state.
      await assertLinesServable(
        tx,
        lines.map((item, i) => ({
          menuId: item.menuId,
          name: item.name,
          qty: item.qty,
          portionId: resolvedAccompaniments[i]?.portionId ?? null,
          starchId: resolvedAccompaniments[i]?.starchId ?? null,
          vegetableId: resolvedAccompaniments[i]?.vegetableId ?? null,
        })),
      );

      const created = await tx.order.create({
        data: {
          userId,
          shippingAddress: {},
          paymentMethod: "unpaid",
          itemsPrice,
          shippingPrice,
          taxPrice,
          totalPrice,
          mealType,
          ...(replacementOf ? { voidedOrderId: replacementOf.id } : {}),
          shiftId: currentShift.id,
        },
      });

      for (let i = 0; i < lines.length; i++) {
        const item = lines[i];
        const orderItem = await tx.orderItem.create({
          data: {
            orderId: created.id,
            menuId: item.menuId,
            qty: item.qty,
            price: lineUnitPrices[i] ?? item.price,
            name: item.name,
            slug: item.slug,
            image: item.image,
            starchId: resolvedAccompaniments[i]?.starchId ?? null,
            vegetableId: resolvedAccompaniments[i]?.vegetableId ?? null,
            portionId: resolvedAccompaniments[i]?.portionId ?? null,
          },
        });

        // Every pool this line draws from: its own dish plus any linked
        // accompaniment it carries (1 plate per selected side). Aggregated per
        // menu so a side sharing its dish's pool is charged to one entry.
        const consumedPools = await consumedPoolsForOrderItem(tx, {
          menuId: item.menuId,
          qty: item.qty,
          portionId: resolvedAccompaniments[i]?.portionId ?? null,
          starchId: resolvedAccompaniments[i]?.starchId ?? null,
          vegetableId: resolvedAccompaniments[i]?.vegetableId ?? null,
        });

        for (const pool of consumedPools) {
          // Opening balance for the shift snapshot, taken before this sale.
          const sellableBefore = await sellableForMenu(tx, pool.menuId);
          // Charge the weighted cost and drain FIFO across both engines. A linked
          // accompaniment is always one plate off the linked dish's pool.
          await consumeForOrderItem(tx, orderItem.id, pool.menuId, pool.plates);

          // Track plates sold on the shift snapshot (openingPlates falls back to
          // pre-sale stock when the item has no snapshot — e.g. added mid-shift).
          if (currentShift) {
            // Freeze the engine alongside the figures so reports can tell a
            // shared pool from a split without re-deriving it later. Direct-sale
            // items are their own ledger — never a shared mirror — so they are
            // stamped ALLOCATED regardless of any dormant supply link.
            const [supply, directRow] = await Promise.all([
              tx.stockSupplyMenu.findFirst({
                where: { menuId: pool.menuId },
                select: { stockSupply: { select: { sellingMode: true } } },
              }),
              tx.menu.findUnique({
                where: { id: pool.menuId },
                select: { requiresCooking: true },
              }),
            ]);
            const sellingMode =
              directRow?.requiresCooking === false
                ? ("ALLOCATED" as const)
                : (supply?.stockSupply.sellingMode ?? "ALLOCATED");
            await tx.shiftSnapshot.upsert({
              where: { shiftId_menuId: { shiftId: currentShift.id, menuId: pool.menuId } },
              create: {
                shiftId: currentShift.id,
                menuId: pool.menuId,
                openingPlates: sellableBefore,
                platesSold: pool.plates,
                sellingMode,
              },
              update: { platesSold: { increment: pool.plates } },
            });
          }
          // Align Menu.stock with pool truth after order creation
          await recomputeMenuStockWithSiblings(tx, pool.menuId);
        }
      }

      return tx.order.findUnique({
        where: { id: created.id },
        include: {
          OrderItem: true,
          voidedOrder: { select: { id: true, orderNumber: true } },
        },
      });
    });

    emitLiveEvent({
      type: "order.created",
      orderId: order?.id,
      shiftId: order?.shiftId ?? currentShift.id,
      at: new Date().toISOString(),
    });
    res.status(201).json(order);
  } catch (e: unknown) {
    if ((e as { code?: string })?.code === "P2025") {
      return res.status(404).json({ error: "Menu item not found" });
    }
    // Two replacements raced for the same void: the unique index rejects the
    // loser. Report it as a conflict rather than a server fault.
    if ((e as { code?: string })?.code === "P2002") {
      return res.status(409).json({ error: "This voided order already has a replacement" });
    }
    // A stock rejection is the waiter's problem to fix, not a server fault:
    // report it as 409 with per-line numbers so the cart can be adjusted in
    // place instead of the page reloading.
    if (e instanceof InsufficientPoolError) {
      return res.status(409).json({
        error: e.message,
        code: "INSUFFICIENT_STOCK",
        shortfalls: e.shortfalls,
      });
    }
    console.error("Error creating order:", e);
    res.status(500).json({ error: "Failed to create order" });
  }
});

// Update payment method and mark as paid
router.patch("/:id/payment", async (req, res) => {
  const { id } = req.params;
  const { paymentMethod, paymentType, batchId, mpesaAmount, cashAmount } = req.body;

  if (!paymentMethod || !["cash", "mpesa", "mpesa-cash-partial"].includes(paymentMethod)) {
    return res.status(400).json({ error: "paymentMethod must be 'cash', 'mpesa' or 'mpesa-cash-partial'" });
  }

  if (paymentType && !["SINGLE", "BATCH"].includes(paymentType)) {
    return res.status(400).json({ error: "paymentType must be 'SINGLE' or 'BATCH'" });
  }

  // A partial payment must carry the cashier-keyed portions; they are
  // checked against the order total (in cents) after the order is fetched.
  const isPartial = paymentMethod === "mpesa-cash-partial";
  if (isPartial) {
    if (typeof mpesaAmount !== "number" || typeof cashAmount !== "number") {
      return res.status(400).json({ error: "mpesaAmount and cashAmount are required for mpesa-cash-partial payments" });
    }
    if (!Number.isFinite(mpesaAmount) || !Number.isFinite(cashAmount) || mpesaAmount < 0 || cashAmount < 0) {
      return res.status(400).json({ error: "mpesaAmount and cashAmount must be non-negative numbers" });
    }
  }

  try {
    const order = await prisma.order.findUnique({ where: { id } });

    if (!order) {
      return res.status(404).json({ error: "Order not found" });
    }

    if (order.isPaid) {
      return res.status(400).json({ error: "Order is already paid" });
    }

    if (order.isVoid) {
      return res.status(400).json({ error: "Voided orders cannot be paid" });
    }

    if (isPartial) {
      const keyedCents = Math.round((mpesaAmount + cashAmount) * 100);
      const totalCents = Math.round(Number(order.totalPrice) * 100);
      if (keyedCents !== totalCents) {
        return res.status(400).json({ error: "mpesaAmount plus cashAmount must equal the order total" });
      }
    }

    const updated = await prisma.order.update({
      where: { id },
      data: {
        paymentMethod,
        isPaid: true,
        paidAt: new Date(),
        ...(paymentType ? { paymentType } : {}),
        ...(batchId ? { batchId } : {}),
        // Partial payments persist the keyed portions; pure methods clear any
        // stale split left by a previous partial (mark-unpaid → re-pay cycle).
        ...(isPartial ? { mpesaAmount, cashAmount } : { mpesaAmount: null, cashAmount: null }),
      },
    });

    emitLiveEvent({
      type: "order.paid",
      orderId: updated.id,
      shiftId: updated.shiftId ?? undefined,
      at: new Date().toISOString(),
    });
    res.json(updated);
  } catch (e) {
    console.error("Error updating payment:", e);
    res.status(500).json({ error: "Failed to update payment" });
  }
});

// Mark an order as acknowledged-unpaid (manager confirmation; NOT a void).
// Once marked, it no longer blocks the shift from closing and is reported in
// the shift's payment summary as an unpaid tracked order.
router.post("/:id/unpaid-ack", async (req, res) => {
  const { id } = req.params;
  const { acknowledgedById, customerId } = req.body;

  if (!acknowledgedById) {
    return res.status(400).json({ error: "acknowledgedById is required" });
  }
  if (!isUuid(acknowledgedById)) {
    return res.status(400).json({ error: "acknowledgedById must be a valid user id" });
  }

  try {
    const order = await prisma.order.findUnique({ where: { id } });
    if (!order) return res.status(404).json({ error: "Order not found" });
    if (order.isPaid) {
      return res.status(400).json({ error: "Only unpaid orders can be marked as unpaid" });
    }
    if (order.isVoid) {
      return res.status(400).json({ error: "Voided orders cannot be marked as unpaid" });
    }

    const updateData: {
      unpaidAcknowledged: boolean
      unpaidAcknowledgedById: string
      unpaidAcknowledgedAt: Date
      customerId?: string
      customerAssignedById?: string
      customerAssignedAt?: Date
    } = {
      unpaidAcknowledged: true,
      unpaidAcknowledgedById: acknowledgedById,
      unpaidAcknowledgedAt: new Date(),
    };
    if (customerId) {
      const customerExists = await prisma.customer.findUnique({ where: { id: customerId } });
      if (!customerExists) {
        return res.status(404).json({ error: "Customer not found" });
      }
      updateData.customerId = customerId;
      updateData.customerAssignedById = acknowledgedById;
      updateData.customerAssignedAt = new Date();
    }
    const updated = await prisma.order.update({
      where: { id },
      data: updateData,
    });
    emitLiveEvent({
      type: "order.unpaid-ack",
      orderId: updated.id,
      shiftId: updated.shiftId ?? undefined,
      at: new Date().toISOString(),
    });
    res.json(updated);
  } catch (e) {
    console.error("Error acknowledging unpaid order:", e);
    res.status(500).json({ error: "Failed to acknowledge unpaid order" });
  }
});

// Undo an unpaid acknowledgement (reopens the close-block if currently closing)
router.post("/:id/unpaid-ack-undo", async (req, res) => {
  const { id } = req.params;

  try {
    const order = await prisma.order.findUnique({ where: { id } });
    if (!order) return res.status(404).json({ error: "Order not found" });
    if (!order.unpaidAcknowledged) {
      return res.status(400).json({ error: "Order is not marked as unpaid" });
    }

    const updated = await prisma.order.update({
      where: { id },
      data: {
        unpaidAcknowledged: false,
        unpaidAcknowledgedById: null,
        unpaidAcknowledgedAt: null,
        customerId: null,
        customerAssignedById: null,
        customerAssignedAt: null,
      },
    });
    emitLiveEvent({
      type: "order.unpaid-ack-undo",
      orderId: updated.id,
      shiftId: updated.shiftId ?? undefined,
      at: new Date().toISOString(),
    });
    res.json(updated);
  } catch (e) {
    console.error("Error undoing unpaid acknowledgement:", e);
    res.status(500).json({ error: "Failed to undo unpaid acknowledgement" });
  }
});

router.post("/:id/assign-customer", async (req, res) => {
  const { id } = req.params;
  const { customerId, assignedById } = req.body;

  if (!customerId) return res.status(400).json({ error: "customerId is required" });
  if (!assignedById) return res.status(400).json({ error: "assignedById is required" });
  if (!isUuid(customerId) || !isUuid(assignedById)) {
    return res.status(400).json({ error: "customerId and assignedById must be valid ids" });
  }

  try {
    const order = await prisma.order.findUnique({ where: { id } });
    if (!order) return res.status(404).json({ error: "Order not found" });
    if (order.isPaid) return res.status(400).json({ error: "Only unpaid orders can be assigned a customer" });
    if (order.isVoid) return res.status(400).json({ error: "Voided orders cannot be assigned a customer" });
    if (!order.unpaidAcknowledged) return res.status(400).json({ error: "Only orders marked as unpaid can be assigned a customer" });

    const customerExists = await prisma.customer.findUnique({ where: { id: customerId } });
    if (!customerExists) return res.status(404).json({ error: "Customer not found" });

    const updated = await prisma.order.update({
      where: { id },
      data: {
        customerId,
        customerAssignedById: assignedById,
        customerAssignedAt: new Date(),
      },
    });
    emitLiveEvent({ type: "order.customer-assigned", orderId: updated.id, shiftId: updated.shiftId ?? undefined, at: new Date().toISOString() });
    res.json(updated);
  } catch (e) {
    console.error("Error assigning customer:", e);
    res.status(500).json({ error: "Failed to assign customer" });
  }
});

router.post("/:id/unassign-customer", async (req, res) => {
  const { id } = req.params;
  try {
    const order = await prisma.order.findUnique({ where: { id } });
    if (!order) return res.status(404).json({ error: "Order not found" });
    if (order.isPaid) return res.status(400).json({ error: "Paid orders cannot be unassigned" });

    const updated = await prisma.order.update({
      where: { id },
      data: {
        customerId: null,
        customerAssignedById: null,
        customerAssignedAt: null,
      },
    });
    emitLiveEvent({ type: "order.customer-unassigned", orderId: updated.id, shiftId: updated.shiftId ?? undefined, at: new Date().toISOString() });
    res.json(updated);
  } catch (e) {
    console.error("Error unassigning customer:", e);
    res.status(500).json({ error: "Failed to unassign customer" });
  }
});

// Past-shift void bypass.
//
// A manager or admin working the Customer Outstanding Debts journey can see a
// waiter's system-marked orders for a shift that has already closed. Voiding
// one is legitimate there: the manager has the full order list in front of
// them and the reason is visible, which is exactly the visibility the normal
// "cannot void an order from a different shift" guard is protecting.
//
// The bypass is deliberately narrow:
//   - the client must explicitly ask for it (`allowPastShift`), so it only
//     applies inside that journey;
//   - the requester must hold the admin or manager role;
//   - the order must be system-marked (no customer attached) — customer
//     orders keep the normal rule;
//   - the order must have been placed inside its shift's operation window,
//     and that window must have passed by now. A shift that is still open
//     (or whose window has not elapsed) always follows the normal rule.
async function canVoidPastShift(args: {
  order: { shiftId: string | null; customerId: string | null; createdAt: Date };
  voidedById: string;
  allowPastShift: unknown;
}): Promise<boolean> {
  const { order, voidedById, allowPastShift } = args;
  if (allowPastShift !== true) return false;
  if (!order.shiftId) return false;
  if (order.customerId) return false;

  const user = await prisma.user.findUnique({
    where: { id: voidedById },
    select: { role: true, roles: true },
  });
  if (!user) return false;
  const roles = user.roles.length > 0 ? user.roles : [user.role];
  if (!roles.includes("admin") && !roles.includes("manager")) return false;

  const shift = await prisma.shift.findUnique({
    where: { id: order.shiftId },
    select: { autoOpenTime: true, autoCloseTime: true, isOpen: true },
  });
  if (!shift) return false;
  if (shift.isOpen) return false;

  const openedAt = new Date(shift.autoOpenTime).getTime();
  const closedAt = new Date(shift.autoCloseTime).getTime();
  const createdAt = new Date(order.createdAt).getTime();
  if (createdAt < openedAt || createdAt > closedAt) return false;
  if (Date.now() <= closedAt) return false;

  return true;
}

// Void an order
router.post("/:id/void", async (req, res) => {
  const { id } = req.params;
  const { voidedById, reason, allowPastShift } = req.body;

  if (!voidedById) {
    return res.status(400).json({ error: "voidedById is required" });
  }

  try {
    const order = await prisma.order.findUnique({
      where: { id },
      include: { OrderItem: true },
    });

    if (!order) {
      return res.status(404).json({ error: "Order not found" });
    }

    if (order.isVoid) {
      return res.status(400).json({ error: "Order is already voided" });
    }

    if (order.isPaid) {
      return res.status(400).json({ error: "Paid orders cannot be voided" });
    }

    // Check if order belongs to the shift currently taking orders — same
    // resolution as order creation (drift-window aware), so an order placed
    // on a drifting shift can still be voided while it serves.
    const currentShift = await resolveCurrentShift();

    if (currentShift && order.shiftId && order.shiftId !== currentShift.id) {
      const pastShiftAllowed = await canVoidPastShift({
        order,
        voidedById,
        allowPastShift,
      });
      if (!pastShiftAllowed) {
        return res.status(400).json({ error: "Cannot void order from a different shift" });
      }
    }
    // Block void of a shiftless (orphaned) order when a current shift is open
    if (currentShift && !order.shiftId) {
      return res.status(400).json({ error: "Cannot void an unshifted order while a shift is open" });
    }

    const now = new Date();

    // Void order and restore plates
    const voidedOrder = await prisma.$transaction(async (tx) => {
      for (const item of order.OrderItem) {
        // Every pool this line drew from at placement: its own dish plus any
        // linked accompaniment it carried. Restore must mirror that exactly.
        const consumedPools = await consumedPoolsForOrderItem(tx, {
          menuId: item.menuId,
          qty: item.qty,
          portionId: item.portionId,
          starchId: item.starchId,
          vegetableId: item.vegetableId,
        });

        // Undo the cooked allocation ledger once (split remainders + shared
        // rows). This covers the main dish and every cooked linked side.
        await restoreForOrderItem(tx, item.id);

        for (const pool of consumedPools) {
          const menu = await tx.menu.findUnique({
            where: { id: pool.menuId },
            select: { requiresCooking: true },
          });
          if (!menu) {
            console.warn(
              `Menu item ${pool.menuId} not found during void; stock restoration skipped for this item`,
            );
            continue;
          }

          // Direct-sale lines have NO allocation rows (their consumption went
          // straight into the keyed Menu.stock ledger), so the ledger read above
          // would report 0 and restore nothing. Restore from the line's own
          // plates — the exact inverse of what consumeForOrderItem charged.
          if (menu.requiresCooking === false) {
            await tx.menu.update({
              where: { id: pool.menuId },
              data: { stock: { increment: pool.plates } },
            });
          } else {
            // KEYED lines also write NO allocation rows (their consumption went
            // straight into the supply's keyedStock ledger). Restore the same
            // weighted amount the line charged back onto its keyed supply.
            const keyedLinks = await tx.stockSupplyMenu.findMany({
              where: {
                menuId: pool.menuId,
                excludedFromSharedPool: false,
                stockSupply: { sellingMode: "KEYED" },
              },
              select: { stockSupplyId: true },
            });
            if (keyedLinks.length > 0) {
              await tx.stockSupply.update({
                where: { id: keyedLinks[0].stockSupplyId },
                data: { keyedStock: { increment: pool.plates } },
              });
            }
          }

          // Restore from the allocation ledger rather than nudging Menu.stock:
          // split plates go back to the exact splits they came from, and a shared
          // pool recovers by the allocation row simply being removed. `Menu.stock`
          // is then re-derived, so it can never drift from the pool.
          await recomputeMenuStockWithSiblings(tx, pool.menuId);

          // Update shift snapshot if exists — pull the same plates this line
          // contributed to that pool back off the running sold total.
          if (order.shiftId) {
            const snapshot = await tx.shiftSnapshot.findUnique({
              where: { shiftId_menuId: { shiftId: order.shiftId, menuId: pool.menuId } },
            });
            if (snapshot) {
              await tx.shiftSnapshot.update({
                where: { id: snapshot.id },
                data: {
                  platesSold: Math.max(0, Number(snapshot.platesSold) - pool.plates),
                },
              });
            }
          }
        }
      }

      // Mark order as voided
      return tx.order.update({
        where: { id },
        data: {
          isVoid: true,
          voidReason: reason,
          voidedAt: now,
          voidedById,
        },
        include: { OrderItem: true },
      });
    });

    emitLiveEvent({
      type: "order.voided",
      orderId: voidedOrder.id,
      shiftId: voidedOrder.shiftId ?? undefined,
      at: new Date().toISOString(),
    });
    res.json(voidedOrder);
  } catch (e) {
    console.error("Error voiding order:", e);
    res.status(500).json({ error: "Failed to void order" });
  }
});

export default router;
