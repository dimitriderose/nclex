package com.nclex.passkey

import com.yubico.webauthn.data.ByteArray
import java.nio.ByteBuffer
import java.util.UUID

private const val UUID_BYTES = 16

/** What an authenticator stores to name the account: the id, which an email change leaves alone. */
fun userHandle(userId: UUID): ByteArray = ByteArray(
    ByteBuffer.allocate(UUID_BYTES)
        .putLong(userId.mostSignificantBits)
        .putLong(userId.leastSignificantBits)
        .array()
)

fun userIdOf(handle: ByteArray): UUID? {
    if (handle.size() != UUID_BYTES) return null
    val buffer = ByteBuffer.wrap(handle.bytes)
    return UUID(buffer.long, buffer.long)
}
