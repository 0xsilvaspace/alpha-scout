/**
 * Replaces global fetch for the end-to-end test: source URLs return the
 * fixtures, Gemini returns rule-based answers, everything else is 404.
 * Loaded with: tsx --import ./pipeline/test/mock-fetch.ts <script>
 */
import fs from "node:fs";
import path from "node:path";

const FIX = path.join(__dirname, "fixtures");
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const DEADLINE = day(45);
const RECENT = new Date(Date.now() - 2 * 86_400_000).toUTCString();
const devEnd = new Date(Date.now() + 20 * 86_400_000);
const DEVPOST_END = `${devEnd.toLocaleString("en-US", { month: "short", timeZone: "UTC" })} ${String(devEnd.getUTCDate()).padStart(2, "0")}, ${devEnd.getUTCFullYear()}`;

function fixture(name: string): string {
  return fs
    .readFileSync(path.join(FIX, name), "utf8")
    .replaceAll("__DEADLINE__", DEADLINE)
    .replaceAll("__RECENT__", RECENT)
    .replaceAll("__DEVPOST_END__", DEVPOST_END);
}

const log = (process.env.MOCK_FETCH_LOG ?? "") as string;
function record(url: string) {
  if (log) fs.appendFileSync(log, url + "\n");
}

function base(title: string, ref: string, extra: Record<string, unknown> = {}) {
  return {
    ref, relevant: true, rejectReason: "", title, track: "grants", estimatedValue: "Funding",
    valueUsd: 0, eligibility: "Open to Nigerians.", openToNigerians: "yes", costType: "truly-free",
    feeRequired: false, eligibilityEvidence: "Open to applicants from Nigeria", deadline: "", officialUrl: "", requirements: "A short proposal.",
    actionSteps: ["Read the call", "Prepare a proposal", "Submit online"], riskNote: "", ...extra,
  };
}

