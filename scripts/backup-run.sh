#!/usr/bin/env bash
# Production backup (docs/BACKUP.md): database tables + every Storage file, from the
# backup-export Edge Function. Usage:
#   BACKUP_URL=https://<project>.supabase.co/functions/v1/backup-export \
#   BACKUP_TOKEN=... [BACKUP_PASSPHRASE=...] scripts/backup-run.sh <output dir>
# Produces <output dir>/zpc-backup-<UTC timestamp>/ with db.json, storage/<bucket>/<name>
# and SHA256SUMS; with BACKUP_PASSPHRASE also an AES-256 encrypted .tar.gz.gpg of it.
set -euo pipefail
: "${BACKUP_URL:?BACKUP_URL is required}" "${BACKUP_TOKEN:?BACKUP_TOKEN is required}"
out_root=${1:?output directory required}
stamp=$(date -u +%Y%m%dT%H%M%SZ)
dir="$out_root/zpc-backup-$stamp"
mkdir -p "$dir/storage"
umask 077
auth=(-H "Authorization: Bearer $BACKUP_TOKEN")

curl -fsS --retry 3 "${auth[@]}" "$BACKUP_URL?part=db" -o "$dir/db.json"
node -e 'const b=require(process.argv[1]); if (b.format!=="zpc-backup/1") process.exit(1);
  console.log("tables:", Object.keys(b.tables).length, "rows:", Object.values(b.tables).reduce((n,t)=>n+t.count,0),
              "objects:", b.storage.objects.length, "schema:", b.schema_version)' "$dir/db.json"

node -e 'for (const o of require(process.argv[1]).storage.objects) console.log(o.bucket_id + "\t" + o.name)' "$dir/db.json" |
while IFS=$'\t' read -r bucket name; do
  mkdir -p "$dir/storage/$bucket/$(dirname "$name")"
  curl -fsS --retry 3 "${auth[@]}" -G "$BACKUP_URL" --data-urlencode part=object \
       --data-urlencode "bucket=$bucket" --data-urlencode "name=$name" -o "$dir/storage/$bucket/$name"
done
node -e 'const fs=require("fs"),p=require("path"); const b=require(process.argv[1]);
  for (const o of b.storage.objects) { const f=p.join(process.argv[2],"storage",o.bucket_id,o.name);
    if (!fs.existsSync(f) || (o.size!=null && fs.statSync(f).size!==Number(o.size))) { console.error("size mismatch:", f); process.exit(1); } }
  console.log("storage files verified:", b.storage.objects.length)' "$dir/db.json" "$dir"

(cd "$dir" && find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS)
if [ -n "${BACKUP_PASSPHRASE:-}" ]; then
  tar -C "$out_root" -czf - "zpc-backup-$stamp" |
    gpg --batch --yes --symmetric --cipher-algo AES256 --passphrase-fd 3 -o "$dir.tar.gz.gpg" 3<<<"$BACKUP_PASSPHRASE"
  echo "encrypted: $dir.tar.gz.gpg"
fi
echo "backup: $dir"
