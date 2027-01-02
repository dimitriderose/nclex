# NCLEX Trainer: Error Handling Strategy

**Version:** 2.1
**Date:** January 2027
**Status:** Describes the app as built, checked against `main` at commit a8285a5 (pull request 120)

This says how errors are answered, shown to students, retried and recorded. It expands on section 12.7 of the [Technical Design Document](NCLEX_Trainer_TDD.md) (TDD). Version 1.1 (March 2026) was a plan written before the app was built. It is still in git history:

```bash
git show e36cc43:docs/NCLEX_Trainer_Error_Handling_Strategy.md
```

---

## 1. Principles

1. **Keep details inside.** Stack traces, SQL errors and stored values never reach the browser. Stored values stay out of the logs too.
2. **Fall back before failing.** A saved question, a built-in case or the device's own voice is better than an error.
3. **Don't lose a student's work.** Answers, grades, flags and reports that can't be sent wait on the device.
4. **Say what to do next**, in plain words.

## 2. What the server answers

Errors are JSON in one shape:

```json
{
  "error": "ValidationException",
  "message": "Password must be between 8 and 72 characters",
  "requestId": "5b0c6f0e-6c0f-4b6e-9a55-0d3c1f1f7a51"
}
```

`requestId` is also in the `X-Request-ID` response header and on every log line of the request. Two answers have no such body: a 503 from `/api/voice/speak`, when the natural voice is off or not answering, and a 503 from `/api/health`.

### 2.1 Exceptions

Code throws a subclass of `NclexException` (`exception/NclexException.kt`), and `GlobalExceptionHandler` turns it into the answer. The class is sealed, so the compiler asks for an audit event for each new subclass. Its message is shown to students, so write it for them.

| Exception | Status | Audit event |
|---|---|---|
| `ValidationException` | 400 | `VALIDATION_ERROR` |
| `WrongCodeException`, `SecondStepExpiredException` | 400 | `AUTH_FAILURE` |
| `UnauthorizedException`, `UnknownPasskeyException` | 401 | `AUTH_FAILURE` |
| `ForbiddenException`, `AccountPendingDeletionException`, `AccountDeactivatedException`, `AccountAwaitingApprovalException`, `SignUpLinkException` | 403 | `AUTH_FAILURE` |
| `NotFoundException` | 404 | `NOT_FOUND_ERROR` |
| `ConflictException` | 409 | `CONFLICT_ERROR` |
| `GoneException` | 410 | `GONE_ERROR` |
| `RateLimitException` | 429 | `RATE_LIMIT_HIT` |
| `ExternalServiceException` and its subclasses | 502 | `EXTERNAL_SERVICE_ERROR` |

### 2.2 Everything else

| Cause | Answer | Recorded |
|---|---|---|
| A field fails its validation | 400, naming each field and its problem | No |
| The request can't be read, or an id or date in it is malformed | 400, "Invalid request" | No |
| No valid login | 401, from `SecurityConfig` | No |
| A temporary password must be changed first | 403, `PasswordChangeRequired` | No |
| Two-factor sign-in must be set up first | 403, `TwoFactorSetupRequired` | No |
| A view of a student has ended, or tried to change something | 403, `ViewAsExpired` or `ViewAsReadOnly` | No |
| Anything unexpected | 500, "An unexpected error occurred" | `ERROR`, with a hash of where it happened |

A broken database constraint can quote what is stored, such as an email address. For those, only the exception's type, the constraint's name and the hash are logged, without the message or the stack trace. The database driver is also told not to put stored values in its errors (`logServerErrorDetail: false`).

Rate limit answers have no `Retry-After` header. The limits are in TDD section 12.5.

## 3. Services the app depends on

### 3.1 Claude

A refusal, an empty reply or one cut off by the token limit counts as a failure (`claude/ClaudeMessages.kt`).

| Feature | When Claude fails |
|---|---|
| **Practice question** | A rejected question is replaced once. The server returns what it has, from the bank too. If it has nothing, the browser uses a question saved on the device. Only then does the student see that new questions can't be written, with buttons for saved questions and Review |
| **Answer check** | It is tried once more. If it still can't be done, the new question is dropped, not saved. Older questions that were never checked wait for `BankAnswerCheckJob` |
| **Case study** | A built-in case on the same topic is given. If there is none, the page says new case studies can't be written and that the listed ones still work. A refused topic gets a 400 instead |
| **Case study safety review** | The case is shown with a warning |
| **Voice** | A 200 with "I can't answer right now. The AI service isn't responding." and `error: true` |
| **Exam question** | The exam stays open, says that the answers so far are saved, and offers to try again |
| **Flashcard** | "Couldn't make the flashcard. Please try again.", or the server's own message |

A call for a question may take up to 90 seconds, and never longer than what is left of the request's 110 seconds. A flashcard may take 45. Each call costs money, so the server repeats none but the answer check. The browser does repeat a flashcard request that got a 5xx (section 4.2).

### 3.2 Government sources

