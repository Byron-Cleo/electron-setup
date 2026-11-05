import { BrowserWindow, ipcMain } from "electron";
import net from "net";
import fs from "fs";
import { execFile } from "child_process";
import { findPrinterByRole, checkPrinterStatus, type PosPrinter, type PosPrinterRole } from "./printers.ts";
import { customerReceiptHtml, kitchenReceiptHtml, barReceiptHtml, shiftReportHtml, RECEIPT_FONT, type ReceiptData, type ShiftReportData } from "./receiptTemplate.ts";

export interface PrintResult {
  ok: boolean;
  error?: string;
  skipped?: boolean;
  reason?: string;
}

function skippedResult(reason: string): PrintResult {
  return { ok: true, skipped: true, reason };
}

// Best-effort connectivity gate: only attempt a print when a real, reachable
// printer is attached to this machine. Missing or offline printers are ignored
// (returned as skipped) so they never surface errors or block the flow.
async function printerOnline(printer: PosPrinter): Promise<boolean> {
  try {
    const status = await checkPrinterStatus(printer);
    return status.online === true;
  } catch {
    return false;
  }
}

// ─── ESC/POS helpers ─────────────────────────────────────────────────────────

const ESC_INIT = Buffer.from([0x1b, 0x40]); // ESC @
const ESC_FEED_4 = Buffer.from([0x1b, 0x64, 0x04]); // ESC d 4 — feed 4 lines
const GS_CUT = Buffer.from([0x1d, 0x56, 0x42, 0x00]); // GS V B 0 — full cut
const ESC_BOLD_ON = Buffer.from([0x1b, 0x45, 0x01]); // ESC E 1 — bold on
const ESC_BOLD_OFF = Buffer.from([0x1b, 0x45, 0x00]); // ESC E 0 — bold off

// GS ! n — character size. Height lives in bits 2-3, width in bits 4-5, each
// encoded as (step - 1) for steps 1..4. Only HEIGHT is ever raised for the
// customer receipt, so the 42-column padding above never shifts.
const GS_SIZE = Buffer.from([0x1d, 0x21]); // GS !
function sizeSelect(height: number, width = 1): Buffer {
  return Buffer.concat([GS_SIZE, Buffer.from([((height - 1) << 2) | ((width - 1) << 4)])]);
}

type Seg = { t: string; b?: boolean; s?: 1 | 2 | 3 | 4 };
type Line = Seg[];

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

function padCenter(text: string, width: number): string {
  const trimmed = text.length > width ? text.slice(0, width) : text;
  const pad = Math.max(0, width - trimmed.length);
  const left = Math.floor(pad / 2);
  return " ".repeat(left) + trimmed;
}

