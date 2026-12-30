package com.nclex.admin

import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import com.nclex.exception.ConflictException
import com.nclex.exception.NotFoundException
import com.nclex.exception.ValidationException
import com.nclex.flashcard.hashRationale
import com.nclex.model.GeneratedQuestion
import com.nclex.model.QuestionReport
import com.nclex.ngn.CaseTemplate
import com.nclex.ngn.NGNCaseStudyService
import com.nclex.question.AnswerChecker
import com.nclex.question.CalculationDTO
import com.nclex.question.GeneratedQuestionResponse
import com.nclex.question.QuestionOptionDTO
import com.nclex.question.buildCorrectAnswer
import com.nclex.question.toResponse
import com.nclex.repository.FlaggedQuestionRepository
import com.nclex.repository.GeneratedQuestionRepository
import com.nclex.repository.PulledCaseStudyRepository
import com.nclex.repository.QuestionReportRepository
import com.nclex.repository.UserRepository
import com.nclex.repository.WithdrawnRationaleRepository
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.UUID

private const val MAX_STEM_LENGTH = 10_000
private const val MAX_RATIONALE_LENGTH = 20_000
private const val MAX_OPTION_LENGTH = 2_000
private const val MAX_FORMULA_LENGTH = 2_000
private const val MAX_UNIT_LENGTH = 100

/** The updated report, and what to put in the audit log once the change has committed. */
data class ReportAction(val report: AdminReportDto, val audit: Map<String, Any>)

