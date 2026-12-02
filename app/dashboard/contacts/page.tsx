import { redirect } from "next/navigation";
import { ContactsWorkspace } from "@/src/components/dashboard/contacts-workspace";
import { getCurrentSession } from "@/src/lib/auth";
import { loadContactList } from "@/src/lib/contact-list";

type ContactsPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function ContactsPage({ searchParams }: ContactsPageProps) {
  const [session, params] = await Promise.all([getCurrentSession(), searchParams]);

  if (!session) {
    redirect("/login");
  }

  const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
  const query = first(params.q).trim();
  const page = Math.max(1, Math.floor(Number(first(params.page)) || 1));
  const rawSize = Math.floor(Number(first(params.pageSize)) || 50);
  const pageSize = [25, 50, 100].includes(rawSize) ? rawSize : 50;
  const hideAnonymous = first(params.hideAnonymous) === "true" || first(params.hideAnonymous) === "1";

  let result = await loadContactList(session.user.workspaceId, {
    query,
    page,
    pageSize,
    hideAnonymous,
  });

  if (result.contacts.length === 0 && page > result.pageCount) {
    result = await loadContactList(session.user.workspaceId, {
      query,
      page: result.pageCount,
      pageSize,
      hideAnonymous,
    });
  }

  return (
    <ContactsWorkspace
      initialContacts={result.contacts}
      initialTotal={result.total}
      initialPage={result.page}
      initialPageSize={result.pageSize}
      initialPageCount={result.pageCount}
      initialQuery={query}
      initialHideAnonymous={hideAnonymous}
    />
  );
}
