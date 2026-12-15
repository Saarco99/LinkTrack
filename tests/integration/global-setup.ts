import { resetTestDatabase } from "../support/database";
import { INTEGRATION_DATABASE_URL } from "./config";

export default async function globalSetup() {
  await resetTestDatabase(INTEGRATION_DATABASE_URL, "_test");
}
