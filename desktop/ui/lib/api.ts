export function resolveApiOrigin(): string {
  if (import.meta.env.VITE_API_ORIGIN) return import.meta.env.VITE_API_ORIGIN
  // Browser: default to same-origin so the API follows whatever host the UI was
  // opened on (LAN IP, SSH tunnel localhost, Tailscale IP). Electron packaged
  // builds keep the localhost:3001 fallback.
  const loc = typeof window !== "undefined" ? window.location : undefined
  if (loc && /^https?:$/.test(loc.protocol)) return loc.origin
  return "http://localhost:3001"
}

const API_ORIGIN = resolveApiOrigin()
const API_BASE = import.meta.env.VITE_API_BASE ?? `${API_ORIGIN}/api`

// Runtime origin override. In a packaged Electron build the renderer image URLs
// must follow the server configured via Settings → Server Connection (which the
// main process resolves), not the build-time origin. module-level cache updated
// once the IPC round-trip completes; falls back to API_ORIGIN in dev/browser.
let runtimeApiOrigin: string | null = null

export async function loadApiOrigin(): Promise<string> {
  if (runtimeApiOrigin) return runtimeApiOrigin
  try {
    const origin = await window.electron?.serverConfig?.getApiOrigin()
    if (origin) {
      runtimeApiOrigin = origin.replace(/\/+$/, "")
      return runtimeApiOrigin
    }
  } catch {
    /* fall through to build-time origin */
  }
  return API_ORIGIN
}

loadApiOrigin()

// Forget the cached runtime origin so the next loadApiOrigin() re-reads it from
// the main process. Called after the server config changes so image URLs follow.
export function resetApiOrigin(): void {
  runtimeApiOrigin = null
}

export function stockSupplyImageUrl(image: string | null): string | null {
  if (!image) return null
  if (image.startsWith("http")) return image
  return `${runtimeApiOrigin ?? API_ORIGIN}${image}`
}

// Resolves menu/accompaniment image paths so they work in both the dev server and
// the packaged Electron build. All menu images live in the backend uploads folder
// (backend/uploads/menu-items), served at /uploads/menu-items. Legacy
// "images/sample-meals/..." paths (from before the move) are mapped by filename.
export function menuImageUrl(url: string | null): string | null {
  if (!url) return null
  if (/^(https?:|data:|blob:|file:)/i.test(url)) return url
  const origin = runtimeApiOrigin ?? API_ORIGIN
  const clean = url.trim().replace(/^(\.\.?\/)+/, "").replace(/^\/+/, "")
  if (clean.includes("images/sample-meals/")) {
    return `${origin}/uploads/menu-items/${clean.split("/").pop()}`
  }
  if (clean.startsWith("uploads/")) return `${origin}/${clean}`
  return `${origin}/uploads/menu-items/${clean}`
}

// ─── Live Events ─────────────────────────────────────────────────────────────

export interface LiveEvent {
  type: string
  orderId?: string
  shiftId?: string
  at?: string
}

// Subscribe to real-time backend events (order.created, order.paid, order.voided,
// shift.opened, shift.closed, ...). In Electron events arrive via the main-process
// SSE bridge + IPC; in browser/dev mode we fall back to a direct EventSource,
// mirroring the window.electron-first convention used across this module.
// Returns an unsubscribe function.
export function subscribeLive(handler: (event: LiveEvent) => void): () => void {
  if (window.electron?.live?.onEvent) {
    return window.electron.live.onEvent(handler)
  }
  const origin = runtimeApiOrigin ?? API_ORIGIN
  const source = new EventSource(`${origin}/api/events`)
  const onMessage = (event: MessageEvent) => {
    try {
      handler(JSON.parse(event.data) as LiveEvent)
    } catch {
      /* ignore malformed events */
    }
  }
  source.addEventListener("message", onMessage)
  return () => {
    source.removeEventListener("message", onMessage)
    source.close()
  }
}

// ─── Helpers ────────────────────────────────────────────────────────────────

const UNIT_LABELS: Record<string, string> = {
  KG: "kg",
  PKT: "packets",
  L: "litres",
  ML: "ml",
  PCS: "pieces",
}

export function formatUnitLabel(unit: string): string {
  return UNIT_LABELS[unit] ?? unit
}

export function formatQuantityWithUnit(quantity: number | string, unit: string): string {
  const num = Number(quantity)
  const label = formatUnitLabel(unit)
  const display = num % 1 === 0 ? num.toString() : num.toFixed(2)
  return `${display} ${label}`
}

export function formatSupplyDescription(supply: { name: string; unit: string; currentStock: number | string }): string {
  const stock = Number(supply.currentStock)
  const unit = UNIT_LABELS[supply.unit] ?? supply.unit.toLowerCase()
  const quantity = stock % 1 === 0 ? stock.toString() : stock.toFixed(2)
  const suffix = stock === 1 ? unit.replace(/s$/, "") : unit
  return `${quantity} ${suffix} of ${supply.name}`
}

/**
 * An error the server described in detail. A stock rejection arrives as a 409
 * with the real per-dish ceiling, which the waiter needs in order to fix the
 * order — collapsing it to a bare message would force a reload and lose the cart.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly shortfalls?: StockShortfall[];
  readonly offenders?: { menuId: string; menuName: string; factors: number[] }[];

  constructor(
    message: string,
    status: number,
    body?: { code?: string; shortfalls?: StockShortfall[]; offenders?: ApiError["offenders"] },
  ) {
    super(message)
    this.name = "ApiError"
    this.status = status
    this.code = body?.code
    this.shortfalls = body?.shortfalls
    this.offenders = body?.offenders
  }
}

/** True when the order failed because the pool could not cover it. */
export function isStockShortfall(e: unknown): e is ApiError {
  return e instanceof ApiError && e.status === 409 && Array.isArray(e.shortfalls)
}

async function apiFetch(path: string, options?: RequestInit) {
  const isFormData = options?.body instanceof FormData
  const res = await fetch(`${API_BASE}${path}`, {
    ...(isFormData ? {} : { headers: { "Content-Type": "application/json" } }),
    ...options,
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }))
    throw new ApiError(err.error || `HTTP ${res.status}`, res.status, err)
  }
  return res.json()
}

// ─── Stock Supply ───────────────────────────────────────────────────────────

export async function getStockSupplies(departmentId?: string): Promise<StockSupply[]> {
  if (window.electron?.stockSupply?.getAll) {
    return window.electron.stockSupply.getAll(departmentId)
  }
  const query = departmentId ? `?departmentId=${encodeURIComponent(departmentId)}` : ""
  return apiFetch(`/stock-supplies${query}`)
}

