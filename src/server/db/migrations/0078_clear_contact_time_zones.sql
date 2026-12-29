-- Time zones left the app (#257) and nothing reads the ones that were typed
-- for contacts, so they are deleted. The empty column stays for now: during an
-- update the version before still answers, and it names the column.
UPDATE "contact" SET "timezone" = NULL WHERE "timezone" IS NOT NULL;
