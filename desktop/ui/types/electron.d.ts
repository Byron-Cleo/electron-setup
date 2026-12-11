interface Accompaniment {
  id: string
  name: string
  category: string
  description: string | null
  price: number | null
  image: string
  isDefault: boolean
  createdAt: string
  /** Dish this side draws stock from. Null = unlinked, always available. */
  linkedMenuId?: string | null
  /** Plates still sellable from the linked dish; null when unlinked. */
  availablePlates?: number | null
}

interface AccompanimentCreateData {
  name: string
  category: string
  description?: string
  price?: number
  image?: string
  isDefault?: boolean
  /** Link this side to a dish so selling it consumes that dish's stock. */
  linkedMenuId?: string | null
}

type AccompanimentUpdateData = Partial<AccompanimentCreateData>;

interface MealType {
  id: string;
  name: string;
  sortOrder: number;
}

interface MenuItem {
  id: string;
  name: string;
  slug: string;
  category: string;
  images: string[];
  stock: number;
  price: number;
  availablePlates?: number;
  /** Plates currently held back from selling by an active pause. */
  pausedPlates?: number;
  numReviews: number;
  isAvailable: boolean;
  banner: string | null;
  createdAt: string;
  hasStarch: boolean;
  hasVegetable: boolean;
  starchId: string | null;
  vegetableId: string | null;
  mealTypes: string[];
  starch: { name: string; price: number } | null;
  vegetable: { name: string; price: number } | null;
  /** True when this dish sells in sizes (e.g. Fried Eggs 1pc / 2pc). */
  hasPortion?: boolean;
  /** The portion preselected in the detail panel. */
  defaultPortionId?: string | null;
  /** How many servings one add adds, following the selected portion. */
  defaultQty?: number;
  portionOptions?: MenuPortionOption[];
  /** Plates of the supply pool one serving of this dish consumes. */
  platesPerServing?: number;
  /** How many servings the pool can still cover: floor(plates / factor). */
  sellableServings?: number;
  /**
   * Engine of the batches actually feeding this dish right now, read from the
   * live pool rather than the supply's current setting. `"MIXED"` when both
   * allocated and shared batches contribute; absent when the dish is sold out.
   */
  sellingMode?: MenuSellingEngine;
  /** Plates currently supplied by ALLOCATED batches (reserved for this dish). */
  allocatedPlates?: number;
  /** Plates currently supplied by SHARED batches (common pool). */
  sharedPlates?: number;
  /** Names of the stock supplies this dish can be made from. */
  supplyNames?: string[];
  /**
   * False = direct-sale item: no cooking batches, stock is the admin-keyed
   * ledger, decremented per sale. True/undefined = cooked dish (pool engine).
   */
  requiresCooking?: boolean;
}

/**
 * A portion as the dish editor sends it. `id` is present when the option
 * already exists (so it is updated in place) and absent for a new one.
 */
interface PortionInput {
  id?: string;
  name: string;
  price: number;
  platesPerServing: number;
  isDefault?: boolean;
}

interface MenuCreateData {
  name: string;
  slug?: string;
  category: string;
  stock?: number;
  price: number;
  images?: string[];
  mealTypes: string[];
  hasStarch?: boolean;
  hasVegetable?: boolean;
  starchId?: string | null;
  vegetableId?: string | null;
  /** False = direct-sale item; `stock` is only accepted for these. */
  requiresCooking?: boolean;
  /** Dish-owned portion options (Fried Eggs 1pc / 2pc). Omit to leave them alone. */
  portions?: PortionInput[];
}

type MenuUpdateData = Partial<MenuCreateData>;

interface OrderAccompaniment {
  id: string;
  name: string;
  category: string;
  price: number | null;
  isDefault: boolean;
  /** Dish this side draws stock from (set when linked). */
  linkedMenuId?: string | null;
}

interface OrderLineItem {
  menuItem: MenuItem;
  quantity: number;
  starch: OrderAccompaniment | null;
  vegetable: OrderAccompaniment | null;
  /** Size chosen for this line. Part of the line identity, not the dish. */
  portion: MenuPortionOption | null;
}

interface OrderItemAccompaniment {
  id: string;
  name: string;
  category: string;
  description: string | null;
  price: number | null;
  image: string;
  isDefault: boolean;
}

interface OrderItem {
  orderId: string;
  menuId: string;
  qty: number;
  price: number;
  name: string;
  slug: string;
  image: string;
  starchId: string | null;
  vegetableId: string | null;
  /** Portion chosen for this line (1pc / 2pc). Null when the dish has none. */
  portionId: string | null;
  Portion?: OrderItemAccompaniment | null;
  Starch?: OrderItemAccompaniment | null;
  Vegetable?: OrderItemAccompaniment | null;
}

interface Order {
  id: string;
  orderNumber: number;
  userId: string;
  paymentMethod: string;
  itemsPrice: number;
  shippingPrice: number;
  taxPrice: number;
  totalPrice: number;
  isPaid: boolean;
  paidAt: string | null;
  isDelivered: boolean;
  deliveredAt: string | null;
  createdAt: string;
  mealType: string;
  isVoid: boolean;
  voidReason: string | null;
  voidedAt: string | null;
  voidedById: string | null;
  voidedOrderId: string | null;
  /** The voided order this one replaces, when linked. */
  voidedOrder?: { id: string; orderNumber: number } | null;
  paymentType: string | null;
  batchId: string | null;
  /** The cashier who cleared (paid) the order; null when it was never paid. */
  paidById: string | null;
  paidBy?: { id: string; name: string } | null;
  /** M-Pesa portion when paymentMethod = "mpesa-cash-partial"; null otherwise. */
  mpesaAmount: number | null;
  /** Cash portion when paymentMethod = "mpesa-cash-partial"; null otherwise. */
  cashAmount: number | null;
  shiftId: string | null;
  unpaidAcknowledged: boolean;
  unpaidAcknowledgedAt: string | null;
  unpaidAcknowledgedById: string | null;
  customerId: string | null;
  customerAssignedById: string | null;
  customerAssignedAt: string | null;
  Customer?: { id: string; name: string; phone: string | null } | null;
  /** Omitted on lean list rows; present on a single fetched order. */
  OrderItem?: OrderItem[];
  User?: { name: string } | null;
}