export async function getStockSupplyById(id: string): Promise<StockSupply> {
  if (window.electron?.stockSupply?.getById) {
    return window.electron.stockSupply.getById(id)
  }
  return apiFetch(`/stock-supplies/${id}`)
}

export async function createStockSupply(data: StockSupplyCreateData, imageFile?: File) {
  if (imageFile) {
    const formData = new FormData()
    Object.entries(data).forEach(([key, value]) => {
      if ((key === "departmentIds" || key === "menuIds") && Array.isArray(value)) {
        formData.append(key, JSON.stringify(value))
      } else if (value !== undefined && value !== null) {
        formData.append(key, String(value))
      }
    })
    formData.append("image", imageFile)
    return apiFetch("/stock-supplies", { method: "POST", body: formData })
  }
  if (window.electron?.stockSupply?.create) {
    return window.electron.stockSupply.create(data)
  }
  return apiFetch("/stock-supplies", { method: "POST", body: JSON.stringify(data) })
}

export async function updateStockSupply(id: string, data: StockSupplyUpdateData, imageFile?: File) {
  if (imageFile) {
    const formData = new FormData()
    Object.entries(data).forEach(([key, value]) => {
      if ((key === "departmentIds" || key === "menuIds") && Array.isArray(value)) {
        formData.append(key, JSON.stringify(value))
      } else if (value !== undefined && value !== null) {
        formData.append(key, String(value))
      }
    })
    formData.append("image", imageFile)
    return apiFetch(`/stock-supplies/${id}`, { method: "PUT", body: formData })
  }
  if (window.electron?.stockSupply?.update) {
    return window.electron.stockSupply.update(id, data)
  }
  return apiFetch(`/stock-supplies/${id}`, { method: "PUT", body: JSON.stringify(data) })
}

export async function deleteStockSupply(id: string) {
  if (window.electron?.stockSupply?.delete) {
    return window.electron.stockSupply.delete(id)
  }
  return apiFetch(`/stock-supplies/${id}`, { method: "DELETE" })
}

export async function allocateSourceSupply(id: string, amount: number, reason?: string, userId?: string) {
  return apiFetch(`/stock-supplies/${id}/source-allocation`, {
    method: "POST",
    body: JSON.stringify({ amount, reason, userId }),
  })
}

// ─── Stock Requests ──────────────────────────────────────────────────────────

export async function getPendingStockRequestCount(): Promise<number> {
  if (window.electron?.stockRequest?.getPendingCount) {
    return (await window.electron.stockRequest.getPendingCount()).count
  }
  const res = await apiFetch("/stock-requests/pending-count") as { count: number }
  return res.count
}

export async function getPartialStockRequestCount(): Promise<number> {
  if (window.electron?.stockRequest?.getPartialCount) {
    return (await window.electron.stockRequest.getPartialCount()).count
  }
  const res = await apiFetch("/stock-requests/partial-count") as { count: number }
  return res.count
}

export async function getStockRequests(status?: string): Promise<StockRequest[]> {
  if (window.electron?.stockRequest?.getAll) {
    return window.electron.stockRequest.getAll(status)
  }
  const query = status ? `?status=${encodeURIComponent(status)}` : ""
  return apiFetch(`/stock-requests${query}`)
}

export async function getStockRequestById(id: string): Promise<StockRequest> {
  if (window.electron?.stockRequest?.getById) {
    return window.electron.stockRequest.getById(id)
  }
  return apiFetch(`/stock-requests/${id}`)
}

export async function createStockRequest(data: CreateStockRequestData): Promise<StockRequest> {
  if (window.electron?.stockRequest?.create) {
    return window.electron.stockRequest.create(data)
  }
  return apiFetch("/stock-requests", { method: "POST", body: JSON.stringify(data) })
}

export async function fulfillStockRequest(id: string, data: FulfillStockRequestData): Promise<StockRequest> {
  if (window.electron?.stockRequest?.fulfill) {
    return window.electron.stockRequest.fulfill(id, data)
  }
  return apiFetch(`/stock-requests/${id}/fulfill`, { method: "PUT", body: JSON.stringify(data) })
}

export async function adjustStockRequest(id: string, data: AdjustStockRequestData): Promise<StockRequest> {
  if (window.electron?.stockRequest?.adjust) {
    return window.electron.stockRequest.adjust(id, data)
  }
  return apiFetch(`/stock-requests/${id}/adjust`, { method: "PUT", body: JSON.stringify(data) })
}

// ─── Stock Returns ───────────────────────────────────────────────────────────

export async function returnToStore(data: ReturnToStoreData): Promise<StockReturn> {
  if (window.electron?.stockReturn?.create) {
    return window.electron.stockReturn.create(data)
  }
  return apiFetch("/stock-returns", { method: "POST", body: JSON.stringify(data) })
}

export async function getStockReturns(): Promise<StockReturn[]> {
  if (window.electron?.stockReturn?.getAll) {
    return window.electron.stockReturn.getAll()
  }
  return apiFetch("/stock-returns")
}

// ─── Selling Pauses (Control Selling) ────────────────────────────────────────

function normalizeSellingPause(p: SellingPause): SellingPause {
  return { ...p, pausedPlates: Number(p.pausedPlates) }
}

export async function getSellingPauses(params?: {
  active?: string
  menuId?: string
  cookingRecordId?: string
  operationDay?: string
  shiftId?: string
}): Promise<SellingPause[]> {
  if (window.electron?.sellingPause?.getAll) {
    const rows = await window.electron.sellingPause.getAll(params)
    return rows.map(normalizeSellingPause)
  }
  const qs = params ? `?${new URLSearchParams(params).toString()}` : ""
  const rows = await apiFetch(`/selling-pauses${qs}`)
  return (rows as SellingPause[]).map(normalizeSellingPause)
}

export async function createSellingPause(data: SellingPauseCreateData): Promise<SellingPause> {
  if (window.electron?.sellingPause?.create) {
    return normalizeSellingPause(await window.electron.sellingPause.create(data))
  }
  return normalizeSellingPause(
    await apiFetch("/selling-pauses", { method: "POST", body: JSON.stringify(data) })
  )
}

export async function updateSellingPause(id: string, data: SellingPauseUpdateData): Promise<SellingPause> {
  if (window.electron?.sellingPause?.update) {
    return normalizeSellingPause(await window.electron.sellingPause.update(id, data))
  }
  return normalizeSellingPause(
    await apiFetch(`/selling-pauses/${id}`, { method: "PUT", body: JSON.stringify(data) })
  )
}

export async function deleteSellingPause(id: string, pausedById: string): Promise<void> {
  if (window.electron?.sellingPause?.remove) {
    return window.electron.sellingPause.remove(id, { pausedById })
  }
  await apiFetch(`/selling-pauses/${id}`, { method: "DELETE", body: JSON.stringify({ pausedById }) })
}

