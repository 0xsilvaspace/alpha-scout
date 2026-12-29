/**
 * Direct jobs intake (pre-share sprint, 29 Dec 2026).
 *
 * Reads the public job APIs that employers' own hiring systems publish
 * (Greenhouse, Lever, Ashby, Workable, SmartRecruiters, Recruitee) for a
 * list of remote-first and Africa-based employers, and keeps only:
 *   - remote roles whose posting states eligibility that includes Nigeria
 *     (worldwide / anywhere / Africa / EMEA / Nigeria), or Nigeria-based
 *     roles (flagged, since this intake is mainly remote);
 *   - direct employer roles: no AI-training or annotation platforms;
 *   - a direct link to that one role's posting (never a board page).
 *
 * Every field is copied from the employer's own API response, the same
 * data the posting page shows. Writes pipeline-output/jobs-intake.json
 * only: no database writes, nothing to the live feed.
 *
 *   npx tsx pipeline/jobs-intake.ts
 */
import fs from "node:fs";
import { isBoardHome } from "./normalize";
import { isPlatformJob } from "./quotas";

type Ats = "greenhouse" | "lever" | "ashby" | "workable" | "smartrecruiters" | "recruitee";
interface Board { ats: Ats; token: string; employer: string }

/** Remote-first employers and African employers, by hiring system. Unknown tokens just 404. */
const BOARDS: Board[] = [
  ...[
    ["gitlab", "GitLab"], ["canonical", "Canonical"], ["wikimedia", "Wikimedia Foundation"], ["mozilla", "Mozilla"],
    ["elastic", "Elastic"], ["grafanalabs", "Grafana Labs"], ["vercel", "Vercel"], ["remotecom", "Remote"],
    ["consensys", "Consensys"], ["chainalysis", "Chainalysis"], ["mongodb", "MongoDB"], ["airtable", "Airtable"],
    ["sourcegraph91", "Sourcegraph"], ["hashicorp", "HashiCorp"], ["twilio", "Twilio"], ["okx", "OKX"],
    ["chippercash", "Chipper Cash"], ["flutterwave", "Flutterwave"], ["moniepoint", "Moniepoint"], ["mpharma", "mPharma"],
    ["fairmoney", "FairMoney"], ["paystack", "Paystack"], ["kuda", "Kuda"], ["interswitch", "Interswitch"],
    ["helpscout", "Help Scout"], ["doist", "Doist"], ["automattic", "Automattic"], ["toggl", "Toggl"],
    ["hotjar", "Hotjar"], ["wave", "Wave"], ["sendwave", "Sendwave"], ["onafriq", "Onafriq"],
    ["tether", "Tether"], ["ledger", "Ledger"], ["bitgo", "BitGo"], ["circle", "Circle"],
    ["coinbase", "Coinbase"], ["kraken", "Kraken"], ["gemini", "Gemini"], ["discord", "Discord"],
    ["reddit", "Reddit"], ["dropbox", "Dropbox"], ["gusto", "Gusto"], ["webflow", "Webflow"],
    ["zapier", "Zapier"], ["articulate", "Articulate"], ["clickup", "ClickUp"], ["hubspotjobs", "HubSpot"],
    ["oyster", "Oyster"], ["deel", "Deel"], ["papayaglobal", "Papaya Global"], ["safetywing", "SafetyWing"],
    ["contentful", "Contentful"], ["datacamp", "DataCamp"],
    ["coursera", "Coursera"], ["udemy", "Udemy"], ["khanacademy", "Khan Academy"], ["duolingo", "Duolingo"],
    ["one", "ONE Campaign"], ["givedirectly", "GiveDirectly"], ["ifc", "IFC"], ["clintonhealthaccessinitiative", "Clinton Health Access Initiative"],
    ["branchinternational", "Branch International"], ["tala", "Tala"], ["mkopa", "M-KOPA"], ["greenlightplanet", "Sun King"],
    ["flyzipline", "Zipline"], ["wavemm", "Wave"], ["oneacrefund", "One Acre Fund"], ["idinsight", "IDinsight"],
    ["evidenceaction", "Evidence Action"], ["lastmilehealth", "Last Mile Health"], ["livinggoods", "Living Goods"], ["dimagi", "Dimagi"],
    ["luno", "Luno"], ["stripe", "Stripe"], ["paystack", "Paystack"], ["jumia", "Jumia"],
    ["ilara", "Ilara Health"], ["reliancehealth", "Reliance Health"], ["fieldintelligence", "Field Intelligence"], ["sendy", "Sendy"],
    ["glovo", "Glovo"], ["yassir", "Yassir"], ["chipper", "Chipper Cash"], ["interswitchgroup", "Interswitch"],
    ["aledade", "Aledade"], ["instructure", "Instructure"], ["edx", "edX"], ["2u", "2U"],
    ["wikimediafoundation", "Wikimedia Foundation"], ["creativecommons", "Creative Commons"], ["internetarchive", "Internet Archive"], ["eff", "EFF"],
    ["accessnow", "Access Now"], ["globalintegrity", "Global Integrity"], ["opensocietyfoundations", "Open Society Foundations"], ["fordfoundation", "Ford Foundation"],
    ["mastercardfoundation", "Mastercard Foundation"], ["aga", "Aga Khan"], ["path", "PATH"], ["jhpiego", "Jhpiego"],
    ["africanleadershipacademy", "African Leadership Academy"], ["alueducation", "African Leadership University"], ["andelaeducation", "Andela Education"], ["moringaschool", "Moringa School"],
    ["toptal-careers", "Toptal (staff)"], ["automattic", "Automattic"], ["hubspot", "HubSpot"], ["intercom", "Intercom"],
    ["zendesk", "Zendesk"], ["canva", "Canva"], ["miro", "Miro"], ["typeform", "Typeform"],
  ].map(([token, employer]) => ({ ats: "greenhouse" as Ats, token, employer })),
  ...[
    ["binance", "Binance"], ["yellowcard", "Yellow Card"], ["close", "Close"], ["netlify", "Netlify"],
    ["aircall", "Aircall"], ["wealthsimple", "Wealthsimple"], ["bitpanda", "Bitpanda"], ["moove", "Moove"],
    ["paystack", "Paystack"], ["kuda", "Kuda"], ["fairmoney", "FairMoney"], ["cowrywise", "Cowrywise"],
    ["piggyvest", "PiggyVest"], ["risevest", "Risevest"], ["carbon", "Carbon"], ["mono", "Mono"],
    ["paga", "Paga"], ["lemfi", "LemFi"], ["grey", "Grey"], ["raenest", "Raenest"],
    ["kobo360", "Kobo360"], ["gozem", "Gozem"], ["wasoko", "Wasoko"], ["twiga", "Twiga"],
    ["shopify", "Shopify"], ["hackerone", "HackerOne"], ["kinsta", "Kinsta"], ["hubstaff", "Hubstaff"],
    ["mattermost", "Mattermost"], ["sticker-mule", "Sticker Mule"], ["protocol", "Protocol Labs"], ["ethereumfoundation", "Ethereum Foundation"], ["aave", "Aave"], ["status", "Status"],
    ["safe", "Safe"], ["gnosis", "Gnosis"], ["nethermind", "Nethermind"], ["paradigm", "Paradigm"],
    ["dlocal", "dLocal"], ["thunes", "Thunes"], ["mfs-africa", "MFS Africa"], ["cellulant", "Cellulant"],
    ["flutterwave", "Flutterwave"], ["reliancehealth", "Reliance Health"], ["lidya", "Lidya"], ["trove", "Trove"],
    ["bamboo", "Bamboo"], ["seamlesshr", "SeamlessHR"], ["termii", "Termii"], ["sendbox", "Sendbox"],
    ["opay", "OPay"], ["palmpay", "PalmPay"], ["renmoney", "Renmoney"], ["eden-life", "Eden Life"],
    ["wellahealth", "Wella Health"], ["ulesson", "uLesson"], ["gradely", "Gradely"], ["edukoya", "Edukoya"],
    ["busha", "Busha"], ["quidax", "Quidax"], ["paxful", "Paxful"], ["bitmama", "Bitmama"],
    ["ona", "Ona"], ["akros", "Akros"], ["kopo-kopo", "Kopo Kopo"], ["africastalking", "Africa's Talking"],
  ].map(([token, employer]) => ({ ats: "lever" as Ats, token, employer })),
  ...[
    ["posthog", "PostHog"], ["supabase", "Supabase"], ["deel", "Deel"], ["zapier", "Zapier"],
    ["kraken.com", "Kraken"], ["duck-duck-go", "DuckDuckGo"], ["linear", "Linear"], ["replit", "Replit"],
    ["cal", "Cal.com"], ["n8n", "n8n"], ["sentry", "Sentry"], ["zed", "Zed"],
    ["1password", "1Password"], ["dune", "Dune"], ["phantom", "Phantom"], ["alchemy", "Alchemy"],
    ["chainlink-labs", "Chainlink Labs"], ["moniepoint", "Moniepoint"], ["yellowcard", "Yellow Card"], ["lemfi", "LemFi"],
    ["grey", "Grey"], ["raenest", "Raenest"], ["chowdeck", "Chowdeck"], ["paystack", "Paystack"],
    ["kuda", "Kuda"], ["flutterwave", "Flutterwave"], ["oyster", "Oyster"], ["remote", "Remote"],
    ["safetywing", "SafetyWing"], ["automattic", "Automattic"], ["buffer", "Buffer"], ["ghost", "Ghost"],
    ["hashnode", "Hashnode"], ["huggingface", "Hugging Face"], ["elevenlabs", "ElevenLabs"], ["livekit", "LiveKit"],
    ["resend", "Resend"], ["clerk", "Clerk"], ["neon", "Neon"], ["railway", "Railway"],
    ["render", "Render"], ["fly", "Fly.io"], ["tailscale", "Tailscale"], ["airbyte", "Airbyte"],
    ["dbt-labs", "dbt Labs"], ["metabase", "Metabase"], ["cockroach-labs", "Cockroach Labs"], ["temporal", "Temporal"],
    ["solana-foundation", "Solana Foundation"], ["polygon-labs", "Polygon Labs"], ["near", "NEAR"], ["celo", "Celo"],
    ["wikimedia", "Wikimedia Foundation"], ["mercycorps", "Mercy Corps"], ["gitbook", "GitBook"], ["miro", "Miro"],
    ["piggyvest", "PiggyVest"], ["cowrywise", "Cowrywise"], ["risevest", "Risevest"], ["bamboo", "Bamboo"],
    ["trove", "Trove"], ["carbon", "Carbon"], ["fairmoney", "FairMoney"], ["mono", "Mono"],
    ["okra", "Okra"], ["stitch", "Stitch"], ["pngme", "Pngme"], ["kippa", "Kippa"],
    ["brass", "Brass"], ["float", "Float"], ["duplo", "Duplo"], ["breadwinner", "Breadwinner"],
    ["juicyway", "Juicyway"], ["fincra", "Fincra"], ["leatherback", "Leatherback"], ["nala", "NALA"],
    ["chipper-cash", "Chipper Cash"], ["mpharma", "mPharma"], ["helium-health", "Helium Health"], ["vendease", "Vendease"],
    ["shuttlers", "Shuttlers"], ["sabi", "Sabi"], ["thepeer", "Thepeer"], ["paystack", "Paystack"],
    ["deel", "Deel"], ["remote-com", "Remote"], ["multiplier", "Multiplier"], ["rippling", "Rippling"],
    ["hotjar", "Hotjar"], ["doist", "Doist"], ["toggl", "Toggl"], ["help-scout", "Help Scout"],
    ["kit", "Kit"], ["beehiiv", "beehiiv"], ["descript", "Descript"], ["loom", "Loom"],
    ["superhuman", "Superhuman"], ["notion", "Notion"], ["raycast", "Raycast"], ["vanta", "Vanta"],
  ].map(([token, employer]) => ({ ats: "ashby" as Ats, token, employer })),
  ...[
    ["flutterwave", "Flutterwave"], ["kuda", "Kuda"], ["teamapt", "TeamApt"], ["paga", "Paga"],
    ["interswitch", "Interswitch"], ["moniepoint", "Moniepoint"], ["cowrywise", "Cowrywise"], ["sterling", "Sterling"],
    ["helium-health", "Helium Health"], ["remote", "Remote"], ["hubstaff", "Hubstaff"],
    ["piggyvest", "PiggyVest"], ["risevest", "Risevest"], ["carbon", "Carbon"], ["lemfi", "LemFi"],
    ["seamlesshr", "SeamlessHR"], ["eden-life", "Eden Life"], ["vendease", "Vendease"], ["sabi", "Sabi"],
    ["termii", "Termii"], ["paga-group", "Paga"], ["wema-bank", "Wema Bank"], ["access-bank", "Access Bank"],
    ["sterling-bank", "Sterling Bank"], ["fcmb", "FCMB"], ["stanbic", "Stanbic IBTC"], ["mtn-nigeria", "MTN Nigeria"],
    ["airtel-africa", "Airtel Africa"], ["jumia", "Jumia"], ["konga", "Konga"], ["andela", "Andela"],
    ["toggl", "Toggl"], ["kinsta", "Kinsta"], ["semrush", "Semrush"], ["typeform", "Typeform"],
  ].map(([token, employer]) => ({ ats: "workable" as Ats, token, employer })),
  ...[
    ["Wikimedia", "Wikimedia Foundation"], ["Canonical", "Canonical"], ["Interswitch", "Interswitch"], ["MTNGroup", "MTN Group"],
    ["Visa", "Visa"], ["Bosch", "Bosch"], ["Equinix", "Equinix"], ["Ecobank", "Ecobank"],
  ].map(([token, employer]) => ({ ats: "smartrecruiters" as Ats, token, employer })),
  ...[
    ["hotjar", "Hotjar"], ["kuda", "Kuda"], ["paystack", "Paystack"], ["remote", "Remote"],
  ].map(([token, employer]) => ({ ats: "recruitee" as Ats, token, employer })),
  // Batch 2 widening: worldwide-hiring employers, African employers, NGOs.
  ...[
    ["wikimedia", "Wikimedia Foundation"], ["chesscom", "Chess.com"], ["proton", "Proton"], ["tailscale", "Tailscale"],
    ["brave", "Brave"], ["bitwarden", "Bitwarden"], ["web3foundation", "Web3 Foundation"], ["paritytechnologies", "Parity Technologies"],
    ["dfinity", "DFINITY Foundation"], ["protocollabs", "Protocol Labs"], ["offchainlabs", "Offchain Labs"], ["figment", "Figment"],
    ["messari", "Messari"], ["stellar", "Stellar Development Foundation"], ["stellardevelopmentfoundation", "Stellar Development Foundation"],
    ["blockchain", "Blockchain.com"], ["valr", "VALR"], ["alxafrica", "ALX Africa"], ["alx", "ALX Africa"], ["dalberg", "Dalberg"],
    ["dlight", "d.light"], ["crossboundary", "CrossBoundary"], ["r4d", "Results for Development"], ["villagereach", "VillageReach"],
    ["sunking", "Sun King"], ["bboxx", "BBOXX"], ["lumos", "Lumos"], ["bolt", "Bolt"], ["max", "MAX"], ["ehealthafrica", "eHealth Africa"],
    ["pathfinderinternational", "Pathfinder International"], ["malariaconsortium", "Malaria Consortium"], ["innovationsforpovertyaction", "Innovations for Poverty Action"],
    ["poverty-action", "Innovations for Poverty Action"], ["ipa", "Innovations for Poverty Action"], ["thinkific", "Thinkific"], ["elementor", "Elementor"],
    ["wpengine", "WP Engine"], ["automatticinc", "Automattic"], ["taskus", "TaskUs"], ["teleport", "Teleport"], ["planetscale", "PlanetScale"],
    ["fivetran", "Fivetran"], ["cloudflare", "Cloudflare"], ["datadog", "Datadog"], ["okta", "Okta"], ["affirm", "Affirm"], ["airbnb", "Airbnb"],
    ["dropboxinc", "Dropbox"], ["chainlinklabs", "Chainlink Labs"], ["uniswaplabs", "Uniswap Labs"], ["aptoslabs", "Aptos Labs"], ["mysten", "Mysten Labs"],
    ["wintermute", "Wintermute"], ["anchorage", "Anchorage Digital"], ["fireblocks", "Fireblocks"], ["ledn", "Ledn"], ["bitso", "Bitso"],
    ["paxos", "Paxos"], ["moonpay", "MoonPay"], ["ramp", "Ramp Network"], ["transak", "Transak"], ["onafriqcareers", "Onafriq"],
    ["canonical_managed_posts", "Canonical"], ["beaconpowerservices", "Beacon Power Services"],
    ["tradedepot", "TradeDepot"], ["wasokocareers", "Wasoko"], ["moniepointinc", "Moniepoint"], ["sterlingbankng", "Sterling Bank"],
  ].map(([token, employer]) => ({ ats: "greenhouse" as Ats, token, employer })),
  ...[
    ["Yassir", "Yassir"], ["tokenmetrics", "Token Metrics"], ["aleph", "Aleph"],
    ["chess", "Chess.com"], ["bybit", "Bybit"], ["blockchain", "Blockchain.com"], ["chainsafe", "ChainSafe"], ["tradedepot", "TradeDepot"],
    ["ehealthafrica", "eHealth Africa"], ["bboxx", "BBOXX"], ["crossboundary", "CrossBoundary"], ["altschool", "AltSchool Africa"],
    ["stears", "Stears"], ["mpost", "mPost"], ["omnibiz", "Omnibiz"], ["kudi", "Nomba"], ["nomba", "Nomba"], ["credpal", "CredPal"],
    ["bankly", "Bankly"], ["bumpa", "Bumpa"], ["prospa", "Prospa"], ["brass", "Brass"], ["autochek", "Autochek"], ["moove-africa", "Moove"],
    ["mozilla", "Mozilla"], ["wikimedia", "Wikimedia Foundation"], ["yoast", "Yoast"], ["nextcloud", "Nextcloud"], ["toptal", "Toptal"],
    ["valr", "VALR"], ["ajaib", "Ajaib"], ["zerion", "Zerion"], ["consensys", "Consensys"], ["metamask", "MetaMask"], ["immutable", "Immutable"],
    ["animoca-brands", "Animoca Brands"], ["okx", "OKX"], ["kucoin", "KuCoin"], ["crypto", "Crypto.com"], ["ripple", "Ripple"],
  ].map(([token, employer]) => ({ ats: "lever" as Ats, token, employer })),
  ...[
    ["m-kopa", "M-KOPA"], ["lemfi", "LemFi"],
    ["chess", "Chess.com"], ["zama", "Zama"], ["lightdash", "Lightdash"], ["mintlify", "Mintlify"], ["dagster", "Dagster Labs"], ["prefect", "Prefect"],
    ["infisical", "Infisical"], ["cal-com", "Cal.com"], ["documenso", "Documenso"], ["twenty", "Twenty"], ["appsmith", "Appsmith"], ["plane", "Plane"],
    ["tldraw", "tldraw"], ["warp", "Warp"], ["coder", "Coder"], ["gitpod", "Gitpod"], ["ollama", "Ollama"], ["trigger", "Trigger.dev"], ["inngest", "Inngest"],
    ["convex", "Convex"], ["paddle", "Paddle"], ["bitwarden", "Bitwarden"], ["proton", "Proton"], ["uniswap", "Uniswap Labs"], ["eigen-labs", "Eigen Labs"],
    ["celestia", "Celestia"], ["offchain-labs", "Offchain Labs"], ["wormhole", "Wormhole"], ["layerzero", "LayerZero"], ["aztec", "Aztec"], ["starkware", "StarkWare"],
    ["blockworks", "Blockworks"], ["kiln", "Kiln"], ["ledger", "Ledger"], ["base", "Base"], ["moonpay", "MoonPay"], ["privy", "Privy"], ["dynamic", "Dynamic"],
    ["ramp-network", "Ramp Network"], ["mural", "Mural"], ["lemon", "Lemon"], ["sendwave", "Sendwave"], ["onafriq", "Onafriq"], ["mpesa", "M-Pesa"],
    ["umba", "Umba"], ["kora", "Kora"], ["korapay", "Korapay"], ["bitnob", "Bitnob"], ["nomba", "Nomba"], ["paystack-careers", "Paystack"], ["stears", "Stears"],
    ["altschool", "AltSchool Africa"], ["alx", "ALX Africa"], ["semicolon", "Semicolon Africa"], ["bumpa", "Bumpa"], ["mavin", "Mavin"], ["tix", "Tix Africa"],
    ["wikimedia-foundation", "Wikimedia Foundation"], ["givedirectly", "GiveDirectly"], ["oneacrefund", "One Acre Fund"], ["zipline", "Zipline"],
  ].map(([token, employer]) => ({ ats: "ashby" as Ats, token, employer })),
  ...[
    ["paystack", "Paystack"], ["stears", "Stears"], ["ehealth-africa", "eHealth Africa"], ["ehealthafrica", "eHealth Africa"], ["bboxx", "BBOXX"],
    ["daystar-power", "Daystar Power"], ["arnergy", "Arnergy"], ["altschool-africa", "AltSchool Africa"], ["alx-africa", "ALX Africa"], ["credpal", "CredPal"],
    ["bankly", "Bankly"], ["nomba", "Nomba"], ["moove", "Moove"], ["bumpa", "Bumpa"], ["prospa", "Prospa"], ["autochek", "Autochek"], ["tradedepot", "TradeDepot"],
    ["omnibiz", "Omnibiz"], ["max-ng", "MAX"], ["gokada", "Gokada"], ["mines", "Mines"], ["lidya", "Lidya"], ["anchor", "Anchor"], ["brass", "Brass"],
    ["ihs-towers", "IHS Towers"], ["seplat", "Seplat"], ["dangote", "Dangote"], ["union-bank", "Union Bank"], ["fidelity-bank", "Fidelity Bank"],
    ["zenith-bank", "Zenith Bank"], ["gtco", "GTCO"], ["uba", "UBA"], ["first-bank", "FirstBank"], ["ecobank", "Ecobank"], ["coronation", "Coronation"],
    ["opay", "OPay"], ["palmpay", "PalmPay"], ["teamapt-limited", "Moniepoint"], ["sterling-one", "Sterling One Foundation"], ["tony-elumelu-foundation", "Tony Elumelu Foundation"],
    ["aiesec", "AIESEC"], ["techcabal", "TechCabal"], ["smileid", "Smile ID"], ["smile-identity", "Smile ID"], ["ajocard", "AjoCard"], ["chowdeck", "Chowdeck"],
    ["glovo", "Glovo"], ["yango", "Yango"], ["indrive", "inDrive"], ["wikimedia", "Wikimedia Foundation"], ["doist", "Doist"], ["automattic", "Automattic"],
  ].map(([token, employer]) => ({ ats: "workable" as Ats, token, employer })),
  ...[
    ["Jumia", "Jumia"], ["IHSTowers", "IHS Towers"], ["Bolt", "Bolt"], ["UBA", "UBA"], ["Dangote", "Dangote"], ["Glovo", "Glovo"], ["Yango", "Yango"],
    ["PwC", "PwC"], ["Deloitte", "Deloitte"], ["KPMG", "KPMG"], ["Airtel", "Airtel Africa"], ["Unilever", "Unilever"], ["Nestle", "Nestle"],
    ["GuinnessNigeria", "Guinness Nigeria"], ["Diageo", "Diageo"], ["Heineken", "Heineken"], ["Olam", "Olam"], ["Sanofi", "Sanofi"],
  ].map(([token, employer]) => ({ ats: "smartrecruiters" as Ats, token, employer })),
];

