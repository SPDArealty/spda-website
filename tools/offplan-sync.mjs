// SPDA Real Estate: pull Dubai off-plan projects from the BlackDrive Live API
// into static JSON for the /off-plan/ page.
//
// Usage:   node tools/offplan-sync.mjs            (project list only, ~12 requests)
//          node tools/offplan-sync.mjs --plans    (also fetch floor plans for new or updated projects)
//
// The API key is read from the BLACKDRIVE_API_KEY environment variable
// (a GitHub Actions secret). It is never written to any file.
// Plan allowance: 100,000 requests a month, 60 a minute. A run uses 11 requests for the list
// plus one per project whose record changed, so about 770 at most.
//
// If the pull looks incomplete or wrong (see check()), the run stops with an error before
// anything is written and the site keeps the last good data. After checking the figures,
// run the workflow by hand with "accept" ticked (SYNC_ACCEPT=true) to let a real change through.

import { readFile, writeFile, mkdir } from "node:fs/promises";

const API = "https://api.blackdrive.net/v2";
const OUT = new URL("../data/offplan/", import.meta.url);
const KEY = process.env.BLACKDRIVE_API_KEY || "";
const WITH_PLANS = process.argv.includes("--plans");
const PLAN_LIMIT = Number(process.env.PLAN_LIMIT || 1000); // max floor-plan requests per run
const ACCEPT = process.env.SYNC_ACCEPT === "true";
const MAX_DROP = 0.2;         // stop if more than 20% of projects disappear since the last run
const MAX_PRICE_MOVES = 0.3;  // stop if more than 30% of starting prices change at once
const MAX_PLAN_FAILS = 10;    // floor-plan failures in a row before the run stops asking
let requests = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(path) {
  for (let attempt = 0; attempt < 4; attempt++) {
    requests++;
    const res = await fetch(API + path, { headers: KEY ? { "X-API-Key": KEY } : {} });
    if (res.status === 429 || res.status >= 500) {
      const body = await res.json().catch(() => ({}));
      if (body.requests_used && body.monthly_limit && body.requests_used >= body.monthly_limit) {
        throw new Error(`Monthly allowance used (${body.requests_used}/${body.monthly_limit})`);
      }
      await sleep(((body.retry_after_seconds || 5 * (attempt + 1)) + 1) * 1000);
      continue;
    }
    if (!res.ok) {
      if (res.status === 401 || res.status === 403 || attempt === 3) throw new Error(`${path} returned HTTP ${res.status}`);
      await sleep(3000 * (attempt + 1)); // the API sometimes returns a stray 404 or 502
      continue;
    }
    await sleep(1100); // stay under 60 a minute
    return res.json();
  }
  throw new Error(`${path} kept failing`);
}

const num = (v) => (v === null || v === undefined || v === "" ? null : Number(v));

function plan(p) {
  // BlackDrive returns up to four stages; keep them only when they add up to 100%.
  if (!p) return null;
  const parts = ["one", "two", "three", "four"].map((k) => num(p[k]) || 0);
  const total = parts.reduce((a, b) => a + b, 0);
  return Math.round(total) === 100 ? parts : null;
}

const area = (s) => (s ? s.replace(/\s*\(.*\)\s*$/, "").trim() : null);

function slim(p) {
  return {
    id: String(p.id),
    name: p.project_name,
    dev: p.developer,
    area: area(p.community),
    sub: area(p.subcommunity),
    price: num(p.price_from),
    ho: p.handover,
    beds: p.bedrooms ? [p.bedrooms.min, p.bedrooms.max] : null,
    size: [num(p.min_size), num(p.max_size)],
    types: p.property_types || [],
    plan: plan(p.payment_plan),
    img: (p.images || []).slice(0, 12),
    lat: num(p.latitude),
    lng: num(p.longitude),
    brochure: p.brochure || null,
    amenities: (p.amenities || []).slice(0, 12),
    nplans: p.floor_plan_count || 0,
    stage: p.stage,
    upd: p.updated_at,
  };
  // The developer's marketing description is left out on purpose (SPDA voice).
}

const safeId = (id) => id.replace(/[^A-Za-z0-9_-]/g, "_");

// Official corrections (data/offplan/overrides.json), checked against the developer's own
// published sources. Fields starting with "_" are notes; every other field replaces BlackDrive's.
async function loadOverrides() {
  try {
    const o = JSON.parse(await readFile(new URL("overrides.json", OUT)));
    return Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith("_")).map(([id, fix]) =>
      [id, Object.fromEntries(Object.entries(fix).filter(([k]) => !k.startsWith("_")))]));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    return {};
  }
}

