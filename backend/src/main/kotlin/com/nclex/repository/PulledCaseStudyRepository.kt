package com.nclex.repository

import com.nclex.model.PulledCaseStudy
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.data.jpa.repository.Modifying
import org.springframework.data.jpa.repository.Query
import org.springframework.data.repository.query.Param
import java.time.Instant

interface PulledCaseStudyRepository : JpaRepository<PulledCaseStudy, String> {
    @Query("SELECT p.caseId FROM PulledCaseStudy p")
    fun findCaseIds(): List<String>

    /** Returns 0 if the case was already pulled. */
    @Modifying
    @Query(
        value = """
            INSERT INTO pulled_case_studies (case_id, pulled_at) VALUES (:caseId, :pulledAt)
            ON CONFLICT (case_id) DO NOTHING
        """,
        nativeQuery = true
    )
    fun pull(@Param("caseId") caseId: String, @Param("pulledAt") pulledAt: Instant): Int

    /** Returns 0 if the case was not pulled. */
    @Modifying
    @Query("DELETE FROM PulledCaseStudy p WHERE p.caseId = :caseId")
    fun restore(@Param("caseId") caseId: String): Int
}
