# NCLEX Trainer: Test Strategy

**Version:** 2.1
**Date:** January 2027
**Status:** Describes the tests as they are, checked against `main` at commit a8285a5 (pull request 120)

This says what is tested, how, and what isn't. Version 1.2 (March 2026) was a plan written before the app was built, and it listed suites that were never written. It is still in git history:

```bash
git show e36cc43:docs/NCLEX_Trainer_Test_Strategy.md
```

---

## 1. Overview

| Part | Tools | Where | Gate |
|---|---|---|---|
| Backend | JUnit 5, MockK, AssertJ, Spring Boot Test, Testcontainers with PostgreSQL 16 | `backend/src/test` | 90% of instructions (JaCoCo) |
| Frontend | Vitest, React Testing Library, jsdom, MSW | `frontend/src/__tests__` | 90% of lines, branches, functions and statements |
| Frontend code | ESLint, TypeScript | `frontend/` | No errors |
| Speech service | Node's own test runner | `speech/test` | All pass, and the built image says a sentence |
| Terraform for the AWS server | `terraform test`, without an AWS account | `infra/*/tests`, `infra/envs/*/tests` | None: run by hand |

No test calls Claude, a government service or an email provider. They are replaced by mocks or a small local server.

## 2. Running them

| Part | Command |
|---|---|
| Backend | `cd backend && ./gradlew test jacocoTestCoverageVerification` |
| One backend class | `cd backend && ./gradlew test --tests '*AuditLoggerTest'` |
| Frontend | `cd frontend && npm ci && npm run lint && npm run build && npm run test:coverage` |
| One frontend file | `cd frontend && npx vitest run src/__tests__/services/sync-queue.test.ts` |
| Speech | `cd speech && ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm ci && npm test` |
| Terraform | `terraform init -backend=false && terraform test`, in `infra/bootstrap` and in `infra/envs/production` |

The backend needs Java 17 and a running Docker, for PostgreSQL. The others need Node 20, the version CI uses. If backend tests fail to compile on test names with unusual characters, set `LC_ALL=C.UTF-8` before Gradle starts.

`npm run build` is also the type check, and covers the test files. It can change `frontend/tsconfig.tsbuildinfo`, which should not be committed with other work.

## 3. Continuous integration

`.github/workflows/test.yml` runs three jobs, **Backend**, **Frontend** and **Speech service**, on every pull request and on `main`.

- A job is skipped when the same files have already passed in the last 30 days (`.github/scripts/already-passed.sh`). Running it again by hand always runs it.
- If a test starts to read files outside its own folder, add that path to the job's `already-passed.sh` line. Otherwise a change there can be skipped. The frontend job already lists the built-in case studies, and the backend job `deploy/aws/nclex.sh`.
- The frontend image does not type-check, so a deployment should wait for these checks. `publish.yml` does: it publishes only what passed on `main`.

## 4. Backend tests

| Kind | What it covers | How |
|---|---|---|
| Unit | Rules in one class: marking, study plan, rate limits, question checks, textbook search | MockK stands in for everything else |
| Persistence | Queries, locks and constraints | `@DataJpaTest` on real PostgreSQL |
| Migration | That a migration changes existing rows as intended | Runs the migrations up to the one before, adds rows, then runs it |
| Integration | Whole requests through the real security rules | `@SpringBootTest` on real PostgreSQL |

- PostgreSQL is real because the schema uses features an in-memory database lacks, such as JSON columns and text search.
- Passkeys are tested with `SoftwareAuthenticator`, which makes real signatures. `FakeContentSources` answers as openFDA, RxNorm, MedlinePlus and Claude do.
- Time comes from a clock that the test sets, where a rule depends on it.

## 5. Frontend tests

| Folder | What it covers |
|---|---|
| `services/` | Sessions, the sync queue, offline questions, review dates, scoring, the service worker |
| `hooks/` | Reader, voice, connection and leaving rules |
| `components/`, `pages/` | Screens as a student uses them, found by role and label |
| `data/` | The study guides, and that the book list matches the files in `docs/books` |
| `reader/` | Opening and cleaning EPUB files |
| `coverage-gaps/` | Extra cases for code the other tests miss |