// ─── Departments ────────────────────────────────────────────────────────────

export async function getDepartments(): Promise<Department[]> {
  if (window.electron?.department?.getAll) {
    return window.electron.department.getAll()
  }
  return apiFetch("/departments")
}

export async function getDepartmentById(id: string): Promise<Department> {
  if (window.electron?.department?.getById) {
    return window.electron.department.getById(id)
  }
  return apiFetch(`/departments/${id}`)
}

export async function createDepartment(data: CreateDepartmentData): Promise<Department> {
  if (window.electron?.department?.create) {
    return window.electron.department.create(data)
  }
  return apiFetch("/departments", { method: "POST", body: JSON.stringify(data) })
}

export async function updateDepartment(id: string, data: UpdateDepartmentData): Promise<Department> {
  if (window.electron?.department?.update) {
    return window.electron.department.update(id, data)
  }
  return apiFetch(`/departments/${id}`, { method: "PUT", body: JSON.stringify(data) })
}

export async function deleteDepartment(id: string): Promise<void> {
  if (window.electron?.department?.delete) {
    await window.electron.department.delete(id)
    return
  }
  return apiFetch(`/departments/${id}`, { method: "DELETE" })
}

// ─── Categories ─────────────────────────────────────────────────────────────

export async function getCategories(): Promise<Category[]> {
  if (window.electron?.category?.getAll) {
    return window.electron.category.getAll()
  }
  return apiFetch("/categories")
}

export async function createCategory(data: CreateCategoryData): Promise<Category> {
  if (window.electron?.category?.create) {
    return window.electron.category.create(data)
  }
  return apiFetch("/categories", { method: "POST", body: JSON.stringify(data) })
}

export async function updateCategory(id: string, data: UpdateCategoryData): Promise<Category> {
  if (window.electron?.category?.update) {
    return window.electron.category.update(id, data)
  }
  return apiFetch(`/categories/${id}`, { method: "PUT", body: JSON.stringify(data) })
}

export async function deleteCategory(id: string): Promise<void> {
  if (window.electron?.category?.delete) {
    await window.electron.category.delete(id)
    return
  }
  return apiFetch(`/categories/${id}`, { method: "DELETE" })
}

// ─── Cooking Records ────────────────────────────────────────────────────────

export async function getCookingRecords(stockSupplyId?: string): Promise<CookingRecord[]> {
  if (window.electron?.cookingRecord?.getAll) {
    return window.electron.cookingRecord.getAll(stockSupplyId)
  }
  const params = new URLSearchParams()
  if (stockSupplyId) params.set("stockSupplyId", stockSupplyId)
  const query = params.toString() ? `?${params.toString()}` : ""
  return apiFetch(`/cooking-records${query}`)
}

export async function getCookingRecord(id: string): Promise<CookingRecord> {
  if (window.electron?.cookingRecord?.getById) {
    return window.electron.cookingRecord.getById(id)
  }
  return apiFetch(`/cooking-records/${id}`)
}

export async function createCookingRecord(data: CreateCookingRecordData): Promise<CookingRecord> {
  if (window.electron?.cookingRecord?.create) {
    return window.electron.cookingRecord.create(data)
  }
  return apiFetch("/cooking-records", { method: "POST", body: JSON.stringify(data) })
}

export async function updateCookingRecord(id: string, data: UpdateCookingRecordData): Promise<CookingRecord> {
  return apiFetch(`/cooking-records/${id}`, { method: "PUT", body: JSON.stringify(data) })
}

export async function deleteCookingRecord(id: string): Promise<void> {
  if (window.electron?.cookingRecord?.delete) {
    await window.electron.cookingRecord.delete(id)
    return
  }
  return apiFetch(`/cooking-records/${id}`, { method: "DELETE" })
}

export async function disposeCookingRecord(id: string): Promise<{ record: CookingRecord }> {
  if (window.electron?.cookingRecord?.dispose) {
    return window.electron.cookingRecord.dispose(id)
  }
  return apiFetch(`/cooking-records/${id}/dispose`, { method: "POST" })
}

export async function allocateCookingRecord(
  id: string,
  allocations: { menuId: string; plates: number }[]
): Promise<{ record: CookingRecord; stockUpdates: { menuId: string; menuName?: string; stock: number }[] }> {
  return apiFetch(`/cooking-records/${id}/allocate`, {
    method: "POST",
    body: JSON.stringify({ allocations }),
  })
}

export async function topUpCookingRecordMenu(id: string, menuId: string, quantityPlates: number): Promise<CookingRecord> {
  return apiFetch(`/cooking-records/${id}/menu/${menuId}/top-up`, {
    method: "POST",
    body: JSON.stringify({ quantityPlates }),
  })
}

export async function getUnderproducedCookingCount(): Promise<{ count: number }> {
  if (window.electron?.kitchen?.getUnderproducedCount) {
    return window.electron.kitchen.getUnderproducedCount()
  }
  return apiFetch("/cooking-records/underproduced-count")
}

// ─── Kitchen Inventory (new endpoint) ───────────────────────────────────────

export async function getKitchenInventoryList(): Promise<KitchenStockItem[]> {
  if (window.electron?.kitchen?.getInventoryList) {
    return window.electron.kitchen.getInventoryList()
  }
  return apiFetch("/kitchen/inventory")
}

// ─── Menu ───────────────────────────────────────────────────────────────────

export async function getMenus(): Promise<MenuItem[]> {
  if (window.electron?.menu?.getAll) {
    return window.electron.menu.getAll()
  }
  return apiFetch("/menu")
}

export async function getMenuByMealType(mealPeriod: string): Promise<MenuItem[]> {
  if (window.electron?.menu?.getByMealType) {
    return window.electron.menu.getByMealType(mealPeriod)
  }
  return apiFetch(`/menu?mealType=${encodeURIComponent(mealPeriod)}`)
}

export async function getMenuImages(): Promise<string[]> {
  await loadApiOrigin()
  if (window.electron?.menu?.listImages) {
    return (await window.electron.menu.listImages()).images
  }
  const res = await apiFetch("/menu/images")
  return (res as { images: string[] }).images ?? []
}

export async function getMenuById(id: string): Promise<MenuItem> {
  if (window.electron?.menu?.getById) {
    return window.electron.menu.getById(id)
  }
  return apiFetch(`/menu/${id}`)
}

export async function createMenu(data: MenuCreateData): Promise<MenuItem> {
  if (window.electron?.menu?.create) {
    return window.electron.menu.create(data)
  }
  return apiFetch("/menu", { method: "POST", body: JSON.stringify(data) })
}

export async function uploadMenuImage(imageFile: File): Promise<{ url: string }> {
  const formData = new FormData()
  formData.append("image", imageFile)
  return apiFetch("/menu/upload", { method: "POST", body: formData })
}

