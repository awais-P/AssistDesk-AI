"use client";

import { useLiveRefresh } from "@/src/lib/use-live-refresh";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  channelBadgeClass,
  channelLabels,
  contactDisplayName,
  labelFrom,
} from "@/src/lib/contact-labels";
import type { ContactListItem } from "@/src/lib/contact-list";
import { RelativeTime } from "./notifications-bell";

type ContactsWorkspaceProps = {
  initialContacts: ContactListItem[];
  initialTotal: number;
  initialPage?: number;
  initialPageSize?: number;
  initialPageCount?: number;
  initialQuery?: string;
  initialHideAnonymous?: boolean;
};

const SEARCH_DELAY_MS = 300;
const channelOrder = ["WEB_WIDGET", "WHATSAPP", "SLACK", "EMAIL", "VOICE"];

async function readJson<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    return {} as T;
  }
}

/** Channels the customer has used, plus the ones we can recognise them on. */
function contactChannels(contact: ContactListItem) {
  const channels = new Set(contact.channels);

  if (contact.identifiers.webVisitor) channels.add("WEB_WIDGET");
  if (contact.identifiers.whatsapp) channels.add("WHATSAPP");
  if (contact.identifiers.slack) channels.add("SLACK");
  if (contact.email) channels.add("EMAIL");

  return channelOrder.filter((channel) => channels.has(channel));
}

