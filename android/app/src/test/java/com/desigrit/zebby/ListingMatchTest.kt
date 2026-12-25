package com.desigrit.zebby

import com.desigrit.zebby.data.Job
import com.desigrit.zebby.network.ListingReader
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[35])
class ListingMatchTest {
    private val url="https://www.linkedin.com/jobs/view/4489133558/?trk=share"
    private val markup="""
        <link rel="canonical" href="https://www.linkedin.com/jobs/view/content-discovery-at-roku-4489133558">
        <title>Senior Product Manager - Content Discovery at Roku | LinkedIn Jobs</title>
        <main><section class="top-card-layout">
        <h1 class="top-card-layout__title topcard__title">Senior Product Manager - Content Discovery</h1>
        <div class="topcard__flavor-row"><a class="topcard__org-name-link">Roku</a>
        <span class="topcard__flavor topcard__flavor--bullet">San Jose, CA</span></div>
        <span class="topcard__flavor--bullet topcard__flavor--metadata">200 applicants</span></section>
        <div class="description__text"><section><div class="show-more-less-html__markup">
        <strong>Responsibilities</strong><p>Help viewers find content with recommendations across the home screen.</p>
        <ul><li>Partner with research &amp; design.</li><li>Define success measures.</li></ul>
        </div></section><button>Show more</button></div><article>Other jobs and sign-in prompts</article></main>
    """.trimIndent()
    private suspend fun readListing(html:String,plan:Boolean=false)=
        ListingReader(fakeHttp { 200 to html }).fill(Job.fresh(plan).with("listing_url",url))

    @Test fun readsOnlyThePrimaryLinkedInJobInBothForms()=runBlocking {
        for(plan in listOf(false,true)) {
            val job=readListing(markup,plan)
            assertEquals("Roku",job.company)
            assertEquals("Senior Product Manager",job.title)
            assertEquals("Content Discovery",job["team"])
            assertEquals("San Jose, CA",job["locations"])
            assertTrue(job.description.startsWith("Responsibilities"))
            assertTrue(job.description.contains("• Partner with research & design."))
            assertTrue(job.description.endsWith("Define success measures."))
            assertEquals(url,job["listing_url"])
        }
    }
    @Test fun doesNotUseInterstitalsOrOtherJobsOrTurnCitiesIntoTeams()=runBlocking {
        assertEquals("",readListing(markup.replace("Content Discovery","San Jose"))["team"])
        assertTrue(runCatching { readListing(markup.replace("4489133558","11111")) }.isFailure)
        assertTrue(runCatching { readListing("<main>"+"Sign in and join LinkedIn. ".repeat(20)+"</main>") }.isFailure)
    }
    @Test fun chatGptScoresNewAndEditedUnscoredApplicationsOnly()=runBlocking {
        val job=readListing(markup).with("resume_id","resume")
        for(isNew in listOf(true,false)) {
            assertTrue(autoMatchOnSave(job,"chatgpt",isNew))
            assertFalse(autoMatchOnSave(job,"credits",isNew))
            assertFalse(autoMatchOnSave(job.with("match_strength","0"),"chatgpt",isNew))
            assertFalse(autoMatchOnSave(job.with("resume_id",""),"chatgpt",isNew))
            assertFalse(autoMatchOnSave(job.with("job_description","x".repeat(79)),"chatgpt",isNew))
            assertFalse(autoMatchOnSave(job.copy(plan=true).with("description",job.description),"chatgpt",isNew))
        }
    }
}
