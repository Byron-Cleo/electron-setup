import { round2 } from "./pools.js";

export type SalesNumeric = number | string | { toString(): string };

interface SalesAddOnRef {
  name: string;
  price: SalesNumeric | null;
  category: string;
  linkedMenuId?: string | null;
}

interface SalesOrderItem {
  menuId: string;
  name: string;
  qty: number;
  price: SalesNumeric;
  portionId: string | null;
  Portion: { name: string; category: string } | null;
  Starch: SalesAddOnRef | null;
  Vegetable: SalesAddOnRef | null;
}

interface SalesOrder {
  isVoid: boolean;
  isPaid: boolean;
  mealType: string;
  createdAt: Date | string;
  OrderItem: SalesOrderItem[];
}

export interface SalesMenuRef {
  id: string;
  name: string;
  category: string;
  price: SalesNumeric;
  stock: SalesNumeric;
  isAvailable: boolean;
  mealTypes: string[];
}

export interface ShiftSalesByDishAddOn {
  name: string;
  qty: number;
  amount: number;
}

export interface ShiftSalesByDishRow {
  key: string;
  menuId: string;
  name: string;
  portionId: string | null;
  portionName: string | null;
  unitPrice: number;
  quantity: number;
  addOns: ShiftSalesByDishAddOn[];
  addOnsTotal: number;
  paid: number;
  outstanding: number;
  total: number;
  remaining: number | null;
}

export interface ShiftSalesByDishTotals {
  quantity: number;
  paid: number;
  outstanding: number;
  total: number;
}

export interface ShiftSalesByDishPeriod {
  mealType: string;
  rows: ShiftSalesByDishRow[];
  totals: ShiftSalesByDishTotals;
}

export interface ShiftSalesByDish {
  periods: ShiftSalesByDishPeriod[];
  totals: ShiftSalesByDishTotals;
  reconciliation: {
    paid: number;
    outstanding: number;
    total: number;
    cash: number;
    mpesa: number;
    collected: number;
    difference: number;
  };
}

const MEAL_PERIOD_ORDER = ["BREAKFAST", "LUNCH", "DINNER", "PACKAGE", "BEVERAGE"];

const NAIROBI_OFFSET_MS = 3 * 60 * 60 * 1000;

function emptyTotals(): ShiftSalesByDishTotals {
  return { quantity: 0, paid: 0, outstanding: 0, total: 0 };
}

function addTotals(target: ShiftSalesByDishTotals, row: ShiftSalesByDishRow): void {
  target.quantity += row.quantity;
  target.paid = round2(target.paid + row.paid);
  target.outstanding = round2(target.outstanding + row.outstanding);
  target.total = round2(target.total + row.total);
}

function periodRank(mealType: string): number {
  const index = MEAL_PERIOD_ORDER.indexOf(mealType.toUpperCase());
  return index === -1 ? MEAL_PERIOD_ORDER.length : index;
}

function isPackageMenu(menu: SalesMenuRef | undefined): boolean {
  return !!menu && menu.category.trim().toLowerCase() === "package";
}

function isBeverageMenu(menu: SalesMenuRef | undefined): boolean {
  return !!menu && menu.mealTypes.some((mealType) => mealType.toUpperCase() === "BEVERAGE");
}

function nairobiMinutes(value: Date | string): number {
  const date = value instanceof Date ? value : new Date(value);
  const shifted = new Date(date.getTime() + NAIROBI_OFFSET_MS);
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
}

function mealPeriodFromTime(value: Date | string): string {
  const minutes = nairobiMinutes(value);
  if (minutes >= 5 * 60 + 30 && minutes < 12 * 60) return "BREAKFAST";
  if (minutes >= 12 * 60 && minutes < 17 * 60 + 30) return "LUNCH";
  return "DINNER";
}

function mealPeriodForOrder(order: SalesOrder): string {
  const mealType = order.mealType.toUpperCase();
  if (mealType === "PACKAGE" || mealType === "BEVERAGE") {
    return mealPeriodFromTime(order.createdAt);
  }
  return mealType;
}

/**
 * Build the per-dish sales table from the same non-void orders the shift
 * revenue is derived from.
 *
 * `OrderItem.price` is the portion-aware base unit price persisted at
 * placement. Charged starch/vegetable prices live only on the item's
 * Starch/Vegetable relations, so they are added here once per unit — never
 * the portion price, which is already in `price`.
 *
 * Package and beverage items are grouped into their own tabs from the menu
 * configuration. Cooked food placed on a PACKAGE/BEVERAGE order is moved to
 * the meal period implied by the order time (Nairobi clock), because those
 * orders can retain items from an earlier meal period.
 */