/** Sentences in the body that talk about where the hire can be. */
const WHERE_TALK =
  /\b(based in|located in|locat(ed|ion)|resid(e|ent|ency|ing)|time ?zones?|work from|right to work|authori[sz]ed to work|work permit|visa|sponsor|countr(y|ies)|regions?|anywhere|worldwide|global(ly)?|remote|emea|africa|nigeria|lagos|united states|u\.s\.|\busa?\b|americas|europe|united kingdom|\buk\b|eligib)/i;
/**
 * Body wording about where the HIRE may be (not the company's reach or
 * its customers): "Location: This role will be based remotely worldwide",
 * "This is a globally remote role", "available anywhere in the world",
 * "We hire globally", "open to candidates in EMEA", "based in Nigeria".
 */
const NG_PLACE = "(nigeria|lagos|abuja|ibadan|minna|lafia|port harcourt|kano|kaduna|asaba|benin city|enugu|owerri|oshogbo|osogbo|ilorin|jos|calabar|uyo|warri|abeokuta|akure|maiduguri|sokoto|yola|makurdi|ikeja|lekki|victoria island)";
const PLACE_YES = `(worldwide|world-wide|globally|global|anywhere(?! in (?!the world))|any country|all countries|emea|africa|${NG_PLACE.slice(1, -1)})`;
const BODY_YES = new RegExp(
  [
    `\\blocation\\s*:\\s*[^.:]{0,140}\\b${PLACE_YES}\\b`,
    `\\b(this|the) (role|position|job|opportunity) (is|will be|can be|may be)( a)?( fully| globally| 100%)? (remote|based remotely|home[- ]based)[^.]{0,80}\\b${PLACE_YES}\\b`,
    `\\bglobally[- ]remote (role|position|job)\\b`,
    `\\b(remote )?(position|role|job) (is )?available anywhere in the world\\b`,
    `\\b(we|you can|you may|you could) (hire|recruit|work|be based|be located|live|apply)( from)? (globally|worldwide|internationally|anywhere)\\b`,
    `\\bopen to (candidates|applicants|people|talent) (based |located |living )?(in|from|across) (any|all|africa|nigeria|emea|the emea)`,
    `\\b(must be|should be|ideally|you are|you're|candidates?|applicants?)[^.]{0,30}\\b(based|located|resident|living) in (nigeria|africa|lagos|abuja|emea|sub-saharan africa|west africa)\\b`,
    `\\bwork from anywhere(?! in (?!the world))\\b`,
    // A workplace stated in Nigeria: "Based in Abuja, you will ...", "This role is based in Lagos", "Locations: Lagos | Oshogbo".
    `(?:^|[.!?:]\\s+|\\b(?:role|position|job|you will be|you'll be|will be|is|are)\\s+)(?:primarily |fully )?based (?:in|out of) ${NG_PLACE}\\b`,
    `\\blocations?\\s*:\\s*[^.]{0,60}\\b${NG_PLACE}\\b`,
    `\\b(?:work|working) (?:from|in|at) (?:our|the) (?:${NG_PLACE.slice(1, -1)}) (?:office|hub|headquarters)\\b`,
  ].join("|"),
  "i",
);
/** Body wording that limits the hire to places that exclude Nigeria. */
const BODY_NO =
  /\b(must (be|reside|live)( (based|located))? in (the )?(us|u\.s\.|united states|usa|uk|united kingdom|europe|eu|canada|americas|south africa|kenya|india)|(require|requires|required)[^.]{0,40}(to be )?(located|based|resident) in (the )?(united states|us|usa|uk|united kingdom|europe|eu|canada|americas|south africa)|(?<!(applies|apply|applicable) (only )?to )(us|u\.s\.|united states|uk|eu|europe|canada)[- ]based (role|position|candidates|applicants|employees)(?! only)|authori[sz]ed to work in the (us|u\.s\.|united states|uk|united kingdom|eu)|right to work in the (uk|us|eu)|(americas|north america|us|usa|europe|eu|apac|latam) only|preferred location: (usa|us|united states|europe|uk)|european time ?zones?|(within|in) (the )?(us|americas|european|pacific|eastern|central european) time ?zones?|\b(est|pst|cet|cst)\b (hours|time ?zone)|\bre ?1\b|\bre ?5\b|fsca|sarb|cannot sponsor|unable to sponsor|not able to sponsor|no (visa )?sponsorship)/i;
