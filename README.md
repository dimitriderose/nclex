# NCLEX Trainer v5

An AI-powered study tool for the NCLEX-RN nursing licensure exam. Built with Kotlin/Spring Boot, React/TypeScript, and Claude AI.

## What It Does

NCLEX Trainer writes practice questions for the 2026 NCLEX-RN test plan, tracks your practice, and points you at your weak areas.

**Practice**

- **First sign-in**: before the home screen, a new student is asked for their exam date (optional) and daily study time, and then starts on their first questions
- **Today**: the home screen shows how many of today's questions are done, one button to carry on with the study plan, what is due for review and what to read first. The app has five places: Today, Practice (questions, cases, exam, voice), Study (textbooks, guides, plan), Review (with the number due) and Progress, as tabs at the bottom on phones and a bar at the top on laptops
- **Question practice**: multiple choice, select all that apply, dosage calculation and pharmacology across all 8 Client Needs categories. Narrow it to a sub-topic or a clinical judgment step; changing a choice with a question up brings one that matches. A dosage question shows its formula only if you ask, until you answer. Each answer shows whether it was right, a link to the textbook section and why.
- **Next Generation NCLEX (NGN) case studies**: 47 listed topics or one you type yourself. Results point out your weakest clinical judgment step. Twelve built-in cases open at once; writing a new one takes a minute or two
- **Exam simulation**: a timed exam of multiple choice, select all that apply and dosage questions that you can leave and resume. It adapts to your answers and stops on its own after 85 to 150 questions, or runs to a length you choose. Results show how many you got right, overall, by topic and by clinical judgment step
- **Voice assistant**: hands-free practice, and spoken or typed help with the question on screen, your weak topics and what to study today

**Review**

- **Review Queue**: missed and flagged questions, and flashcards made from explanations, come back on a schedule. After a right answer you say how well you knew it; a miss comes back without asking
- **Study plan**: what to work on today and which textbook section to read, based on your answers, your exam date and your daily study time
- **Progress**: how many questions you got right, which topics to work on, and how much you practice by week, session and question type, as plain counts with the detail folded away

**Reference**

- **Study guides**: 14 guides, including drugs, labs, formulas and test strategies
- **Library**: six OpenRN nursing textbooks to read in the app or download, with one search box over all six that forgives typos and opens the section found. After you answer a question, a Read button opens the matching section beside it. The books have little on maternity, newborns and medical-surgical conditions, so some questions have no button

**Everything else**

- **Offline mode**: practice up to 85 saved questions of every type, the built-in case studies and your Review Queue without internet; your answers and grades sync when you reconnect
- **Passkeys**: sign in with a fingerprint, face or device PIN
- **Admin dashboard**: student accounts and stats, viewing the app as a student, reported questions, source content, usage and estimated Claude cost

Claude writes the questions, using the textbooks, FDA drug labels, RxNorm and MedlinePlus text. Before a practice question is used, Claude solves it again without seeing the marked answer, and the question is dropped if the two disagree. Students can report anything that looks wrong. No nurse has reviewed the content, so check it against your textbook or instructor.

## Who It's For

- Nursing students preparing for the NCLEX-RN
- Nursing educators looking for an adaptive practice tool
- International nurses preparing for US licensure

## Tech Stack

| Layer | Technology |
|-------|------------|
| Backend | Kotlin 1.9, Spring Boot 3.3, Java 17, Flyway |
| Database | PostgreSQL 16 |
| Frontend | React 18, TypeScript, Vite, nginx |
| AI | Claude API (Anthropic): Sonnet 5.6, and Haiku 5.5 for flashcards |
| Voice | Kokoro-82M on ONNX Runtime, run by the app (Node 20) |
| Auth | JWT in HTTP-only cookies, passkeys (WebAuthn) |
| Deployment | Docker, Railway |

See the [Technical Design Document](docs/NCLEX_Trainer_v5_TDD.md) for how it fits together.

## Quick Start

### Prerequisites

