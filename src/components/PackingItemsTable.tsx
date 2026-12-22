"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatNumber } from "@/lib/format";
import { LoadingOverlay } from "@/components/LoadingOverlay";
import { PackingItemNameCell } from "@/components/PackingItemNameCell";
import { ProductPhotoPreview } from "@/components/ProductPhotoPreview";

export type PackingTableItem = {
  id: string;
  lineNo: number;
  cartonLabel: string;
  cartonFrom: number | null;
  cartonTo: number | null;
  mark: string;
  supplierName: string;
  mappedName: string;
  mappedCode: string;
  mappedArticle: string;
  pcsPerCarton: number | null;
  totalPcs: number | null;
  receivedQty: number | null;
  totalCartons: number | null;
  grossWeightPerCarton: number | null;
  totalGrossWeight: number | null;
  lengthCm: number | null;
  widthCm: number | null;
  heightCm: number | null;
  volumeCbm: number | null;
  totalCbm: number | null;
};

type Item = PackingTableItem;

type FieldKey =
  | "cartons"
  | "pcsPerCarton"
  | "totalPcs"
  | "remaining"
  | "totalCartons"
  | "grossWeightPerCarton"
  | "totalGrossWeight"
  | "lengthCm"
  | "widthCm"
  | "heightCm"
  | "volumeCbm"
  | "totalCbm";

type Draft = Partial<Record<FieldKey, string>>;
type Drafts = Record<string, Draft>;

// Черновик новой строки, которую пользователь добавляет вручную.
type NewRowDraft = {
  key: string;
  supplierName: string;
  cartonLabel: string;
  pcsPerCarton: string;
  totalPcs: string;
  remaining: string;
  totalCartons: string;
  grossWeightPerCarton: string;
  totalGrossWeight: string;
  lengthCm: string;
  widthCm: string;
  heightCm: string;
  volumeCbm: string;
  totalCbm: string;
};

type NewRowField = Exclude<keyof NewRowDraft, "key">;