export function ContactsWorkspace({
  initialContacts,
  initialTotal,
  initialPage = 1,
  initialPageSize = 50,
  initialPageCount = Math.max(1, Math.ceil(initialTotal / 50)),
  initialQuery = "",
  initialHideAnonymous = false,
}: ContactsWorkspaceProps) {
  const pathname = usePathname();
  const [contacts, setContacts] = useState(initialContacts);
  const [total, setTotal] = useState(initialTotal);
  const [page, setPage] = useState(initialPage);
  const [pageSize, setPageSize] = useState(initialPageSize);
  const [pageCount, setPageCount] = useState(initialPageCount);
  const [hideAnonymous, setHideAnonymous] = useState(initialHideAnonymous);
  const [search, setSearch] = useState(initialQuery);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");
  const [liveToken, setLiveToken] = useState(0);
  const lastParams = useRef(
    JSON.stringify({
      q: initialQuery,
      page: initialPage,
      pageSize: initialPageSize,
      hideAnonymous: initialHideAnonymous,
    }),
  );

  // Live: new customers and changes appear; the current search and page are kept.
  useLiveRefresh("contacts", () => {
    lastParams.current = JSON.stringify({ q: search.trim(), stale: true });
    setLiveToken((token) => token + 1);
  });

  // Debounced live search, anonymous filter & pagination (`UI-39`).
  useEffect(() => {
    const query = search.trim();
    const signature = JSON.stringify({ q: query, page, pageSize, hideAnonymous });

    if (signature === lastParams.current) {
      return;
    }

    const controller = new AbortController();
    const delay = query !== (JSON.parse(lastParams.current) as { q: string }).q ? SEARCH_DELAY_MS : 0;
    const timer = window.setTimeout(async () => {
      setIsLoading(true);
      setError("");

      try {
        const params = new URLSearchParams();

        if (query) params.set("q", query);
        if (page > 1) params.set("page", String(page));
        if (pageSize !== 50) params.set("pageSize", String(pageSize));
        if (hideAnonymous) params.set("hideAnonymous", "true");

        const queryString = params.toString();
        window.history.replaceState(null, "", queryString ? `${pathname}?${queryString}` : pathname);

        const response = await fetch(`/api/contacts?${params.toString()}`, {
          signal: controller.signal,
        });
        const data = await readJson<{
          error?: string;
          total?: number;
          page?: number;
          pageSize?: number;
          pageCount?: number;
          contacts?: ContactListItem[];
        }>(response);

        if (!response.ok) {
          setError(data.error ?? "Unable to load customers right now.");
          return;
        }

        lastParams.current = JSON.stringify({
          q: query,
          page: data.page ?? page,
          pageSize: data.pageSize ?? pageSize,
          hideAnonymous,
        });
        setContacts(data.contacts ?? []);
        setTotal(data.total ?? 0);
        setPage(data.page ?? page);
        setPageCount(data.pageCount ?? 1);
      } catch (fetchError) {
        if ((fetchError as Error).name !== "AbortError") {
          setError("Something went wrong while searching customers.");
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    }, delay);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
      setIsLoading(false);
    };
  }, [search, page, pageSize, hideAnonymous, pathname, liveToken]);

  const hasQuery = Boolean(search.trim());

  return (
    <div className="px-5 py-4 md:px-6">
      <div>
        <h1 className="heading-font text-[2rem] font-bold leading-none text-white">
          Contacts
        </h1>
        <p className="mt-3 max-w-3xl text-sm text-slate-400">
          Customers are recognised across Website, WhatsApp, Slack and Email; AssistDesk keeps
          one memory per customer, so a conversation can continue on any channel and the
          assistant remembers what was said before.
        </p>
      </div>

      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex flex-1 flex-col gap-2">
          <label htmlFor="contacts-search" className="text-sm font-medium text-white">
            Search
          </label>
          <div className="inline-flex h-11 w-full max-w-xl items-center rounded-lg border border-white/10 bg-[#111111] px-3">
            <svg
              viewBox="0 0 24 24"
              className="h-4 w-4 shrink-0 text-slate-400"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3-3" />
            </svg>
            <input
              id="contacts-search"
              type="search"
              value={search}
              maxLength={120}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
              placeholder="Name, email or phone number"
              className="ml-3 min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-slate-500"
            />
            {isLoading ? (
              <span role="status" className="ml-3 text-xs text-slate-500">
                Searching...
              </span>
            ) : null}
          </div>
        </div>

        <label
          htmlFor="contacts-hide-anonymous"
          className="inline-flex h-11 cursor-pointer items-center gap-2.5 rounded-lg border border-white/10 bg-[#111111] px-3.5 text-sm text-slate-200 select-none hover:bg-[#191919]"
        >
          <input
            id="contacts-hide-anonymous"
            type="checkbox"
            checked={hideAnonymous}
            onChange={(event) => {
              setHideAnonymous(event.target.checked);
              setPage(1);
            }}
            className="h-4 w-4 accent-white"
          />
          Hide anonymous visitors
        </label>
      </div>

      {error ? (
        <p
          role="alert"
          className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200"
        >
          {error}
        </p>
      ) : null}

      <p className="mt-5 text-sm text-slate-400" aria-live="polite">
        {total === 1 ? "1 customer" : `${total.toLocaleString("en-US")} customers`}
        {hasQuery ? " match your search" : hideAnonymous ? " (anonymous hidden)" : ""}
        {total > 0 ? ` · page ${page} of ${pageCount}` : ""}
      </p>

      <div
        aria-busy={isLoading}
        className={`mt-3 rounded-[22px] border border-white/10 bg-[#0a0a0a] transition-opacity ${
          isLoading && contacts.length > 0 ? "opacity-60" : ""
        }`}
      >
        {isLoading && contacts.length === 0 ? (
          <div className="divide-y divide-white/5 p-6 space-y-4" role="status" aria-live="polite">
            <span className="sr-only">Loading customers...</span>
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="flex items-center gap-4 py-3">
                <div className="h-4 w-40 animate-pulse rounded bg-white/[0.07]" />
                <div className="h-4 w-48 animate-pulse rounded bg-white/[0.07]" />
                <div className="h-4 flex-1 animate-pulse rounded bg-white/[0.07]" />
                <div className="h-4 w-20 animate-pulse rounded bg-white/[0.07]" />
              </div>
            ))}
          </div>
        ) : contacts.length === 0 ? (
          <div className="flex min-h-[260px] flex-col items-center justify-center px-6 py-16 text-center">
            <svg
              viewBox="0 0 24 24"
              className="h-10 w-10 text-slate-500"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <rect x="4" y="3.5" width="16" height="17" rx="2" />
              <circle cx="12" cy="10" r="2.75" />
              <path d="M7.5 17a4.5 4.5 0 0 1 9 0" />
            </svg>
            <p className="mt-4 text-xl text-slate-300">
              {hasQuery ? "No customers match this search" : "No customers yet"}
            </p>
            <p className="mt-2 max-w-md text-sm text-slate-500">
              {hasQuery
                ? "Try a different name, email address or phone number."
                : "Customers appear here as soon as they chat on your website, message you on WhatsApp or Slack, or email your inbox."}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1080px] text-left text-sm">
              <thead>
                <tr className="border-b border-white/10 text-white">
                  <th scope="col" className="px-4 py-5 font-semibold">Customer</th>
                  <th scope="col" className="px-4 py-5 font-semibold">Email</th>
                  <th scope="col" className="px-4 py-5 font-semibold">Phone</th>
                  <th scope="col" className="px-4 py-5 font-semibold">Channels</th>
                  <th scope="col" className="px-4 py-5 text-right font-semibold">Conversations</th>
                  <th scope="col" className="px-4 py-5 text-right font-semibold">Tickets</th>
                  <th scope="col" className="px-4 py-5 font-semibold">Last seen</th>
                </tr>
              </thead>
              <tbody>
                {contacts.map((contact) => {
                  const displayName = contactDisplayName(contact);

                  return (
                    <tr
                      key={contact.id}
                      className="relative border-b border-white/10 text-white transition last:border-b-0 hover:bg-white/[0.03]"
                    >
                      <td className="px-4 py-4">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <Link
                            href={`/dashboard/contacts/${contact.id}`}
                            className={`font-semibold after:absolute after:inset-0 after:content-[''] focus-visible:underline ${
                              contact.name || contact.email || contact.phone
                                ? "text-white"
                                : "italic text-slate-300"
                            }`}
                          >
                            {displayName}
                          </Link>
                          {contact.openSessions > 0 ? (
                            <span className="inline-flex rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-200">
                              {contact.openSessions} open
                            </span>
                          ) : null}
                          {contact.hasMemory ? (
                            <span
                              title="The assistant has a memory profile for this customer"
                              className="inline-flex rounded-full bg-violet-500/15 px-2 py-0.5 text-[11px] font-semibold text-violet-200"
                            >
                              Memory
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td className="max-w-[240px] truncate px-4 py-4 text-slate-300">
                        {contact.email ?? <span className="text-slate-500">—</span>}
                      </td>
                      <td className="whitespace-nowrap px-4 py-4 text-slate-300">
                        {contact.phone ?? <span className="text-slate-500">—</span>}
                      </td>
                      <td className="px-4 py-4">
                        <div className="flex flex-wrap gap-1.5">
                          {contactChannels(contact).map((channel) => (
                            <span key={channel} className={channelBadgeClass(channel)}>
                              {labelFrom(channelLabels, channel)}
                            </span>
                          ))}
                          {contactChannels(contact).length === 0 ? (
                            <span className="text-slate-500">—</span>
                          ) : null}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-4 text-right tabular-nums">
                        {contact.sessionCount}
                      </td>
                      <td className="whitespace-nowrap px-4 py-4 text-right tabular-nums">
                        {contact.ticketCount}
                      </td>
                      <td className="whitespace-nowrap px-4 py-4 text-slate-300">
                        <RelativeTime value={contact.lastSeenAt} />
                        {contact.lastChannel ? (
                          <span className="text-slate-500">
                            {" "}
                            · {labelFrom(channelLabels, contact.lastChannel)}
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {total > 0 ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-400">
          <div className="flex items-center gap-2">
            <label htmlFor="contacts-page-size">Rows per page</label>
            <select
              id="contacts-page-size"
              value={pageSize}
              onChange={(event) => {
                setPageSize(Number(event.target.value));
                setPage(1);
              }}
              className="h-9 rounded-lg border border-white/10 bg-[#111111] px-2.5 text-sm text-white outline-none focus:border-white"
            >
              {[25, 50, 100].map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1 || isLoading}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
              className="inline-flex h-9 items-center rounded-lg border border-white/10 bg-[#111111] px-3 text-white transition hover:bg-[#191919] disabled:cursor-not-allowed disabled:opacity-40"
            >
              Previous
            </button>
            <span>
              Page {page} of {pageCount}
            </span>
            <button
              type="button"
              disabled={page >= pageCount || isLoading}
              onClick={() => setPage((current) => Math.min(pageCount, current + 1))}
              className="inline-flex h-9 items-center rounded-lg border border-white/10 bg-[#111111] px-3 text-white transition hover:bg-[#191919] disabled:cursor-not-allowed disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
