import { prisma } from "@/lib/prisma";
import {
  allocationKey,
  buildCartonSlots,
  cartonMetrics,
  cartonRemainingRatio,
  matchesStockQuery,
  productGroupKey,
  type CartonSlot,
  type PackingItemStockSource,
} from "@/lib/stock";

function roundTo(value: number, digits: number) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export async function loadWriteOffUsedByCarton(input: {
  warehouseId?: string | null;
  shipmentId?: string | null;
  excludeWriteOffId?: string | null;
}) {
  const usedByKey: Record<string, number> = {};
  if (!input.warehouseId) return usedByKey;

  const allocations = await prisma.stockWriteOffAllocation.findMany({
    where: {
      ...(input.shipmentId ? { shipmentId: input.shipmentId } : {}),
      line: {
        writeOff: { warehouseId: input.warehouseId },
        ...(input.excludeWriteOffId
          ? { writeOffId: { not: input.excludeWriteOffId } }
          : {}),
      },
    },
    select: {
      packingItemId: true,
      cartonNo: true,
      qty: true,
    },
  });

  for (const row of allocations) {
    const key = allocationKey(row.packingItemId, row.cartonNo);
    usedByKey[key] = (usedByKey[key] ?? 0) + row.qty;
  }
  return usedByKey;
}

export async function loadUsedQtyByCarton(input?: {
  excludeTransferId?: string | null;
  excludeWriteOffId?: string | null;
  writeOffWarehouseId?: string | null;
}) {
  const excludeTransferId = input?.excludeTransferId ?? null;
  const allocations = await prisma.stockTransferAllocation.findMany({
    where: excludeTransferId
      ? { line: { transferId: { not: excludeTransferId } } }
      : undefined,
    select: {
      packingItemId: true,
      cartonNo: true,
      qty: true,
    },
  });

  const usedByKey: Record<string, number> = {};
  for (const row of allocations) {
    const key = allocationKey(row.packingItemId, row.cartonNo);
    usedByKey[key] = (usedByKey[key] ?? 0) + row.qty;
  }

  const writeOffUsed = await loadWriteOffUsedByCarton({
    warehouseId: input?.writeOffWarehouseId,
    excludeWriteOffId: input?.excludeWriteOffId,
  });
  for (const [key, qty] of Object.entries(writeOffUsed)) {
    usedByKey[key] = (usedByKey[key] ?? 0) + qty;
  }
  return usedByKey;
}

export async function loadUsedQtyForShipment(
  shipmentId: string,
  excludeTransferId?: string | null,
) {
  const [allocations, shipment] = await Promise.all([
    prisma.stockTransferAllocation.findMany({
      where: {
        shipmentId,
        ...(excludeTransferId
          ? { line: { transferId: { not: excludeTransferId } } }
          : {}),
      },
      select: {
        packingItemId: true,
        cartonNo: true,
        qty: true,
      },
    }),
    prisma.shipment.findUnique({
      where: { id: shipmentId },
      select: { warehouseId: true },
    }),
  ]);

  const usedByKey: Record<string, number> = {};
  for (const row of allocations) {
    const key = allocationKey(row.packingItemId, row.cartonNo);
    usedByKey[key] = (usedByKey[key] ?? 0) + row.qty;
  }

  // Списания уменьшают остаток только того склада, на котором они оформлены.
  const writeOffUsed = await loadWriteOffUsedByCarton({
    warehouseId: shipment?.warehouseId ?? null,
    shipmentId,
  });
  for (const [key, qty] of Object.entries(writeOffUsed)) {
    usedByKey[key] = (usedByKey[key] ?? 0) + qty;
  }
  return usedByKey;
}

export async function getWarehouseCartonSlots(input: {
  warehouseId: string;
  excludeTransferId?: string | null;
  excludeWriteOffId?: string | null;
}): Promise<CartonSlot[]> {
  const shipments = await prisma.shipment.findMany({
    where: { warehouseId: input.warehouseId },
    select: {
      id: true,
      title: true,
      items: {
        select: {
          id: true,
          shipmentId: true,
          cartonLabel: true,
          cartonFrom: true,
          cartonTo: true,
          pcsPerCarton: true,
          totalPcs: true,
          receivedQty: true,
          productId: true,
          mappedName: true,
          mappedCode: true,
          mappedArticle: true,
          supplierName: true,
          grossWeightPerCarton: true,
          totalGrossWeight: true,
          volumeCbm: true,
          totalCbm: true,
        },
      },
    },
  });

  const items: PackingItemStockSource[] = [];
  const shipmentTitles: Record<string, string> = {};
  for (const shipment of shipments) {
    shipmentTitles[shipment.id] = shipment.title;
    for (const item of shipment.items) {
      items.push(item);
    }
  }

  const usedByKey = await loadUsedQtyByCarton({
    excludeTransferId: input.excludeTransferId,
    excludeWriteOffId: input.excludeWriteOffId,
    writeOffWarehouseId: input.warehouseId,
  });
  return buildCartonSlots({ items, shipmentTitles, usedByKey });
}

