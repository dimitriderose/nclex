# Content Licensing

NCLEX Trainer v5 uses educational content from several open sources. This document describes the licensing for that content.

## Educational Content (CC-BY 4.0)

The following content included in or referenced by this project is licensed under the [Creative Commons Attribution 4.0 International License](https://creativecommons.org/licenses/by/4.0/):

### OpenRN Nursing Textbooks

- **Author:** Open Resources for Nursing (Open RN), Chippewa Valley Technical College
- **Books:** Nursing Fundamentals 2e, Nursing Skills 2e, Nursing: Mental Health and Community Concepts 2e, Nursing Management and Professional Concepts 2e, Health Alterations, Nursing Health Promotion
- **License:** CC-BY 4.0
- **Usage:** The whole books are in the Library. Single sections open beside questions, with their layout adapted. The text of the sections (`backend/src/main/resources/textbook/chapters.jsonl.gz`, extracted from the books without pictures and references) is searched to find a section, and passages of it go into the prompts that write questions and case studies. The extracted text leaves out the Health Alterations chapters on leadership and the transition to practice.

## Noncommercial Textbooks (CC BY-NC-SA 4.0)

These two books are **not** under CC BY 4.0. They are licensed under the [Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International License](https://creativecommons.org/licenses/by-nc-sa/4.0/):

- **Books:** Nursing Pharmacology, Third Edition, and Nursing Advanced Skills, Second Edition
- **Publisher:** WisTech Open (Open RN)
- **Editors:** Kellea Ewen and Angela Landry
- **Where they are:** their EPUB and PDF files in `docs/books/` and in the Library, their sections beside questions, and their text in `backend/src/main/resources/textbook/chapters.jsonl.gz`
- **What is adapted:** the sections open with their layout adapted. In `chapters.jsonl.gz` their text is extracted without pictures and references, and is changed as below. The books in the Library stay as published.
- **Text corrections** (`docs/books/extract-text.py`): in Pharmacology section 6.12, the two mentions of Andexxa (andexanet alfa) as a reversal agent are removed, because it has not been sold in the US since December 22, 2025.

**The MIT and CC BY licenses of this project do not cover these books, their text in `chapters.jsonl.gz`, or material adapted from them**, such as questions and case studies written from their passages. That material may not be used commercially, and if you share it you must credit the books and license it under CC BY-NC-SA 4.0. **Anyone using this project commercially must remove these two books, their text and that material.**

## OpenStax

No OpenStax text is included in this project or used in prompts. Four built-in case studies (`gi-bleed`, `maternal-health`, `pediatric-assessment` and `preeclampsia` in `backend/src/main/resources/ngn-cases/`) list OpenStax pages among the sources their facts were checked against. Two older cases, heart failure and diabetic ketoacidosis, are labeled "OpenStax Template", with no record of what they were based on.

The OpenStax textbooks have their own terms, so check them before you add any text. [Anatomy and Physiology 2e](https://openstax.org/books/anatomy-and-physiology-2e/pages/preface), for example, is under CC BY-NC-SA 4.0, and OpenStax does not allow its use with large language models without permission.

## Drug Reference Data

- **FDA Drug Labels:** Public domain (U.S. government work)
- **MedlinePlus:** Public domain (National Library of Medicine)
- **RxNorm:** Public domain (National Library of Medicine)

The curated NCLEX drug list maintained in this project (the selection and categorization of drugs) is licensed under CC-BY 4.0.

## Application Code (MIT)

The application source code (Kotlin, TypeScript, configuration files) is licensed under the MIT License. See [LICENSE](LICENSE).

## Attribution

If you use the educational content from this project, please provide attribution as follows:

> Educational content adapted from OpenRN, licensed under CC-BY 4.0. Drug reference data from FDA, MedlinePlus, and RxNorm (public domain).

For material from the two noncommercial books:

> Adapted from Open RN Nursing Pharmacology, Third Edition, or Nursing Advanced Skills, Second Edition, edited by Kellea Ewen and Angela Landry, WisTech Open, licensed under CC BY-NC-SA 4.0 (https://creativecommons.org/licenses/by-nc-sa/4.0/).

## Questions

If you have questions about content licensing, please open an issue.
