"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { WarehouseSelect } from "@/components/WarehouseSelect";
import { ProductPhotoPreview } from "@/components/ProductPhotoPreview";
import { CartonSelect } from "@/components/CartonSelect";
import { formatNumber } from "@/lib/format";

type CartonOption = {
  packingItemId: string;
  shipmentId: string;
  shipmentTitle: string;
  cartonNo: number;
  available: number;
};

type StockProduct = {
  key: string;
  productId: string | null;
  productName: string;
  productCode: string;
  productArticle: string;
  supplierName: string;
  availableTotal: number;
  photoUrl: string | null;
  cartons: CartonOption[];
};

type LineDraft = {
  localId: string;
  key: string;
  productId: string | null;
  productName: string;
  productCode: string;
  productArticle: string;
  supplierName: string;
  photoUrl: string | null;
  note: string;
  qty: number;
  cartons: CartonOption[];
  selectedKeys: string[];
};

type InitialWriteOff = {
  id: string;
  warehouseId: string;
  reason: string;
  note: string;
  lines: {
    productId: string | null;
    productName: string;
    productCode: string;
    productArticle: string;
    note: string;
    qty: number;
    allocations: {
      packingItemId: string;
      shipmentId: string;
      cartonNo: number;
      qty: number;
    }[];
  }[];
};

export const WRITE_OFF_REASONS = [
  "Брак",
  "Бой / повреждение",
  "Пересортица",
  "Недостача",
  "Уценка",
  "Прочее",
];

function cartonOptionKey(c: Pick<CartonOption, "packingItemId" | "cartonNo">) {
  return `${c.packingItemId}:${c.cartonNo}`;
}

function selectedCapacity(line: LineDraft) {
  return line.cartons
    .filter((c) => line.selectedKeys.includes(cartonOptionKey(c)))
    .reduce((sum, c) => sum + c.available, 0);
}

