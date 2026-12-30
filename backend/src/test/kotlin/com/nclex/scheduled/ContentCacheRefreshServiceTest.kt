package com.nclex.scheduled

import com.nclex.audit.AuditLogger
import com.nclex.content.ContentCatalogue
import com.nclex.model.AuditLog
import com.nclex.model.ContentCache
import com.nclex.repository.ContentCacheRepository
import com.nclex.scheduled.FakeContentSources.Companion.classes
import com.nclex.scheduled.FakeContentSources.Companion.document
import com.nclex.scheduled.FakeContentSources.Companion.drugClass
import com.nclex.scheduled.FakeContentSources.Companion.label
import com.nclex.scheduled.FakeContentSources.Companion.labels
import com.nclex.scheduled.FakeContentSources.Companion.searchResult
import com.nclex.scheduled.FakeContentSources.Reply
import io.mockk.*
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import java.time.Duration
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

class ContentCacheRefreshServiceTest {

    private val sources = FakeContentSources()
    private val rows = mutableMapOf<String, ContentCache>()
    private val repository: ContentCacheRepository = mockk()
    private val auditLogger: AuditLogger = mockk()
    private val audited = slot<Map<String, Any>>()
    private val service = ContentCacheRefreshService(repository, auditLogger, sources.client())

    @BeforeEach
    fun setUp() {
        every { auditLogger.log(any(), any(), any(), any(), capture(audited)) } returns AuditLog(eventType = "test")
        every { repository.findByContentKey(any()) } answers { rows[firstArg()] }
        every { repository.save(any()) } answers { firstArg<ContentCache>().also { rows[it.contentKey] = it } }
        every { repository.deleteExpired(any()) } returns 2
        every { repository.deleteKeysNotIn(any()) } returns 1
    }

    @AfterEach
    fun stop() = sources.stop()

    private fun adminRefresh(source: String?) {
        assertThat(service.reserve()).isTrue()
        service.refreshReserved(source)
    }

    private fun row(key: String, source: String, expiresIn: Duration, data: Map<String, Any> = mapOf("old" to "text")) {
        rows[key] = ContentCache(contentKey = key, source = source, data = data, expiresAt = Instant.now() + expiresIn)
    }

    @Suppress("UNCHECKED_CAST")
    private fun result(source: String) =
        (audited.captured["results"] as List<Map<String, Any>>).single { it["source"] == source }

    private val withClass = ContentCatalogue.subjects("rxnorm")

    /** A combination asks RxNorm once for each ingredient. */
    private val classRequests = withClass.map(ContentCatalogue::drug)
        .sumOf { if (it.rxNormName != null) 1 else maxOf(1, it.ingredients.size) }

    private fun daysLeft(key: String) = ChronoUnit.HOURS.between(Instant.now(), rows.getValue(key).expiresAt) / 24.0

    // ── Happy paths ──────────────────────────────────────────────────

    @Test
    fun `drug labels are stored by section, trimmed, under the source's own key`() {
        sources.override = {
            Reply(
                body = labels(
                    label(
                        "METOPROLOL TARTRATE",
                        sections = mapOf(
                            "boxed_warning" to listOf("Do not stop", "suddenly."),
                            "warnings" to listOf("x".repeat(5000)),
                            "description" to listOf("Chemistry nobody needs")
                        )
                    )
                )
            )
        }

        adminRefresh("fda_labels")

        val saved = rows.getValue("fda_labels:metoprolol")
        assertThat(saved.source).isEqualTo("fda_labels")
        assertThat(saved.data.keys).containsExactlyInAnyOrder("generic_name", "effective_time", "boxed_warning", "warnings")
        assertThat(saved.data["boxed_warning"]).isEqualTo("Do not stop suddenly.")
        assertThat(saved.data["effective_time"]).isEqualTo("20240115")
        assertThat(saved.data["warnings"] as String).hasSize(1500)
        assertThat(saved.ttlDays).isEqualTo(90)
        assertThat(daysLeft(saved.contentKey)).isBetween(89.0, 90.0)
    }

