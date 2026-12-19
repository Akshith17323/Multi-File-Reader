-- Server-issued bookmark versions replace client-clock ordering during sync.
ALTER TABLE "Bookmark" ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 0;
