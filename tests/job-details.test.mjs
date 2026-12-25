import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { Response } from "undici";
import {
  detailsFromAshby,
  detailsFromDescription,
  detailsFromGreenhouse,
  detailsFromHtml,
  detailsFromLever,
  detailsFromStructuredData,
  mergeJobDetails,
} from "../lib/job-details.ts";
import { descriptionFromHtml, descriptionText, formattedJobText, readListingResponse } from "../lib/job-fetch.ts";
import { parseLocations, serializeLocations } from "../lib/locations.ts";
import { unchangedLinkedInDescription } from "../lib/listing-url.ts";

const linkedInUrl = new URL("https://www.linkedin.com/jobs/view/4489133558/?trk=share");
test("refilling a LinkedIn listing protects edited descriptions and manual entries", () => {
  const record = { listingUrl: linkedInUrl.href, snapshotText: "Old page with suggestions", snapshotSource: "page" };
  assert.equal(unchangedLinkedInDescription(record, record.snapshotText), true);
  assert.equal(unchangedLinkedInDescription(record, "My corrections"), false);
  assert.equal(unchangedLinkedInDescription({ ...record, snapshotSource: "manual" }, record.snapshotText), false);
  assert.equal(unchangedLinkedInDescription({ ...record, listingUrl: "https://notlinkedin.com/jobs/view/123" }, record.snapshotText), false);
});
const linkedInHtml = `
  <link rel="canonical" href="https://www.linkedin.com/jobs/view/content-discovery-at-roku-4489133558">
  <meta property="og:title" content="Senior Product Manager - Content Discovery at Roku | LinkedIn Jobs">
  <main>
    <section class="top-card-layout">
      <h1 class="top-card-layout__title topcard__title">Senior Product Manager - Content Discovery</h1>
      <div class="topcard__flavor-row">
        <span class="topcard__flavor"><a class="topcard__org-name-link">Roku</a></span>
        <span class="topcard__flavor topcard__flavor--bullet">San Jose, CA</span>
      </div>
      <div class="topcard__flavor-row"><span class="topcard__flavor--bullet topcard__flavor--metadata">200 applicants</span></div>
    </section>
    <div class="description__text"><section class="show-more-less-html">
      <div class="show-more-less-html__markup show-more-less-html__markup--clamp-after-20">
        Join our team.<p>&nbsp;</p><strong>Responsibilities</strong><p>Help viewers discover more of the shows they enjoy.</p>
        <ul><li>Partner with design &amp; research.</li><li>Measure results.</li></ul>
      </div><button>Show more</button>
    </section></div>
    <article>Similar jobs. <h2>Senior Designer</h2><div class="show-more-less-html__markup">Another description.</div></article>
    <footer>Sign in to LinkedIn</footer>
  </main>`;

test("LinkedIn imports the primary role, location and full description without recommendations", async () => {
  assert.deepEqual(await detailsFromHtml(linkedInHtml, linkedInUrl), {
    company: "Roku", title: "Senior Product Manager", team: "Content Discovery", locations: "San Jose, CA",
  });
  const text = descriptionFromHtml(linkedInHtml);
  assert.match(text, /^Join our team\.\n+Responsibilities\n+Help viewers/);
  assert.match(text, /• Partner with design & research\.\n• Measure results\.$/);
  assert.doesNotMatch(text, /Show more|Sign in|Similar jobs|applicants|Senior Designer|Another description/);
});

test("LinkedIn preserves work arrangements, locations and titles that are not role and team pairs", async () => {
  for (const title of ["Senior Product Manager - San Jose", "Product Manager - Remote", "Designer - Video"]) {
    const details = await detailsFromHtml(linkedInHtml.replaceAll("Senior Product Manager - Content Discovery", title));
    assert.equal(details.title, title);
    assert.equal(details.team, "");
  }
});

