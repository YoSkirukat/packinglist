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

export async function GET() {
  const { error } = await requireApiUser();
  if (error) return error;

  const writeOffs = await prisma.stockWriteOff.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      warehouse: true,
      createdBy: { select: { login: true } },
      lines: { select: { qty: true } },
    },
  });

  return NextResponse.json({
    writeOffs: writeOffs.map((w) => ({
      ...w,
      lineCount: w.lines.length,
      totalQty: w.lines.reduce((sum, l) => sum + l.qty, 0),
    })),
  });
}

export async function POST(request: Request) {
  const { user, error } = await requireApiUser();
  if (error) return error;

  try {
    const body = await request.json().catch(() => ({}));
    const warehouseId = String(body.warehouseId ?? "");
    const reason = String(body.reason ?? "").trim();
    const note = String(body.note ?? "").trim();
    const lines = (Array.isArray(body.lines) ? body.lines : []) as WriteOffLineInput[];

    if (!warehouseId) {
      throw new Error("Укажите склад");
    }
    const warehouse = await prisma.warehouse.findUnique({
      where: { id: warehouseId },
    });
    if (!warehouse) {
      throw new Error("Склад не найден");
    }

    const slots = await getWarehouseStockSlots({ warehouseId });
    const validated = validateWriteOffLines({ warehouseId, lines, slots });

    const writeOff = await prisma.$transaction(async (tx) => {
      const created = await tx.stockWriteOff.create({
        data: {
          warehouseId,
          reason,
          note,
          createdById: user.id,
        },
      });

      for (const line of validated) {
        await tx.stockWriteOffLine.create({
          data: {
            writeOffId: created.id,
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
        where: { id: created.id },
        include: writeOffInclude,
      });
    });

    await logActivity({
      userId: user.id,
      action: "writeoff.create",
      message: `${user.login} создал списание со склада ${writeOff.warehouse.name}`,
    });

    return NextResponse.json({ writeOff });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 400 },
    );
  }
}
