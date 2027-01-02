package com.nclex.twofactor

import com.nclex.model.AppSettings
import com.nclex.repository.AppSettingsRepository
import org.springframework.beans.factory.annotation.Value
import org.springframework.stereotype.Component

/**
 * Whether everyone must use two-factor sign-in, or each person decides. An admin's choice is kept
 * in the database; until there is one, the property applies. Not cached, so a switch counts from
 * the next request.
 */
@Component
class TwoFactorPolicy(
    private val settings: AppSettingsRepository,
    @Value("\${nclex.two-factor.required}") private val requiredByDefault: Boolean
) {
    val required: Boolean
        get() = settings.twoFactorRequired() ?: requiredByDefault

    fun choose(required: Boolean) {
        settings.save(AppSettings(twoFactorRequired = required))
    }
}