test("LinkedIn supports structured-only jobs and rejects sign-in pages or a different job", async () => {
  const description = "Define product strategy, build accessible search experiences and track customer outcomes.";
  const structured = '<script type="application/ld+json">' + JSON.stringify({
    "@type": "JobPosting", title: "Product Manager", hiringOrganization: { name: "Studio" }, description,
  }) + "</script>";
  assert.equal(descriptionFromHtml(structured, linkedInUrl), description);
  assert.equal((await detailsFromHtml(structured, linkedInUrl)).company, "Studio");
  assert.throws(() => descriptionFromHtml("<main>" + "Sign in to see more listings. ".repeat(8) + "</main>", linkedInUrl), /paste the description/);
  await assert.rejects(detailsFromHtml(linkedInHtml.replace("4489133558", "777"), linkedInUrl), /different job/);
});

test("Uber's Cloudflare challenge explains the import block and logs only response diagnostics", async () => {
  const response = new Response("<title>Just a moment...</title><p>private-challenge-body</p>", {
    status: 403,
    headers: { "content-type": "text/html", server: "cloudflare", "cf-mitigated": "challenge", "set-cookie": "private-cookie" },
  });
  await assert.rejects(readListingResponse(response, new URL("https://jobs.uber.com/en/jobs/304089/?ref=private-referral")), (error) => {
    assert.match(error.message, /requires browser verification/);
    assert.match(error.message, /Open the listing in your browser and paste the job description/);
    assert.match(error.cause.message, /host=jobs\.uber\.com, status=403, browserVerification=true/);
    assert.doesNotMatch(`${error.stack}\n${error.cause.stack}`, /private-challenge-body|private-cookie|private-referral/);
    return true;
  });
  assert.equal(response.bodyUsed, true);
});

test("a successful HTTP status cannot turn a Cloudflare challenge into a saved job description", async () => {
  const response = new Response("<title>Just a moment...</title><main>Checking your browser before continuing.</main>", {
    status: 200, headers: { "content-type": "text/html", "cf-mitigated": "challenge" },
  });
  await assert.rejects(readListingResponse(response, new URL("https://jobs.uber.com/en/jobs/304089/")), /requires browser verification/);
  assert.equal(response.bodyUsed, true);
});

test("blocked imports are distinguished from other HTTP failures", async () => {
  for (const status of [403, 404, 429, 503]) {
    const response = new Response("untrusted response body", { status });
    await assert.rejects(readListingResponse(response, new URL("https://jobs.uber.com/en/jobs/304089/")), (error) => {
      assert.match(error.message, status === 403 ? /blocked automatic import/ : /The listing could not be read/);
      assert.doesNotMatch(error.message, /requires browser verification/);
      assert.match(error.cause.message, new RegExp(`status=${status}, browserVerification=false`));
      return true;
    });
    assert.equal(response.bodyUsed, true);
  }
});

test("ordinary listings served through Cloudflare and public API responses remain readable", async () => {
  for (const [body, contentType] of [
    ["<main><h1>Product Manager</h1><p>Build tools that help teams work together.</p></main>", "text/html; charset=utf-8"],
    [JSON.stringify({ title: "Product Manager", content: "Build useful products." }), "application/json"],
  ]) {
    const response = new Response(body, { headers: { server: "cloudflare", "content-type": contentType } });
    assert.deepEqual(await readListingResponse(response, new URL("https://jobs.uber.com/en/jobs/304089/")), { body, contentType });
  }
});

test("Atlassian reads the role header and every job section without recruiting page chrome", async () => {
  // The observed page structure and role metadata, with short test descriptions.
  const html = await readFile(new URL("./fixtures/atlassian-job.html", import.meta.url), "utf8");
  assert.deepEqual(await detailsFromHtml(html), {
    company: "Atlassian", title: "Principal Product Manager", team: "Confluence Aggregation",
    locations: "San Francisco, United States; Remote",
  });
  assert.equal(descriptionFromHtml(html), [
    "Working at Atlassian", "Choose an office, home, or a combination of both.",
    "About the team", "Build shared knowledge tools with product, design, and engineering.",
    "What you'll do", "• Define the roadmap.\n• Improve content quality.",
    "What we're looking for", "• Experience shipping useful products.\n• Clear written communication.",
    "Compensation reflects location and experience.", "Pay zones", "Zone A: $100,000 - $150,000",
    "Benefits & Perks", "Support for health and wellbeing.",
  ].join("\n\n"));
});

