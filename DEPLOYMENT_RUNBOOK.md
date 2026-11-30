# True Bread Deployment Runbook (VPS)

This file contains the **correct deployment sequence** for future releases, including:
- A **Critical‑Path Runbook** (fast, production-safe)
- A **Thorough Runbook** (full verification + rollback)

---

## 1) Critical‑Path Runbook (Fast, Production-Safe)

## A. Pre-checks (do not skip)

```bash
date
hostname
pm2 status
nginx -t
git ls-remote --symref https://github.com/anishmohandas/true-bread.git HEAD
```

---

## B. Backend Deploy (Safe Sequence)

`/var/www/truebread-backend` is **not** a git checkout: it holds a copy of the
repo's `backend/` folder. Clone `main` to /tmp and copy `backend/` over it, never
touching the server-only `.env`, `node_modules/`, `dist/`, `logs/` and `uploads/`.
(The repo tracks `backend/.env` and `backend/node_modules`; copying those would
overwrite the production settings and native modules.)

```bash
BACKEND_DIR=/var/www/truebread-backend
SRC=/tmp/tb-backend-deploy

# Backup (without node_modules)
rm -rf /var/www/truebread-backend.backup
rsync -a --exclude node_modules/ $BACKEND_DIR/ /var/www/truebread-backend.backup/

# Get main
rm -rf $SRC && git clone --depth 1 -b main https://github.com/anishmohandas/true-bread.git $SRC
git -C $SRC log -1 --oneline

# Preview (-n) what will be copied; .env and node_modules must NOT appear
rsync -ani --exclude '.env' --exclude '.env.*' --exclude 'node_modules/' --exclude 'dist/' --exclude 'logs/' --exclude 'uploads/' --exclude 'public/uploads/' $SRC/backend/ $BACKEND_DIR/ | head -60

# Copy the new code in, then remove source files deleted in the repo (src/ only)
rsync -a --exclude '.env' --exclude '.env.*' --exclude 'node_modules/' --exclude 'dist/' --exclude 'logs/' --exclude 'uploads/' --exclude 'public/uploads/' $SRC/backend/ $BACKEND_DIR/
rsync -a --delete $SRC/backend/src/ $BACKEND_DIR/src/

cd $BACKEND_DIR

# DB host fix (avoid localhost/IPv6 socket issues)
sed -i 's/^DB_HOST=.*/DB_HOST=127.0.0.1/' .env
sed -i 's/^DB_PORT=.*/DB_PORT=3306/' .env

# Admin uploads (article images, issue PDFs, covers) are saved straight into the
# live frontend's assets folder. Add the setting once if .env does not have it yet.
grep -q '^FRONTEND_ASSETS_DIR=' .env || echo 'FRONTEND_ASSETS_DIR=/var/www/truebread-frontend/assets' >> .env

npm install
find node_modules/.bin -type f -exec chmod +x {} \;

# Build over the existing dist and restart only if the build succeeds,
# so a failed build leaves the running backend in place
node node_modules/typescript/bin/tsc && npm run copy-assets && pm2 restart true-bread-backend --update-env && pm2 save

# Check: must print "Admin uploads go to /var/www/truebread-frontend/assets"
pm2 logs true-bread-backend --lines 50 --nostream | grep "Admin uploads"
```

---

## C. Frontend Deploy (Safe Sequence)

**Recommended: run the deploy script.** It does everything below, plus a backup
first and an automatic revert if the site fails its checks afterwards:

```bash
# from a root shell; not via sudo, which resets PATH and can pick an old Node
bash /var/www/truebread-backend/scripts/deploy-frontend.sh
```

It builds `main` in `/tmp`, runs `check-upload-setup.sh` (stops if it fails;
skip with `SKIP_UPLOAD_CHECK=1`), backs up the web root to
`/var/www/truebread-frontend.backup`, publishes with the protected `rsync`,
reloads nginx, and checks the home page, the main script, a page route and the
API. If a check fails it restores the backup (admin uploads are kept).
Exit codes: `0` deployed, `1` stopped before deploying (site unchanged),
`2` deploy failed and was reverted, `3` revert also failed (act now; it prints
the manual restore commands).

Manual sequence (what the script does):

```bash
FRONTEND_SRC=/tmp/tb-frontend-deploy
FRONTEND_DST=/var/www/truebread-frontend
REPO_URL=https://github.com/anishmohandas/true-bread.git

cd /tmp
rm -rf $FRONTEND_SRC
git clone --depth 1 -b main $REPO_URL $FRONTEND_SRC
cd $FRONTEND_SRC

npm install
npm run build -- --configuration production

# IMPORTANT: copy browser/* CONTENTS into web root.
# Do NOT empty the web root first: files uploaded through the admin live only in
# assets/images/articles/, assets/files/ and assets/images/covers/ on this server
# (they are not in git). rsync replaces the old build, but the P (protect) rules
# stop it deleting anything in those upload folders.
mkdir -p $FRONTEND_DST
rsync -a --delete \
  --filter='P /assets/images/articles/**' \
  --filter='P /assets/files/**' \
  --filter='P /assets/images/covers/**' \
  dist/true-bread/browser/ $FRONTEND_DST/

chown -R www-data:www-data $FRONTEND_DST
find $FRONTEND_DST -type d -exec chmod 755 {} \;
find $FRONTEND_DST -type f -exec chmod 644 {} \;
```

---

## D. Nginx Required Config (Must Match Deployed Paths)

File: `/etc/nginx/sites-available/truebread`

