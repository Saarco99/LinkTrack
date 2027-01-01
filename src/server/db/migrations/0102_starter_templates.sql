-- The texts under "Start from" became templates (#405). A workspace that has
-- one with the same name keeps its own.
INSERT INTO "message_template" ("workspace_id", "name", "subject", "body")
SELECT "workspace"."id", "starter"."name", "starter"."subject", "starter"."body"
FROM "workspace"
CROSS JOIN (VALUES
  ('A friend', '{{first_name}}, what do you think of {{track}}?', E'Hi {{first_name}},\n\nHere is {{track}}:\n{{listen_link}}\n\nWhat do you think, and would you play it?\n\n{{artist}}'),
  ('A DJ I don''t know', '{{first_name}}, {{track}} for your sets', E'Hi {{first_name}},\n\nI''m {{artist}}, and this is {{track}}:\n{{listen_link}}\n\nIf you like it, would you play it?\n\n{{artist}}'),
  ('A label', '{{first_name}}, a demo from {{artist}}', E'Hi {{first_name}},\n\nI''m {{artist}}, and I''d like to release {{track}} with you:\n{{listen_link}}\n\nWould you sign it?\n\n{{artist}}')
) AS "starter" ("name", "subject", "body")
WHERE NOT EXISTS (
  SELECT 1 FROM "message_template"
  WHERE "message_template"."workspace_id" = "workspace"."id"
    AND lower("message_template"."name") = lower("starter"."name")
);
