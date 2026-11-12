import "../load-env.js";
import prisma from "../db/db.js";

// One-off reconcile for `Order.voidedOrderId` links.
//
// A replacement order points at the receipt it replaces through `voidedOrderId`
// (relation "VoidedFrom"). Two problems can break that chain:
//
//   1. A replacement that was itself voided keeps its link, so the original
//      receipt still looks "replaced" even though the replacement is dead.
//   2. Two live replacements can point at the same receipt (only possible
//      before the `Order_voidedOrderId_key` unique index exists).
//
// The rule applied here is the same one the reports rely on:
//   - keep the live (isVoid = false) replacement — earliest createdAt, id as
//     tie-break — and drop every stale link around it;
//   - abort without touching anything when a receipt has MORE THAN ONE live
//     replacement, because that is ambiguous and needs a human decision.
//
// Only pointers are nulled. Orders, items, payments and void reasons are never
// touched.
//
// Usage (from backend/):
//   npx tsx scripts/reconcile-void-links.ts            # dry run — reports only
//   npx tsx scripts/reconcile-void-links.ts --apply    # writes the changes
//
// Environment:
//   NODE_ENV=production   loads .env (production database)
//   NODE_ENV=development  loads .env.development (local database)
//
// Safety: the script refuses to run against any database other than eraevadb
// unless --allow-db is passed.

const APPLY = process.argv.includes("--apply");
const ALLOW_DB = process.argv.includes("--allow-db");
const EXPECTED_DB = "eraevadb";

interface LinkRow {
  id: string;
  orderNumber: number;
  voidedOrderId: string | null;
  isVoid: boolean;
  createdAt: Date;
  targetMissing: boolean;
  targetIsVoid: boolean | null;
}

