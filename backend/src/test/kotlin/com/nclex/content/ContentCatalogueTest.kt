package com.nclex.content

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test

class ContentCatalogueTest {

    private fun named(text: String) = ContentCatalogue.subjectsNamedIn(text)

    @Test
    fun `subjects are found as whole words or phrases, in any case, once, in the order named`() {
        assertThat(named("Nursing care for sepsis")).containsExactly("Sepsis")
        assertThat(named("Is HEART FAILURE made worse by Ibuprofen? (ibuprofen, c. diff infections)"))
            .containsExactly("Heart Failure", "ibuprofen", "C. diff Infections")
        assertThat(named("painful shockwave, aspirins, postpartum")).isEmpty()
        assertThat(named("")).isEmpty()
    }

    @Test
    fun `a name inside a longer one is left out unless it also stands alone`() {
        val names = listOf("failure", "heart failure", "heart")

        assertThat(ContentCatalogue.subjectsNamedIn("Heart failure", names)).containsExactly("heart failure")
        assertThat(ContentCatalogue.subjectsNamedIn("heart failure or renal failure", names))
            .containsExactly("heart failure", "failure")
    }

    @Test
    fun `insulin is stored as insulin glargine, which has a class of its own`() {
        assertThat(named("When is insulin glargine given?")).containsExactly("insulin glargine")
        assertThat(ContentCatalogue.DRUGS).doesNotContain("insulin")
    }

    @Test
    fun `the drug list has unique names and keeps the first forty`() {
        val first = listOf(
            "metoprolol", "lisinopril", "metformin", "amlodipine", "omeprazole",
            "levothyroxine", "atorvastatin", "albuterol", "warfarin", "heparin",
            "insulin glargine", "furosemide", "hydrochlorothiazide", "prednisone", "amoxicillin",
            "ciprofloxacin", "gabapentin", "sertraline", "fluoxetine", "lorazepam",
            "morphine", "fentanyl", "acetaminophen", "ibuprofen", "aspirin",
            "digoxin", "potassium chloride", "magnesium sulfate", "vancomycin", "gentamicin",
            "phenytoin", "carbamazepine", "lithium", "haloperidol", "olanzapine",
            "enoxaparin", "clopidogrel", "nitroglycerin", "dopamine", "epinephrine"
        )

        assertThat(ContentCatalogue.DRUGS).doesNotHaveDuplicates().containsAll(first)
        assertThat(ContentCatalogue.DRUGS.size).isGreaterThanOrEqualTo(270)
    }

    @Test
    fun `entries are loaded with their ingredients, route and RxNorm details`() {
        assertThat(ContentCatalogue.drug("amoxicillin-clavulanate").ingredients)
            .containsExactly("amoxicillin", "clavulanate")
        assertThat(ContentCatalogue.drug("beclomethasone").route).isEqualTo("RESPIRATORY (INHALATION)")
        assertThat(ContentCatalogue.drug("cyanocobalamin").rxNormName).isEqualTo("vitamin B12")
        assertThat(ContentCatalogue.drug("digoxin immune fab").noClass).isTrue()
        assertThat(ContentCatalogue.drug("no such drug")).isEqualTo(CatalogueDrug("no such drug"))
    }

    @Test
    fun `a drug without a class has a label key only`() {
        assertThat(ContentCatalogue.subjects("fda_labels")).contains("digoxin immune fab")
        assertThat(ContentCatalogue.subjects("rxnorm")).contains("digoxin").doesNotContain("digoxin immune fab")
        assertThat(ContentCatalogue.keys("digoxin immune fab")).containsExactly("fda_labels:digoxin immune fab")
        assertThat(ContentCatalogue.keys("digoxin")).containsExactly("fda_labels:digoxin", "rxnorm:digoxin")
        assertThat(ContentCatalogue.keys("Falls")).containsExactly("medlineplus:Falls")
    }

    @Test
    fun `a source line shows readable names for stored keys`() {
        val tidied = mapOf(
            "fda_labels/fda_labels:canagliflozin" to "FDA label: canagliflozin",
            "[Source: fda_labels/fda_labels:warfarin]" to "FDA label: warfarin",
            "FDA_Labels:  metformin" to "FDA label: metformin",
            "medlineplus/medlineplus:Falls" to "MedlinePlus: Falls",
            "medlineplus:Heart Failure" to "MedlinePlus: Heart Failure",
            "rxnorm/RXNORM:warfarin" to "RxNorm: warfarin",
            "[source: rxnorm:heparin]; [Source: medlineplus:Falls]" to "RxNorm: heparin; MedlinePlus: Falls",
            "fda_labels:metformin, rxnorm:sitagliptin" to "FDA label: metformin, RxNorm: sitagliptin",
            " fda_labels (warfarin) " to "FDA label (warfarin)",
            "[Source: OpenRN Nursing Pharmacology 3e, 6.7 Cardiac Glycosides]" to
                "OpenRN Nursing Pharmacology 3e, 6.7 Cardiac Glycosides",
            "OpenRN Nursing Pharmacology 3e, 6.7 Cardiac Glycosides" to
                "OpenRN Nursing Pharmacology 3e, 6.7 Cardiac Glycosides",
            "FDA label: warfarin; MedlinePlus: Falls; RxNorm: heparin" to
                "FDA label: warfarin; MedlinePlus: Falls; RxNorm: heparin",
            "[Source: OpenRN Nursing Skills 2e, 1.1 A][Source: rxnorm:digoxin] [Source: medlineplus:Falls]" to
                "OpenRN Nursing Skills 2e, 1.1 A; RxNorm: digoxin; MedlinePlus: Falls"
        )

        for ((line, expected) in tidied) {
            assertThat(ContentCatalogue.tidySource(line)).describedAs(line).isEqualTo(expected)
            assertThat(ContentCatalogue.tidySource(expected)).describedAs(expected).isEqualTo(expected)
        }
    }

    @Test
    fun `a stored entry is labelled by its source and subject`() {
        assertThat(ContentCatalogue.SOURCES.map { ContentCatalogue.label(it, "$it:x") })
            .containsExactly("FDA label: x", "MedlinePlus: x", "RxNorm: x")
    }
}
