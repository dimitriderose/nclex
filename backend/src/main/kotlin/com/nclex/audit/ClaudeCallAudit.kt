package com.nclex.audit

import org.slf4j.LoggerFactory
import org.springframework.beans.factory.ObjectProvider
import org.springframework.beans.factory.annotation.Value
import org.springframework.boot.web.reactive.function.client.WebClientCustomizer
import org.springframework.stereotype.Component
import org.springframework.web.context.request.RequestContextHolder
import org.springframework.web.context.request.ServletRequestAttributes
import org.springframework.web.reactive.function.client.ExchangeFilterFunction
import org.springframework.web.reactive.function.client.WebClient
import org.springframework.web.util.DefaultUriBuilderFactory
import java.util.UUID

/**
 * Logs one CLAUDE_CALL for each request to Claude made through the injected [WebClient.Builder].
 * The chat proxy builds its own client and logs CLAUDE_CHAT.
 */
@Component
class ClaudeCallAudit(
    // Looked up when needed, so building a client does not depend on the database.
    private val auditLogger: ObjectProvider<AuditLogger>,
    @Value("\${nclex.claude.api-url:https://api.anthropic.com/v1/messages}") apiUrl: String
) : WebClientCustomizer {

    private val logger = LoggerFactory.getLogger(javaClass)
    private val claudeUrl = DefaultUriBuilderFactory().expand(apiUrl)

    override fun customize(builder: WebClient.Builder) {
        builder.filter(ExchangeFilterFunction { request, next ->
            if (request.url() == claudeUrl) record()
            next.exchange(request)
        })
    }

    private fun record() {
        try {
            val request = (RequestContextHolder.getRequestAttributes() as? ServletRequestAttributes)?.request
            auditLogger.getObject().log(
                eventType = "CLAUDE_CALL",
                userId = request?.getAttribute("userId") as? UUID,
                metadata = request?.let { mapOf("path" to it.requestURI) } ?: emptyMap()
            )
        } catch (e: Exception) {
            logger.warn("Could not log a Claude call: {}", e.message)
        }
    }
}
