import { env } from "@/lib/env";
import { requireAdmin } from "@/server/auth/admin";
import { featuresInTesting } from "@/server/domain/testing";
import { TesterList } from "./testers";

export const instant = false;

export default async function AdminTestersPage() {
  await requireAdmin();
  return <TesterList inTesting={featuresInTesting(env())} />;
}
