-- Content Calendar carousel posts. Additive only: one new nullable column.
-- No existing table, row or value is changed or removed; existing posts keep
-- NULL here and stay single-design posts.
ALTER TABLE "ContentPost" ADD COLUMN "mediaItems" JSONB;