export async function uploadAccompanimentImage(imageFile: File): Promise<{ url: string }> {
  const formData = new FormData()
  formData.append("image", imageFile)
  return apiFetch("/accompaniments/upload", { method: "POST", body: formData })
}

// ─── Login Screen Media ─────────────────────────────────────────────────────
// The login pane's left panel: admin-curated images and/or muted video. The
// public display call resolves the server's EFFECTIVE mode (video requested
// with nothing playable comes back as IMAGES), so the login screen never has
// to second-guess config-vs-files.

export async function getLoginMediaDisplay(): Promise<LoginMediaDisplay> {
  await loadApiOrigin()
  if (window.electron?.loginMedia?.getDisplay) {
    return window.electron.loginMedia.getDisplay()
  }
  return apiFetch("/login-media")
}

export async function getLoginMediaLibrary(): Promise<LoginMediaLibrary> {
  if (window.electron?.loginMedia?.getLibrary) {
    return window.electron.loginMedia.getLibrary()
  }
  return apiFetch("/login-media/library")
}

export async function saveLoginMediaConfig(
  data: Partial<Omit<LoginMediaConfig, "singleVideoId">> & { singleVideoId?: string | null },
): Promise<LoginMediaConfig> {
  if (window.electron?.loginMedia?.saveConfig) {
    return window.electron.loginMedia.saveConfig(data)
  }
  return apiFetch("/login-media/config", { method: "PUT", body: JSON.stringify(data) })
}

export async function saveLoginMediaSelection(
  activePaths: string[],
): Promise<{ selected: number; total: number }> {
  if (window.electron?.loginMedia?.saveSelection) {
    return window.electron.loginMedia.saveSelection({ activePaths })
  }
  return apiFetch("/login-media/images/selection", {
    method: "PUT",
    body: JSON.stringify({ activePaths }),
  })
}

// Upload goes straight to fetch with FormData (same as menu images) — large
// video bodies are not serialized over IPC.
export async function uploadLoginMediaVideo(file: File): Promise<LoginMediaVideo> {
  const formData = new FormData()
  formData.append("video", file)
  return apiFetch("/login-media/videos", { method: "POST", body: formData })
}

export async function orderLoginMediaVideos(ids: string[]): Promise<{ ok: boolean }> {
  if (window.electron?.loginMedia?.orderVideos) {
    return window.electron.loginMedia.orderVideos({ ids })
  }
  return apiFetch("/login-media/videos/order", { method: "PUT", body: JSON.stringify({ ids }) })
}

export async function toggleLoginMediaVideo(
  id: string,
  isActive: boolean,
): Promise<{ id: string; isActive: boolean }> {
  if (window.electron?.loginMedia?.toggleVideo) {
    return window.electron.loginMedia.toggleVideo(id, { isActive })
  }
  return apiFetch(`/login-media/videos/${id}`, { method: "PATCH", body: JSON.stringify({ isActive }) })
}

export async function deleteLoginMediaVideo(id: string): Promise<{ message: string }> {
  if (window.electron?.loginMedia?.deleteVideo) {
    return window.electron.loginMedia.deleteVideo(id)
  }
  return apiFetch(`/login-media/videos/${id}`, { method: "DELETE" })
}

// ─── System Settings ────────────────────────────────────────────────────────
// Global app settings singleton. `showGoLiveInput` gates the go-live "already
// sold before keying in" inputs on the Kitchen screens.

export async function getSystemSettings(): Promise<SystemSettings> {
  await loadApiOrigin()
  if (window.electron?.systemSettings?.get) {
    return window.electron.systemSettings.get()
  }
  return apiFetch("/system-settings")
}

export async function updateSystemSettings(
  data: SystemSettingsUpdate,
): Promise<SystemSettings> {
  if (window.electron?.systemSettings?.update) {
    return window.electron.systemSettings.update(data)
  }
  return apiFetch("/system-settings", { method: "PUT", body: JSON.stringify(data) })
}

export async function getAccompanimentImages(): Promise<{ images: string[] }> {
  if (window.electron?.menuExtra?.getAccompanimentImages) {
    return window.electron.menuExtra.getAccompanimentImages()
  }
  return apiFetch("/accompaniments/images")
}

export async function getCookedMenus(date?: string): Promise<CookedMenuItem[]> {
  if (window.electron?.menu?.getCookedMenus) {
    return window.electron.menu.getCookedMenus(date)
  }
  const query = date ? `?date=${encodeURIComponent(date)}` : ""
  return apiFetch(`/menu/cooked${query}`)
}

export async function getRunningLowCount(): Promise<number> {
  if (window.electron?.menu?.getRunningLowCount) {
    return (await window.electron.menu.getRunningLowCount()).count
  }
  const res = await apiFetch("/menu/running-low-count") as { count: number }
  return res.count
}

export interface MenuStockStatusItem {
  id: string
  name: string
  category: string
  mealTypes: string[]
  produced: number
  sold: number
  assignable: number
  remaining: number
  opening: number
}

export interface MenuStockStatus {
  shift: { id: string; type: string; autoOpenTime: string } | null
  mealType: string | null
  selling: MenuStockStatusItem[]
  soldOut: MenuStockStatusItem[]
  runningLow: MenuStockStatusItem[]
}

export async function getMenuStockStatus(mealType?: string): Promise<MenuStockStatus> {
  if (window.electron?.menuExtra?.getStockStatus) {
    return window.electron.menuExtra.getStockStatus(mealType)
  }
  const q = mealType ? `?mealType=${encodeURIComponent(mealType)}` : ""
  return apiFetch(`/menu/stock-status${q}`) as Promise<MenuStockStatus>
}

export async function updateMenu(id: string, data: Partial<MenuCreateData>): Promise<MenuItem> {
  if (window.electron?.menu?.update) {
    return window.electron.menu.update(id, data)
  }
  return apiFetch(`/menu/${id}`, { method: "PUT", body: JSON.stringify(data) })
}

export async function updateMenuAvailability(id: string, isAvailable: boolean): Promise<MenuItem> {
  if (window.electron?.menuExtra?.updateAvailability) {
    return window.electron.menuExtra.updateAvailability(id, isAvailable)
  }
  return apiFetch(`/menu/${id}/availability`, { method: "PUT", body: JSON.stringify({ isAvailable }) })
}

// ─── Kitchen Inventory ──────────────────────────────────────────────────────

export async function getKitchenInventory(stockSupplyId: string): Promise<KitchenInventory> {
  if (window.electron?.stockSupply?.getKitchenInventory) {
    return window.electron.stockSupply.getKitchenInventory(stockSupplyId)
  }
  return apiFetch(`/stock-supplies/${stockSupplyId}/kitchen-inventory`)
}

