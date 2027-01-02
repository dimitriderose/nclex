# Security Policy

## Supported Versions

Only the latest version on `main` gets security fixes. There are no separate releases, so if you run your own copy, keep it up to date with `main`.

## Reporting a Vulnerability

If you discover a security vulnerability in NCLEX Trainer, please report it responsibly.

**Do NOT open a public GitHub issue for security vulnerabilities.**

Instead, use [GitHub's private reporting form](https://github.com/dimitriderose/nclex/security/advisories/new). Only the maintainers can see the report. You need a GitHub account.

Include:

- A description of the vulnerability
- Steps to reproduce
- The potential impact
- Any suggested fixes (optional)

## What to Expect

- **Acknowledgment:** Within 48 hours of your report
- **Assessment:** Within 1 week, we'll assess severity and share our plan
- **Fix:** Critical vulnerabilities will be patched as quickly as possible
- **Credit:** We'll credit you in the fix commit (unless you prefer anonymity)

## Scope

The following are in scope:

- Authentication and authorization bypasses
- SQL injection or other injection attacks
- Cross-site scripting (XSS)
- Cross-site request forgery (CSRF)
- Sensitive data exposure
- Server-side request forgery (SSRF)
- Insecure direct object references

The following are out of scope:

- Denial of service attacks
- Social engineering
- Issues in third-party dependencies (report these upstream)
- Issues that require physical access to the server

## Security Measures

NCLEX Trainer implements:

- Two-factor sign-in with a passkey or an authenticator app, required unless an admin makes it optional
- Short-lived JWT sessions in HttpOnly, Secure cookies. `SameSite=Strict` keeps other sites from using them (CSRF)
- BCrypt hashing of passwords and recovery codes, and encryption of authenticator keys
- Rate limits on signing in, signing up, password and code checks, and everything that calls Claude
- Optional sign-up approval: a private link, then an admin's yes
- Validation of what users send, and parameterized database queries
- A Content Security Policy and other security headers
- An audit log of security-relevant events
- Two roles, `USER` and `ADMIN`

The [technical design](docs/NCLEX_Trainer_TDD.md#124-login-and-sessions) has the details.