test("Atlassian uses the recruiting category only when the role has no specific team", async () => {
  const html = await readFile(new URL("./fixtures/atlassian-job.html", import.meta.url), "utf8");
  for (const title of ["Principal Product Manager", "Principal Product Manager, San Francisco", "Principal Product Manager, Remote"]) {
    const details = await detailsFromHtml(html.replace("Principal Product Manager, Confluence Aggregation", title));
    assert.equal(details.title, title);
    assert.equal(details.team, "Product Management");
  }
});

test("Atlassian keeps geographic remote restrictions and separate advertised locations", async () => {
  const html = await readFile(new URL("./fixtures/atlassian-job.html", import.meta.url), "utf8");
  const details = await detailsFromHtml(html.replace("San Francisco, United States | Remote, Remote",
    "Sydney, Australia | Melbourne, Australia | Remote, Australia | Sydney, Australia"));
  assert.equal(details.locations, "Sydney, Australia; Melbourne, Australia; Remote, Australia");
});

test("Atlassian never invents missing location metadata from description paragraphs", async () => {
  const html = await readFile(new URL("./fixtures/atlassian-job.html", import.meta.url), "utf8");
  const details = await detailsFromHtml(html.replace("<div><p>Product Management | San Francisco, United States | Remote, Remote</p></div>", ""));
  assert.equal(details.title, "Principal Product Manager");
  assert.equal(details.team, "Confluence Aggregation");
  assert.equal(details.locations, "");
});

test("Atlassian extraction is scoped to its career detail pages", async () => {
  const html = await readFile(new URL("./fixtures/atlassian-job.html", import.meta.url), "utf8");
  for (const page of [
    html.replaceAll("https://www.atlassian.com/company/careers/details/27291", "https://www.atlassian.com/products/confluence"),
    html.replaceAll("https://www.atlassian.com/", "https://www.atlassian.com.example.org/"),
  ]) {
    assert.notEqual((await detailsFromHtml(page)).title, "Principal Product Manager");
    assert.match(descriptionFromHtml(page), /Join the Atlassian Talent Community/);
  }
  assert.equal((await detailsFromHtml(html.replace(/<link rel="canonical"[^>]+>/, ""))).title, "Principal Product Manager");
});

test("Amazon's server-rendered job keeps the role, team, locations and all description sections", async () => {
  // Observed page structure and public role metadata, with synthetic description
  // text and an additional location to check that every advertised city survives.
  const html = await readFile(new URL("./fixtures/amazon-job.html", import.meta.url), "utf8");
  assert.deepEqual(await detailsFromHtml(html), {
    company: "Amazon", title: "Principal PMT", team: "Alexa for Shopping (Rufus) Partner Enablement",
    locations: "USA, WA, Seattle; USA, CA, San Francisco",
  });
  assert.equal(descriptionFromHtml(html), [
    "Description", "Lead a fictional platform initiative with product, design and engineering.",
    "Key job responsibilities\n- Interview partners\n- Set the roadmap",
    "Basic Qualifications", "- Experience launching technical products\n- Experience working with engineering",
    "Preferred Qualifications", "- Experience building evaluation tools\n- Experience with self-service products",
  ].join("\n\n"));
});

test("known HTML descriptions discard leading scripts and navigation before reading the job", () => {
  const content = "<h2>Responsibilities</h2><p>Work with customers and engineering to build a reliable platform.</p>" +
    "<ul><li>Lead discovery</li><li>Set direction</li></ul>";
  for (const wrapper of ["article", "main", "body"]) {
    const html = `<${wrapper}><!-- analytics --><script>console.log('private-tracking');</script>` +
      `<style>.example{display:none}</style><nav>Account settings</nav>${content}<footer>Other jobs</footer></${wrapper}>`;
    assert.equal(descriptionFromHtml(html), "Responsibilities\n\nWork with customers and engineering to build a reliable platform.\n\n• Lead discovery\n• Set direction");
  }
});