export type StockProductHit = {
  key: string;
  productId: string | null;
  productName: string;
  productCode: string;
  productArticle: string;
  supplierName: string;
  availableTotal: number;
  weightTotal: number;
  volumeTotal: number;
  cartons: {
    packingItemId: string;
    shipmentId: string;
    shipmentTitle: string;
    cartonNo: number;
    available: number;
    weight: number;
    volume: number;
  }[];
};

export function groupSlotsToProducts(
  slots: CartonSlot[],
  query: string,
  limit?: number,
): StockProductHit[] {
  const filtered = slots.filter((s) => matchesStockQuery(s, query));
  const groups = new Map<string, StockProductHit>();

  for (const slot of filtered) {
    const key = productGroupKey(slot);
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        productId: slot.productId,
        productName: slot.productName,
        productCode: slot.productCode,
        productArticle: slot.productArticle,
        supplierName: slot.supplierName,
        availableTotal: 0,
        weightTotal: 0,
        volumeTotal: 0,
        cartons: [],
      };
      groups.set(key, group);
    }
    const ratio = cartonRemainingRatio(slot);
    group.availableTotal += slot.available;
    group.weightTotal += slot.weightPerCarton * ratio;
    group.volumeTotal += slot.volumePerCarton * ratio;
    group.cartons.push({
      packingItemId: slot.packingItemId,
      shipmentId: slot.shipmentId,
      shipmentTitle: slot.shipmentTitle,
      cartonNo: slot.cartonNo,
      available: slot.available,
      weight: slot.weightPerCarton * ratio,
      volume: slot.volumePerCarton * ratio,
    });
  }

  const result = [...groups.values()]
    .map((g) => {
      // merge duplicate carton keys within a product (e.g. inbound + edge cases)
      const cartonMap = new Map<
        string,
        StockProductHit["cartons"][number]
      >();
      for (const c of g.cartons) {
        const ck = allocationKey(c.packingItemId, c.cartonNo);
        const prev = cartonMap.get(ck);
        if (prev) {
          prev.available = Math.round((prev.available + c.available) * 1000) / 1000;
          prev.weight += c.weight;
          prev.volume += c.volume;
        } else {
          cartonMap.set(ck, { ...c });
        }
      }
      const cartons = [...cartonMap.values()].sort((a, b) => {
        if (a.cartonNo !== b.cartonNo) return a.cartonNo - b.cartonNo;
        return a.shipmentTitle.localeCompare(b.shipmentTitle, "ru");
      });
      return {
        ...g,
        availableTotal: Math.round(
          cartons.reduce((sum, c) => sum + c.available, 0) * 1000,
        ) / 1000,
        weightTotal: roundTo(
          cartons.reduce((sum, c) => sum + c.weight, 0),
          3,
        ),
        volumeTotal: roundTo(
          cartons.reduce((sum, c) => sum + c.volume, 0),
          6,
        ),
        cartons,
      };
    })
    .sort((a, b) => a.productName.localeCompare(b.productName, "ru"));

  if (limit != null && Number.isFinite(limit)) {
    return result.slice(0, limit);
  }
  return result;
}

