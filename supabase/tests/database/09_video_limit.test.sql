-- =============================================================================
-- Zap Pro Connect — video size limit 50 MB (migration 20261212100000)
-- The video maximum is 50 × 1024 × 1024 bytes everywhere (resident form, staff evidence, both
-- Storage buckets); every other upload rule is unchanged. Read-only; rolled back.
-- =============================================================================
begin;
select plan(13);

-- Video: 50 MB in both settings rows, their defaults and both buckets.
select is((select max_video_bytes from private.public_form_settings), 52428800::bigint,
  'resident form: video limit is 50 MB');
select is((select max_video_bytes from private.occurrence_media_settings), 52428800::bigint,
  'staff evidence: video limit is 50 MB');
select is((select column_default from information_schema.columns
            where table_schema = 'private' and table_name = 'public_form_settings'
              and column_name = 'max_video_bytes'), '52428800',
  'resident form: default video limit is 50 MB');
select is((select column_default from information_schema.columns
            where table_schema = 'private' and table_name = 'occurrence_media_settings'
              and column_name = 'max_video_bytes'), '52428800',
  'staff evidence: default video limit is 50 MB');
select is((select file_size_limit from storage.buckets where id = 'manifestation-attachments'), 52428800::bigint,
  'bucket manifestation-attachments: object limit is 50 MB');
select is((select file_size_limit from storage.buckets where id = 'occurrence-evidence'), 52428800::bigint,
  'bucket occurrence-evidence: object limit is 50 MB');

-- Everything else is unchanged.
select is((select (max_photos, max_photo_bytes, max_videos, max_video_seconds, max_observation_chars, upload_slot_hours)::text
             from private.public_form_settings),
  '(5,10485760,1,120,2000,24)', 'resident form: photo, count, duration, text and slot limits unchanged');
select is((select (resolve_per_ip_per_minute, upload_per_ip_per_10min, submit_per_ip_per_10min, submit_per_ip_per_day, submit_per_qr_per_10min)::text
             from private.public_form_settings),
  '(60,30,5,30,30)', 'resident form: rate limits unchanged');
select is((select (max_photos, max_photo_bytes, max_videos, max_video_seconds, upload_slot_hours)::text
             from private.occurrence_media_settings),
  '(5,10485760,1,120,24)', 'staff evidence: photo, count, duration and slot limits unchanged');
select is((select allowed_mime_types from storage.buckets where id = 'manifestation-attachments'),
  array['image/jpeg','image/png','image/webp','image/heic','image/heif','video/mp4','video/quicktime','video/webm'],
  'bucket manifestation-attachments: media types unchanged');
select is((select allowed_mime_types from storage.buckets where id = 'occurrence-evidence'),
  array['image/jpeg','image/png','image/webp','image/heic','image/heif','video/mp4','video/quicktime','video/webm'],
  'bucket occurrence-evidence: media types unchanged');
select ok((select not public from storage.buckets where id = 'manifestation-attachments'),
  'bucket manifestation-attachments stays private');
select ok((select not public from storage.buckets where id = 'occurrence-evidence'),
  'bucket occurrence-evidence stays private');

select * from finish();
rollback;
