import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { requireApiUser } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { prisma } from "@/lib/prisma";
import { applyMappingsToItems } from "@/lib/catalog";
import { normalizeSupplierName } from "@/lib/packing-list";
import { allocationKey, expandItemCartons } from "@/lib/stock";
import { loadUsedQtyForShipment } from "@/lib/stock-query";

const NUMERIC_FIELDS = [
  "cartonFrom",
  "cartonTo",
  "pcsPerCarton",
  "totalPcs",
  "totalCartons",
  "grossWeightPerCarton",
  "totalGrossWeight",
  "lengthCm",
  "widthCm",
  "heightCm",
  "volumeCbm",
  "totalCbm",
] as const;

const TEXT_FIELDS: Record<string, number> = {
  cartonLabel: 120,
  mark: 200,
};

const FIELD_LABELS: Record<string, string> = {
  cartonFrom: "Коробки",
  cartonTo: "Коробки",
  cartonLabel: "Коробки",
  mark: "Маркировка",
  pcsPerCarton: "Шт / кор.",
  totalPcs: "Всего шт",
  remainingQty: "Остаток шт",
  totalCartons: "Коробок",
  grossWeightPerCarton: "Вес / кор., кг",
  totalGrossWeight: "Всего кг",
  lengthCm: "Длина, см",
  widthCm: "Ширина, см",
  heightCm: "Высота, см",
  volumeCbm: "м³",
  totalCbm: "Всего м³",
};

function fieldLabel(field: string) {
  return FIELD_LABELS[field] ?? field;
}

function numberValue(value: unknown, field: string) {
  if (value === null || value === undefined || value === "") return null;
  const normalized =
    typeof value === "number"
      ? value
      : Number(String(value).replace(/\s+/g, "").replace(",", "."));
  if (!Number.isFinite(normalized)) {
    throw new Error(`Поле «${fieldLabel(field)}»: нужно число`);
  }
  if (normalized < 0) {
    throw new Error(`Поле «${fieldLabel(field)}»: значение не может быть отрицательным`);
  }
  if (field === "cartonFrom" || field === "cartonTo") {
    const rounded = Math.round(normalized);
    if (Math.abs(normalized - rounded) > 1e-9) {
      throw new Error(`Поле «${fieldLabel(field)}»: номер коробки должен быть целым`);
    }
    return rounded;
  }
  return Math.round(normalized * 1000) / 1000;
}

function round3(value: number) {
  return Math.round(value * 1000) / 1000;
}

function usedQtyForCartons(
  itemId: string,
  cartonNos: number[],
  usedByKey: Record<string, number>,
) {
  return cartonNos.reduce(
    (sum, cartonNo) => sum + (usedByKey[allocationKey(itemId, cartonNo)] ?? 0),
    0,
  );
}

function parseCartonLabel(raw: unknown) {
  const cartonLabel = String(raw ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, TEXT_FIELDS.cartonLabel ?? 120);
  const numbers = [...cartonLabel.matchAll(/\d+/g)].map((match) => Number(match[0]));
  return {
    cartonLabel,
    cartonFrom: numbers.length > 0 ? Math.min(...numbers) : null,
    cartonTo: numbers.length > 0 ? Math.max(...numbers) : null,
  };
}

