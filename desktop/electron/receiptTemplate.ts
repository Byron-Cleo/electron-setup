export interface ReceiptAccompaniment {
  name: string;
  charged: boolean;
  price: number;
  qty?: number;
  note?: boolean;
}

export interface ReceiptItem {
  name: string;
  accompaniments: ReceiptAccompaniment[];
  qty: number;
  unitPrice: number;
  lineTotal: number;
}

export interface ReceiptOrderInfo {
  id: string;
  number: number;
  mealType: string;
  createdAt: string;
  paymentMethod: string;
  replacesOrderNumber?: number;
}

export interface ReceiptTotals {
  itemsPrice: number;
  shippingPrice: number;
  taxPrice: number;
  totalPrice: number;
}

export interface ReceiptData {
  ticket: "customer" | "kitchen" | "bar";
  order: ReceiptOrderInfo;
  restaurant: {
    name: string;
    branch?: string;
    contact?: string;
    address?: string;
    city?: string;
    phone?: string;
    tel?: string;
    poweredBy?: string;
    services?: string;
  };
  waiter: { name: string };
  items: ReceiptItem[];
  totals: ReceiptTotals;
  barcode: string;
  /** Cashier reprint — stamps ** REPRINT COPY ** (absent on the waiter's original). */
  isReprint?: boolean;
}

// Thermal receipt font — swap this stack to test candidates one by one.
// Must contain a monospace font while the plate-movement table is a space-aligned <pre>.
// Candidate 1: Consolas (Windows built-in; Menlo covers Mac dev, DejaVu covers Linux).
export const RECEIPT_FONT = "Consolas, Menlo, 'DejaVu Sans Mono', 'Courier New', monospace";

function money(amount: number): string {
  return `KSH ${amount.toLocaleString("en-KE")}`;
}

// Bare number for the unit-price column — the item TOTAL column carries the
// KSH tag, so the narrow price column stays clean and fits larger amounts.
function moneyBare(amount: number): string {
  return amount.toLocaleString("en-KE");
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-KE", {
    dateStyle: "short",
    timeStyle: "short",
  });
}

