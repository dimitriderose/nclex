# NCLEX Trainer

[![Tests](https://github.com/dimitriderose/nclex/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/dimitriderose/nclex/actions/workflows/test.yml)
[![Code: MIT](https://img.shields.io/badge/code-MIT-blue.svg)](LICENSE)
[![Content: CC BY 4.0, two books noncommercial](https://img.shields.io/badge/content-CC%20BY%204.0%20%2B%202%20NC%20books-blue.svg)](CONTENT_LICENSE.md)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

A free, open source study app for the NCLEX-RN nursing exam. Claude writes the practice questions from nursing textbooks and FDA drug labels, and the app plans what to study next.

This is version 5 (v5), the fifth version of the trainer and the first built as its own website.

![Three phone screens: a practice question, a missed question with the right answer marked, and a textbook search that corrects a typo](docs/images/phone.png)

> [!IMPORTANT]
> This is a study aid, not medical advice. AI writes the questions, and no nurse has reviewed the content. Check anything that matters against your textbook or instructor.

## Contents

- [Features](#features)
- [Quick start](#quick-start)
- [Using the app](#using-the-app)
- [Configuration](#configuration)
- [How it works](#how-it-works)
- [Development](#development)
- [Deployment](#deployment)
- [Documentation](#documentation)
- [Contributing](#contributing)
- [Security](#security)
- [License](#license)

## Features

**Practice**

- **Questions**: multiple choice, select all that apply, dosage calculation and pharmacology, across all eight Client Needs categories. Narrow them to a sub-topic or a clinical judgment step.
- **Next Generation NCLEX case studies**: 12 ready-made cases, and new ones on 47 listed topics or your own.
- **Exam simulation**: a timed, adaptive exam of 85 to 150 questions that you can leave and resume.
- **Voice**: talk it through like a call, or type. Practice questions and go through flashcards hands-free.

**Study and review**

- **Study plan**: what to work on today, based on your answers, exam date and daily study time.
- **Review Queue**: missed questions, flagged questions and flashcards come back on a schedule.
- **Progress**: plain counts of what you got right, and which topics to work on.
- **Textbooks**: eight OpenRN nursing books to read, listen to, search or download. After you answer a question, one tap opens the matching section.
- **Study guides**: 14 guides, including drugs, lab values, formulas and test strategies.

**Everywhere**

- **Offline**: saved questions, ready-made cases and your Review Queue work without a connection and sync later.
- **Passkeys**: sign in with a fingerprint, face or device PIN.
- **Two-factor sign-in**: a passkey, or a code from an authenticator app. Required, unless an admin makes it optional.
- **Your data**: download everything the app holds about you, or delete your account, in Settings. The privacy policy is at `/privacy`.
- **Sign-up approval**: if you choose, new accounts need your private link and then your approval.
- **Admin dashboard**: accounts, reported questions, source content, usage and estimated Claude cost.

![The study plan on a laptop, with today's topics, question counts and a textbook section to read for each](docs/images/study-plan.png)

## Quick start

You need:

- [Docker](https://docs.docker.com/get-docker/) with Docker Compose
- [Git LFS](https://git-lfs.com), which holds the textbooks (a large download)
- A Claude API key from [console.anthropic.com](https://console.anthropic.com). Anthropic charges for its use.

```bash
git lfs install
git clone https://github.com/dimitriderose/nclex.git
cd nclex
cp .env.example .env
```

In `.env`, set `CLAUDE_API_KEY`, `JWT_SECRET` and `POSTGRES_PASSWORD`. Then start the app:

```bash
docker compose up --build
```

Open [http://localhost:3000](http://localhost:3000) and create an account. The app then asks you to set up two-factor sign-in.

Before you put the app on the internet, see [Choosing who can sign up](#choosing-who-can-sign-up).

The first build takes a while. The natural voice adds a download of about 120 MB and uses about 0.7 GB of memory. To go without it, set `SPEECH_URL=` (empty) in `.env`, and Voice uses your device's own voices.

To stop the app, run `docker compose down`. Your data is kept. Until you stop it, the app starts again by itself whenever Docker restarts, such as after an update.

## Using the app

1. **Sign up.** The app is for people aged 18 and over. Set up two-factor sign-in with a passkey or an authenticator app, and keep the recovery codes. Give your exam date, if you have one, and how long you can study each day. Your first questions follow.
2. **Open Today.** It shows how far you are through the day's questions, what is due for review and what to read first.
3. **Answer and read why.** Missed questions go to **Review** by themselves.
4. **Report anything that looks wrong.** An admin can then correct it or take it out.

The question bank starts empty, so the first questions take longer: Claude writes each one, then solves it again to check the answer. Finished questions are saved and shared by everyone using your copy.

### Make yourself an admin

Create an account in the app, then run this with your email and sign in again:

```bash
docker compose exec postgres psql -U nclex -d nclex \
  -c "UPDATE users SET role = 'ADMIN', approved_at = COALESCE(approved_at, now()), token_version = token_version + 1 WHERE email = 'you@example.com';"
```

Next, open **Admin > Content** and refresh the sources. This fetches the drug and health text that questions are written from, and takes about 10 minutes. After that it refreshes nightly.

### Choosing who can sign up

By default anyone who can open the app can create an account. To decide who gets one, set `SIGNUP_APPROVAL_REQUIRED=true` in `.env` and start the app again. From then on nobody can create an account without the sign-up link, the first account included.

1. Read the code from the database, then open your app's address with `/login#signup=` and the code on the end, such as `http://localhost:3000/login#signup=CODE`, and create your account:

   ```bash
   docker compose exec postgres psql -U nclex -d nclex -tAc "SELECT code FROM signup_code;"
   ```

2. Approve it and make yourself an admin with the command under [Make yourself an admin](#make-yourself-an-admin), then sign in.
3. In **Admin > Users**, use **Copy link** under **Sign-up link** and send it to the person.
4. When they have signed up, they appear at the top of the same page. **Approve** lets them sign in. **Decline** deletes the account.

The app sends them nothing, so tell them yourself when you have approved them. If the link gets to someone it shouldn't, **Make a new link** stops the old one. Set `APP_BASE_URL` to the address people open, as the link starts with it.

## Configuration

Settings are environment variables. For Docker Compose they go in `.env`.

| Variable | Required | What it does |
|---|---|---|
| `CLAUDE_API_KEY` | Yes | Writes questions and cases, and answers in Voice |
| `JWT_SECRET` | Yes | Signs logins and encrypts authenticator keys. The app does not start without your own value. Make one with `openssl rand -base64 48`, and keep it: changing it stops authenticator codes |
| `POSTGRES_PASSWORD` | Yes | Database password |
| `APP_BASE_URL` | When not on `localhost:3000` | The exact address people open. Passkeys, emailed links and the sign-up link depend on it |
| `CORS_ORIGINS` | When not on `localhost:3000` | The same address. The backend refuses requests sent from a page at any other |
| `SIGNUP_APPROVAL_REQUIRED` | No | `true`: new accounts need your [sign-up link and approval](#choosing-who-can-sign-up) |
| `TWO_FACTOR_REQUIRED` | No | `false`: two-factor sign-in starts out optional. An admin's choice in **Admin** > **Users** replaces it |
| `RESEND_API_KEY`, or `SMTP_HOST` and the other `SMTP_` settings | No | Sends password reset and account deletion emails |
| `SPEECH_URL` | No | Address of the natural voice service |
| `CLAUDE_MODEL_*` | No | Uses other Claude models |

[`.env.example`](.env.example) describes the rest, and [DEPLOY.md](DEPLOY.md) covers production. The privacy policy covers only the maintainer's own copy, so if you run the app for other people, replace it with yours in `frontend/src/pages/PrivacyPage.tsx`.

## How it works

| Part | Built with |
|---|---|
| Frontend | React 18, TypeScript, Vite, nginx |
| Backend | Kotlin 1.9, Spring Boot 3.3, Java 17 |
| Database | PostgreSQL 16, Flyway |
| AI | Claude Sonnet 5.6, and Haiku 5.5 for flashcards |
| Voice | Kokoro-82M on ONNX Runtime, Node 20 |

```mermaid
flowchart LR
  B[Browser] --> F["nginx: the app and textbooks"]
  F -->|"/api"| A[Spring Boot backend]
  A --> D[(PostgreSQL)]
  A --> S[Speech service]
  A --> C[Claude]
  A --> G[openFDA, RxNorm, MedlinePlus]
```

The browser talks only to nginx, which serves the app and passes API calls to the backend. The backend holds the Claude key and gives Claude passages from the textbooks, FDA labels, RxNorm and MedlinePlus to write from. Before a practice question is used, Claude solves it without seeing the marked answer, and the question is dropped if the two disagree.

The [Technical Design Document](docs/NCLEX_Trainer_TDD.md) has the full diagrams and the details.

```
nclex/
├── backend/     Kotlin and Spring Boot API, database migrations, built-in cases
├── frontend/    React app and its nginx configuration
├── speech/      Natural voice service
├── deploy/      Running it on an AWS server: setup, updates, backups
├── infra/       Terraform for that server
├── docs/        Requirements, technical design, textbooks
└── scripts/     Content preparation
```

## Development

Run the checks that CI runs:

```bash
# Backend (Java 17; Docker must be running)
cd backend && ./gradlew test jacocoTestCoverageVerification

# Frontend (Node 20)
cd frontend && npm ci && npm run lint && npm run build && npm run test:coverage

# Speech service (Node 20)
cd speech && ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm ci && npm test
```

Run each from the top folder. The backend and frontend must keep at least 90% test coverage. CI also builds the speech image and has it say a sentence. After a merge to `main`, GitHub Actions publishes new images, which a server set up with `deploy/aws` installs by itself.

## Deployment

[deploy/aws](deploy/aws/README.md) has step-by-step instructions for one server on Amazon Web Services, and [DEPLOY.md](DEPLOY.md) for Railway. The containers run anywhere that runs Docker. Run only one copy of the backend, because rate limits and half-finished sign-ins are held in memory.

## Documentation

| Document | What it covers |
|---|---|
| [Product requirements](docs/NCLEX_Trainer_PRD.md) | What the app should do, what is built and what isn't |
| [Technical design and architecture](docs/NCLEX_Trainer_TDD.md) | How the app works |
| [Deployment](DEPLOY.md) | Running it for other people |
| [AWS server](deploy/aws/README.md) | Setting up, backing up and updating one Amazon Lightsail server |
| [Testing](docs/NCLEX_Trainer_Test_Strategy.md) | What is tested, how, and what isn't |
| [Error handling](docs/NCLEX_Trainer_Error_Handling_Strategy.md) | How errors are answered, shown and retried |
| [Logging](docs/NCLEX_Trainer_Logging_Strategy.md) | Log formats, audit events and what is never logged |
| [Personas](docs/NCLEX_Trainer_Personas.md) | Who it is for |
| [Drug list](docs/NCLEX_Drug_List.md) | The drugs in scope, and how the list is used |
| [Launch guide](docs/NCLEX_Trainer_Launch_Guide.md) | Telling people about the project |

## Contributing

Developers, nursing students and educators are all welcome, and much of the help needed is not code. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to start.

- Found a clinical mistake? [Report it](https://github.com/dimitriderose/nclex/issues/new?template=clinical_inaccuracy.md) with a source if you can.
- Found a bug or have an idea? [Open an issue](https://github.com/dimitriderose/nclex/issues/new/choose).
- Want another AI provider? See [CONTRIBUTING_LLM_PROVIDER.md](CONTRIBUTING_LLM_PROVIDER.md).

Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## Security

Please report vulnerabilities privately, as [SECURITY.md](SECURITY.md) describes, not in a public issue.

## License

- **Code:** [MIT](LICENSE)
- **Educational content:** CC BY 4.0, with FDA, RxNorm and MedlinePlus text in the public domain, except the two books below. The textbooks are by [Open RN](https://wtcs.pressbooks.pub/). See [CONTENT_LICENSE.md](CONTENT_LICENSE.md).
- **Noncommercial books:** Nursing Pharmacology 3e and Nursing Advanced Skills 2e are [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). The MIT and CC BY licenses do not cover them, their text in `chapters.jsonl.gz` or material adapted from them. Anyone using this project commercially must remove them.
- **Speech service:** its model and libraries have their own open source licenses. See [THIRD_PARTY_NOTICES.md](speech/THIRD_PARTY_NOTICES.md).

NCLEX-RN is a trademark of the National Council of State Boards of Nursing (NCSBN), which has no connection with this project.
