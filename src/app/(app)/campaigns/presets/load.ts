import "server-only";
import { listContactLists } from "@/server/repositories/contact-lists";
import { getLastCampaignSettings, listAccountChoices } from "@/server/repositories/campaigns";
import { accountOption } from "../labels";

/** Lists and mail accounts for the preset form, and what the last campaign had. */
export async function presetFormOptions(workspaceId: string) {
  const [lists, accounts, last] = await Promise.all([
    listContactLists(workspaceId),
    listAccountChoices(workspaceId),
    getLastCampaignSettings(workspaceId),
  ]);
  return {
    lists: lists.map((list) => ({ value: list.name, label: `${list.name} (${list.members})` })),
    accounts: accounts.map(accountOption),
    accountIds: accounts.map((account) => account.id),
    last,
  };
}
