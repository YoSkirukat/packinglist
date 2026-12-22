import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireApiUser } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { validateWriteOffLines, type WriteOffLineInput } from "@/lib/stock";
import { getWarehouseStockSlots } from "@/lib/stock-query";

const writeOffInclude = {
  warehouse: true,
  createdBy: { select: { login: true } },
  lines: {
    orderBy: { sortOrder: "asc" as const },
    include: {
      allocations: {
        orderBy: [{ cartonNo: "asc" as const }],
      },
    },
  },
};

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { error } = await requireApiUser();
  if (error) return error;

  const { id } = await context.params;
  const writeOff = await prisma.stockWriteOff.findUnique({
    where: { id },
    include: writeOffInclude,
  });
  if (!writeOff) {
    return NextResponse.json({ error: "Списание не найдено" }, { status: 404 });
  }
  return NextResponse.json({ writeOff });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { user, error } = await requireApiUser();
  if (error) return error;

  try {
    const { id } = await context.params;
    const existing = await prisma.stockWriteOff.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "Списание не найдено" }, { status: 404 });
    }

    const body = await request.json().catch(() => ({}));
    const warehouseId = String(body.warehouseId ?? existing.warehouseId);
    const reason = String(body.reason ?? existing.reason).trim();
    const note = String(body.note ?? existing.note).trim();
    const lines = (Array.isArray(body.lines) ? body.lines : []) as WriteOffLineInput[];

    const warehouse = await prisma.warehouse.findUnique({
      where: { id: warehouseId },
    });
    if (!warehouse) {
      throw new Error("Склад не найден");
    }

    const slots = await getWarehouseStockSlots({
      warehouseId,
      excludeWriteOffId: id,
    });
    const validated = validateWriteOffLines({ warehouseId, lines, slots });

    const writeOff = await prisma.$transaction(async (tx) => {
      await tx.stockWriteOffAllocation.deleteMany({
        where: { line: { writeOffId: id } },
      });
      await tx.stockWriteOffLine.deleteMany({ where: { writeOffId: id } });

      await tx.stockWriteOff.update({
        where: { id },
        data: {
          warehouseId,
          reason,
          note,
        },
      });

      for (const line of validated) {
        await tx.stockWriteOffLine.create({
          data: {
            writeOffId: id,
            productId: line.productId,
            productName: line.productName,
            productCode: line.productCode,
            productArticle: line.productArticle,
            note: line.note,
            qty: line.qty,
            sortOrder: line.sortOrder,
            allocations: {
              create: line.allocations.map((a) => ({
                packingItemId: a.packingItemId,
                shipmentId: a.shipmentId,
                cartonNo: a.cartonNo,
                qty: a.qty,
              })),
            },
          },
        });
      }

      return tx.stockWriteOff.findUniqueOrThrow({
        where: { id },
        include: writeOffInclude,
      });
    });

    await logActivity({
      userId: user.id,
      action: "writeoff.update",
      message: `${user.login} изменил списание со склада ${writeOff.warehouse.name}`,
    });

    return NextResponse.json({ writeOff });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 400 },
    );
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { user, error } = await requireApiUser();
  if (error) return error;

  try {
    const { id } = await context.params;
    const writeOff = await prisma.stockWriteOff.findUnique({
      where: { id },
      include: { warehouse: true },
    });
    if (!writeOff) {
      return NextResponse.json({ error: "Списание не найдено" }, { status: 404 });
    }

    await prisma.stockWriteOff.delete({ where: { id } });

    await logActivity({
      userId: user.id,
      action: "writeoff.delete",
      message: `${user.login} удалил списание со склада ${writeOff.warehouse.name}`,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 400 },
    );
  }
}