```nginx
server {
    listen 80;
    server_name thetruebread.com www.thetruebread.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl;
    server_name thetruebread.com www.thetruebread.com;

    ssl_certificate /etc/letsencrypt/live/thetruebread.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/thetruebread.com/privkey.pem;
    include /etc/letsencrypt/options-ssl-nginx.conf;
    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;

    root /var/www/truebread-frontend;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
    }

    location /api/ {
        # Admin uploads: issue PDFs up to 50 MB plus a cover image. nginx's
        # default of 1 MB rejects them with "413 Request Entity Too Large".
        client_max_body_size 60m;
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Reload nginx:

```bash
nginx -t && systemctl reload nginx
```

---

## E. Critical-Path Verification (Must Pass)

```bash
# Frontend
curl -I https://thetruebread.com/
curl -I https://thetruebread.com/index.html

# Static assets
curl -I https://thetruebread.com/styles-Z2NQX45Q.css
curl -I https://thetruebread.com/main-7EVCM7NV.js

# API via nginx
curl -sS https://thetruebread.com/api/health | head -c 400; echo
curl -sS https://thetruebread.com/api/articles/featured | head -c 400; echo

# Process/log checks
pm2 status
tail -n 40 /var/log/nginx/error.log
pm2 logs true-bread-backend --lines 40 --nostream
```

If all checks are good, deployment is complete.

---

## 2) Thorough Runbook (Critical‑Path + Full Coverage)

Run all critical-path steps first, then continue below.

## A. Full API Test Matrix

```bash
# Core
curl -i https://thetruebread.com/api/health
curl -i https://thetruebread.com/api/publications
curl -i https://thetruebread.com/api/articles/featured
curl -i https://thetruebread.com/api/editorial/latest

# Valid article
curl -i https://thetruebread.com/api/articles/seven-symbols-crucifixion

# Invalid article (expect handled 404/error)
curl -i https://thetruebread.com/api/articles/does-not-exist-xyz

# Wrong methods (expect 404/405 based on route implementation)
curl -i -X POST https://thetruebread.com/api/health
curl -i -X DELETE https://thetruebread.com/api/publications
```

Validation points:
- Correct status codes
- Correct JSON structure (`status`, `data`, errors)
- No HTML error bodies from API routes
- No new 502/500 in nginx logs

---

## B. Full UI Test Matrix (Manual)

Test these sections end-to-end:
1. Home page render and scrolling
2. Header/menu links
3. Latest Issue section
4. Publications listing
5. Featured articles
6. Article detail pages
7. Editorial section
8. Subscription form (valid + invalid input)
9. Contact form (valid + invalid input)
10. Admin login page validation behavior

For each page:
- Hard refresh
- Scroll full page
- Click visible CTAs/links
- Confirm no critical browser console errors

---

## C. SQL Content Deployment (Issue + Articles)

Example:

```bash
mysql -u <db_user> -p truebread < /var/www/truebread-backend/scripts/insert-mar-2026-issue.sql
mysql -u <db_user> -p truebread < /var/www/truebread-backend/scripts/insert-seven-symbols-of-the-crucifixion.sql
```

Post-insert checks:

```bash
curl -sS https://thetruebread.com/api/publications | head -c 800; echo
curl -sS https://thetruebread.com/api/articles/seven-symbols-crucifixion | head -c 800; echo
```

---

## 3) Rollback Procedure

## A. Backend Rollback

Restore the copy made at the start of section B (the folder is not a git
checkout, so there is no `git reset` here):

```bash
rsync -a --exclude node_modules/ /var/www/truebread-backend.backup/ /var/www/truebread-backend/
cd /var/www/truebread-backend
node node_modules/typescript/bin/tsc && npm run copy-assets && pm2 restart true-bread-backend --update-env
```

## B. Frontend Rollback

```bash
# Same protect rules as the deploy, so admin uploads made since the backup survive
rsync -a --delete \
  --filter='P /assets/images/articles/**' \
  --filter='P /assets/files/**' \
  --filter='P /assets/images/covers/**' \
  /var/www/truebread-frontend.backup/ /var/www/truebread-frontend/
chown -R www-data:www-data /var/www/truebread-frontend
nginx -t && systemctl reload nginx
```

## C. Emergency Stabilization

```bash
pm2 status
nginx -t
curl -I https://thetruebread.com/
curl -sS https://thetruebread.com/api/health
```

---

## 4) Known Pitfalls (Read Before Every Deploy)

1. Do **not** use `master` unless explicitly confirmed; current default branch is `main`.
2. If deploying `dist/true-bread/browser/*`, nginx root must be `/var/www/truebread-frontend`.
3. Keep API proxy as `proxy_pass http://127.0.0.1:3000;` under `/api/`.
4. Never empty the frontend webroot (`rm -rf /var/www/truebread-frontend/*`). Admin uploads live only in its `assets/images/articles/`, `assets/files/` and `assets/images/covers/` folders; deploy with the protected `rsync` in section C instead.
   To check the upload setup (rsync keeps uploads, backend can write them, nginx serves them), run
   `sudo bash /var/www/truebread-backend/scripts/check-upload-setup.sh`. It is safe on the live server
   (sandbox in /tmp, dry run, and test files it deletes). For the dry-run part, run it after the frontend
   build in section C and before the rsync.
5. Verify with curls immediately after deploy.
6. If you see `rewrite or internal redirection cycle`, re-check nginx `root` + `try_files` immediately.

---

## 5) Quick One-Command Critical Verification Block

```bash
date
pm2 status
nginx -t
curl -I https://thetruebread.com/
curl -I https://thetruebread.com/index.html
curl -sS https://thetruebread.com/api/health | head -c 300; echo
curl -sS https://thetruebread.com/api/articles/featured | head -c 300; echo
tail -n 30 /var/log/nginx/error.log
```

If this block is clean, production is healthy.
