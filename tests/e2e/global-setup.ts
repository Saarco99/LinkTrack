import { resetTestDatabase } from "../support/database";
import { E2E_DATABASE_URL, E2E_MAIL_DATABASE_URL, E2E_PERSONAL_DATABASE_URL } from "./config";

export default async function globalSetup() {
  await resetTestDatabase(E2E_DATABASE_URL, "_e2e");
  await resetTestDatabase(E2E_MAIL_DATABASE_URL, "_e2e");
  await resetTestDatabase(E2E_PERSONAL_DATABASE_URL, "_e2e");
}
