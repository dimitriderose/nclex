package com.nclex.voice

import com.nclex.model.ExamStatus
import com.nclex.repository.ExamSessionRepository
import java.time.Duration
import java.time.Instant
import java.util.UUID

/** Whether the student has an exam whose clock is still running. */
fun ExamSessionRepository.hasExamInProgress(userId: UUID): Boolean {
    val exam = findFirstByUserIdAndStatusOrderByCreatedAtDesc(userId, ExamStatus.IN_PROGRESS) ?: return false
    return exam.startedAt.plus(Duration.ofMinutes(exam.timeLimitMinutes.toLong())).isAfter(Instant.now())
}