    @Test
    fun `the label search quotes and encodes the name and asks for prescription drugs first`() {
        adminRefresh("fda_labels")

        val request = sources.requests.first { "potassium" in it.query.getValue("search") }
        assertThat(request.query["search"])
            .isEqualTo("openfda.generic_name:\"potassium chloride\" AND openfda.product_type:\"HUMAN PRESCRIPTION DRUG\"")
        assertThat(request.query["limit"]).isEqualTo("25")
        assertThat(request.rawQuery).contains("%22potassium%20chloride%22")
    }

    @Test
    fun `drug classes are the label's own, stored once each, and ATC is not asked`() {
        sources.override = {
            Reply(
                body = classes(
                    drugClass("Angiotensin Converting Enzyme Inhibitor", "lisinopril"),
                    drugClass("Angiotensin Converting Enzyme Inhibitor", "lisinopril anhydrous", tty = "PIN"),
                    drugClass("Other Class", "lisinopril anhydrous", tty = "PIN")
                )
            )
        }

        adminRefresh("rxnorm")

        assertThat(rows.getValue("rxnorm:lisinopril").data["drugClasses"])
            .isEqualTo(listOf("Angiotensin Converting Enzyme Inhibitor", "Other Class"))
        assertThat(rows.getValue("rxnorm:lisinopril").ttlDays).isEqualTo(180)
        assertThat(rows).hasSize(withClass.size)
        assertThat(sources.requests).hasSize(classRequests)
        assertThat(sources.requests.first().query).containsEntry("relaSource", "FDASPL").containsEntry("relas", "has_epc")
    }

    @Test
    fun `without a label class, ATC counts only for the drug on its own`() {
        sources.override = {
            val drug = it.query.getValue("drugName")
            when {
                it.query["relaSource"] == "FDASPL" -> Reply(body = classes())
                else -> Reply(
                    body = classes(
                        drugClass("Renin-inhibitors", "aliskiren / $drug", tty = "MIN", relaSource = "ATC"),
                        drugClass("Salt of it", "$drug sodium", tty = "PIN", relaSource = "ATC"),
                        drugClass("Another drug's", "aliskiren", relaSource = "ATC"),
                        drugClass("Anilides", drug.replaceFirstChar(Char::uppercase), relaSource = "ATC")
                    )
                )
            }
        }

        adminRefresh("rxnorm")

        assertThat(rows.getValue("rxnorm:acetaminophen").data["drugClasses"]).isEqualTo(listOf("Anilides"))
        assertThat(sources.requests.take(2).map { it.query["relaSource"] }).containsExactly("FDASPL", "ATC")
    }

    @Test
    fun `a drug ATC only knows in combinations gets no class`() {
        sources.override = {
            when {
                it.query["relaSource"] == "FDASPL" -> Reply(body = classes())
                else -> Reply(body = classes(drugClass("Renin-inhibitors", "aliskiren / x", "MIN", "ATC")))
            }
        }

        adminRefresh("rxnorm")

        assertThat(rows).isEmpty()
        assertThat(result("rxnorm")["failed"]).isEqualTo(withClass.size)
    }

    @Test
    fun `health topics are stored as plain text from the document with that title`() {
        adminRefresh("medlineplus")

        val saved = rows.getValue("medlineplus:Heart Failure")
        assertThat(saved.data["title"]).isEqualTo("Heart Failure")
        assertThat(saved.data["url"]).isEqualTo("https://medlineplus.gov/topic.html")
        assertThat(saved.data["summary"]).isEqualTo("What is it? About Heart Failure. One & two")
        assertThat(saved.ttlDays).isEqualTo(30)
        assertThat(rows).hasSize(ContentCatalogue.HEALTH_TOPICS.values.sumOf { it.size })
        assertThat(sources.requests.map { it.query["term"] }).contains("title:\"Heart Failure\"")
        // "Pain" comes well down its own search results.
        assertThat(sources.requests.map { it.query["retmax"] }).containsOnly("50")
    }

    @Test
    fun `a long summary is trimmed`() {
        sources.override = { Reply(body = searchResult(document("Falls", "<p>${"word ".repeat(2000)}</p>"))) }

        adminRefresh("medlineplus")

        assertThat(rows.getValue("medlineplus:Falls").data["summary"] as String).hasSize(3000)
    }

    // ── Choosing a label ─────────────────────────────────────────────

