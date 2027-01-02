# NCLEX Trainer: Logging Strategy

**Version:** 2.1
**Date:** January 2027
**Status:** Describes the app as built, checked against `main` at commit a8285a5 (pull request 120)

This says what the app logs, where, for how long, and what must never be logged. It expands on section 12.8 of the [Technical Design Document](NCLEX_Trainer_TDD.md) (TDD). Version 1.1 (March 2026) was a plan written before the app was built. It is still in git history:

```bash
git show e36cc43:docs/NCLEX_Trainer_Logging_Strategy.md
```

---

## 1. Two logs

| | Application log | Audit log |
|---|---|---|
| **What** | Everything the backend writes, stack traces included | Business events: sign-ins, study activity, admin actions, errors, Claude calls |
| **Where** | Standard output, kept by whatever hosts the app | The `audit_log` table |
| **Who reads it** | Whoever runs the server | Admins, in the app |
| **Kept** | As the host decides. The AWS server (`deploy/aws/`) keeps 90 days | 90 days |

Every audit event but one (`ADMIN_IMPERSONATE`, section 4.1) is also written to the application log. nginx, in the frontend container, writes its own access log, which has IP addresses. On the AWS server all of these, and the messages of updates and backups, go to the system journal. `sudo nclex logs` and `sudo nclex update-log` show them.

## 2. Never log

| Never | Why |
|---|---|
| Email addresses, whole or in part | The user id says who |
| Anything a student typed: Voice, a case study topic, notes, report comments | It may be personal |
| Passwords, password hashes, tokens, passkey keys, authenticator keys, sign-in and recovery codes | They give access |
| Links from emails and the sign-up link, with their query or fragment | The token or code is there |
| API keys, `JWT_SECRET` and database or email passwords | They give access |
| The message of a database constraint error or a failed email | It can quote an address. Log the type instead |
| Prompts sent to Claude, and its replies | They can hold what a student typed |

An audit event may hold an IP address, in the column meant for it. `AuditLogger` leaves it out of the application log.

**Known exceptions.** A rejected question is recorded with the start of its text and the reason, which are Claude's words. Failure messages from question writing and Voice are logged as they are, and can quote part of a reply.

A change to what is logged must also update the privacy policy (`PrivacyPage.tsx`).

## 3. Application log

### 3.1 Format

`logback-spring.xml` decides by Spring profile:

| Profile | Format |
|---|---|
| `dev` (the default in Docker Compose) | One readable line, with the request id and user id |
| Any other, such as `prod` | One JSON object per line, with `requestId` and `userId` as fields |

### 3.2 Levels

| Level | Use |
|---|---|
| `ERROR` | Something failed and needs a look: an unhandled exception, a failed deletion, an email not sent |
| `WARN` | The app carried on without something: a refused request, a source that couldn't be refreshed, a failed question |
| `INFO` | Normal events, and audit events |
| `DEBUG` | Detail for developers: exam decisions, retries, rejected tokens |

The app's own code logs from `DEBUG` up, and from `INFO` in the `prod` profile. In `prod`, other libraries log from `WARN`. Setting `LOGGING_LEVEL_COM_NCLEX` on the backend changes the app's level; Docker Compose doesn't pass it on. SQL is not logged.

### 3.3 Following one request

`RequestIdFilter` runs first. It takes the `X-Request-ID` header or makes an id, puts it on every log line of the request, and returns it in the same header. Error answers carry it too. `JwtCookieFilter` adds the user id, and both are cleared when the request ends, so that a reused thread can't show the last student's. While an admin views a student, the user id is the student's.

Work handed to another thread, and scheduled jobs, have no request id.

## 4. Audit log

### 4.1 Writing an event

```kotlin
auditLogger.log(
    eventType = "AUTH_DATA_EXPORTED",
    userId = userId,
    ipAddress = resolveClientIp(request)
)
```

`AuditLogger` writes to the application log first, then to the table. If the table can't be written, that is logged and the request carries on. `logUserAction`, `logAdminAction` and `logSystemEvent` fill in who did it.

| Column | Holds |
|---|---|
| `event_type` | The event's name |
| `user_id` | The account it is about |
| `actor_id` | Who did it, when that matters: the admin, or the admin viewing as the student |
| `ip_address` | For sign-in, account and error events |
| `metadata` | Details, as JSON |
| `created_at` | When |

`ADMIN_IMPERSONATE` is the one event not written through `AuditLogger`. Its rows are counted to enforce the daily limit, so a view must not start if the row can't be saved.

**Adding an event:** choose a name, check its metadata against section 2, and add a label in `frontend/src/components/admin/AuditLogPanel.tsx`, or admins can't filter by it.

### 4.2 Events