export function aggregateSalesByDish(
  orders: SalesOrder[],
  collections: { cash: number; mpesa: number },
  menus: SalesMenuRef[],
): ShiftSalesByDish {
  const byPeriod = new Map<string, Map<string, ShiftSalesByDishRow>>();
  const menuById = new Map(menus.map((menu) => [menu.id, menu]));

  const rowsFor = (mealType: string): Map<string, ShiftSalesByDishRow> => {
    let rows = byPeriod.get(mealType);
    if (!rows) {
      rows = new Map();
      byPeriod.set(mealType, rows);
    }
    return rows;
  };

  const ensureSpecialRow = (mealType: string, menu: SalesMenuRef): void => {
    const rows = rowsFor(mealType);
    const key = `${mealType}::${menu.id}`;
    const existing = rows.get(key);
    if (existing) {
      existing.name = menu.name;
      existing.unitPrice = Number(menu.price);
      existing.remaining = Number(menu.stock);
      return;
    }
    rows.set(key, {
      key,
      menuId: menu.id,
      name: menu.name,
      portionId: null,
      portionName: null,
      unitPrice: Number(menu.price),
      quantity: 0,
      addOns: [],
      addOnsTotal: 0,
      paid: 0,
      outstanding: 0,
      total: 0,
      remaining: Number(menu.stock),
    });
  };

  for (const order of orders) {
    if (order.isVoid) continue;

    for (const item of order.OrderItem) {
      const menu = menuById.get(item.menuId);
      const packageItem = isPackageMenu(menu);
      const beverageItem = !packageItem && isBeverageMenu(menu);
      const special = packageItem || beverageItem;

      const unitPrice = Number(item.price);
      const starch =
        !special &&
        item.Starch &&
        item.Starch.category === "STARCH" &&
        item.Starch.linkedMenuId !== item.menuId
          ? item.Starch
          : null;
      const vegetable =
        !special &&
        item.Vegetable &&
        item.Vegetable.category === "VEGETABLE" &&
        item.Vegetable.linkedMenuId !== item.menuId
          ? item.Vegetable
          : null;

      const addOnPerUnit = Number(starch?.price ?? 0) + Number(vegetable?.price ?? 0);
      const lineTotal = round2((unitPrice + addOnPerUnit) * item.qty);
      const mealType = packageItem
        ? "PACKAGE"
        : beverageItem
          ? "BEVERAGE"
          : mealPeriodForOrder(order);
      const key = special ? `${mealType}::${item.menuId}` : `${item.menuId}::${item.portionId ?? "none"}::${unitPrice.toFixed(2)}`;

      const rows = rowsFor(mealType);
      let row = rows.get(key);
      if (!row) {
        row = {
          key,
          menuId: item.menuId,
          name: special ? (menu?.name ?? item.name) : item.name,
          portionId: special ? null : item.portionId,
          portionName: special ? null : (item.Portion?.name ?? null),
          unitPrice: special ? Number(menu?.price ?? item.price) : unitPrice,
          quantity: 0,
          addOns: [],
          addOnsTotal: 0,
          paid: 0,
          outstanding: 0,
          total: 0,
          remaining: special ? Number(menu?.stock ?? 0) : null,
        };
        rows.set(key, row);
      }

      row.quantity += item.qty;
      row.total = round2(row.total + lineTotal);
      if (order.isPaid) {
        row.paid = round2(row.paid + lineTotal);
      } else {
        row.outstanding = round2(row.outstanding + lineTotal);
      }

      for (const side of [starch, vegetable]) {
        if (!side) continue;
        const sideAmount = round2(Number(side.price ?? 0) * item.qty);
        row.addOnsTotal = round2(row.addOnsTotal + sideAmount);

        const existing = row.addOns.find((entry) => entry.name === side.name);
        if (existing) {
          existing.qty += item.qty;
          existing.amount = round2(existing.amount + sideAmount);
        } else {
          row.addOns.push({ name: side.name, qty: item.qty, amount: sideAmount });
        }
      }
    }
  }

  for (const menu of menus) {
    if (!menu.isAvailable) continue;
    if (isPackageMenu(menu)) {
      ensureSpecialRow("PACKAGE", menu);
    } else if (isBeverageMenu(menu)) {
      ensureSpecialRow("BEVERAGE", menu);
    }
  }

  const periods: ShiftSalesByDishPeriod[] = [];
  const totalTotals = emptyTotals();

  for (const [mealType, rows] of byPeriod) {
    if (rows.size === 0) continue;
    const periodRows = Array.from(rows.values()).sort((a, b) =>
      a.name.localeCompare(b.name) || (a.portionName ?? "").localeCompare(b.portionName ?? ""),
    );
    const totals = emptyTotals();
    for (const row of periodRows) addTotals(totals, row);
    periods.push({ mealType, rows: periodRows, totals });
    totalTotals.quantity += totals.quantity;
    totalTotals.paid = round2(totalTotals.paid + totals.paid);
    totalTotals.outstanding = round2(totalTotals.outstanding + totals.outstanding);
    totalTotals.total = round2(totalTotals.total + totals.total);
  }

  periods.sort((a, b) => periodRank(a.mealType) - periodRank(b.mealType));

  const cash = round2(collections.cash);
  const mpesa = round2(collections.mpesa);
  const collected = round2(cash + mpesa);

  return {
    periods,
    totals: totalTotals,
    reconciliation: {
      paid: totalTotals.paid,
      outstanding: totalTotals.outstanding,
      total: totalTotals.total,
      cash,
      mpesa,
      collected,
      difference: round2(totalTotals.paid - collected),
    },
  };
}
