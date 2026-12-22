import Link from "next/link";
import { AppHeader, EmptyState, PageShell, Panel } from "@/components/ui";
import { DeleteWriteOffButton } from "@/components/DeleteWriteOffButton";
import { prisma } from "@/lib/prisma";
import { formatDateTime, formatNumber } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function WriteOffsPage() {
  const writeOffs = await prisma.stockWriteOff.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      warehouse: true,
      createdBy: { select: { login: true } },
      lines: { select: { qty: true } },
    },
  });

  return (
    <div>
      <AppHeader active="/writeoffs" />
      <PageShell
        title="Списание товаров"
        description="Учёт списаний брака, боя, пересортицы и недостач со складов"
        actions={
          <Link
            href="/writeoffs/new"
            className="rounded-lg bg-[var(--brand)] px-4 py-2 text-sm font-medium text-[#1a1a1a] hover:brightness-95"
          >
            Создать списание
          </Link>
        }
      >
        <Panel className="fade-in">
          {writeOffs.length === 0 ? (
            <EmptyState
              title="Списаний ещё нет"
              description="Создайте списание: укажите склад, причину и добавьте товары с выбором коробок."
            />
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Дата</th>
                    <th>Склад</th>
                    <th>Причина</th>
                    <th>Позиций</th>
                    <th>Шт</th>
                    <th>Кто создал</th>
                    <th>Комментарий</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {writeOffs.map((writeOff) => {
                    const totalQty = writeOff.lines.reduce((sum, l) => sum + l.qty, 0);
                    const label = writeOff.reason
                      ? `${writeOff.warehouse.name} · ${writeOff.reason}`
                      : writeOff.warehouse.name;
                    return (
                      <tr key={writeOff.id}>
                        <td>{formatDateTime(writeOff.createdAt)}</td>
                        <td>{writeOff.warehouse.name}</td>
                        <td>{writeOff.reason || "—"}</td>
                        <td>{formatNumber(writeOff.lines.length)}</td>
                        <td>{formatNumber(totalQty)}</td>
                        <td>{writeOff.createdBy.login}</td>
                        <td className="text-[var(--muted)]">{writeOff.note || "—"}</td>
                        <td>
                          <div className="flex flex-wrap justify-end gap-2">
                            <DeleteWriteOffButton
                              writeOffId={writeOff.id}
                              label={label}
                            />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </PageShell>
    </div>
  );
}
