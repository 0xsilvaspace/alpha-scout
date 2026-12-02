/**
 * Tavily web search (https://docs.tavily.com). Free tier, no card: about
 * 1,000 credits a month; a "basic" search costs one. The Scout makes
 * ~4 a night. Key: GitHub secret TAVILY_API_KEY.
 *
 * Returns plain result links the pipeline is allowed to store and use.
 */
import { USER_AGENT } from "../config";

export class SearchUnavailable extends Error {}

export interface SearchHit {
  url: string;
  title: string;
}

export async function tavilySearch(
  query: string,
  key: string | undefined,
  opts: { maxResults?: number; timeRange?: "day" | "week" | "month" | "year" } = {},
): Promise<SearchHit[]> {
  if (!key) throw new SearchUnavailable("TAVILY_API_KEY is not set");
  const body: Record<string, unknown> = {
    query,
    search_depth: "basic",
    topic: "general",
    max_results: Math.min(opts.maxResults ?? 8, 20),
    include_answer: false,
    include_raw_content: false,
  };
  if (opts.timeRange) body.time_range = opts.timeRange;

  let res: Response;
  try {
    res = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}`, "User-Agent": USER_AGENT },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    throw new SearchUnavailable(`Tavily unreachable: ${(e as Error).message}`);
  }
  if (res.status === 401 || res.status === 403) throw new SearchUnavailable(`Tavily rejected the key (HTTP ${res.status})`);
  if (res.status === 429 || res.status === 432 || res.status === 433)
    throw new SearchUnavailable(`Tavily limit reached (HTTP ${res.status})`);
  if (!res.ok) throw new SearchUnavailable(`Tavily HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const json = (await res.json()) as { results?: { url?: string; title?: string }[] };
  return (json.results ?? [])
    .filter((r) => typeof r.url === "string" && /^https?:\/\//.test(r.url))
    .map((r) => ({ url: r.url!, title: String(r.title ?? "") }));
}