test("Amazon PMT titles keep workplace and city suffixes out of the team field", async () => {
  const html = await readFile(new URL("./fixtures/amazon-job.html", import.meta.url), "utf8");
  for (const suffix of ["Remote", "Seattle"]) {
    const details = await detailsFromHtml(html.replaceAll("Alexa for Shopping (Rufus) Partner Enablement", suffix));
    assert.equal(details.title, `Principal PMT, ${suffix}`);
    assert.equal(details.team, "");
  }
});

test("an empty job shell supplies no description and plaintext angle brackets stay literal", async () => {
  const html = "<html><head><script>window.analytics = 'head only';</script></head></html>";
  assert.equal(descriptionFromHtml(html), "");
  assert.deepEqual(await detailsFromHtml(html), { company: "", title: "", team: "", locations: "" });
  assert.equal(formattedJobText("Build APIs for <T> and keep p95 latency < 100 ms."),
    "Build APIs for <T> and keep p95 latency < 100 ms.");
});

test("structured JobPosting keeps employer, team, and multiple locations", () => {
  const details = detailsFromStructuredData({
    "@graph": [{
      "@type": "JobPosting",
      title: "Senior Product Manager",
      hiringOrganization: { name: "Acme" },
      employmentUnit: { name: "Growth" },
      jobLocation: [
        { address: { addressLocality: "New York", addressRegion: "NY" } },
        { address: { addressLocality: "San Francisco", addressRegion: "CA" } },
      ],
      jobLocationType: "TELECOMMUTE",
      applicantLocationRequirements: { name: "United States" },
    }],
  });
  assert.deepEqual(details, {
    company: "Acme",
    title: "Senior Product Manager",
    team: "Growth",
    locations: "New York, NY; San Francisco, CA; Remote (United States)",
  });
});

test("HTML job pages read JSON-LD and metadata in Node.js", async () => {
  const details = await detailsFromHtml(`
    <html><head><title>Careers</title>
      <meta property="og:site_name" content="Northstar">
      <script type="application/ld+json">{
        "@type":"JobPosting","title":"Product Manager",
        "hiringOrganization":{"name":"Northstar"},
        "employmentUnit":{"name":"Growth"},
        "jobLocation":{"address":{"addressLocality":"Seattle","addressRegion":"WA"}}
      }</script></head><body></body></html>`);
  assert.deepEqual(details, {
    company: "Northstar", title: "Product Manager", team: "Growth", locations: "Seattle, WA",
  });
});

test("description fallback reads explicit team and location labels", () => {
  const details = detailsFromDescription("<p>Team: Product Growth</p><p>Locations: New York; Remote</p>");
  assert.deepEqual(details, { team: "Product Growth", locations: "New York; Remote" });
  assert.deepEqual(detailsFromDescription("<h2>About the Team</h2><p>Work from anywhere.</p>"), {
    team: "", locations: "",
  });
});

test("structured JobPosting can use labelled description details", () => {
  const details = detailsFromStructuredData({
    "@type": "JobPosting",
    title: "Product Manager",
    description: "Department: Core Product\nLocation: Berlin, Germany",
  });
  assert.equal(details.team, "Core Product");
  assert.equal(details.locations, "Berlin, Germany");
});

test("Lever preserves all posted locations and the team", () => {
  const details = detailsFromLever({
    text: "Product Manager",
    categories: { team: "Design & Product", location: "New York", allLocations: ["New York", "Remote"] },
    workplaceType: "remote",
  });
  assert.equal(details.title, "Product Manager");
  assert.equal(details.team, "Design & Product");
  assert.equal(details.locations, "New York; Remote");
});

