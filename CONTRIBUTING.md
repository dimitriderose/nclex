# Contributing to NCLEX Trainer

Thank you for your interest in contributing! This project benefits from both technical and non-technical contributions.

## For Everyone (No Coding Required)

### Report a Clinical Inaccuracy

If you find a question with incorrect medical information, please open an issue using the **Clinical Inaccuracy** template. Include the question text, what's wrong, and a citation if possible.

### Suggest Drug List Edits

The drugs in scope are in [`docs/NCLEX_Drug_List.md`](docs/NCLEX_Drug_List.md), which the drug guide is made from. The drugs whose FDA and RxNorm text is fetched for questions are in `backend/src/main/resources/content-drugs.json`. If you notice a missing or incorrect drug:

1. Open an issue with the title "Drug list: [drug name]"
2. Describe what's missing or incorrect
3. Include the drug's generic name, brand name, and drug class

To make the change yourself, edit the table, then run `python3 scripts/parse_drug_list.py` and commit both files.

### Report a Bug

Use the **Bug Report** issue template. Include steps to reproduce, what you expected, and what actually happened.

### Suggest a Feature

Use the **Feature Request** issue template. Describe the problem you're trying to solve and your ideal solution.

## For Developers

### Getting Started

```bash
# Fork and clone
git clone https://github.com/YOUR_USERNAME/nclex.git
cd nclex

# Start the dev environment (the README's Quick start explains each step)
cp .env.example .env
# In .env, add your CLAUDE_API_KEY, choose a POSTGRES_PASSWORD, and set JWT_SECRET
# to the output of: openssl rand -base64 48
docker compose up --build
```

The frontend runs at `http://localhost:3000` and the backend at `http://localhost:8080`. A new account has to set up two-factor sign-in first. To skip that while developing, set `TWO_FACTOR_REQUIRED=false` in `.env` before you start the app.

### Project Conventions

**Backend (Kotlin/Spring Boot):**

- Package structure: `com.nclex.<feature>/` (e.g., `com.nclex.exam/`)
- Each feature has its own Controller, Service, and DTOs
- For an error the client should see, throw a subclass of `NclexException`; `GlobalExceptionHandler` turns it into the response
- Log via SLF4J (`LoggerFactory.getLogger(javaClass)`)
- Write audit events through `AuditLogger`. Never put an email address or text a student typed in a log line or audit event ([Logging](docs/NCLEX_Trainer_Logging_Strategy.md))

**Frontend (React/TypeScript):**

- Components in `frontend/src/components/`
- Pages in `frontend/src/pages/`
- API services in `frontend/src/services/`
- Types in `frontend/src/types/`
- CSS alongside components (e.g., `ExamSimulation.css` next to `ExamSimulation.tsx`)

### Submitting a Pull Request

1. Create a feature branch: `git checkout -b feat/your-feature`
2. Make your changes
3. Run the [checks that CI runs](README.md#development), and try the change with `docker compose up --build`
4. If the app behaves differently, update the [requirements](docs/NCLEX_Trainer_PRD.md) and [technical design](docs/NCLEX_Trainer_TDD.md) too, including its diagrams. If it stores, logs or sends something new, update the privacy policy in `frontend/src/pages/PrivacyPage.tsx`
5. Push and open a PR against `main`
6. Describe what you changed and why

Never commit keys, passwords, account numbers, server addresses or anyone's data. This repository is public.

CI skips the backend, frontend or speech checks when the same files already passed in an earlier run. To run them again anyway, re-run the job from the Actions tab.

### Code of Conduct

Please read our [Code of Conduct](CODE_OF_CONDUCT.md) before participating.
