// Статусы поставки. Список — единственное место, где они описаны:
// добавьте новый вариант сюда, и он появится в селекторе на странице поставки.

export type ShipmentStatusTone = "default" | "ok" | "warn" | "danger" | "info";

export type ShipmentStatusOption = {
  value: string;
  label: string;
  tone: ShipmentStatusTone;
};

export const SHIPMENT_STATUSES: ShipmentStatusOption[] = [
  { value: "draft", label: "Черновик", tone: "warn" },
  { value: "uploaded", label: "Пакинг-лист загружен", tone: "ok" },
  { value: "accepted", label: "Оприходовано", tone: "info" },
];

export const DEFAULT_SHIPMENT_STATUS = "draft";

export function findShipmentStatus(status: string) {
  return SHIPMENT_STATUSES.find((option) => option.value === status) ?? null;
}

export function isShipmentStatus(status: string) {
  return Boolean(findShipmentStatus(status));
}

export function shipmentStatusLabel(status: string) {
  return findShipmentStatus(status)?.label ?? status;
}

export function shipmentStatusTone(status: string): ShipmentStatusTone {
  return findShipmentStatus(status)?.tone ?? "default";
}