const CREATE_ITEM_LIMIT = 200;

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { user, error } = await requireApiUser();
  if (error) return error;

  try {
    const { id } = await context.params;
    const body = await request.json().catch(() => ({}));
    const rawItems: unknown[] = Array.isArray(body?.items)
      ? body.items
      : body && typeof body === "object" && "supplierName" in body
        ? [body]
        : [];

    if (rawItems.length === 0) {
      return NextResponse.json({ error: "Нет данных для новой строки" }, { status: 400 });
    }
    if (rawItems.length > CREATE_ITEM_LIMIT) {
      return NextResponse.json(
        { error: "Слишком много строк за один раз" },
        { status: 400 },
      );
    }

    const shipment = await prisma.shipment.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!shipment) {
      return NextResponse.json({ error: "Поставка не найдена" }, { status: 404 });
    }

    const last = await prisma.packingItem.findFirst({
      where: { shipmentId: id },
      orderBy: { lineNo: "desc" },
      select: { lineNo: true },
    });
    let lineNo = last?.lineNo ?? 0;

    const prepared = rawItems.map((row, index) => {
      const source = (row ?? {}) as Record<string, unknown>;
      const supplierName = String(source.supplierName ?? "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 500);
      if (!supplierName) {
        throw new Error(`Строка ${index + 1}: укажите название товара`);
      }

      const numbers: Partial<Record<(typeof NUMERIC_FIELDS)[number], number | null>> = {};
      for (const field of NUMERIC_FIELDS) {
        if (field === "cartonFrom" || field === "cartonTo") continue;
        numbers[field] = numberValue(source[field] ?? null, field);
      }
      // Остаток для новой строки — это и есть фактически принятое количество:
      // израсходовать из неё ещё ничего не успели.
      const receivedQty = numberValue(source.remainingQty ?? null, "remainingQty");

      const label = parseCartonLabel(source.cartonLabel);
      const totalCartons =
        numbers.totalCartons ??
        (label.cartonFrom != null && label.cartonTo != null
          ? label.cartonTo - label.cartonFrom + 1
          : null);
      const totalPcs =
        numbers.totalPcs ??
        (numbers.pcsPerCarton != null && totalCartons != null
          ? round3(numbers.pcsPerCarton * totalCartons)
          : null);
      const totalGrossWeight =
        numbers.totalGrossWeight ??
        (numbers.grossWeightPerCarton != null && totalCartons != null
          ? round3(numbers.grossWeightPerCarton * totalCartons)
          : null);
      const totalCbm =
        numbers.totalCbm ??
        (numbers.volumeCbm != null && totalCartons != null
          ? round3(numbers.volumeCbm * totalCartons)
          : null);

      lineNo += 1;
      return {
        shipmentId: id,
        lineNo,
        cartonLabel: label.cartonLabel,
        cartonFrom: label.cartonFrom,
        cartonTo: label.cartonTo,
        mark: String(source.mark ?? "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, TEXT_FIELDS.mark ?? 200),
        supplierName,
        supplierKey: normalizeSupplierName(supplierName),
        // Название введено вручную — не разбиваем его на части при следующей загрузке.
        nameLocked: true,
        pcsPerCarton: numbers.pcsPerCarton ?? null,
        totalPcs,
        receivedQty,
        totalCartons,
        grossWeightPerCarton: numbers.grossWeightPerCarton ?? null,
        totalGrossWeight,
        lengthCm: numbers.lengthCm ?? null,
        widthCm: numbers.widthCm ?? null,
        heightCm: numbers.heightCm ?? null,
        volumeCbm: numbers.volumeCbm ?? null,
        totalCbm,
      };
    });

    const mapped = await applyMappingsToItems(prepared);

    const created = await prisma.$transaction(
      mapped.map((item) =>
        prisma.packingItem.create({
          data: {
            ...item,
            mappedName: item.mappedName,
            mappedCode: item.mappedCode,
            mappedArticle: item.mappedArticle,
            productId: item.productId,
          },
        }),
      ),
    );

    const names = created
      .slice(0, 3)
      .map((item) => `«${item.supplierName}»`)
      .join(", ");
    await logActivity({
      userId: user.id,
      shipmentId: id,
      action: "packing_item.create",
      message: `${user.login} добавил строк в поставку: ${created.length}${names ? ` — ${names}${created.length > 3 ? " и др." : ""}` : ""}`,
    });

    return NextResponse.json({ ok: true, created: created.map((item) => item.id) });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 400 },
    );
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { user, error } = await requireApiUser();
  if (error) return error;

  try {
    const { id } = await context.params;
    const body = await request.json().catch(() => ({}));
    const rawUpdates: unknown[] = Array.isArray(body?.updates) ? body.updates : [];

    if (rawUpdates.length === 0) {
      return NextResponse.json({ error: "Нет изменений для сохранения" }, { status: 400 });
    }
    if (rawUpdates.length > 2000) {
      return NextResponse.json(
        { error: "Слишком много строк за один раз" },
        { status: 400 },
      );
    }

    const shipment = await prisma.shipment.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!shipment) {
      return NextResponse.json({ error: "Поставка не найдена" }, { status: 404 });
    }

    const ids = [
      ...new Set(
        rawUpdates
          .map((row) => String((row as { id?: unknown } | null)?.id ?? ""))
          .filter(Boolean),
      ),
    ];
    const existing = await prisma.packingItem.findMany({
      where: { shipmentId: id, id: { in: ids } },
    });
    const existingById = new Map(existing.map((item) => [item.id, item]));
    if (ids.some((itemId) => !existingById.has(itemId))) {
      return NextResponse.json({ error: "Строка поставки не найдена" }, { status: 404 });
    }

    // Остаток правят в штуках «на сейчас», а храним фактически принятое
    // количество, поэтому нужны уже израсходованные с коробок штуки.
    const remainingRequested = rawUpdates.some(
      (row) => (row as { remainingQty?: unknown } | null)?.remainingQty !== undefined,
    );
    const usedByKey = remainingRequested ? await loadUsedQtyForShipment(id) : {};

    const changedFields = new Set<string>();
    const operations: Prisma.PrismaPromise<unknown>[] = [];

    for (const row of rawUpdates) {
      const source = (row ?? {}) as Record<string, unknown>;
      const itemId = String(source.id ?? "");
      const item = existingById.get(itemId);
      if (!item) continue;

      const data: Record<string, unknown> = {};
      for (const field of NUMERIC_FIELDS) {
        if (source[field] === undefined) continue;
        data[field] = numberValue(source[field], field);
        changedFields.add(field);
      }
      for (const [field, maxLength] of Object.entries(TEXT_FIELDS)) {
        if (source[field] === undefined) continue;
        data[field] = String(source[field] ?? "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, maxLength);
        changedFields.add(field);
      }
      if (source.remainingQty !== undefined) {
        const remaining = numberValue(source.remainingQty, "remainingQty");
        if (remaining == null) {
          // Пустое поле — возвращаем расчёт остатка по коробкам.
          data.receivedQty = null;
        } else {
          const cartonNos = expandItemCartons({
            ...item,
            cartonLabel:
              typeof data.cartonLabel === "string" ? data.cartonLabel : item.cartonLabel,
            cartonFrom:
              "cartonFrom" in data ? (data.cartonFrom as number | null) : item.cartonFrom,
            cartonTo: "cartonTo" in data ? (data.cartonTo as number | null) : item.cartonTo,
          });
          data.receivedQty = round3(
            remaining + usedQtyForCartons(item.id, cartonNos, usedByKey),
          );
        }
        changedFields.add("remainingQty");
      }
      if (Object.keys(data).length === 0) continue;

      operations.push(
        prisma.packingItem.update({
          where: { id: itemId },
          data: data as Prisma.PackingItemUncheckedUpdateInput,
        }),
      );
    }

    if (operations.length === 0) {
      return NextResponse.json({ ok: true, updated: 0 });
    }

    await prisma.$transaction(operations);

    const labels = [...new Set([...changedFields].map((field) => fieldLabel(field)))];
    await logActivity({
      userId: user.id,
      shipmentId: id,
      action: "packing_item.edit",
      message: `${user.login} изменил таблицу поставки: строк — ${operations.length}, колонки — ${labels.join(", ")}`,
    });

    return NextResponse.json({ ok: true, updated: operations.length });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 400 },
    );
  }
}
