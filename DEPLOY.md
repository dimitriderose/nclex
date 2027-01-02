# Deploying NCLEX Trainer

| Where | Guide |
|---|---|
| One server on Amazon Web Services, with nightly backups and automatic updates. The maintainer's own copy runs this way | [deploy/aws/README.md](deploy/aws/README.md) |
| Railway | Below. No copy is known to run there, so expect to adjust some steps |
| Your own computer | [Local Development](#local-development-docker-compose) |

The Docker setup works anywhere that runs containers. Whichever you choose, run only one copy of the backend, and decide [who can sign up](README.md#choosing-who-can-sign-up) before other people can reach it.

## Quick Start (Railway)

### 1. Create a Railway project

Sign up at [railway.app](https://railway.app) and create a new project.

### 2. Add a PostgreSQL database

Click **"New" > "Database" > "PostgreSQL"**. Railway will auto-provision the database and inject connection environment variables.

### 3. Deploy the backend

Click **"New" > "GitHub Repo"** and select your fork of this repo.

Configure the service:

- **Root Directory:** `backend`
- **Build Command:** (leave empty; Dockerfile handles it)
- **Dockerfile Path:** `backend/Dockerfile`

Add these environment variables in the Railway dashboard:

| Variable | Value | Notes |
|----------|-------|-------|
| `JWT_SECRET` | (random 48+ char string) | Generate with `openssl rand -base64 48`. The backend does not start without it, or with the example value. Changing it later stops codes from authenticator apps |
| `CLAUDE_API_KEY` | `sk-ant-...` | From [console.anthropic.com](https://console.anthropic.com) |
| `SPRING_DATASOURCE_URL` | `jdbc:postgresql://${{Postgres.PGHOST}}:${{Postgres.PGPORT}}/${{Postgres.PGDATABASE}}` | Spring needs this `jdbc:` form, not Railway's own `DATABASE_URL` |
| `SPRING_DATASOURCE_USERNAME` | `${{Postgres.PGUSER}}` | |
| `SPRING_DATASOURCE_PASSWORD` | `${{Postgres.PGPASSWORD}}` | |
| `SPRING_PROFILES_ACTIVE` | `prod` | |
| `PORT` | `8080` | Railway uses this |
| `APP_BASE_URL` | `https://your-frontend-domain` | The exact public address of the frontend, used for links in emails, the sign-up link and passkeys (see below) |
| `CORS_ORIGINS` | `https://your-frontend-domain` | The same address. The backend refuses requests sent from a page at any other |
| `SIGNUP_APPROVAL_REQUIRED` | `true` | (optional) New accounts need your private link, then your approval. See [Choosing who can sign up](README.md#choosing-who-can-sign-up) |
| `TWO_FACTOR_REQUIRED` | `false` | (optional) Two-factor sign-in starts out optional. Without this it is required. An admin can switch it later |
| `RESEND_API_KEY` | `re_...` | Sends email through [Resend](https://resend.com); wins over SMTP |
| `EMAIL_FROM` | `no-reply@your-domain` | Sender address. Required with Resend; with SMTP it defaults to `SMTP_USER` if that is an email address |
| `SMTP_HOST` | `smtp.example.com` | Used when `RESEND_API_KEY` is not set |
| `SMTP_PORT` | `587` | STARTTLS; `465` uses implicit TLS |
| `SMTP_USER` / `SMTP_PASSWORD` | your SMTP login | |
| `ADMIN_EMAIL` | (optional) | Alerted if an account deletion fails |

**Email:** Railway only allows outbound SMTP on the Pro plan and above, so use Resend on Free, Trial and Hobby. With no provider configured the app still runs, but no password reset or deletion emails are sent. Before turning email on, add the provider to "Who receives it" in the privacy policy (`frontend/src/pages/PrivacyPage.tsx`), because it receives students' email addresses.

**Privacy policy:** the one in the app names its maintainer and covers only the maintainer's own copy. If you run the app for other people, replace it with yours in `frontend/src/pages/PrivacyPage.tsx`.

**Passkeys:** they are tied to `APP_BASE_URL`, so it must be exactly the address students see in their browser (scheme, host and port), or adding and using passkeys fails. Changing the domain stops all existing passkeys from working; students then sign in with email and password, plus a code from their authenticator app or a recovery code, and add new ones. Before the change, ask anyone who has only a passkey to set up an authenticator app in Settings. Browsers only offer passkeys over HTTPS, except on `localhost`.

Optionally, choose which Claude models are used. Leave these unset to get the defaults:

| Variable | Used for | Default |
|----------|----------|---------|
| `CLAUDE_MODEL_SONNET` | Shared default for questions, NGN case studies and voice | `claude-sonnet-5-6` |
| `CLAUDE_MODEL_HAIKU` | Shared default for flashcards | `claude-haiku-5-5` |
| `CLAUDE_MODEL` | Shared default for chat | `claude-sonnet-5-6` |
| `CLAUDE_MODEL_QUESTIONS` | Question generation and validation | `CLAUDE_MODEL_SONNET` |
| `CLAUDE_MODEL_NGN` | NGN case studies and safety check | `CLAUDE_MODEL_SONNET` |
| `CLAUDE_MODEL_FLASHCARDS` | Flashcards | `CLAUDE_MODEL_HAIKU` |
| `CLAUDE_MODEL_VOICE` | Voice assistant | `CLAUDE_MODEL_SONNET` |
| `CLAUDE_MODEL_CHAT` | Chat | `CLAUDE_MODEL` |

Any `CLAUDE_MODEL*` value already set on Railway overrides these defaults. `claude-sonnet-4-20250514` was retired on 2026-06-15, so remove or update variables that still name it.

**Source content:** the backend fetches drug labels, drug classes and health topics nightly at 02:30 from `api.fda.gov`, `rxnav.nlm.nih.gov` and `wsearch.nlm.nih.gov` (free, no key). Set `CACHE_REFRESH_CRON` to change when, or to `-` to stop it. After the first deploy, an admin should press **Refresh All Sources** on the Admin page's Content tab, to fill it straight away and replace anything stored before. A full refresh covers 273 drugs, takes roughly 10 minutes and uses about 300 of openFDA's 1,000 free requests a day.

### 4. Deploy the frontend

Add another service from the same GitHub repo:

- **Root Directory:** `frontend`
- **Dockerfile Path:** `frontend/Dockerfile`

The frontend's nginx passes `/api/` requests to `http://backend:8080`, the address Docker Compose gives the backend. On Railway, change every `proxy_pass` in your fork's `frontend/nginx.conf` to the backend's private address, such as `http://backend.railway.internal:8080`.

**Textbooks:** the image build downloads the library books listed in `frontend/books.sha256` from GitHub and verifies each one, failing if any is missing or wrong. An uncached build uses about 1 GB of the repository owner's GitHub LFS bandwidth. It also unpacks the books' sections, which makes the image about 500 MB larger. Set these as service variables if needed:

| Variable | Effect |
|----------|--------|
| `SKIP_BOOKS` | `1` builds without the books, for when the download is unavailable. The library then can't open or download them, and Read buttons lead to a "not available" note |
| `BOOKS_BASE_URL` | Where to download from: the folder holding `epubs/` and `pdfs/`. Defaults to `docs/books` on this repo's `main`, so change it for a fork with different books |

### 5. Add the natural voice (optional)

Without this service the app works, and Voice speaks with each device's own voices.

Add another service from the same GitHub repo:

- **Root Directory:** `speech`
- **Dockerfile Path:** `speech/Dockerfile`
- **Config file path:** `/speech/railway.toml`, so the service doesn't use the backend's health check
- **Variable:** `PORT` = `8090`
- No public domain: only the backend talks to it

Then set `SPEECH_URL` = `http://speech.railway.internal:8090` on the backend, using the service's private hostname.

It needs about 0.7 GB of memory (up to about 0.9 GB while busy), and makes speech a few times faster than real time on 2 to 4 CPU cores. With about one core, long sentences take more than the 4 seconds the app waits, so the device voice says them. It says one thing at a time, so many students listening at once make each other wait. `SPEECH_THREADS` sets how many threads it uses (default: the CPU count, at most 4). The image build downloads the model from the [kokoro-onnx releases](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0) and verifies it; `MODEL_BASE_URL` downloads it from elsewhere. The service turns off the Microsoft telemetry that ONNX Runtime otherwise sends by default.

### 6. Set up a custom domain (optional)

In Railway, go to your frontend service > **Settings > Networking > Custom Domain** and add your domain.

### 7. Make yourself an admin

Create your account in the app, then run the SQL under [Make yourself an admin](README.md#make-yourself-an-admin) against the Railway database. With `SIGNUP_APPROVAL_REQUIRED` on, read the sign-up code from the `signup_code` table first.

## Client IP Addresses

Per-IP rate limits (login, register, forgot password, cancel deletion) and the audit log use the `X-Real-IP` header that the frontend's nginx sends, falling back to the connecting address. On Railway nginx takes the address from the edge; elsewhere it uses the address that connected to it. Behind another proxy elsewhere, set `TRUSTED_PROXIES` to that proxy's address as nginx sees it (often the Docker gateway when the proxy runs on the host), or users will share its address and its limits.

Make the backend reachable only through the frontend or Railway's edge, since anyone who connects to it directly can set the header. On Railway, keep nginx pointed at the backend's private address: going through its public domain would replace the header with the frontend's own address. Railway staff say the edge takes the visitor address from Cloudflare's header when the connection comes from Cloudflare's IPv4 ranges. A CDN other than Cloudflare in front may make users share its address, so check the audit log addresses after adding one.

## Local Development (Docker Compose)

```bash
# 1. Copy environment file
cp .env.example .env
# In .env, set CLAUDE_API_KEY, JWT_SECRET and POSTGRES_PASSWORD

# 2. Start everything
docker compose up --build

# 3. Access the app
# Frontend: http://localhost:3000
# Backend:  http://localhost:8080
# Database: localhost:5432
# The speech service is reachable only from the backend
```

To stop: `docker compose down`. Until then, every service starts again when Docker does (`restart: unless-stopped`).

To reset the database: `docker compose down -v` (removes the volume)

## Health Check

The backend exposes a health endpoint:

```bash
curl http://localhost:8080/api/health
```

Returns `200` when healthy, `503` when degraded (e.g., database down).

## Environment Variables Reference

See `.env.example` for all available variables with descriptions.

## Troubleshooting

**Backend won't start:** Check that `JWT_SECRET` is set to your own value of at least 32 characters, and that `SPRING_DATASOURCE_URL` points to a running PostgreSQL instance and the credentials are correct.

**Frontend shows blank page:** Make sure the backend is running and the nginx `proxy_pass` can reach it.

**Claude API errors:** Verify your `CLAUDE_API_KEY` is valid and has sufficient credits, and that no `CLAUDE_MODEL*` variable names a retired model (`claude-sonnet-4-20250514` was retired on 2026-06-15; a set variable overrides the default).

**Database migrations fail:** Flyway runs automatically on startup. Check the backend logs for migration errors. You can manually run migrations by connecting to the database and checking the `flyway_schema_history` table.
