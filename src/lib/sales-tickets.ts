import type { ToolInputValues, ToolParameter, ToolParameterType } from "./tools/tool-schema";

/**
 * Configuration, validation, and dynamic parameter builder for Sales Tickets
 * (create_sales_ticket tool, custom capture fields, and custom pipeline statuses).
 */

export type SalesTicketFieldType = ToolParameterType;

export type SalesTicketField = {
  key: string;
  label: string;
  type: SalesTicketFieldType;
  required: boolean;
  description?: string;
  options?: string[];
};

export type BaseTicketStatus = "OPEN" | "IN_PROGRESS" | "RESOLVED" | "CLOSED";

export type SalesTicketStatusItem = {
  key: string;
  label: string;
  color: string;
  ticketStatus: BaseTicketStatus;
};

export type SalesTicketFieldValue = {
  key: string;
  label: string;
  value: string;
};

export const MAX_SALES_CUSTOM_FIELDS = 8;
export const MAX_SALES_CUSTOM_STATUSES = 15;

export const SALES_STATUS_COLORS = [
  "#3b82f6",
  "#8b5cf6",
  "#f59e0b",
  "#10b981",
  "#22c55e",
  "#06b6d4",
  "#ec4899",
  "#ef4444",
  "#64748b",
] as const;

export const DEFAULT_SALES_TICKET_STATUSES: SalesTicketStatusItem[] = [
  { key: "new_inquiry", label: "New Inquiry", color: "#3b82f6", ticketStatus: "OPEN" },
  { key: "quote_sent", label: "Quote Sent", color: "#8b5cf6", ticketStatus: "IN_PROGRESS" },
  { key: "payment_pending", label: "Payment Pending", color: "#f59e0b", ticketStatus: "IN_PROGRESS" },
  { key: "order_confirmed", label: "Order Confirmed", color: "#10b981", ticketStatus: "IN_PROGRESS" },
  { key: "fulfilled", label: "Fulfilled", color: "#22c55e", ticketStatus: "RESOLVED" },
  { key: "cancelled", label: "Cancelled", color: "#ef4444", ticketStatus: "CLOSED" },
];

export const DEFAULT_SALES_TICKET_FIELDS: SalesTicketField[] = [
  {
    key: "delivery_city",
    label: "Delivery City",
    type: "string",
    required: false,
    description: "City or address where the order should be delivered.",
  },
];

export const SALES_TICKET_BASE_PARAMETERS: ToolParameter[] = [
  {
    name: "product",
    type: "string",
    description: "What product, package, or service the customer wants to buy.",
    required: true,
  },
  {
    name: "customer_name",
    type: "string",
    description: "Customer's full name.",
    required: true,
  },
  {
    name: "customer_email",
    type: "string",
    description: "Customer's email address (required if phone is not provided).",
    required: false,
  },
  {
    name: "customer_phone",
    type: "string",
    description: "Customer's phone or WhatsApp number (required if email is not provided).",
    required: false,
  },
  {
    name: "quantity",
    type: "integer",
    description: "How many units, seats, or items the customer wants.",
    required: false,
  },
  {
    name: "estimated_value",
    type: "string",
    description: "Price, budget, or order total discussed (e.g. '$150' or '12000 PKR').",
    required: false,
  },
  {
    name: "notes",
    type: "string",
    description: "Additional buying preferences, specs, or follow-up notes.",
    required: false,
  },
  {
    name: "priority",
    type: "string",
    description: "Urgency of the purchase inquiry.",
    required: false,
    enum: ["LOW", "MEDIUM", "HIGH", "URGENT"],
  },
];

const RESERVED_FIELD_KEYS = new Set([
  "reason",
  ...SALES_TICKET_BASE_PARAMETERS.map((param) => param.name),
]);

const BASE_STATUS_SET = new Set<string>(["OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"]);
const FIELD_TYPES = new Set<SalesTicketFieldType>(["string", "number", "integer", "boolean"]);
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

function cleanText(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export function sanitizeFieldKey(value: unknown) {
  const key = cleanText(value, 32)
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!/^[a-z][a-z0-9_]{0,31}$/.test(key) || RESERVED_FIELD_KEYS.has(key)) {
    return null;
  }
  return key;
}

function sanitizeStatusKey(value: unknown) {
  const key = cleanText(value, 40)
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return /^[a-z0-9][a-z0-9_]{0,39}$/.test(key) ? key : null;
}

export function parseSalesTicketFields(raw: unknown): SalesTicketField[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  const seen = new Set<string>();
  const fields: SalesTicketField[] = [];

  for (const item of raw) {
    if (!item || typeof item !== "object") {
      continue;
    }

    const row = item as Record<string, unknown>;
    const label = cleanText(row.label, 60);
    const key = sanitizeFieldKey(row.key || label);

    if (!key || !label || seen.has(key)) {
      continue;
    }

    seen.add(key);
    const type = FIELD_TYPES.has(row.type as SalesTicketFieldType)
      ? (row.type as SalesTicketFieldType)
      : "string";
    const description = cleanText(row.description, 240);
    const options =
      type === "string" && Array.isArray(row.options)
        ? [...new Set(row.options.map((opt) => cleanText(opt, 60)).filter(Boolean))].slice(0, 20)
        : undefined;

    fields.push({
      key,
      label,
      type,
      required: row.required === true,
      ...(description ? { description } : {}),
      ...(options && options.length >= 2 ? { options } : {}),
    });

    if (fields.length >= MAX_SALES_CUSTOM_FIELDS) {
      break;
    }
  }

  return fields;
}