interface CreateOrderItemData {
  menuId: string;
  qty: number;
  price: number;
  name: string;
  slug: string;
  image: string;
  starchId?: string | null;
  vegetableId?: string | null;
  /** Part of the line's identity: 1pc and 2pc are different lines. */
  portionId?: string | null;
}

/**
 * One dish the order could not be filled for. `available` is what the pool can
 * actually serve right now, so the waiter can see the real ceiling rather than
 * just being told "no".
 */
interface StockShortfall {
  menuId: string;
  name: string;
  requested: number;
  available: number;
  platesPerServing: number;
  /** Plates withheld by an active selling pause (0 when the dish is simply out). */
  paused: number;
}

interface CreateOrderData {
  userId: string;
  items: CreateOrderItemData[];
  mealType: string;
  voidedOrderId?: string;
}

interface ReceiptAccompaniment {
  name: string;
  charged: boolean;
  price: number;
  qty?: number;
  note?: boolean;
}

interface ReceiptItem {
  name: string;
  accompaniments: ReceiptAccompaniment[];
  qty: number;
  unitPrice: number;
  lineTotal: number;
}

interface ReceiptOrderInfo {
  id: string;
  number: number;
  mealType: string;
  createdAt: string;
  paymentMethod: string;
  replacesOrderNumber?: number;
}

interface ReceiptTotals {
  itemsPrice: number;
  shippingPrice: number;
  taxPrice: number;
  totalPrice: number;
}

