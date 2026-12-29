package com.nclex.repository

import com.nclex.model.WithdrawnRationale
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.data.jpa.repository.Modifying
import org.springframework.data.jpa.repository.Query
import org.springframework.data.repository.query.Param

interface WithdrawnRationaleRepository : JpaRepository<WithdrawnRationale, String> {
    @Modifying
    @Query(
        value = "INSERT INTO withdrawn_rationales (rationale_hash) VALUES (:hash) ON CONFLICT DO NOTHING",
        nativeQuery = true
    )
    fun withdraw(@Param("hash") hash: String): Int

    @Modifying
    @Query("DELETE FROM WithdrawnRationale w WHERE w.rationaleHash = :hash")
    fun reinstate(@Param("hash") hash: String): Int
}
