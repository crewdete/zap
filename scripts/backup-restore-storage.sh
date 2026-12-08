#!/usr/bin/env bash
# Restore step 3 (docs/BACKUP.md): uploads every Storage file of a backup to the TARGET
# project, same bucket, path and content type, then downloads each one back and compares
# its SHA-256 with the backup. Never run against production. Usage:
#   TARGET_URL=https://<new project>.supabase.co TARGET_SERVICE_KEY=... \
#   scripts/backup-restore-storage.sh <backup dir>
set -euo pipefail
: "${TARGET_URL:?TARGET_URL is required}" "${TARGET_SERVICE_KEY:?TARGET_SERVICE_KEY is required}"
dir=${1:?backup directory required}
auth=(-H "Authorization: Bearer $TARGET_SERVICE_KEY")
ok=0
while IFS=$'\t' read -r bucket name type; do
  f="$dir/storage/$bucket/$name"
  curl -fsS -o /dev/null -X POST "${auth[@]}" -H "Content-Type: $type" -H "x-upsert: false" \
       --data-binary @"$f" "$TARGET_URL/storage/v1/object/$bucket/$name"
  got=$(curl -fsS "${auth[@]}" "$TARGET_URL/storage/v1/object/$bucket/$name" | sha256sum | cut -d' ' -f1)
  want=$(sha256sum "$f" | cut -d' ' -f1)
  if [ "$got" != "$want" ]; then echo "mismatch after upload: $bucket/$name" >&2; exit 1; fi
  ok=$((ok + 1))
done < <(node -e 'for (const o of require(process.argv[1]).storage.objects)
  console.log([o.bucket_id, o.name, o.mimetype || "application/octet-stream"].join("\t"))' "$(realpath "$dir/db.json")")
echo "storage files restored and verified byte-identical: $ok"