// Compare a new pull with the data on the site. Returns the reasons not to publish it.
function check(all, listed, expected, prev) {
  const problems = [];
  if (!listed.length) problems.push("no projects to list");
  if (all.length < expected * 0.98) problems.push(`BlackDrive reports ${expected} projects but only ${all.length} arrived`);
  if (!prev) return problems;
  if (prev.total && all.length < prev.total * (1 - MAX_DROP)) problems.push(`projects received fell from ${prev.total} to ${all.length}`);
  if (listed.length < prev.count * (1 - MAX_DROP)) problems.push(`listed projects fell from ${prev.count} to ${listed.length}`);
  const was = new Map(prev.projects.map((p) => [p.id, p.price]));
  const known = listed.filter((p) => was.has(p.id));
  const moved = known.filter((p) => was.get(p.id) !== p.price);
  if (moved.length > known.length * MAX_PRICE_MOVES) problems.push(`${moved.length} of ${known.length} starting prices changed at once`);
  for (const p of moved) {
    const ratio = p.price / was.get(p.id);
    if (ratio > 1.5 || ratio < 0.67) console.warn(`Large price change, worth checking: ${p.name} (${p.id}) AED ${was.get(p.id)} to ${p.price}`);
  }
  return problems;
}

async function main() {
  const P = new URL("p/", OUT);
  await mkdir(P, { recursive: true });
  const today = new Date().toISOString().slice(0, 10);

  const fixes = await loadOverrides();
  let prev = null;
  try { prev = JSON.parse(await readFile(new URL("list.json", OUT))); } catch (e) { if (e.code !== "ENOENT") throw e; }
  const byId = new Map(); // a record can repeat if BlackDrive updates it between two pages
  let page = 1, pages = 1, meta = null;
  do {
    const r = await get(`/projects?emirate=Dubai&sort=updated_desc&page=${page}&size=100`);
    meta = meta || { status: r.data_status, updated: r.last_updated_at, total: r.total || 0 };
    pages = r.total_pages;
    for (const p of r.data) {
      const s = slim(p);
      const { units, ...fix } = fixes[s.id] || {};
      byId.set(s.id, { ...s, ...fix, fixUnits: units || null });
    }
  } while (++page <= pages);
  const all = [...byId.values()];

  // List only projects still being sold, with a price and a handover date still ahead.
  // "hide": true in overrides.json drops a record, e.g. a second BlackDrive entry for the same project.
  const listed = all.filter((p) => !p.hide && p.price && p.ho && p.ho >= today && !["COMPLETED", "SOLD_OUT"].includes(p.stage));

  const problems = check(all, listed, meta.total, prev);
  if (problems.length) {
    if (!ACCEPT) throw new Error(`Nothing was changed, the site keeps the last good data: ${problems.join("; ")}`);
    console.warn(`Accepted by hand: ${problems.join("; ")}`);
  }

  let fetched = 0, failsInARow = 0, kept = 0;
  for (const p of listed) {
    const file = new URL(`${safeId(p.id)}.json`, P);
    let old = null;
    try { old = JSON.parse(await readFile(file)); } catch {}
    // Corrected units win; cached BlackDrive units are reused only if they were not corrections.
    let units = p.fixUnits || (old && (old.unitsUpd || old.upd) === p.upd && !old.fixed ? old.units : null);
    if (WITH_PLANS && !units && p.nplans && fetched < PLAN_LIMIT && failsInARow < MAX_PLAN_FAILS) {
      try {
        const r = await get(`/projects/${encodeURIComponent(p.id)}/floor-plans`);
        if (!r.data?.length) throw new Error("BlackDrive returned no floor plans");
        units = r.data.map((u) => ({
          layout: u.layout, beds: u.bedrooms, type: u.bedroom_type,
          sqft: num(u.area_sq_ft), price: num(u.price_aed), img: u.image_url,
        }));
        failsInARow = 0;
      } catch (e) {
        failsInARow++;
        console.warn(`Skipped floor plans for ${p.id}: ${e.message}`);
      }
      fetched++;
    }
    // No fresh floor plans: keep the last good ones. unitsUpd records which BlackDrive version
    // they came from, so the next run asks again.
    let unitsUpd = null;
    if (!units && p.nplans && old?.units && !old.fixed) {
      units = old.units;
      unitsUpd = old.unitsUpd || old.upd;
      kept++;
    }
    const { fixUnits, hide, ...rest } = p;
    await writeFile(file, JSON.stringify({ ...rest, units: units || null, ...(unitsUpd ? { unitsUpd } : {}), ...(fixUnits ? { fixed: true } : {}) }));
  }

  const list = listed.map((p) => ({
    id: p.id, f: safeId(p.id), name: p.name, dev: p.dev, area: p.area, price: p.price, ho: p.ho,
    beds: p.beds, types: p.types, plan: p.plan, img: p.img[0] || null, upd: p.upd, stage: p.stage,
  }));
  await writeFile(new URL("list.json", OUT), JSON.stringify({
    source: "BlackDrive Live API",
    data_status: meta.status,
    source_updated: meta.updated,
    synced: new Date().toISOString(),
    total: all.length,
    count: list.length,
    projects: list,
  }));
  console.log(`Dubai projects: ${all.length}, listed: ${listed.length}, floor plans requested: ${fetched}, older floor plans kept: ${kept}, requests used: ${requests}`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