// ─── Low Stock ──────────────────────────────────────────────────────────────

export async function getLowStockSupplies(): Promise<StockSupply[]> {
  if (window.electron?.stockSupply?.getLowStock) {
    return window.electron.stockSupply.getLowStock()
  }
  return apiFetch("/stock-supplies/low-stock")
}

export async function getLowStockCount(): Promise<{ count: number }> {
  if (window.electron?.stockSupply?.getLowStockCount) {
    return window.electron.stockSupply.getLowStockCount()
  }
  return apiFetch("/stock-supplies/low-stock-count")
}

export async function getStockCount(): Promise<{ count: number }> {
  if (window.electron?.stockSupply?.getStockCount) {
    return window.electron.stockSupply.getStockCount()
  }
  return apiFetch("/stock-supplies/count")
}

// ─── Accompaniments ─────────────────────────────────────────────────────────

export async function getAccompaniments(): Promise<Accompaniment[]> {
  if (window.electron?.accompaniment?.getAll) {
    return window.electron.accompaniment.getAll()
  }
  return apiFetch("/accompaniments")
}

export async function createAccompaniment(data: AccompanimentCreateData): Promise<Accompaniment> {
  if (window.electron?.accompaniment?.create) {
    return window.electron.accompaniment.create(data)
  }
  return apiFetch("/accompaniments", { method: "POST", body: JSON.stringify(data) })
}

export async function updateAccompaniment(id: string, data: AccompanimentUpdateData): Promise<Accompaniment> {
  if (window.electron?.accompaniment?.update) {
    return window.electron.accompaniment.update(id, data)
  }
  return apiFetch(`/accompaniments/${id}`, { method: "PUT", body: JSON.stringify(data) })
}

export async function getMealTypes(): Promise<MealType[]> {
  if (window.electron?.mealType?.getAll) {
    return window.electron.mealType.getAll()
  }
  return apiFetch("/meal-types")
}

// ─── Kitchen Config ─────────────────────────────────────────────────────────

export async function getKitchenConfig(): Promise<KitchenConfigItem[]> {
  if (window.electron?.kitchen?.getConfig) {
    return window.electron.kitchen.getConfig()
  }
  return apiFetch("/kitchen-config")
}

export async function saveKitchenConfig(id: string, data: KitchenConfigData): Promise<KitchenConfigItem> {
  if (window.electron?.kitchen?.saveConfig) {
    return window.electron.kitchen.saveConfig(id, data)
  }
  return apiFetch(`/kitchen-config/${id}`, { method: "PUT", body: JSON.stringify(data) })
}

/**
 * Set a KEYED supply's hand-keyed pool value. `amount` is the value *now* (not
 * a cumulative top-up); the signed difference is recorded in the audit trail.
 */
export async function keyStockSupply(
  id: string,
  amount: number,
  reason?: string,
  userId?: string,
): Promise<StockAdjustment> {
  if (window.electron?.kitchen?.keyConfig) {
    return window.electron.kitchen.keyConfig(id, amount, reason, userId)
  }
  return apiFetch(`/kitchen-config/${id}/key`, {
    method: "POST",
    body: JSON.stringify({ amount, reason, userId }),
  })
}

export async function getStockAdjustments(id: string): Promise<StockAdjustment[]> {
  if (window.electron?.kitchen?.getAdjustments) {
    return window.electron.kitchen.getAdjustments(id)
  }
  return apiFetch(`/kitchen-config/${id}/adjustments`)
}

// ─── Orders ──────────────────────────────────────────────────────────────────

export async function createOrder(data: CreateOrderData): Promise<Order> {
  if (window.electron?.order?.create) {
    return window.electron.order.create(data)
  }
  return apiFetch("/orders", { method: "POST", body: JSON.stringify(data) })
}

export async function getOrderCount(): Promise<number> {
  if (window.electron?.order?.getCount) {
    return (await window.electron.order.getCount()).count
  }
  const res = await apiFetch("/orders/count")
  return res.count
}

export async function getUnpaidOrderCount(): Promise<number> {
  if (window.electron?.order?.getUnpaidCount) {
    return (await window.electron.order.getUnpaidCount()).count
  }
  const res = await apiFetch("/orders/unpaid-count")
  return res.count
}

export async function getOrders(options?: { orderNumber?: number; search?: string; operationDay?: string; limit?: number; offset?: number; shiftId?: string; createdAt?: string; lean?: boolean; unpaidOnly?: boolean; unpaidAcknowledged?: boolean; userId?: string }): Promise<{ orders: Order[]; total: number } | Order[]> {
  if (window.electron?.order?.getAll) {
    return window.electron.order.getAll({
      orderNumber: options?.orderNumber,
      search: options?.search,
      operationDay: options?.operationDay,
      limit: options?.limit,
      offset: options?.offset,
      lean: options?.lean,
      unpaidOnly: options?.unpaidOnly,
      unpaidAcknowledged: options?.unpaidAcknowledged,
      userId: options?.userId,
    })
  }
  const query = new URLSearchParams()
  if (options?.orderNumber !== undefined) query.append('orderNumber', String(options.orderNumber))
  if (options?.search) query.append('search', options.search)
  if (options?.operationDay) query.append('operationDay', options.operationDay)
  if (options?.limit) query.append('limit', String(options.limit))
  if (options?.offset) query.append('offset', String(options.offset))
  if (options?.shiftId) query.append('shiftId', options.shiftId)
  if (options?.createdAt) query.append('createdAt', options.createdAt)
  if (options?.userId) query.append('userId', options.userId)
  if (options?.lean) query.append('lean', 'true')
  if (options?.unpaidOnly) query.append('unpaidOnly', 'true')
  if (options?.unpaidAcknowledged !== undefined) query.append('unpaidAcknowledged', String(options.unpaidAcknowledged))
  const queryString = query.toString() ? `?${query.toString()}` : ""
  return apiFetch(`/orders${queryString}`)
}

export interface WaiterOrderSummaryRow {
  shiftId: string
  shiftType: string
  operationDay: string
  total: number
  paid: number
  voided: number
  /** Money collected from the paid orders in this shift. */
  paidAmount: number
  /** Orders in this shift that are neither paid nor voided — still awaiting payment. */
  pending: number
  /** Money those awaiting-payment orders are worth. */
  pendingAmount: number
}

/** Per (operation day, shift) order tally for one waiter's My Orders table. */
export async function getWaiterOrderSummary(userId: string): Promise<WaiterOrderSummaryRow[]> {
  if (window.electron?.order?.getWaiterSummary) {
    return window.electron.order.getWaiterSummary(userId)
  }
  return apiFetch(`/orders/waiter-summary?userId=${encodeURIComponent(userId)}`)
}