export async function getInboundWarehouseCartonSlots(
  warehouseId: string,
  options?: { excludeWriteOffId?: string | null },
): Promise<CartonSlot[]> {
  const transfers = await prisma.stockTransfer.findMany({
    where: { toWarehouseId: warehouseId },
    select: {
      lines: {
        select: {
          productId: true,
          productName: true,
          productCode: true,
          productArticle: true,
          allocations: {
            select: {
              packingItemId: true,
              shipmentId: true,
              cartonNo: true,
              qty: true,
            },
          },
        },
      },
    },
  });

  const shipmentIds = new Set<string>();
  for (const t of transfers) {
    for (const line of t.lines) {
      for (const a of line.allocations) {
        shipmentIds.add(a.shipmentId);
      }
    }
  }

  const shipments = shipmentIds.size
    ? await prisma.shipment.findMany({
        where: { id: { in: [...shipmentIds] } },
        select: { id: true, title: true },
      })
    : [];
  const shipmentTitles = Object.fromEntries(shipments.map((s) => [s.id, s.title]));

  // Also try supplierName from packing items for display
  const packingItemIds = new Set<string>();
  for (const t of transfers) {
    for (const line of t.lines) {
      for (const a of line.allocations) {
        packingItemIds.add(a.packingItemId);
      }
    }
  }
  const packingItems = packingItemIds.size
    ? await prisma.packingItem.findMany({
        where: { id: { in: [...packingItemIds] } },
        select: {
          id: true,
          supplierName: true,
          cartonLabel: true,
          cartonFrom: true,
          cartonTo: true,
          pcsPerCarton: true,
          totalPcs: true,
          receivedQty: true,
          grossWeightPerCarton: true,
          totalGrossWeight: true,
          volumeCbm: true,
          totalCbm: true,
        },
      })
    : [];
  const supplierByItem = Object.fromEntries(
    packingItems.map((i) => [i.id, i.supplierName]),
  );
  const metricsByItem = new Map(
    packingItems.map((i) => [i.id, cartonMetrics(i)] as const),
  );

  const merged = new Map<string, CartonSlot>();

  for (const t of transfers) {
    for (const line of t.lines) {
      for (const a of line.allocations) {
        if (a.qty <= 0) continue;
        const key = allocationKey(a.packingItemId, a.cartonNo);
        const existing = merged.get(key);
        if (existing) {
          existing.available =
            Math.round((existing.available + a.qty) * 1000) / 1000;
          existing.initialQty = existing.available;
          continue;
        }
        const metrics = metricsByItem.get(a.packingItemId);
        merged.set(key, {
          packingItemId: a.packingItemId,
          shipmentId: a.shipmentId,
          shipmentTitle: shipmentTitles[a.shipmentId] || "Поставка",
          cartonNo: a.cartonNo,
          initialQty: a.qty,
          available: a.qty,
          productId: line.productId,
          productName: line.productName,
          productCode: line.productCode,
          productArticle: line.productArticle,
          supplierName: supplierByItem[a.packingItemId] || "",
          weightPerCarton: metrics?.weightPerCarton ?? 0,
          volumePerCarton: metrics?.volumePerCarton ?? 0,
          fullCartonQty: metrics?.fullCartonQty ?? 0,
        });
      }
    }
  }

  // Списания, оформленные на этом складе, уменьшают приход по перемещениям.
  const writeOffUsed = await loadWriteOffUsedByCarton({
    warehouseId,
    excludeWriteOffId: options?.excludeWriteOffId ?? null,
  });
  for (const [key, slot] of [...merged.entries()]) {
    const used = writeOffUsed[key] ?? 0;
    if (used <= 0) continue;
    slot.available = roundTo(Math.max(0, slot.available - used), 3);
    if (slot.available <= 0) merged.delete(key);
  }

  return [...merged.values()];
}

export function mergeCartonSlotsByKey(slots: CartonSlot[]): CartonSlot[] {
  const byKey = new Map<string, CartonSlot>();
  for (const slot of slots) {
    const key = allocationKey(slot.packingItemId, slot.cartonNo);
    const existing = byKey.get(key);
    if (existing) {
      existing.available = roundTo(existing.available + slot.available, 3);
      existing.initialQty = roundTo(existing.initialQty + slot.initialQty, 3);
    } else {
      byKey.set(key, { ...slot });
    }
  }
  return [...byKey.values()].filter((slot) => slot.available > 0);
}

// Остатки склада в разрезе коробок: товары из поставок этого склада
// и приходы по перемещениям, за вычетом перемещений и списаний.
export async function getWarehouseStockSlots(input: {
  warehouseId: string;
  excludeWriteOffId?: string | null;
}): Promise<CartonSlot[]> {
  const [localSlots, inboundSlots] = await Promise.all([
    getWarehouseCartonSlots({
      warehouseId: input.warehouseId,
      excludeWriteOffId: input.excludeWriteOffId,
    }),
    getInboundWarehouseCartonSlots(input.warehouseId, {
      excludeWriteOffId: input.excludeWriteOffId,
    }),
  ]);
  return mergeCartonSlotsByKey([...localSlots, ...inboundSlots]);
}

export type WarehouseStock = {
  products: (StockProductHit & { cartonCount: number })[];
  totalWeight: number;
  totalVolume: number;
};

export async function getWarehouseStock(
  warehouseId: string,
  options?: {
    query?: string;
    limit?: number;
    excludeWriteOffId?: string | null;
  },
): Promise<WarehouseStock> {
  const slots = await getWarehouseStockSlots({
    warehouseId,
    excludeWriteOffId: options?.excludeWriteOffId,
  });

  const products = groupSlotsToProducts(
    slots,
    options?.query ?? "",
    options?.limit,
  ).map((p) => ({
    ...p,
    cartonCount: p.cartons.filter((c) => c.available > 0).length,
  }));

  return {
    products,
    totalWeight: roundTo(
      products.reduce((sum, p) => sum + p.weightTotal, 0),
      3,
    ),
    totalVolume: roundTo(
      products.reduce((sum, p) => sum + p.volumeTotal, 0),
      6,
    ),
  };
}