test("Greenhouse reads the public company and a department custom field", () => {
  const details = detailsFromGreenhouse({
    title: "Group Product Manager",
    company_name: "Northstar",
    location: { name: "London" },
    metadata: [{ name: "Department", value: "Platform" }],
  });
  assert.deepEqual(details, {
    company: "Northstar", title: "Group Product Manager", team: "Platform", locations: "London",
  });
});

test("Anthropic's Greenhouse billing role separates the title, team, and advertised cities", async () => {
  // Public metadata from /anthropic/jobs/5434361008. The description is a short
  // synthetic fixture rather than a copy of the full third-party job posting.
  const details = detailsFromGreenhouse({
    title: "Product Manager, Billing",
    company_name: "Anthropic",
    departments: [{ name: "Product Management, Support, & Operations" }],
    location: { name: "San Francisco, CA | New York City, NY" },
    offices: [{ name: "San Francisco, CA", location: "San Francisco, California, United States" }],
    metadata: [{ name: "Location Type", value: "On-Site" }],
    content: "<p>Location-based hybrid policy: Work from an office part of the week.</p>",
  });
  const expected = {
    company: "Anthropic", title: "Product Manager", team: "Billing",
    locations: "San Francisco, CA; New York City, NY",
  };
  assert.deepEqual(details, expected);

  const html = await detailsFromHtml(`<title>Job Application for Product Manager, Billing at Anthropic</title>
    <div class="job__title"><h1>Product Manager, Billing</h1>
      <div class="job__location"><svg></svg><div>San Francisco, CA | New York City, NY</div></div>
    </div><p>Location-based hybrid policy: Work from an office part of the week.</p>`);
  assert.deepEqual(html, { ...expected, company: "" });
  assert.deepEqual(mergeJobDetails(details, html), expected);
  assert.deepEqual(parseLocations(details.locations), ["San Francisco, CA", "New York City, NY"]);
});

test("Greenhouse distinguishes a specific team from a broad department", () => {
  assert.equal(detailsFromGreenhouse({
    title: "Senior Product Manager, Billing",
    metadata: [{ name: "Department", value: "Product Management" }],
  }).team, "Billing");
  const explicitTeam = detailsFromGreenhouse({
    title: "Product Manager, Billing",
    metadata: [{ name: "Department", value: "Product Management" }, { name: "Team", value: "Monetization" }],
  });
  assert.equal(explicitTeam.team, "Monetization");
  assert.equal(explicitTeam.title, "Product Manager, Billing");
  assert.equal(detailsFromGreenhouse({
    title: "Product Manager",
    departments: [{ name: "Product Management" }],
    content: "<p>Team: Billing</p>",
  }).team, "Billing");
  assert.equal(detailsFromGreenhouse({
    title: "Product Manager",
    departments: [{ name: "Product Management" }],
  }).team, "Product Management");
});

test("Greenhouse keeps advertised locations ahead of office metadata, with offices as fallback", () => {
  const offices = [{ name: "San Francisco, CA" }, { name: "New York City, NY" }];
  assert.equal(detailsFromGreenhouse({ location: { name: "Remote (United States)" }, offices }).locations,
    "Remote (United States)");
  assert.equal(detailsFromGreenhouse({ offices }).locations, "San Francisco, CA; New York City, NY");
});

test("a geographic or workplace title suffix does not replace a Greenhouse department", () => {
  for (const suffix of ["San Francisco", "Remote", "Hybrid"]) {
    const details = detailsFromGreenhouse({
      title: `Product Manager, ${suffix}`,
      departments: [{ name: "Product Management" }],
      location: { name: "San Francisco, CA | New York City, NY" },
    });
    assert.equal(details.title, `Product Manager, ${suffix}`);
    assert.equal(details.team, "Product Management");
  }
});

