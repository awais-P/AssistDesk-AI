"use client";

import { useEffect, useState } from "react";
import {
  MAX_SALES_CUSTOM_FIELDS,
  MAX_SALES_CUSTOM_STATUSES,
  SALES_STATUS_COLORS,
  type BaseTicketStatus,
  type SalesTicketField,
  type SalesTicketFieldType,
  type SalesTicketStatusItem,
} from "@/src/lib/sales-tickets";

type FieldDraft = {
  uid: string;
  key: string;
  label: string;
  type: SalesTicketFieldType;
  required: boolean;
  description: string;
  optionsText: string;
};

type StatusDraft = {
  uid: string;
  key: string;
  label: string;
  color: string;
  ticketStatus: BaseTicketStatus;
};

type SalesConfigPayload = {
  fields: SalesTicketField[];
  statuses: SalesTicketStatusItem[];
  canEdit?: boolean;
  error?: string;
};

const uid = () => Math.random().toString(36).slice(2, 10);

const BASE_STATUS_LABELS: Array<{ value: BaseTicketStatus; label: string }> = [
  { value: "OPEN", label: "Open" },
  { value: "IN_PROGRESS", label: "In progress" },
  { value: "RESOLVED", label: "Resolved" },
  { value: "CLOSED", label: "Closed" },
];

const FIELD_TYPE_OPTIONS: Array<{ value: SalesTicketFieldType; label: string }> = [
  { value: "string", label: "Text / Choice" },
  { value: "integer", label: "Whole number" },
  { value: "number", label: "Decimal number" },
  { value: "boolean", label: "Yes / No" },
];

function toSlug(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32);
}

