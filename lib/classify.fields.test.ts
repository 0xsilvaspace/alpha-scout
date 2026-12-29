import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DISPLAY_LABELS,
  fieldFor,
  isPubliclyDisplayable,
  resolveDeal,
  summaryLabelsFor,
  web3KindFor,
} from "./classify";
import type { Deal, Track } from "./deals";

function deal(title: string, track: Track = "jobs", extra: Partial<Deal> = {}): Deal {
  return {
    id: 1,
    title,
    track,
    estimatedValue: "",
    valueUsd: null,
    eligibility: "",
    costType: "truly-free",
    expiresOn: null,
    sourceUrl: "https://example.org/apply",
    requirements: "",
    actionSteps: "",
    verification: "verified",
    riskNote: "",
    status: "active",
    ...extra,
  };
}

test("crypto tab is Crypto & Web3 and NFT listings fold into it", () => {
  assert.equal(DISPLAY_LABELS.crypto, "Crypto & Web3");
  const rarible = resolveDeal(
    deal("Rarible Lazy Minting, mint NFTs with no upfront gas", "nfts"),
  );
  assert.equal(rarible.track, "crypto");
  assert.equal(rarible.web3Kind, "mints");
});

test("web3 offers leave other tabs, fiat wallets and web3 jobs stay", () => {
  const testnet = resolveDeal(
    deal("Trac Network Testnet, free points faucet, Mainnet Stress Test Challenge", "crypto"),
  );
  assert.equal(testnet.track, "crypto");
  assert.equal(testnet.web3Kind, "testnets");

  const bitget = resolveDeal(
    deal("Bitget Wallet Virtual Account, Free USD/EUR Accounts for Nigerians", "banking"),
  );
  assert.equal(bitget.track, "crypto");
  assert.equal(bitget.web3Kind, "wallets");

  const fiat = resolveDeal(
    deal("Jump.AFRICA, Free multi-currency wallet for Africans", "banking"),
  );
  assert.equal(fiat.track, "banking");

  const okxJob = resolveDeal(
    deal("OKX Head of Compliance and MLRO, Nigeria (Remote)", "jobs"),
  );
  assert.equal(okxJob.track, "jobs");
});

test("web3 kinds split mints, testnets, airdrops and grants", () => {
  assert.equal(web3KindFor(deal("Free Mint for Agent ID Holders", "nfts")), "mints");
  assert.equal(web3KindFor(deal("Solana Foundation Builder Grant", "grants")), "grants");
  assert.equal(web3KindFor(deal("Binance Learn & Earn quiz reward", "crypto")), "airdrops");
});

test("fields classify beyond technology", () => {
  assert.equal(fieldFor(deal("Public Health Scholarship 2027", "scholarships")), "health-medicine");
  assert.equal(fieldFor(deal("European Master in Law and Economics", "scholarships")), "law");
  assert.equal(fieldFor(deal("Relationship Manager, Business Banking, Nigeria", "jobs")), "business-finance");
  assert.equal(fieldFor(deal("Teaching English as a Foreign Language Master", "scholarships")), "education");
  assert.equal(fieldFor(deal("Climate Protection Fellowship", "fellowships")), "agriculture-environment");
  assert.equal(fieldFor(deal("Music and Sound Annotation Expert, Remote", "jobs")), "arts-media");
  assert.equal(fieldFor(deal("Forced Migration and Refugee Studies Fellowship", "fellowships")), "social-sciences");
  assert.equal(fieldFor(deal("UNICEF Internship Programme", "internships")), "public-ngo");
  assert.equal(fieldFor(deal("Senior Software Engineer, Remote", "jobs")), "tech-engineering");
  assert.equal(fieldFor(deal("Mastercard Foundation Scholars Program", "scholarships")), "all-fields");
});

test("health insurance wording does not make a scholarship health", () => {
  const d = deal("Turkiye Burslari Scholarship 2027", "scholarships", {
    estimatedValue: "Full tuition, monthly stipend and health insurance",
  });
  assert.equal(fieldFor(d), "all-fields");
});

test("summary labels fit each track", () => {
  assert.deepEqual(summaryLabelsFor("scholarships"), ["What it covers", "Who can apply", "What you need"]);
  assert.deepEqual(summaryLabelsFor("jobs"), ["The role", "Who can apply", "Requirements"]);
  assert.deepEqual(summaryLabelsFor("internships"), ["What you will do", "Who can apply", "Requirements"]);
  assert.deepEqual(summaryLabelsFor("competitions"), ["The prize", "Who can enter", "What you need"]);
  assert.deepEqual(summaryLabelsFor("ai-tools"), ["What is free", "Who can use it", "Limits"]);
  assert.deepEqual(summaryLabelsFor("crypto"), ["What you can claim", "Who can join", "What you need"]);
  assert.deepEqual(summaryLabelsFor("banking"), ["What you get", "Who can open it", "What you need"]);
  assert.deepEqual(summaryLabelsFor("grants"), ["What it funds", "Who can apply", "What you need"]);
});