function fakeVerify(text: string) {
  const blocks = text.split(/^### ref: /m).slice(1);
  const checks = blocks.map((b) => {
    const ref = b.split("\n")[0].trim();
    const page = b.split("page text:\n")[1] ?? "";
    const r = {
      ref, pageMatches: false, isOfficialPage: false, state: "unclear", deadline: "",
      openToNigerians: "unclear", feeRequired: false, officialUrl: "", note: "",
    };
    if (/Applications are open/.test(page))
      return { ...r, pageMatches: true, isOfficialPage: true, state: "open", deadline: DEADLINE, openToNigerians: "yes", eligibilityEvidence: "founders in Nigeria and across Africa" };
    if (/Applications have closed/.test(page)) return { ...r, pageMatches: true, isOfficialPage: true, state: "closed" };
    return r;
  });
  return { candidates: [{ content: { parts: [{ text: JSON.stringify({ checks }) }] }, finishReason: "STOP" }] };
}

function fakeGemini(body: any) {
  const text: string = body.contents[0].parts[0].text;
  if (/^### ref: l\d/m.test(text)) return fakeVerify(text);
  const blocks = text.split(/^### ref: /m).slice(1);
  const out = blocks.flatMap((b) => {
    const ref = b.split("\n")[0].trim();
    const title = (b.match(/^title: (.*)$/m)?.[1] ?? "").trim();
    const links = [...b.matchAll(/^- (https?:\/\/\S+)$/gm)].map((m) => m[1]);
    if (/Africa Youth Innovation/.test(title))
      return [base("Africa Youth Innovation Grant 2027", ref, { valueUsd: 10000, deadline: DEADLINE, officialUrl: links[0] ?? "", estimatedValue: "US$10,000 grant" })];
    if (/Old Leaders/.test(title)) return [base(title, ref, { relevant: false, rejectReason: "deadline passed", deadline: "2026-10-01" })];
    if (/Paid Application/.test(title)) return [base(title, ref, { feeRequired: true, relevant: false, rejectReason: "fee" })];
    if (/Climate Hackathon/.test(title))
      return [base("Global Climate Hackathon 2027", ref, { track: "hackathons", officialUrl: "https://made-up.example.com/apply" })];
    if (/Erasmus Mundus Joint/.test(title)) return [base("Erasmus Mundus Joint Masters 2027", ref, { track: "scholarships" })];
    if (/EU Africa Test Call/.test(title))
      return [base("EU Africa Test Call 2027", ref, { deadline: DEADLINE, officialUrl: links[0] ?? "", eligibilityEvidence: "partners from all African countries" })];
    if (/US Mission Nigeria/.test(title))
      return [base("US Mission Nigeria Public Diplomacy Grants 2027", ref, { deadline: DEADLINE, officialUrl: links[0] ?? "", eligibilityEvidence: "organisations in Nigeria" })];
    if (/Unclear Eligibility/.test(title)) return [base(title, ref, { openToNigerians: "unclear", eligibilityEvidence: "" })];
    if (/Tip Test Grant/.test(b))
      return [base("Tip Test Grant 2027", ref, { deadline: DEADLINE, officialUrl: "https://tipfunder.example.org/grant", estimatedValue: "US$5,000 grant", valueUsd: 5000 })];
    if (/Calendar Test Fellowship/.test(title))
      return [base("Calendar Test Fellowship 2028", ref, { track: "scholarships", deadline: day(200), officialUrl: "https://calfunder.example.org/fellowship", estimatedValue: "Fully funded fellowship" })];
    if (ref === "page" && /Scout Test Grant/.test(b))
      return [base("Scout Test Grant 2027", ref, { deadline: DEADLINE, officialUrl: "https://scoutfunder.example.org/call" })];
    if (ref === "page" && /Bene/.test(b))
      return [
        base("John G. Bene Fellowship 2026", ref, { track: "scholarships", deadline: DEADLINE, officialUrl: links.find((l) => /bene/.test(l)) ?? "" }),
        // A second call on the same page: shares the page (lead) but is a different listing.
        base("IDRC Doctoral Research Awards 2027", ref, { track: "scholarships", deadline: DEADLINE, officialUrl: links.find((l) => /doctoral/.test(l)) ?? "" }),
      ];
    return [base(title, ref, { relevant: false, rejectReason: "not an opportunity" })];
  });
  return {
    candidates: [{ content: { parts: [{ text: JSON.stringify({ opportunities: out }) }] }, finishReason: "STOP" }],
  };
}

const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });

globalThis.fetch = (async (input: any, init?: any) => {
  const url = typeof input === "string" ? input : input.url;
  record(url);
  const u = new URL(url);
  if (u.pathname === "/robots.txt") {
    if (u.hostname === "opportunitydesk.org") return new Response("User-agent: *\nDisallow: /feed/\n");
    if (u.hostname === "smblocked.example.org")
      return new Response("User-agent: *\nDisallow: /wp-admin/\nSitemap: https://smblocked.example.org/sitemap_index.xml\n");
    return new Response("User-agent: *\nDisallow: /wp-admin/\n");
  }
  if (u.hostname.includes("generativelanguage.googleapis.com")) return json(fakeGemini(JSON.parse(init.body)));
  if (u.hostname === "api.telegram.org") return json({ ok: true });
  if (u.hostname === "api.grants.gov" && u.pathname.endsWith("/search2"))
    return json({ errorcode: 0, data: { oppHits: [{ id: "900001", number: "PDS-NG-27", title: "US Mission Nigeria Public Diplomacy Grants 2027", agencyName: "US Mission to Nigeria", closeDate: "01/31/2027", oppStatus: "posted" }] } });
  if (u.hostname === "api.grants.gov" && u.pathname.endsWith("/fetchOpportunity"))
    return json({ errorcode: 0, data: { synopsis: { synopsisDesc: "<p>Grants for Nigerian civil society organisations.</p>", applicantEligibilityDesc: "Open to registered not-for-profit organisations in Nigeria." } } });
  if (u.hostname === "www.opportunitiesforafricans.com" && u.pathname === "/feed/") {
    const etag = '"ofa-v1"';
    const headers = init?.headers ?? {};
    if (headers["If-None-Match"] === etag) return new Response(null, { status: 304 });
    return new Response(fixture("ofa-feed.xml"), { headers: { etag, "content-type": "application/rss+xml" } });
  }
  const page = (t: string) =>
    new Response(`<html><body><main><h1>Programme</h1><p>${t}</p><p>${"Details about the programme, who can apply and how. ".repeat(8)}</p></main></body></html>`, {
      headers: { "content-type": "text/html" },
    });
  if (u.hostname === "tipfunder.example.org" && u.pathname === "/grant")
    return page("Tip Test Grant 2027: US$5,000 grants, applications open to founders in Nigeria and across Africa.");
  if (u.hostname === "api.github.com") {
    if (/\/issues$/.test(u.pathname) && !init?.method)
      return json([
        { number: 7, title: "Tip: saw this on LinkedIn", body: "Tip Test Grant https://www.linkedin.com/posts/x https://tipfunder.example.org/grant", labels: [], author_association: "OWNER", comments: 0 },
        { number: 8, title: "Tip from a stranger", body: "https://spam.example.org", labels: [], author_association: "NONE", comments: 0 },
      ]);
    if (/\/comments$/.test(u.pathname) && !init?.method) return json([]);
    if (log) fs.appendFileSync(log, `GITHUB ${init?.method} ${u.pathname} ${init?.body ?? ""}\n`);
    return json({});
  }
  if (u.hostname === "calfunder.example.org" && u.pathname === "/fellowship")
    return page("Calendar Test Fellowship 2028: applications are open to researchers from Nigeria and across Africa.");
  // A site that blocks its pages but publishes a full-text RSS feed.
  if (u.hostname === "blocked.example.org") {
    if (u.pathname === "/feed/")
      return new Response(
        `<?xml version="1.0"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>B</title>` +
          `<item><title>Blocked Grant</title><link>https://blocked.example.org/grant/</link><pubDate>${RECENT}</pubDate>` +
          `<content:encoded><![CDATA[<p>Blocked Grant Scheme. Applications are open to founders in Nigeria and across Africa.</p><p>${"Full programme details and how to apply. ".repeat(10)}</p>]]></content:encoded></item>` +
          `</channel></rss>`,
        { headers: { "content-type": "application/rss+xml" } },
      );
    return new Response("Forbidden", { status: 403 });
  }
  // A site that blocks its pages, has no feed, but lists the page in its sitemap.
  if (u.hostname === "smblocked.example.org") {
    if (u.pathname === "/sitemap_index.xml")
      return new Response(`<?xml version="1.0"?><sitemapindex><sitemap><loc>https://smblocked.example.org/post-sitemap.xml</loc></sitemap></sitemapindex>`);
    if (u.pathname === "/post-sitemap.xml")
      return new Response(`<?xml version="1.0"?><urlset><url><loc>https://smblocked.example.org/call-2027/</loc><lastmod>2026-11-20T10:00:00+00:00</lastmod></url></urlset>`);
    return new Response("Forbidden", { status: 403 });
  }
  if (u.hostname === "api.tech.ec.europa.eu")
    return json({ totalResults: 1, results: [{ metadata: {
      identifier: ["HORIZON-TEST-2027-AFRICA"], title: ["EU Africa Test Call 2027"],
      deadlineDate: [`${DEADLINE}T17:00:00.000+0100`], descriptionByte: ["<p>Open to partners from all African countries.</p>"] } }] });
  if (u.hostname === "api.tavily.com")
    return json({ results: [
      { url: "https://scoutfunder.example.org/call", title: "Scout Test Grant 2027" },
      { url: "https://www.linkedin.com/posts/abc", title: "A LinkedIn post" },
    ] });
  if (u.hostname === "scoutfunder.example.org")
    return page("Scout Test Grant 2027: applications are open to founders in Nigeria. Apply on this page.");
  if (u.hostname === "funder.example.org") return page("Africa Youth Innovation Grant. Applications are open to young founders in Nigeria and across Africa.");
  if (u.hostname === "closed.example.org") return page("Closed Call Programme. Applications have closed for this year.");
  if (u.hostname === "www.idrc-crdi.ca") return new Response(fixture("idrc.html"), { headers: { "content-type": "text/html" } });
  if (u.hostname === "devpost.com") {
    return u.searchParams.get("page") === "1" ? json(JSON.parse(fixture("devpost.json"))) : json({ hackathons: [] });
  }
  return new Response("not found", { status: 404 });
}) as typeof fetch;
