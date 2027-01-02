package com.nclex.repository

import com.nclex.model.AppSettings
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.data.jpa.repository.Query

interface AppSettingsRepository : JpaRepository<AppSettings, Short> {
    @Query("SELECT s.twoFactorRequired FROM AppSettings s WHERE s.id = 1")
    fun twoFactorRequired(): Boolean?
}