| Group | Events |
|---|---|
| Sign-in | `USER_REGISTERED`, `USER_LOGIN` (with `method: passkey` for a passkey, `app` or `recovery_code` for a code), `USER_LOGOUT`, `AUTH_FAILURE` |
| Account | `AUTH_PASSWORD_CHANGED`, `AUTH_PASSWORD_RESET_REQUESTED`, `AUTH_PASSWORD_RESET`, `AUTH_EMAIL_CHANGED`, `AUTH_PASSKEY_ADDED`, `AUTH_PASSKEY_REMOVED`, `AUTH_TWO_FACTOR_SET_UP`, `AUTH_AUTHENTICATOR_SET_UP`, `AUTH_RECOVERY_CODES_CREATED`, `AUTH_SECOND_STEP_FAILED`, `AUTH_TWO_FACTOR_TURNED_OFF`, `AUTH_DELETION_REQUESTED`, `AUTH_DELETION_CANCELLED`, `AUTH_DATA_EXPORTED` |
| Studying | `EXAM_STARTED`, `EXAM_COMPLETED`, `HISTORY_APPENDED`, `STATS_UPDATED`, `STUDY_PREFERENCES_UPDATED`, `QUESTION_FLAGGED`, `FLAG_UPDATED`, `FLAG_REVIEW_UPDATED`, `FLAG_DELETED`, `FLASHCARD_CREATED`, `BOOKMARKS_SYNCED`, `HIGHLIGHTS_SYNCED`, `READING_POSITION_SAVED` |
| AI | `CLAUDE_CALL`, `CLAUDE_CHAT` (model, tokens, and whether it failed), `QUESTION_GENERATED`, `QUESTION_REJECTED`, `NGN_CASE_GENERATED` |
| Admin | `ADMIN_USER_EDIT`, `ADMIN_ROLE_CHANGE`, `ADMIN_PASSWORD_RESET`, `ADMIN_IMPERSONATE`, `ADMIN_SOFT_DELETE`, `ADMIN_REACTIVATE`, `ADMIN_HARD_DELETE`, `ADMIN_PASSKEY_REVOKE`, `ADMIN_TWO_FACTOR_RESET`, `ADMIN_TWO_FACTOR_REQUIRED`, `ADMIN_TWO_FACTOR_OPTIONAL`, `ADMIN_REPORT_REVIEW`, `ADMIN_QUESTION_PULLED`, `ADMIN_QUESTION_RESTORED`, `ADMIN_QUESTION_CORRECTED`, `ADMIN_CACHE_REFRESH`, `ADMIN_APPROVE_USER`, `ADMIN_DECLINE_USER`, `ADMIN_SIGNUP_LINK_CHANGE` |
| Jobs | `CACHE_REFRESH_COMPLETE`, `DAILY_SNAPSHOT_COMPLETE`, `DELETION_JOB_SUCCESS`, `DELETION_JOB_FAILED`, `AUDIT_LOG_EXPIRED` |
| Errors | `VALIDATION_ERROR`, `NOT_FOUND_ERROR`, `CONFLICT_ERROR`, `GONE_ERROR`, `RATE_LIMIT_HIT`, `EXTERNAL_SERVICE_ERROR`, `ERROR`, `CLIENT_ERROR` |

Closing a privacy notice is not recorded.

### 4.3 In the Admin page

- **Audit log** shows 50 events a page, newest first, filtered by event, student's email and dates.
- **Export CSV** holds everything that matches the filters: `id, event_type, user_id, actor_id, ip_address, created_at, metadata, user_email, actor_email`. The addresses are looked up when the file is made and are blank for deleted accounts. The file is built in memory, so a very large one is slow.
- **KPIs** count errors, rate limit hits and Claude calls from these events, and estimate the cost of Claude from the tokens in `CLAUDE_CALL` and `CLAUDE_CHAT`.

### 4.4 How long events are kept

`AuditLogExpiryJob` deletes events older than 90 days each night (`AUDIT_LOG_RETENTION_DAYS`, at least 30). Nothing is archived. When an account is deleted for good, its events go with it. What it did to others stays, without its IP address. See TDD sections 12.6.4 and 12.8.

A student's data download includes their own events. An admin's are listed without saying who.

## 5. In the browser

`services/logger.ts` writes JSON to the browser's console. `logger.error` also sends the message to `POST /api/errors/report`, which records `CLIENT_ERROR`, so never put a student's words in it. `readerLogger.ts`, for the textbook reader, writes to the console only. There is no analytics or tracking.

## 6. Speech service

It logs no text that it is asked to say, even when it fails. It turns off the telemetry of the library it runs the model with.

## 7. Not built

- Alerts. The only one is the email to `ADMIN_EMAIL` about a failed account deletion.
- Sending logs to another service. A host's own log drain can do it, and the privacy policy must then name that service.

## 8. Version history

| Version | Date | Changes |
|---|---|---|
| 1.0 and 1.1 | March 2026 | The plan written before the app was built. See git history |
| 2.0 | January 2027 | Rewritten to describe the app as built |
| 2.1 | January 2027 | Checked against pull request 120: events for sign-up approval and two-factor sign-in, and logs on the AWS server |