export function parseSalesTicketStatuses(raw: unknown): SalesTicketStatusItem[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return DEFAULT_SALES_TICKET_STATUSES.map((item) => ({ ...item }));
  }

  const seenKeys = new Set<string>();
  const seenLabels = new Set<string>();
  const statuses: SalesTicketStatusItem[] = [];

  for (const item of raw) {
    if (!item || typeof item !== "object") {
      continue;
    }

    const row = item as Record<string, unknown>;
    const label = cleanText(row.label, 48);
    const key = sanitizeStatusKey(row.key || label);

    if (!key || !label || seenKeys.has(key) || seenLabels.has(label.toLowerCase())) {
      continue;
    }

    seenKeys.add(key);
    seenLabels.add(label.toLowerCase());
    const color = typeof row.color === "string" && HEX_COLOR.test(row.color.trim())
      ? row.color.trim().toLowerCase()
      : SALES_STATUS_COLORS[statuses.length % SALES_STATUS_COLORS.length];
    const ticketStatus = typeof row.ticketStatus === "string" && BASE_STATUS_SET.has(row.ticketStatus)
      ? (row.ticketStatus as BaseTicketStatus)
      : "OPEN";

    statuses.push({ key, label, color, ticketStatus });

    if (statuses.length >= MAX_SALES_CUSTOM_STATUSES) {
      break;
    }
  }

  return statuses.length > 0
    ? statuses
    : DEFAULT_SALES_TICKET_STATUSES.map((item) => ({ ...item }));
}

export function validateSalesTicketSettingsInput(body: Record<string, unknown>) {
  if (body.fields !== undefined && !Array.isArray(body.fields)) {
    return { ok: false as const, error: "Custom fields must be a list." };
  }

  if (body.statuses !== undefined && !Array.isArray(body.statuses)) {
    return { ok: false as const, error: "Custom statuses must be a list." };
  }

  if (Array.isArray(body.fields)) {
    for (const item of body.fields) {
      if (!item || typeof item !== "object") {
        return { ok: false as const, error: "Each custom field must be an object." };
      }

      const row = item as Record<string, unknown>;
      const label = cleanText(row.label, 60);
      if (!label) {
        return { ok: false as const, error: "Every custom field needs a label." };
      }
      if (!sanitizeFieldKey(row.key || label)) {
        return {
          ok: false as const,
          error: `Field "${label}" uses a reserved or invalid key. Pick another label or snake_case key.`,
        };
      }
    }
  }

  if (Array.isArray(body.statuses)) {
    const validCount = body.statuses.filter(
      (item) =>
        item &&
        typeof item === "object" &&
        cleanText((item as Record<string, unknown>).label, 48).length > 0 &&
        sanitizeStatusKey((item as Record<string, unknown>).key || cleanText((item as Record<string, unknown>).label, 48)),
    ).length;

    if (validCount === 0) {
      return { ok: false as const, error: "Keep at least one sales ticket status." };
    }
  }

  const fields = body.fields !== undefined ? parseSalesTicketFields(body.fields) : undefined;
  const statuses = body.statuses !== undefined ? parseSalesTicketStatuses(body.statuses) : undefined;

  return { ok: true as const, fields, statuses };
}

/** Combines basic sales ticket parameters with workspace-defined custom fields for the AI model. */
export function buildSalesTicketParameters(customFields: SalesTicketField[]): ToolParameter[] {
  const customParameters: ToolParameter[] = customFields.map((field) => ({
    name: field.key,
    type: field.type,
    description: field.description?.trim() || `${field.label} (custom sales field)`,
    required: field.required,
    ...(field.type === "string" && field.options && field.options.length >= 2
      ? { enum: field.options }
      : {}),
  }));

  return [...SALES_TICKET_BASE_PARAMETERS, ...customParameters];
}

export function buildSalesTicketCustomFieldValues(
  values: ToolInputValues,
  customFields: SalesTicketField[],
): SalesTicketFieldValue[] {
  const entries: SalesTicketFieldValue[] = [];

  if (values.product) {
    entries.push({ key: "product", label: "Product / Service", value: String(values.product) });
  }
  if (values.quantity !== undefined && values.quantity !== "") {
    entries.push({ key: "quantity", label: "Quantity", value: String(values.quantity) });
  }
  if (values.estimated_value) {
    entries.push({ key: "estimated_value", label: "Estimated Value", value: String(values.estimated_value) });
  }

  for (const field of customFields) {
    const raw = values[field.key];
    if (raw === undefined || raw === null || raw === "") {
      continue;
    }
    entries.push({
      key: field.key,
      label: field.label,
      value: typeof raw === "boolean" ? (raw ? "Yes" : "No") : String(raw),
    });
  }

  return entries;
}

export function parseTicketCustomFieldValues(raw: unknown): SalesTicketFieldValue[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => ({
      key: cleanText(item.key, 40),
      label: cleanText(item.label, 80),
      value: cleanText(item.value, 500),
    }))
    .filter((item) => item.key && item.label && item.value);
}

export function findSalesStatus(
  statuses: SalesTicketStatusItem[],
  value: string,
): SalesTicketStatusItem | null {
  const clean = value.trim().toLowerCase();
  if (!clean) {
    return null;
  }
  return (
    statuses.find(
      (item) => item.label.toLowerCase() === clean || item.key.toLowerCase() === clean,
    ) ?? null
  );
}
