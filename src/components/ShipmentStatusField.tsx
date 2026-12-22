"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { LoadingOverlay } from "@/components/LoadingOverlay";
import {
  SHIPMENT_STATUSES,
  shipmentStatusTone,
  type ShipmentStatusTone,
} from "@/lib/shipment-status";

const TONE_CLASSES: Record<ShipmentStatusTone, string> = {
  default: "bg-[var(--surface)] text-[var(--text)]",
  ok: "bg-[#e8f6ec] text-[#1a7f37]",
  warn: "bg-[#fff4e5] text-[#b35c00]",
  danger: "bg-[#fdeceb] text-[#c62828]",
  info: "bg-[#e8f1ff] text-[#1a5fb4]",
};

export function ShipmentStatusField({
  shipmentId,
  status,
}: {
  shipmentId: string;
  status: string;
}) {
  const router = useRouter();
  const [value, setValue] = useState(status);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [isPending, startTransition] = useTransition();

  async function save(nextStatus: string) {
    if (nextStatus === value) return;
    const previous = value;
    setValue(nextStatus);
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/shipments/${shipmentId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Не удалось сохранить статус");
      startTransition(() => router.refresh());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setValue(previous);
    } finally {
      setSaving(false);
    }
  }

  // Статус, которого нет в списке (например, старые данные), показываем
  // как есть, чтобы его можно было перевести в известный.
  const options = SHIPMENT_STATUSES.some((option) => option.value === value)
    ? SHIPMENT_STATUSES
    : [{ value, label: value, tone: "default" as const }, ...SHIPMENT_STATUSES];

  return (
    <span className="inline-flex flex-col">
      {saving || isPending ? <LoadingOverlay label="Сохраняем статус..." /> : null}
      <span className="relative inline-flex items-center">
        <select
          value={value}
          onChange={(event) => void save(event.target.value)}
          disabled={saving || isPending}
          aria-label="Статус поставки"
          title="Изменить статус поставки"
          className={`cursor-pointer appearance-none rounded-md border border-black/5 py-0.5 pl-2 pr-6 text-xs font-medium disabled:opacity-60 ${
            TONE_CLASSES[shipmentStatusTone(value)]
          }`}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <span className="pointer-events-none absolute right-2 text-[10px] opacity-70">▾</span>
      </span>
      {error ? <span className="mt-1 text-xs text-[#c62828]">{error}</span> : null}
    </span>
  );
}
