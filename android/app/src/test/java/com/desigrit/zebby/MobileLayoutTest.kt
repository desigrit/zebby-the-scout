package com.desigrit.zebby

import com.desigrit.zebby.data.*
import com.desigrit.zebby.ui.*
import java.time.LocalDate
import java.time.ZoneId
import org.junit.Assert.*
import org.junit.Test

class MobileLayoutTest {
    private val today = LocalDate.of(2026, 12, 19)
    private val zone = ZoneId.of("America/Los_Angeles")
    private fun plan(stamp: String) = Job.fresh(true).with("updated_at", stamp)

    @Test fun localMidnightAndOlderOnly() {
        val local = plan("2026-12-19T08:00:00Z")
        val yesterday = plan("2026-12-19T07:59:59Z")
        val boundary = plan("2026-12-12T08:00:00Z")
        val old = plan("2026-12-12T07:59:59Z")
        val unknown = plan("not a date")
        val groups = planGroups(listOf(local,yesterday,boundary,old,unknown),today,zone)
        assertEquals(listOf("Today","Last 7 days","Older"),groups.map { it.title })
        assertEquals(listOf(local),groups[0].jobs)
        assertEquals(listOf(yesterday,boundary),groups[1].jobs)
        assertEquals(listOf(old,unknown),groups[2].jobs)
        assertNull(planGroups(listOf(old,unknown),today,zone).single().title)
        assertTrue(planGroups(emptyList(),today,zone).isEmpty())
    }

    @Test fun noGuessingFromEmployerNames() {
        assertEquals(R.drawable.employer_google,employerIcon(" Google LLC "))
        assertEquals(R.drawable.employer_apple,employerIcon("APPLE, Inc."))
        assertEquals(R.drawable.employer_aws,employerIcon("Amazon Web Services"))
        assertEquals(R.drawable.employer_amazon,employerIcon("Amazon.com, Inc."))
        assertEquals(R.drawable.employer_uber,employerIcon("Uber"))
        assertNull(employerIcon("Apple Valley"))
        assertNull(employerIcon("Linear Technology"))
        assertNull(employerIcon("jobs.lever.co"))
        assertNull(employerIcon(""))
    }

    @Test fun filtersPreserveZeroAndNestedStages() {
        val missing = Job.fresh(false).with("team","Design")
        val zero = Job.fresh(false).with("company","GitHub").with("match_strength","0")
        val full = Job.fresh(false).with("company","Google").with("match_strength","95")
            .withStatus(JobStatus.Interview,interview = InterviewType.FullLoop)
        val jobs = listOf(missing,zero,full)
        assertEquals(listOf(full,zero,missing),applicationRows(jobs,"","",null,1))
        assertEquals(listOf(full),applicationRows(jobs,"goo",JobStatus.Interview.label,"Google",0))
        assertEquals(listOf(missing),applicationRows(jobs,"DESIGN","","",0))
    }

    @Test fun lastThirtyDaysIncludesTodayAndExcludesEarlierRows() {
        val jobs = listOf(0L,0L,29L,30L).map { Job.fresh(false).with("applied_date",today.minusDays(it).toString()) }
        val days = activityDays(jobs,today)
        assertEquals(30,days.size)
        assertEquals(2,days.last().total)
        assertEquals(1,days.first().total)
        assertEquals(3,days.sumOf { it.total })
    }

    @Test fun activitySeparatesRollingVolumeFromAllTimeFilters() {
        val current = Job.fresh(false).with("applied_date",today.toString()).with("match_strength","82")
        val old = Job.fresh(false).with("applied_date",today.minusDays(40).toString())
            .with("match_strength","93").withStatus(JobStatus.Offer)
        val undated = Job.fresh(false).with("applied_date","").withStatus(JobStatus.Offer)
        val rows = listOf(current, old, undated)
        val result = ApplicationActivity(rows, today)
        assertEquals(1, result.sent)
        assertEquals(3, result.total)
        assertEquals("88%", result.match)
        assertEquals(2, result.stages[JobStatus.Offer])
        JobStatus.entries.forEach {
            assertEquals(applicationRows(rows, "", it.label, null, 0).size, result.stages[it] ?: 0)
        }
        assertEquals("N/A", ApplicationActivity(listOf(undated), today).match)
        assertEquals("0%", ApplicationActivity(listOf(current.with("match_strength","0")), today).match)
    }
}
