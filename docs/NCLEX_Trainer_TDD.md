# NCLEX Trainer: Technical Design Document

**Version:** 5.8
**Date:** January 2027
**Status:** Describes the app as built, checked against `main` at commit a8285a5 (pull request 120)

---

## About this document

This is the architecture and technical design of NCLEX Trainer as the code stands today. There is no separate architecture document. Versions 1.0 to 4.2 (March 2026) were a specification written before the app was built, and much of it was built differently or not at all. That text has been replaced. It is still in git history:

```bash
git show 4dde752:docs/NCLEX_Trainer_v5_TDD.md
```

| To find out about | Read |
|---|---|
| The parts and how they connect | [2. Architecture](#2-architecture) |
| How a question is made | [6. Question generation](#6-question-generation) |
| What works without a connection | [9.8 Offline mode](#98-offline-mode) |
| Voice and reading aloud | [10. Voice assistant](#10-voice-assistant), [11. Library and reader](#11-library-and-reader) |
| Tables, sign-in, limits, jobs and the API | [12. Backend](#12-backend) |
| Security | [12.4 Login and sessions](#124-login-and-sessions), [12.5 Rate limits](#125-rate-limits), [12.7 Errors and security headers](#127-errors-and-security-headers), [12.8 Audit logging](#128-audit-logging) |
| Running it | [12.10 Deployment and settings](#1210-deployment-and-settings) |

[Section 14](#14-original-design-compared-with-the-app) lists the main differences. Section numbers that the code and other documents refer to have been kept, so some numbers are skipped.

Change this document in the same pull request as the code it describes. What the product should do, and why, is in the [PRD](NCLEX_Trainer_PRD.md). How to set it up and use it is in the [README](../README.md).

---

## 1. Overview

| Part | What it is |
|---|---|
| Frontend | React 18, TypeScript and Vite single-page app, served by nginx |
| Backend | Kotlin 1.9 and Spring Boot 3.3 on Java 17 |
| Database | PostgreSQL 16, schema managed by Flyway |
| AI | Anthropic Claude, called directly over HTTPS by the backend |
| Source content | openFDA, RxNorm and MedlinePlus text, refreshed nightly into the database |
| Textbooks | Eight OpenRN books as EPUB and PDF, served by the frontend container |
| Login | Email and password with a second step, or a passkey; JWT in an HttpOnly cookie |
| Speech | Listening: the browser's Web Speech API. Speaking: Kokoro-82M in an optional service of its own, or the device's voices |
| Email | Optional: Resend or SMTP |

The browser never talks to Claude or to the government APIs. API keys stay on the backend.

### Main design choices and trade-offs

| Choice | Why | What it costs |
|---|---|---|
| One backend instance, with limits and half-finished sign-ins in memory | No cache server to run, for a small number of students | It can't be scaled out, and a restart clears them (section 2) |
| Questions shared in a bank | Most are served at once, without a Claude call | Everything that reaches a prompt must be free of what students type (section 4.3) |
| Every new question solved a second time | Catches wrong marked answers | About three Claude calls for each, and it doesn't check the wording of the explanation (section 6.2) |
| Session in `SameSite=Strict` cookies | Scripts can't read it, and other sites can't use it, so no CSRF tokens are needed | The app and API must share one origin, so nginx passes `/api/` on (section 12.4) |
| Offline answers marked in the browser and sent later | Study goes on without a connection | The browser holds the answers, so this is for practice only, never exams (section 9.8) |
| Speech in an optional container of its own | The app runs without it, and running the model in the browser was too slow | About 0.7 GB more memory, and it says one thing at a time (section 10) |
| One server with Docker Compose | Cheap, and the same containers as on a developer's computer | A short outage at each update, and no second server if it fails (section 12.10.1) |

## 2. Architecture

```mermaid
flowchart LR
  subgraph Browser
    SPA[React app]
    LS[(localStorage and IndexedDB)]
    SW[Service worker]
  end
  subgraph FE [Frontend container]
    NG["nginx: app files, books, /api proxy"]
  end
  subgraph BE [Backend container]
    API[Spring Boot API]
    JOBS[Scheduled jobs]
    BOOKS[Textbook text, in memory]
  end
  subgraph SP [Speech container, optional]
    TTS[Kokoro-82M service]
  end
  DB[(PostgreSQL)]
  CL[Claude API]
  GOV[openFDA, RxNorm, MedlinePlus]
  MAIL[Resend or SMTP]

  SPA --- LS
  SPA --- SW
  SW --> NG
  NG -->|"/api"| API
  API --- BOOKS
  API --> TTS
  BE --> DB
  BE --> CL
  BE --> MAIL
  JOBS --> GOV
```

The arrows from the backend container are used by both the API and the scheduled jobs. Only the jobs fetch government text.

nginx and the backend are separate containers. nginx serves the built app and the books, and passes `/api/` to the backend, so the browser sees one origin. On the AWS server Caddy stands in front of nginx for HTTPS ([section 12.10.1](#12101-on-aws)). The speech service is a third, reached only by the backend, which starts and runs without it.

| Container | Built from | Job |
|---|---|---|
| Frontend | `frontend/` (nginx) | The app, the books, the `/api/` proxy |
| Backend | `backend/` (Spring Boot) | The API and scheduled jobs |
| Speech | `speech/` (Node 20, Kokoro-82M on ONNX Runtime) | Says Voice's text as MP3 |
| Database | `postgres:16-alpine` | Data |
| Caddy, on the AWS server only | `caddy:2-alpine` | HTTPS certificates, and the only open ports |

**One backend instance only.** Rate limits, passkey challenges and half-finished sign-ins are held in memory. Running two instances would give each student two sets of limits and make some passkey sign-ins fail.

### How a practice question reaches the student

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as Backend
  participant D as PostgreSQL
  participant C as Claude
  B->>A: Ask for saved questions
  A->>D: Checked questions this student hasn't answered
  D-->>A: Some, or none
  A-->>B: Saved questions
  opt Too few were saved
    B->>A: Ask for one more
    alt Pharmacology
      A->>D: Which drug has the fewest saved questions?
      A->>D: That drug's government text
    else Any other topic or type
      A->>D: Government text on the topic
    end
    Note over A: Adds textbook passages held in memory
    A->>C: Write a question from this text
    C-->>A: Question
    par
      A->>C: Check the clinical judgment step
    and
      A->>C: Solve it, without the marked answer
    end
    A->>D: Save it if the answers agree
    A-->>B: New question
  end
  B->>A: Student's answer
  A->>D: Store the attempt and update progress
```

Section 6 has the rules and limits.

### Screens

| Route | Screen |
|---|---|
| `/` | Today: the daily goal, the next part of the study plan, reviews due and what to read. With `?topic=`, `subtopic=` or `step=` it is practice: `/?topic=&subtopic=&step=&count=` |
| `/practice` | Practice, with its filters |
| `/plan` | Study plan |
| `/ngn` | Next Generation NCLEX case studies |
| `/review` | Review Queue: missed questions, flagged questions and flashcards |
| `/progress` | Progress |
| `/voice` | Voice assistant |
| `/exam` | Exam simulation, results and past exams |
| `/library` | Textbook library and reader |
| `/guides`, `/guides/:guideId` | Study guides |
| `/settings` | Profile, password, two-factor sign-in, passkeys, study preferences, data download, account deletion, link to the privacy policy, links to the GitHub issue forms (`services/feedback-links.ts`, also used by the error screen) |
| `/admin` | Admin dashboard (admins only) |
| `/admin/view/:userId` | The app as one student sees it, read-only (admins only) |
| `/login`, `/forgot-password`, `/reset-password`, `/cancel-deletion` | Signed-out pages |
| `/privacy` | Privacy policy. Open signed in or out, with a temporary password and without the server: `App` renders it ahead of its loading and login checks |

The policy's text is in `PrivacyPage.tsx`. A change to what the app stores, logs or sends to other companies must update that page, and its "Last updated" date, in the same change.

**Announcing a change.** Fill in `PRIVACY_CHANGE` in `frontend/src/data/privacy-change.ts`: `announcedOn`, `effectiveOn` (both yyyy-mm-dd, at least 30 days apart), and the notice's text `before` and `after` that day. Update the policy page in the same change. Set it back to `null` to stop the pop-up. It is `null` today.

- **Pop-up** (`PrivacyNotice.tsx`): once per student per `effectiveOn`, to accounts created before `announcedOn`, until the constant is cleared. Moving `effectiveOn` shows it again. It waits while an exam or case study is under way (and on that page afterwards), on `/exam`, over the welcome questions (`useNoticeWait`), over another dialog, during content setup, and while an online app has not had its saved login confirmed. It is never shown signed out, on `/privacy`, the passkey offer or the new-password page, or to an admin viewing as a student.
- **Settings and the policy page** mention the change until 30 days after `effectiveOn`.
- **Closing** it, by any of its links too, is saved in the browser under the student's own key and sent to `PUT /api/account/privacy-notice`. If that fails, it is sent again at a later open.

## 3. Data kept in the browser

| Store | What it holds |
|---|---|
| localStorage, shared | The 14 bundled study modules (`nclex:` prefix), `db:meta`, reader preferences, Voice's choices (section 10), the offline question bank and the saved case studies |
| localStorage, per student | Sync queue, review schedule, when an offline refill last failed, saved Review Queue (only the latest student's is kept), chosen reading voice, the privacy change notice closed here. Keys come from `studyKey()` and end in the user's id |
| localStorage, saved login | `nclex:saved_login`: who was signed in, for 7 days, so the app can open offline. It holds no password or token |
| IndexedDB `nclex-textbooks` | Store for extracted textbook chapters (section 4.1). Nothing reads it yet |
| Service worker cache `nclex-v1` | The app's own files |

PostgreSQL is the record for everything a student does. The browser copies are caches or queues waiting to be sent.

## 4. Content

### 4.1 Extracted textbook text (`BUNDLED_CONTENT`)

`scripts/extract_content.py` can turn textbooks into one JSON file, `bundled-content.json`. This is its shape:

```json
{
  "openrn": {
    "<book key>": {
      "title": "", "source": "", "source_url": "", "ncbi_url": "",
      "chapters": [{ "title": "", "text": "" }],
      "chapter_count": 0, "total_chars": 0
    }
  },
  "openstax": { "ngn": {} }
}
```

The app tries to download this file in the background after first login, checks it against `VITE_BUNDLED_CONTENT_SHA256`, and stores the chapters in IndexedDB. **The file is not in the repository or the frontend image, and no screen or prompt uses the text.** Without it the app carries on normally. The Library (section 11) uses the EPUB files, and questions and Voice use the text in section 4.4.

### 4.2 Bundled study modules

Fourteen TypeScript modules ship with the frontend: drugs (304 entries), drug suffixes, labs, formulas, strategies, delegation, communication, diagnostics, health equity, development, infection control, herbals, IV fluids and vaccines. The Study Guides pages read them directly. `scripts/parse_drug_list.py` generates the drug module from `NCLEX_Drug_List.md`.

### 4.3 Government sources

`ContentCacheRefreshService` is the only writer of the `content_cache` table.

| Source | Host | Subjects | Kept for |
|---|---|---|---|
| `fda_labels` | `api.fda.gov` | The drugs in `content-drugs.json` | 90 days |
| `rxnorm` | `rxnav.nlm.nih.gov` | The same drugs, less those marked `noClass` | 180 days |
| `medlineplus` | `wsearch.nlm.nih.gov` | 50 health topics | 30 days |

- The job runs nightly at 02:30 and refetches anything within 7 days of expiring. An admin can start it from the Content tab.
- `ContentCatalogue` lists the subjects. Keys are `source:subject`, for example `fda_labels:warfarin`. Prompts and Voice name an entry readably, such as "FDA label: warfarin", and a key that Claude still copies into a question's source line is rewritten that way (`ContentCatalogue.tidySource`).
- Up to three random subjects that fit the category go into a question prompt. A pharmacology question usually gets one drug instead (section 6.2). Voice uses the subjects named in what the student asked.
- Students can only read this content through the API. Nothing they send is written to it, because the text reaches prompts for the shared question bank.

### 4.4 Textbook sections

The backend carries the text of the 1,030 numbered sections and scenarios of the eight Library books, in `textbook/chapters.jsonl.gz`. `docs/books/extract-text.py` makes that file from the EPUBs; run it again when a book changes. The text is kept in memory (about 20 MB), so it needs no database or refresh.

`TextbookService` finds the section for a question:

1. If the question's source line names a section, such as "OpenRN Nursing Pharmacology 3e, 6.7 Cardiac Glycosides", that one comes first. A source line from a replaced edition (Pharmacology 1st ed., Advanced Skills 1st ed.) finds the same section by its title, or by the old-to-new title list in `TextbookService.kt`. One with no counterpart finds nothing here.
2. A known sub-topic, health topic or case study topic uses the hand-made map in `textbook/topics.json`. An empty list there means the books don't cover it, and nothing is offered. A new sub-topic needs an entry; a test checks this.
3. Anything else is a text search (BM25). It returns nothing unless enough of the words are found. A section whose whole title is in the text ranks higher, and a section about mothers, babies or children ranks lower unless the text is about them.

The same service supplies the passages for question and case study prompts (section 6) and for Voice (section 10). Only this bundled text is quoted, because generated questions go into the shared bank.

The Library's search box (`GET /api/textbook/search?q=`, 2 to 100 characters) is looser than the search above. It returns up to 20 sections that have every word typed, in the title, chapter or text, with a plain-text snippet. The last word may be half typed (from three letters), and sections with the words in their title come first. Among otherwise equal sections, maternal and child ones come after the rest unless the query is about them. It indexes every word separately (about 10 MB), on the first search, and makes no Claude call. When nothing is found, a word of five letters or more that the books lack is searched for by its closest spelling in them (`Spelling.kt`), and the page says so with both spellings. There is no correction when two different words are as close, for a real term named in `content-drugs.json` or `textbook/not-typos.txt` or a form of one, or when such a term that the books lack is as close as their closest word.

## 5. App startup

1. The app asks `/api/auth/me` who is signed in. If there is no answer within 5 seconds, or the device is offline, it opens with the saved login and checks again every 30 seconds.
2. On a new device, the study modules are written to localStorage.
3. The textbook text download (section 4.1) is tried in the background.
4. Anything left in the sync queue is sent.

## 6. Question generation

Question types are multiple choice (`mc`), select all that apply (`sata`), dosage calculation (`dosage`) and `pharmacology`. Topics are the eight NCLEX-RN Client Needs categories, or "any topic". A student can narrow practice to a sub-topic or to one of the six clinical judgment (NCJMM) steps.

### 6.1 Bank first

Generated questions are saved in `generated_questions` and shared by all students. `QuestionBankService` handles a request in this order:

1. Take up to 70% of the questions from the bank, least served first. Only questions that passed the answer check, have not been pulled by an admin, and have not been attempted by this student can be used.
2. Ask Claude for the rest.
3. If generation fails or time runs short, return what there is.

A batch request with `savedOnly` stops after the first step. It returns only bank questions, up to the number asked for, with no 70% limit and no Claude call, so it may return none. In a mixed request, a type with too few is not made up from the others.

A request has 110 seconds in total, just under nginx's 120-second limit, and at most 20 questions. A SHA-256 hash of topic, type and question text stops the same question being saved twice. No database transaction is held open during a Claude call.

The server accepts only sub-topic names it already knows, because the name goes into a prompt whose result is shared.

### 6.2 Making one question

1. **Write.** Claude gets the topic, type, difficulty and source text, and returns JSON. The source text is up to three stored government texts (section 4.3) and up to two textbook passages (section 4.4) on the same subjects. A `sata` question also gets a practice scenario from the book, and a `dosage` question a worked calculation method.
   For a pharmacology question the server chooses the drug, and only that drug's stored text goes in. It takes the drug with the fewest saved questions, random among ties (`DrugRotation`). Picks whose question was rejected also count until the server restarts. This applies with or without a sub-topic, but not to `dosage`, where Claude chooses a drug that suits a calculation. Only drugs with stored text can be chosen. The saved question records its drug.
2. **Check the structure.** For example, one right answer for `mc`.
3. **Check the content**, with two calls in parallel: one confirms the clinical judgment step, and one (`AnswerChecker`) solves the question without being shown the marked answer.
4. **Save** it if the solved answer agrees with the marked one. Otherwise it is recorded as `QUESTION_REJECTED` and one replacement is tried.

So one new question normally takes three Claude calls. The check covers the answer, not the wording of the rationale.

`BankAnswerCheckJob` runs the same answer check on older bank questions that never had one.

### 6.3 Question shape

`id`, `type`, `stem`, `options[{id, text, isCorrect}]`, `rationale`, `ncjmmStep`, `ncjmmValidated`, `topic`, `subtopic`, `difficulty`, `source`, `sourceKey`, `partialCredit`, `calculation{formula, correctAnswer, unit, tolerance}`, `createdAt`. `sourceKey` is always the topic and is not shown.

### 6.4 On the practice screen

The browser keeps five questions ready and asks for more when two are left. It first asks for saved questions, which arrive at once. Any still missing, by type in mixed practice, are then requested one at a time, at most two together, and each can be used as soon as it arrives. A student who asks while one is on its way waits for that one. With a sub-topic or step chosen, only saved questions are fetched until the student asks for a question. Wrong answers go into the Review Queue automatically. Every question card can be flagged, reported, turned into a flashcard once answered, or answered by voice.

## 7. NGN case studies

### 7.1 Generation and fallback

The page lists the built-in cases first (`GET /api/ngn/built-in`), which open at once: the saved copy shows while a fresh list is fetched. Below them students can have a new case written, choosing one of 47 listed topics or typing their own. Claude writes a patient case and its questions, from up to two textbook passages when the books cover the topic, and a second call reviews the case for safety. A failed review only sets `safetyValidated` to false; it does not withhold the case.

If generation fails:

1. A built-in case is served when one matches the topic. There are 12: two in code (heart failure, diabetic ketoacidosis) and ten JSON files in `backend/src/main/resources/ngn-cases/`.
2. Otherwise the student sees an error naming the topics that are ready.

Topics that are not suitable for a nursing case are refused with a 400. Built-in cases were checked against published sources, not by a nurse. An admin can pull and restore them. Generated cases are not stored.

### 7.2 Scoring

`ngn-scoring.ts` scores in the browser with partial credit, and leaves out any question it cannot validate. `markNGNQuestion` marks every choice as picked, wrong or missed and the score is the sum of those marks, so what `CaseResults` shows always agrees with the points. The answers themselves are not saved. Results are saved in `ngn_results`, one row per question. For built-in cases only the first attempt counts.

The results name the clinical judgment step with the lowest share of points and link to practice on that step. Ties are all named. Nothing is named if fewer than two steps were scored or all came out level.

### 7.3 Screen layout

At 640px and narrower, a sticky switch shows either the patient chart or the question; the first question opens on the chart and later ones on the question. Wider screens show both. Both stay mounted and CSS hides one, so picks and the chart tab survive switching. On phones, bow-tie actions and matrix rows are cards, and Submit sticks to the bottom. A trend or highlight table too wide for the screen says it can be swiped. While questions are being answered `<html>` has the class `case-in-progress`, for anything that should step out of the way. A case that failed its safety review shows a warning; one that passed carries no badge, because the review is not a nurse's.

## 8. Student progress

Scores that depend on answers are computed on the server, never accepted from the browser.

| Class | Job |
|---|---|
| `StudentAnswersLoader` | Combines practice answers (`user_stats.history`), exam answers (`question_attempts`) and case results (`ngn_results`) without counting any twice |
| `ReadinessUpdater` | Recomputes topic, NCJMM and readiness scores from those answers and saves them in `user_stats` |

Any change to `user_stats` must load the row with `findByUserIdForUpdate`, because saving rewrites the whole row.

`GET /api/progress` feeds the Progress page: questions answered and right, streak, topics, NCJMM steps, daily activity, exam date, question types and number of sessions. Students see plain counts, never percentages, and the topics to work on. A bar is coloured only from 10 answers. Everything after the topic list starts folded. The readiness score (section 9.6) is not shown to them.

Practice answers record their question type; ones saved before that was added are counted without a type. Pharmacology questions count as multiple choice. A break of more than 30 minutes between answers starts a new session. The page compares this week, from Sunday to today, with the same days of last week.

### 8.1 Study plan

The plan is computed on each request. Only the exam date and the daily minutes (15, 30, 60 or 90) are stored.

- Each topic is judged on its last 50 answers. Under 10 answers it is "explore"; under 60% "priority"; under 80% "reinforce"; otherwise "review".
- Within a level, topics rank by exam weight times the share of answers missed.
- Time becomes questions at 1.5 minutes each, handed out in blocks of five across two to four topics.
- The plan also names weak sub-topics and the weakest NCJMM step, with links straight into practice.
- Each topic has a textbook section to read: one on its weakest sub-topic that the books cover, or an introduction to the topic.

Today (`TodayPage`) shows the exam countdown, the daily goal, the plan's first item with a button into practice, its textbook section, and the number of items due in the Review Queue. It reads them through `useTodaySummary`, whose count includes answers still in the sync queue. The reviews due are counted from the saved Review copy when the server can't be reached (not while an admin views a student).

At first sign-in `TodayPage` shows `WelcomePage` instead: an exam date (optional, today or later) and the daily study time, saved as the study preferences, then practice on the new plan's first item (Today if there is none). "Skip for now" goes to Today. It is shown only when the first plan load succeeds with `examStatus` `NOT_SET`, `firstAnsweredOn` null and no answers today, the browser is online, no admin is viewing the student, and this student has not answered or skipped it in this browser (`nclex:welcomed`, removed with their other study data when the account is deleted). A student who starts on the NGN cases sees it on first opening Today.

Opened from the plan (with a topic and a count), practice folds its filters behind "Change topic", asks for the first question itself and shows the plan's progress. On phones the navigation is hidden while such a question is on screen.

### 8.2 Navigation

`NavBar` has five places: Today, Practice (`/practice`, `/ngn`, `/exam`, `/voice`), Study (`/library`, `/guides`, `/plan`), Review and Progress. Below 900px they are tabs along the bottom. The Practice and Study pages share a title and a row of pills (`PlaceHeader`), hidden while a question, chapter or guide is open. Settings, Admin and Log out are in the account menu. "Offline" shows only without a connection.

Review carries the number of questions and flashcards due (`useDueCount`). It is worked out from the saved Review copy and unsent changes, and again when either changes, so it needs no requests of its own.

During an exam or a case study (`usePlaceHold`) the bar is the logo, the name of what is under way, and Leave. The logo, Leave and the browser's Back ask first. The app uses `BrowserRouter`, which cannot block navigation, so `useLeaveGuard` adds a second history entry and catches the `popstate` before the router. Reload and closing the tab are not asked about, and signing out or an expired session is never held up.

While a question from Practice is open the filters are hidden, behind "‹ Questions". Changing a practice filter while a planned question is shown or loading, or after a failure, fetches a matching one by itself after half a second, without scrolling.

## 9. Features

### 9.4 Admin dashboard

| Tab | What it does |
|---|---|
| Users | Accounts waiting for approval (approve, or decline, which deletes) and the sign-up link (section 12.4.2). Whether two-factor sign-in is required (section 12.4.3). Search by email, with role, readiness and created dates under Filters. A row opens a panel beside the list: edit email and exam date, see one student's stats, view the app as a student, set a temporary password, change role, deactivate and reactivate, permanently delete (which removes their audit rows too), delete passkeys |
| Reports | A card per question report, showing the question with its marked answer. Filter, mark as read or dismiss; pull, correct or restore bank questions; pull or restore built-in cases |
| Audit log | Filter events by type, student and date, and export CSV |
| Content | See what is stored and refresh it; how much students use each library book |
| KPIs | Active students, signups, retention, streaks, readiness bands, answers, weak topics, reports, Claude calls and estimated cost. Refreshes every minute |

A report cannot be marked fixed while the question it names is still being served. Deactivating sets only `deletion_requested_at`: the person cannot sign in, and the account is not deleted. Admins cannot change their own role. Every change of role or access, deleting passkeys, pulling a question and dismissing a report asks first.

**Viewing as a student** shows the student's real Practice, Study Plan and Progress pages inside the Admin page. It is read-only, ends after 15 minutes, and works three times a day per admin and student. The student is not told at the time, but the audit log records it, and their data download (section 12.9) lists it as an administrator's action, without saying who. Those pages must load their data through `apiFetch`, and the GET endpoints behind them must not write.

**A temporary password** is shown to the admin once. It signs the student out everywhere, and they must choose their own password before they can use the app. Passkeys keep working.

**KPI definitions.** Retention is the share of new accounts active again on a later day within a week. It counts accounts registered between 7 days ago and the audit log's retention period (90 days), because an older account's first week has been deleted. Case completion covers the built-in cases only. The cost is an estimate from recorded tokens (section 12.3), not a bill. Which books a student has downloaded is unknown, because downloads are stored only in their browser.

The first admin is made with SQL (see the [README](../README.md#make-yourself-an-admin)).

### 9.5 Review Queue, flags and flashcards

| Kind | Schedule |
|---|---|
| Missed questions and flashcards | SM-2: 1 day, 6 days, then multiplied by an ease factor (never below 1.3) |
| "Confused" flag | 1, 3 and 7 days |
| "Guessed" flag | 3, 7 and 7 days |
| "Review" flag | 7, 7 and 7 days |

Three passes clear a flagged question. A miss or a lucky guess starts again at the first step, or after 3 days if that is sooner.

After a right answer the student picks "Guessed", "Hard" or "Knew it" (on a flashcard, "Didn't know" for the first), saved as SM-2 quality 2, 3 or 5. A wrong or partly right answer is not graded: it is saved as 2 as soon as it is submitted, so leaving before "Next" keeps it. A next review is due from local midnight of its day. "Next" ignores taps for half a second, so a double tap on "Submit" doesn't skip the explanation. Only the schedule is stored, not the quality. Everything is stored in `flagged_questions`. The browser computes the next date and saves it with `PATCH /api/flags/{id}/review`. The server ignores a grade older than the one it has, so one given offline and sent late can't undo a newer one from another device. It locks the flag while comparing, so that a grade and the change to it, arriving together, can't overwrite each other out of order.

Hands-free can change the last grade until the next answer is submitted, or the next card's answer is shown (section 10). The change is worked out from the schedule as it stood before the first grade (`services/graded-review.ts`) and saved as an ordinary, newer review, so the item is not graded twice; a grade still queued is replaced. For a miss the server had yet to hear of, the queued grade names the ones it replaces (`replaces`), which are left out when the schedule is worked out again.

The flag of a missed question keeps its own copy of it, with the clinical judgment step, sub-topic and source where it has them. V38 added these to older flags.

The number due (on the Review tab and Today) is counted from the copy of the flags saved on the device, with unsent changes laid over it. A miss in Practice counts, and can be reviewed, before the server has it: its queued attempt carries the question, under a stand-in id that is swapped for the server's flag when a grade or removal is sent. If that flag already has a schedule, the grade is worked out again from it.

Claude writes flashcards from a question's rationale. A student gets at most one card per rationale. When an admin withdraws a rationale, its cards are hidden.

### 9.6 Readiness score

The score is still computed for the Admin page.

| Part | Weight | How |
|---|---|---|
| Topic accuracy | 50% | Weighted by topic (`NCLEX_WEIGHTS`). A topic with under 10 answers is blended with 50% |
| NCJMM steps | 20% | Weighted accuracy across the six steps |
| Volume | 15% | Logarithmic, full at 50 questions |
| Recency | 15% | Falls to zero over 14 days without practice |

It stays at 0, meaning "no score yet", until the student has answered 50 questions across three categories. It has never been compared with real NCLEX results, so it must not be presented as a chance of passing.

### 9.7 Exam simulation

- 85 to 150 questions, up to 5 hours. These limits are constants in `ExamSimulationService`. The `EXAM_*` settings in `application.yml` are not read.
- The student picks a length: adaptive, or exactly 85, 100, 125 or 150 questions. It is stored in `exam_sessions.question_count`, null for adaptive. The server accepts any number from 85 to 150.
- Questions are multiple choice (`mc`), select all that apply (`sata`, about 3 in 10) and, under pharmacology only, dosage calculations (1 in 5). NGN case studies are not part of the exam.
- `gradeAnswer` marks each question right or wrong on the server, and `answerCredit` gives its credit from 0 to 1. For select all that apply this is right picks minus wrong picks, never below 0, divided by the number of right answers; any other type is 0 or 1. Practice works it out the same way in `select-all.ts`. "Right" means full credit everywhere, and only that makes the next question harder. Each answer's credit is in `question_history`; `correct_count` stays the number of fully right answers, and `ExamSession.score` adds the parts. During the exam only `correct_count` is sent, so that parts don't show early. A dose may be off by the question's tolerance, but never by more than 5%.
- Topics are picked by weight (`TOPIC_DISTRIBUTION`) and the student's weaker areas. The weights are `NCLEX_WEIGHTS` in `ReadinessScoreService`, which the study plan also uses. They are the target percentages of the 2026 test plan, in force through March 31, 2029; the [PRD](NCLEX_Trainer_PRD.md#8-not-built-and-not-yet-proven) lists them. Difficulty moves up after a right answer and down after a wrong one.
- After 85 questions an adaptive exam ends once the 95% confidence interval of the ability estimate is clear of the pass line. It also ends at 150 questions. An exam of a set length runs to that length. Either ends when time runs out.
- The estimate ignores question difficulty on purpose, because the easy, medium and hard labels have not been measured against real answers.
- An exam can be resumed; its clock keeps running meanwhile. Starting another ends the first.
- Results show how many were right out of the number asked, a count for each of the eight topics (including any the exam did not reach), a count for each clinical judgment step, and the time taken. No pass prediction is shown, stored or logged; the confidence interval only decides when an adaptive exam ends.
- Missed questions go into the Review Queue when the exam ends, however it ends, so that the Review count doesn't show during the exam which answers were wrong. One that ran out of time ends when it is next opened or another is started. Voice is off during an exam, and so is Listen on a textbook section (section 11).

### 9.8 Offline mode

#### 9.8.1 What works offline

| Works | Needs a connection |
|---|---|
| Practice from the saved bank, built-in case studies, Review Queue with flashcards, study guides, opening the app with a saved login | New questions and case studies, exams, Voice, making flashcards, books not already open |

#### 9.8.2 Connectivity

`services/connection.ts` holds one of three states: online, offline (no internet) or server-down (the server isn't answering).

- The browser's `offline` and `online` events decide offline. An `online` event counts as online at once, and the server is then checked quietly.
- A request with no answer (a network error, the service worker's stand-in, a 502 or 504) starts a check of `GET /api/health`. A second failed check about 2 seconds later means server-down.
- While down, it checks again after 5, 10, 20 and 40 seconds, then every 60, only while the page is visible, and at once when it becomes visible or a request succeeds. Nothing is polled while online.
- On the return to online, what is waiting is sent first, then screens that couldn't load do so again. An exam sends a pressed Next or End Exam once more if the student is still where they were.

The top bar shows "Offline" or "Can't connect", and "Answers saved" for a moment after waiting answers have gone. Screens that need the server say once why they can't be used; Settings turns off the controls that need it.

#### 9.8.3 Offline bank

Up to 85 questions, plus every built-in case study that has not been pulled, in localStorage. Students who share a browser share them.

| Questions | Topics |
|---|---|
| 20 multiple choice | The student's three weakest topics with at least 10 answers, or all eight |
| 20 select all that apply | All eight |
| 15 pharmacology | Pharmacological Therapies |
| 15 dosage calculation | Pharmacological Therapies |
| 15 multiple choice | All eight |

Signal may be lost before the tab is ever hidden, so 5 seconds after the app opens (or a sign-in, or reconnecting) a signed-in student's bank that is empty or under half full is given saved questions only, with no Claude calls, and the case studies are saved. This happens once per student each time the app is opened, not while an admin views a student; a run that failed or was interrupted is tried again at the next sign-in or reconnection. It leaves the bank due and sets no wait, and it and the refill below never run at once.

`offline-saved.ts` tells Today how much is saved and whether a save is running. It counts only questions and cases the student can answer, and is hidden while an admin views a student.

When the tab is hidden, a signed-in student's bank is refilled in groups of five if it is missing, under half full or more than 24 hours old. An admin viewing a student does not refill it. Each group is saved as it arrives, and old questions stay until the refill is done. When the server refuses a group, the refill moves on to the next row of the table, and a second refusal in a row ends it. A row also ends once all its topics have given nothing new. Old questions are kept for any type that came up short. If the bank is still due afterwards, that student's next refill waits an hour. A lost connection or a change of student stops the refill without that wait. Most questions come from the shared bank; writing new ones stops when 20 of the student's hourly Claude calls are left (section 12.5). The case studies come from `GET /api/ngn/built-in`, which calls no AI.

The Review Queue is saved at sign-in, when the tab is hidden, after a sync, and after a missed or flagged question. The copy holds the items due soonest, up to about 1 MB. A question missed while offline is in the queue at once (section 9.5).

#### 9.8.4 Serving questions offline

Practice takes questions from the bank that match the chosen topic, sub-topic and step. It prefers the chosen type, and says so when it has to show another. The case study page lists the saved cases. Answers are graded in the browser from the saved question and queued.

#### 9.8.5 Sync queue

Changes made offline wait in `nclex:sync_queue`: stats, history, attempts, flags, review grades, removals from review, reports and case results. When the connection returns, the app first confirms that the same student is signed in, then sends them in order. An item is dropped after the server refuses it three times, or at once for something the server does not have. No connection, a timeout, an expired login, a 403, a rate limit (429) and any server error (500 and above) do not count as refusals: the item waits for the next sync, however often that happens. Any other error counts. Attempts and history entries carry the time they were answered, so a repeat is not saved twice.

#### 9.8.6 Service worker

`sw.js` goes to the network first and falls back to its cached copy of the app. It leaves the books uncached because of their size, and answers `/api/` with a 503 when a request can't get through, saying "You're offline." or that the server can't be reached.

## 10. Voice assistant

Speech recognition runs in the browser, and speech output by default on the app's own server (below). `POST /api/voice/ask` sends the transcript, and the current question if there is one, to Claude. Voice is available on the Voice page and on practice and review questions, and flashcards on Review can be done by ear; neither is available in case studies or exams.

**The screens.**

- The Voice page has a "Voice settings" button, the "Practice hands-free" card, four starter questions that ask at once, the conversation, and one bar that holds the text box and every control (`voice/VoiceBar.tsx`). With the textbook open on a wide screen, the conversation moves to the left of it. Once a conversation starts, the starters go.
- A student can type wherever Voice appears, with or without speech recognition or a microphone. Typed and tapped questions go the same way as spoken ones, commands included, and replies are spoken. Typing never opens the mic outside a conversation.
- On practice and review questions, a "Voice" button above the question opens a panel with the same bar: a sheet at the bottom on narrow screens, and beside the question on wide ones (in the question's column while the textbook is open). Its header has a "Hands-free" button.
- Voice settings (a sheet on phones, a dialog elsewhere) holds the voice, each with "Try it" (which does not choose it), the answer length and "Pause before sending" (Normal, 2 seconds; Longer, 6).
- The card names the next unfinished topic of today's plan and its number of questions, and "Start today's plan" starts hands-free on it. With no plan, or a finished one, the button says "Start practicing" and takes any topic. "Choose a topic" opens Practice, where a "Start hands-free" button takes the topic chosen; changing the topic alone starts nothing, so that the list can be moved through with a keyboard. The tap on any of the three turns audio on.
- Until the mic has first been opened on the device, the privacy note sits right above the box on the Voice page.
- Kept in localStorage for the device: `voice-auto-send` (on unless `off`), `voice-pause` (`normal` or `longer`), `voice-answer-length`, and `voice-talked`, which ends the first-time line.

**The conversation.** "Start talking" starts it and the X ends it: mic off, speech off, a reply on its way dropped, unsent words kept in the box. The X also shows while a typed question is answered outside a conversation. `voice/useVoiceMic.ts` holds the mic and the words not yet sent; `voice/send-rules.ts` holds the waits and the status wording.

- **Sending.** With "Send when I stop talking" ticked, words send after the pause chosen, or 6 seconds if they end on an unfinished word (and, or, but, because, the, a, an, of, between, with, to, um, uh). Commands always take 2. The arrow sends at once, as does Enter in the box or with nothing focused and no dialog open. If the last result is still interim, up to 1 second is allowed for the final one.
- **Thinking.** The mic stays on, on a new recognition so that the words sent cannot come back. The request is left to finish, and its reply is held while words heard since it was sent are unsent. When they are sent, the held reply (or the request) is dropped and they are joined to the question, whose bubble is replaced; the history holds only the joined question. If they vanish (revised to nothing, or cleared), the reply is delivered as usual. If the conversation ends or a result arrives first, it is shown without being spoken, and hands-free does not show it under the result. Text typed or already in the box never holds a reply. A command is run instead. Each joined question is a second call to `/api/voice/ask`, so it counts again towards the hourly limit (12.5), even if the first reply was never shown.
- **Speaking.** The mic is off, and tapping it stops the speech. Afterwards it opens again by itself, unless the student turned it off. A mic they turned off stays off after a typed send too; one that touching the box closed comes back after the reply.
- **Fixing words.** Focusing or tapping the text box closes the mic before any typing. Nothing then sends by itself until the mic is tapped and new words are heard.
- **The browser closing the mic.** It is reopened: before any words until the quiet time ends, after words always, adding the new words to the old. After an error, or three recognitions running that end within a second, the mic stays off and nothing sends by itself.
- **Quiet.** Outside hands-free, 30 seconds with no words ends the conversation, without a sound. With words that do not send by themselves, 30 seconds without new ones turns the mic off and keeps them.
- **Hidden tab.** The mic closes and the words stay, except in hands-free.
- **Beside a question.** After a spoken "yes" the result is read aloud, then Voice listens. A tapped submit is not read. The next question keeps the conversation and is not read aloud.

**Talking to interrupt** (`services/talk-to-interrupt.ts`). **It has not been tried with a real microphone.** It runs only when all of these hold: desktop Chromium 135 or later (by `navigator.userAgentData`), a natural voice is speaking (through the Web Audio context), a conversation is on with the mic not turned off, the mic permission is already granted (`navigator.permissions`; this never prompts), and `getUserMedia` gives a track that reports echo cancellation on (`all` is asked for, then `true` if `all` is not understood; a refusal is not retried). Recognition then runs on that track. Words that Voice is saying are ignored; two or more of the student's own, or a whole command, stop the speech and begin the next question. A command that Voice's text also holds counts only if it picks an answer (which is read back, never submitted) and is not in the sentence being read or the one before (on Review, a grade while one is wanted and "change that" count the same way); "yes", "submit" and the like never count then. Otherwise, hearing three of Voice's words in a row (or nothing but its words, two or more) counts as an echo and turns this off until the page is reloaded. A command alone never does, and one that was ignored is not counted with what the student says next. Any failure leaves tapping the mic. The tracks are stopped when the speech ends.

**Keeping the answer hidden.** Until the student has answered, the backend refuses requests for the answer and blocks any reply that states it. The browser does not send the answer to the backend until it has been submitted. A student can say "I give up"; the question then counts as missed and is explained.

**Hands-free.** A conversation for practice without looking or touching. The app reads the question, listens, repeats the chosen answer for confirmation, reads the result and moves on. It always sends by itself. It beeps after 15 seconds of silence and stops listening 15 seconds later. "Wait" with nothing said gives a minute; with words heard, it keeps them and allows 10 seconds after the tap or the last new word. With the mic turned off, "Wait" leaves it off. Turning hands-free on turns the mic on.

With a question, hands-free covers the screen: the question and its options, a sound wave, whether Voice is listening, speaking, thinking or waiting, what was heard or asked, round "Repeat", mic and "Wait" buttons, and "Exit". The mic button says "Mic is on", "Mic is off" or "Stop" (while Voice speaks); a mic turned off stays off. "Repeat" drops words not yet sent, and "Exit" returns to the question with the mic off. Tapping an option (or typing a dose) chooses it on the card; "Submit answer" sends it. A dose formula stays behind "Show formula" until the answer is in. An option tapped while a reply is on its way is asked about after the reply. The right answer and the explanation show only after submission, and what was said before it is cleared from the screen. The textbook link comes only then too, since a section's title can give the answer away; opening it stops the speech and the mic, and closing it takes them up again. The card stays behind hands-free, and Voice acts on the card.

**The screen stays on** during hands-free (`hooks/useWakeLock.ts`, the Screen Wake Lock API), asked for again when the page becomes visible, or when the system takes it back with the page in view. Where it is missing or refused, a warning shows on the first question.

**Today's plan.** Once the plan's count for a topic is reached, Voice says "That's 10. Next in your plan is Management of Care, 8 questions. Say next to go on." and "next" moves to it. With the plan finished, or if the plan can't be loaded, it says so and "next" brings another question. The next topic is looked up one answer early, allowing for that answer in the count and in whether the day's goal is met.

**Grades on Review.** After a right answer Voice asks "Guessed, Hard or Knew it?", takes the grade spoken ("new it" counts as "knew it") or tapped, reads it back (the first time adding "Say change that if I got it wrong.") and reads the next question. A question gets an answer from Claude, followed by "So, Guessed, Hard or Knew it?". A stray phrase of up to four words gets "I didn't catch that." and saves nothing. A miss is never graded; it offers "Next".

**Changing a grade.** Until the next answer is submitted, a green bar shows the grade and when the item comes back, with "Change", and "change that" does the same. The graded question is shown while the student picks again, and the current one is then read from the top. After the last question Voice reads the grade back, listens once more and closes after 12 quiet seconds (a minute after "Wait"). Grades, "change that" and commands are understood in the browser and are never sent to Claude. The words, grade buttons, bar and saving are separate (`voice/grades.ts`, `voice/GradeControls.tsx`, `services/graded-review.ts`) so that flashcards can use them.

**Flashcards by ear** (`voice/FlashcardVoice.tsx`, `voice/FlashcardHandsFree.tsx`). "Hands-free" on the Flashcards review covers the screen with the card. It is its own component rather than part of `VoiceAssistant`, which is built round a question and a conversation with Claude; it uses the same mic (`useVoiceMic`), speech, wake lock, grade buttons, Saved bar and `graded-review`.

- Voice says "Flashcard 1 of 5.", reads the front and waits. "Show answer", by tap or said (also at the end of a longer attempt), shows and reads the back and the textbook link. The back is not requested as speech before that, and an attempt is not judged, kept or sent.
- The grade is "Didn't know", "Hard" or "Knew it", tapped or said. Only the whole of what was said is taken ("new it" is "knew it"; "didn't know it" and "don't know" are "Didn't know"; "no" or "know" alone is nothing). It is read back, and the next card follows. The first card and answer add what to say, and the first grade how to change it.
- "Change that" or the bar's "Change" works until the next card's answer is shown. After the last card it listens once more, closes after 12 quiet seconds (a minute after "wait") and leaves "Review done".
- Nothing goes to Claude. Also understood: "repeat" and "wait". Anything else gets "I didn't catch that."; before the answer is shown, that waits for 6 quiet seconds, so that thinking aloud is not cut off.
- After a minute with nothing said it beeps, and 15 seconds later turns the mic off. A mic that is off, from that or a tap, stays off across cards until tapped; speech carries on and everything works by tap. There is no "Wait" button and no talking to interrupt.
- "Show answer" and the grade buttons take each other's place, so they ignore taps for half a second, as Review's "Next" does.
- The natural voices are asked for as the flashcards come into sight.
- A card's markdown is dropped before it is spoken (`voice/spoken-text.ts`); the speech service says abbreviations and symbols.
- Until the mic has first been opened on the device, a short privacy note sits under the button. It does not mention Claude, as nothing is sent to it.
- During an exam the button is disabled with "Off during your exam." The app asks `/api/exam/current` as the flashcards come into sight, at the tap and when the page or its window is looked at again, closing hands-free if one has started. Only the app enforces this: no request is made that the server could refuse. If the server can't be asked within 3 seconds, as offline, hands-free starts.

**The student's progress.** Each request to Claude carries counts from the student's own answers: right of total per category, topics and clinical judgment steps to work on, today's misses, open flags, days to the exam and today's study plan. The counts and the "to work on" rule are the Progress page's. No readiness score is sent, and Claude is told not to predict a pass. If the counts can't be loaded, Voice answers without them.

**Struggling.** A student is treated as finding a topic hard after three or more misses in it today that make up at least 40% of the day's answers in it, two or more "Confused" flags in it, or under half right of at least four answers. Before the question is answered this only makes the hints more direct. It never reveals the answer. Afterwards the explanation goes step by step.

**Sources and suggestions.** Voice's prompt carries numbered sources: the stored government text, then up to two passages from the OpenRN textbooks, labeled with book and section. Asked what the textbook says, Claude quotes it briefly and names both, or says no passage covers it. Before a question is answered, it gives only general background and does not quote a passage that settles the question.

- Before a question is answered, content and textbooks are searched only with the student's own words, never the stem, options, topic or sub-topic. Once it is answered, the search adds the stem, and one textbook passage is chosen for the question, using its topic and sub-topic, and one for the student's words. The sub-topic is sent only with the submitted answer.
- Words that name no subject, such as "what are its side effects" or "what am I weak on", are not searched in the textbooks. When the message names no stored drug or topic, the one named in the previous message is searched along with it.
- When no question is waiting, Claude is also given the titles of a chapter for each of the student's three weakest topics, chosen by today's plan's focus area where there is one.

Claude ends a reply with tags such as `[[source:S1]]`, `[[read:C1]]` or `[[video:SimpleNursing|heart failure]]`. `VoiceReply.kt` removes them, keeps only sources, chapters, channels and categories it offered or knows, and builds every link itself: practice on a category, a textbook chapter, or a YouTube search. A chapter opens beside the conversation. Suggestions are never sent or shown while a question is unanswered.

**Answer length.** Short (2-3 sentences) or Full (5-8), remembered in the browser. With Full, an unanswered question gets background on the topic only.

**Off topic.** Claude decides, and answers with a fixed sentence.

**Natural voice.** Voice speaks by default with Kokoro-82M, run by the speech service (`speech/`), so the text goes to this app's own server only. It is free and open source (no GPL code is bundled; see `speech/THIRD_PARTY_NOTICES.md`). Running it in the browser was too slow (0.7 times real time on one thread) and a 92 MB download. The service turns off the Microsoft telemetry that ONNX Runtime otherwise sends by default.

- Voice settings lists Natural voices first (Heart, the default, then Bella, Emma and Michael: Heart and Bella are American women, Emma a British woman, Michael an American man). "Voices on this device" opens the browser's voices, those on the device and then online ones; it is open already when one of them is chosen or there are no natural voices. A student who picks a browser voice keeps it, and no natural voice is used offline.
- Emma is given British pronunciations, which the service loads just after it is ready (about 70 MB). The corrections for drug names are kept in both alphabets.
- The browser sends a sentence at a time (at most 130 characters) to `POST /api/voice/speak`, gets the next one while one plays, and plays them through the Web Audio context that a tap has turned on.
- If a sentence is not ready 4 seconds after it is wanted (the start, or the end of the one before), or any sentence fails, the rest is said by a device voice, never an online one the student did not pick. The device voice is then used for a minute, unless the student changes or tries the voice, or the device has none it may use.
- If nothing may say it (the browser has no voice, or only online ones the student did not pick), Voice shows "Voice can't speak right now. The text is on screen." until something is said again. Hands-free carries on.
- On iOS 16.4 or later, the page declares playback while the natural voice speaks, so that the silent switch does not mute it, and play-and-record while the mic is open.
- The first tap on Voice also unlocks the device voice, which some phones otherwise refuse later.
- The service rewrites units, symbols and abbreviations into words (`normalize.mjs`). A spaced dash between numbers is "minus" in a calculation and "to" in a range, and a symbol with no words is dropped. It then turns them into phonemes with misaki-js, corrects some drug names, runs the model and encodes 48 kbps mono MP3 with `lame`. It makes one piece of speech at a time, turns requests away when 8 are waiting, drops those whose caller has gone or whose deadline (`X-Deadline-Ms`, the milliseconds the caller will wait) has passed before they could start, and logs no text.
- A request with `reading: true`, which marks textbook text (section 11), is refused with a 409 while an exam is in progress, and doesn't count towards the hourly limit. Voice's own speech and voice previews are sent without it. The endpoint can't tell the two kinds of text apart, so the mark is the app's word.
- The backend allows 500 characters in a request, waits 6 seconds (sending the service a deadline of 5) and answers with `Cache-Control: no-store`. `GET /api/voice/voices` lists the voices, each with a short description, or none when the service is off (`SPEECH_URL` blank) or not answering.

**Device voices.** The browser's English voices are ranked by name. Where a device voice is wanted, the app uses the best one that runs on the device. Some voices run online and send the text they read to the browser's maker (such as Google or Microsoft). Voice's replies can include the student's own progress, so the app names an online voice only when the student has picked it, and then says where the text goes. When the browser lists English voices but none runs on the device, Voice still speaks, with the browser's default voice (so hands-free keeps working), and lists the voices in settings, even a single one, with the notice "This browser's voice may send what Voice says to its maker." While the browser lists no voices, it speaks with its default and shows nothing. The choice is remembered in the browser for each student, and the book reader, which uses only the browser's voices, starts with the same voice if it is one of them. If an online voice fails, the rest is read by one on the device, where there is one.

## 11. Library and reader

- Eight OpenRN books: Fundamentals 2e, Skills 2e, Pharmacology 3e, Mental Health and Community Concepts 2e, Management and Professional Concepts 2e, Advanced Skills 2e, Health Alterations, and Health Promotion. Each can be read in the app or downloaded as EPUB or PDF. `frontend/src/data/books.ts` holds each book's licence, shown in the Library and under a section, and the key its reading position, bookmarks and highlights are saved under. A new edition gets a new key, because these are page numbers and places on a page. A link to a section of a replaced edition says the chapter isn't available.
- The books are in `docs/books` through Git LFS. Docker Compose mounts them. The deployed frontend image downloads them at build time and checks them against `frontend/books.sha256`.
- `unpack-books.sh` unpacks each section to `/books/chapters/<book>/`, at build time, or when the container starts if the books are mounted. This adds about 500 MB.
- The search box at the top of the Library (section 4.4) keeps the query in `?q=`, so going back from a section returns to the results. It needs a connection.
- `ChapterReader` shows one section. `ReadChapterButton` opens it in `ChapterDrawer`, beside the question, on answered questions, Review Queue cards and case study results. The study plan links to the same section in the Library (`/library?book=…&chapter=…`). Opening a section needs a connection.
- **Listen to one section** (`SectionListen`, `reader/sectionPlayer.ts`) is on every `ChapterReader`, above the text, with an estimate at 160 words a minute.
  - It reads in the student's chosen voice. The natural voice gets a sentence at a time (parts of at most 130 characters) and two ahead, keeps what it has until the section is closed, and plays it through an `<audio>` element, so that 0.75 to 1.5 times speed keeps its pitch. A device voice takes over as it does for Voice: 4 seconds without a sentence, or any failure. Until the first sound, while it shows "Getting ready", it waits up to 10 seconds, as the speech service can be slow after being idle, and asks once more within that time if the request fails (but not when it is refused for an exam).
  - Sentences come from `sentencesIn`. A table is said as "There's a table here. It's on your screen." References, footnote marks, picture captions and boxes that only link to interactive content are left out.
  - The sentence is coloured with the CSS Custom Highlight API, which leaves the text unchanged. Browsers without it mark its paragraph. The text scrolls to keep it in view until the student scrolls or follows a link in it; Play or a skip starts that again.
  - It stops when the section closes or changes. Only one thing speaks at a time (`services/one-voice.ts`): starting it ends a Voice conversation, and Voice speaking or opening the mic stops it. In the textbook opened from hands-free, hands-free stays paused with its mic off while the section is read, and closing the book stops the reading and takes hands-free up again.
  - It is off during an exam. The app asks `/api/exam/current` when the section opens, on each tap of Listen or to carry on after a pause, and, while Listen is off, when the student comes back to the page. A tap waits 3 seconds for the answer and then reads. The server refuses the natural voice (section 10). A device voice is stopped only by the app.
  - A section takes about 14 speech requests a minute of listening: 74 for the median section, under 450 for all but 24, and 954 for the longest, which alone can pass the hourly limit of 900 (section 12.5). The rest is then read by a device voice.
- `epubParser.ts` unpacks an EPUB in the browser and sanitizes its HTML with DOMPurify. `ContentReader` shows it as pages. Each picture gets a `blob:` URL, which keeps the HTML small. The sanitizer lets through only the `blob:` URLs made for that book, and only on `<img>`. `useEPUBLoader` revokes them when the book leaves the screen. `ContentReader` waits for the pictures to load before it paginates. `useEPUBLoader` streams the file to report progress, stops when the student cancels, and tells an offline start, a dropped download and a bad file apart. Sizes are `epubBytes` in `books.ts`, in units of 1,000,000 bytes; a test compares them with the files.
- At 640px and narrower `PhoneToolbar` replaces the reader's bar, with the settings in a sheet and bookmarks and highlights in a menu.
- The reader has font, spacing, margin and theme settings, highlights, bookmarks and read-aloud (below). Highlights, bookmarks and the reading position sync through the backend. Highlights and bookmarks wait in their own queues on the device until the server has them, however long it fails (Error Handling Strategy, section 4.4). A deleted bookmark or highlight keeps its row, so that other devices learn of the deletion, but its label, text and note are blanked.
- **Read-aloud** ("Listen", `reader/bookReading.ts` and `useAudioReader`) uses the browser's voices and starts only on a tap.
  - It starts with the first sentence that shows on the page on screen, which may have begun on the page before, and reads on to the end of the book. On a page with no text it starts with the next text.
  - Sentences are taken from one section at a time, as they are needed, without changing the book's DOM. A heading, list item or table cell is never joined to the next block. A stop ends a sentence only before a space (`reader/sentences.ts`, shared with Voice), so "2.5 mg" stays whole. Footnote marks and reference lists are not read.
  - The page turns, without animation, when a sentence starts on a later page. If the student turns the page, reading goes on and the pages stay put until it reaches or passes the page they are on, or they skip a sentence. Each sentence's page is found when it is read, so resizing and text settings are allowed for.
  - Listen works before the saved position has arrived. When it does, the reading moves there with the page (a paused reading stops).
  - Pause cancels the speech and Play says the sentence again, because Android treats `speechSynthesis.pause()` as cancel. The end of a cancelled utterance is ignored.
  - The counter shows the sentence's place in its section. If there is no voice, nothing left to read, or the voice fails, a short message says so.

## 12. Backend

### 12.1 Packages

All under `backend/src/main/kotlin/com/nclex/`.

| Package | Job |
|---|---|
| `account`, `auth`, `passkey` | Accounts, login, tokens, passkeys |
| `question`, `ngn`, `exam`, `voice`, `flashcard` | Study features that use Claude |
| `flags`, `stats`, `studyplan`, `reading`, `annotations` | Student data |
| `content` | Government source text |
| `textbook` | Finding textbook sections and quoting them |
| `admin`, `audit`, `health` | Running the app |
| `claude`, `email` | Outside services |
| `config`, `exception`, `scheduled` | Security, rate limits, errors, jobs |
| `model`, `repository` | JPA entities and queries |

### 12.2 Database schema

Hibernate only checks the schema (`ddl-auto: validate`). Flyway creates it from `backend/src/main/resources/db/migration`.

| Table | Holds |
|---|---|
| `users` | Email, password hash, role, `token_version`, display name, question mode, deletion dates, whether the password must be changed, the effective date of the last privacy notice closed (`privacy_notice_date`, added by V37) |
| `refresh_tokens` | Refresh tokens and what replaced them |
| `webauthn_credentials` | Passkeys, and the address each was last known to work at (`factor_rp_id`, V41) |
| `recovery_codes` | One-use recovery codes, as BCrypt hashes |
| `app_settings` | One row: whether an admin has made two-factor sign-in required or optional |
| `user_stats` | Practice history, computed scores, exam date, daily minutes |
| `question_attempts` | Each answer to a bank question, in practice or an exam, with its `credit` from 0 to 1 (V39). Answers from before V39 keep the mark they had |
| `ngn_results` | Each answered case study question |
| `readiness_snapshots` | One readiness score a day for active students |
| `generated_questions` | The shared question bank, with answer check and pulled state, and the drug a pharmacology question was written about |
| `exam_sessions` | Exams in progress and finished. No pass prediction |
| `flagged_questions` | Missed and flagged questions, flashcards, and their schedules |
| `question_reports` | Student reports. The student is cleared if the account is deleted |
| `pulled_case_studies`, `withdrawn_rationales` | Content an admin has taken out |
| `content_cache` | Government source text |
| `reading_positions`, `bookmarks`, `highlights` | Library data |
| `audit_log` | Business events (section 12.8), kept 90 days |
| `signup_code` | The one current sign-up code (section 12.4.2) |

**Adding a migration.** The latest is V41, so the next is V42. V2, V11, V24 to V27 and V29 were never used and must stay unused: Flyway refuses to start when a lower number appears after a higher one has run. Check open pull requests before taking the next number.

### 12.3 Claude

`claude/ClaudeMessages.kt` builds each request and reads the reply. A refusal or a reply cut off by the token limit is treated as an error.

| Task | Default model | Override |
|---|---|---|
| Questions and answer checks | `claude-sonnet-5-6` | `CLAUDE_MODEL_QUESTIONS` |
| Case studies | `claude-sonnet-5-6` | `CLAUDE_MODEL_NGN` |
| Voice | `claude-sonnet-5-6` | `CLAUDE_MODEL_VOICE` |
| Flashcards | `claude-haiku-5-5` | `CLAUDE_MODEL_FLASHCARDS` |

`CLAUDE_MODEL_SONNET` and `CLAUDE_MODEL_HAIKU` change every task that uses that model. Each call's model and token counts go to the audit log. The admin cost estimate multiplies them by `nclex.claude.prices` in `application.yml`, so update those when Anthropic's prices change. Failed calls cost nothing, and calls without token counts use the average cost.

There is no provider abstraction. [CONTRIBUTING_LLM_PROVIDER.md](../CONTRIBUTING_LLM_PROVIDER.md) describes how one could be added. `POST /api/claude/chat` exists but no screen uses it.

### 12.4 Login and sessions

- Passwords are 8 to 72 characters, hashed with BCrypt (strength 12).
- The access token is a 15-minute JWT in the `nclex_token` cookie. The refresh token lasts 7 days in the `nclex_refresh` cookie, limited to `/api/auth`, and is replaced on each use. The replaced token still works for 60 seconds, so two tabs can renew at once. Both cookies are HttpOnly, Secure and SameSite=Strict, which is why CSRF tokens are not used.
- `JWT_SECRET` signs the tokens. The backend does not start if it is missing, shorter than 32 bytes or an example value from this repository (`JwtSecret.kt`).
- Every request checks the token's version against `users.token_version`. Changing a password, email or role, or closing an account, raises the version and ends other sessions.
- While `users.must_change_password` is set, the API answers 403 `PasswordChangeRequired` to everything except signing in and out and changing the password. Then, until two-factor sign-in is set up where it is required, it answers 403 `TwoFactorSetupRequired` to everything but the setup itself (section 12.4.3).
- Viewing as a student uses a separate 15-minute token in the `X-View-As` header, beside the admin's own cookie. It allows GET requests only, and none under `/api/admin`, `/api/auth` or `/api/account`.
- Frontend calls to protected endpoints must use `apiFetch` in `session.ts`. It renews an expired session and retries. If the login is over, the student goes to the sign-in page with a note.
- If the server can't be reached, signing in says so and the student can try again (`unreachable.ts`). A student already signed in on that browser keeps studying offline.
- A reset link works once, for one hour, and also deletes the account's passkeys, unless they are its only second step. New email addresses are not verified.

#### 12.4.1 Passkeys

Built on Yubico's `webauthn-server-core`. An account can have up to 10. Creating one needs the password. Challenges work once; one for creating a passkey lasts 5 minutes, one for signing in 30. Passkeys need HTTPS, except on `localhost`. They belong to the domain in `APP_BASE_URL`: a wrong value stops them working, and moving to another domain leaves existing ones unusable.

In the app:

- **Signing in.** Where the browser can, the email box suggests the student's passkey (conditional mediation). This takes a challenge when the page opens and a fresh one every 25 minutes while it is visible. The "Sign in with a passkey" button is always in the same place.
- **The offer.** After a password sign-in, only on a device with a built-in authenticator, and the passkey is created on that device.
- **Phones and tablets.** Settings asks where to save a new passkey. "A phone or tablet" asks the browser for its QR code (`cross-platform`, hint `hybrid`), going past any password manager extension. The computer and the phone both need Bluetooth on. A passkey used from another device does not count as one on this device, so the offer can still be made here.
- **Names** say where the passkey was saved, as far as the browser tells: the password manager, "iPhone or iPad", "Android phone", "Phone", "Security key", or else the kind of device. They are numbered if the account already has one. Students can rename them.
- **Deleting.** The app calls `signalUnknownCredential`, where the browser has it, so the device stops offering the passkey. It does the same when a sign-in is refused with `UnknownPasskeyException` (401), which is returned only when the credential id is not stored at all. Every other refusal has one general message.
- **Password manager extensions.** A password manager's extension takes each passkey request first. If it is cancelled or fails there, for whatever reason, the app asks the browser's own function (`CredentialsContainer.prototype`), so that the device's own passkeys (Windows Hello, Touch ID and the like) can still be picked. Extensions that also replace that function can't be passed. Cancelling the browser's prompt does not ask again.

#### 12.4.2 Sign-up link and approval

Off unless `SIGNUP_APPROVAL_REQUIRED` is `true` (`nclex.signup.approval-required`). Without it, accounts are approved as they are made.

- `users.approved_at` is null while an account waits. Migration V40 set it for every account that already existed.
- The link is `APP_BASE_URL` + `/login#signup=` + the code: 32 random bytes, url-safe. It is in the fragment, which browsers don't send, so it stays out of server logs. The code is never logged or audited. It is stored as it is, because admins copy the link again later.
- `GET /api/auth/signup` returns `linkRequired`: whether approval is on.
- The backend makes a code at startup when approval is on, and wherever it reads the code and finds none. Clearing `signup_code.code`, as after a restore, therefore retires the old link.
- `POST /api/auth/register` takes `signUpCode`. It is checked, in constant time, before the email is looked at, so that only someone with the link can learn whether an address is taken. A missing or wrong code is 403 `SignUpLinkException`. A new account that waits gets 202 with `waitingForApproval`, and no cookies.
- The first account is not exempt, as anyone could take it on a public server. Whoever runs the server reads the code from `signup_code`, signs up with it, and approves and promotes the account there (see the [README](../README.md#choosing-who-can-sign-up)).
- A waiting account is refused with 403 `AccountAwaitingApprovalException` at password and passkey sign-in and at refresh, only after the credential has proved who is asking. Its access tokens don't sign requests in. A password reset changes the password and nothing else.
- Turning approval off does not approve the accounts that are waiting: an admin still has to. An admin can view a waiting account as any other.
- The page keeps the code in `sessionStorage` and takes it out of the address bar, so that a reload doesn't lose it.

Admin endpoints: `GET /api/admin/signup` (`approvalRequired` and the waiting accounts), `GET` and `POST /api/admin/signup/link` (read the link, or replace it), and `POST /api/admin/users/{userId}/approve` (409 if already approved). `POST /api/admin/users/{userId}/decline` permanently deletes an account that is still waiting, and answers 409 once it is approved; it locks the user row, as approving does, because the admin's list may be out of date. Approving is audited as `ADMIN_APPROVE_USER`, declining as `ADMIN_DECLINE_USER` and a new link as `ADMIN_SIGNUP_LINK_CHANGE`.

#### 12.4.3 Two-factor sign-in

Code: `com.nclex.twofactor`. Required for everyone unless an admin has made it optional (`app_settings.two_factor_required`; while that is null, `TWO_FACTOR_REQUIRED`, default true, applies).

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as Backend
  alt Passkey
    B->>A: Signed challenge
    A-->>B: Signed in
  else Email and password
    B->>A: Email and password
    alt Wrong
      A-->>B: 401
    else Waiting for approval
      A-->>B: 403
    else Two-factor sign-in is set up
      A-->>B: 202 with a ticket, no cookies
      B->>A: Ticket with an app code or a recovery code, or a passkey
      A-->>B: Signed in
    else Not set up
      A-->>B: Signed in
      Note over B,A: Where it is required, everything but<br/>setting it up answers 403 until that is done
    end
  end
```

"Signed in" means that both cookies are set. An account that is being deleted or is deactivated also gets a 403.

- **Setup** is finished when `users.two_factor_at` is set. It takes a second step proved on that page (an authenticator app, or a passkey) and 10 recovery codes, which need the password. Finishing sends one of the codes on screen, so that codes replaced in another tab aren't the ones kept. Finishing ends the account's other sessions, which were made with only a password.
- **Signing in with a password** then answers 202 with `secondStep` (a ticket and the possible methods) and no cookies. The ticket lasts 10 minutes and takes 5 wrong tries. `POST /api/auth/second-step` takes a code, `/api/auth/second-step/recovery` a recovery code. A passkey sign-in is complete by itself, because user verification is required, so the app uses the normal passkey endpoints there.
- **A passkey counts** while the address it was created at or last used at (`factor_rp_id`) is the app's current one. Passkeys from before V41, and all passkeys after a change of domain, don't count until they are used: counting one that can't work would lock its owner out.
- **Authenticator codes** follow RFC 6238 (SHA-1, 6 digits, 30 seconds), one step either side, and no code works twice. The key is stored with AES-GCM under a key derived from `JWT_SECRET`. If that secret changes, the codes stop working and the app no longer counts as set up. Recovery codes still work.
- **Losing everything.** An admin can reset another person in **Admin** > **Users**. For the only admin, the AWS server has `sudo nclex reset-two-factor`. Both also delete the account's passkeys, as they may be on the lost phone. Where it is required, signing in with a recovery code when no second step is left takes the setup away, so that it is made again.
- **Changing it.** A new authenticator app or new recovery codes need the password. Turning two-factor sign-in off, for oneself or as a requirement for everyone, needs the second step. Switching between required and optional never changes what a person has set up.
- The QR code is drawn in the browser (`uqr`), so the key goes to nobody else.

### 12.5 Rate limits

Bucket4j, in memory.

| Action | Limit |
|---|---|
| Login, and cancelling a deletion | 5 per 15 minutes per address |
| Registration | 3 per hour per address |
| Forgotten password | 3 per hour per address, and per email |
| Password checks while signed in | 5 per 15 minutes per student |
| Second step of a sign-in, or confirming with it | Wrong tries only: 10 per hour per student and address, 30 per hour per student for app codes, and at sign-in 5 per 15 minutes per address. Recovery codes have no limit per student alone, so that someone who has only the password can't block them |
| Passkey sign-in | 5 per 15 minutes per address (60 for starting one, which opening the sign-in page does) |
| Claude: questions, cases and voice | 50 per hour per student. A question counts once, however many calls it takes. Filling the offline bank leaves 20 of them. A question that Claude never started writing (no API key, an error answer or no connection) is not counted, up to 50 an hour, and the rest of that request's questions of the same topic and type are not tried |
| Flashcards | 30 per hour per student |
| Data download | 5 per hour per student |
| Natural speech | 900 sentences per hour per student, apart from the Claude limit. A 20-question hands-free session is about 150, and listening to a textbook section about 14 a minute |
| Viewing as a student | 3 per UTC day per admin and student (counted in the audit log) |

The client address comes from `X-Real-IP`, which nginx sets. The backend must not be reachable directly, or callers could fake it.

### 12.6 Scheduled jobs

#### 12.6.1 Content refresh

Nightly at 02:30 (`CACHE_REFRESH_CRON`, or `-` to turn it off). See section 4.3.

#### 12.6.2 Readiness snapshots

Daily at 04:00 (`READINESS_SNAPSHOT_CRON`), for students active in the last 24 hours who have a score.

#### 12.6.3 Account deletion

A student's request signs them out and schedules deletion 30 days later. They can cancel with the emailed link or with their email and password. `AccountDeletionJob` runs daily at 03:00 (`ACCOUNT_DELETION_CRON`) and deletes each due account in its own transaction, including its audit rows. Reports are kept without the student's name. If a deletion fails, `ADMIN_EMAIL` is told.

#### 12.6.4 Audit log expiry

`AuditLogExpiryJob` runs daily at 03:30 (`AUDIT_LOG_CRON`) and deletes audit rows older than 90 days (`AUDIT_LOG_RETENTION_DAYS`; the backend does not start with less than 30). Nothing is archived. When it deletes something it logs `AUDIT_LOG_EXPIRED` with the count. Rows of a deleted account go sooner, with the account.

#### 12.6.5 Bank answer check

Every 60 seconds, up to 20 unchecked questions, at most five tries each (`ANSWER_CHECK_INTERVAL_MS`, `ANSWER_CHECK_BATCH_SIZE`).

### 12.7 Errors and security headers

`NclexException` subclasses map to 400, 401, 403, 404, 409, 410, 429 and 502. Errors have the shape `{error, message, requestId}`, and the same id is in the `X-Request-ID` header and the logs. The [Error Handling Strategy](NCLEX_Trainer_Error_Handling_Strategy.md) has the details, and what students see.

nginx sends the Content-Security-Policy (`blob:` is allowed for images and audio only), HSTS, X-Frame-Options, X-Content-Type-Options, Referrer-Policy and Permissions-Policy headers.

### 12.8 Audit logging

`AuditLogger` writes business events to `audit_log` and to the application log. A failed audit write never fails the request. Outside the `dev` profile, logs are JSON with the request id and user id. The [Logging Strategy](NCLEX_Trainer_Logging_Strategy.md) lists the events and what must never be logged.

Signing up and signing in are recorded against the user id, not the email address. Rows can hold an IP address, so they are kept 90 days (section 12.6.4). Permanent deletion of an account, by the student's request (section 12.6.3) or by an admin, deletes its rows; an admin's deletion then records `ADMIN_HARD_DELETE`. What a deleted account did to others (an admin's actions) stays, without its IP address and marked `byAdministrator`.

### 12.9 API

Everything needs a login except `/api/auth/**`, `POST /api/account/cancel-deletion`, `/api/health` and `/api/errors/**`. `/api/admin/**` needs the ADMIN role.

| Path | Purpose |
|---|---|
| `/api/auth` | Register, log in (password and second step, or passkey), log out, refresh, reset a password, `me`, whether sign-up needs a link (`/signup`) |
| `/api/account` | Password, email, profile, question mode, closed privacy notice (`/privacy-notice`), two-factor sign-in (`/two-factor`), passkeys, deletion, data download (`/export`) |
| `/api/questions` | Generate one or a batch, list sub-topics, record an attempt |
| `/api/ngn` | Generate a case, fetch the built-in cases, list templates and types, save results |
| `/api/exam` | Start, answer, finish, current, one exam, history |
| `/api/flags`, `/api/flashcards` | Review Queue, flags, flashcards |
| `/api/stats`, `/api/progress`, `/api/study-plan` | Student data |
| `/api/readiness` | Readiness score and history. No screen uses it |
| `/api/content` | Read government source text |
| `/api/textbook/chapters` | Find the textbook sections for a question |
| `/api/textbook/search` | Search all eight books from the Library |
| `/api/reading-positions`, `/api/annotations` | Library data |
| `/api/voice/ask`, `/api/claude/chat` | Voice; general chat (unused) |
| `/api/voice/voices`, `/api/voice/speak` | The natural voices; text to MP3 |
| `/api/reports` | Report a question |
| `/api/errors/report` | Browser errors |
| `/api/health` | 200 when the database answers, otherwise 503 |
| `/api/admin` | Users, approvals and the sign-up link, whether two-factor sign-in is required (`/two-factor`), viewing as a student, audit log, reports, content cache, library use, KPIs |

**Closed privacy notice.** `PUT /api/account/privacy-notice` with `{"date": "yyyy-mm-dd"}`, the change's effective date, returns the stored `privacyNoticeDate`. It stores the date last closed, even one earlier than before; repeating it changes nothing, and it is not audited. Anything but a date is a 400. `GET /api/auth/me` returns `privacyNoticeDate` and the account's `createdAt`.

**Age confirmation.** `POST /api/auth/register` needs `ageConfirmed: true`. Without it the answer is 400, "Confirm that you are 18 or older to create an account. If you don't see a box for this, refresh the page.", and no account is made. Nothing about it is stored or logged.

**Data download.** "Download my data" in Settings calls `GET /api/account/export`, which returns `nclex-trainer-data.json` (`Cache-Control: no-store`): account (including when it was approved) and settings, stats and readiness scores, question attempts, exams, case study results, flags and flashcards, reading positions, bookmarks and highlights that are not deleted, question reports, passkeys (name and dates) and activity log entries with IP addresses. `DataExport` names every field, so a new column is not sent until someone adds it. It never holds the password hash, tokens, passkey credential ids, keys or sign counts, or an administrator's identity or review notes. An administrator's actions on the account are listed without their IP address or details. It works only for the signed-in student, not while viewing as one, and each download is audited as `AUTH_DATA_EXPORTED`.

### 12.10 Deployment and settings

Locally, `docker compose up --build` runs PostgreSQL, the backend, the speech service and the frontend. Each restarts with Docker or after a crash, unless it was stopped by hand. `.env.example` describes the settings, and [DEPLOY.md](../DEPLOY.md) covers Railway.

| Setting | Where | Meaning |
|---|---|---|
| `SPEECH_URL` | Backend | Address of the speech service. Docker Compose sets `http://speech:8090`; blank or unset elsewhere turns it off |
| `PORT` | Speech | Port to listen on (default 8090) |
| `SPEECH_THREADS` | Speech | Threads for the model (default: CPU count, at most 4) |
| `MODEL_BASE_URL` | Speech build | Where the model is downloaded from |

The frontend and backend must be deployed together.

#### 12.10.1 On AWS

`deploy/aws` runs the app on one Amazon Lightsail server, and Terraform in `infra/` makes that server, its address and firewall, a bucket for backups and a billing alert. The [AWS guide](../deploy/aws/README.md) has the steps.

```mermaid
flowchart TB
  subgraph GH [GitHub]
    M[Merge to main] --> T[Tests] --> P[Publish]
    P --> R[("Images, and a<br/>'current' tag")]
  end
  subgraph S [Lightsail server]
    U["Update timer, every 5 minutes"]
    subgraph X [Docker Compose]
      C["Caddy: HTTPS"] --> F["Frontend (nginx)"]
      F -->|"/api"| A[Backend]
      A --> D[(PostgreSQL)]
      A --> V[Speech]
    end
    K["Backup, nightly<br/>and before updates"]
  end
  W[Browser] --> C
  R -->|"new version"| U
  U -->|"switches all"| X
  D --> K
  K --> B[("Private backup<br/>bucket")]
```

- **Publish** (`.github/workflows/publish.yml`) runs after **Tests** passes on a push to `main`. It builds the three images and, once all are pushed, moves the `current` tag. An older version never replaces a newer one.
- **Updates** (`update.sh`) back up the database, switch every container, and wait until all are healthy. If they don't become healthy, the previous version is started again and that version is not tried again. A database change stays, so a migration must leave the version before it working.
- **Backups** (`backup.sh`) are made nightly and before each update and restore. Each is read through before it is uploaded. Those over 30 days old are removed, but the last three are always kept.
- **Restoring** (`restore.sh`) fills a new database and swaps it in, so a failed restore leaves the current data alone. It also replaces the sign-up link.
- Only Caddy publishes ports. Images come without the textbooks, which the server downloads once and mounts.
- Sign-up approval is on, and the backend runs with the `prod` profile. Secrets are in one file on the server, never in the repository or the Terraform state.
- `sudo nclex` is the one command for status, logs, backups, restores, updates, the sign-up link, making an admin and resetting two-factor sign-in.

## 13. Development

GitHub Actions (`.github/workflows/test.yml`) runs on pull requests and on `main`:

| Job | Checks |
|---|---|
| Backend | Tests against a real PostgreSQL (Testcontainers), 90% coverage |
| Frontend | Lint, type check and build, tests, 90% coverage |
| Speech service | Tests without the model, then builds the image with it and has it say a sentence |

`publish.yml` then publishes the images from `main` (section 12.10.1). It checks nothing itself, and nothing in GitHub Actions runs the Terraform tests in `infra/`.

A job is skipped when identical files have already passed. The frontend image does not type-check, so a deployment should wait for these checks.

There are no end-to-end, accessibility or load suites. The [Test Strategy](NCLEX_Trainer_Test_Strategy.md) says what is tested and how.

### 13.1 Companion documents

| Document | Status |
|---|---|
| [PRD](NCLEX_Trainer_PRD.md) | What the app should do, with the status of each feature and the decisions behind it |
| [Test Strategy](NCLEX_Trainer_Test_Strategy.md) | What is tested, how, and what isn't |
| [Error Handling Strategy](NCLEX_Trainer_Error_Handling_Strategy.md) | How errors are answered, shown and retried |
| [Logging Strategy](NCLEX_Trainer_Logging_Strategy.md) | Log formats, audit events and what must never be logged |
| [Personas](NCLEX_Trainer_Personas.md) | Who the app is for |
| [Drug list](NCLEX_Drug_List.md) | The drugs in scope, and the source of the drug guide |
| [Launch guide](NCLEX_Trainer_Launch_Guide.md) | How to tell people about the project |
| [DEPLOY.md](../DEPLOY.md), [AWS guide](../deploy/aws/README.md) | Running a copy |

## 14. Original design compared with the app

| March 2026 design | What the app does |
|---|---|
| Choice of AI provider through Spring AI | Claude only, called directly |
| One service hosting both the API and the app files | Separate nginx and backend containers |
| Textbook text in question and Voice prompts | In question, case study and Voice prompts, as short passages from the matching sections |
| A written explanation for each answer option | One rationale per question |
| Unsafe case studies discarded | Flagged only |
| Voice explaining the answer in full when a student struggles | Stronger hints until the question is answered or given up |
| Tap to talk, with sending by itself only in hands-free | A conversation: words send after a pause and Voice listens again, with a checkbox to turn the sending off |
| Reader opening beside a question, and showing outside websites | Textbook sections open beside a question. Outside websites are not shown |
| Admin viewing any screen as a student | Practice, Study Plan and Progress only |
| Audit log archive and textbook reminder emails | Audit rows are deleted after 90 days, not archived. No reminder emails |
| Unscored pilot questions, case studies and break reminders in exams | Not built |
| Readiness score and bands shown to students | Plain counts and topics to work on |
| Password or passkey sign-in, open to anyone who signs up | A second step with every password, and optional approval of new accounts |
| Hosting on Railway | One server on AWS, updated from `main`. Railway still possible |

## 15. Version history

| Version | Date | Changes |
|---|---|---|
| 1.0 to 4.2 | March 2026 | The design written before the app was built. See git history |
| 5.0 | December 2026 | Rewritten to describe the app as built |
| 5.1 | December 2026 | Brought up to pull request 87: how a question is made, speech, admin view and CI corrected |
| 5.2 | December 2026 | Topic weights set to the 2026 test plan's targets |
| 5.3 | December 2026 | No start without a `JWT_SECRET`, and a sign-in message for an unreachable server |
| 5.4 | January 2027 | Checked against pull request 101. Drug choice added to the question diagram, sync queue and migration rules corrected |
| 5.5 | January 2027 | Voice as a conversation: one bar, sending rules, and talking to interrupt |
| 5.6 | January 2027 | Private sign-up link and admin approval |
| 5.7 | January 2027 | Two-factor sign-in |
| 5.8 | January 2027 | Checked against pull request 120. Diagrams of signing in and of the AWS server added, and how updates and backups work. Main trade-offs listed in one place |
