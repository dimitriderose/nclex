package com.nclex.exception

import com.nclex.account.formatDeletionDate
import org.springframework.http.HttpStatus
import java.time.Instant
import java.util.UUID

sealed class NclexException(
    override val message: String,
    val status: HttpStatus,
    override val cause: Throwable? = null
) : RuntimeException(message, cause)

class ValidationException(
    message: String,
    cause: Throwable? = null
) : NclexException(message, HttpStatus.BAD_REQUEST, cause)

class UnauthorizedException(
    message: String = "Authentication required",
    cause: Throwable? = null
) : NclexException(message, HttpStatus.UNAUTHORIZED, cause)

/** A wrong or used code. [userId] is whose sign-in it was, for the audit log. */
class WrongCodeException(
    message: String = "That code isn't right. Check it and try again.",
    val userId: UUID? = null
) : NclexException(message, HttpStatus.BAD_REQUEST)

/** The second step of a sign-in can no longer be finished, so it starts again from the password. */
class SecondStepExpiredException(
    message: String = "That took too long. Sign in again."
) : NclexException(message, HttpStatus.BAD_REQUEST)

/** A sign-in with a passkey that is not stored at all. The app then tells the device to drop it. */
class UnknownPasskeyException(
    message: String = "That passkey is no longer on your account. Sign in with your password, " +
        "then create a new one in Settings.",
    cause: Throwable? = null
) : NclexException(message, HttpStatus.UNAUTHORIZED, cause)

class ForbiddenException(
    message: String = "Access denied",
    cause: Throwable? = null
) : NclexException(message, HttpStatus.FORBIDDEN, cause)

class NotFoundException(
    message: String,
    cause: Throwable? = null
) : NclexException(message, HttpStatus.NOT_FOUND, cause)

class ConflictException(
    message: String,
    cause: Throwable? = null
) : NclexException(message, HttpStatus.CONFLICT, cause)

class AccountPendingDeletionException(
    message: String,
    cause: Throwable? = null
) : NclexException(message, HttpStatus.FORBIDDEN, cause) {
    companion object {
        fun scheduledFor(deletionAt: Instant) =
            AccountPendingDeletionException("This account is scheduled for deletion on ${formatDeletionDate(deletionAt)}.")
    }
}

class AccountDeactivatedException(
    message: String = "This account has been deactivated. Contact the site administrator.",
    cause: Throwable? = null
) : NclexException(message, HttpStatus.FORBIDDEN, cause)

/** Only thrown once the password or passkey has proved who is asking. */
class AccountAwaitingApprovalException(
    message: String = "Your account is waiting for approval.",
    cause: Throwable? = null
) : NclexException(message, HttpStatus.FORBIDDEN, cause)

/** A sign-up with a missing, wrong or replaced code. The message never holds the code. */
class SignUpLinkException(
    message: String = "This sign-up link no longer works. Ask whoever runs the app for a new one.",
    cause: Throwable? = null
) : NclexException(message, HttpStatus.FORBIDDEN, cause)

class GoneException(
    message: String,
    cause: Throwable? = null
) : NclexException(message, HttpStatus.GONE, cause)

class RateLimitException(
    message: String = "Too many requests. Please try again later.",
    cause: Throwable? = null
) : NclexException(message, HttpStatus.TOO_MANY_REQUESTS, cause)

open class ExternalServiceException(
    message: String,
    cause: Throwable? = null
) : NclexException(message, HttpStatus.BAD_GATEWAY, cause)