export interface WaiterRosterEntry {
  userId: string
  name: string
  orderCount: number
  /** Money the generated orders are worth, voided orders excluded. */
  totalAmount: number
  /** Orders that are neither paid nor voided — still awaiting payment. */
  pendingCount: number
  /** Money those awaiting-payment orders are worth. */
  pendingAmount: number
}

/** Active waiters with their all-time generated order count (most first). */
export async function getWaiterRoster(): Promise<WaiterRosterEntry[]> {
  if (window.electron?.order?.getWaiterRoster) {
    return window.electron.order.getWaiterRoster()
  }
  return apiFetch("/orders/waiter-roster")
}

/** Full order including line items — used to hydrate a lean list row. */
export async function getOrder(orderId: string): Promise<Order> {
  if (window.electron?.order?.get) return window.electron.order.get(orderId)
  return apiFetch(`/orders/${orderId}`)
}

export interface OrderCounts {
  all: number
  unpaid: number
  mpesa: number
  cash: number
  partial: number
  voided: number
  markedUnpaid: number
  batch: number
}

/**
 * Per-tab order counts over a scope. Cheap server-side counts so dashboards and
 * entry cards never have to load full order rows just to show a number.
 */
export async function getOrderCounts(options?: { search?: string; operationDay?: string; orderNumber?: number }): Promise<OrderCounts> {
  if (window.electron?.order?.getCounts) return window.electron.order.getCounts(options)
  const query = new URLSearchParams()
  if (options?.orderNumber !== undefined) query.append('orderNumber', String(options.orderNumber))
  if (options?.search) query.append('search', options.search)
  if (options?.operationDay) query.append('operationDay', options.operationDay)
  const queryString = query.toString() ? `?${query.toString()}` : ""
  return apiFetch(`/orders/counts${queryString}`)
}

/**
 * Voids still awaiting a replacement for this waiter on the shift currently
 * taking orders. Deliberately not `getOrders()`: the whole orders table is
 * large, and a calendar-day filter drops night-shift voids after midnight.
 */
export async function getPendingVoids(userId: string): Promise<Order[]> {
  if (window.electron?.order?.getPendingVoids) {
    return window.electron.order.getPendingVoids(userId)
  }
  return apiFetch(`/orders/pending-voids?userId=${encodeURIComponent(userId)}`)
}

export async function getDashboardSummary(): Promise<DashboardSummary> {
  if (window.electron?.dashboard?.getSummary) {
    return window.electron.dashboard.getSummary()
  }
  return apiFetch("/dashboard/summary")
}

export async function voidOrder(
  orderId: string,
  voidedById: string,
  reason?: string,
  options?: { allowPastShift?: boolean },
): Promise<Order> {
  const allowPastShift = options?.allowPastShift === true ? true : undefined
  if (window.electron?.order?.void) {
    return window.electron.order.void(orderId, { voidedById, reason, allowPastShift })
  }
  return apiFetch(`/orders/${orderId}/void`, {
    method: "POST",
    body: JSON.stringify({ voidedById, reason, allowPastShift }),
  })
}

export async function updateOrderPayment(
  orderId: string,
  paymentMethod: "cash" | "mpesa" | "mpesa-cash-partial",
  paymentType?: "SINGLE" | "BATCH",
  batchId?: string,
  mpesaAmount?: number,
  cashAmount?: number,
  paidById?: string,
): Promise<Order> {
  if (window.electron?.order?.updatePayment) {
    return window.electron.order.updatePayment(orderId, { paymentMethod, paymentType, batchId, mpesaAmount, cashAmount, paidById })
  }
  return apiFetch(`/orders/${orderId}/payment`, {
    method: "PATCH",
    body: JSON.stringify({ paymentMethod, paymentType, batchId, mpesaAmount, cashAmount, paidById }),
  })
}

export async function markOrderAsUnpaid(orderId: string, acknowledgedById: string): Promise<Order> {
  if (window.electron?.order?.markUnpaid) {
    return window.electron.order.markUnpaid(orderId, { acknowledgedById })
  }
  return apiFetch(`/orders/${orderId}/unpaid-ack`, {
    method: "POST",
    body: JSON.stringify({ acknowledgedById }),
  })
}

export async function unmarkOrderAsUnpaid(orderId: string): Promise<Order> {
  if (window.electron?.order?.unmarkUnpaid) {
    return window.electron.order.unmarkUnpaid(orderId)
  }
  return apiFetch(`/orders/${orderId}/unpaid-ack-undo`, {
    method: "POST",
  })
}

export async function previewReceipt(data: ReceiptData): Promise<string> {
  if (window.electron?.print?.preview) {
    return window.electron.print.preview(data)
  }
  throw new Error("Receipt preview is only available in the desktop app")
}

export async function printReceipt(data: ReceiptData): Promise<PrintResult> {
  if (window.electron?.print?.receipt) {
    return window.electron.print.receipt(data)
  }
  return { ok: true }
}

export async function previewShiftReport(data: ShiftReportData): Promise<string> {
  if (window.electron?.print?.previewShiftReport) {
    return window.electron.print.previewShiftReport(data)
  }
  throw new Error("Shift report preview is only available in the desktop app")
}

export async function printShiftReport(data: ShiftReportData): Promise<PrintResult> {
  if (window.electron?.print?.printShiftReport) {
    return window.electron.print.printShiftReport(data)
  }
  return { ok: true }
}

// ─── Shifts ──────────────────────────────────────────────────────────────────

export async function closeShift(shiftId: string, finalClosedById: string, declaredCash?: number, declaredMpesa?: number, waste?: Array<{ menuId?: string; plates?: number }>): Promise<Shift> {
  const body: { finalClosedById: string; declaredCash?: number; declaredMpesa?: number; waste?: Array<{ menuId?: string; plates?: number }> } = { finalClosedById };
  if (declaredCash !== undefined) body.declaredCash = declaredCash;
  if (declaredMpesa !== undefined) body.declaredMpesa = declaredMpesa;
  if (waste && waste.length > 0) body.waste = waste;
  if (window.electron?.shift?.close) {
    return window.electron.shift.close(shiftId, body)
  }
  return apiFetch(`/shifts/${shiftId}/close`, {
    method: "POST",
    body: JSON.stringify(body),
  })
}

export async function getCurrentShift(): Promise<Shift | null> {
  if (window.electron?.shift?.getCurrent) {
    return window.electron.shift.getCurrent()
  }
  return apiFetch("/shifts/current")
}

export async function getShiftToClose(): Promise<Shift | null> {
  if (window.electron?.shift?.getToClose) {
    return window.electron.shift.getToClose()
  }
  return apiFetch("/shifts/to-close")
}

