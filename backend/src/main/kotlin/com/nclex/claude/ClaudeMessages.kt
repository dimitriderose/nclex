package com.nclex.claude

import com.nclex.exception.ExternalServiceException

// Models that predate output_config.effort and answer 400 if it is sent. Listing the old ones
// (rather than the new ones) means a newly released model gets effort without a code change.
private val NO_EFFORT_MODELS = Regex(
    """claude-(3-.*|(haiku-4(-5)?|sonnet-4(-[05])?|opus-4(-[01])?)(-\d{8}|-latest)?)"""
)

/**
 * Messages API request body. There is deliberately no `thinking` field: current models always
 * think and reject attempts to disable it, so effort is the only depth control. Thinking counts
 * toward maxTokens, so callers must leave room for it on top of the reply.
 */
fun claudeRequestBody(
    model: String,
    maxTokens: Int,
    system: String,
    messages: List<Map<String, Any?>>,
    effort: String
): Map<String, Any> {
    val body = mutableMapOf<String, Any>(
        "model" to model,
        "max_tokens" to maxTokens,
        "system" to system,
        "messages" to messages
    )
    if (!NO_EFFORT_MODELS.matches(model)) {
        body["output_config"] = mapOf("effort" to effort)
    }
    return body
}

/**
 * Text of a Messages API reply. A 200 can still be a refusal or a cut-off answer, which must not
 * be treated as a result; and `thinking` blocks come before the `text` blocks, so select by type.
 */
fun claudeReplyText(response: Map<*, *>): String {
    when (response["stop_reason"]) {
        "refusal" -> throw ExternalServiceException("Claude declined to answer this request")
        "max_tokens" -> throw ExternalServiceException("Claude reply was cut off at the max_tokens limit")
    }

    val content = response["content"] as? List<*>
        ?: throw ExternalServiceException("Invalid response format from Claude API")

    val texts = content.filterIsInstance<Map<*, *>>()
        .filter { it["type"] == "text" }
        .mapNotNull { it["text"] as? String }
    if (texts.isEmpty()) throw ExternalServiceException("No text content in Claude response")

    return texts.joinToString("")
}
