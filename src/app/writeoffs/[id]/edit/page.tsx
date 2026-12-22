import Link from "next/link";
import { notFound } from "next/navigation";
import { AppHeader, PageShell, Panel } from "@/components/ui";
import { WriteOffForm } from "@/components/WriteOffForm";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function EditWriteOffPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const writeOff = await prisma.stockWriteOff.findUnique({
    where: { id },
    include: {
      warehouse: true,
      lines: {
        orderBy: { sortOrder: "asc" },
        include: {
          allocations: { orderBy: { cartonNo: "asc" } },
        },
      },
    },
  });
  if (!writeOff) notFound();

  return (
    <div>
      <AppHeader active="/writeoffs" />
      <PageShell
        title="Редактирование списания"
        description={
          writeOff.reason
            ? `${writeOff.warehouse.name} · ${writeOff.reason}`
            : writeOff.warehouse.name
        }
        actions={
          <Link
            href="/writeoffs"
            className="rounded-lg border border-[var(--border)] bg-white px-4 py-2 text-sm font-medium hover:bg-[var(--surface)]"
          >
            К списку
          </Link>
        }
      >
        <Panel className="fade-in px-5 py-5">
          <WriteOffForm
            mode="edit"
            writeOffId={writeOff.id}
            initial={{
              id: writeOff.id,
              warehouseId: writeOff.warehouseId,
              reason: writeOff.reason,
              note: writeOff.note,
              lines: writeOff.lines.map((line) => ({
                productId: line.productId,
                productName: line.productName,
                productCode: line.productCode,
                productArticle: line.productArticle,
                note: line.note,
                qty: line.qty,
                allocations: line.allocations.map((a) => ({
                  packingItemId: a.packingItemId,
                  shipmentId: a.shipmentId,
                  cartonNo: a.cartonNo,
                  qty: a.qty,
                })),
              })),
            }}
          />
        </Panel>
      </PageShell>
    </div>
  );
}
