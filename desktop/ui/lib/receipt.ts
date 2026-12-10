/**
 * Shared customer-receipt construction for orders that already exist in the
 * database (cashier reprint). The waiter's placement flow builds its receipt
 * from the in-memory cart instead — see `WaiterMenu.tsx`.
 */

export const RESTAURANT_INFO: ReceiptData["restaurant"] = {
  name: "ERAEVA CATERING SERVICES",
  branch: "AIRPORT",
  contact: "0729586892",
  address: "P.O BOX 75531-00200",
  city: "Nairobi",
  phone: "0712345678",
  tel: "0701315250",
  poweredBy: "Apydy Technologies",
  services:
    "AI Integration, IT Consulting, Hotel Systems, Supermarket Systems, Website Apps, Mobile Applications",
}

export interface ReceiptFromOrderOptions {
  /** Stamps the ticket with ** REPRINT COPY ** (never set for the waiter's original). */
  isReprint?: boolean
  /** Order number this one replaces, when it was issued against a voided order. */
  replacesOrderNumber?: number
}

/**
 * Maps a persisted `Order` (as returned by `GET /orders`) onto `ReceiptData`.
 * Line math mirrors the Cashier details dialog: the stored `item.price` is the
 * portion-resolved unit price, and charged starch/vegetable selections are
 * added on top per unit. One starch/vegetable is served per unit of the main
 * dish, so the accompaniment quantity is the line quantity — the receipt must
 * say "3 x Dry Fish / Ugali x3", not "3 x Dry Fish / Ugali".
 */
export function receiptFromOrder(order: Order, opts: ReceiptFromOrderOptions = {}): ReceiptData {
  const items: ReceiptItem[] = (order.OrderItem ?? []).map((item) => {
    const starch = item.Starch
    const vegetable = item.Vegetable
    const unitPrice = Number(item.price)
    const starchPrice = Number(starch?.price ?? 0)
    const vegetablePrice = Number(vegetable?.price ?? 0)
    const accompaniments: ReceiptAccompaniment[] = [
      ...(starch ? [{ name: starch.name, charged: starchPrice > 0, price: starchPrice, qty: item.qty }] : []),
      ...(vegetable ? [{ name: vegetable.name, charged: vegetablePrice > 0, price: vegetablePrice, qty: item.qty }] : []),
    ]
    return {
      name: item.name,
      accompaniments,
      qty: item.qty,
      unitPrice,
      lineTotal: (unitPrice + starchPrice + vegetablePrice) * item.qty,
    }
  })

  // Prefer the number embedded in the order payload (works even when the void
  // belongs to a shift/page that is not loaded); fall back to the caller.
  const replacesOrderNumber = opts.replacesOrderNumber ?? order.voidedOrder?.orderNumber

  return {
    ticket: "customer",
    order: {
      id: order.id,
      number: order.orderNumber,
      mealType: order.mealType,
      createdAt: order.createdAt,
      paymentMethod: order.paymentMethod,
      ...(replacesOrderNumber != null ? { replacesOrderNumber } : {}),
    },
    restaurant: { ...RESTAURANT_INFO },
    waiter: { name: order.User?.name ?? "—" },
    items,
    totals: {
      itemsPrice: Number(order.itemsPrice),
      shippingPrice: Number(order.shippingPrice),
      taxPrice: Number(order.taxPrice),
      totalPrice: Number(order.totalPrice),
    },
    barcode: String(order.orderNumber),
    ...(opts.isReprint ? { isReprint: true } : {}),
  }
}