function documentHtml(body: string, basePx = 12): string {
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>Receipt</title>
<style>
  @page { size: 80mm auto; margin: 0; }
  body {
    margin: 0 auto;
    padding: 0;
    width: 72mm;
    box-sizing: border-box;
    font-family: ${RECEIPT_FONT};
    font-size:${basePx}px;
    line-height:1.35;
    color:#000;
  }
</style>
</head>
<body>
${body}
</body>
</html>`;
}

function divider(): string {
  return `<div style="border-top:1px dashed #000; margin:5px 0;"></div>`;
}

function row(left: string, right: string, leftStyle = "", rightStyle = ""): string {
  return `<div style="display:flex; justify-content:space-between; gap:8px; align-items:baseline;">
    <span style="${leftStyle}">${left}</span><span style="${rightStyle}">${right}</span>
  </div>`;
}

function blockCenter(text: string, style = ""): string {
  return `<div style="text-align:center; ${style}">${text}</div>`;
}

// One accompaniment is served per unit of the main dish, so it earns its own
// row in the same QTY / ITEM / PRICE / TOTAL table as the dish: the served
// quantity in the quantity column, the name with its unit-price tag, and the
// extended amount in the total column. The dish row shows the dish money only,
// so the visible rows add up to the Sub-Total exactly once.
function accompHtml(accompaniments: ReceiptAccompaniment[]): string {
  if (accompaniments.length === 0) return "";
  const lines = accompaniments
    .map((a) => {
      if (a.note) {
        // A portion size or a "No starch" marker is not a served quantity.
        return `<div style="padding-left:10px; font-size:11px; font-style:italic;">&bull; ${a.name}</div>`;
      }
      const qty = a.qty && a.qty > 0 ? a.qty : 1;
      const tag = a.charged ? `(+${moneyBare(a.price)})` : "(FREE)";
      const total = a.charged ? money(a.price * qty) : "";
      return `
      <div style="display:flex; gap:4px;">
        <span style="flex:0 0 auto; font-weight:bold; font-size:17px;">${qty}</span>
        <span style="flex:1 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">* ${a.name} ${tag}</span>
        <span style="flex:0 0 auto; margin-left:auto; white-space:nowrap; text-align:right;"></span>
        <span style="flex:0 0 auto; white-space:nowrap; text-align:right; font-weight:bold; font-size:17px; padding-left:8px;">${total}</span>
      </div>`;
    })
    .join("");
  return `<div style="margin-top:1px;">${lines}</div>`;
}

function itemLinesHtml(data: ReceiptData): string {
  // Price columns size themselves from content (never wrap or clip); the item
  // name yields space first and truncates with an ellipsis on very long names.
  const header = `<div style="display:flex; gap:4px; font-weight:bold; font-size:17px; border-bottom:1px dashed #000; padding-bottom:2px; margin-bottom:3px;">
    <span style="flex:0 0 auto;">QTY</span><span style="flex:1 1 auto; min-width:0;">ITEM</span><span style="flex:0 0 auto; margin-left:auto; white-space:nowrap;">PRICE</span><span style="flex:0 0 auto; white-space:nowrap; padding-left:8px;">TOTAL</span>
  </div>`;
  const rows = data.items
    .map((item) => {
      // The dish row carries the dish money only; each accompaniment adds its
      // own row below, so the block still totals the same amount.
      const dishTotal = item.unitPrice * item.qty;
      return `
    <div style="margin-bottom:6px;">
      <div style="display:flex; gap:4px;">
        <span style="flex:0 0 auto; font-weight:bold; font-size:17px;">${item.qty}</span>
        <span style="flex:1 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${item.name}</span>
        <span style="flex:0 0 auto; margin-left:auto; white-space:nowrap; text-align:right;">${moneyBare(item.unitPrice)}</span>
        <span style="flex:0 0 auto; white-space:nowrap; text-align:right; font-weight:bold; font-size:17px; padding-left:8px;">${money(dishTotal)}</span>
      </div>
      ${accompHtml(item.accompaniments)}
    </div>`;
    })
    .join("");
  return `${header}${rows}`;
}

// Customer receipt: the enlarged type is scoped to the money block only — the
// item/price table and the Sub-Total/Total rows. The brand header, order meta
// rows, the thank-you/Till lines and the footer keep their original sizing.
// Kitchen/bar tickets, the shift report and the TEST page are untouched.
function customerBody(data: ReceiptData): string {
  return `
  ${blockCenter(`<span style="font-size:17px; font-weight:bold;">${data.restaurant.name}</span>`)}
  ${data.restaurant.branch ? blockCenter(`Branch: ${data.restaurant.branch}`, "font-size:11px; font-weight:bold;") : ""}
  ${data.restaurant.contact ? blockCenter(`Contact Us: ${data.restaurant.contact}`, "font-size:11px;") : ""}
  ${data.restaurant.address ? blockCenter(data.restaurant.address, "font-size:11px;") : ""}
  ${data.restaurant.city ? blockCenter(data.restaurant.city, "font-size:11px;") : ""}
  ${divider()}
  ${row("Order #", String(data.order.number), "font-weight:bold;", "font-weight:bold;")}
  ${data.order.replacesOrderNumber != null ? blockCenter(`** REPLACES ORDER #${data.order.replacesOrderNumber} **`, "font-weight:bold; margin-top:2px;") : ""}
  ${data.isReprint ? blockCenter("** CUSTOMER COPY **", "font-weight:bold; font-size:17px; margin-top:2px;") : ""}
  ${row("Waiter", data.waiter.name)}
  ${row("Date", formatDate(data.order.createdAt))}
  ${row("Meal", data.order.mealType)}
  ${divider()}
  ${itemLinesHtml(data)}
  ${divider()}
  ${row("Sub-Total", money(data.totals.itemsPrice), "font-weight:bold; font-size:17px;", "font-weight:bold; font-size:17px;")}
  ${row("Shipping", money(data.totals.shippingPrice))}
  ${row("Tax", money(data.totals.taxPrice))}
  ${row("Total", money(data.totals.totalPrice), "font-weight:bold; font-size:20px;", "font-weight:bold; font-size:20px;")}
  ${divider()}
  ${blockCenter("Thank you. Welcome Again", "font-weight:bold; margin-top:4px;")}
  ${blockCenter("Buy Goods Till No: 994296", "font-size:13px; font-weight:bold; margin-top:6px;")}
  ${divider()}
  ${blockCenter("POS Designed and Build By:", "font-size:11px; font-weight:bold; margin-top:4px;")}
  ${data.restaurant.poweredBy ? blockCenter(`<span style="font-weight:bold;">${data.restaurant.poweredBy}</span>`, "font-size:13px;") : ""}
  ${data.restaurant.tel ? blockCenter(`Mobile: ${data.restaurant.tel}`, "font-size:11px;") : ""}
  ${data.restaurant.services ? blockCenter(data.restaurant.services, "font-size:11px;") : ""}`;
}

function stationBody(data: ReceiptData, label: string): string {
  return `
  ${blockCenter(label, "font-size:16px; font-weight:bold; letter-spacing:1px;")}
  ${divider()}
  ${row("Order #", String(data.order.number), "font-weight:bold; font-size:15px;", "font-weight:bold; font-size:15px;")}
  ${data.order.replacesOrderNumber != null ? blockCenter(`** REPLACES ORDER #${data.order.replacesOrderNumber} **`, "font-weight:bold; margin-top:2px;") : ""}
  ${row("Meal", data.order.mealType, "font-weight:bold;")}
  ${row("Serving", formatDate(data.order.createdAt), "font-weight:bold;")}
  ${row("Waiter", data.waiter.name)}
  ${divider()}
  ${data.items
    .map((item) => {
      // The kitchen needs the served quantity of each accompaniment, not just
      // its name: one starch/vegetable is served per unit of the main dish, so
      // "3 x Dry Fish" means 3 ugali and 3 sukuma have to be cooked. Each
      // accompaniment therefore gets its own line in the same shape as the dish.
      const accomp = item.accompaniments
        .map((a) => {
          if (a.note) {
            return `<div style="padding-left:10px; font-size:11px; font-style:italic;">&bull; ${a.name}</div>`;
          }
          const qty = a.qty && a.qty > 0 ? a.qty : 1;
          return `<div style="padding-left:10px; font-size:13px; font-weight:bold;">* ${qty} &times; ${a.name}</div>`;
        })
        .join("");
      return `
    <div style="margin-bottom:8px;">
      <div style="font-size:16px; font-weight:bold;">${item.qty} &times; ${item.name}</div>
      ${accomp}
    </div>`;
    })
    .join("")}
  ${divider()}
  ${blockCenter("&mdash;", "margin-top:4px;")}`;
}

export function customerReceiptHtml(data: ReceiptData): string {
  return documentHtml(customerBody(data));
}

export function kitchenReceiptHtml(data: ReceiptData): string {
  return documentHtml(stationBody(data, "KITCHEN TICKET"));
}

export function barReceiptHtml(data: ReceiptData): string {
  return documentHtml(stationBody(data, "BAR TICKET"));
}

// ─── Shift Report ────────────────────────────────────────────────────────────

export interface ShiftReportData {
  restaurant: {
    name: string;
    branch?: string;
    contact?: string;
    address?: string;
    city?: string;
    poweredBy?: string;
    tel?: string;
    services?: string;
  };
  shift: {
    type: string;
    operationDay: string;
    autoOpenTime: string;
    autoCloseTime: string;
    autoClosedAt: string | null;
    finalClosedBy?: string;
  };
  summary: {
    totalOrders: number;
    voidedOrders: number;
  };
  revenue: {
    [mealType: string]: { orders: number; total: number } | number;
    total: number;
  };
  plateMovement: {
    menuName: string;
    openingPlates: number;
    platesCooked: number;
    /** Direct-sale units keyed in while the shift ran (0 for cooked rows). */
    platesReceived: number;
    isDirectSale: boolean;
    platesSold: number;
    platesSoldAtAutoClose: number | null;
    driftSold: number | null;
    closingStock: number;
    platesWasted: number;
    closingStockAtAutoClose: number | null;
    driftMinutes: number | null;
    closingStockAtManualClose: number | null;
    isLiveCurrent?: boolean;
  }[];
  production: {
    totalCost: number;
    totalSales: number;
    variance: number;
    profitMargin: string;
  };
  unassignedCarryOver?: {
    total: number;
    batches: {
      stockSupplyName: string;
      totalProduced: number;
      totalAssigned: number;
      unassigned: number;
    }[];
  };
  unassignedOutgoing?: {
    total: number;
    batches: {
      stockSupplyName: string;
      totalProduced: number;
      totalAssigned: number;
      unassigned: number;
    }[];
  };
  payments?: {
    cashTotal: number;
    mpesaTotal: number;
    cashDirect: number;
    cashFromPartial: number;
    mpesaDirect: number;
    mpesaFromPartial: number;
    partial: { count: number; total: number; mpesaTotal: number; cashTotal: number };
    unpaid: { count: number; total: number };
    declaredCash: number | null;
    declaredMpesa: number | null;
    cashVariance: number | null;
    mpesaVariance: number | null;
  };
}

function shiftReportBody(data: ShiftReportData): string {
  const r = data.restaurant;
  const s = data.shift;
  const revenueEntries = Object.entries(data.revenue).filter(
    ([k]) => k !== "total",
  ) as [string, { orders: number; total: number }][];

  const fmtDate = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" });
  };

  const fmtTime = (iso: string | null) => {
    if (!iso) return "—";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "—";
    return d.toLocaleTimeString("en-KE", { hour: "2-digit", minute: "2-digit" });
  };

  const shiftLabel = s.type === "DAY" ? "DAY" : "NIGHT";

  return `
  ${blockCenter(`<span style="font-size:17px; font-weight:bold;">${r.name}</span>`)}
  ${r.branch ? blockCenter(`Branch: ${r.branch}`, "font-size:11px; font-weight:bold;") : ""}
  ${r.contact ? blockCenter(`Contact Us: ${r.contact}`, "font-size:11px;") : ""}
  ${r.address ? blockCenter(r.address, "font-size:11px;") : ""}
  ${r.city ? blockCenter(r.city, "font-size:11px;") : ""}
  ${divider()}
  ${row("Shift", `${shiftLabel} · ${fmtDate(s.operationDay)}`)}
  ${row("Opened", `${fmtTime(s.autoOpenTime)}`)}
  ${row("Scheduled close", fmtTime(s.autoCloseTime))}
  ${row("Closed", `${fmtTime(s.autoClosedAt ?? s.autoCloseTime)}${s.finalClosedBy ? ` by ${s.finalClosedBy}` : ""}`)}
  ${divider()}
  ${blockCenter("REVENUE BY MEAL PERIOD", "font-weight:bold; font-size:13px;")}
  ${divider()}
  ${revenueEntries.map(([mealType, entry]) => row(`${mealType} (${entry.orders} orders)`, money(entry.total))).join("")}
  ${divider()}
  ${row("Total", money(data.revenue.total), "font-weight:bold;", "font-weight:bold; font-size:14px;")}
  ${divider()}
  ${blockCenter("PLATE MOVEMENT", "font-weight:bold; font-size:13px;")}
  ${divider()}
  ${data.plateMovement.length === 0 ? blockCenter("No snapshots recorded.") : ""}
  ${data.plateMovement.length > 0 ? `<pre style="margin:0; font-family:${RECEIPT_FONT}; font-size:12px; line-height:1.5;">ITEM             OPEN  CKD/REC SOLD  CLOSE
${"─".repeat(44)}
${data.plateMovement.map((p) =>
  // Direct-sale rows never cook — the column carries their keyed-in units.
  `<b>${p.menuName.slice(0, 16).padEnd(16)}</b>${String(p.openingPlates).padStart(5)}${String(p.isDirectSale ? p.platesReceived : p.platesCooked).padStart(7)}${String(p.platesSold).padStart(6)}${String(p.closingStockAtManualClose ?? "—").padStart(7)}`
).join("\n")}</pre>
${blockCenter("OPEN = carry-forward opening plates from previous shift", "font-size:11px; margin-top:4px;")}` : ""}
  ${data.plateMovement.length > 0 ? divider() : ""}
  ${data.unassignedCarryOver && data.unassignedCarryOver.total > 0 ? `${divider()}
  ${blockCenter("UNASSIGNED CARRY-OVER (IN)", "font-weight:bold; font-size:13px;")}
  ${divider()}
  ${data.unassignedCarryOver.batches.map((b) => row(b.stockSupplyName, `${b.unassigned} of ${b.totalProduced} produced`)).join("")}
  ${divider()}
  ${row("Total unassigned plates", String(data.unassignedCarryOver.total), "font-weight:bold;", "font-weight:bold;")}
  ${divider()}` : ""}
  ${data.unassignedOutgoing && data.unassignedOutgoing.total > 0 ? `${divider()}
  ${blockCenter("UNASSIGNED CARRY-FORWARD (OUT)", "font-weight:bold; font-size:13px;")}
  ${divider()}
  ${data.unassignedOutgoing.batches.map((b) => row(b.stockSupplyName, `${b.unassigned} of ${b.totalProduced} produced`)).join("")}
  ${divider()}
  ${row("Total unassigned plates", String(data.unassignedOutgoing.total), "font-weight:bold;", "font-weight:bold;")}
  ${divider()}` : ""}
  ${blockCenter("PRODUCTION vs SALES", "font-weight:bold; font-size:13px;")}
  ${divider()}
  ${row("Production cost", money(data.production.totalCost))}
  ${row("Sales", money(data.production.totalSales))}
  ${row("Variance", money(data.production.variance), "font-weight:bold;", "font-weight:bold;")}
  ${row("Profit margin", data.production.profitMargin)}
  ${divider()}

  ${data.payments ? `
  ${divider()}
  ${blockCenter("PAYMENT RECONCILIATION", "font-weight:bold; font-size:13px;")}
  ${divider()}
  ${row("Total M-Pesa", money(data.payments.mpesaTotal))}
  ${row("M-Pesa — Direct", money(data.payments.mpesaDirect))}
  ${row("M-Pesa — From Partial", money(data.payments.mpesaFromPartial))}
  ${row("M-Pesa (Declared)", data.payments.declaredMpesa !== null ? money(data.payments.declaredMpesa) : "—")}
  ${row("M-Pesa Variance", data.payments.mpesaVariance !== null ? money(data.payments.mpesaVariance) : "—", "font-weight:bold;", data.payments.mpesaVariance !== null && data.payments.mpesaVariance < 0 ? "color:red;" : "font-weight:bold;")}
  ${divider()}
  ${row("Total Cash", money(data.payments.cashTotal))}
  ${row("Cash — Direct", money(data.payments.cashDirect))}
  ${row("Cash — From Partial", money(data.payments.cashFromPartial))}
  ${row("Cash (Declared)", data.payments.declaredCash !== null ? money(data.payments.declaredCash) : "—")}
  ${row("Cash Variance", data.payments.cashVariance !== null ? money(data.payments.cashVariance) : "—", "font-weight:bold;", data.payments.cashVariance !== null && data.payments.cashVariance < 0 ? "color:red;" : "font-weight:bold;")}
  ${divider()}
  ${row("M-Pesa + Cash Orders", String(data.payments.partial.count))}
  ${row("M-Pesa + Cash Total", money(data.payments.partial.total))}
  ${divider()}
  ${row("Unpaid Orders", String(data.payments.unpaid.count))}
  ${row("Unpaid Total", money(data.payments.unpaid.total))}
  ${divider()}
  ` : ""}
  ${divider()}
  ${blockCenter("POS Designed and Build By:", "font-size:11px; font-weight:bold; margin-top:4px;")}
  ${r.poweredBy ? blockCenter(`<span style="font-weight:bold;">${r.poweredBy}</span>`, "font-size:13px;") : ""}
  ${r.tel ? blockCenter(`Mobile: ${r.tel}`, "font-size:11px;") : ""}
  ${r.services ? blockCenter(r.services, "font-size:11px;") : ""}
`;
}

export function shiftReportHtml(data: ShiftReportData): string {
  return documentHtml(shiftReportBody(data));
}