- Docker and Docker Compose
- [Git LFS](https://git-lfs.com), which holds the Library's textbooks (a large download)
- A Claude API key from [console.anthropic.com](https://console.anthropic.com)

### Run locally

```bash
git lfs install
git clone https://github.com/dimitriderose/nclex.git
cd nclex
cp .env.example .env
# Edit .env: set CLAUDE_API_KEY, JWT_SECRET and the database password
docker compose up --build
```

Open [http://localhost:3000](http://localhost:3000) to start studying.

The Voice assistant speaks in a natural voice made by the `speech` service. Building it downloads the model (about 120 MB), and it uses about 0.7 GB of memory. Without it, Voice uses the device's own voices.

### Make yourself an admin

Create an account in the app, then run this with your email and sign in again:

```bash
docker compose exec postgres psql -U nclex -d nclex \
  -c "UPDATE users SET role = 'ADMIN', token_version = token_version + 1 WHERE email = 'you@example.com';"
```

### Run the tests

```bash
# Backend (Java 17; Docker must be running)
cd backend && ./gradlew test jacocoTestCoverageVerification

# Frontend (Node 20)
cd frontend && npm ci && npm run lint && npm run build && npm run test:coverage

# Speech service (Node 20; no model needed)
cd speech && ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm ci && npm test
```

The backend and frontend need at least 90% coverage to pass in CI.

### Deploy Your Own

See [DEPLOY.md](DEPLOY.md) for step-by-step Railway deployment instructions.

## Project Structure

```
nclex/
├── backend/                 # Kotlin/Spring Boot API
│   └── src/main/
│       ├── kotlin/com/nclex/
│       │   ├── account/ auth/ passkey/      # Accounts, login, passkeys
│       │   ├── question/ ngn/ exam/         # Questions, case studies, exams
│       │   ├── voice/ flashcard/            # Voice assistant, flashcards
│       │   ├── flags/ stats/ studyplan/     # Review Queue, progress, study plan
│       │   ├── reading/ annotations/        # Library positions, highlights, bookmarks
│       │   ├── content/                     # FDA, RxNorm and MedlinePlus text
│       │   ├── admin/ audit/ health/        # Dashboard, audit log, health check
│       │   ├── claude/ email/               # Outside services
│       │   ├── config/ exception/ scheduled/
│       │   └── model/ repository/           # Database entities and queries
│       └── resources/
│           ├── db/migration/                # Flyway migrations
│           └── ngn-cases/                   # Built-in case studies
├── frontend/                # React/TypeScript app, served by nginx
│   └── src/
│       ├── pages/ components/ hooks/ styles/
│       ├── services/        # API calls, offline mode, sync
│       ├── reader/          # Textbook reader
│       ├── data/            # Study guide content
│       └── types/
├── speech/                  # Natural voice service for the Voice assistant
├── docs/                    # Product requirements, technical design, textbooks
├── scripts/                 # Content preparation
├── .github/workflows/       # CI
├── docker-compose.yml
├── railway.toml
├── DEPLOY.md
└── .env.example
```

## Contributing

We welcome contributions from developers, nursing students, and educators. See [CONTRIBUTING.md](CONTRIBUTING.md) to get started.

Want to add a new AI provider (OpenAI, Gemini, etc.)? See [CONTRIBUTING_LLM_PROVIDER.md](CONTRIBUTING_LLM_PROVIDER.md).

## Content Licensing

Educational content (OpenRN, OpenStax references, drug lists) is licensed under CC-BY 4.0. See [CONTENT_LICENSE.md](CONTENT_LICENSE.md).

The application code is licensed under MIT. See [LICENSE](LICENSE).

The speech service uses the Kokoro-82M model and voices and misaki pronunciation (Apache-2.0), ONNX Runtime (MIT) and the LAME encoder (LGPL, run as a separate program). See [speech/THIRD_PARTY_NOTICES.md](speech/THIRD_PARTY_NOTICES.md).

## Security

Found a vulnerability? Please report it responsibly. See [SECURITY.md](SECURITY.md).
