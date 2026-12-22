import Link from "next/link";
import { AppHeader, PageShell, Panel } from "@/components/ui";
import { WriteOffForm } from "@/components/WriteOffForm";

export const dynamic = "force-dynamic";

export default function NewWriteOffPage() {
  return (
    <div>
      <AppHeader active="/writeoffs" />
      <PageShell
        title="Новое списание"
        description="Выберите склад и заполните список списываемых товаров с коробками"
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
          <WriteOffForm mode="create" />
        </Panel>
      </PageShell>
    </div>
  );
}