test("location separators produce separate chips without splitting city and region commas", () => {
  const value = "San Francisco, CA | New York City, NY; san francisco, ca\nLondon, United Kingdom | Remote";
  const expected = ["San Francisco, CA", "New York City, NY", "London, United Kingdom", "Remote"];
  assert.deepEqual(parseLocations(value), expected);
  assert.equal(serializeLocations([value]), expected.join("; "));
  assert.equal(detailsFromStructuredData({
    "@type": "JobPosting", jobLocation: "San Francisco, CA &#124; New York City, NY",
  }).locations, "San Francisco, CA; New York City, NY");
});

test("hyphenated policy text is not mistaken for a location or team label", () => {
  assert.deepEqual(detailsFromDescription("Location-based hybrid policy: Office attendance is required.\nTeam-based collaboration"),
    { team: "", locations: "" });
  assert.deepEqual(detailsFromDescription("Team - Billing\nLocation - San Francisco, CA | New York City, NY"),
    { team: "Billing", locations: "San Francisco, CA; New York City, NY" });
});

test("Ashby selects the pasted job rather than another opening on the board", () => {
  const details = detailsFromAshby({ jobs: [
    { jobUrl: "https://jobs.ashbyhq.com/acme/other", title: "Designer", location: "Boston" },
    {
      jobUrl: "https://jobs.ashbyhq.com/acme/pm",
      title: "Product Manager",
      department: "Product",
      team: "Core",
      location: "New York",
      secondaryLocations: [{ location: "San Francisco" }],
    },
  ] }, new URL("https://jobs.ashbyhq.com/acme/pm?source=referral"));
  assert.deepEqual(details, {
    company: "", title: "Product Manager", team: "Core", locations: "New York; San Francisco",
  });
});

test("a combined PM title becomes a title and team", () => {
  assert.deepEqual(mergeJobDetails({ company: "Acme", title: "Product Manager, Central Products", team: "", locations: "" },
    { company: "", title: "", team: "", locations: "" }),
  { company: "Acme", title: "Product Manager", team: "Central Products", locations: "" });
  assert.equal(mergeJobDetails({ company: "", title: "Product Manager, Remote", team: "", locations: "" },
    { company: "", title: "", team: "", locations: "" }).title, "Product Manager, Remote");
});

test("job descriptions keep headings, bullets, and paragraph breaks", () => {
  const text = formattedJobText("<h2>What you will do</h2><ul><li>Own the roadmap</li><li>Work with design</li></ul><p>Apply today.</p>");
  assert.match(text, /What you will do\n\n• Own the roadmap\n• Work with design/);
  assert.match(text, /Work with design\n\nApply today\./);
  const structured = descriptionFromHtml(`<html><head><script type="application/ld+json">${JSON.stringify({
    "@type": "JobPosting", description: "<h2>Role</h2><p>Work with customers and engineering to deliver valuable products.</p><ul><li>Lead discovery</li><li>Set direction</li></ul>",
  })}</script></head><body><main>Generic shell content that is long enough to be mistaken for the full job post.</main></body></html>`);
  assert.match(structured, /• Lead discovery\n• Set direction/);
});

test("Ashby description comes from the selected job in its public board API", () => {
  const text = descriptionText({ kind: "ashby", board: "acme", endpoint: new URL("https://api.ashbyhq.com/") }, {
    jobs: [
      { jobUrl: "https://jobs.ashbyhq.com/acme/other", descriptionHtml: "<p>Wrong role</p>" },
      { jobUrl: "https://jobs.ashbyhq.com/acme/pm", descriptionHtml: "<ul><li>Build products</li></ul>" },
    ],
  }, new URL("https://jobs.ashbyhq.com/acme/pm?source=referral"));
  assert.equal(text, "• Build products");
});

test("Lever prefers formatted HTML when a plain description is also available", () => {
  const text = descriptionText({ kind: "lever", board: "acme", endpoint: new URL("https://api.lever.co/") }, {
    descriptionPlain: "Build products",
    description: "<ul><li>Build products</li><li>Lead the team</li></ul>",
  }, new URL("https://jobs.lever.co/acme/pm"));
  assert.match(text, /• Build products\n• Lead the team/);
});
