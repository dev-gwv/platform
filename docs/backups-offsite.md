# Keep a copy of the backups off the server

Written for the owner, 25 Dec 2026. About 15 minutes, once.

**Done on 27 Dec 2026** (bucket `studioautopilot-backups`, first copy restored as a test). Keep this for
changing the key, or setting it up on a new server. Step 5 still needs you whenever `.env` changes.

**Why.** Every night the server saves a full copy of the database, and every
Sunday it proves the newest copy can be restored. But those copies sit on the
same server as the database. If Hostinger loses that server, the backups go
with it. This sets up a second copy in Cloudflare, which you already use.

**What it costs.** A small monthly charge. One backup is about 1.6 GB today
(25 Dec 2026), and thirty nights are kept in Cloudflare, so about 48 GB. R2's
first 10 GB are free; the rest is charged by the GB each month, a few tens of
rupees at this size (Cloudflare's R2 price page has today's rate). It grows as
the studios' data grows. To pay less, keep fewer nights: add
`BACKUP_OFFSITE_KEEP_DAYS=7` beside the keys in step 3 (about 11 GB). Cloudflare
asks for a card before it turns R2 on.

**Keys never go in chat.** They go only into the server's settings file.

## 1. Make the storage (Cloudflare)

1. Sign in at dash.cloudflare.com with the account that holds studioautopilot.in.
2. In the left menu open **R2 Object Storage**. If it asks, add a card and turn R2 on.
3. Press **Create bucket**. Name: `studioautopilot-backups`. Location: Asia-Pacific.
   Leave everything else as it is. Press **Create bucket**.

## 2. Make the key (Cloudflare)

1. On the R2 page press **Manage API tokens** → **Create API token**.
2. Name: `server backups`. Permission: **Object Read & Write**.
3. Under **Specify bucket**, choose only `studioautopilot-backups`.
4. Press **Create API token**. The next page shows three things **once**:
   - **Access Key ID**
   - **Secret Access Key**
   - the **S3 endpoint**, which looks like `https://<a long id>.r2.cloudflarestorage.com`
5. Save all three in your password manager now. You need them again if the
   server is ever lost.

## 3. Put them on the server

Sign in to the server (Hostinger panel → VPS → **Browser terminal**, or SSH), then:

```bash
cd /root/ipc/platform
cp .env .env.before-backup-keys
nano .env
```

Find the lines that start with `BACKUP_S3_` (add them at the end if they are not
there) and make them read:

```
BACKUP_S3_BUCKET=studioautopilot-backups
BACKUP_S3_PREFIX=ipc
BACKUP_S3_PROVIDER=Cloudflare
BACKUP_S3_ENDPOINT=https://<the long id>.r2.cloudflarestorage.com
BACKUP_S3_REGION=auto
BACKUP_S3_ACCESS_KEY_ID=<Access Key ID>
BACKUP_S3_SECRET_ACCESS_KEY=<Secret Access Key>
```

Save (Ctrl+O, Enter) and leave (Ctrl+X). Then:

```bash
sh deploy/deploy.sh
```

Only that command. Never a bare `docker compose` on this server.

## 4. Check it worked

The last lines of the deploy say:

```
deploy.sh: backups:
  on this server: last good backup 3 h ago, ipc-….dump (…), 14 kept
  restore drill: last passed 2 days ago
  off this server: last copy 0 min ago (bucket studioautopilot-backups)
```

"last copy … min ago" is the proof. The newest backup is sent as soon as the
keys are in, not the next night, but the deploy prints these lines a second or
two after it starts sending, and a 1.6 GB backup takes a few minutes to go. So
**the first time it will still say `last copy never`**. That is normal: wait
ten minutes and run `sh deploy/deploy.sh` once more. It then shows the copy, and in Cloudflare the
bucket shows a file under `ipc/`. From then on a copy goes there every night,
and copies older than 30 days are removed by themselves.

Only if the second run still says `last copy never` is a key or the endpoint
wrong: open `.env` again, check the three values, and run it again.

## 5. One more thing to keep safe

The backups hold the data. The settings file `/root/ipc/platform/.env` holds the
keys that open it (sign-in secret, the key that seals studios' WhatsApp and AI
keys, these backup keys). **Keep a copy of that file in your password manager
too**, and update it whenever the file changes. Without it a restored database
cannot open the studios' saved connections.

## If the server is ever lost

`docs/RUNBOOK.md`, "The server is gone", is the step-by-step. Claude can walk
through it with you.
