# NCLEX Trainer: Product Requirements Document

**Version:** 4.4
**Date:** January 2027
**Status:** Matches the app on `main` at commit a8285a5 (pull request 120)

---

## About this document

This says who NCLEX Trainer is for, what it should do and why, and how its success is judged. How it is built is in the [Technical Design Document](NCLEX_Trainer_TDD.md) (TDD), and how to set it up and use it is in the [README](../README.md).

Versions 1.0 to 3.7 (March 2026) were written before the app was built. Some requirements were later changed on purpose and some were never built, so that text has been replaced. It is still in git history:

```bash
git show 1536db7:docs/NCLEX_Trainer_v5_PRD.md
```

- Each feature in section 5 has a status: **Built**, **Partly built** or **Not built**. "Built" means it is in the code, not that it has been proven with students.
- [Section 7](#7-decisions-that-changed-the-plan) records decisions that replaced a March requirement. [Section 8](#8-not-built-and-not-yet-proven) lists what is missing or untested.
- The code and other documents refer to section numbers here, so keep them. Change this document in the same pull request as the behavior it describes.

---

## 1. Summary

NCLEX Trainer is a free, open source study app for the NCLEX-RN licensing exam. Claude writes practice questions from nursing textbooks and government drug and health information. The app checks each answer, tracks what the student gets right, brings missed questions back, and plans each day's study.

It runs in the browser on phones and laptops. Accounts keep a student's work in step across devices, and saved questions work without a connection. Anyone can run their own copy with a Claude API key.

## 2. Problem

| Problem | What the app does about it |
|---|---|
| Questions written by AI without sources can be wrong or vague | Writes from textbook passages, FDA labels, RxNorm and MedlinePlus, then solves each question again without the marked answer |
| Writing a question takes tens of seconds | Shares finished questions between students and fetches the next ones ahead of time |
| Progress is lost between sessions | Stores answers, reviews and reading positions in an account |
| Students don't know what to study next | Shows weak topics as plain counts and turns them into a daily plan |
| Good question banks are expensive | Free and open source; whoever runs a copy pays for its Claude use |
| Commutes have poor signal and busy hands | Offline practice, and hands-free Voice |

## 3. Goals

Nothing in the app measures the first four of these yet. They are targets, not results.

| Goal | Target | How it is judged | Today |
|---|---|---|---|
| A returning student starts quickly | First question under 1 second when one is saved | Timed on a phone | Built for (5.7), not timed |
| A new device is ready quickly | First question under 5 seconds when one is saved | Timed on a phone, from signing in | Built for (5.1), not timed |
| Every question names a source | 100% | Share of saved questions with a source | Asked of Claude, but not enforced by a check |
| Voice names its source | Every answer on clinical content that has one | A sample of answers, read by a person | Sources are shown when Claude marks them |
| Work carries over between sessions and devices | Always | The same account used on two devices | Built |
| Case study topics | 40 or more | Count of listed topics | 47, or type your own |
| Clinical judgment steps tracked | All six | All six appear in Progress | Built |

There is no goal for predicting a pass. See [section 7](#7-decisions-that-changed-the-plan).

## 4. Users

| User | Needs |
|---|---|
| **Nursing student preparing for or retaking the NCLEX-RN** (primary) | Short sessions on a phone, fast questions, clear explanations, offline and hands-free study |
| **Nursing educator** | Content they can trace to a source, correct NGN formats and partial credit, a way to report errors |
| **Self-directed learner** | Honest counts, reasons for right and wrong answers, control over what to practice |
| **Administrator** (whoever runs a copy) | Student accounts, reported questions, source content, cost |

The invented people behind these, such as Destiny and Prof. Linda, are in [Personas](NCLEX_Trainer_Personas.md).

---

## 5. Features

### 5.1 Source content

**Status: Built, except OpenStax text and textbook reading offline.**

- Questions, case studies and Voice draw on the text of eight OpenRN textbooks, FDA drug labels and RxNorm classes for 273 drugs, and 50 MedlinePlus health topics.
- The server refreshes the government text nightly. Students never wait for it or call those services.
- Fourteen study guides ship with the app and work offline.
- Setting up a new device needs no action from the student.
- Nothing a student types is added to the source content, because it feeds questions that all students share.

### 5.2 Practice questions

**Status: Built, with one explanation per question instead of a separate one for each option.**

- Four types: multiple choice, select all that apply, dosage calculation and pharmacology. "Mixed" uses all four.
- A student can choose one of the eight Client Needs categories or any topic, then narrow it to a sub-topic or one of the six clinical judgment (NCJMM) steps.
- Each question carries its topic, sub-topic, difficulty, clinical judgment step and source. Details that could give the answer away stay hidden until it is answered.
- Before a new question is used, Claude solves it without seeing the marked answer. If the two disagree, it is dropped.
- After answering, the student sees whether they were right, the right answer, a link to the matching textbook section, and one explanation covering why options are right or wrong.
- Select all that apply gives partial credit, in practice and in exams: 1 point for each right pick, 1 off for each wrong pick, never below 0, out of the number of right answers. The card says "Partly right, 1 of 3 points" and marks each option. Anything less than full points goes to Review.
- A dosage question shows its formula only on request until it is answered.
- Finished questions go into a bank shared by all students. The bank doesn't give a student a question they have already answered.

### 5.3 Drug content

**Status: Built.**

- The [drug list](NCLEX_Drug_List.md) sets which drugs are in scope. The drug guide has 304 entries, with separate guides for herbals, IV fluids and vaccines.
- Pharmacology questions are spread evenly over the drugs: each new one is about the drug with the fewest saved questions. Dosage calculations are not, because not every drug suits one.
- **No nurse has reviewed the list.**

### 5.4 Next Generation NCLEX (NGN) case studies

**Status: Built.**

- 47 listed topics, or one the student types. A topic that doesn't suit a nursing case is refused.
- Twelve built-in cases open at once and work offline. Writing a new case takes a minute or two.
- Question formats: bow-tie, trend, matrix (one or several answers per row), drop-down cloze, highlight text and highlight table.
- Scoring gives partial credit. For each question, results show what was asked, what the student picked, what was right, the points and why. Questions with full points fold to one line. Results also show each clinical judgment step, name the weakest, and link to practice on it and to the textbook when it covers the topic.
- On a phone, the patient chart and the question are one tap apart.
- A second Claude call reviews each new case for safety. A case that fails is shown with a warning, not withheld.
- Built-in cases were checked against published sources, not by a nurse.

### 5.5 Study guides

**Status: Built.**

- Fourteen guides, grouped by Client Needs category: drugs, drug name suffixes, formulas, IV fluids, herbals, delegation, infection control, lab values, diagnostic tests, growth and development, vaccines, communication, health equity and test strategies.
- Every guide says that a nurse has not reviewed it.

### 5.6 Accounts and sign-in

**Status: Built. New email addresses are not verified.**

- Sign up with email and password.
- Two-factor sign-in is required, unless an admin makes it optional. Everyone, admins included, sets it up once before the app opens: a passkey or an authenticator app, then 10 recovery codes that work once each. After that, a password also needs a code from the app, the passkey or a recovery code. Signing in with a passkey needs nothing more.
- Where it is optional, each person turns it on or off in Settings. Whoever had it set up keeps it until they turn it off. Turning it off needs the second step.
- Someone who loses their second step and their recovery codes asks an admin to reset it.
- Whoever runs the app can require approval (off by default). A new account then needs a private sign-up link, which only admins can get, and can't be used until an admin approves it. Until then, signing in shows "Your account is waiting for approval". No email is sent. The first account needs both too: whoever runs the server reads the link there and approves the account there.
- The app is for people aged 18 and over. Sign-up has a box, "I'm 18 or older", that starts unticked, and no account is made without it. The answer is not stored.
- Below the box, sign-up links to the privacy policy, which opens in a new tab. It is there to read, not something to agree to.
- The sign-in screen is always the same: email and password, then "Sign in with a passkey". Where the browser can, the email box also suggests the passkey.
- After a password sign-in, the app offers a passkey if the device can hold one.
- A passkey can be saved on this device, in a password manager, or on a phone or tablet by QR code. If a password manager's extension is cancelled or fails, the device's own prompt follows.
- An account can have up to 10 passkeys. Each is named after where it was saved, and the student can rename or delete it. Creating one needs the password.
- A forgotten password can be reset by email, if the person running the app has set up email.

### 5.7 Finding your way around

**Status: Built.**

- Five places: **Today**, **Practice** (questions, cases, exam, Voice), **Study** (textbooks, guides, plan), **Review** and **Progress**. They are tabs at the bottom on phones and along the top on laptops.
- **First sign-in** asks for an exam date (optional) and daily study time, then goes straight to the first questions. It can be skipped.
- **Today** shows the days to the exam, how many of today's questions are done, one button to carry on, what is due for review and what to read first.
- While a student practices, the app gets the next questions ready.
- Leaving an exam or a case study asks first.

#### 5.7.0 Reporting a question

**Status: Built.**

- Any question, in practice, review, a case study or an exam's results, can be reported as clinically incorrect, wrong rationale, outdated, confusing or other, with a comment. Reports made offline are sent later.
- An admin can pull the question so no one is given it, correct it, or dismiss the report. A report can't be marked fixed while its question is still being served.

This is required for any release. A wrong question can teach unsafe care.

#### 5.7.1 Showing how a student is doing

**Status: Built. Replaces the March "Readiness Score".**

- Students see plain counts, such as "60 of 120 right", and topics to work on. They see no readiness score, percentage, band or chance of passing.
- A topic is not called weak until it has at least 10 answers.
- The old score is still calculated, and only admins see it. It has never been compared with real NCLEX results.

#### 5.7.2 Study plan

**Status: Built.**

- Inputs: answers so far, exam date and daily study time (15, 30, 60 or 90 minutes).
- Output: two to four topics for today, with question counts and time, weak sub-topics, the weakest clinical judgment step, and a textbook section to read for each topic.
- It is worked out afresh each time, so it changes as the student answers. With too few answers to judge, it starts with the topics that carry most weight on the exam.

#### 5.7.3 Review Queue and flashcards

**Status: Built.**

- Missed questions go into review by themselves: from practice at once, from an exam when it ends. Students can also flag a question as "Guessed", "Confused" or "Review later".
- One button turns an explanation into a flashcard.
- Flashcards can be reviewed hands-free (5.8).

| Item | Comes back |
|---|---|
| Missed question or flashcard | After 1 day, then 6, then at growing intervals |
| Confused | After 1, 3 and 7 days |
| Guessed | After 3, 7 and 7 days |
| Review later | After 7, 7 and 7 days |

- After a right answer the student picks "Guessed", "Hard" or "Knew it", by tap or, in hands-free, by voice. A miss comes back without asking.
- Three passes clear a flagged question. A miss or a guess starts it again.
- The number due shows on the Review tab and on Today, online or offline.

#### 5.7.4 Clinical judgment steps

**Status: Built.**

- Progress shows counts for all six steps and names one to focus on, with a link to practice it.

#### 5.7.5 Exam simulation

**Status: Built, without case studies, unscored pilot questions or break reminders.**

- Up to 5 hours. The student chooses an adaptive exam, which ends by itself after 85 to 150 questions, or a fixed length of 85, 100, 125 or 150.
- Multiple choice, select all that apply (with partial credit, as in practice) and dosage questions. Totals can include a part, such as "62.5 of 120 right".
- No going back, no explanations until the end, no Voice and no listening to textbook sections.
- An exam can be left and resumed. Its clock keeps running.
- Results show how many were right overall, for all eight topics (including any not reached) and for each clinical judgment step, then every question with explanations for the misses. **They do not predict a pass.**

### 5.8 Voice assistant

**Status: Built.**

- Students can talk or type, on the Voice page and on practice and review questions. Voice is off in exams and is not in case studies.
- **It is a conversation, like a call.** After one tap on **Start talking**, the student talks, the words send when they stop, Voice answers aloud and listens again. The X ends it. **Send when I stop talking** is on by default; off, words send only with the arrow or Enter.
- **The pause before sending** is 2 seconds, or 6 with "Longer" or after an unfinished sentence ("and", "because", "the"). Answers and commands like "B" or "yes" always take 2.
- **A question sent too soon can be finished.** The mic stays on while Voice thinks, and new words are joined to the question.
- **Interrupting.** Tapping the mic stops the speech. On a computer with Chrome or Edge 135 or later and a natural voice, talking stops it too. This has not been tried with a real microphone.
- **The mic closes** when the student taps it or the text box, changes tab, or stays quiet for 30 seconds.
- **It keeps the answer hidden.** Until the student answers, Voice gives hints only, more direct ones when the student is finding the topic hard. "I give up" counts as a miss and is then explained.
- **It knows the student's progress**, so it can answer "What am I weak on?" and "What should I study today?" It uses the same counts as Progress and does not predict a pass.
- **It names its sources.** Asked what the textbook says, it quotes a short passage or says that none covers it.
- **It suggests** a textbook section, practice on a topic or a YouTube search, but never while a question is unanswered.
- **It stays on nursing exam topics** and declines others.
- **Hands-free** is for practice without looking or touching, beside a question: it reads the question, listens, repeats the choice before submitting, reads the result and moves on, and always sends by itself. It beeps after 15 seconds of silence and stops listening 15 seconds later. "Wait" gives more time. The screen stays on where the browser allows it, and the student is warned where it does not.
- **Hands-free starts on today's plan.** The Voice page names the next topic and starts on it in one tap, or on a topic the student chooses. When the topic's questions are done it says what is next.
- **Review grades can be spoken.** After a right answer the student says "Guessed", "Hard" or "Knew it". Voice reads it back, and "change that" or a tap changes it until the next answer is submitted.
- **Flashcards by ear.** "Hands-free" on the flashcards reads the question, waits while the student thinks, and reads the answer only when asked ("show answer", or a tap). The student grades it "Didn't know", "Hard" or "Knew it", and can change that until the next answer is shown. Nothing goes to Claude. With the mic off it still reads aloud and works by tap. It is off during an exam.
- Answers are short or full, as the student chooses.
- **It sounds natural for free.** An open source voice runs on the app's own server, with four voices to choose from. Without it, the device's own voice is used. The app never picks a voice that sends text to another company when one on the device can be used.

### 5.9 Library and reader

**Status: Built, except asking Voice about a page and opening outside websites.**

- Eight OpenRN textbooks, to read in the app or download as EPUB or PDF. Six are CC BY 4.0. Pharmacology 3e and Advanced Skills 2e are CC BY-NC-SA 4.0, and the Library says they are not for commercial use.
- The Library shows each book's download size. Opening one shows how much has arrived and can be cancelled. On a phone the reader's settings are behind one button, so the way back always fits.
- One search box covers all eight, forgives typos and opens the section found.
- After an answer, **Read** opens the matching textbook section beside the question, or over it on a phone. Review, case results, Voice and the study plan link to sections too.
- When the books don't cover a subject, no link is shown. A few subjects, such as burns, shock and heat stroke, have no section to link to.
- The reader has text size, spacing, margin and color settings, highlights, bookmarks and read-aloud. **Listen** reads from the page on screen through the rest of the book, turning the pages as it goes, with pause, skip, speed and voice controls. The reading position, highlights and bookmarks follow the student between devices.
- **A textbook section can be listened to**, in the natural voice or the device's. The sentence being read is highlighted and kept in view, with pause, back and forward a sentence, and four speeds. Tables are announced and skipped; references and picture captions are left out. It is off during an exam, and stops when the section is closed.
- Videos open on YouTube, not in the app.

### 5.10 Running your own copy

**Status: Built.**

- Someone who isn't a programmer can set it up on their own computer by following the [README](../README.md#quick-start), alone or with an AI assistant.
- It can also be put online for other people. There are guides for [AWS](../deploy/aws/README.md) and [Railway](../DEPLOY.md).
- A copy on AWS backs up its data every night, updates itself, and goes back to the version before if a new one doesn't work.
- Whoever runs a copy can decide who gets an account (5.6).
- It needs a Claude API key. Email and the natural voice are optional.
- It does not run with the example security settings, so that nobody puts an unsafe copy online by mistake.
- Students can never see the API key.
- Claude use is limited per student, so one person can't run up the cost.

### 5.11 Offline mode

**Status: Built.**

| Works offline | Needs a connection |
|---|---|
| Up to 85 saved questions of all four types, the built-in case studies, Review Queue and flashcards, study guides, opening the app when recently signed in | New questions and cases, exams, Voice, making flashcards, search, books not already open |

- The app saves questions by itself. The student doesn't have to prepare. The first ones are saved soon after the app opens.
- Saved questions lean toward the student's three weakest topics.
- Answers, grades, flags and reports are sent in order on reconnecting, to the right account, and are not counted twice.
- The app says when it is offline, and when the server can't be reached ("Can't connect"). Today says how many questions and case studies are saved.
- Screens that couldn't load do so by themselves when the connection is back. Nothing is called saved until the server has it.
- When only the AI is down, the app says that new questions or cases can't be written, and points to what still works.

### 5.12 Admin

**Status: Built. Viewing as a student covers Practice, Study Plan and Progress only.**

Two roles, student and admin. Whoever runs the app makes the first admin. Every admin action on an account is recorded.

#### 5.12.1 Users

- Accounts waiting for approval are listed first, to approve or to decline (which deletes them). The navbar shows admins how many are waiting.
- Where approval is required, copy the sign-up link, or make a new one, which stops the old.
- Search by email, and filter by role, readiness and date created.
- Edit email and exam date, change role, see stats and passkeys, delete passkeys, set a temporary password, deactivate, reactivate and permanently delete.
- Make two-factor sign-in required or optional for everyone, and reset it for one person.
- View the app as a student: read-only, 15 minutes, up to three times a day for each student. The student is not told at the time, but their data download lists it.

#### 5.12.2 Usage and cost

- Active students, sign-ups, retention (of accounts registered in the last 90 days), streaks, answers by type, weak topics, readiness bands, case completion, reported drugs, rate limit hits, Claude calls and estimated cost. The cost is an estimate, not a bill.

#### 5.12.3 Reported questions

- One card per report, with the question and its marked answer. See [5.7.0](#570-reporting-a-question).

#### 5.12.4 Audit log

- Search by event, student and date. Export to CSV.
- Entries are kept for 90 days.

#### 5.12.5 Content

- See what source text is stored and how old it is, refresh it, and see how much each library book is read.

### 5.13 Settings, progress and leaving

#### 5.13.1 Passkeys

**Status: Built.** See [5.6](#56-accounts-and-sign-in). Any passkey can be deleted, unless it is the student's only second step.

#### 5.13.2 Settings

**Status: Built.**

- Name, email, password, two-factor sign-in, passkeys, exam date, daily study time and default question type.
- Changing an email or password needs the current password and signs out other devices.
- The Account card links to the privacy policy. While a privacy change is announced, and for 30 days after it takes effect, the row gives its date.
- Help and feedback links open GitHub issue forms to report a problem or suggest a feature. Posts there are public, and the error screen links to the problem form too.

#### 5.13.3 Progress

**Status: Built.**

- First: total right, streak, topics to work on, and all eight topics with a link to practice each.
- Folded below: practice by week, question types and sessions, clinical judgment steps, flagged questions and a study calendar.
- A bar is colored only from 10 answers.

#### 5.13.4 Deleting an account

**Status: Built.**

- The student confirms, is signed out, and has 30 days to change their mind, by the emailed link or by signing in with their email and password.
- After 30 days all personal data is deleted, including audit log entries. Question reports are kept without the student's name. An admin's permanent deletion does the same at once.
- Until then, "Download my data" in Settings gives the student a file of everything held about them, without secrets such as the password or passkey keys.
- Audit log entries are deleted after 90 days.
- The privacy policy is a page in the app, open with or without an account, and linked from sign-up and Settings. It covers only the maintainer's own copy of the app.
- The policy always matches what the app stores, logs and sends to other companies.
- A significant change is also announced in the app, at least 30 days before it takes effect. A student who had an account before the announcement gets a pop-up once, on any device, with links to the policy, the data download and account deletion. It never interrupts an exam or case study. The policy page shows what changes until 30 days after. No change is announced today.

---

## 6. Out of scope

- NCLEX-PN
- Signing in with Google or GitHub
- Leaderboards or shared accounts
- Exporting to Anki
- Push notifications
- AI providers other than Claude ([contributions welcome](../CONTRIBUTING_LLM_PROVIDER.md))
- Paid voice services
- A starter set of questions. Each copy's bank builds up as students study.

## 7. Decisions that changed the plan

These replaced a March 2026 requirement. All were made in December 2026 or January 2027.

| March 2026 requirement | Decision | Why |
|---|---|---|
| Readiness score with bands on the home screen, and a goal that "High" students pass more than 85% of the time | Plain counts and topics to work on | The score was never compared with real results. Half right scored about 65% |
| Pass prediction after an exam | Number right, overall, by topic and by step | Same reason |
| Voice gives the full explanation when a student struggles | More direct hints until the question is answered or given up | An answer given away would then count as right |
| Voice waits 3 seconds, then listens | Listens for 15 seconds, beeps, then 15 more in hands-free; 30 quiet seconds elsewhere | Three seconds is too short to think |
| Tap to talk, then tap Send; sending by itself only in hands-free | One tap starts a conversation that sends when the student stops talking, with a checkbox to turn that off | Talking should work like a phone call (January 2027). A thinking pause can be read as the end, so the mic stays on while Voice thinks, and the pause can be made longer |
| The mic and speech are never on together | On computers that can cancel the echo, talking interrupts Voice | Part of working like a call. Elsewhere the student taps the mic |
| Voice speaks with the browser's voice | A free natural voice on the app's own server | Browser voices sound robotic, and the app is open source |
| 100 saved questions, including case study questions | 85 questions, plus the built-in cases | Built-in cases need no AI and can all be saved |
| Bow-tie and trend items left for a later version | Included | |
| Three-part first-device setup with a textbook download | No setup | The app finds the textbook passage by itself |
| Six-point grading in review | Three grades after a right answer, none after a miss | Simpler, and a miss needs no opinion |
| One long menu | Five places | Easier to find things, above all on a phone |
| A password or a passkey is enough to sign in | A password also needs a second step, unless an admin makes that optional | A stolen password alone should not open an account |
| Anyone can create an account | Whoever runs a copy can require a private link and an admin's approval. Off by default | Each account can use paid Claude calls |
| Removing the last passkey is blocked | Only when it is the student's only second step | Every account has a password |
| Old audit log entries archived | Deleted after 90 days | Keeps less personal data |
| Content reviewed by nursing faculty | Checked against published sources, and labeled as not nurse-reviewed | No nurse reviewer is available |

## 8. Not built, and not yet proven

**Not built**

- A separate explanation for each answer option
- Case studies, unscored pilot questions and break reminders in exams
- OpenStax text, except as a source used in checking some built-in cases
- Reading a new textbook section offline
- "Ask Voice about this" in the reader, and outside websites in the reader
- Email address verification
- Terms of service
- Emails reminding the administrator to update textbooks. Old audit log entries are deleted after 90 days, not archived

**Match with the test plan**

The study plan, exam and admin score weight the eight topics by the target percentages in NCSBN's [2026 NCLEX-RN test plan](https://www.nclex.com/test-plans.page), checked on December 30, 2026. That plan is in force from April 1, 2026 through March 31, 2029. NCSBN replaces it every three years, so check these figures again before April 2029.

| Category | Plan's range | Plan's target and app |
|---|---|---|
| Management of Care | 15 to 21% | 18% |
| Safety and Infection Prevention and Control | 10 to 16% | 13% |
| Health Promotion and Maintenance | 6 to 12% | 9% |
| Psychosocial Integrity | 6 to 12% | 9% |
| Basic Care and Comfort | 6 to 12% | 9% |
| Pharmacological and Parenteral Therapies | 13 to 19% | 16% |
| Reduction of Risk Potential | 9 to 15% | 12% |
| Physiological Adaptation | 11 to 17% | 14% |

One name still differs: the app says "Safety and Infection Control", the plan's earlier name for "Safety and Infection Prevention and Control". The exam also leans towards a student's weaker topics, so the mix in one exam can fall outside these ranges.

**Not yet proven**

- No nurse has reviewed the questions, cases or guides.
- No student results have been compared with real NCLEX results.
- Question difficulty labels have not been measured against real answers.
- Voice has not been tested with a wide range of accents, microphones or background noise.
- Talking to interrupt Voice has not been tried with a real microphone and speakers.
- Listening to a textbook section has not been tried on a real phone, or with the real natural voice.
- Whether 2 and 6 seconds suit students before sending has not been tested.
- Setting up two-factor sign-in has not been tried with every common authenticator app and phone.
- Whether the mic reopens after each reply on an iPhone, without going deaf, has not been tried.
- Load, accessibility and end-to-end test suites have not been written.

## 9. Ready for a public launch

The maintainer's copy is online, for people the maintainer approves. It is ready to open to students at large when:

- [x] A privacy policy exists and is linked from sign-up and Settings
- [ ] Email is set up, so that password resets and deletion notices arrive, and the privacy policy names the email provider
- [x] The public address is final, because passkeys are tied to it
- [ ] An admin has refreshed the source content once and opened a library book
- [ ] Voice, passkeys and offline mode have been tried on a real iPhone, Android phone and laptop
- [ ] Someone is responsible for reading question reports

## 10. Version history

| Version | Date | Changes |
|---|---|---|
| 1.0 to 3.7 | March 2026 | Requirements written before the app was built. See git history |
| 4.0 | December 2026 | Rewritten to match the app as built, with a status for each feature and the decisions made since |
| 4.1 | January 2027 | Checked against pull request 101: even drug coverage, required settings and audit log retention |
| 4.2 | January 2027 | Voice is a conversation: it sends when the student stops talking, and listens again |
| 4.3 | January 2027 | Private sign-up link with approval, and two-factor sign-in |
| 4.4 | January 2027 | Checked against pull request 120: running on AWS, and the decisions on sign-in and sign-up. Technical details left to the TDD, and how each goal is judged added |
