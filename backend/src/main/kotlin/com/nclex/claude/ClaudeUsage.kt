package com.nclex.claude

private val TOKEN_FIELDS = mapOf(
    "inputTokens" to "input_tokens",
    "outputTokens" to "output_tokens",
    "cacheWriteTokens" to "cache_creation_input_tokens",
    "cacheReadTokens" to "cache_read_input_tokens"
)

/** Audit metadata for what a reply cost: empty unless it has a `usage` object. */
fun claudeUsageMetadata(model: Any?, usage: Any?): Map<String, Any> {
    if (usage !is Map<*, *>) return emptyMap()
    return buildMap {
        if (model is String) put("model", model)
        TOKEN_FIELDS.forEach { (name, field) -> (usage[field] as? Number)?.let { put(name, it.toLong()) } }
    }
}