export function WriteOffForm({
  mode,
  writeOffId,
  initial,
}: {
  mode: "create" | "edit";
  writeOffId?: string;
  initial?: InitialWriteOff;
}) {
  const router = useRouter();
  const [warehouseId, setWarehouseId] = useState<string | null>(
    initial?.warehouseId ?? null,
  );
  const [reason, setReason] = useState(initial?.reason ?? "");
  const [note, setNote] = useState(initial?.note ?? "");
  const [lines, setLines] = useState<LineDraft[]>([]);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<StockProduct[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(writeOffId ?? null);
  const [bootstrapping, setBootstrapping] = useState(mode === "edit");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const messageTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchBoxRef = useRef<HTMLInputElement>(null);
  const isEditing = savedId !== null;

  const reasonOptions = useMemo(() => {
    if (reason && !WRITE_OFF_REASONS.includes(reason)) {
      return [reason, ...WRITE_OFF_REASONS];
    }
    return WRITE_OFF_REASONS;
  }, [reason]);

  useEffect(() => {
    return () => {
      if (messageTimer.current) clearTimeout(messageTimer.current);
    };
  }, []);

  useEffect(() => {
    type SourceLine = {
      productId: string | null;
      productName: string;
      productCode: string;
      productArticle: string;
      note: string;
      qty: number;
      allocations: {
        packingItemId: string;
        shipmentId: string;
        cartonNo: number;
        qty: number;
      }[];
    };

    let cancelled = false;

    async function hydrateFrom(
      sourceWarehouseId: string,
      sourceLines: SourceLine[],
      excludeWriteOffId?: string,
    ) {
      setBootstrapping(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          warehouseId: sourceWarehouseId,
          q: "",
          limit: "80",
        });
        if (excludeWriteOffId) params.set("excludeWriteOffId", excludeWriteOffId);
        const res = await fetch(`/api/stock?${params}`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Не удалось загрузить остатки");
        if (cancelled) return;
        const products = (data.products || []) as StockProduct[];

        const nextLines: LineDraft[] = sourceLines.map((line, index) => {
          const match =
            products.find(
              (p) =>
                (line.productId && p.productId === line.productId) ||
                (p.productName === line.productName &&
                  p.productCode === line.productCode &&
                  p.productArticle === line.productArticle),
            ) || null;

          const cartons = match?.cartons ?? [];
          const selectedKeys = line.allocations.map((a) =>
            cartonOptionKey({ packingItemId: a.packingItemId, cartonNo: a.cartonNo }),
          );

          // Ensure selected cartons exist even if match incomplete
          const cartonMap = new Map(cartons.map((c) => [cartonOptionKey(c), c]));
          for (const a of line.allocations) {
            const key = cartonOptionKey(a);
            if (!cartonMap.has(key)) {
              cartonMap.set(key, {
                packingItemId: a.packingItemId,
                shipmentId: a.shipmentId,
                shipmentTitle: "Поставка",
                cartonNo: a.cartonNo,
                available: a.qty,
              });
            }
          }

          return {
            localId: `init-${index}`,
            key: match?.key || `line-${index}`,
            productId: line.productId,
            productName: line.productName,
            productCode: line.productCode,
            productArticle: line.productArticle,
            supplierName: match?.supplierName ?? "",
            photoUrl: match?.photoUrl ?? null,
            note: line.note ?? "",
            qty: line.qty,
            cartons: [...cartonMap.values()],
            selectedKeys,
          };
        });

        if (!cancelled) setLines(nextLines);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!cancelled) setBootstrapping(false);
      }
    }

    if (mode === "edit") {
      if (!initial || !warehouseId) {
        setBootstrapping(false);
        return;
      }
      void hydrateFrom(warehouseId, initial.lines, initial.id);
      return () => {
        cancelled = true;
      };
    }

    setBootstrapping(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, writeOffId]);

  async function search(value: string, sourceWarehouseId: string) {
    setSearching(true);
    setSearchError(null);
    try {
      const params = new URLSearchParams({
        warehouseId: sourceWarehouseId,
        q: value,
        limit: "40",
      });
      if (savedId) params.set("excludeWriteOffId", savedId);
      const res = await fetch(`/api/stock?${params}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Ошибка поиска");
      setHits(data.products || []);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : String(err));
      setHits([]);
    } finally {
      setSearching(false);
    }
  }

  function onQuery(value: string) {
    setQuery(value);
    if (!warehouseId) {
      setHits([]);
      return;
    }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void search(value, warehouseId), 220);
  }

  function onSearchFocus() {
    if (blurTimer.current) clearTimeout(blurTimer.current);
    setSearchOpen(true);
    if (warehouseId) void search(query, warehouseId);
  }

  function onSearchBlur() {
    blurTimer.current = setTimeout(() => setSearchOpen(false), 150);
  }

  function addProduct(product: StockProduct) {
    const existing = lines.find((l) => l.key === product.key);
    setQuery("");
    setHits([]);
    setSearchOpen(false);

    if (existing) {
      const row = document.getElementById(`writeoff-line-${existing.localId}`);
      if (row) {
        row.scrollIntoView({ behavior: "smooth", block: "center" });
        row.classList.remove("row-attention");
        void row.offsetWidth;
        row.classList.add("row-attention");
        window.setTimeout(() => row.classList.remove("row-attention"), 2100);
      }
      return;
    }

    setLines((prev) => [
      {
        localId: `${product.key}-${Date.now()}`,
        key: product.key,
        productId: product.productId,
        productName: product.productName,
        productCode: product.productCode,
        productArticle: product.productArticle,
        supplierName: product.supplierName,
        photoUrl: product.photoUrl,
        note: "",
        qty: 1,
        cartons: product.cartons,
        selectedKeys: [],
      },
      ...prev,
    ]);
  }

  function updateLine(localId: string, patch: Partial<LineDraft>) {
    setLines((prev) =>
      prev.map((line) => (line.localId === localId ? { ...line, ...patch } : line)),
    );
  }

  function toggleCarton(localId: string, carton: CartonOption) {
    const key = cartonOptionKey(carton);
    setLines((prev) =>
      prev.map((line) => {
        if (line.localId !== localId) return line;
        const selected = line.selectedKeys.includes(key)
          ? line.selectedKeys.filter((k) => k !== key)
          : [...line.selectedKeys, key];
        return { ...line, selectedKeys: selected };
      }),
    );
  }

  function removeLine(localId: string) {
    setLines((prev) => prev.filter((l) => l.localId !== localId));
  }

  const lineErrors = useMemo(() => {
    const map: Record<string, string> = {};
    for (const line of lines) {
      const cap = selectedCapacity(line);
      if (line.selectedKeys.length === 0) {
        map[line.localId] = "Выберите коробки";
      } else if (cap + 1e-9 < line.qty) {
        map[line.localId] = `Недостаточно в выбранных коробках (доступно ${formatNumber(cap)})`;
      }
    }
    return map;
  }, [lines]);

  const lineTotals = useMemo(
    () => ({
      productCount: lines.length,
      unitCount: lines.reduce(
        (sum, line) => sum + (Number.isFinite(line.qty) ? line.qty : 0),
        0,
      ),
    }),
    [lines],
  );

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    if (!warehouseId) {
      setError("Укажите склад");
      return;
    }
    if (Object.keys(lineErrors).length > 0) {
      setError("Исправьте ошибки в строках списания");
      return;
    }
    if (lines.length === 0) {
      setError("Добавьте хотя бы один товар");
      return;
    }

    setSaving(true);
    try {
      const payload = {
        warehouseId,
        reason,
        note,
        lines: lines.map((line) => ({
          productId: line.productId,
          productName: line.productName,
          productCode: line.productCode,
          productArticle: line.productArticle,
          note: line.note,
          qty: line.qty,
          cartons: line.cartons
            .filter((c) => line.selectedKeys.includes(cartonOptionKey(c)))
            .map((c) => ({
              packingItemId: c.packingItemId,
              shipmentId: c.shipmentId,
              cartonNo: c.cartonNo,
            })),
        })),
      };

      const res = await fetch(
        savedId ? `/api/writeoffs/${savedId}` : "/api/writeoffs",
        {
          method: savedId ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Не удалось сохранить списание");

      if (!savedId && data.writeOff?.id) {
        setSavedId(data.writeOff.id);
        window.history.replaceState(null, "", `/writeoffs/${data.writeOff.id}/edit`);
      }

      setMessage("Сохранено");
      if (messageTimer.current) clearTimeout(messageTimer.current);
      messageTimer.current = setTimeout(() => setMessage(null), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-6">
      <div className="grid gap-4 md:grid-cols-2">
        <WarehouseSelect
          value={warehouseId}
          onChange={(id) => {
            setWarehouseId(id);
            setLines([]);
            setHits([]);
          }}
          label="Склад"
          placeholder="Выберите склад"
          allowEmpty
          disabled={saving || bootstrapping}
        />
        <div>
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium">Причина списания</span>
            <select
              className="field"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              disabled={saving || bootstrapping}
            >
              <option value="">Не указана</option>
              {reasonOptions.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <p className="mt-2 text-sm text-[var(--muted)]">
            Товаров: {formatNumber(lineTotals.productCount)} · Единиц к списанию:{" "}
            {formatNumber(lineTotals.unitCount, lineTotals.unitCount % 1 === 0 ? 0 : 3)}
          </p>
        </div>
      </div>

      <label className="block max-w-xl">
        <span className="mb-1.5 block text-sm font-medium">Комментарий</span>
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className="field"
          placeholder="Необязательно"
          disabled={saving}
        />
      </label>

      <div>
        <div className="mb-1.5 text-sm font-medium">Добавить товар</div>
        <div className="relative z-30 max-w-xl">
          <input
            ref={searchBoxRef}
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            onFocus={onSearchFocus}
            onBlur={onSearchBlur}
            className="field"
            placeholder={
              warehouseId
                ? "Поиск по названию, коду, артикулу…"
                : "Сначала выберите склад"
            }
            disabled={!warehouseId || saving || bootstrapping}
          />
          {searching && searchOpen ? (
            <div className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-[var(--muted)]">
              …
            </div>
          ) : null}
          {searchOpen && hits.length > 0 ? (
            <div className="absolute left-0 right-0 top-full z-50 mt-1 max-h-72 overflow-auto rounded-lg border border-[var(--border)] bg-white shadow-lg">
              {hits.map((product) => (
                <button
                  key={product.key}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => addProduct(product)}
                  className="flex w-full items-start gap-3 border-b border-[var(--border)] px-3 py-2 text-left last:border-b-0 hover:bg-[var(--surface)]"
                >
                  {product.photoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={product.photoUrl}
                      alt=""
                      className="h-10 w-10 rounded border border-[var(--border)] object-contain"
                    />
                  ) : (
                    <div className="flex h-10 w-10 items-center justify-center rounded border border-[var(--border)] text-xs text-[var(--muted)]">
                      —
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{product.productName}</div>
                    <div className="text-xs text-[var(--muted)]">
                      {[product.productCode, product.productArticle]
                        .filter(Boolean)
                        .join(" · ") || product.supplierName}
                      {" · остаток "}
                      {formatNumber(product.availableTotal)} шт
                    </div>
                  </div>
                </button>
              ))}
            </div>
          ) : null}
        </div>
        {searchError ? <p className="mt-1 text-sm text-[#c62828]">{searchError}</p> : null}
      </div>

      <div className="flex items-center justify-between gap-3">
        <div className="text-sm font-medium">Товары к списанию</div>
      </div>

      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr>
              <th className="w-16">Фото</th>
              <th>Название</th>
              <th className="w-28">Кол-во</th>
              <th className="min-w-[200px]">Коробка</th>
              <th className="min-w-[180px]">Комментарий</th>
              <th className="w-12" />
            </tr>
          </thead>
          <tbody>
            {lines.length === 0 ? (
              <tr>
                <td colSpan={6} className="text-[var(--muted)]">
                  {bootstrapping
                    ? "Загрузка строк…"
                    : "Добавьте товары через поиск выше"}
                </td>
              </tr>
            ) : (
              lines.map((line) => {
                const err = lineErrors[line.localId];
                return (
                  <tr key={line.localId} id={`writeoff-line-${line.localId}`}>
                    <td>
                      {line.photoUrl ? (
                        <ProductPhotoPreview src={line.photoUrl} alt={line.productName} />
                      ) : (
                        <span className="text-[var(--muted)]">—</span>
                      )}
                    </td>
                    <td>
                      <div className="font-medium">{line.productName}</div>
                      <div className="text-xs text-[var(--muted)]">
                        {[line.productCode, line.productArticle].filter(Boolean).join(" · ") ||
                          "—"}
                      </div>
                      {err ? <div className="mt-1 text-xs text-[#c62828]">{err}</div> : null}
                    </td>
                    <td>
                      <input
                        type="number"
                        min={0.001}
                        step="any"
                        value={line.qty}
                        onChange={(e) =>
                          updateLine(line.localId, {
                            qty: Number(e.target.value) || 0,
                          })
                        }
                        className="field py-1.5"
                        disabled={saving}
                      />
                    </td>
                    <td>
                      <CartonSelect
                        cartons={line.cartons}
                        selectedKeys={line.selectedKeys}
                        onToggle={(carton) => toggleCarton(line.localId, carton)}
                        disabled={saving}
                      />
                    </td>
                    <td>
                      <input
                        value={line.note}
                        onChange={(e) =>
                          updateLine(line.localId, { note: e.target.value })
                        }
                        className="field py-1.5"
                        placeholder="Например: битый корпус"
                        disabled={saving}
                      />
                    </td>
                    <td className="text-right">
                      <button
                        type="button"
                        title="Убрать"
                        aria-label={`Убрать ${line.productName}`}
                        onClick={() => removeLine(line.localId)}
                        disabled={saving}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border)] text-[#c62828] hover:bg-[#fdeceb] disabled:opacity-60"
                      >
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.75"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className="h-4 w-4"
                          aria-hidden
                        >
                          <path d="M3 6h18" />
                          <path d="M8 6V4h8v2" />
                          <path d="M19 6l-1 14H6L5 6" />
                          <path d="M10 11v6" />
                          <path d="M14 11v6" />
                        </svg>
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div className="sticky bottom-0 z-10 -mx-5 mt-6 border-t border-[var(--border)] bg-white/95 px-5 py-3 backdrop-blur">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={saving || bootstrapping}
            className="rounded-lg bg-[var(--brand)] px-4 py-2.5 text-sm font-medium text-[#1a1a1a] hover:brightness-95 disabled:opacity-60"
          >
            {saving ? "Сохранение…" : isEditing ? "Сохранить изменения" : "Создать списание"}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => router.push("/writeoffs")}
            className="rounded-lg border border-[var(--border)] px-4 py-2.5 text-sm hover:bg-[var(--surface)]"
          >
            Отмена
          </button>
          {message ? <span className="text-sm font-medium text-[#1a7f37]">{message}</span> : null}
          {error ? <span className="text-sm text-[#c62828]">{error}</span> : null}
        </div>
      </div>
    </form>
  );
}

