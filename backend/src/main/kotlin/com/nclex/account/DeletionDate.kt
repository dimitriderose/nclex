package com.nclex.account

import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale

private val deletionDateFormat = DateTimeFormatter.ofPattern("MMMM d, yyyy", Locale.US).withZone(ZoneOffset.UTC)

/** "January 21, 2027", as shown in error messages and emails. */
fun formatDeletionDate(instant: Instant): String = deletionDateFormat.format(instant)