/** Finds what a report is about, and pulls, restores or corrects it. */
@Service
class ReportedQuestionService(
    private val questionReportRepository: QuestionReportRepository,
    private val generatedQuestionRepository: GeneratedQuestionRepository,
    private val pulledCaseStudyRepository: PulledCaseStudyRepository,
    private val flaggedQuestionRepository: FlaggedQuestionRepository,
    private val withdrawnRationaleRepository: WithdrawnRationaleRepository,
    private val caseStudyService: NGNCaseStudyService,
    private val answerChecker: AnswerChecker,
    private val userRepository: UserRepository
) {
    private val mapper = jacksonObjectMapper()

    private sealed interface Target {
        data class Bank(val row: GeneratedQuestion) : Target
        data class Case(val case: CaseTemplate) : Target
        data object None : Target
    }

    /** Targets by report id, loading the bank rows together. */
    fun targets(reports: List<QuestionReport>): Map<UUID, ReportTargetDto> {
        val rows = generatedQuestionRepository.findAllById(reports.mapNotNull { bankId(it.questionData) }.distinct())
            .associateBy { it.id }
        val pulledCases by lazy { pulledCaseStudyRepository.findCaseIds().toSet() }
        return reports.associate { report ->
            val data = report.questionData
            val target = bankId(data)?.let { rows[it] }?.let(Target::Bank) ?: caseTarget(data)
            report.id to describe(target, data) { pulledCases }
        }
    }

    fun target(report: QuestionReport): ReportTargetDto = targets(listOf(report)).getValue(report.id)

    /** Whether it is being served, or a bank question could still pass its answer check and be. */
    fun mayStillBeServed(report: QuestionReport): Boolean {
        val row = bankId(report.questionData)?.let { generatedQuestionRepository.findById(it).orElse(null) }
            ?: return target(report).inUse
        return row.pulledAt == null && row.answerCheck != GeneratedQuestion.ANSWER_CHECK_FAILED
    }

    @Transactional
    fun pull(reportId: UUID, reviewNotes: String?): ReportAction {
        val report = find(reportId)
        val now = now()
        return when (val target = lockTarget(report)) {
            is Target.Bank -> {
                if (target.row.pulledAt != null) throw ConflictException("This question has already been pulled")
                generatedQuestionRepository.setPulledAt(target.row.id, now)
                withdrawnRationaleRepository.withdraw(hashRationale(target.row.rationale))
                questionReportRepository.fixForQuestion(reportId, target.row.id.toString(), reviewNotes, now)
                action(reportId, "questionId" to target.row.id.toString())
            }
            is Target.Case -> {
                if (pulledCaseStudyRepository.pull(target.case.id, now) == 0) {
                    throw ConflictException("This case study has already been pulled")
                }
                target.case.questions.forEach { withdrawnRationaleRepository.withdraw(hashRationale(it.rationale)) }
                questionReportRepository.fixForCase(
                    reportId, target.case.title, target.case.questions.map { it.id }, reviewNotes, now
                )
                action(reportId, "caseId" to target.case.id)
            }
            Target.None -> throw notStored()
        }
    }

    @Transactional
    fun restore(reportId: UUID): ReportAction {
        val report = find(reportId)
        val now = now()
        return when (val target = lockTarget(report)) {
            is Target.Bank -> {
                val pulledAt = target.row.pulledAt ?: throw ConflictException("This question has not been pulled")
                generatedQuestionRepository.setPulledAt(target.row.id, null)
                withdrawnRationaleRepository.reinstate(hashRationale(target.row.rationale))
                questionReportRepository.reopenForQuestion(target.row.id.toString(), pulledAt, now)
                action(reportId, "questionId" to target.row.id.toString())
            }
            is Target.Case -> {
                val pulled = pulledCaseStudyRepository.findById(target.case.id).orElse(null)
                if (pulled == null || pulledCaseStudyRepository.restore(target.case.id) == 0) {
                    throw ConflictException("This case study has not been pulled")
                }
                target.case.questions.forEach { withdrawnRationaleRepository.reinstate(hashRationale(it.rationale)) }
                questionReportRepository.reopenForCase(
                    target.case.title, target.case.questions.map { it.id }, pulled.pulledAt, now
                )
                action(reportId, "caseId" to target.case.id)
            }
            Target.None -> throw notStored()
        }
    }

    @Transactional
    fun correct(reportId: UUID, request: CorrectQuestionRequest): ReportAction {
        val report = find(reportId)
        val row = when (val target = lockTarget(report)) {
            is Target.Bank -> target.row
            is Target.Case -> throw ConflictException("Built-in case studies can be pulled but not corrected here")
            Target.None -> throw notStored()
        }
        if (request.correctedAt != row.correctedAt) {
            throw ConflictException(
                "This question was corrected while you had it open. Close this and open it again."
            )
        }
        val corrected = corrected(row.toResponse(), request)
        val now = now()

        val options = corrected.options.map { mapOf("id" to it.id, "text" to it.text, "isCorrect" to it.isCorrect) }
        val correctAnswer = buildCorrectAnswer(corrected)
        generatedQuestionRepository.applyCorrection(
            row.id, corrected.stem, mapper.writeValueAsString(options),
            mapper.writeValueAsString(correctAnswer), corrected.rationale, now
        )
        val copy = buildMap {
            put("stem", corrected.stem)
            put("options", options)
            put("rationale", corrected.rationale)
            correctAnswer["calculation"]?.let { put("calculation", it) }
        }
        flaggedQuestionRepository.updateCopies(row.id, mapper.writeValueAsString(copy))
        if (corrected.rationale != row.rationale) {
            withdrawnRationaleRepository.withdraw(hashRationale(row.rationale))
        }
        withdrawnRationaleRepository.reinstate(hashRationale(corrected.rationale))
        questionReportRepository.fixForQuestion(reportId, row.id.toString(), request.reviewNotes, now)

        val previous = buildMap {
            put("stem", row.stem)
            put("options", row.options)
            put("rationale", row.rationale)
            row.correctAnswer["calculation"]?.let { put("calculation", it) }
        }
        return action(reportId, "questionId" to row.id.toString(), "before" to previous)
    }

    /** [current] with the request's changes, or a [ValidationException]. */
    private fun corrected(
        current: GeneratedQuestionResponse,
        request: CorrectQuestionRequest
    ): GeneratedQuestionResponse {
        fun required(value: String?, name: String, max: Int): String {
            val text = value?.trim() ?: throw ValidationException("$name is required")
            if (text.length > max) throw ValidationException("$name must be at most $max characters")
            return text
        }

        val sent = request.options?.filterNotNull() ?: throw ValidationException("options is required")
        val byId = sent.associateBy { it.id }
        val ids = current.options.map { it.id }
        if (sent.size != request.options.size || sent.size != ids.size || byId.keys != ids.toSet()) {
            throw ValidationException("The options must be the question's own: none added, removed or renamed")
        }
        val options = ids.map { id ->
            val option = byId.getValue(id)
            val text = required(option.text, "Option text", MAX_OPTION_LENGTH)
            if (text.isEmpty()) throw ValidationException("Option text is required")
            QuestionOptionDTO(id, text, option.isCorrect ?: throw ValidationException("isCorrect is required"))
        }

        val dosage = current.type == "dosage"
        if (dosage != (request.calculation != null)) {
            throw ValidationException(
                if (dosage) "A dosage question needs a calculation" else "Only dosage questions have a calculation"
            )
        }
        val calculation = request.calculation?.let {
            val tolerance = it.tolerance
            if (tolerance != null && !(tolerance.isFinite() && tolerance > 0)) {
                throw ValidationException("tolerance must be above 0, or blank for the default")
            }
            CalculationDTO(
                formula = required(it.formula ?: "", "formula", MAX_FORMULA_LENGTH),
                correctAnswer = it.correctAnswer ?: throw ValidationException("correctAnswer is required"),
                unit = required(it.unit, "unit", MAX_UNIT_LENGTH),
                tolerance = tolerance
            )
        }

        val question = current.copy(
            stem = required(request.stem, "stem", MAX_STEM_LENGTH),
            options = options,
            rationale = required(request.rationale, "rationale", MAX_RATIONALE_LENGTH),
            calculation = calculation
        )
        answerChecker.structuralProblem(question)?.let { throw ValidationException(it) }
        return question
    }

    private fun find(reportId: UUID): QuestionReport = questionReportRepository.findById(reportId)
        .orElseThrow { NotFoundException("Report not found: $reportId") }

    private fun action(reportId: UUID, vararg metadata: Pair<String, Any>): ReportAction {
        val report = find(reportId)
        val reporter = report.userId?.let { userRepository.findById(it).orElse(null) }?.let { reporterLabel(it.email) }
        val dto = AdminReportDto.from(report, questionReportRepository.countMatching(reportId), target(report), reporter)
        return ReportAction(dto, mapOf("reportId" to reportId.toString(), *metadata))
    }

    // To the microsecond, as the database keeps it, so that stored and compared values are equal.
    private fun now(): Instant = Instant.now().truncatedTo(ChronoUnit.MICROS)

    private fun notStored() = ConflictException("This question is not stored, so there is nothing to change")

    /** A bank row is locked until the transaction ends. */
    private fun lockTarget(report: QuestionReport): Target =
        bankId(report.questionData)?.let { generatedQuestionRepository.findByIdForUpdate(it) }?.let(Target::Bank)
            ?: caseTarget(report.questionData)

    // questionData is whatever a student sent, so every value is checked before use.
    private fun bankId(data: Map<*, *>): UUID? {
        val text = data["id"] as? String ?: return null
        // Only the canonical form, which is what the reports on one question are matched by.
        return runCatching { UUID.fromString(text) }.getOrNull()?.takeIf { it.toString() == text }
    }

    private fun caseTarget(data: Map<*, *>): Target {
        val caseTitle = data["caseTitle"] as? String ?: return Target.None
        val questionId = data["id"] as? String ?: return Target.None
        return caseStudyService.findBuiltInCase(caseTitle, questionId)?.let(Target::Case) ?: Target.None
    }

    private fun describe(target: Target, data: Map<*, *>, pulledCases: () -> Set<String>): ReportTargetDto =
        when (target) {
            is Target.Bank -> {
                val row = target.row
                val current = row.toResponse()
                val pulled = row.pulledAt != null
                val calculation = current.calculation.takeIf { row.questionType == "dosage" }
                ReportTargetDto(
                    kind = TargetKind.BANK,
                    inUse = !pulled && row.answerCheck == GeneratedQuestion.ANSWER_CHECK_PASSED,
                    pulled = pulled,
                    question = TargetQuestionDto(
                        current.type, current.stem, current.options, current.rationale, row.ncjmmStep,
                        // A stored 0 means no tolerance was given.
                        calculation?.let { if (it.tolerance == 0.0) it.copy(tolerance = null) else it },
                        row.correctedAt
                    ),
                    changedSinceReport = differs(data, current, calculation)
                )
            }
            is Target.Case -> {
                val pulled = target.case.id in pulledCases()
                ReportTargetDto(TargetKind.CASE, inUse = !pulled, pulled = pulled)
            }
            Target.None -> ReportTargetDto(TargetKind.NONE, inUse = false, pulled = false)
        }

    /** Whether the bank question no longer matches the copy the student reported. */
    private fun differs(data: Map<*, *>, current: GeneratedQuestionResponse, calculation: CalculationDTO?): Boolean {
        if (data["stem"] != current.stem || data["rationale"] != current.rationale) return true

        // Exam reports mark the answer in correctAnswer rather than on each option.
        val answer = data["correctAnswer"] as? Map<*, *>
        val correctIds = answer?.get("correctOptionIds") as? List<*>
        val reported = (data["options"] as? List<*>)?.map { item ->
            val option = item as? Map<*, *>
            val id = option?.get("id")
            Triple(id, option?.get("text"), option?.get("isCorrect") as? Boolean ?: correctIds?.contains(id))
        } ?: return true
        val now = current.options.map { Triple<Any?, Any?, Boolean?>(it.id, it.text, it.isCorrect) }
        if (reported.size != now.size || reported.toSet() != now.toSet()) return true

        if (calculation == null) return false
        val copy = (data["calculation"] ?: answer?.get("calculation")) as? Map<*, *> ?: return true
        return copy["formula"] != calculation.formula || copy["unit"] != calculation.unit ||
            (copy["correctAnswer"] as? Number)?.toDouble() != calculation.correctAnswer ||
            ((copy["tolerance"] as? Number)?.toDouble() ?: 0.0) != (calculation.tolerance ?: 0.0)
    }
}
