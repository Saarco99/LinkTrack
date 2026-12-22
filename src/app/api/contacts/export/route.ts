import { findMember } from "@/server/auth/session";
import { contactsCsv } from "@/server/domain/contacts/csv-export";
import {
  contactListFilter,
  isContactListFiltered,
  parseContactListParams,
} from "@/server/domain/contacts/list-params";
import { contactWarmth } from "@/server/repositories/contact-warmth";
import { listContactsForExport, recordContactExport } from "@/server/repositories/contacts";
import { findNotContactable } from "@/server/services/suppression";

/** The Contacts page's filters, from its address, decide who is in the file. */
export async function GET(request: Request) {
  const member = await findMember();
  if (!member) {
    return new Response(null, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  const { workspaceId } = member.membership;
  const params = parseContactListParams(
    Object.fromEntries(new URL(request.url).searchParams.entries()),
  );
  const warmth =
    params.warmOnly || params.warmestFirst ? await contactWarmth(workspaceId) : new Map();
  const contacts = await listContactsForExport(workspaceId, contactListFilter(params, warmth));
  const reasons = await findNotContactable(
    workspaceId,
    contacts.map((contact) => contact.id),
  );
  const csv = contactsCsv(
    contacts.map(({ id, ...fields }) => ({
      ...fields,
      optedOut: reasons.get(id) === "opted_out",
    })),
  );
  await recordContactExport(workspaceId, member.user.id, {
    contacts: contacts.length,
    filtered: isContactListFiltered(params),
    archived: params.archived,
  });
  return new Response(csv, {
    headers: {
      "Cache-Control": "no-store",
      "Content-Disposition": `attachment; filename="contacts-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Content-Type": "text/csv; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
