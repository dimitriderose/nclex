# Content Licensing

NCLEX Trainer v5 uses educational content from several open sources. This document describes the licensing for that content.

## Educational Content (CC-BY 4.0)

The following content included in or referenced by this project is licensed under the [Creative Commons Attribution 4.0 International License](https://creativecommons.org/licenses/by/4.0/):

### OpenRN Nursing Textbooks

- **Author:** Open Resources for Nursing (Open RN), Chippewa Valley Technical College
- **Books:** Nursing Pharmacology, Nursing Fundamentals 2e, Nursing Skills 2e, Nursing: Mental Health and Community Concepts 2e, Nursing Management and Professional Concepts 2e, Nursing Advanced Skills
- **License:** CC-BY 4.0
- **Usage:** The whole books are in the Library. Single sections open beside questions, with their layout adapted. The text of the sections (`backend/src/main/resources/textbook/chapters.jsonl.gz`, extracted from the books without pictures and references) is searched to find a section, and passages of it go into the prompts that write questions and case studies.

### OpenStax Anatomy & Physiology

- **Source:** [OpenStax](https://openstax.org/details/books/anatomy-and-physiology-2e)
- **License:** CC-BY 4.0
- **Usage:** Anatomy and physiology reference content for question context.

### Drug Reference Data

- **FDA Drug Labels:** Public domain (U.S. government work)
- **MedlinePlus:** Public domain (National Library of Medicine)
- **RxNorm:** Public domain (National Library of Medicine)

The curated NCLEX drug list maintained in this project (the selection and categorization of drugs) is licensed under CC-BY 4.0.

## Application Code (MIT)

The application source code (Kotlin, TypeScript, configuration files) is licensed under the MIT License. See [LICENSE](LICENSE).

## Attribution

If you use the educational content from this project, please provide attribution as follows:

> Educational content adapted from OpenRN and OpenStax, licensed under CC-BY 4.0. Drug reference data from FDA, MedlinePlus, and RxNorm (public domain).

## Questions

If you have questions about content licensing, please open an issue.