test("employer sector does not file the role", () => {
  assert.equal(fieldFor(deal("Helium Health Growth Analyst, Delta State (On-site, Nigeria)", "jobs")), "business-finance");
  assert.equal(fieldFor(deal("Helium Health Growth Associate, Oyo State (On-site, Nigeria)", "jobs")), "business-finance");
  assert.equal(fieldFor(deal("Helium Health Senior DevSecOps Engineer (On-site, Lagos, Nigeria)", "jobs")), "tech-engineering");
  assert.equal(fieldFor(deal("Canonical, Accounts Receivable Clerk, Remote EMEA", "jobs", {
    requirements: "Exceptional Accounting or Finance education, strong spreadsheet skills",
  })), "business-finance");
});

test("classifier regressions from Claude review", () => {
  assert.equal(fieldFor(deal("Supabase, GTM Strategic Planning, Remote Global", "jobs", {
    requirements: "Revenue Operations experience, comfortable writing SQL",
  })), "business-finance");
  assert.equal(fieldFor(deal("Mercor Data Analysis Expert, Evaluator, Remote", "jobs", {
    requirements: "Evaluate artifacts, writing SQL and quantitative readouts",
  })), "tech-engineering");
  assert.equal(fieldFor(deal("Canonical, Visual Designer, Remote EMEA", "jobs")), "arts-media");
  assert.equal(fieldFor(deal("One Acre Fund Communication Designer Extension, Nigeria Listed", "jobs", {
    requirements: "Graphic design for farmers and field staff",
  })), "arts-media");
  assert.equal(fieldFor(deal("Superprof Nigeria Tutor, Physics and Maths, Set Own Rate", "jobs")), "education");
  assert.equal(fieldFor(deal("Access Bank, Team Lead Card Settlement, Lagos Nigeria", "jobs")), "business-finance");
  assert.equal(fieldFor(deal("Canonical Senior Organisational Development Practitioner (Remote, EMEA)", "jobs")), "business-finance");
  assert.equal(fieldFor(deal("GiveDirectly Flex Senior Manager, Global Programs (Remote, Nigeria Eligible)", "jobs")), "public-ngo");
  assert.equal(fieldFor(deal("University of Leeds School of Performance and Cultural Industries (PCI) Doctoral Scholarships 2027", "scholarships")), "arts-media");
  // Bare writing is not Arts; creative writing is.
  assert.equal(fieldFor(deal("Operations Analyst, Remote", "jobs", {
    requirements: "Comfortable writing SQL and reports",
  })), "business-finance");
  assert.equal(fieldFor(deal("Creative Writing Fellowship", "fellowships")), "arts-media");
});

test("health endings restored, doctoral is not doctor", () => {
  assert.equal(fieldFor(deal("UNESCO Fellowship for Young African Women in Life Sciences", "fellowships")), "health-medicine");
  assert.equal(fieldFor(deal("African STARS Genomics Training Fellowship", "scholarships")), "health-medicine");
  assert.equal(fieldFor(deal("SVRI Early Career Research Fellowships on Violence Against Women and Children", "fellowships")), "health-medicine");
  assert.equal(fieldFor(deal("UNDP timbuktoo Launchpad, HealthTech Startups", "scholarships")), "health-medicine");
  assert.equal(fieldFor(deal("Healthcare Innovation Grant", "grants")), "health-medicine");
  assert.equal(fieldFor(deal("Erasmus Mundus European Master in Animal Biodiversity and Genomics", "scholarships")), "agriculture-environment");
  // Insurance in the offer text is a benefit, not Business.
  assert.equal(fieldFor(deal("DAAD EPOS Scholarship, Development-Related Postgraduate Courses", "scholarships", {
    estimatedValue: "EUR 992/month plus insurance and travel allowance",
  })), "all-fields");
  // Doctoral wording alone never files a listing as Health.
  assert.notEqual(fieldFor(deal("Doctoral Scholarships in History", "scholarships")), "health-medicine");
});

test("held pending Mercor rubrics roles stay out of public display", () => {
  const held = deal("Mercor Rubrics Expert, Generalist", "jobs", {
    id: 1158,
    verification: "pending",
  });
  assert.equal(isPubliclyDisplayable(held), false);
  assert.equal(isPubliclyDisplayable({ ...held, verification: "verified" }), true);
});