    @Test
    fun `combination labels are passed over for the single ingredient with the most sections`() {
        val three = mapOf(
            "indications_and_usage" to listOf("a"),
            "contraindications" to listOf("b"),
            "adverse_reactions" to listOf("c")
        )
        sources.override = {
            Reply(
                body = labels(
                    label("METOPROLOL TARTRATE AND HYDROCHLOROTHIAZIDE", sections = three),
                    label("METOPROLOL, AMLODIPINE", sections = three),
                    label("METOPROLOL", substances = listOf("METOPROLOL", "DEXTROSE"), sections = three),
                    label("ESMOLOL", sections = three),
                    label("METOPROLOL TARTRATE", sections = mapOf("indications_and_usage" to listOf("a"))),
                    label("METOPROLOL SUCCINATE", sections = three)
                )
            )
        }

        adminRefresh("fda_labels")

        assertThat(rows.getValue("fda_labels:metoprolol").data["generic_name"]).isEqualTo("METOPROLOL SUCCINATE")
    }

    @Test
    fun `an over-the-counter drug is found without the prescription filter`() {
        sources.override = {
            when {
                "product_type" in it.query.getValue("search") -> Reply(404, """{"error":{"code":"NOT_FOUND"}}""")
                else -> null
            }
        }

        adminRefresh("fda_labels")

        assertThat(rows.getValue("fda_labels:ibuprofen").data["generic_name"]).isEqualTo("IBUPROFEN TARTRATE")
        assertThat(result("fda_labels")["failed"]).isEqualTo(0)
    }

    // ── Failures ─────────────────────────────────────────────────────

    @Test
    fun `a 404 is not retried and saves nothing`() {
        sources.override = { Reply(404) }

        adminRefresh("fda_labels")

        assertThat(rows).isEmpty()
        assertThat(sources.requests).hasSize(2 * ContentCatalogue.DRUGS.size)
        assertThat(result("fda_labels")["failed"]).isEqualTo(ContentCatalogue.DRUGS.size)
    }

    @Test
    fun `a server error is retried`() {
        sources.override = { if (sources.requests.size == 1) Reply(500) else null }

        adminRefresh("rxnorm")

        assertThat(rows).hasSize(withClass.size)
        assertThat(sources.requests).hasSize(classRequests + 1)
        assertThat(result("rxnorm")["failed"]).isEqualTo(0)
    }

    @Test
    fun `one failing subject does not stop the rest, and is reported`() {
        sources.override = { if (it.query["drugName"] == "lisinopril") Reply(500) else null }

        adminRefresh("rxnorm")

        assertThat(rows).hasSize(withClass.size - 1).doesNotContainKey("rxnorm:lisinopril")
        assertThat(sources.requests.count { it.query["drugName"] == "lisinopril" }).isEqualTo(3)
        assertThat(result("rxnorm")["success"]).isEqualTo(withClass.size - 1)
        assertThat(result("rxnorm")["failed"]).isEqualTo(1)
        assertThat(result("rxnorm")["errors"].toString()).contains("rxnorm:lisinopril")
    }

    @Test
    fun `empty, malformed and unusable answers never replace good text`() {
        val bad = mapOf(
            "fda_labels" to listOf("", "{", "{}", """{"results":[]}""", labels(label("METOPROLOL", sections = emptyMap()))),
            "rxnorm" to listOf("", "{", "{}", classes()),
            "medlineplus" to listOf(
                "",
                "<nlmSearchResult><list>",
                searchResult(),
                searchResult(document("Falls in Children", "text")),
                searchResult(document("Falls", "<p> </p>"))
            )
        )
        val keys = mapOf("fda_labels" to "metoprolol", "rxnorm" to "metoprolol", "medlineplus" to "Falls")
        keys.forEach { (source, subject) -> row("$source:$subject", source, Duration.ofDays(1)) }

        bad.forEach { (source, bodies) ->
            bodies.forEach { body ->
                sources.override = { Reply(body = body) }

                adminRefresh(source)

                assertThat(result(source)["success"]).describedAs("$source: $body").isEqualTo(0)
            }
        }

        verify(exactly = 0) { repository.save(any()) }
    }

    @Test
    fun `a document type declaration is refused, so entities are never read`() {
        val xml = searchResult(document("Falls", "text"))
            .replace("?>", """?><!DOCTYPE nlmSearchResult [<!ENTITY secret SYSTEM "file:///etc/passwd">]>""")
        sources.override = { Reply(body = xml) }

        adminRefresh("medlineplus")

        assertThat(rows).isEmpty()
        assertThat(result("medlineplus")["errors"].toString()).contains("DOCTYPE")
    }