`ContentSourceClient` waits up to 30 seconds and tries three times, with growing pauses. A 404 is not retried. One failed subject never stops the others: its old text stays until it expires, and the failure is listed in `CACHE_REFRESH_COMPLETE`. Students never wait for these services. A question with no stored text is written from textbook passages alone.

### 3.3 Natural voice, email and database

| Service | When it fails |
|---|---|
| Speech | The device's own voice says the rest. If there is none, the text stays on screen with a note |
| Email | Logged as an error without the address. The request still succeeds. With no provider set up, a warning is logged instead |
| Database | `/api/health` answers 503. Requests get a 500 |

### 3.4 Background jobs

Each account, question, subject or student is handled on its own, so one failure doesn't stop the rest. A failed account deletion is recorded as `DELETION_JOB_FAILED`, emailed to `ADMIN_EMAIL` if that is set, and tried again the next day.

## 4. What the browser does

### 4.1 Crashes

One `ErrorBoundary` wraps the whole app. It shows "Something went wrong", a **Retry** button and a link to report the problem on GitHub, with a reminder that posts there are public. It sends the error, the component stack and the page address to `POST /api/errors/report`, which records `CLIENT_ERROR`. The server removes the address's query and fragment first, because an emailed link keeps its token there. `logger.error` reports to the same place.

### 4.2 Retries

| Request | Retried? |
|---|---|
| Most calls through `api.ts` | Up to three tries on a network error or a 5xx, waiting 1 then 2 seconds. Never after the login has changed |
| Signing in, registering and others that must not run twice | Once only |
| Questions | Once only. The screen falls back to saved questions |
| Anything answered 401 | The login is renewed and the request repeated once. If the login is over, the student goes to the sign-in page with a note |

### 4.3 No connection

What works offline is in TDD section 9.8. These are the rules for errors:

- The service worker answers API requests with a 503, so screens treat them like a server that can't be reached.
- `connectionLoss` (`services/connection.ts`) tells a failure for want of a connection from one the server explained. Only the first gets the "You're offline." or "Can't reach the server." wording, and is tried again by itself on reconnecting (TDD section 9.8.2). Other failures keep their own messages.
- If the server can't be reached at start, a student who signed in within 7 days keeps going with what is saved. Otherwise the sign-in page says "Can't reach the server right now. Please wait a moment and try again."
- A Wi-Fi sign-in page that answers in the server's place counts as no connection.
- A logout that can't be sent is remembered and sent later, so nobody stays signed in on a shared computer.

### 4.4 The sync queue

Before sending, the app checks that the same student is signed in. Items are then sent in order.

| Answer | What happens to the item |
|---|---|
| Accepted | Removed |
| No connection, a timeout, 401, 403, 408, 429, or 500 and above | Kept, and not counted |
| 404 for a review grade or a removal; 400 or 404 for an answer | Removed, as the server doesn't have what it is about |
| Any other error | Counted. Removed after the third |

So a fault on the server never loses an item, however long it lasts. One that the server can never handle stays in the queue, and the banner goes on counting it as pending. An answer and its history entry carry the time it was given, so sending them twice stores them once.

Library highlights and bookmarks have queues of their own (`annotation-sync.ts`), sent in batches of up to 500. The same answers are kept and not counted, and a refused entry is removed after the sixth refusal. The server saves a batch whole or not at all, so after a 500 or a refusal the batch is split until the entry at fault is alone and the others get through. After three single entries in a row fail, the rest wait for the next sync, which starts with them. While a change is waiting to be sent, the server's copy of that highlight or bookmark is left out of what is fetched, so an edit isn't undone and a deleted one doesn't come back. A fetch gives up after 90 seconds. It asks for changes from five minutes before the last one, as another device's change can be saved a moment after the time it carries.

## 5. Writing messages

- Say what happened and what the student can do. Use "couldn't" rather than "error" or "exception".
- Don't show a status code or a class name.
- Sign-in says "Invalid email or password" whichever was wrong. Asking for a password reset gives the same answer whether or not the account exists. Registering does say when an email is taken.
- Show an error beside what caused it, with `role="alert"` so that screen readers say it.

## 6. Watching for errors

- **Admin > KPIs** counts today's server errors, browser errors, refused sign-ins and requests, failures of outside services and rate limit hits.
- **Admin > Audit log** can be filtered by `ERROR`, `CLIENT_ERROR`, `EXTERNAL_SERVICE_ERROR`, `RATE_LIMIT_HIT` or `DELETION_JOB_FAILED`. Each server error there has the request id, which leads to its log lines.
- On the AWS server, `sudo nclex update-log` shows updates and backups that failed. A version that doesn't become healthy is replaced by the one before it (TDD section 12.10.1).
- Nothing sends an alert, except the email about a failed account deletion.

## 7. Version history

| Version | Date | Changes |
|---|---|---|
| 1.0 and 1.1 | March 2026 | The plan written before the app was built. See git history |
| 2.0 | January 2027 | Rewritten to describe the app as built |
| 2.1 | January 2027 | Checked against pull request 120: connection messages, sign-up and second-step errors, and failed updates |