export function SalesTicketSettingsModal({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved?: (config: { fields: SalesTicketField[]; statuses: SalesTicketStatusItem[] }) => void;
}) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [canEdit, setCanEdit] = useState(true);
  const [error, setError] = useState("");
  const [fields, setFields] = useState<FieldDraft[]>([]);
  const [statuses, setStatuses] = useState<StatusDraft[]>([]);

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    setLoading(true);
    setError("");

    void fetch("/api/sales-tickets/settings", { cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json().catch(() => ({}))) as SalesConfigPayload;
        if (!response.ok) {
          throw new Error(data.error ?? "Unable to load sales ticket settings.");
        }
        if (cancelled) return;

        setCanEdit(data.canEdit !== false);
        setFields(
          (data.fields ?? []).map((item) => ({
            uid: uid(),
            key: item.key,
            label: item.label,
            type: item.type,
            required: item.required,
            description: item.description ?? "",
            optionsText: item.options?.join(", ") ?? "",
          })),
        );
        setStatuses(
          (data.statuses ?? []).map((item) => ({
            uid: uid(),
            key: item.key,
            label: item.label,
            color: item.color,
            ticketStatus: item.ticketStatus,
          })),
        );
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Unable to load sales ticket settings.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open]);

  if (!open) {
    return null;
  }

  function addField() {
    if (fields.length >= MAX_SALES_CUSTOM_FIELDS) return;
    setFields((current) => [
      ...current,
      {
        uid: uid(),
        key: "",
        label: "",
        type: "string",
        required: false,
        description: "",
        optionsText: "",
      },
    ]);
  }

  function addStatus() {
    if (statuses.length >= MAX_SALES_CUSTOM_STATUSES) return;
    setStatuses((current) => [
      ...current,
      {
        uid: uid(),
        key: "",
        label: "",
        color: SALES_STATUS_COLORS[current.length % SALES_STATUS_COLORS.length],
        ticketStatus: "IN_PROGRESS",
      },
    ]);
  }

  async function save() {
    setSaving(true);
    setError("");

    const payload = {
      fields: fields.map((item) => ({
        key: item.key.trim() || toSlug(item.label),
        label: item.label.trim(),
        type: item.type,
        required: item.required,
        description: item.description.trim() || undefined,
        options:
          item.type === "string"
            ? item.optionsText
                .split(",")
                .map((opt) => opt.trim())
                .filter(Boolean)
            : undefined,
      })),
      statuses: statuses
        .filter((item) => item.label.trim())
        .map((item) => ({
          key: item.key.trim() || toSlug(item.label),
          label: item.label.trim(),
          color: item.color,
          ticketStatus: item.ticketStatus,
        })),
    };

    try {
      const response = await fetch("/api/sales-tickets/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => ({}))) as SalesConfigPayload;

      if (!response.ok) {
        setError(data.error ?? "Unable to save sales ticket settings.");
        setSaving(false);
        return;
      }

      onSaved?.({ fields: data.fields ?? [], statuses: data.statuses ?? [] });
      onClose();
    } catch {
      setError("Network error while saving settings.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sales-ticket-settings-title"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-white/15 bg-[#0a0a0a] p-6 text-white shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-4">
          <div>
            <h2 id="sales-ticket-settings-title" className="text-xl font-semibold text-white">
              Sales Ticket Fields &amp; Custom Statuses
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              Configure the custom info the AI collects via <code>create_sales_ticket</code> and manage custom pipeline statuses.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-white/10 bg-[#141414] px-3 py-1.5 text-sm text-slate-300 hover:bg-[#1f1f1f]"
          >
            Close
          </button>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-400">Loading configuration...</div>
        ) : (
          <div className="mt-5 space-y-6">
            {!canEdit ? (
              <p className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-xs text-slate-300">
                Only managers and admins can save changes to sales ticket fields and statuses.
              </p>
            ) : null}

            <section className="rounded-xl border border-white/10 bg-[#0d0d0d] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-white">Custom Sales Statuses</h3>
                  <p className="text-xs text-slate-400">
                    The first status is assigned automatically when the AI creates a new sales ticket.
                  </p>
                </div>
                {canEdit && statuses.length < MAX_SALES_CUSTOM_STATUSES ? (
                  <button
                    type="button"
                    onClick={addStatus}
                    className="rounded-lg border border-white/15 bg-[#161616] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#222222]"
                  >
                    + Add status
                  </button>
                ) : null}
              </div>

              <div className="mt-3 space-y-2.5">
                {statuses.map((item, idx) => (
                  <div
                    key={item.uid}
                    className="grid gap-2.5 rounded-lg border border-white/10 bg-[#121212] p-3 sm:grid-cols-[1fr_140px_130px_auto]"
                  >
                    <input
                      type="text"
                      value={item.label}
                      disabled={!canEdit}
                      onChange={(event) => {
                        const nextLabel = event.target.value;
                        setStatuses((current) =>
                          current.map((row) =>
                            row.uid === item.uid
                              ? { ...row, label: nextLabel, key: row.key || toSlug(nextLabel) }
                              : row,
                          ),
                        );
                      }}
                      placeholder="Status label (e.g. Quote Sent)"
                      className="h-9 rounded-lg border border-white/10 bg-[#090909] px-3 text-sm text-white outline-none focus:border-white"
                    />
                    <select
                      aria-label="Mapped ticket status"
                      value={item.ticketStatus}
                      disabled={!canEdit}
                      onChange={(event) => {
                        const nextBase = event.target.value as BaseTicketStatus;
                        setStatuses((current) =>
                          current.map((row) =>
                            row.uid === item.uid ? { ...row, ticketStatus: nextBase } : row,
                          ),
                        );
                      }}
                      className="h-9 rounded-lg border border-white/10 bg-[#090909] px-2.5 text-xs text-white outline-none focus:border-white"
                    >
                      {BASE_STATUS_LABELS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <div className="flex items-center gap-1.5">
                      {SALES_STATUS_COLORS.slice(0, 6).map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          disabled={!canEdit}
                          aria-label={`Select color ${hex}`}
                          onClick={() =>
                            setStatuses((current) =>
                              current.map((row) =>
                                row.uid === item.uid ? { ...row, color: hex } : row,
                              ),
                            )
                          }
                          className={`h-5 w-5 rounded-full border ${
                            item.color.toLowerCase() === hex ? "border-white scale-110" : "border-white/20 opacity-65"
                          }`}
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={!canEdit || statuses.length <= 1}
                      onClick={() =>
                        setStatuses((current) => current.filter((row) => row.uid !== item.uid))
                      }
                      className="rounded-lg border border-red-500/20 bg-red-500/10 px-2.5 py-1.5 text-xs text-red-200 hover:bg-red-500/20 disabled:opacity-40"
                    >
                      {idx === 0 ? "Default" : "Remove"}
                    </button>
                  </div>
                ))}
              </div>
            </section>

            <section className="rounded-xl border border-white/10 bg-[#0d0d0d] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-white">
                    Custom Fields ({fields.length}/{MAX_SALES_CUSTOM_FIELDS})
                  </h3>
                  <p className="text-xs text-slate-400">
                    Basic fields always captured: product, customer name, email/phone, quantity, estimated value, notes, priority.
                  </p>
                </div>
                {canEdit && fields.length < MAX_SALES_CUSTOM_FIELDS ? (
                  <button
                    type="button"
                    onClick={addField}
                    className="rounded-lg border border-white/15 bg-[#161616] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#222222]"
                  >
                    + Add custom field
                  </button>
                ) : null}
              </div>

              {fields.length === 0 ? (
                <p className="mt-3 text-xs text-slate-500">
                  No extra custom fields yet. Add fields like Delivery City, Company Name, or Size.
                </p>
              ) : (
                <div className="mt-3 space-y-3">
                  {fields.map((field) => (
                    <div
                      key={field.uid}
                      className="space-y-2.5 rounded-lg border border-white/10 bg-[#121212] p-3"
                    >
                      <div className="grid gap-2.5 sm:grid-cols-[1fr_140px_auto]">
                        <input
                          type="text"
                          value={field.label}
                          disabled={!canEdit}
                          onChange={(event) => {
                            const nextLabel = event.target.value;
                            setFields((current) =>
                              current.map((row) =>
                                row.uid === field.uid
                                  ? { ...row, label: nextLabel, key: row.key || toSlug(nextLabel) }
                                  : row,
                              ),
                            );
                          }}
                          placeholder="Field label (e.g. Delivery City)"
                          className="h-9 rounded-lg border border-white/10 bg-[#090909] px-3 text-sm text-white outline-none focus:border-white"
                        />
                        <select
                          aria-label="Field type"
                          value={field.type}
                          disabled={!canEdit}
                          onChange={(event) => {
                            const nextType = event.target.value as SalesTicketFieldType;
                            setFields((current) =>
                              current.map((row) =>
                                row.uid === field.uid ? { ...row, type: nextType } : row,
                              ),
                            );
                          }}
                          className="h-9 rounded-lg border border-white/10 bg-[#090909] px-2.5 text-xs text-white outline-none focus:border-white"
                        >
                          {FIELD_TYPE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <div className="flex items-center gap-3">
                          <label className="flex items-center gap-1.5 text-xs text-slate-300">
                            <input
                              type="checkbox"
                              checked={field.required}
                              disabled={!canEdit}
                              onChange={(event) => {
                                const checked = event.target.checked;
                                setFields((current) =>
                                  current.map((row) =>
                                    row.uid === field.uid ? { ...row, required: checked } : row,
                                  ),
                                );
                              }}
                              className="h-4 w-4 accent-white"
                            />
                            Required
                          </label>
                          <button
                            type="button"
                            disabled={!canEdit}
                            onClick={() =>
                              setFields((current) => current.filter((row) => row.uid !== field.uid))
                            }
                            className="rounded-lg border border-red-500/20 bg-red-500/10 px-2.5 py-1.5 text-xs text-red-200 hover:bg-red-500/20 disabled:opacity-40"
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                      <div className="grid gap-2.5 sm:grid-cols-2">
                        <input
                          type="text"
                          value={field.description}
                          disabled={!canEdit}
                          onChange={(event) => {
                            const nextDesc = event.target.value;
                            setFields((current) =>
                              current.map((row) =>
                                row.uid === field.uid ? { ...row, description: nextDesc } : row,
                              ),
                            );
                          }}
                          placeholder="Hint for AI (when / what to ask)"
                          className="h-8 rounded-lg border border-white/10 bg-[#090909] px-3 text-xs text-slate-200 outline-none focus:border-white"
                        />
                        {field.type === "string" ? (
                          <input
                            type="text"
                            value={field.optionsText}
                            disabled={!canEdit}
                            onChange={(event) => {
                              const nextOpts = event.target.value;
                              setFields((current) =>
                                current.map((row) =>
                                  row.uid === field.uid ? { ...row, optionsText: nextOpts } : row,
                                ),
                              );
                            }}
                            placeholder="Optional choices (comma-separated, e.g. Cash, Card)"
                            className="h-8 rounded-lg border border-white/10 bg-[#090909] px-3 text-xs text-slate-200 outline-none focus:border-white"
                          />
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {error ? (
              <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-sm text-red-200">
                {error}
              </p>
            ) : null}

            <div className="flex justify-end gap-3 border-t border-white/10 pt-4">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-white/10 bg-[#141414] px-4 py-2 text-sm text-white hover:bg-[#1f1f1f]"
              >
                Cancel
              </button>
              {canEdit ? (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void save()}
                  className="rounded-xl bg-white px-5 py-2 text-sm font-semibold text-black hover:bg-slate-200 disabled:opacity-60"
                >
                  {saving ? "Saving..." : "Save Configuration"}
                </button>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
