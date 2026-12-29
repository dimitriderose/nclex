package com.nclex.repository

import com.nclex.model.NgnResult
import org.springframework.data.jpa.repository.JpaRepository
import java.time.Instant
import java.util.UUID

interface NgnResultRepository : JpaRepository<NgnResult, UUID> {
    fun findByUserId(userId: UUID): List<NgnResult>

    fun countByAnsweredAtGreaterThanEqual(since: Instant): Long

    fun existsByUserIdAndCaseIdAndQuestionId(userId: UUID, caseId: String, questionId: String): Boolean
}