/** The sentence around a match. */
function around(text: string, index: number, length: number): string {
  const dot = text.lastIndexOf(". ", index);
  const start = Math.max(dot === -1 ? 0 : dot + 2, index - 200, 0);
  const endDot = text.indexOf(". ", index + length);
  const end = Math.min(endDot === -1 ? text.length : endDot + 1, index + length + 200);
  return text.slice(start, end).trim();
}
export function bodyEligibility(body: string): { verdict: "yes" | "no" | "conflict" | "silent"; quote: string; against: string; sentences: string[] } {
  const yes = BODY_YES.exec(body);
  const no = BODY_NO.exec(body);
  const sentences: string[] = [];
  const talk = new RegExp(WHERE_TALK.source, "gi");
  let m: RegExpExecArray | null;
  while ((m = talk.exec(body)) && sentences.length < 8) {
    const s = around(body, m.index, m[0].length);
    if (!sentences.includes(s)) sentences.push(s);
  }
  const q = (x: RegExpExecArray | null) => (x ? around(body, x.index, x[0].length) : "");
  if (yes && no) return { verdict: "conflict", quote: q(yes), against: q(no), sentences };
  if (no) return { verdict: "no", quote: "", against: q(no), sentences };
  if (yes) return { verdict: "yes", quote: q(yes), against: "", sentences };
  return { verdict: "silent", quote: "", against: "", sentences };
}
const PAY_SENTENCE = /[^.]*\b(salary|compensation|pay range|base pay|pay band|remuneration|per (annum|year|month|hour))\b[^.]*[$€£₦]\s?\d[^.]*\.|[^.]*[$€£₦]\s?\d[\d,.]*\s?[kK]?\s?(-|–|to)\s?[$€£₦]?\s?\d[^.]*\b(salary|year|annum|month|hour|base)\b[^.]*\./i;

