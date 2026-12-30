package com.nclex.scheduled

import com.fasterxml.jackson.databind.ObjectMapper
import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import java.net.URLDecoder
import java.util.Collections
import java.util.concurrent.Executors

/** openFDA, RxNorm, MedlinePlus and Claude on one local port, answering in the shapes the real ones use. */
class FakeContentSources {

    data class Reply(val status: Int = 200, val body: String = "")

    data class Request(val path: String, val query: Map<String, String>, val rawQuery: String, val body: String)

    val requests: MutableList<Request> = Collections.synchronizedList(mutableListOf())

    /** Gives the reply for a request in place of the normal one; null keeps the normal one. */
    @Volatile
    var override: (Request) -> Reply? = { null }

    // Without this each request waits some 40 ms on TCP, and a refresh makes hundreds.
    init {
        System.setProperty("sun.net.httpserver.nodelay", "true")
    }

    private val executor = Executors.newCachedThreadPool()
    private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).also {
        it.createContext("/", ::handle)
        it.executor = executor
        it.start()
    }

    val url get() = "http://127.0.0.1:${server.address.port}"

    fun client() = ContentSourceClient(url, url, url, pauseMs = 0)

    fun reset() {
        requests.clear()
        override = { null }
    }

    fun stop() {
        server.stop(0)
        executor.shutdownNow()
    }

    private fun handle(exchange: HttpExchange) {
        val rawQuery = exchange.requestURI.rawQuery.orEmpty()
        val query = rawQuery.split("&").filter { "=" in it }.associate {
            it.substringBefore("=") to URLDecoder.decode(it.substringAfter("="), Charsets.UTF_8)
        }
        val request = Request(exchange.requestURI.path, query, rawQuery, exchange.requestBody.readBytes().decodeToString())
        requests.add(request)

        val reply = override(request) ?: normalReply(request)
        val bytes = reply.body.toByteArray()
        exchange.sendResponseHeaders(reply.status, if (bytes.isEmpty()) -1 else bytes.size.toLong())
        if (bytes.isNotEmpty()) exchange.responseBody.write(bytes)
        exchange.close()
    }

    private fun normalReply(request: Request): Reply = when (request.path) {
        "/drug/label.json" -> {
            // A label that answers the search: every ingredient asked for, by the route asked for.
            val search = request.query.getValue("search")
            val names = Regex("generic_name:\"([^\"]+)\"").findAll(search).map { it.groupValues[1].uppercase() }.toList()
            val route = Regex("route:\"([^\"]+)\"").find(search)?.groupValues?.get(1)
            Reply(body = labels(label(names.joinToString(" AND ") { "$it TARTRATE" }, names, routes = listOfNotNull(route))))
        }
        "/REST/rxclass/class/byDrugName.json" ->
            Reply(body = classes(drugClass("beta-Adrenergic Blocker", request.query.getValue("drugName"))))
        "/ws/query" -> Reply(body = healthTopics(quoted(request.query.getValue("term"))))
        else -> Reply(status = 500)
    }

    companion object {
        private val mapper = ObjectMapper()

        fun quoted(text: String) = text.substringAfter('"').substringBefore('"')

        fun label(
            genericName: String,
            substances: List<String> = listOf(genericName),
            sections: Map<String, List<String>> = mapOf(
                "indications_and_usage" to listOf("1 INDICATIONS AND USAGE Treatment of hypertension."),
                "warnings_and_cautions" to listOf("5.1 Abrupt cessation can cause angina.")
            ),
            routes: List<String> = emptyList()
        ): Map<String, Any> = sections + mapOf(
            "effective_time" to "20240115",
            "openfda" to mapOf(
                "generic_name" to listOf(genericName),
                "substance_name" to substances,
                "route" to routes,
                "product_type" to listOf("HUMAN PRESCRIPTION DRUG")
            )
        )

        fun labels(vararg labels: Map<String, Any>): String = mapper.writeValueAsString(
            mapOf("meta" to mapOf("results" to mapOf("total" to labels.size)), "results" to labels.toList())
        )

        /** One class of a drug; [name] is the drug or product RxNorm says it belongs to. */
        fun drugClass(className: String, name: String, tty: String = "IN", relaSource: String = "FDASPL") = mapOf(
            "minConcept" to mapOf("rxcui" to "6918", "name" to name, "tty" to tty),
            "rxclassMinConceptItem" to mapOf(
                "classId" to "N0000175556",
                "className" to className,
                "classType" to if (relaSource == "ATC") "ATC1-4" else "EPC"
            ),
            "rela" to if (relaSource == "ATC") "" else "has_epc",
            "relaSource" to relaSource
        )

        /** RxNorm answers `{}` when it has no class. */
        fun classes(vararg entries: Map<String, Any>): String = mapper.writeValueAsString(
            if (entries.isEmpty()) emptyMap()
            else mapOf("rxclassDrugInfoList" to mapOf("rxclassDrugInfo" to entries.toList()))
        )

        private fun escape(html: String) =
            html.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")

        /** One search result; the service highlights the matched words with spans. */
        fun document(title: String, summary: String, url: String = "https://medlineplus.gov/topic.html"): String {
            val highlighted = title.split(" ").joinToString(" ") { """<span class="qt0">$it</span>""" }
            return """
                <document rank="0" url="$url">
                  <content name="title">${escape(highlighted)}</content>
                  <content name="organizationName">National Library of Medicine</content>
                  <content name="FullSummary">${escape(summary)}</content>
                </document>
            """
        }

        fun searchResult(vararg documents: String) = """<?xml version="1.0" encoding="UTF-8"?>
            <nlmSearchResult><term>title</term><count>${documents.size}</count>
            <list num="${documents.size}" start="0">${documents.joinToString("")}</list></nlmSearchResult>"""

        fun healthTopics(topic: String) = searchResult(
            document("$topic in Children", "<p>Not this one.</p>"),
            document(topic, "<h3>What is it?</h3><p>About <span class=\"qt0\">$topic</span>.</p><ul><li>One &amp; two</li></ul>")
        )
    }
}
