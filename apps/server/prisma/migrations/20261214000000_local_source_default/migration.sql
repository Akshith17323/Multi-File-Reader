-- New documents are local-first; cloud upload no longer exists.
ALTER TABLE "File" ALTER COLUMN "source" SET DEFAULT 'LOCAL';