interface ReceiptData {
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

interface PrintResult {
  ok: boolean;
  error?: string;
  skipped?: boolean;
  reason?: string;
}

interface User {
  id: string;
  name: string;
  email: string | null;
  emailVerified: string | null;
  image: string | null;
  role: "admin" | "manager" | "waiter" | "store" | "kitchen" | "cashier";
  roles: ("admin" | "manager" | "waiter" | "store" | "kitchen" | "cashier")[];
  isActive: boolean;
  platform: string | null;
  address: unknown;
  paymentMethod: string | null;
  createdAt: string;
  updatedAt: string;
}

interface LoginResponse {
  user: User;
}

type AdminUserRole = "admin" | "manager" | "waiter" | "cashier" | "store" | "kitchen";

interface AdminUser {
  id: string;
  name: string;
  email: string | null;
  role: AdminUserRole;
  roles: AdminUserRole[];
  isActive: boolean;
  hasPin: boolean;
  platform: string | null;
  createdAt: string;
  updatedAt: string;
}

interface AdminUserCreateData {
  name: string;
  email: string | null;
  pin: string;
  role: AdminUserRole;
  roles?: AdminUserRole[];
  isActive?: boolean;
}

interface AdminUserUpdateData {
  name?: string;
  email?: string | null;
  pin?: string;
  role?: AdminUserRole;
  roles?: AdminUserRole[];
  isActive?: boolean;
}

interface StockSupply {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  unit: "KG" | "PKT" | "L" | "ML" | "PCS";
  currentStock: number;
  reorderLevel: number | null;
  image: string | null;
  isMenuStock: boolean;
  platesPerUnit: number | null;
  isActive: boolean;
  /** How this supply becomes sellable. Declared at stock entry; see SellingMode. */
  sellingMode?: SellingMode;
  /** KEYED only: the hand-keyed pool value (plates). */
  keyedStock?: number;
  /** Parent KEYED supply this item is sourced from (e.g. Pancake Eggs <- Eggs). */
  sourceSupplyId?: string | null;
  sourceSupplyName?: string | null;
  sourceSupply?: { id: string; name: string; keyedStock: number; sellingMode: SellingMode; unit: string } | null;
  /** Sourced balance allocated/approved from the parent (pieces). */
  sourcedStock?: number;
  createdAt: string;
  updatedAt: string;
  menus?: { id: string; name: string }[];
  departments?: Department[];
}

interface StockSupplyCreateData {
  name: string;
  slug?: string;
  description?: string;
  unit: "KG" | "PKT" | "L" | "ML" | "PCS";
  currentStock?: number;
  reorderLevel?: number;
  isMenuStock?: boolean;
  menuIds?: string[];
  departmentIds?: string[];
  sellingMode?: SellingMode;
  sourceSupplyId?: string | null;
}

interface StockSupplyUpdateData {
  name?: string;
  slug?: string;
  description?: string;
  unit?: "KG" | "PKT" | "L" | "ML" | "PCS";
  currentStock?: number;
  reorderLevel?: number;
  isActive?: boolean;
  isMenuStock?: boolean;
  menuIds?: string[];
  departmentIds?: string[];
  sellingMode?: SellingMode;
  sourceSupplyId?: string | null;
}

type StockRequestStatus = "PENDING" | "PARTIAL" | "COMPLETED";

interface StockRequestItem {
  id: string;
  stockRequestId: string;
  stockSupplyId: string;
  quantityRequested: number;
  quantityDelivered: number;
  createdAt: string;
  updatedAt: string;
  stockSupply: StockSupply;
}

interface StockRequest {
  id: string;
  requestedById: string;
  department: string;
  status: StockRequestStatus;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  requestedBy: { id: string; name: string };
  items: StockRequestItem[];
  fulfillments?: StockFulfillment[];
}

interface CreateStockRequestData {
  requestedById: string;
  department: string;
  notes?: string;
  items: { stockSupplyId: string; quantityRequested: number }[];
}

interface FulfillStockRequestData {
  fulfilledById: string;
  notes?: string;
  items: { stockRequestItemId: string; quantityDelivered: number }[];
}

interface AdjustStockRequestData {
  adjustedById: string;
  notes?: string;
  items: { stockRequestItemId: string; quantityRequested: number }[];
}

/** Uncooked stock handed back to the store — direct return or adjust-below-delivered. */
interface StockReturn {
  id: string;
  stockSupplyId: string;
  stockRequestItemId: string | null;
  quantityReturned: number;
  returnedById: string;
  notes: string | null;
  createdAt: string;
  stockSupply: { id: string; name: string; unit: string };
  returnedBy: { id: string; name: string };
  stockRequestItem?: { id: string; stockRequestId: string } | null;
}

interface ReturnToStoreData {
  stockSupplyId: string;
  quantityReturned: number;
  returnedById: string;
  notes?: string;
}

/** Plates held back from selling — per ALLOCATED split, per SHARED batch, or per KEYED scope. */
interface SellingPause {
  id: string;
  shiftId: string | null;
  operationDay: string;
  menuId: string;
  cookingRecordId: string | null;
  sellingMode: "ALLOCATED" | "SHARED" | "KEYED";
  pausedPlates: number;
  active: boolean;
  reason: string | null;
  pausedById: string;
  createdAt: string;
  updatedAt: string;
  Menu: { id: string; name: string };
  CookingRecord: { id: string; batchNumber: number; stockSupplyId: string; sellingMode: string } | null;
  PausedBy: { id: string; name: string };
}

interface SellingPauseCreateData {
  pausedById: string;
  menuId: string;
  cookingRecordId?: string | null;
  sellingMode: "ALLOCATED" | "SHARED" | "KEYED";
  pausedPlates: number;
  shiftId?: string | null;
  reason?: string | null;
}

interface SellingPauseUpdateData {
  pausedById: string;
  pausedPlates?: number;
  active?: boolean;
  reason?: string | null;
}

interface Department {
  id: string;
  name: string;
  description: string | null;
  createdAt: string;
  updatedAt: string;
  DepartmentStockSupply?: DepartmentStockSupply[];
}

interface DepartmentStockSupply {
  id: string;
  departmentId: string;
  stockSupplyId: string;
  createdAt: string;
  stockSupply?: { id: string; name: string; unit: string; currentStock?: number };
}

interface CreateDepartmentData {
  name: string;
  description?: string;
}

type UpdateDepartmentData = Partial<CreateDepartmentData>;

interface Customer {
  id: string;
  name: string;
  phone: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  openOrderCount?: number;
  outstandingTotal?: number;
}

/** A customer row in the list endpoint, with the computed balance columns. */
type CustomerRowData = Customer;

/** Ledger rows returned by GET /api/customers/:id, split into the three groups. */
type LedgerOrderRow = Order & {
  replacedByOrderNumber: number | null;
  shift?: { type: string; operationDay: string } | null;
};

type CustomerDetailData = Omit<Customer, "openOrderCount" | "outstandingTotal"> & {
  orders?: LedgerOrderRow[];
  settledOrders?: LedgerOrderRow[];
  cancelledOrders?: LedgerOrderRow[];
  openOrderCount?: number;
  outstandingTotal?: number;
};

interface Category {
  id: string;
  name: string;
  displayOrder: number;
  createdAt: string;
  updatedAt: string;
}

interface CreateCategoryData {
  name: string;
  displayOrder?: number;
}

type UpdateCategoryData = Partial<CreateCategoryData>;

interface StockFulfillment {
  id: string;
  stockRequestId: string;
  fulfilledById: string;
  notes: string | null;
  createdAt: string;
  fulfilledBy: { id: string; name: string };
  items: StockFulfillmentItem[];
}

interface StockFulfillmentItem {
  id: string;
  stockFulfillmentId: string;
  stockRequestItemId: string;
  quantityDelivered: number;
  createdAt: string;
}

interface CookingRecordMenu {
  id: string;
  cookingRecordId: string;
  menuId: string;
  platesAllocated: number;
  platesRemaining: number;
  /** Go-live only: plates sold off-system before keying in. */
  platesPreSystemSold: number;
  createdAt: string;
  menu: { id: string; name: string; slug: string; images: string[] };
}

interface CookingRecord {
  id: string;
  stockSupplyId: string;
  quantityCooked: number;
  platesExpected: number;
  platesActual: number | null;
  /** Go-live only: batch-level off-system plates sold before keying (SHARED). */
  platesPreSystemSold: number;
  /** Engine frozen onto this batch at cook time. */
  sellingMode: SellingMode;
  cookedDate: string;
  cookedById: string;
  notes: string | null;
  createdAt: string;
  disposed: boolean;
  disposedAt: string | null;
  batchNumber: number | null;
  stockSupply: {
    id: string;
    name: string;
    unit: string;
    platesPerUnit: number | null;
    menus: { menu: { id: string; name: string; slug: string; images: string[] } }[];
  };
  cookedBy: { id: string; name: string };
  cookingRecordMenus: CookingRecordMenu[];
  availablePlates?: number;
  /** Plates of THIS batch already sold, keyed by menu id (batch-scoped). */
  batchSoldByMenu?: Record<string, number>;
  /** The shift currently operating (window contains now); used for carry-over vs fresh. */
  shift?: {
    id: string;
    type: string;
    autoOpenTime: string;
    autoCloseTime: string;
  } | null;
  /** The shift this batch was cooked in — the carry-over origin. */
  cookedInShift?: {
    id: string;
    type: string;
    autoOpenTime: string;
    autoCloseTime: string;
  } | null;
}

interface CreateCookingRecordData {
  stockSupplyId: string;
  quantityCooked: number;
  platesActual?: number;
  cookedById: string;
  notes?: string;
  /** Go-live only: off-system plates sold before keying (SHARED batches only). */
  preSystemSold?: number;
}

interface UpdateCookingRecordData {
  quantityCooked?: number;
  platesActual?: number;
  notes?: string;
  /** Go-live only: off-system plates sold before keying (SHARED batches only). */
  preSystemSold?: number;
}

interface AllocateCookingRecordData {
  allocations: { menuId: string; plates: number; preSystemSold?: number }[];
}

interface CookedMenuItem {
  id: string;
  name: string;
  stock: number;
  cookedDate: string;
  /** True once this batch has been disposed/wasted; blocks further assignment. */
  disposed?: boolean;
  disposedAt?: string | null;
  shiftId?: string | null;
  shiftType?: string | null;
  operationDay?: string | null;
  cookedAt?: string;
  batchNumber?: number | null;
  quantityCooked: number;
  produced: number;
  stockSupply: {
    id: string;
    name: string;
    unit: string;
    platesPerUnit: number | null;
    image: string | null;
  } | null;
  menus: {
    menuId: string;
    menuName: string;
    allocated: number;
    remaining: number;
    /** Plates actually sold off this batch for this dish (ledger-derived). */
    sold?: number;
  }[];
  cooking: {
    totalProduced: number;
    totalAssigned: number;
    /** How much MORE can be allocated to dishes (produced − assigned). */
    totalAvailable: number;
    totalSold?: number;
    /** What a waiter can still order from this batch. */
    sellableRemaining?: number;
    assignmentCapacity?: number;
  };
  /** Engine frozen onto this batch when it was cooked. */
  sellingMode?: SellingMode;
  /** False for a shared pool, which has no allocation step. */
  canAssign?: boolean;
  platesRemaining: number;
  cookingRecords: {
    id: string;
    menuId: string;
    cookedDate: string;
    plates: number;
    platesRemaining: number;
  }[];
}

interface KitchenStockItem {
  id: string;
  name: string;
  slug: string;
  unit: string;
  isMenuStock: boolean;
  platesPerUnit: number | null;
  /** Engine that will be frozen onto a new batch: ALLOCATED or SHARED. */
  sellingMode?: SellingMode;
  image: string | null;
  menus: { id: string; name: string; slug: string; images: string[] }[];
  totalOrdered: number;
  totalCooked: number;
  rawStockPending: number;
  totalPlatesProduced: number;
  lastCookedDate: string | null;
  /** Shift type (DAY/NIGHT) of the latest cooking record. */
  lastShiftType?: string | null;
  latestBatchNumber?: number | null;
}

interface KitchenInventory {
  id: string;
  name: string;
  unit: string;
  isMenuStock: boolean;
  platesPerUnit: number | null;
  menus: { id: string; name: string }[];
  totalReceived: number;
  totalCooked: number;
  kitchenInventory: number;
}

/**
 * How a cooked batch becomes sellable. Frozen onto the batch at cook time so
 * reconfiguring a supply later cannot reinterpret an existing tray.
 *  - ALLOCATED: a manager splits the pool per dish; only allocated stock sells.
 *  - SHARED: the whole pool sells through every dish on the supply, unallocated.
 *  - KEYED: no cooking at all; the admin-keyed `keyedStock` is the pool, shared
 *    by every linked dish, adjusted by hand with an append-only audit trail.
 */
type SellingMode = "ALLOCATED" | "SHARED" | "KEYED";

/** The engine of live batches feeding a dish: a mode, both, or none. */
type MenuSellingEngine = SellingMode | "MIXED";

/** One portion option configured on a dish (e.g. Fried Eggs = 1pc / 2pc). */
interface MenuPortionOption {
  id: string;
  name: string;
  price: number;
  /** Plates of the supply's pool one serving of this portion consumes. */
  platesPerServing: number;
}

interface KitchenConfigItem {
  id: string;
  name: string;
  unit: ItemUnit;
  image: string | null;
  currentStock: number;
  reorderLevel: number | null;
  isMenuStock: boolean;
  platesPerUnit: number | null;
  sellingMode: SellingMode;
  /** KEYED supplies only: the hand-keyed sellable pool (plates). */
  keyedStock: number;
  /** Total sourced/allocated to child supplies (e.g. Pancake Eggs). */
  sourcedChildrenTotal?: number;
  /** keyedStock + sourcedChildrenTotal (total eggs on hand). */
  keyedTotal?: number;
  menus: {
    id: string;
    name: string;
    /** Plates one serving of this dish consumes. 0.5 = a half portion. */
    platesPerServing: number;
    /** Held back from this supply's SHARED pool (any factor is allowed if false). */
    excludedFromSharedPool?: boolean;
    hasPortion?: boolean;
    portions?: MenuPortionOption[];
  }[];
}

interface KitchenConfigData {
  platesPerUnit?: number;
  sellingMode?: SellingMode;
  /**
   * Per-dish consumption rates, e.g. Boiled Meat Half = 0.5 / Full = 1.
   * `excludedFromSharedPool` withholds a dish from the supply's SHARED pool
   * while leaving the engine shared for the rest.
   */
  menuFactors?: { menuId: string; platesPerServing: number; excludedFromSharedPool?: boolean }[];
}

/**
 * One append-only entry in a KEYED supply's audit trail. `amount` is the pool
 * value *after* the change; `delta` is signed (positive = top-up / Received,
 * negative = reduction / Adjustment).
 */
interface StockAdjustment {
  id: string;
  action: "KEY" | "ADJUST";
  delta: number;
  amountBefore: number;
  amountAfter: number;
  reason: string | null;
  createdAt: string;
  userId: string | null;
  userName: string | null;
}

type PosPrinterTransport = "usb" | "lan";
type PosPrinterRole = "customer" | "kitchen" | "bar";

interface PosPrinter {
  id: string;
  name: string;
  transport: PosPrinterTransport;
  role: PosPrinterRole;
  deviceName?: string;
  host?: string;
  port?: number;
}

interface PosPrinterConfig {
  printers: PosPrinter[];
}

interface PrinterStatus {
  online: boolean | null;
  reason: string;
}

interface ServerConfig {
  serverUrl?: string;
}

interface ServerStatus {
  online: boolean | null;
  reason: string;
}

type ShiftType = string;

interface ShiftSnapshot {
  id: string;
  shiftId: string;
  menuId: string;
  openingPlates: number;
  closingStockAtManualClose: number | null;
  closingStockAtAutoClose: number | null;
  platesSold: number;
  platesSoldAtAutoClose: number | null;
  platesWasted: number;
  driftMinutes: number | null;
  menu: {
    id: string;
    name: string;
  };
}

interface Shift {
  id: string;
  type: ShiftType;
  operationDay: string;
  autoOpenTime: string;
  autoCloseTime: string;
  isOpen: boolean;
  createdAt: string;
  finalClosedById: string | null;
  finalClosedBy?: {
    id: string;
    name: string;
  } | null;
  snapshots: ShiftSnapshot[];
  orders?: Order[];
  declaredCash: number | null;
  declaredMpesa: number | null;
  finalClosedAt: string | null;
  finalCloseSource: string | null;
  autoClosed: boolean;
  autoClosedAt: string | null;
  orderCount?: number;
  voidCount?: number;
  /** Non-void orders that are not paid yet. */
  unpaidOrders?: number;
  revenue?: number;
  /** Non-void order amount — paid + outstanding. Shown in the shift list. */
  revenueTotal?: number;
  /** Unpaid portion of revenueTotal. */
  outstanding?: number;
  /** System-marked (unassigned) outstanding amount. */
  unassignedOutstanding?: number;
  driftMinutes?: number | null;
}

interface AutoCloseResult {
  closed: number;
  shifts: Shift[];
}

interface StockRemainingUnassignedBatch {
  cookingRecordId: string;
  stockSupplyId: string;
  stockSupplyName: string;
  sellingMode: SellingMode;
  totalProduced: number;
  totalAssigned: number;
  unassigned: number;
  expired: boolean;
  validUnassigned: number;
  sellingNow: number;
  soldTotal: number;
  cookedAt: string;
  batchNumber: number | null;
  shiftId: string | null;
  shiftType: string | null;
  operationDay: string | null;
  autoOpenTime: string | null;
  autoCloseTime: string | null;
  linkableMenus: string[];
  menus: {
    menuId: string;
    menuName: string;
    platesAllocated: number;
    platesSold: number;
  }[];
}

interface WastedStockBatch {
  cookingRecordId: string;
  stockSupplyId: string;
  stockSupplyName: string;
  totalProduced: number;
  totalAssigned: number;
  soldTotal: number;
  wastedQty: number;
  cookedAt: string;
  disposedAt: string;
  shiftId: string | null;
  shiftType: string | null;
  operationDay: string | null;
  autoOpenTime: string | null;
  autoCloseTime: string | null;
}

interface WastedStock {
  wastedBatches: WastedStockBatch[];
}

interface StockRemainingCycle {
  cycleStart: string;
  cycleEnd: string;
  operationDay: string;
}

interface AssignedLeftoverRow {
  key: string;
  engine: SellingMode;
  menuId: string | null;
  menuName: string | null;
  linkedMenuNames: string[];
  stockSupplyId: string;
  stockSupplyName: string;
  operationDay: string | null;
  shiftType: ShiftType | null;
  cookedAt: string;
  assigned: number;
  sold: number;
  remaining: number;
  batchCount: number;
  batchNumbers: number[];
  /** Cooking-record ids aggregated into the row — pause/resume hook. */
  batchIds: string[];
  /** Plates of this row held by active selling pauses (carried forward). */
  pausedPlates?: number;
}

interface AdjustableStockRow {
  engine: SellingMode;
  kind: "carry" | "cooked";
  menuId: string | null;
  menuName: string | null;
  linkedMenuNames: string[];
  stockSupplyId: string;
  stockSupplyName: string;
  openingStock: number;
  liveStock: number;
}

interface AdjustableStock {
  currentShift: { id: string; type: string; operationDay: string } | null;
  sourceDate: string | null;
  sourceShiftType: "DAY" | "NIGHT" | null;
  currentOperationDay: string | null;
  rows: AdjustableStockRow[];
}

interface AssignedLeftovers {
  cycle: StockRemainingCycle | null;
  currentOperationDay: string | null;
  current: AssignedLeftoverRow[];
  previous: AssignedLeftoverRow[];
  unassigned: StockRemainingUnassignedBatch[];
}

interface VoidReportWaiter {
  waiterId: string;
  name: string;
  totalOrders: number;
  voidedOrders: number;
  replacedVoids: number;
  pendingVoids: number;
  voidRate: string;
  commonReasons: string[];
}

interface CustomerOutstandingRow {
  customerId: string | null;
  customerName: string;
  phone: string | null;
  orders: number;
  outstanding: number;
  lastOrderAt: string;
}

/** Unpaid order with no customer assigned — the cashier cannot reconcile it. */
interface SystemMarkedRow {
  waiterId: string;
  waiterName: string;
  orders: number;
  outstanding: number;
  lastOrderAt: string;
}

/** One pending order behind a customer (or waiter) balance in the outstanding report. */
interface OutstandingOrderRow {
  id: string;
  orderNumber: number;
  customerId: string | null;
  customerName: string;
  customerPhone: string | null;
  waiterId: string;
  waiterName: string;
  /** The cashier/manager who marked the order unpaid — null when system marked. */
  cashierId: string | null;
  cashierName: string | null;
  unpaidAcknowledged: boolean;
  totalPrice: number;
  createdAt: string;
  mealType: string;
  paymentMethod: string;
}

interface CustomersOutstandingReport {
  shiftType: string | null;
  from: string | null;
  to: string | null;
  totals: {
    /** All unpaid non-void orders (customer-assigned + system marked). */
    outstanding: number;
    orders: number;
    customers: number;
    shifts: number;
    customerOrders: number;
    customerOutstanding: number;
    unassignedOrders: number;
    unassignedOutstanding: number;
  };
  customers: CustomerOutstandingRow[];
  systemMarked: SystemMarkedRow[];
  /** Individual pending orders — only returned when a customer/waiter drill-down is requested. */
  orders?: OutstandingOrderRow[];
}

interface ShiftReportMeta {
  id: string;
  type: ShiftType;
  operationDay: string;
  autoOpenTime: string;
  autoCloseTime: string;
  openingDriftMinutes: number | null;
  closingDriftMinutes: number | null;
  driftMinutes: number;
  isOpen: boolean;
  autoClosed?: boolean;
  autoClosedAt?: string | null;
  finalClosedAt?: string | null;
  finalCloseSource?: string | null; // "AUTO" | "MANUAL" | "FORCED" (drift deadline reached)
  finalClosedBy?: { id: string; name: string } | null;
}

interface ShiftPlateMovementRow {
  menuId: string;
  menuName: string;
  sellingMode?: SellingMode | "MIXED";
  openingPlates: number;
  platesCooked: number;
  /** Units keyed in while the shift ran: direct-sale top-ups, or a keyed
   * supply's net movement (a reduction shows as a negative figure). */
  platesReceived: number;
  requiresCooking: boolean;
  isDirectSale: boolean;
  platesSold: number;
  platesSoldAtAutoClose: number | null;
  /** Go-live off-system plates folded into platesSold (no revenue). */
  soldPreSystem: number;
  driftSold: number | null;
  closingStock: number;
  platesWasted: number;
  closingStockAtAutoClose: number | null;
  driftMinutes: number | null;
  closingStockAtManualClose: number | null;
  isLiveCurrent?: boolean;
  /** Shared-mirror rows are shown but skipped by the totals. */
  isSharedMirror?: boolean;
}

interface ShiftRevenueEntry {
  orders: number;
  total: number;
}

interface ShiftRevenueWithOutstandingEntry {
  orders: number;
  paid: number;
  outstanding: number;
  total: number;
}

interface ShiftRevenueWithOutstanding {
  [mealType: string]: ShiftRevenueWithOutstandingEntry;
}

interface ShiftProduction {
  totalCost: number;
  totalSales: number;
  variance: number;
  profitMargin: string;
}

interface ShiftUnassignedCarryOverBatch {
  stockSupplyName: string;
  totalProduced: number;
  totalAssigned: number;
  unassigned: number;
}

interface ShiftSalesByDishAddOn {
  name: string;
  qty: number;
  amount: number;
}

interface ShiftSalesByDishRow {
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

interface ShiftSalesByDishTotals {
  quantity: number;
  paid: number;
  outstanding: number;
  total: number;
}

interface ShiftSalesByDishPeriod {
  mealType: string;
  rows: ShiftSalesByDishRow[];
  totals: ShiftSalesByDishTotals;
}

interface ShiftSalesByDish {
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

interface ShiftReport {
  shift: ShiftReportMeta;
  plateMovement: ShiftPlateMovementRow[];
  revenue: Record<string, ShiftRevenueEntry> & { total: number };
  revenueWithOutstanding?: ShiftRevenueWithOutstanding;
  salesByDish: ShiftSalesByDish;
  production: ShiftProduction;
  summary: {
    totalOrders: number;
    voidedOrders: number;
    firstOrderAt?: string | null;
    lastOrderAt?: string | null;
  };
  drift: {
    minutes: number;
    records: {
      menuName: string;
      quantityCooked: number;
      platesProduced: number;
      costPrice: number;
    }[];
  };
  unassignedCarryOver: {
    total: number;
    batches: ShiftUnassignedCarryOverBatch[];
  };
  unassignedOutgoing: {
    total: number;
    batches: ShiftUnassignedCarryOverBatch[];
  };
  payments: {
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

interface ShiftReportData {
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
    openingDriftMinutes: number | null;
    closingDriftMinutes: number | null;
    driftMinutes: number;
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
  production: {
    totalCost: number;
    totalSales: number;
    variance: number;
    profitMargin: string;
  };
  payments: {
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

interface MenuStockStatusItem {
  id: string;
  name: string;
  category: string;
  mealTypes: string[];
  produced: number;
  sold: number;
  assignable: number;
  remaining: number;
  opening: number;
}

interface MenuStockStatus {
  shift: { id: string; type: string; autoOpenTime: string } | null;
  mealType: string | null;
  selling: MenuStockStatusItem[];
  soldOut: MenuStockStatusItem[];
  runningLow: MenuStockStatusItem[];
}

interface ShiftConfig {
  id: string;
  type: string;
  autoOpenTime: string;
  autoCloseTime: string;
  isActive: boolean;
  manual: boolean;
  strictClose: boolean; // manual shifts: finalize exactly at autoCloseTime — no manager step, no drift
  maxDriftMinutes: number | null; // manual shifts: allowed drift past autoCloseTime; null = unlimited (red-flag default)
  anchorIntervalMinutes: number;
}

interface LiveEvent {
  type: string;
  orderId?: string;
  shiftId?: string;
  at?: string;
}

// Login-screen left panel media (admin-curated images + optional video).
type LoginMediaMode = "IMAGES" | "VIDEO";
type LoginVideoPlayback = "SINGLE_LOOP" | "PLAYLIST";

interface LoginMediaConfig {
  mode: LoginMediaMode;
  videoPlayback: LoginVideoPlayback;
  singleVideoId: string | null;
  slideIntervalSec: number;
}

// Effective display the login screen renders. When VIDEO is requested but no
// clip is playable the server answers IMAGES, so `mode` here is always safe.
interface LoginMediaDisplay {
  mode: LoginMediaMode;
  slideIntervalSec: number;
  videoPlayback: LoginVideoPlayback;
  singleVideo: { id: string; url: string } | null;
  images: string[];
  videos: { id: string; url: string }[];
}

interface LoginMediaLibraryImage {
  filePath: string;
  isActive: boolean;
}

interface LoginMediaVideo {
  id: string;
  url: string;
  isActive: boolean;
  sortOrder: number;
}

interface LoginMediaLibrary {
  config: LoginMediaConfig;
  images: LoginMediaLibraryImage[];
  videos: LoginMediaVideo[];
}

interface DashboardShift {
  id: string;
  type: string;
  operationDay: string;
  autoOpenTime: string;
  autoCloseTime: string;
}

interface DashboardDayPoint {
  date: string;
  label: string;
  value: number;
}

interface DashboardSummary {
  currentShift: DashboardShift | null;
  ordersSoFar: number;
  revenueSoFar: number;
  unpaidOutstanding: { count: number; total: number };
  last7Days: DashboardDayPoint[];
}

// Global app settings singleton (id = 1).
type MenuLayout = "LIST" | "GRID";

interface SystemSettings {
  id: number;
  showGoLiveInput: boolean;
  waiterMenuLayout: MenuLayout | null;
}

interface SystemSettingsUpdate {
  showGoLiveInput?: boolean;
  waiterMenuLayout?: MenuLayout | null;
}

interface ElectronAPI {
  subscribeStatistics: (callback: (statistics: unknown) => void) => void;
  getStaticData: () => void;
  app: {
    quit: () => Promise<void>;
  };
  mealType: {
    getAll: () => Promise<MealType[]>;
    getById: (id: string) => Promise<MealType>;
    create: (data: { name: string; sortOrder?: number }) => Promise<MealType>;
    update: (id: string, data: { name?: string; sortOrder?: number }) => Promise<MealType>;
    delete: (id: string) => Promise<{ message: string }>;
  };
  menu: {
    getAll: () => Promise<MenuItem[]>;
    getById: (id: string) => Promise<MenuItem>;
    getByMealType: (mealType: string) => Promise<MenuItem[]>;
    listImages: () => Promise<{ images: string[] }>;
    create: (data: MenuCreateData) => Promise<MenuItem>;
    update: (id: string, data: MenuUpdateData) => Promise<MenuItem>;
    delete: (id: string) => Promise<{ message: string }>;
    getRunningLowCount: () => Promise<{ count: number }>;
    getCookedMenus: (date?: string) => Promise<CookedMenuItem[]>;
  };
  auth: {
    login: (pin: string) => Promise<LoginResponse>;
    logout: () => Promise<{ message: string }>;
  };
  stockSupply: {
    getAll: (departmentId?: string) => Promise<StockSupply[]>;
    getById: (id: string) => Promise<StockSupply>;
    create: (data: StockSupplyCreateData) => Promise<StockSupply>;
    update: (id: string, data: StockSupplyUpdateData) => Promise<StockSupply>;
    delete: (id: string) => Promise<{ message: string; id: string }>;
    getLowStockCount: () => Promise<{ count: number }>;
    getStockCount: () => Promise<{ count: number }>;
    getKitchenInventory: (id: string) => Promise<KitchenInventory>;
    getLowStock: () => Promise<StockSupply[]>;
  };
  stockRequest: {
    getAll: (status?: string) => Promise<StockRequest[]>;
    getById: (id: string) => Promise<StockRequest>;
    getPendingCount: () => Promise<{ count: number }>;
    getPartialCount: () => Promise<{ count: number }>;
    create: (data: CreateStockRequestData) => Promise<StockRequest>;
    fulfill: (id: string, data: FulfillStockRequestData) => Promise<StockRequest>;
    adjust: (id: string, data: AdjustStockRequestData) => Promise<StockRequest>;
  };
  stockReturn: {
    getAll: () => Promise<StockReturn[]>;
    create: (data: ReturnToStoreData) => Promise<StockReturn>;
  };
  sellingPause: {
    getAll: (params?: { active?: string; menuId?: string; cookingRecordId?: string; operationDay?: string; shiftId?: string }) => Promise<SellingPause[]>;
    create: (data: SellingPauseCreateData) => Promise<SellingPause>;
    update: (id: string, data: SellingPauseUpdateData) => Promise<SellingPause>;
    remove: (id: string, data: { pausedById: string }) => Promise<void>;
  };
  category: {
    getAll: () => Promise<Category[]>;
    create: (data: CreateCategoryData) => Promise<Category>;
    update: (id: string, data: UpdateCategoryData) => Promise<Category>;
    delete: (id: string) => Promise<void>;
  };
  department: {
    getAll: () => Promise<Department[]>;
    getById: (id: string) => Promise<Department>;
    create: (data: CreateDepartmentData) => Promise<Department>;
    update: (id: string, data: UpdateDepartmentData) => Promise<Department>;
    delete: (id: string) => Promise<{ message: string }>;
  };
  cookingRecord: {
    getAll: (stockSupplyId?: string) => Promise<CookingRecord[]>;
    getById: (id: string) => Promise<CookingRecord>;
    create: (data: CreateCookingRecordData) => Promise<CookingRecord>;
    delete: (id: string) => Promise<{ message: string }>;
    dispose: (id: string) => Promise<{ record: CookingRecord }>;
  };
  kitchen: {
    getConfig: () => Promise<KitchenConfigItem[]>;
    saveConfig: (id: string, data: KitchenConfigData) => Promise<KitchenConfigItem>;
    keyConfig: (id: string, amount: number, reason?: string, userId?: string) => Promise<StockAdjustment>;
    getAdjustments: (id: string) => Promise<StockAdjustment[]>;
    getInventoryList: () => Promise<KitchenStockItem[]>;
    getUnderproducedCount: () => Promise<{ count: number }>;
  };
  printer: {
    getConfig: () => Promise<PosPrinterConfig>;
    saveConfig: (config: PosPrinterConfig) => Promise<PosPrinterConfig>;
    listDevices: () => Promise<string[]>;
    checkStatus: (printer: PosPrinter) => Promise<PrinterStatus>;
    test: (printer: PosPrinter) => Promise<PrintResult>;
  };
  serverConfig: {
    getConfig: () => Promise<ServerConfig>;
    saveConfig: (config: ServerConfig) => Promise<ServerConfig>;
    test: () => Promise<ServerStatus>;
    getApiBase: () => Promise<string>;
    getApiOrigin: () => Promise<string>;
  };
  customer: {
    getAll: (q?: string) => Promise<CustomerRowData[]>;
    getById: (id: string) => Promise<CustomerDetailData>;
    create: (data: { name: string; phone?: string; notes?: string }) => Promise<Customer>;
    update: (id: string, data: { name?: string; phone?: string | null; notes?: string | null }) => Promise<Customer>;
    delete: (id: string) => Promise<{ message: string }>;
  };
  loginMedia: {
    getDisplay: () => Promise<LoginMediaDisplay>;
    getLibrary: () => Promise<LoginMediaLibrary>;
    saveConfig: (
      data: Partial<Omit<LoginMediaConfig, "singleVideoId">> & { singleVideoId?: string | null },
    ) => Promise<LoginMediaConfig>;
    saveSelection: (data: { activePaths: string[] }) => Promise<{ selected: number; total: number }>;
    orderVideos: (data: { ids: string[] }) => Promise<{ ok: boolean }>;
    toggleVideo: (id: string, data: { isActive: boolean }) => Promise<{ id: string; isActive: boolean }>;
    deleteVideo: (id: string) => Promise<{ message: string }>;
  };
  dashboard: {
    getSummary: () => Promise<DashboardSummary>;
  };
  systemSettings: {
    get: () => Promise<SystemSettings>;
    update: (data: SystemSettingsUpdate) => Promise<SystemSettings>;
  };
  order: {
    create: (data: CreateOrderData) => Promise<Order>;
    getAll: (params?: { orderNumber?: number; search?: string; operationDay?: string; limit?: number; offset?: number; lean?: boolean; unpaidOnly?: boolean; unpaidAcknowledged?: boolean; userId?: string }) => Promise<Order[]>;
    get: (orderId: string) => Promise<Order>;
    getCounts: (params?: { orderNumber?: number; search?: string; operationDay?: string; userId?: string }) => Promise<{ all: number; unpaid: number; mpesa: number; cash: number; partial: number; voided: number; markedUnpaid: number; batch: number }>;
    getWaiterSummary: (userId: string) => Promise<{ shiftId: string; shiftType: string; operationDay: string; total: number; paid: number; voided: number; paidAmount: number; pending: number; pendingAmount: number }[]>;
    getWaiterRoster: () => Promise<{ userId: string; name: string; orderCount: number; totalAmount: number; pendingCount: number; pendingAmount: number }[]>;
    getCount: () => Promise<{ count: number }>;
    getUnpaidCount: () => Promise<{ count: number }>;
    getPendingVoids: (userId: string) => Promise<Order[]>;
    void: (orderId: string, data: { voidedById: string; reason?: string; allowPastShift?: boolean }) => Promise<Order>;
    updatePayment: (orderId: string, data: { paymentMethod: "cash" | "mpesa" | "mpesa-cash-partial"; paymentType?: "SINGLE" | "BATCH"; batchId?: string; mpesaAmount?: number; cashAmount?: number; paidById?: string }) => Promise<Order>;
    markUnpaid: (orderId: string, data: { acknowledgedById: string; customerId?: string }) => Promise<Order>;
    unmarkUnpaid: (orderId: string) => Promise<Order>;
    assignCustomer: (orderId: string, data: { customerId: string; assignedById: string }) => Promise<Order>;
    unassignCustomer: (orderId: string) => Promise<Order>;
  };
  users: {
    getAll: () => Promise<AdminUser[]>;
    create: (data: AdminUserCreateData) => Promise<AdminUser>;
    update: (id: string, data: AdminUserUpdateData) => Promise<AdminUser>;
    delete: (id: string) => Promise<{ message: string }>;
  };
  print: {
    preview: (data: ReceiptData) => Promise<string>;
    receipt: (data: ReceiptData) => Promise<PrintResult>;
    previewShiftReport: (data: ShiftReportData) => Promise<string>;
    printShiftReport: (data: ShiftReportData) => Promise<PrintResult>;
  };
  menuExtra: {
    getStockStatus: (mealType?: string) => Promise<MenuStockStatus>;
    updateAvailability: (id: string, isAvailable: boolean) => Promise<MenuItem>;
    getAccompanimentImages: () => Promise<{ images: string[] }>;
  };
  accompaniment: {
    getAll: () => Promise<Accompaniment[]>;
    create: (data: AccompanimentCreateData) => Promise<Accompaniment>;
    update: (id: string, data: AccompanimentUpdateData) => Promise<Accompaniment>;
  };
  shift: {
    getCurrent: () => Promise<Shift | null>;
    getToClose: () => Promise<Shift | null>;
    get: (shiftId: string) => Promise<Shift>;
    list: (operationDay?: string) => Promise<Shift[]>;
    listByRange: (type: string, from: string, to: string) => Promise<Shift[]>;
    close: (shiftId: string, data: { finalClosedById: string; declaredCash?: number; declaredMpesa?: number; waste?: Array<{ menuId?: string; plates?: number }> }) => Promise<Shift>;
    autoClose: () => Promise<AutoCloseResult>;
  };
  report: {
    getShiftReport: (shiftId: string) => Promise<ShiftReport>;
    getWastedStock: () => Promise<WastedStock>;
    getVoidReport: (date: string, type?: string) => Promise<{ date: string; waiters: VoidReportWaiter[] }>;
    getCustomersOutstanding: (params: {
      type?: string;
      from?: string;
      to?: string;
      date?: string;
    }) => Promise<CustomersOutstandingReport>;
  };
  shiftConfig: {
    getAll: () => Promise<ShiftConfig[]>;
    create: (data: { type: string; autoOpenTime: string; autoCloseTime: string; manual?: boolean; anchorIntervalMinutes?: number }) => Promise<ShiftConfig>;
    update: (id: string, data: Partial<Omit<ShiftConfig, "id" | "type">> & { type?: string }) => Promise<ShiftConfig>;
    delete: (id: string) => Promise<{ success: boolean }>;
  };
  live: {
    onEvent: (callback: (event: LiveEvent) => void) => () => void;
  };
}

interface Window {
  electron: ElectronAPI;
}
