// Settings shared by playwright.config.ts, the global setup and the spec helpers.
// The e2e suite owns its own database and wipes it on every run, so it never
// touches dev data.
import { tmpdir } from "node:os";
import path from "node:path";

const port = process.env.DEV_POSTGRES_PORT ?? "5432";

// Overridable so two checkouts can run the suite at the same time.
export const E2E_PORT = Number(process.env.E2E_PORT ?? 3100);
export const E2E_BASE_URL = `http://localhost:${E2E_PORT}`;
export const E2E_DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? `postgres://linktrack:linktrack@localhost:${port}/linktrack_e2e`;

// A fixed, test-only secret: this database is thrown away after every run. The
// spec helpers sign session cookies with it, so an external instance must pass
// its own AUTH_SECRET here.
export const E2E_AUTH_SECRET =
  process.env.E2E_AUTH_SECRET ?? "e2e-only-auth-secret-not-for-real-use-000000";

// Encrypts stored links in the e2e database; specs that seed assets need it too.
export const E2E_ENCRYPTION_KEY =
  process.env.E2E_ENCRYPTION_KEY ?? Buffer.alloc(32, 1).toString("base64");

// Uploaded audio from the specs, outside the repository's own data folder.
export const E2E_UPLOADS_DIR = path.join(tmpdir(), `linktrack-e2e-uploads-${E2E_PORT}`);

// Where a server's backup script would say when the last backup finished.
export const E2E_BACKUP_STATUS_FILE = `${E2E_UPLOADS_DIR}-last-backup`;

// A second instance of the same build, with the instance mailer pointed at
// Mailpit and open sign-up, for the account email specs. It has a database of
// its own, so its first sign-up and its rate-limit counters stay apart from
// the main suite's.
export const E2E_MAIL_PORT = E2E_PORT + 1;
export const E2E_MAIL_BASE_URL = `http://localhost:${E2E_MAIL_PORT}`;
const mailDatabase = new URL(E2E_DATABASE_URL);
mailDatabase.pathname = mailDatabase.pathname.replace(/_e2e$/, "_mail_e2e");
export const E2E_MAIL_DATABASE_URL = mailDatabase.toString();

// A third instance without a licence: a personal copy (ADR 0005), for the
// personal-copy spec. Its own database, so its first sign-up is its own.
export const E2E_PERSONAL_PORT = E2E_PORT + 5;
export const E2E_PERSONAL_BASE_URL = `http://localhost:${E2E_PERSONAL_PORT}`;
const personalDatabase = new URL(E2E_DATABASE_URL);
personalDatabase.pathname = personalDatabase.pathname.replace(/_e2e$/, "_solo_e2e");
export const E2E_PERSONAL_DATABASE_URL = personalDatabase.toString();

// A fake Google for the Connect Gmail spec (tests/support/fake-google.ts). The
// second instance sends every Google request there, so no test reaches Google.
export const E2E_FAKE_GOOGLE_PORT = E2E_PORT + 2;
export const E2E_FAKE_GOOGLE_URL = `http://127.0.0.1:${E2E_FAKE_GOOGLE_PORT}`;

// A pretend payment company for the billing spec, on this machine only. The
// spec starts it; the second instance is told its address.
export const E2E_FAKE_POLAR_PORT = E2E_PORT + 3;
export const E2E_FAKE_POLAR_URL = `http://localhost:${E2E_FAKE_POLAR_PORT}`;

// A fake SoundCloud for the Connect SoundCloud spec (tests/support/fake-soundcloud.ts).
// The second instance sends every SoundCloud request there.
export const E2E_FAKE_SOUNDCLOUD_PORT = E2E_PORT + 4;
export const E2E_FAKE_SOUNDCLOUD_URL = `http://127.0.0.1:${E2E_FAKE_SOUNDCLOUD_PORT}`;

// A stand-in for the companies that bring notifications to browsers
// (tests/support/fake-push.ts). The phone-notifications spec starts it.
export const E2E_FAKE_PUSH_PORT = E2E_PORT + 6;
