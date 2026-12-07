-- =============================================================================
-- ZAP PRO | CONNECT — maximum video size 50 MB (owner decision: stay on the Supabase Free plan,
-- whose global Storage upload limit is 50 MB).
--
-- 50 MB = 50 × 1024 × 1024 = 52428800 bytes, for resident videos (QR form) and staff evidence.
-- Before this, settings and buckets allowed 100 MB, so a 50–100 MB video passed every check of
-- the app and was then refused by Storage itself with an unclear error.
--
-- Only the video size changes. Photo size, counts, video duration, observation length, upload
-- slot lifetime, rate limits and MIME lists are untouched. The CHECK constraints (upper bound
-- 100 MB) are kept, so a future plan upgrade only needs new values, not a schema change.
--
-- Non-destructive: no table, column, row or object is dropped or deleted. A value already at or
-- below 50 MB (e.g. set by hand) is left as it is.
-- =============================================================================

-- Resident form (QR Codes).
alter table private.public_form_settings alter column max_video_bytes set default 52428800;
update private.public_form_settings set max_video_bytes = 52428800 where max_video_bytes > 52428800;

-- Staff evidence.
alter table private.occurrence_media_settings alter column max_video_bytes set default 52428800;
update private.occurrence_media_settings set max_video_bytes = 52428800 where max_video_bytes > 52428800;

-- Storage objects: the largest file of either kind is now a 50 MB video (photos stay ≤ 10 MB).
update storage.buckets
   set file_size_limit = 52428800
 where id in ('manifestation-attachments', 'occurrence-evidence')
   and (file_size_limit is null or file_size_limit > 52428800);
