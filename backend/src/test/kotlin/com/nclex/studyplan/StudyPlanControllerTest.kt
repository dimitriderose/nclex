package com.nclex.studyplan

import com.nclex.exception.UnauthorizedException
import com.nclex.exception.ValidationException
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import jakarta.servlet.http.HttpServletRequest
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset
import java.util.UUID

class StudyPlanControllerTest {

    private val service: StudyPlanService = mockk()
    private val request: HttpServletRequest = mockk()
    private val controller = StudyPlanController(service)
    private val userId = UUID.randomUUID()
    private val plan: StudyPlan = mockk()
    private val newYork = ZoneId.of("America/New_York")

    @BeforeEach
    fun setUp() {
        every { request.getAttribute("userId") } returns userId
        every { service.getPlan(userId, any(), any()) } returns plan
        every { service.updatePreferences(userId, any(), any(), any(), any()) } returns plan
    }

    @Test
    fun `returns the plan for the signed-in student and their zone`() {
        assertThat(controller.getPlan("America/New_York", request).body).isSameAs(plan)
        verify { service.getPlan(userId, newYork, any()) }
    }

    @Test
    fun `saves an exam date and study time`() {
        val body = StudyPreferencesRequest("2027-01-15", 60)

        assertThat(controller.updatePreferences(body, "America/New_York", request).body).isSameAs(plan)
        verify { service.updatePreferences(userId, LocalDate.parse("2027-01-15"), 60, newYork, any()) }
    }

    @Test
    fun `passes on a cleared exam date`() {
        controller.updatePreferences(StudyPreferencesRequest(null, 15), "UTC", request)
        verify { service.updatePreferences(userId, null, 15, ZoneId.of("UTC"), any()) }
    }

    @Test
    fun `a zone Java doesn't know counts as UTC`() {
        controller.getPlan("Etc/Unknown", request)
        verify { service.getPlan(userId, ZoneOffset.UTC, any()) }
    }

    @Test
    fun `rejects a bad date and a missing study time`() {
        assertThatThrownBy { controller.updatePreferences(StudyPreferencesRequest("15/01/2027", 30), "UTC", request) }
            .isInstanceOf(ValidationException::class.java)
        assertThatThrownBy { controller.updatePreferences(StudyPreferencesRequest("2027-01-15"), "UTC", request) }
            .isInstanceOf(ValidationException::class.java)
    }

    @Test
    fun `requires a signed-in student`() {
        every { request.getAttribute("userId") } returns null

        assertThatThrownBy { controller.getPlan("UTC", request) }.isInstanceOf(UnauthorizedException::class.java)
    }
}