function wrapWords(text: string, width: number): string[] {
  if (text.length <= width) return [text];
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const word of words) {
    const candidate = cur ? `${cur} ${word}` : word;
    if (candidate.length > width) {
      if (cur) lines.push(cur);
      cur = word;
    } else {
      cur = candidate;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

// Renders receipt lines as raw ESC/POS with bold segments (ESC E) and size
// steps (GS ! n) so the printed receipt keeps the same content, emphasis,
// hierarchy and no truncated words. Height resets to normal before each line
// feed so the trailing cut never costs extra paper.
function renderEscPos(lines: Line[]): Buffer {
  const parts: Buffer[] = [];
  let bold = false;
  let height = 1;
  for (const line of lines) {
    for (const seg of line) {
      const want = seg.b ?? false;
      if (want !== bold) {
        parts.push(want ? ESC_BOLD_ON : ESC_BOLD_OFF);
        bold = want;
      }
      const h = seg.s ?? 1;
      if (h !== height) {
        parts.push(sizeSelect(h));
        height = h;
      }
      parts.push(Buffer.from(seg.t, "latin1"));
    }
    if (height !== 1) {
      parts.push(sizeSelect(1));
      height = 1;
    }
    parts.push(Buffer.from("\n", "latin1"));
  }
  if (bold) parts.push(ESC_BOLD_OFF);
  return Buffer.concat(parts);
}

function shiftReportLines(data: ShiftReportData): Line[] {
  const width = 42;
  const line = "-".repeat(width);
  const lines: Line[] = [];
  const push = (text: string, b = false) => lines.push([{ t: text, b }]);
  const pushCenter = (text: string, b = false) => {
    for (const wrapped of wrapWords(text, width)) push(padCenter(wrapped, width), b);
  };
  const pushRow = (left: string, right: string, b = false) => {
    const pad = Math.max(1, width - left.length - right.length);
    const segs: Seg[] = [{ t: left, b }, { t: " ".repeat(pad) }, { t: right, b }];
    lines.push(segs);
  };

  const r = data.restaurant;
  const s = data.shift;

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

  pushCenter(r.name, true);
  if (r.branch) pushCenter(`Branch: ${r.branch}`, true);
  if (r.contact) pushCenter(`Contact Us: ${r.contact}`);
  if (r.address) pushCenter(r.address);
  if (r.city) pushCenter(r.city);
  push(line);
  pushRow("Shift", `${shiftLabel} · ${fmtDate(s.operationDay)}`);
  pushRow("Opened", `${fmtTime(s.autoOpenTime)}`);
  pushRow("Scheduled close", fmtTime(s.autoCloseTime));
  pushRow("Closed", `${fmtTime(s.autoClosedAt ?? s.autoCloseTime)}${s.finalClosedBy ? ` by ${s.finalClosedBy}` : ""}`);
  push(line);

  pushCenter("REVENUE BY MEAL PERIOD", true);
  push(line);
  const revenueEntries = Object.entries(data.revenue).filter(
    ([k]) => k !== "total",
  ) as [string, { orders: number; total: number }][];
  for (const [mealType, entry] of revenueEntries) {
    pushRow(`${mealType} (${entry.orders} orders)`, money(entry.total));
  }
  push(line);
  pushRow("Total", money(data.revenue.total), true);
  push(line);

  pushCenter("PLATE MOVEMENT", true);
  push(line);
  if (data.plateMovement.length === 0) {
    pushCenter("No snapshots recorded.");
  } else {
    push("ITEM             OPEN  CKD/REC SOLD  CLOSE", true);
    push(line);
    for (const p of data.plateMovement) {
      const name = p.menuName.slice(0, 16).padEnd(16);
      const open = String(p.openingPlates).padStart(5);
      // Direct-sale rows never cook — the column carries their keyed-in units.
      const cooked = String(p.isDirectSale ? p.platesReceived : p.platesCooked).padStart(7);
      const sold = String(p.platesSold).padStart(6);
      const close = String(p.closingStockAtManualClose ?? "—").padStart(7);
      push(name + open + cooked + sold + close);
    }
    pushCenter("OPEN = carry-forward opening plates from previous shift");
  }
  push(line);

  if (data.unassignedCarryOver && data.unassignedCarryOver.total > 0) {
    pushCenter("UNASSIGNED CARRY-OVER (IN)", true);
    push(line);
    for (const b of data.unassignedCarryOver.batches) {
      pushRow(b.stockSupplyName, `${b.unassigned} of ${b.totalProduced} produced`);
    }
    push(line);
    pushRow("Total unassigned plates", String(data.unassignedCarryOver.total), true);
    push(line);
  }

  if (data.unassignedOutgoing && data.unassignedOutgoing.total > 0) {
    pushCenter("UNASSIGNED CARRY-FORWARD (OUT)", true);
    push(line);
    for (const b of data.unassignedOutgoing.batches) {
      pushRow(b.stockSupplyName, `${b.unassigned} of ${b.totalProduced} produced`);
    }
    push(line);
    pushRow("Total unassigned plates", String(data.unassignedOutgoing.total), true);
    push(line);
  }

  pushCenter("PRODUCTION vs SALES", true);
  push(line);
  pushRow("Production cost", money(data.production.totalCost));
  pushRow("Sales", money(data.production.totalSales));
  pushRow("Variance", money(data.production.variance), true);
  pushRow("Profit margin", data.production.profitMargin);
  push(line);

  return lines;
}

function plainTextLines(data: ReceiptData): Line[] {
  const r = data.restaurant;
  const width = 42;
  const line = "-".repeat(width);
  // The enlarged customer type is scoped to the money block only: the item
  // header/qty/line-total and the Sub-Total/Total rows. Brand header, order
  // meta, thank-you/Till and footer stay at ×1 (original), exactly like the
  // HTML preview. Kitchen and bar tickets keep ×1 → byte-identical output.
  const cust = data.ticket === "customer";
  const H_ITEM: 1 | 2 | 3 | 4 = cust ? 3 : 1;
  const H_TOTAL: 1 | 2 | 3 | 4 = cust ? 4 : 1;
  const lines: Line[] = [];
  const push = (text: string, b = false, s: 1 | 2 | 3 | 4 = 1) =>
    lines.push([{ t: text, b, s }]);
  const pushCenter = (text: string, b = false, s: 1 | 2 | 3 | 4 = 1) => {
    for (const wrapped of wrapWords(text, width)) push(padCenter(wrapped, width), b, s);
  };
  const pushRow = (left: string, right: string, b = false, s: 1 | 2 | 3 | 4 = 1) => {
    const pad = Math.max(1, width - left.length - right.length);
    const segs: Seg[] = [{ t: left, b, s }, { t: " ".repeat(pad), s }, { t: right, b, s }];
    lines.push(segs);
  };

  pushCenter(r.name, true);
  if (r.branch) pushCenter(`Branch: ${r.branch}`, true);
  if (r.contact) pushCenter(`Contact Us: ${r.contact}`);
  if (r.address) pushCenter(r.address);
  if (r.city) pushCenter(r.city);
  push(line);
  pushRow("Order #", String(data.order.number), true);
  if (data.order.replacesOrderNumber != null) {
    pushCenter(`** REPLACES ORDER #${data.order.replacesOrderNumber} **`, true);
  }
  if (data.isReprint) pushCenter("** CUSTOMER COPY **", true, H_ITEM);
  pushRow("Waiter", data.waiter.name);
  pushRow("Date", formatDate(data.order.createdAt));
  pushRow("Meal", data.order.mealType);
  push(line);

  // Four-column item block mirroring the HTML preview (QTY | ITEM | PRICE | TOTAL).
  // Customer receipts: PRICE holds a bare number (KSH lives on TOTAL), so it
  // can be narrower and the item name gets the reclaimed columns. Kitchen and
  // bar tickets keep the KSH-tagged prices. The name column is wide enough for
  // the "* <name> (+price)" accompaniment rows.
  const qtyW = 4;
  const nameW = 20;
  const priceW = cust ? 6 : 8;
  const totalW = cust ? 12 : 10;
  const header =
    "QTY".padEnd(qtyW) + "ITEM".padEnd(nameW) + "PRICE".padStart(priceW) + "TOTAL".padStart(totalW);
  push(header, true, H_ITEM);
  push(line);

  for (const item of data.items) {
    const qty = String(item.qty).padEnd(qtyW);
    const name = item.name;
    const price = (cust ? moneyBare(item.unitPrice) : money(item.unitPrice)).padStart(priceW);
    // The dish row carries the dish money only; each accompaniment adds its own
    // row below, so the visible rows still add up to the Sub-Total exactly once.
    const total = money(item.unitPrice * item.qty).padStart(totalW);
    lines.push([
      { t: qty, b: true, s: H_ITEM },
      { t: name.slice(0, nameW).padEnd(nameW), s: 1 },
      { t: price, s: 1 },
      { t: total, b: true, s: H_ITEM },
    ]);
    const overflow = name.slice(nameW).trim();
    if (overflow) {
      const contWidth = width - qtyW;
      for (const wrapped of wrapWords(overflow, contWidth)) {
        push(" ".repeat(qtyW) + wrapped);
      }
    }
    for (const acc of item.accompaniments) {
      if (acc.note) {
        // A portion size or a "No starch" marker is not a served quantity.
        for (const wrapped of wrapWords(`* ${acc.name}`, width - qtyW)) {
          push(" ".repeat(qtyW) + wrapped);
        }
        continue;
      }
      // One accompaniment is served per unit of the main dish, so it gets its
      // own row in the same QTY / ITEM / PRICE / TOTAL columns as the dish.
      const accQty = acc.qty && acc.qty > 0 ? acc.qty : 1;
      const accName = `* ${acc.name} ${acc.charged ? `(+${moneyBare(acc.price)})` : "(FREE)"}`;
      const accPrice = "".padStart(priceW);
      const accTotal = (acc.charged ? money(acc.price * accQty) : "").padStart(totalW);
      lines.push([
        { t: String(accQty).padEnd(qtyW), b: true, s: H_ITEM },
        { t: accName.slice(0, nameW).padEnd(nameW), s: 1 },
        { t: accPrice, s: 1 },
        { t: accTotal, b: true, s: H_ITEM },
      ]);
      const accOverflow = accName.slice(nameW).trim();
      if (accOverflow) {
        for (const wrapped of wrapWords(accOverflow, width - qtyW)) {
          push(" ".repeat(qtyW) + wrapped);
        }
      }
    }
  }
  push(line);
  pushRow("Sub-Total", money(data.totals.itemsPrice), true, H_ITEM);
  pushRow("Shipping", money(data.totals.shippingPrice));
  pushRow("Tax", money(data.totals.taxPrice));
  pushRow("Total", money(data.totals.totalPrice), true, H_TOTAL);
  push(line);
  pushCenter("Thank You. Welcome Again", true);
  pushCenter("Buy Goods Till No: 994296", true);
  push(line);
  pushCenter("POS Designed and Build By:", true);
  if (r.poweredBy) pushCenter(r.poweredBy, true);
  if (r.tel) pushCenter(`Mobile: ${r.tel}`);
  if (r.services) pushCenter(r.services);

  return lines;
}

function plainTextTest(name: string): string {
  const width = 42;
  const line = "-".repeat(width);
  return [
    padCenter("TEST PRINT", width),
    padCenter(name, width),
    line,
    "If you can read this, your printer",
    "is configured correctly.",
    `Date: ${new Date().toLocaleString("en-KE")}`,
    line,
    padCenter("Test Complete", width),
  ].join("\n") + "\n";
}

function printToLan(printer: PosPrinter, payload: Buffer, timeoutMs = 5000): Promise<PrintResult> {
  const host = printer.host ?? "";
  const port = printer.port ?? 9100;

  return new Promise<PrintResult>((resolve) => {
    let settled = false;
    const finish = (result: PrintResult) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };

    const socket = net.createConnection({ host, port });
    socket.setTimeout(timeoutMs);

    socket.once("connect", () => {
      const buffer = Buffer.concat([ESC_INIT, payload, ESC_FEED_4, GS_CUT]);
      socket.write(buffer, (err) => {
        if (err) {
          finish({ ok: false, error: err.message });
        } else {
          finish({ ok: true });
        }
      });
    });

    socket.once("timeout", () => finish({ ok: false, error: "Timed out connecting to printer" }));
    socket.once("error", (err) => finish({ ok: false, error: err.message }));
  });
}

// Raw ESC/POS over USB (Windows) — bypasses the printer driver so the full
// receipt prints continuously with no page-size clipping.
function getRawPort(deviceName: string): Promise<string | null> {
  if (process.platform !== "win32") return Promise.resolve(null);
  const escaped = deviceName.replace(/'/g, "''");
  return new Promise((resolve) => {
    execFile(
      "powershell",
      ["-NoProfile", "-NoLogo", "-NonInteractive", "-Command", `(Get-Printer -Name '${escaped}').PortName`],
      { timeout: 8000, windowsHide: true },
      (err, stdout) => {
        if (err) return resolve(null);
        const port = stdout.trim();
        resolve(port ? port : null);
      },
    );
  });
}

function rawWriteToTarget(target: string, buffer: Buffer, timeoutMs = 10000): Promise<PrintResult> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: PrintResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        stream.destroy();
      } catch {
        /* ignore */
      }
      resolve(result);
    };

    const timer = setTimeout(
      () => finish({ ok: false, error: `Timed out sending to ${target}` }),
      timeoutMs,
    );

    const stream = fs.createWriteStream(target);
    stream.once("error", (err) =>
      finish({ ok: false, error: `Cannot reach ${target}: ${err.message}` }),
    );
    stream.once("open", () => {
      stream.write(buffer, (err) => {
        if (err) return finish({ ok: false, error: err.message });
        stream.end();
      });
    });
    stream.once("finish", () => finish({ ok: true }));
  });
}