function dbNameOf(connectionString: string): string {
  try {
    return decodeURIComponent(new URL(connectionString).pathname.replace(/^\//, ""));
  } catch {
    return "";
  }
}

function summarize(rows: LinkRow[]): string {
  if (rows.length === 0) return "";
  return rows
    .map((r) => `    order #${r.orderNumber} (${r.id}) -> voided #${r.voidedOrderId}`)
    .join("\n");
}

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is not set — run from backend/ with the right NODE_ENV.");
  }

  const dbName = dbNameOf(connectionString);
  console.log(`Database: ${dbName}`);
  if (dbName !== EXPECTED_DB && !ALLOW_DB) {
    throw new Error(
      `Refusing to run against database "${dbName}" (expected "${EXPECTED_DB}"). ` +
        `Pass --allow-db only if this is intentional.`,
    );
  }

  const links = await prisma.order.findMany({
    where: { voidedOrderId: { not: null } },
    select: {
      id: true,
      orderNumber: true,
      voidedOrderId: true,
      isVoid: true,
      createdAt: true,
      voidedOrder: { select: { id: true, isVoid: true } },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });

  const rows: LinkRow[] = links.map((l) => ({
    id: l.id,
    orderNumber: l.orderNumber,
    voidedOrderId: l.voidedOrderId,
    isVoid: l.isVoid,
    createdAt: l.createdAt,
    targetMissing: l.voidedOrder === null,
    targetIsVoid: l.voidedOrder ? l.voidedOrder.isVoid : null,
  }));

  // Group the links by the receipt they point at.
  const groups = new Map<string, LinkRow[]>();
  for (const row of rows) {
    const key = row.voidedOrderId!;
    const bucket = groups.get(key);
    if (bucket) bucket.push(row);
    else groups.set(key, [row]);
  }

  const duplicateGroups = [...groups.entries()].filter(([, members]) => members.length > 1);

  // A receipt with more than one LIVE replacement cannot be resolved
  // automatically — stop before writing anything.
  const ambiguousGroups = duplicateGroups.filter(([, members]) => {
    const live = members.filter((m) => !m.isVoid);
    return live.length > 1;
  });

  // Links that must go:
  //   a) the replacement itself is void            -> stale link
  //   b) the receipt it points at no longer exists -> orphan link
  //   c) a duplicate group member that is not the keeper
  const toNull = new Map<string, LinkRow>();

  for (const row of rows) {
    if (row.isVoid) {
      toNull.set(row.id, row);
      continue;
    }
    if (row.targetMissing) {
      toNull.set(row.id, row);
    }
  }

  for (const [voidedId, members] of duplicateGroups) {
    if (ambiguousGroups.some(([id]) => id === voidedId)) continue;
    const live = members.filter((m) => !m.isVoid);
    if (live.length === 0) continue; // every member already queued above
    const keeper = live[0]; // ordered by createdAt, then id
    for (const member of members) {
      if (member.id === keeper.id) continue;
      if (!member.isVoid) continue; // handled by the ambiguous check
      toNull.set(member.id, member);
    }
  }

  const staleVoided = rows.filter((r) => r.isVoid);
  const orphanLinks = rows.filter((r) => r.targetMissing);
  const linksToLiveTarget = rows.filter((r) => r.targetIsVoid === false);

  console.log("");
  console.log("Current state");
  console.log(`  links total                : ${rows.length}`);
  console.log(`  live replacements          : ${rows.filter((r) => !r.isVoid).length}`);
  console.log(`  stale links (replacement voided): ${staleVoided.length}`);
  console.log(`  orphan links (receipt gone) : ${orphanLinks.length}`);
  console.log(`  links pointing at a live receipt: ${linksToLiveTarget.length}`);
  console.log(`  receipts with >1 link       : ${duplicateGroups.length}`);
  console.log(`  receipts with >1 live link  : ${ambiguousGroups.length}  <-- must be 0`);

  if (staleVoided.length > 0) {
    console.log("");
    console.log("Stale links (the replacement was voided):");
    console.log(summarize(staleVoided));
  }
  if (orphanLinks.length > 0) {
    console.log("");
    console.log("Orphan links (the voided receipt no longer exists):");
    console.log(summarize(orphanLinks));
  }
  for (const [voidedId, members] of ambiguousGroups) {
    console.log("");
    console.log(`AMBIGUOUS: receipt ${voidedId} has ${members.filter((m) => !m.isVoid).length} live replacements:`);
    console.log(summarize(members));
  }

  if (ambiguousGroups.length > 0) {
    throw new Error(
      "Aborted: at least one receipt has more than one live replacement. " +
        "Resolve those by hand, then re-run this script.",
    );
  }

  console.log("");
  console.log(`Planned changes: ${toNull.size} link(s) to clear`);

  if (!APPLY) {
    console.log("");
    console.log("Dry run only — nothing was written. Re-run with --apply to apply.");
    await prisma.$disconnect();
    return;
  }

  if (toNull.size === 0) {
    console.log("");
    console.log("Nothing to do — the links are already clean.");
    await prisma.$disconnect();
    return;
  }

  const cleared = await prisma.$transaction(async (tx) => {
    let count = 0;
    for (const row of toNull.values()) {
      await tx.order.update({
        where: { id: row.id },
        data: { voidedOrderId: null },
      });
      count += 1;
    }
    return count;
  });

  // Re-read the invariants so the operator sees the post-state, not a promise.
  const after = await prisma.order.findMany({
    where: { voidedOrderId: { not: null } },
    select: { id: true, isVoid: true, voidedOrder: { select: { id: true, isVoid: true } } },
  });

  const afterDuplicateGroups = new Set<string>();
  const afterSeen = new Set<string>();
  for (const row of after) {
    const target = row.voidedOrder?.id ?? "";
    if (afterSeen.has(target)) afterDuplicateGroups.add(target);
    afterSeen.add(target);
  }
  const afterStale = after.filter((r) => r.isVoid).length;
  const afterOrphans = after.filter((r) => r.voidedOrder === null).length;
  const afterLiveTarget = after.filter((r) => r.voidedOrder && !r.voidedOrder.isVoid).length;

  console.log("");
  console.log(`Applied: cleared ${cleared} link(s).`);
  console.log("");
  console.log("After");
  console.log(`  links total                : ${after.length}`);
  console.log(`  stale links (replacement voided): ${afterStale}`);
  console.log(`  orphan links (receipt gone) : ${afterOrphans}`);
  console.log(`  links pointing at a live receipt: ${afterLiveTarget}`);
  console.log(`  receipts with >1 link       : ${afterDuplicateGroups.size}`);

  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error("");
  console.error(err instanceof Error ? err.message : err);
  await prisma.$disconnect().catch(() => {});
  process.exit(1);
});
