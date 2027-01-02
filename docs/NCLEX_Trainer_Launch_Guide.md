# NCLEX Trainer: Launch Guide

**Version:** 2.0
**Date:** January 2027
**Status:** A plan for telling people about the open source project. Nothing here has been announced yet

This is about sharing the code, so that people can run their own copy and contribute. Opening the maintainer's own copy to students at large is a separate decision, and the [PRD](NCLEX_Trainer_PRD.md#9-ready-for-a-public-launch) lists what that needs.

---

## 1. Repository setup

| Item | State |
|---|---|
| README with a quick start | Done |
| Licenses for the code and the content | Done. See section 2 |
| Contributing guide, code of conduct, security policy | Done |
| Issue forms for bugs, ideas and clinical mistakes | Done |
| Private reporting of security problems | Done |
| Tests on every pull request | Done |
| Labels such as `good first issue` and `help wanted` | Made. Put them on a few open issues before announcing |
| Description and topics on the GitHub page | To do. Topics such as `nclex`, `nursing`, `education`, `kotlin` and `react` help people find it |
| GitHub Discussions, for questions | To decide. Turn it on only if someone will answer |

Before each announcement, check that:

- the quick start works on a computer that has never run the app
- no key, password, server address or personal detail is in the files, screenshots or open issues
- the screenshots still look like the app

## 2. Licenses

The code is MIT. Most of the content is CC BY 4.0, but two of the textbooks are for noncommercial use only. Say so wherever you call the project free or open source, and link to [CONTENT_LICENSE.md](../CONTENT_LICENSE.md).

## 3. Order of launch

1. **Finish the setup** in section 1.
2. **Ask a few people to try it**, at least one nursing student and one developer who runs their own copy. Fix what stops them.
3. **Tell developers.** They can run it and report technical problems.
4. **Tell nursing students and educators**, once those problems are fixed. Most of them will not run a copy, so say plainly what they need to use it.
5. **Answer issues** for the first two weeks, clinical mistakes first.

## 4. Where to share it, by priority

| Priority | Where | For |
|---|---|---|
| 1 | The GitHub page itself | Everyone who follows a link ends up here |
| 2 | Hacker News, as a "Show HN" | Developers who run their own software |
| 3 | Developer forums for self-hosting, Kotlin and React | The same, in smaller numbers |
| 4 | Nursing student forums and school groups | Students |
| 5 | Nursing educators, one at a time | People who can judge the content |

Read each community's rules on self-promotion first. Some don't allow it, and others ask you to contact a moderator. Say that you made the project.

## 5. What to say

**Say**

- It is a free study aid, and AI writes the questions.
- Questions are written from nursing textbooks and government drug and health information, and each is solved a second time to check its answer.
- Running a copy needs a Claude API key, which costs money to use.
- No nurse has reviewed the content, and mistakes can be reported.

**Don't say**

- That it predicts or improves the chance of passing. Nothing has been measured.
- That a nurse, a school, Open RN or NCSBN reviewed, approved or is connected with it.
- That it replaces a textbook, a course or medical advice.
- Anything that the people in the [personas](NCLEX_Trainer_Personas.md) "said". They are invented.

## 6. Version history

| Version | Date | Changes |
|---|---|---|
| 1.0 | March 2026 | Title and purpose only |
| 2.0 | January 2027 | Written |
