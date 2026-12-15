import "server-only";
import { listContactLists } from "@/server/repositories/contact-lists";
import { listAccountChoices } from "@/server/repositories/campaigns";

/** Lists and mail accounts for the preset form's selects. */
export async function presetFormOptions(workspaceId: string) {
  const [lists, accounts] = await Promise.all([
    listContactLists(workspaceId),
    listAccountChoices(workspaceId),
  ]);
  return {
    lists: lists.map((list) => ({ value: list.name, label: `${list.name} (${list.members})` })),
    accounts: accounts.map((account) => ({
      value: account.id,
      label: `${account.label} <${account.fromEmail}>`,
    })),
  };
}