export interface IntakeJob {
  employer: string;
  ats: Ats;
  title: string;
  url: string;
  location: string;
  remote: boolean;
  nigeriaBased: boolean;
  eligibility: string; // wording as stated on the posting
  eligibilitySource: "location field" | "description";
  team: string;
  pay: string | null;
  deadline: string | null; // wording from the posting, or null = no deadline stated
  posted: string | null;
  excerpt: string;
  checkedAt: string;
  bodyVerdict: "yes" | "no" | "conflict" | "silent";
  bodyQuote: string;
  bodyAgainst: string;
  bodySentences: string[];
  payInBody: string | null;
  body: string;
}

const UA = "AlphaScoutBot/1.0 (+https://alpha-scout.vercel.app; direct jobs intake)";
async function getJson(url: string): Promise<any | null> {
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}

const strip = (h: string) =>
  String(h ?? "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

/** Location wording that includes Nigeria. */
export const ELIGIBLE_LOCATION = /\b(worldwide|world-wide|anywhere|global(ly)?|international|all countries|any (country|location)|africa|african|nigeria|lagos|abuja|emea|europe,? middle east,? (and|&) africa|mea\b|sub-saharan|west africa)\b/i;
/** Location wording that excludes Nigeria. */
const EXCLUDING_LOCATION = /\b(us only|usa only|united states only|u\.s\. only|canada only|uk only|eu only|europe only|latam only|apac only|must be (based|located) in (the )?(us|usa|united states|uk|eu|canada))\b/i;
/** Description sentences that state where a remote hire can be. */
const ELIGIBLE_SENTENCE =
  /[^.]*\b(work from anywhere|based anywhere|anywhere in the world|from any country|fully remote,? (worldwide|global)|remote[- ]first,? (worldwide|global)|hire (globally|worldwide|anywhere)|open to candidates (worldwide|globally|in africa|in nigeria)|across africa|in africa|in nigeria)\b[^.]*\./i;
const DEADLINE_SENTENCE = /[^.]*\b(apply by|application deadline|deadline( for applications)?|closing date|applications close|close[sd]? on)\b[^.]*\d[^.]*\./i;
const PAY = /([$€£₦]\s?\d[\d,.]*\s?[kK]?(\s?[-–to]+\s?[$€£₦]?\s?\d[\d,.]*\s?[kK]?)?(\s?(per|\/)\s?(year|yr|annum|month|mo|hour|hr))?)/;

function judge(b: Board, raw: { title: string; url: string; location: string; workplace?: string; description: string; team?: string; pay?: string | null; posted?: string | null }): IntakeJob | { reject: string } {
  const now = new Date().toISOString();
  const desc = strip(raw.description);
  const loc = strip(raw.location);
  if (!raw.url || isBoardHome(raw.url)) return { reject: "no direct posting link" };
  if (isPlatformJob({ title: `${b.employer} ${raw.title}`, sourceUrl: raw.url })) return { reject: "AI-training/annotation platform role" };
  const remote = /remote|anywhere|distributed|work from home|home[- ]based/i.test(`${loc} ${raw.workplace ?? ""}`);
  const nigeriaBased = /\b(nigeria|lagos|abuja|port harcourt|ibadan)\b/i.test(loc);
  if (EXCLUDING_LOCATION.test(loc)) return { reject: `location excludes Nigeria: ${loc}` };
  let eligibility = "";
  let source: IntakeJob["eligibilitySource"] = "location field";
  // "South Africa" alone does not include Nigeria; a location naming only
  // other regions (AMER, APAC, Europe, a country) overrides "we hire globally".
  const locForElig = loc.replace(/south africa/gi, "");
  const otherRegionOnly = !ELIGIBLE_LOCATION.test(locForElig) && /\b(amer|americas|north america|latam|apac|apj|asia|europe|eu\b|united states|usa|us\b|canada|united kingdom|uk\b|ireland|japan|india|australia|brazil|germany|france|spain|portugal|poland|kenya|singapore)/i.test(loc);
  if (ELIGIBLE_LOCATION.test(locForElig)) eligibility = loc;
  else if (otherRegionOnly) return { reject: `location limited to other regions: ${loc}` };
  else {
    const m = desc.match(ELIGIBLE_SENTENCE);
    if (m && remote) {
      eligibility = m[0].trim().slice(0, 240);
      source = "description";
    }
  }
  const be = bodyEligibility(desc);
  // The body is the authority: an unclear location field (for example
  // "Remote" alone) passes when the body states worldwide, Africa, EMEA or
  // Nigeria eligibility.
  if (!eligibility && !nigeriaBased && (be.verdict === "yes" || be.verdict === "conflict") && remote) {
    eligibility = be.quote.slice(0, 240);
    source = "description";
  }
  if (!eligibility && !nigeriaBased) return { reject: `eligibility not stated for Nigeria (location: ${loc || "none"})` };
  if (!remote && !nigeriaBased) return { reject: `not remote (location: ${loc})` };
  const dl = desc.match(DEADLINE_SENTENCE);
  const pay = raw.pay ?? null;
  return {
    bodyVerdict: be.verdict, bodyQuote: be.quote, bodyAgainst: be.against, bodySentences: be.sentences,
    payInBody: desc.match(PAY_SENTENCE)?.[0]?.trim().slice(0, 240) ?? null, body: desc.slice(0, 2500),
    employer: b.employer, ats: b.ats, title: raw.title.trim(), url: raw.url, location: loc, remote, nigeriaBased,
    eligibility, eligibilitySource: source, team: raw.team ?? "", pay: pay ? String(pay).trim() : null,
    deadline: dl ? dl[0].trim().slice(0, 200) : null, posted: raw.posted ?? null, excerpt: desc.slice(0, 500), checkedAt: now,
  };
}

async function readBoard(b: Board): Promise<{ jobs: any[]; found: boolean }> {
  const t = encodeURIComponent(b.token);
  if (b.ats === "greenhouse") {
    const j = await getJson(`https://boards-api.greenhouse.io/v1/boards/${t}/jobs?content=true`);
    return { found: !!j?.jobs, jobs: (j?.jobs ?? []).map((x: any) => ({
      title: x.title, url: x.absolute_url, location: [x.location?.name, ...(x.offices ?? []).map((o: any) => o.name)].filter(Boolean).join("; "),
      description: x.content ?? "", team: (x.departments ?? []).map((d: any) => d.name).join(", "), posted: x.first_published ?? x.updated_at ?? null,
    })) };
  }
  if (b.ats === "lever") {
    const j = await getJson(`https://api.lever.co/v0/postings/${t}?mode=json`);
    return { found: Array.isArray(j), jobs: (Array.isArray(j) ? j : []).map((x: any) => ({
      title: x.text, url: x.hostedUrl, location: [x.categories?.location, ...(x.categories?.allLocations ?? []), x.country].filter(Boolean).join("; "),
      workplace: x.workplaceType, description: `${x.descriptionPlain ?? ""} ${(x.lists ?? []).map((l: any) => `${l.text}: ${l.content}`).join(" ")} ${x.additionalPlain ?? ""}`,
      team: [x.categories?.team, x.categories?.department].filter(Boolean).join(", "),
      pay: x.salaryRange ? `${x.salaryRange.currency ?? ""} ${x.salaryRange.min ?? ""}-${x.salaryRange.max ?? ""} ${x.salaryRange.interval ?? ""}`.trim() : null,
      posted: x.createdAt ? new Date(x.createdAt).toISOString().slice(0, 10) : null,
    })) };
  }
  if (b.ats === "ashby") {
    const j = await getJson(`https://api.ashbyhq.com/posting-api/job-board/${t}?includeCompensation=true`);
    return { found: !!j?.jobs, jobs: (j?.jobs ?? []).filter((x: any) => x.isListed !== false).map((x: any) => ({
      title: x.title, url: x.jobUrl, location: [x.location, ...(x.secondaryLocations ?? []).map((s: any) => s.location), x.address?.postalAddress?.addressCountry].filter(Boolean).join("; "),
      workplace: x.isRemote ? "remote" : x.workplaceType, description: x.descriptionPlain ?? x.descriptionHtml ?? "",
      team: [x.department, x.team].filter(Boolean).join(", "), pay: x.compensation?.compensationTierSummary ?? null, posted: x.publishedAt?.slice(0, 10) ?? null,
    })) };
  }
  if (b.ats === "workable") {
    const j = await getJson(`https://apply.workable.com/api/v1/widget/accounts/${t}?details=true`);
    // The widget list carries no job text; read each job's own record.
    for (const x of j?.jobs ?? []) {
      if (!x.shortcode || x.description) continue;
      const one = await getJson(`https://apply.workable.com/api/v2/accounts/${t}/jobs/${x.shortcode}`);
      if (one) x.description = [one.description, one.requirements, one.benefits].filter(Boolean).join(" ");
    }
    return { found: !!j?.jobs, jobs: (j?.jobs ?? []).map((x: any) => ({
      title: x.title, url: x.url ?? x.shortlink ?? x.application_url,
      location: [x.telecommuting ? "Remote" : "", x.city, x.state, x.country, ...(x.locations ?? []).map((l: any) => [l.city, l.country].filter(Boolean).join(", "))].filter(Boolean).join("; "),
      workplace: x.telecommuting ? "remote" : "", description: x.description ?? "", team: x.department ?? "", posted: x.published_on ?? x.created_at ?? null,
    })) };
  }
  if (b.ats === "smartrecruiters") {
    const j = await getJson(`https://api.smartrecruiters.com/v1/companies/${t}/postings?limit=100`);
    return { found: !!j?.content, jobs: (j?.content ?? []).map((x: any) => ({
      title: x.name, url: `https://jobs.smartrecruiters.com/${b.token}/${x.id}`,
      location: [x.location?.remote ? "Remote" : "", x.location?.fullLocation, x.location?.city, x.location?.country].filter(Boolean).join("; "),
      workplace: x.location?.remote ? "remote" : "", description: "", team: x.department?.label ?? "", posted: x.releasedDate?.slice(0, 10) ?? null,
    })) };
  }
  const j = await getJson(`https://${t}.recruitee.com/api/offers/`);
  return { found: !!j?.offers, jobs: (j?.offers ?? []).map((x: any) => ({
    title: x.title, url: x.careers_url, location: [x.remote ? "Remote" : "", x.location, x.country].filter(Boolean).join("; "),
    workplace: x.remote ? "remote" : "", description: `${x.description ?? ""} ${x.requirements ?? ""}`, team: x.department ?? "", posted: x.published_at?.slice(0, 10) ?? null,
  })) };
}

async function main() {
  const kept: IntakeJob[] = [];
  const boards: { employer: string; ats: Ats; token: string; found: boolean; roles: number; kept: number; rejects: Record<string, number> }[] = [];
  const unique = [...new Map(BOARDS.map((b) => [`${b.ats}:${b.token.toLowerCase()}`, b])).values()];
  for (const b of unique) {
    const { jobs, found } = await readBoard(b);
    const rejects: Record<string, number> = {};
    let n = 0;
    for (const raw of jobs) {
      const r = judge(b, raw);
      if ("reject" in r) {
        const k = r.reject.replace(/\(.*$|:.*$/, "").trim();
        rejects[k] = (rejects[k] ?? 0) + 1;
      } else if (!kept.some((k) => k.url === r.url)) {
        kept.push(r);
        n++;
      }
    }
    boards.push({ employer: b.employer, ats: b.ats, token: b.token, found, roles: jobs.length, kept: n, rejects });
    await new Promise((res) => setTimeout(res, 300));
  }
  fs.mkdirSync("pipeline-output", { recursive: true });
  fs.writeFileSync("pipeline-output/jobs-intake.json", JSON.stringify({ generatedAt: new Date().toISOString(), kept: kept.length, boards, jobs: kept }, null, 1));
  const live = boards.filter((b) => b.found);
  console.log(`boards answered: ${live.length}/${boards.length}; roles read: ${live.reduce((n, b) => n + b.roles, 0)}; kept: ${kept.length}`);
  for (const b of live.filter((b) => b.kept)) console.log(`  ${b.employer} (${b.ats}): ${b.kept} of ${b.roles}`);
}

if (process.argv[1]?.endsWith("jobs-intake.ts")) main().catch((e) => {
  console.error(e);
  process.exit(1);
});