const NEW_ROW_NUMERIC_FIELDS = [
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

function emptyNewRow(key: string): NewRowDraft {
  return {
    key,
    supplierName: "",
    cartonLabel: "",
    pcsPerCarton: "",
    totalPcs: "",
    remaining: "",
    totalCartons: "",
    grossWeightPerCarton: "",
    totalGrossWeight: "",
    lengthCm: "",
    widthCm: "",
    heightCm: "",
    volumeCbm: "",
    totalCbm: "",
  };
}

const FIELD_LABELS: Record<string, string> = {
  pcsPerCarton: "Шт / кор.",
  totalPcs: "Всего шт",
  remaining: "Остаток шт",
  totalCartons: "Коробок",
  grossWeightPerCarton: "Вес / кор., кг",
  totalGrossWeight: "Всего кг",
  lengthCm: "Длина, см",
  widthCm: "Ширина, см",
  heightCm: "Высота, см",
  volumeCbm: "м³",
  totalCbm: "Всего м³",
};

function round3(value: number) {
  return Math.round(value * 1000) / 1000;
}

function sizeLabel(item: Pick<Item, "lengthCm" | "widthCm" | "heightCm">) {
  if (item.lengthCm == null && item.widthCm == null && item.heightCm == null) {
    return "—";
  }
  return [item.lengthCm, item.widthCm, item.heightCm]
    .map((n) => (n == null ? "—" : formatNumber(n, n % 1 === 0 ? 0 : 1)))
    .join(" × ");
}

function firstPresent<K extends keyof Item>(group: Item[], key: K): Item[K] {
  for (const item of group) {
    if (item[key] != null) return item[key];
  }
  return group[0]![key];
}

function boxMetrics(group: Item[]) {
  return {
    totalCartons: firstPresent(group, "totalCartons"),
    grossWeightPerCarton: firstPresent(group, "grossWeightPerCarton"),
    totalGrossWeight: firstPresent(group, "totalGrossWeight"),
    lengthCm: firstPresent(group, "lengthCm"),
    widthCm: firstPresent(group, "widthCm"),
    heightCm: firstPresent(group, "heightCm"),
    volumeCbm: firstPresent(group, "volumeCbm"),
    totalCbm: firstPresent(group, "totalCbm"),
  };
}

function cartonRange(item: Item) {
  if (item.cartonFrom != null && item.cartonTo != null && item.cartonFrom !== item.cartonTo) {
    return `${item.cartonFrom}–${item.cartonTo}`;
  }
  if (item.cartonFrom != null) return String(item.cartonFrom);
  return item.cartonLabel || "—";
}

function cartonInput(item: Item) {
  if (item.cartonFrom != null && item.cartonTo != null && item.cartonFrom !== item.cartonTo) {
    return `${item.cartonFrom}-${item.cartonTo}`;
  }
  if (item.cartonFrom != null) return String(item.cartonFrom);
  return item.cartonLabel || "";
}

function sameCarton(a: Item, b: Item) {
  if (a.cartonFrom != null && b.cartonFrom != null) {
    return a.cartonFrom === b.cartonFrom && a.cartonTo === b.cartonTo;
  }
  return Boolean(a.cartonLabel) && a.cartonLabel === b.cartonLabel;
}

function cartonGroupSize(items: Item[], start: number) {
  let size = 1;
  while (start + size < items.length && sameCarton(items[start]!, items[start + size]!)) {
    size += 1;
  }
  return size;
}

// Ячейка общая для всей коробки (rowSpan). Правим тот товар, из которого
// таблица берёт значение, чтобы итоги не задваивались.
function groupOwner(group: Item[], key: keyof Item) {
  for (const item of group) {
    if (item[key] != null) return item;
  }
  return group[0]!;
}

function dimsOwner(group: Item[]) {
  return (
    group.find(
      (item) => item.lengthCm != null || item.widthCm != null || item.heightCm != null,
    ) ?? group[0]!
  );
}

function productsInBoxLabel(count: number) {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} товар в коробке`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return `${count} товара в коробке`;
  }
  return `${count} товаров в коробке`;
}

function inputValue(value: number | null) {
  return value == null ? "" : String(value);
}

function parseNumberInput(raw: string, label: string): number | null {
  const text = raw.trim();
  if (!text) return null;
  const value = Number(text.replace(/\s+/g, "").replace(",", "."));
  if (!Number.isFinite(value)) {
    throw new Error(`Поле «${label}»: нужно число`);
  }
  if (value < 0) {
    throw new Error(`Поле «${label}»: значение не может быть отрицательным`);
  }
  return round3(value);
}

// Собирает значения для сохранения строки с пересчётом итоговых колонок
// из значений «на коробку», если пользователь не ввёл их вручную.
function buildCandidate(item: Item, draft: Draft, countOwner: boolean) {
  const candidate: Record<string, unknown> = {};

  let from = item.cartonFrom;
  let to = item.cartonTo;
  let cartonsChanged = false;
  if (draft.cartons !== undefined) {
    const text = draft.cartons.replace(/\s+/g, " ").trim();
    const numbers = [...text.matchAll(/\d+/g)].map((match) => Number(match[0]));
    from = numbers.length > 0 ? Math.min(...numbers) : null;
    to = numbers.length > 0 ? Math.max(...numbers) : null;
    candidate.cartonFrom = from;
    candidate.cartonTo = to;
    candidate.cartonLabel = text;
    cartonsChanged = true;
  }

  let totalCartons = item.totalCartons;
  let cartonsCountChanged = false;
  if (draft.totalCartons !== undefined) {
    totalCartons = parseNumberInput(draft.totalCartons, FIELD_LABELS.totalCartons!);
    candidate.totalCartons = totalCartons;
    cartonsCountChanged = true;
  } else if (cartonsChanged && countOwner && from != null && to != null) {
    totalCartons = to - from + 1;
    candidate.totalCartons = totalCartons;
    cartonsCountChanged = true;
  }

  let pcsPerCarton = item.pcsPerCarton;
  let pcsChanged = false;
  if (draft.pcsPerCarton !== undefined) {
    pcsPerCarton = parseNumberInput(draft.pcsPerCarton, FIELD_LABELS.pcsPerCarton!);
    candidate.pcsPerCarton = pcsPerCarton;
    pcsChanged = true;
  }
  if (draft.totalPcs !== undefined) {
    candidate.totalPcs = parseNumberInput(draft.totalPcs, FIELD_LABELS.totalPcs!);
  } else if ((pcsChanged || cartonsCountChanged) && pcsPerCarton != null && totalCartons != null) {
    candidate.totalPcs = round3(pcsPerCarton * totalCartons);
  }

  // «Остаток шт» правят в штуках на сейчас; сервер сам переведёт его
  // в фактически принятое количество с учётом расхода.
  if (draft.remaining !== undefined) {
    candidate.remainingQty = parseNumberInput(draft.remaining, FIELD_LABELS.remaining!);
  }

  let weightPerCarton = item.grossWeightPerCarton;
  let weightChanged = false;
  if (draft.grossWeightPerCarton !== undefined) {
    weightPerCarton = parseNumberInput(
      draft.grossWeightPerCarton,
      FIELD_LABELS.grossWeightPerCarton!,
    );
    candidate.grossWeightPerCarton = weightPerCarton;
    weightChanged = true;
  }
  if (draft.totalGrossWeight !== undefined) {
    candidate.totalGrossWeight = parseNumberInput(
      draft.totalGrossWeight,
      FIELD_LABELS.totalGrossWeight!,
    );
  } else if (
    (weightChanged || cartonsCountChanged) &&
    weightPerCarton != null &&
    totalCartons != null
  ) {
    candidate.totalGrossWeight = round3(weightPerCarton * totalCartons);
  }

  let volume = item.volumeCbm;
  let volumeChanged = false;
  if (draft.volumeCbm !== undefined) {
    volume = parseNumberInput(draft.volumeCbm, FIELD_LABELS.volumeCbm!);
    candidate.volumeCbm = volume;
    volumeChanged = true;
  }
  if (draft.totalCbm !== undefined) {
    candidate.totalCbm = parseNumberInput(draft.totalCbm, FIELD_LABELS.totalCbm!);
  } else if ((volumeChanged || cartonsCountChanged) && volume != null && totalCartons != null) {
    candidate.totalCbm = round3(volume * totalCartons);
  }

  for (const field of ["lengthCm", "widthCm", "heightCm"] as const) {
    if (draft[field] === undefined) continue;
    candidate[field] = parseNumberInput(draft[field], FIELD_LABELS[field]!);
  }

  return candidate;
}

function CellInput({
  value,
  onChange,
  label,
  dirty,
  className = "",
  inputMode = "decimal",
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  dirty: boolean;
  className?: string;
  inputMode?: "text" | "decimal";
  placeholder?: string;
}) {
  return (
    <input
      type="text"
      inputMode={inputMode}
      value={value}
      aria-label={label}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
      className={`table-input ${dirty ? "is-dirty" : ""} ${className}`.trim()}
    />
  );
}

export function PackingItemsTable({
  items,
  shipmentId,
  photoUrls,
  remainingById,
}: {
  items: Item[];
  shipmentId: string;
  photoUrls: Record<string, string>;
  remainingById: Record<string, number | null>;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [drafts, setDrafts] = useState<Drafts>({});
  const [newRows, setNewRows] = useState<NewRowDraft[]>([]);
  const [deletedIds, setDeletedIds] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshLabel, setRefreshLabel] = useState("");
  const [isPending, startTransition] = useTransition();
  const newRowSeq = useRef(0);

  // Удалённые в режиме правки строки скрываем сразу, а на сервере удаляем
  // при сохранении — до этого их можно вернуть.
  const visibleItems = useMemo(
    () => items.filter((item) => !deletedIds.has(item.id)),
    [items, deletedIds],
  );

  // В общих коробках количество коробок хранится в одном товаре группы,
  // иначе итоги по поставке задвоятся.
  const cartonCountOwnerIds = useMemo(() => {
    const ids = new Set<string>();
    let index = 0;
    while (index < visibleItems.length) {
      const size = cartonGroupSize(visibleItems, index);
      const group = visibleItems.slice(index, index + size);
      ids.add(groupOwner(group, "totalCartons").id);
      index += size;
    }
    return ids;
  }, [visibleItems]);

  function draftText(itemId: string, field: FieldKey, fallback: string) {
    const value = drafts[itemId]?.[field];
    return value === undefined ? fallback : value;
  }

  function hasDraft(itemId: string, field: FieldKey) {
    return drafts[itemId]?.[field] !== undefined;
  }

  function setDraftField(itemId: string, field: FieldKey, value: string) {
    setDrafts((prev) => ({
      ...prev,
      [itemId]: { ...(prev[itemId] ?? {}), [field]: value },
    }));
  }

  function setDraftForGroup(group: Item[], field: FieldKey, value: string) {
    setDrafts((prev) => {
      const next: Drafts = { ...prev };
      for (const member of group) {
        next[member.id] = { ...(next[member.id] ?? {}), [field]: value };
      }
      return next;
    });
  }

  function buildUpdates() {
    const updates: Record<string, unknown>[] = [];
    for (const item of visibleItems) {
      const draft = drafts[item.id];
      if (!draft) continue;
      const candidate = buildCandidate(item, draft, cartonCountOwnerIds.has(item.id));
      if ("remainingQty" in candidate) {
        const typed = candidate.remainingQty as number | null;
        const current = remainingById[item.id] ?? null;
        // Остаток не изменился — переопределение не нужно, пусть считается как раньше.
        const unchangedNumber =
          typed != null && current != null && Math.abs(typed - current) < 1e-9;
        const unchangedEmpty = typed == null && item.receivedQty == null;
        if (unchangedNumber || unchangedEmpty) delete candidate.remainingQty;
      }
      const data: Record<string, unknown> = {};
      const current = item as unknown as Record<string, unknown>;
      for (const [key, value] of Object.entries(candidate)) {
        if (current[key] !== value) data[key] = value;
      }
      if (Object.keys(data).length === 0) continue;
      updates.push({ id: item.id, ...data });
    }
    return updates;
  }

  function buildNewItems() {
    const payloads: Record<string, unknown>[] = [];
    for (const row of newRows) {
      const supplierName = row.supplierName.replace(/\s+/g, " ").trim();
      const filledOther = (Object.keys(row) as (keyof NewRowDraft)[])
        .filter((key) => key !== "key" && key !== "supplierName")
        .some((key) => row[key].trim() !== "");
      if (!supplierName) {
        if (!filledOther) continue; // полностью пустую строку пропускаем
        throw new Error("Новая строка: укажите название товара");
      }

      const payload: Record<string, unknown> = {
        supplierName,
        cartonLabel: row.cartonLabel,
      };
      for (const field of NEW_ROW_NUMERIC_FIELDS) {
        const value = parseNumberInput(row[field], FIELD_LABELS[field] ?? field);
        if (value != null) payload[field] = value;
      }
      const remaining = parseNumberInput(row.remaining, FIELD_LABELS.remaining!);
      if (remaining != null) payload.remainingQty = remaining;
      payloads.push(payload);
    }
    return payloads;
  }

  function resetEditState() {
    setDrafts({});
    setNewRows([]);
    setDeletedIds(new Set());
    setError(null);
    setEditing(false);
  }

  function refreshTable(label: string) {
    setRefreshLabel(label);
    startTransition(() => {
      router.refresh();
    });
  }

  function startEdit() {
    setDrafts({});
    setNewRows([]);
    setDeletedIds(new Set());
    setError(null);
    setEditing(true);
  }

  function cancelEdit() {
    resetEditState();
  }

  function addNewRow() {
    setError(null);
    newRowSeq.current += 1;
    setNewRows((prev) => [...prev, emptyNewRow(`new-${Date.now()}-${newRowSeq.current}`)]);
    setEditing(true);
  }

  function updateNewRowField(key: string, field: NewRowField, value: string) {
    setNewRows((prev) =>
      prev.map((row) => (row.key === key ? { ...row, [field]: value } : row)),
    );
  }

  function removeNewRow(key: string) {
    setNewRows((prev) => prev.filter((row) => row.key !== key));
  }

  function markDeleted(itemId: string) {
    setDeletedIds((prev) => {
      const next = new Set(prev);
      next.add(itemId);
      return next;
    });
  }

  function restoreDeleted() {
    setDeletedIds(new Set());
  }

  async function save() {
    if (saving || isPending) return;
    setError(null);

    let updates: Record<string, unknown>[] = [];
    let newItems: Record<string, unknown>[] = [];
    try {
      updates = buildUpdates();
      newItems = buildNewItems();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return;
    }
    const removals = [...deletedIds];

    if (updates.length === 0 && newItems.length === 0 && removals.length === 0) {
      resetEditState();
      return;
    }

    setSaving(true);
    let mutated = false;
    try {
      if (updates.length > 0) {
        const res = await fetch(`/api/shipments/${shipmentId}/items`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ updates }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Не удалось сохранить изменения");
        mutated = true;
      }

      if (newItems.length > 0) {
        const res = await fetch(`/api/shipments/${shipmentId}/items`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ items: newItems }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Не удалось добавить строку");
        mutated = true;
      }

      for (const itemId of removals) {
        const res = await fetch(`/api/shipments/${shipmentId}/items/${itemId}`, {
          method: "DELETE",
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Не удалось удалить строку");
        mutated = true;
      }

      resetEditState();
      refreshTable("Обновляем таблицу...");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      if (mutated) {
        // Часть изменений уже сохранена — подтягиваем актуальное состояние.
        resetEditState();
        refreshTable("Обновляем таблицу...");
      }
    } finally {
      setSaving(false);
    }
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (!editing || saving || isPending) return;
    const target = event.target as HTMLElement | null;
    if (target?.tagName === "TEXTAREA") return;
    if (event.key === "Enter") {
      event.preventDefault();
      void save();
    } else if (event.key === "Escape") {
      event.preventDefault();
      cancelEdit();
    }
  }

  const totals = visibleItems.reduce(
    (acc, item) => {
      acc.pcs += item.totalPcs ?? 0;
      acc.remaining += remainingById[item.id] ?? 0;
      acc.cartons += item.totalCartons ?? 0;
      acc.kg += item.totalGrossWeight ?? 0;
      acc.cbm += item.totalCbm ?? 0;
      acc.mapped += item.mappedName ? 1 : 0;
      return acc;
    },
    { pcs: 0, remaining: 0, cartons: 0, kg: 0, cbm: 0, mapped: 0 },
  );

  return (
    <div onKeyDown={onKeyDown}>
      {saving || isPending ? (
        <LoadingOverlay
          label={saving ? "Сохраняем изменения..." : refreshLabel || "Обновляем таблицу..."}
        />
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-4 py-2">
        <div className="text-xs text-[var(--muted)]">
          {editing
            ? "Правьте значения в колонках, добавляйте и удаляйте строки. Enter — сохранить, Esc — отмена. Пустое поле — значения нет. «Остаток шт» задаёт фактически принятое количество, если оно не совпадает с «шт / кор. × коробок»."
            : "Если шаблон пакинг-листа отличается, значения колонок можно поправить вручную, а строки — добавить или удалить."}
          {editing && deletedIds.size > 0 ? (
            <button
              type="button"
              onClick={restoreDeleted}
              disabled={saving || isPending}
              className="ml-2 rounded-md border border-[var(--border)] bg-white px-2 py-0.5 text-xs font-medium hover:bg-[var(--surface)] disabled:opacity-60"
            >
              Вернуть удалённые строки ({deletedIds.size})
            </button>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={addNewRow}
            disabled={saving || isPending}
            className="rounded-lg border border-[var(--border)] bg-white px-3 py-1.5 text-sm font-medium hover:bg-[var(--surface)] disabled:opacity-60"
          >
            + Добавить строку
          </button>
          {editing ? (
            <>
              <button
                type="button"
                onClick={() => void save()}
                disabled={saving || isPending}
                className="rounded-lg bg-[var(--brand)] px-3 py-1.5 text-sm font-medium text-[#1a1a1a] hover:brightness-95 disabled:opacity-60"
              >
                {saving || isPending ? "Сохранение…" : "Сохранить"}
              </button>
              <button
                type="button"
                onClick={cancelEdit}
                disabled={saving || isPending}
                className="rounded-lg border border-[var(--border)] bg-white px-3 py-1.5 text-sm font-medium hover:bg-white/70 disabled:opacity-60"
              >
                Отмена
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={startEdit}
              className="rounded-lg border border-[var(--border)] bg-white px-3 py-1.5 text-sm font-medium hover:bg-[var(--surface)]"
            >
              Редактировать таблицу
            </button>
          )}
        </div>
      </div>

      {error ? (
        <div className="border-b border-[#f5c2c2] bg-[#fdeceb] px-4 py-2 text-sm text-[#c62828]">
          {error}
        </div>
      ) : null}

      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr>
              <th>Коробки</th>
              <th>Фото товара</th>
              <th>
                Название
                <div className="mt-0.5 text-[11px] font-normal text-[var(--muted)]">
                  Сопоставлено {formatNumber(totals.mapped)} из {formatNumber(visibleItems.length)}
                </div>
              </th>
              <th className="col-pcs">Шт / кор.</th>
              <th>Всего шт</th>
              <th>Остаток шт</th>
              <th>Коробок</th>
              <th>Вес / кор., кг</th>
              <th>Всего кг</th>
              <th>Габариты, см</th>
              <th>м³</th>
              <th>Всего м³</th>
              {editing ? <th className="col-actions" aria-label="Действия" /> : null}
            </tr>
          </thead>
          <tbody>
            {visibleItems.length === 0 && newRows.length === 0 ? (
              <tr>
                <td colSpan={editing ? 13 : 12} className="px-6 py-12 text-center">
                  <div className="text-base font-medium text-[var(--text)]">Товаров пока нет</div>
                  <p className="mx-auto mt-2 max-w-md text-sm text-[var(--muted)]">
                    Загрузите packing list или нажмите «+ Добавить строку», чтобы внести товар вручную.
                  </p>
                </td>
              </tr>
            ) : null}
            {visibleItems.map((item, index) => {
              const prev = visibleItems[index - 1];
              const isGroupStart = !prev || !sameCarton(prev, item);
              const groupSize = isGroupStart ? cartonGroupSize(visibleItems, index) : 0;
              const group = isGroupStart ? visibleItems.slice(index, index + groupSize) : [];
              const box = isGroupStart ? boxMetrics(group) : null;
              const inSharedBox = groupSize > 1 || Boolean(prev && sameCarton(prev, item));
              const remaining = remainingById[item.id] ?? null;
              const owners =
                isGroupStart && group.length > 0
                  ? {
                      totalCartons: groupOwner(group, "totalCartons"),
                      grossWeightPerCarton: groupOwner(group, "grossWeightPerCarton"),
                      totalGrossWeight: groupOwner(group, "totalGrossWeight"),
                      volumeCbm: groupOwner(group, "volumeCbm"),
                      totalCbm: groupOwner(group, "totalCbm"),
                      dims: dimsOwner(group),
                    }
                  : null;
              const cartonOwner = group[0];

              return (
                <tr key={item.id} className={inSharedBox ? "row-shared-box" : undefined}>
                  {isGroupStart && cartonOwner ? (
                    <td rowSpan={groupSize} className="cell-box">
                      {editing ? (
                        <>
                          <CellInput
                            value={draftText(cartonOwner.id, "cartons", cartonInput(item))}
                            onChange={(value) => setDraftForGroup(group, "cartons", value)}
                            label="Коробки"
                            inputMode="text"
                            dirty={hasDraft(cartonOwner.id, "cartons")}
                            className="cell-box-input"
                          />
                          <div className="mt-1 text-[11px] text-[var(--muted)]">
                            например 5 или 5-7
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="font-medium">{cartonRange(item)}</div>
                          {item.cartonLabel && item.cartonFrom != null ? (
                            <div className="mt-0.5 text-xs text-[var(--muted)]">
                              {item.cartonLabel}
                            </div>
                          ) : null}
                          {groupSize > 1 ? (
                            <div className="mt-1 text-xs text-[var(--muted)]">
                              {productsInBoxLabel(groupSize)}
                            </div>
                          ) : null}
                        </>
                      )}
                    </td>
                  ) : null}

                  <td>
                    {photoUrls[item.id] ? (
                      <ProductPhotoPreview
                        src={photoUrls[item.id]!}
                        alt={item.mappedName || item.supplierName}
                      />
                    ) : (
                      <span className="text-[var(--muted)]">—</span>
                    )}
                  </td>

                  <td>
                    <PackingItemNameCell
                      shipmentId={shipmentId}
                      itemId={item.id}
                      supplierName={item.supplierName}
                      mappedName={item.mappedName}
                      mappedCode={item.mappedCode}
                      mappedArticle={item.mappedArticle}
                    />
                  </td>

                  <td className="col-pcs">
                    {editing ? (
                      <CellInput
                        value={draftText(item.id, "pcsPerCarton", inputValue(item.pcsPerCarton))}
                        onChange={(value) => setDraftField(item.id, "pcsPerCarton", value)}
                        label="Штук в коробке"
                        dirty={hasDraft(item.id, "pcsPerCarton")}
                      />
                    ) : (
                      formatNumber(item.pcsPerCarton)
                    )}
                  </td>

                  <td className="col-center">
                    {editing ? (
                      <CellInput
                        value={draftText(item.id, "totalPcs", inputValue(item.totalPcs))}
                        onChange={(value) => setDraftField(item.id, "totalPcs", value)}
                        label="Всего штук"
                        dirty={hasDraft(item.id, "totalPcs")}
                      />
                    ) : (
                      formatNumber(item.totalPcs)
                    )}
                  </td>

                  <td className="col-center">
                    {editing ? (
                      <CellInput
                        value={draftText(
                          item.id,
                          "remaining",
                          remaining == null ? "" : inputValue(remaining),
                        )}
                        onChange={(value) => setDraftField(item.id, "remaining", value)}
                        label="Остаток штук"
                        dirty={hasDraft(item.id, "remaining")}
                      />
                    ) : remaining == null ? (
                      "—"
                    ) : (
                      <span
                        className={
                          item.receivedQty != null
                            ? "cursor-help underline decoration-dotted underline-offset-2"
                            : undefined
                        }
                        title={
                          item.receivedQty != null
                            ? `Остаток задан вручную: фактически принято ${formatNumber(item.receivedQty)} шт`
                            : undefined
                        }
                      >
                        {formatNumber(remaining)}
                      </span>
                    )}
                  </td>

                  {isGroupStart && box && owners ? (
                    <>
                      <td rowSpan={groupSize} className="cell-box col-center col-cartons">
                        {editing ? (
                          <CellInput
                            value={draftText(
                              owners.totalCartons.id,
                              "totalCartons",
                              inputValue(box.totalCartons),
                            )}
                            onChange={(value) =>
                              setDraftField(owners.totalCartons.id, "totalCartons", value)
                            }
                            label="Коробок"
                            dirty={hasDraft(owners.totalCartons.id, "totalCartons")}
                          />
                        ) : (
                          formatNumber(box.totalCartons)
                        )}
                      </td>

                      <td rowSpan={groupSize} className="cell-box col-center">
                        {editing ? (
                          <CellInput
                            value={draftText(
                              owners.grossWeightPerCarton.id,
                              "grossWeightPerCarton",
                              inputValue(box.grossWeightPerCarton),
                            )}
                            onChange={(value) =>
                              setDraftField(
                                owners.grossWeightPerCarton.id,
                                "grossWeightPerCarton",
                                value,
                              )
                            }
                            label="Вес коробки, кг"
                            dirty={hasDraft(owners.grossWeightPerCarton.id, "grossWeightPerCarton")}
                          />
                        ) : (
                          formatNumber(box.grossWeightPerCarton, 1)
                        )}
                      </td>

                      <td rowSpan={groupSize} className="cell-box col-center">
                        {editing ? (
                          <CellInput
                            value={draftText(
                              owners.totalGrossWeight.id,
                              "totalGrossWeight",
                              inputValue(box.totalGrossWeight),
                            )}
                            onChange={(value) =>
                              setDraftField(
                                owners.totalGrossWeight.id,
                                "totalGrossWeight",
                                value,
                              )
                            }
                            label="Всего кг"
                            dirty={hasDraft(owners.totalGrossWeight.id, "totalGrossWeight")}
                          />
                        ) : (
                          formatNumber(box.totalGrossWeight, 1)
                        )}
                      </td>

                      <td rowSpan={groupSize} className="cell-box col-center">
                        {editing ? (
                          <div className="flex items-center justify-center gap-1">
                            <CellInput
                              value={draftText(
                                owners.dims.id,
                                "lengthCm",
                                inputValue(owners.dims.lengthCm),
                              )}
                              onChange={(value) =>
                                setDraftField(owners.dims.id, "lengthCm", value)
                              }
                              label="Длина, см"
                              dirty={hasDraft(owners.dims.id, "lengthCm")}
                              className="is-size"
                            />
                            <span className="text-[var(--muted)]">×</span>
                            <CellInput
                              value={draftText(
                                owners.dims.id,
                                "widthCm",
                                inputValue(owners.dims.widthCm),
                              )}
                              onChange={(value) =>
                                setDraftField(owners.dims.id, "widthCm", value)
                              }
                              label="Ширина, см"
                              dirty={hasDraft(owners.dims.id, "widthCm")}
                              className="is-size"
                            />
                            <span className="text-[var(--muted)]">×</span>
                            <CellInput
                              value={draftText(
                                owners.dims.id,
                                "heightCm",
                                inputValue(owners.dims.heightCm),
                              )}
                              onChange={(value) =>
                                setDraftField(owners.dims.id, "heightCm", value)
                              }
                              label="Высота, см"
                              dirty={hasDraft(owners.dims.id, "heightCm")}
                              className="is-size"
                            />
                          </div>
                        ) : (
                          sizeLabel(box)
                        )}
                      </td>

                      <td rowSpan={groupSize} className="cell-box col-center">
                        {editing ? (
                          <CellInput
                            value={draftText(
                              owners.volumeCbm.id,
                              "volumeCbm",
                              inputValue(box.volumeCbm),
                            )}
                            onChange={(value) =>
                              setDraftField(owners.volumeCbm.id, "volumeCbm", value)
                            }
                            label="Объём коробки, м³"
                            dirty={hasDraft(owners.volumeCbm.id, "volumeCbm")}
                          />
                        ) : (
                          formatNumber(box.volumeCbm, 3)
                        )}
                      </td>

                      <td
                        rowSpan={groupSize}
                        className={`cell-box col-center ${editing ? "" : "cell-last"}`.trim()}
                      >
                        {editing ? (
                          <CellInput
                            value={draftText(
                              owners.totalCbm.id,
                              "totalCbm",
                              inputValue(box.totalCbm),
                            )}
                            onChange={(value) =>
                              setDraftField(owners.totalCbm.id, "totalCbm", value)
                            }
                            label="Всего м³"
                            dirty={hasDraft(owners.totalCbm.id, "totalCbm")}
                          />
                        ) : (
                          formatNumber(box.totalCbm, 3)
                        )}
                      </td>

                    </>
                  ) : null}

                  {editing ? (
                    <td className="col-center col-actions">
                      <button
                        type="button"
                        onClick={() => markDeleted(item.id)}
                        title="Удалить строку"
                        aria-label={`Удалить строку «${item.mappedName || item.supplierName}»`}
                        className="rounded-md border border-[#f5c2c2] px-2 py-0.5 text-xs font-medium text-[#c62828] hover:bg-[#fdeceb]"
                      >
                        ✕
                      </button>
                    </td>
                  ) : null}

                </tr>
              );
            })}

            {newRows.map((row) => (
              <tr key={row.key} className="row-new">
                <td className="cell-box">
                  <CellInput
                    value={row.cartonLabel}
                    onChange={(value) => updateNewRowField(row.key, "cartonLabel", value)}
                    label="Коробки"
                    inputMode="text"
                    dirty={row.cartonLabel !== ""}
                    placeholder="5 или 5-7"
                    className="cell-box-input"
                  />
                </td>
                <td>
                  <span className="text-[var(--muted)]">—</span>
                </td>
                <td>
                  <CellInput
                    value={row.supplierName}
                    onChange={(value) => updateNewRowField(row.key, "supplierName", value)}
                    label="Название нового товара"
                    inputMode="text"
                    dirty={row.supplierName !== ""}
                    placeholder="Название товара"
                    className="is-text"
                  />
                </td>
                <td className="col-pcs">
                  <CellInput
                    value={row.pcsPerCarton}
                    onChange={(value) => updateNewRowField(row.key, "pcsPerCarton", value)}
                    label="Штук в коробке"
                    dirty={row.pcsPerCarton !== ""}
                  />
                </td>
                <td className="col-center">
                  <CellInput
                    value={row.totalPcs}
                    onChange={(value) => updateNewRowField(row.key, "totalPcs", value)}
                    label="Всего штук"
                    dirty={row.totalPcs !== ""}
                  />
                </td>
                <td className="col-center">
                  <CellInput
                    value={row.remaining}
                    onChange={(value) => updateNewRowField(row.key, "remaining", value)}
                    label="Остаток штук"
                    dirty={row.remaining !== ""}
                  />
                </td>
                <td className="col-center col-cartons">
                  <CellInput
                    value={row.totalCartons}
                    onChange={(value) => updateNewRowField(row.key, "totalCartons", value)}
                    label="Коробок"
                    dirty={row.totalCartons !== ""}
                  />
                </td>
                <td className="col-center">
                  <CellInput
                    value={row.grossWeightPerCarton}
                    onChange={(value) =>
                      updateNewRowField(row.key, "grossWeightPerCarton", value)
                    }
                    label="Вес коробки, кг"
                    dirty={row.grossWeightPerCarton !== ""}
                  />
                </td>
                <td className="col-center">
                  <CellInput
                    value={row.totalGrossWeight}
                    onChange={(value) => updateNewRowField(row.key, "totalGrossWeight", value)}
                    label="Всего кг"
                    dirty={row.totalGrossWeight !== ""}
                  />
                </td>
                <td className="col-center">
                  <div className="flex items-center justify-center gap-1">
                    <CellInput
                      value={row.lengthCm}
                      onChange={(value) => updateNewRowField(row.key, "lengthCm", value)}
                      label="Длина, см"
                      dirty={row.lengthCm !== ""}
                      className="is-size"
                    />
                    <span className="text-[var(--muted)]">×</span>
                    <CellInput
                      value={row.widthCm}
                      onChange={(value) => updateNewRowField(row.key, "widthCm", value)}
                      label="Ширина, см"
                      dirty={row.widthCm !== ""}
                      className="is-size"
                    />
                    <span className="text-[var(--muted)]">×</span>
                    <CellInput
                      value={row.heightCm}
                      onChange={(value) => updateNewRowField(row.key, "heightCm", value)}
                      label="Высота, см"
                      dirty={row.heightCm !== ""}
                      className="is-size"
                    />
                  </div>
                </td>
                <td className="col-center">
                  <CellInput
                    value={row.volumeCbm}
                    onChange={(value) => updateNewRowField(row.key, "volumeCbm", value)}
                    label="Объём коробки, м³"
                    dirty={row.volumeCbm !== ""}
                  />
                </td>
                <td className="col-center">
                  <CellInput
                    value={row.totalCbm}
                    onChange={(value) => updateNewRowField(row.key, "totalCbm", value)}
                    label="Всего м³"
                    dirty={row.totalCbm !== ""}
                  />
                </td>
                <td className="col-center col-actions">
                  <button
                    type="button"
                    onClick={() => removeNewRow(row.key)}
                    title="Убрать новую строку"
                    className="rounded-md border border-[var(--border)] px-2 py-0.5 text-xs font-medium hover:bg-[var(--surface)]"
                  >
                    Убрать
                  </button>
                </td>
              </tr>
            ))}


          </tbody>
          <tfoot>
            <tr>
              <td colSpan={4}>Итого</td>
              <td className="col-center">{formatNumber(totals.pcs)}</td>
              <td className="col-center">{formatNumber(totals.remaining)}</td>
              <td className="col-center col-cartons">{formatNumber(totals.cartons)}</td>
              <td></td>
              <td className="col-center">{formatNumber(totals.kg, 1)}</td>
              <td></td>
              <td></td>
              <td className={`col-center ${editing ? "" : "cell-last"}`.trim()}>
                {formatNumber(totals.cbm, 3)}
              </td>
              {editing ? <td /> : null}
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}



