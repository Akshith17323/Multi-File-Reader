-- One library row per user and file location; keep the oldest row and its bookmarks.
BEGIN;

WITH ranked AS (
  SELECT "id",
         first_value("id") OVER (PARTITION BY "userId", "fileUrl" ORDER BY "createdAt", "id") AS keeper,
         row_number() OVER (PARTITION BY "userId", "fileUrl" ORDER BY "createdAt", "id") AS position
  FROM "File"
  WHERE "fileUrl" IS NOT NULL
)
UPDATE "Bookmark" AS bookmark
SET "fileId" = ranked.keeper
FROM ranked
WHERE bookmark."fileId" = ranked."id" AND ranked.position > 1;

WITH ranked AS (
  SELECT "id",
         row_number() OVER (PARTITION BY "userId", "fileUrl" ORDER BY "createdAt", "id") AS position
  FROM "File"
  WHERE "fileUrl" IS NOT NULL
)
DELETE FROM "File" AS file
USING ranked
WHERE file."id" = ranked."id" AND ranked.position > 1;

CREATE UNIQUE INDEX IF NOT EXISTS "File_userId_fileUrl_key" ON "File"("userId", "fileUrl");

COMMIT;
