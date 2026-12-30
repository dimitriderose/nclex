package com.nclex.scheduled

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import com.nclex.content.CatalogueDrug
import com.nclex.content.ContentCatalogue
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.stereotype.Component
import org.springframework.web.reactive.function.client.WebClient
import org.springframework.web.reactive.function.client.WebClientResponseException
import org.springframework.web.util.HtmlUtils
import org.w3c.dom.Element
import org.w3c.dom.NodeList
import org.xml.sax.InputSource
import java.io.StringReader
import java.time.Duration
import javax.xml.parsers.DocumentBuilderFactory

/** The source has nothing usable for this subject, or could not be reached. */
class ContentSourceException(message: String, cause: Throwable? = null) : RuntimeException(message, cause)

/** Reads openFDA, MedlinePlus and RxNorm, keeping only what belongs in a question prompt. */
@Component
class ContentSourceClient(
    @Value("\${nclex.cache.fda-base-url:https://api.fda.gov}") private val fdaBaseUrl: String,
    @Value("\${nclex.cache.medlineplus-search-base-url:https://wsearch.nlm.nih.gov}") private val medlinePlusBaseUrl: String,
    @Value("\${nclex.cache.rxnorm-base-url:https://rxnav.nlm.nih.gov}") private val rxNormBaseUrl: String,
    // MedlinePlus allows 85 requests a minute and openFDA 240.
    @Value("\${nclex.cache.request-pause-ms:750}") private val pauseMs: Long
) {
    private val logger = LoggerFactory.getLogger(javaClass)
    private val mapper = ObjectMapper()

    // Full drug labels run to hundreds of kilobytes each.
    private val webClient = WebClient.builder()
        .codecs { it.defaultCodecs().maxInMemorySize(MAX_RESPONSE_BYTES) }
        .build()

    private companion object {
        const val MAX_ATTEMPTS = 3
        const val INITIAL_DELAY_MS = 200L
        val TIMEOUT: Duration = Duration.ofSeconds(30)
        const val MAX_RESPONSE_BYTES = 20 * 1024 * 1024
        const val LABEL_RESULTS = 25
        const val MAX_SECTION_CHARS = 1500
        const val MAX_SUMMARY_CHARS = 3000

        /** Each entry is one wanted section; the first field the label has is used. */
        val LABEL_SECTIONS = listOf(
            listOf("boxed_warning"),
            listOf("indications_and_usage"),
            listOf("contraindications"),
            listOf("warnings_and_cautions", "warnings"),
            listOf("adverse_reactions"),
            listOf("drug_interactions"),
            listOf("dosage_and_administration"),
            listOf("information_for_patients")
        )

        val COMBINATION = Regex("""[,/;+]|\band\b|\bwith\b""", RegexOption.IGNORE_CASE)
        val BLOCK_TAG = Regex("""</?(p|br|div|ul|ol|li|h[1-6]|table|tr|td)\b[^>]*>""", RegexOption.IGNORE_CASE)
        val ANY_TAG = Regex("<[^>]*>")
        val WHITESPACE = Regex("""[\s\u00A0]+""")
    }

    fun fetch(source: String, subject: String): Map<String, Any> = when (source) {
        ContentCatalogue.FDA_LABELS -> fdaLabel(subject)
        ContentCatalogue.MEDLINEPLUS -> healthTopic(subject)
        ContentCatalogue.RXNORM -> drugClasses(subject)
        else -> throw IllegalArgumentException("Unknown content source: $source")
    }

    // ── openFDA ──────────────────────────────────────────────────────

    private fun fdaLabel(name: String): Map<String, Any> {
        val drug = ContentCatalogue.drug(name)
        val terms = ingredients(drug).map { "openfda.generic_name:\"$it\"" } +
            listOfNotNull(
                drug.route?.let { "openfda.route:\"$it\"" },
                drug.indication?.let { "indications_and_usage:\"$it\"" }
            )
        val search = terms.joinToString(" AND ")
        // Prescription labels say the most; over-the-counter drugs only turn up without the filter.
        return bestLabel("$search AND openfda.product_type:\"HUMAN PRESCRIPTION DRUG\"", drug)
            ?: bestLabel(search, drug)
            ?: throw ContentSourceException("No label for this drug")
    }

    private fun ingredients(drug: CatalogueDrug) = drug.ingredients.ifEmpty { listOf(drug.name) }

    private fun bestLabel(search: String, drug: CatalogueDrug): Map<String, Any>? {
        val body = get("$fdaBaseUrl/drug/label.json?search={search}&limit={limit}", search, LABEL_RESULTS)
            ?: return null

        val (label, sections) = mapper.readTree(body).path("results")
            .filter { isFor(it.path("openfda"), drug) }
            .map { it to sections(it) }
            .filter { (_, sections) -> sections.isNotEmpty() }
            .maxByOrNull { (_, sections) -> sections.size }
            ?: return null

        return buildMap {
            put("generic_name", label.path("openfda").path("generic_name").path(0).asText())
            label.path("effective_time").asText().takeIf { it.isNotBlank() }?.let { put("effective_time", it) }
            putAll(sections)
        }
    }

    /** Whether a label is for exactly this drug: its ingredients and no more, by the wanted route. */
    private fun isFor(openFda: JsonNode, drug: CatalogueDrug): Boolean {
        val genericName = openFda.path("generic_name").path(0).asText()
        val ingredients = ingredients(drug)
        return ingredients.all { Regex("""\b${Regex.escape(it)}\b""", RegexOption.IGNORE_CASE).containsMatchIn(genericName) } &&
            (drug.ingredients.isNotEmpty() || !COMBINATION.containsMatchIn(genericName)) &&
            openFda.path("substance_name").size() <= ingredients.size &&
            (drug.route == null || openFda.path("route").any { it.asText().equals(drug.route, ignoreCase = true) })
    }

    private fun sections(label: JsonNode): Map<String, String> =
        LABEL_SECTIONS.mapNotNull { fields ->
            fields.firstNotNullOfOrNull { field ->
                val text = label.path(field).joinToString(" ") { it.asText() }
                    .replace(WHITESPACE, " ").trim()
                if (text.isEmpty()) null else field to text.take(MAX_SECTION_CHARS)
            }
        }.toMap()

    // ── RxNorm ───────────────────────────────────────────────────────

    /** A combination has the classes of all its ingredients. */
    private fun drugClasses(name: String): Map<String, Any> {
        val drug = ContentCatalogue.drug(name)
        val rxNormNames = drug.rxNormName?.let(::listOf) ?: ingredients(drug)
        val classes = rxNormNames.flatMap(::ingredientClasses).distinct()
        if (classes.isEmpty()) throw ContentSourceException("No drug class found")
        return mapOf("drug" to name, "drugClasses" to classes)
    }

    // ATC also returns the classes of combination products that contain the drug, so the label's
    // own class is asked for first, and ATC only counts where it speaks of the drug alone.
    private fun ingredientClasses(drug: String): List<String> =
        classNames(drug, "relaSource=FDASPL&relas=has_epc") { true }.ifEmpty {
            classNames(drug, "relaSource=ATC") {
                it.path("tty").asText() == "IN" && it.path("name").asText().equals(drug, ignoreCase = true)
            }
        }

    private fun classNames(drug: String, relation: String, wanted: (JsonNode) -> Boolean): List<String> {
        val body = get("$rxNormBaseUrl/REST/rxclass/class/byDrugName.json?drugName={drug}&$relation", drug)
            ?: return emptyList()
        return mapper.readTree(body).path("rxclassDrugInfoList").path("rxclassDrugInfo")
            .filter { wanted(it.path("minConcept")) }
            .map { it.path("rxclassMinConceptItem").path("className").asText() }
            .filter { it.isNotBlank() }
            .distinct()
    }

    // ── MedlinePlus ──────────────────────────────────────────────────

    private fun healthTopic(topic: String): Map<String, Any> {
        val body = get("$medlinePlusBaseUrl/ws/query?db=healthTopics&term={term}&retmax=50", "title:\"$topic\"")
            ?: throw ContentSourceException("No health topic found")

        val documents = parseXml(body).getElementsByTagName("document").elements()
        for (document in documents) {
            val content = document.getElementsByTagName("content").elements()
                .associate { it.getAttribute("name") to it.textContent }
            val title = plainText(content["title"].orEmpty())
            if (!title.equals(topic, ignoreCase = true)) continue

            val summary = plainText(content["FullSummary"].orEmpty())
            if (summary.isEmpty()) break
            return mapOf(
                "title" to title,
                "url" to document.getAttribute("url"),
                "summary" to summary.take(MAX_SUMMARY_CHARS)
            )
        }
        throw ContentSourceException("No health topic with this title and a summary")
    }

    private fun parseXml(xml: String) = DocumentBuilderFactory.newInstance().apply {
        setFeature("http://apache.org/xml/features/disallow-doctype-decl", true)
        setFeature("http://xml.org/sax/features/external-general-entities", false)
        setFeature("http://xml.org/sax/features/external-parameter-entities", false)
        isXIncludeAware = false
        isExpandEntityReferences = false
    }.newDocumentBuilder().parse(InputSource(StringReader(xml)))

    private fun NodeList.elements() = (0 until length).map { item(it) as Element }

    /** Block tags separate words; inline ones, such as the search highlighting, can sit inside one. */
    private fun plainText(html: String): String =
        HtmlUtils.htmlUnescape(html.replace(BLOCK_TAG, " ").replace(ANY_TAG, ""))
            .replace(WHITESPACE, " ")
            .trim()

    // ── HTTP ─────────────────────────────────────────────────────────

    /** The body, or null for a 404. [variables] are encoded as query values. */
    private fun get(url: String, vararg variables: Any): String? {
        var attempt = 1
        while (true) {
            Thread.sleep(pauseMs)
            try {
                return webClient.get()
                    .uri(url, *variables)
                    .retrieve()
                    .bodyToMono(String::class.java)
                    .timeout(TIMEOUT)
                    .block().orEmpty()
            } catch (e: WebClientResponseException.NotFound) {
                return null
            } catch (e: RuntimeException) {
                if (attempt == MAX_ATTEMPTS) {
                    throw ContentSourceException("Failed after $MAX_ATTEMPTS attempts: ${e.message}", e)
                }
                val delayMs = INITIAL_DELAY_MS * (1L shl (attempt - 1))
                logger.debug("Retry {}/{} after {}ms: {}", attempt, MAX_ATTEMPTS, delayMs, e.message)
                Thread.sleep(delayMs)
                attempt++
            }
        }
    }
}