export async function getShift(shiftId: string): Promise<Shift> {
  if (window.electron?.shift?.get) {
    return window.electron.shift.get(shiftId)
  }
  return apiFetch(`/shifts/${shiftId}`)
}

export async function listShifts(operationDay?: string): Promise<Shift[]> {
  if (window.electron?.shift?.list) {
    return window.electron.shift.list(operationDay)
  }
  const query = operationDay ? `?date=${encodeURIComponent(operationDay)}` : ""
  return apiFetch(`/shifts${query}`)
}

export async function listShiftsByRange(type: string, from: string, to: string): Promise<Shift[]> {
  if (window.electron?.shift?.listByRange) {
    return window.electron.shift.listByRange(type, from, to)
  }
  const query = `?type=${encodeURIComponent(type)}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
  return apiFetch(`/shifts${query}`)
}

export async function autoCloseShifts(): Promise<AutoCloseResult> {
  if (window.electron?.shift?.autoClose) {
    return window.electron.shift.autoClose()
  }
  return apiFetch("/shifts/auto-close", { method: "POST" })
}

export async function getShiftReport(shiftId: string): Promise<ShiftReport> {
  if (window.electron?.report?.getShiftReport) {
    return window.electron.report.getShiftReport(shiftId)
  }
  return apiFetch(`/reports/shift/${shiftId}`)
}

export async function getWastedStock(): Promise<WastedStock> {
  if (window.electron?.report?.getWastedStock) {
    return window.electron.report.getWastedStock()
  }
  return apiFetch("/stock/wasted")
}

export async function getAssignedLeftovers(): Promise<AssignedLeftovers> {
  return apiFetch("/stock/assigned-leftovers")
}

export async function wasteAssignedPlates(input: {
  menuId?: string
  stockSupplyId?: string
  plates: number
}): Promise<{ wasted: number }> {
  return apiFetch("/stock/assigned-leftovers/waste", {
    method: "POST",
    body: JSON.stringify(input),
  })
}

export async function adjustAssignedStock(input: {
  menuId?: string
  stockSupplyId?: string
  actual: number
  userId?: string
  reason?: string
}): Promise<{
  before: number
  after: number
  delta: number
  openingBefore: number | null
  openingAfter: number | null
  action: "OPENING_ADJUST" | "LEFTOVER_ADJUST"
}> {
  return apiFetch("/stock/assigned-leftovers/adjust", {
    method: "POST",
    body: JSON.stringify(input),
  })
}

export async function getAdjustableStock(): Promise<{
  currentOperationDay: string | null
  currentShift: { id: string; type: string; operationDay: string } | null
  sourceDate: string | null
  sourceShiftType: "DAY" | "NIGHT" | null
  rows: Array<{
    engine: "ALLOCATED" | "SHARED" | "KEYED"
    kind: "carry" | "cooked"
    menuId: string | null
    menuName: string | null
    linkedMenuNames: string[]
    stockSupplyId: string
    stockSupplyName: string
    openingStock: number
    liveStock: number
  }>
}> {
  return apiFetch("/stock/adjustable-stock")
}

export async function unwasteWastedBatch(
  cookingRecordId: string,
  plates?: number
): Promise<{ unwasted: number | "all"; disposed: boolean }> {
  return apiFetch(`/stock/wasted/${cookingRecordId}/unwaste`, {
    method: "POST",
    body: JSON.stringify(plates !== undefined ? { plates } : {}),
  })
}

export async function getVoidReport(date: string, type?: string): Promise<VoidReportWaiter[]> {
  if (window.electron?.report?.getVoidReport) {
    const data = await window.electron.report.getVoidReport(date, type) as { date: string; waiters: VoidReportWaiter[] }
    return data.waiters
  }
  const query = new URLSearchParams({ date })
  if (type) query.set("type", type)
  const data = (await apiFetch(
    `/reports/voids?${query.toString()}`
  )) as { date: string; waiters: VoidReportWaiter[] }
  return data.waiters
}

export async function getCustomersOutstanding(params: {
  type?: string
  from?: string
  to?: string
  date?: string
  /** Drill-down: also return the individual pending orders of this customer. */
  customerId?: string
  /** Drill-down: also return the individual pending orders of this waiter. */
  waiterId?: string
}): Promise<CustomersOutstandingReport> {
  if (window.electron?.report?.getCustomersOutstanding) {
    return window.electron.report.getCustomersOutstanding(params)
  }
  const query = new URLSearchParams()
  if (params.type) query.set("type", params.type)
  if (params.from) query.set("from", params.from)
  if (params.to) query.set("to", params.to)
  if (params.date) query.set("date", params.date)
  if (params.customerId) query.set("customerId", params.customerId)
  if (params.waiterId) query.set("waiterId", params.waiterId)
  return apiFetch(`/reports/outstanding?${query.toString()}`)
}

// ─── POS Printer Config ──────────────────────────────────────────────────────

const PRINTER_STORAGE_KEY = "eraeva.printers.v1"

export async function getPrinterConfig(): Promise<PosPrinterConfig> {
  if (window.electron?.printer?.getConfig) {
    return window.electron.printer.getConfig()
  }
  try {
    const raw = localStorage.getItem(PRINTER_STORAGE_KEY)
    return raw ? (JSON.parse(raw) as PosPrinterConfig) : { printers: [] }
  } catch {
    return { printers: [] }
  }
}

export async function savePrinterConfig(config: PosPrinterConfig): Promise<PosPrinterConfig> {
  if (window.electron?.printer?.saveConfig) {
    return window.electron.printer.saveConfig(config)
  }
  localStorage.setItem(PRINTER_STORAGE_KEY, JSON.stringify(config))
  return config
}

export async function listPrinterDevices(): Promise<string[]> {
  if (window.electron?.printer?.listDevices) {
    return window.electron.printer.listDevices()
  }
  return []
}

export async function checkPrinterStatus(printer: PosPrinter): Promise<PrinterStatus> {
  if (window.electron?.printer?.checkStatus) {
    return window.electron.printer.checkStatus(printer)
  }
  return { online: null, reason: "Status unavailable in browser mode" }
}

export async function testPrinter(printer: PosPrinter): Promise<PrintResult> {
  if (window.electron?.printer?.test) {
    return window.electron.printer.test(printer)
  }
  return { ok: false, error: "Test print is only available in the desktop app" }
}

// ─── Server Config ───────────────────────────────────────────────────────────

const SERVER_STORAGE_KEY = "eraeva.server-config.v1"

function toApiBase(value: string): string {
  const v = value.trim().replace(/\/+$/, "")
  return v.endsWith("/api") ? v : `${v}/api`
}

export async function getServerConfig(): Promise<ServerConfig> {
  if (window.electron?.serverConfig?.getConfig) {
    return window.electron.serverConfig.getConfig()
  }
  try {
    const raw = localStorage.getItem(SERVER_STORAGE_KEY)
    return raw ? (JSON.parse(raw) as ServerConfig) : {}
  } catch {
    return {}
  }
}

export async function saveServerConfig(config: ServerConfig): Promise<ServerConfig> {
  if (window.electron?.serverConfig?.saveConfig) {
    return window.electron.serverConfig.saveConfig(config)
  }
  localStorage.setItem(SERVER_STORAGE_KEY, JSON.stringify(config))
  return config
}

export async function getServerApiBase(): Promise<string> {
  if (window.electron?.serverConfig?.getApiBase) {
    return window.electron.serverConfig.getApiBase()
  }
  const config = await getServerConfig()
  if (config.serverUrl) return toApiBase(config.serverUrl)
  return import.meta.env.VITE_API_BASE ?? `${API_ORIGIN}/api`
}

export async function testServerConnection(): Promise<ServerStatus> {
  if (window.electron?.serverConfig?.test) {
    return window.electron.serverConfig.test()
  }
  const base = await getServerApiBase()
  const origin = base.replace(/\/api$/, "")
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5000)
  try {
    const res = await fetch(`${origin}/health`, { signal: controller.signal })
    return { online: res.ok, reason: res.ok ? "Server reachable" : `HTTP ${res.status}` }
  } catch (err) {
    return { online: false, reason: err instanceof Error ? err.message : "Unreachable" }
  } finally {
    clearTimeout(timer)
  }
}

// ─── User Management ────────────────────────────────────────────────────────

export type ShiftConfig = { id: string; type: string; autoOpenTime: string; autoCloseTime: string; isActive: boolean; manual: boolean; strictClose: boolean; maxDriftMinutes: number | null; anchorIntervalMinutes: number }

export async function getShiftConfigs(): Promise<ShiftConfig[]> {
  if (window.electron?.shiftConfig?.getAll) {
    return window.electron.shiftConfig.getAll()
  }
  return apiFetch("/shift-config")
}

export async function createShiftConfig(data: { type: string; autoOpenTime: string; autoCloseTime: string; manual?: boolean; strictClose?: boolean; maxDriftMinutes?: number | null; anchorIntervalMinutes?: number }): Promise<ShiftConfig> {
  if (window.electron?.shiftConfig?.create) {
    return window.electron.shiftConfig.create(data)
  }
  return apiFetch("/shift-config", { method: "POST", body: JSON.stringify(data) })
}

export async function updateShiftConfig(id: string, data: Partial<Omit<ShiftConfig, "id" | "type">> & { type?: string }): Promise<ShiftConfig> {
  if (window.electron?.shiftConfig?.update) {
    return window.electron.shiftConfig.update(id, data)
  }
  return apiFetch(`/shift-config/${id}`, { method: "PUT", body: JSON.stringify(data) })
}

export async function deleteShiftConfig(id: string): Promise<{ success: boolean }> {
  if (window.electron?.shiftConfig?.delete) {
    return window.electron.shiftConfig.delete(id)
  }
  return apiFetch(`/shift-config/${id}`, { method: "DELETE" })
}

export async function getUsers(): Promise<AdminUser[]> {
  if (window.electron?.users?.getAll) {
    return window.electron.users.getAll()
  }
  return apiFetch("/users")
}

export async function createUser(data: AdminUserCreateData): Promise<AdminUser> {
  if (window.electron?.users?.create) {
    return window.electron.users.create(data)
  }
  return apiFetch("/users", { method: "POST", body: JSON.stringify(data) })
}

export async function updateUser(id: string, data: AdminUserUpdateData): Promise<AdminUser> {
  if (window.electron?.users?.update) {
    return window.electron.users.update(id, data)
  }
  return apiFetch(`/users/${id}`, { method: "PUT", body: JSON.stringify(data) })
}

export async function deleteUser(id: string): Promise<{ message: string }> {
  if (window.electron?.users?.delete) {
    return window.electron.users.delete(id)
  }
  return apiFetch(`/users/${id}`, { method: "DELETE" })
}

// ─── Customers ───────────────────────────────────────────────────────────────

export async function getCustomers(q?: string): Promise<CustomerListRow[]> {
  if (window.electron?.customer?.getAll) {
    return window.electron.customer.getAll(q)
  }
  const query = q ? `?q=${encodeURIComponent(q)}` : ""
  return apiFetch(`/customers${query}`)
}

export type CustomerListRow = CustomerRowData
export type LedgerOrder = LedgerOrderRow
export type CustomerDetail = CustomerDetailData

export async function getCustomerById(id: string): Promise<CustomerDetail> {
  if (window.electron?.customer?.getById) {
    return window.electron.customer.getById(id)
  }
  return apiFetch(`/customers/${id}`)
}

export async function createCustomer(data: { name: string; phone?: string; notes?: string }): Promise<Customer> {
  if (window.electron?.customer?.create) {
    return window.electron.customer.create(data)
  }
  return apiFetch("/customers", { method: "POST", body: JSON.stringify(data) })
}

export async function updateCustomer(id: string, data: { name?: string; phone?: string | null; notes?: string | null }): Promise<Customer> {
  if (window.electron?.customer?.update) {
    return window.electron.customer.update(id, data)
  }
  return apiFetch(`/customers/${id}`, { method: "PUT", body: JSON.stringify(data) })
}

export async function deleteCustomer(id: string): Promise<{ message: string }> {
  if (window.electron?.customer?.delete) {
    return window.electron.customer.delete(id)
  }
  return apiFetch(`/customers/${id}`, { method: "DELETE" })
}

export async function assignOrderCustomer(orderId: string, customerId: string, assignedById: string): Promise<Order> {
  if (window.electron?.order?.assignCustomer) {
    return window.electron.order.assignCustomer(orderId, { customerId, assignedById })
  }
  return apiFetch(`/orders/${orderId}/assign-customer`, {
    method: "POST",
    body: JSON.stringify({ customerId, assignedById }),
  })
}

export async function unassignOrderCustomer(orderId: string): Promise<Order> {
  if (window.electron?.order?.unassignCustomer) {
    return window.electron.order.unassignCustomer(orderId)
  }
  return apiFetch(`/orders/${orderId}/unassign-customer`, { method: "POST" })
}

export async function markOrderUnpaidWithCustomer(orderId: string, acknowledgedById: string, customerId?: string): Promise<Order> {
  if (window.electron?.order?.markUnpaid) {
    return window.electron.order.markUnpaid(orderId, { acknowledgedById, customerId })
  }
  return apiFetch(`/orders/${orderId}/unpaid-ack`, {
    method: "POST",
    body: JSON.stringify({ acknowledgedById, ...(customerId ? { customerId } : {}) }),
  })
}
