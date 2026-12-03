/**
 * A tiny file-backed stand-in for the Supabase client, covering only the
 * calls the pipeline makes. Used by the end-to-end test so seed, harvest
 * and guardian can run as real processes against the same data.
 * Enabled by PIPELINE_FAKE_DB=<path to a JSON file>.
 */
import fs from "node:fs";

type Row = Record<string, any>;
type Store = Record<string, Row[]> & { __seq?: Record<string, number> };

const DEFAULTS: Record<string, () => Row> = {
  sources: () => ({
    status: "candidate", role: "lead", etag: null, last_modified: null, content_hash: null,
    last_checked_at: null, last_success_at: null, successful_runs: 0, consecutive_failures: 0,
    empty_runs: 0, last_error: null, items_seen: 0, opportunities_found: 0, track_hint: null, cite_allowed: true,
  }),
  opportunities: () => ({
    status: "active", status_reason: null, pinned: false, verification: "pending", risk_note: "",
    origin: "pipeline", source_id: null, lead_url: null, value_usd: null, expires_on: null,
    last_checked_at: null, next_check_at: null, page_hash: null, dead_checks: 0, check_note: null,
    last_verified_at: null, first_seen_at: new Date().toISOString(), last_seen_at: new Date().toISOString(),
  }),
  calendar: () => ({
    page_hash: null, last_checked_at: null, checks: 0, misses: 0, cycles_found: 0, last_found_at: null,
    last_error: null, added_by: "feed", notes: null, created_at: new Date().toISOString(),
  }),
  source_items: () => ({}),
  pipeline_runs: () => ({ stats: {} }),
  banned_ids: () => ({}),
};
const SEQ_START: Record<string, number> = { opportunities: 5000 };

export function createFakeClient(file: string) {
  const load = (): Store => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {});
  const save = (s: Store) => fs.writeFileSync(file, JSON.stringify(s));

  function nextId(s: Store, table: string): number {
    s.__seq ??= {};
    const rows = s[table] ?? [];
    const cur = s.__seq[table] ?? Math.max(SEQ_START[table] ?? 1, ...rows.map((r) => Number(r.id) + 1));
    s.__seq[table] = cur + 1;
    return cur;
  }

  return {
    from(table: string) {
      const filters: ((r: Row) => boolean)[] = [];
      let op: "select" | "insert" | "update" | "upsert" = "select";
      let payload: any = null;
      let upsertOpts: any = {};
      let range: [number, number] | null = null;
      let single = false;
      let returning = false;
      const b: any = {
        select() { if (op !== "select") returning = true; return b; },
        order() { return b; },
        limit(n: number) { range = [0, n - 1]; return b; },
        range(a: number, z: number) { range = [a, z]; return b; },
        eq(c: string, v: any) { filters.push((r) => r[c] === v || String(r[c]) === String(v)); return b; },
        in(c: string, vs: any[]) { const set = new Set(vs.map(String)); filters.push((r) => set.has(String(r[c]))); return b; },
        single() { single = true; return b; },
        insert(p: any) { op = "insert"; payload = p; return b; },
        update(p: any) { op = "update"; payload = p; return b; },
        upsert(p: any, o: any) { op = "upsert"; payload = p; upsertOpts = o ?? {}; return b; },
        then(resolve: any, reject: any) {
          try { resolve(run()); } catch (e) { reject(e); }
        },
      };
      function run() {
        const s = load();
        s[table] ??= [];
        const rows = s[table];
        const match = (r: Row) => filters.every((f) => f(r));
        if (op === "select") {
          let out = rows.filter(match).sort((a, z) => Number(a.id) - Number(z.id));
          if (range) out = out.slice(range[0], range[1] + 1);
          if (single) return out[0] ? { data: out[0], error: null } : { data: null, error: { message: "no rows" } };
          return { data: out, error: null };
        }
        if (op === "insert") {
          const list = (Array.isArray(payload) ? payload : [payload]).map((p: Row) => {
            const row = { ...DEFAULTS[table]?.(), ...p };
            if (row.id == null) row.id = nextId(s, table);
            if (rows.some((r) => String(r.id) === String(row.id))) throw new Error(`duplicate id ${row.id} in ${table}`);
            rows.push(row);
            return row;
          });
          save(s);
          return { data: single ? list[0] : list, error: null };
        }
        if (op === "update") {
          const hit = rows.filter(match);
          for (const r of hit) Object.assign(r, payload);
          save(s);
          return { data: returning ? hit : null, error: null };
        }
        // upsert
        const keys = String(upsertOpts.onConflict ?? "id").split(",");
        for (const p of Array.isArray(payload) ? payload : [payload]) {
          const found = rows.find((r) => keys.every((k) => String(r[k]) === String(p[k])));
          if (found) {
            if (!upsertOpts.ignoreDuplicates) Object.assign(found, p);
          } else {
            const row = { ...DEFAULTS[table]?.(), ...p };
            if (row.id == null) row.id = nextId(s, table);
            rows.push(row);
          }
        }
        save(s);
        return { data: null, error: null };
      }
      return b;
    },
  };
}