    // ── What gets refetched ──────────────────────────────────────────

    @Test
    fun `the scheduled run fetches only missing rows and rows expiring within 7 days`() {
        ContentCatalogue.SOURCES.forEach { source ->
            ContentCatalogue.subjects(source).forEach { row("$source:$it", source, Duration.ofDays(8)) }
        }
        rows.remove("rxnorm:warfarin")
        row("rxnorm:heparin", "rxnorm", Duration.ofDays(6))
        row("rxnorm:insulin glargine", "rxnorm", Duration.ofDays(-1))

        service.refreshAllSources()

        assertThat(sources.requests.map { it.query["drugName"] })
            .containsExactlyInAnyOrder("warfarin", "heparin", "insulin glargine")
        verify { repository.deleteExpired(any()) }
    }

    @Test
    fun `the scheduled run deletes rows outside the catalogue`() {
        val kept = slot<List<String>>()
        every { repository.deleteKeysNotIn(capture(kept)) } returns 0

        service.refreshAllSources()

        assertThat(kept.captured)
            .containsExactlyInAnyOrderElementsOf(
                ContentCatalogue.DRUGS.flatMap(ContentCatalogue::keys) +
                    ContentCatalogue.HEALTH_TOPICS.values.flatten().flatMap(ContentCatalogue::keys)
            )
    }

    @Test
    fun `saving over a row renews its expiry, TTL, text and update time`() {
        val created = Instant.now().minus(100, ChronoUnit.DAYS)
        val old = ContentCache(
            contentKey = "rxnorm:metoprolol", source = "rxnorm", data = mapOf("old" to "text"),
            ttlDays = 7, expiresAt = Instant.now(), createdAt = created, updatedAt = created
        )
        rows[old.contentKey] = old

        service.refreshAllSources()

        val saved = rows.getValue(old.contentKey)
        assertThat(saved.id).isEqualTo(old.id)
        assertThat(saved.createdAt).isEqualTo(created)
        assertThat(saved.updatedAt).isAfter(created)
        assertThat(saved.ttlDays).isEqualTo(180)
        assertThat(saved.data).containsKey("drugClasses")
        assertThat(daysLeft(old.contentKey)).isBetween(179.0, 180.0)
    }

    @Test
    fun `an admin refresh refetches fresh rows of the chosen source only`() {
        row("rxnorm:metoprolol", "rxnorm", Duration.ofDays(150))

        adminRefresh("rxnorm")

        assertThat(rows.getValue("rxnorm:metoprolol").data).containsKey("drugClasses")
        assertThat(sources.requests).allMatch { it.path.startsWith("/REST/") }
        verify(exactly = 0) { repository.deleteExpired(any()) }
        verify(exactly = 0) { repository.deleteKeysNotIn(any()) }
    }

    @Test
    fun `an admin refresh of everything covers all three sources`() {
        adminRefresh(null)

        assertThat(rows.values.map { it.source }.toSet()).containsExactlyInAnyOrderElementsOf(ContentCatalogue.SOURCES)
    }

    // ── One at a time ────────────────────────────────────────────────

    @Test
    fun `only one refresh runs at a time`() {
        val started = CountDownLatch(1)
        val finish = CountDownLatch(1)
        sources.override = {
            started.countDown()
            finish.await(10, TimeUnit.SECONDS)
            null
        }
        val running = thread { service.refreshAllSources() }
        assertThat(started.await(10, TimeUnit.SECONDS)).isTrue()

        assertThat(service.reserve()).isFalse()
        service.refreshAllSources() // returns at once, without fetching
        assertThat(sources.requests).hasSize(1)

        finish.countDown()
        running.join(30_000)
        assertThat(service.reserve()).isTrue()
    }

    @Test
    fun `a run that blows up still lets the next one start`() {
        every { auditLogger.log(any(), any(), any(), any(), any()) } throws IllegalStateException("database is gone")

        runCatching { service.refreshAllSources() }
        assertThat(service.reserve()).isTrue()
        runCatching { service.refreshReserved("rxnorm") }
        assertThat(service.reserve()).isTrue()
    }
}