async function printRawUsb(printer: PosPrinter, payload: Buffer): Promise<PrintResult> {
  if (!printer.deviceName) return { ok: false, error: "USB printer has no device name configured" };
  const buffer = Buffer.concat([ESC_INIT, payload, ESC_FEED_4, GS_CUT]);

  const port = await getRawPort(printer.deviceName);
  const targets = [port && `\\\\localhost\\${port}`, `\\\\localhost\\${printer.deviceName}`].filter(
    (t): t is string => !!t,
  );
  for (const target of targets) {
    const result = await rawWriteToTarget(target, buffer);
    if (result.ok) return result;
  }
  const portHint = port ? ` printer port ${port}` : "";
  return { ok: false, error: `Could not send raw data to the USB printer${portHint}` };
}

function testHtml(name: string): string {
  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <style>
      @page { size: 80mm auto; margin: 0; }
      body {
        margin: 0 auto;
        padding: 0;
        width: 72mm;
        box-sizing: border-box;
        font-family: ${RECEIPT_FONT};
        font-size: 12px;
        color: #000;
      }
      .center { text-align: center; }
      .line { border-top: 1px dashed #000; margin: 6px 0; }
    </style>
  </head>
  <body>
    <div class="center"><strong>TEST PRINT</strong></div>
    <div class="center">${name}</div>
    <div class="line"></div>
    <div>If you can read this, your printer is configured correctly.</div>
    <div>Date: ${new Date().toLocaleString("en-KE")}</div>
    <div class="line"></div>
    <div class="center"><strong>Test Complete</strong></div>
  </body>
</html>`;
}

// ─── HTML printing (USB / OS printers) ───────────────────────────────────────

function templateFor(data: ReceiptData): (d: ReceiptData) => string {
  if (data.ticket === "kitchen") return kitchenReceiptHtml;
  if (data.ticket === "bar") return barReceiptHtml;
  return customerReceiptHtml;
}

function printHtml(deviceName: string, html: string): Promise<PrintResult> {
  const dataUrl = `data:text/html;base64,${Buffer.from(html, "utf-8").toString("base64")}`;

  return new Promise<PrintResult>((resolve) => {
    let settled = false;
    const finish = (result: PrintResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const win = new BrowserWindow({
      show: false,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
      },
    });

    const closeWin = () => {
      if (!win.isDestroyed()) win.close();
    };

    win.webContents.on("did-finish-load", async () => {
      let pageHeightMicrons = 297000;
      try {
        const heightPx = Number(
          await win.webContents.executeJavaScript("document.body.scrollHeight"),
        );
        if (Number.isFinite(heightPx) && heightPx > 0) {
          const heightMm = Math.ceil((heightPx / 96) * 25.4) + 20;
          pageHeightMicrons = Math.min(heightMm, 800) * 1000;
        }
      } catch {
        /* measurement failed — use default */
      }

      win.webContents.print(
        {
          silent: true,
          deviceName,
          margins: { marginType: "none" },
          pageSize: { width: 80000, height: pageHeightMicrons },
          printBackground: true,
        },
        (success: boolean, failureReason?: string) => {
          finish(success ? { ok: true } : { ok: false, error: failureReason ?? "Print failed" });
          closeWin();
        },
      );
    });

    win.webContents.on("did-fail-load", (_event, code, desc) => {
      finish({ ok: false, error: `Receipt page failed to load (${code}: ${desc})` });
      closeWin();
    });

    win.loadURL(dataUrl).catch((err: Error) => {
      finish({ ok: false, error: err.message });
      closeWin();
    });
  });
}

function roleForTicket(ticket: ReceiptData["ticket"]): PosPrinterRole {
  if (ticket === "kitchen") return "kitchen";
  if (ticket === "bar") return "bar";
  return "customer";
}

async function printReceipt(data: ReceiptData): Promise<PrintResult> {
  const role = roleForTicket(data.ticket);
  const printer = findPrinterByRole(role);
  if (!printer) return skippedResult(`No ${role} printer configured`);
  if (!(await printerOnline(printer))) return skippedResult(`${role} printer is not connected`);
  if (printer.transport === "lan") {
    if (!printer.host) return skippedResult("LAN printer has no IP address configured");
    return printToLan(printer, renderEscPos(plainTextLines(data)));
  }
  if (!printer.deviceName) return skippedResult("USB printer has no device name configured");
  const raw = await printRawUsb(printer, renderEscPos(plainTextLines(data)));
  if (raw.ok) return raw;
  const html = templateFor(data)(data);
  return printHtml(printer.deviceName, html);
}

export function registerReceiptHandlers(): void {
  ipcMain.handle("printer:preview", async (_event, data: ReceiptData): Promise<string> => {
    return templateFor(data)(data);
  });

  ipcMain.handle("printer:print-receipt", async (_event, data: ReceiptData): Promise<PrintResult> => {
    return printReceipt(data);
  });

  ipcMain.handle("printer:test-print", async (_event, printer: PosPrinter): Promise<PrintResult> => {
    if (printer.transport === "lan") {
      if (!printer.host) return { ok: false, error: "LAN printer has no IP address configured" };
      return printToLan(printer, Buffer.from(plainTextTest(printer.name), "latin1"));
    }
    if (!printer.deviceName) {
      return { ok: false, error: "USB printer has no device name configured" };
    }
    const raw = await printRawUsb(printer, Buffer.from(plainTextTest(printer.name), "latin1"));
    if (raw.ok) return raw;
    return printHtml(printer.deviceName, testHtml(printer.name));
  });

  ipcMain.handle("printer:preview-shift-report", (_event, data: ShiftReportData): string => {
    return shiftReportHtml(data);
  });

  ipcMain.handle("printer:print-shift-report", async (_event, data: ShiftReportData): Promise<PrintResult> => {
    const printer = findPrinterByRole("customer");
    if (!printer) return skippedResult("No customer printer configured");
    if (!(await printerOnline(printer))) return skippedResult("customer printer is not connected");
    if (printer.transport === "lan") {
      if (!printer.host) return skippedResult("LAN printer has no IP address configured");
      return printToLan(printer, renderEscPos(shiftReportLines(data)));
    }
    if (!printer.deviceName) return skippedResult("USB printer has no device name configured");
    const raw = await printRawUsb(printer, renderEscPos(shiftReportLines(data)));
    if (raw.ok) return raw;
    return printHtml(printer.deviceName, shiftReportHtml(data));
  });
}