API calls are answered by MSW (`src/test/mocks`) or by mocking the service. jsdom has no layout, sound, microphone or passkeys, so those are replaced by stand-ins.

## 6. What must always be tested

A mistake in these could teach unsafe care, lose work or expose someone's data.

| Area | Rule | Tests |
|---|---|---|
| Question answers | A question whose answer Claude can't confirm is not served | `AnswerCheckerTest`, `QuestionBankServiceTest` |
| Reported questions | A pulled question reaches nobody | `ReportedQuestionIntegrationTest` |
| Marking | Exam and practice follow their own rules, and no dose more than 5% off is right | `AnswerGradingTest`, `question-service.test.ts` |
| Voice | The answer is never given before the student answers | `VoiceAssistantControllerTest`, `VoiceReplyTest` |
| Textbook links | Every sub-topic and health topic has an entry, and nothing is offered for what the books lack | `TextbookServiceTest` |
| Topic weights | They match the 2026 test plan and add up to 1 | `ReadinessScoreServiceTest` |
| Two-factor sign-in | A password alone opens nothing, no code works twice, and the server's reset command does what Admin's does | `TwoFactorIntegrationTest`, `TotpTest`, `TwoFactorSwitchTest`, `SecondStep.test.tsx` |
| Sign-up approval | No account without the link, and none usable before approval | `SignUpApprovalIntegrationTest`, `SignUpLinkPage.test.tsx` |
| Sessions | Renewal, sign-out and two students on one browser | `SessionRenewalIntegrationTest`, `session.test.ts`, `user-study-data.test.ts` |
| Offline work | It is sent once, in order, to the right account | `sync-queue.test.ts` |
| Privacy | Deletion, expiry and the data download. No addresses in logs | `PrivacyIntegrationTest`, `PrivacyCleanupMigrationTest` |
| Viewing as a student | Nothing can be changed | `AdminAccountIntegrationTest`, `session-view.test.ts` |
| Starting up | No start with a missing or example `JWT_SECRET` | `JwtSecretTest` |

## 7. Adding tests

- Fix a bug with a test that fails without the fix.
- A migration that changes existing rows needs a migration test.
- A new sub-topic needs an entry in `textbook/topics.json`; a test fails without it.
- Find elements by role and label, as a screen reader would, not by class.
- Don't compare two readings of the current time. Set the clock.
- Don't skip a failing test to get a green check.

## 8. Not tested

There are no suites for these:

- **End to end.** No test drives a browser against the real backend.
- **Accessibility.** No automated check. Many frontend tests do look for roles and labels.
- **Load and speed.** The targets in section 3 of the [PRD](NCLEX_Trainer_PRD.md#3-goals) have not been timed.
- **Security scans.** Only the rules tested above.

These need a person, before a release that touches them:

| What | Why |
|---|---|
| A question, a case and a Voice answer with a real Claude key | Tests use made-up replies |
| Voice on a real phone and laptop | Browsers' speech recognition and sound can't be imitated |
| Setting up two-factor sign-in with a real authenticator app, on a computer and on the phone itself | Tests make the codes themselves |
| Passkeys on a phone, a laptop and in a password manager | Each behaves differently |
| Offline mode on a phone | The service worker is tested only in imitation |
| Opening a library book in the built image | Tests check the list and checksums, not the image |
| Updating, backing up and restoring the AWS server | No test runs these scripts, apart from the SQL of the two-factor reset |

No test can show that a question is clinically right. Claude's check and the report button are the safeguards, and no nurse has reviewed the content.

## 9. Version history

| Version | Date | Changes |
|---|---|---|
| 1.0 to 1.2 | March 2026 | The plan written before the app was built. See git history |
| 2.0 | January 2027 | Rewritten to describe the tests that exist |
| 2.1 | January 2027 | Checked against pull request 120: two-factor sign-in, sign-up approval and the AWS server |
