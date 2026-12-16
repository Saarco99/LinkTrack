-- Accounts from before email confirmation existed never confirmed an address,
-- so turning on the instance mailer later would send their owners through
-- confirmation at their next sign-in. Mark them confirmed.
--
-- An account counts as one of those when it was created before confirmation
-- was released (2026-12-16), or when it has a session: with confirmation on,
-- an unconfirmed account can never get one, so a session means it signed up
-- or signed in while confirmation was off. Accounts that signed up with the
-- mailer on and never confirmed stay unconfirmed.
UPDATE "user"
SET "email_verified" = true
WHERE "email_verified" = false
  AND (
    "created_at" < '2026-12-16T00:00:00Z'
    OR EXISTS (SELECT 1 FROM "session" WHERE "session"."user_id" = "user"."id")
  );
