#!/usr/bin/env node
/**
 * Pull one freely-licensed photograph of each Premier League ground from
 * Wikimedia Commons, and record who took it.
 *
 * Run this on a machine with normal internet access:
 *
 *     node scripts/fetch-stadium-art.mjs
 *
 * Safe to run repeatedly. A club whose photograph is already on disk is
 * skipped, so a re-run only picks up what is still missing.
 *
 * Output:  stadium-art/<club>.jpg          the photographs
 *          stadium-art/credits.json        title, author, licence, source URL
 *          stadium-art/CREDITS.md          the same, readable
 *
 * ── The licence filter is the point of this script ──────────────────────────
 * Commons hosts plenty of files that are NOT free — fair-use logos, "permission
 * granted for Wikipedia only", all-rights-reserved uploads that slipped through.
 * ALLOWED below is a whitelist, not a blacklist: anything whose licence string
 * is not recognised is skipped rather than downloaded, because the failure mode
 * of guessing wrong is using someone's photograph without the right to.
 *
 * Attribution is not optional for CC-BY and CC-BY-SA. credits.json exists so
 * the app can show it; do not throw it away.
 */

import { mkdir, writeFile, readFile, access } from 'node:fs/promises'
import { join } from 'node:path'

const OUT = 'stadium-art'
const API = 'https://commons.wikimedia.org/w/api.php'
const UA  = 'BaawaPredictorLeague/1.0 (private hobby app; contact via github.com/fleabag013)'

/** Club → the ground, and the search terms most likely to find the outside of it. */
const GROUNDS = [
  ['arsenal',        'Emirates Stadium',                'Emirates Stadium Arsenal aerial exterior'],
  ['aston-villa',    'Villa Park',                      'Villa Park Aston Villa stadium'],
  ['bournemouth',    'Vitality Stadium',                'Dean Court Vitality Stadium Bournemouth'],
  ['brentford',      'Gtech Community Stadium',         'Brentford Community Stadium'],
  ['brighton',       'American Express Stadium',        'Falmer Stadium Brighton Amex'],
  ['chelsea',        'Stamford Bridge',                 'Stamford Bridge Chelsea stadium exterior'],
  ['coventry',       'Coventry Building Society Arena', 'Ricoh Arena Coventry stadium'],
  ['crystal-palace', 'Selhurst Park',                   'Selhurst Park Crystal Palace stadium'],
  // Goodison, not the new ground: Hill Dickinson Stadium is too recent for
  // Commons to have much of it, and what there is shows a building site.
  ['everton',        'Goodison Park',                   'Goodison Park Everton stadium exterior'],
  ['fulham',         'Craven Cottage',                  'Craven Cottage Fulham stadium'],
  ['hull',           'MKM Stadium',                     'KCOM Stadium Hull City'],
  ['ipswich',        'Portman Road',                    'Portman Road Ipswich Town stadium'],
  ['leeds',          'Elland Road',                     'Elland Road Leeds United stadium'],
  ['liverpool',      'Anfield',                         'Anfield stadium aerial main stand'],
  ['man-city',       'Etihad Stadium',                  'City of Manchester Stadium Etihad'],
  ['man-utd',        'Old Trafford',                    'Old Trafford stadium aerial exterior forecourt'],
  ['newcastle',      "St James' Park",                  'St James Park Newcastle stadium aerial skyline'],
  ['nottm-forest',   'City Ground',                     'City Ground Nottingham Forest stadium'],
  ['sunderland',     'Stadium of Light',                'Stadium of Light Sunderland aerial exterior'],
  ['spurs',          'Tottenham Hotspur Stadium',       'Tottenham Hotspur Stadium aerial exterior'],
]

/**
 * Hand-picked files, for grounds the search cannot find a free photo of.
 *
 * Paste the File: title exactly as it appears in the Wikipedia or Commons URL,
 * with underscores turned back into spaces. The licence is still checked
 * against ALLOWED below — a hand-picked file is not a licence override, it is
 * only a search override. If the file turns out to be non-free the script says
 * so and skips it, which is the whole reason picking by hand is safe.
 */
const PICKS = {
  arsenal:     'File:London Emirates Stadium arsenal.jpg',
  chelsea:     'File:London Stamford Bridge.jpg',
  everton:     'File:2023 07 31 arne mueseler 00023-Verbessert-RR (53105680992).jpg',
  fulham:      'File:Craven Cottage view from Johnny Haynes Stand.jpg',
  leeds:       'File:Elland Road panarama.jpg',
  liverpool:   'File:Panorama of Anfield with new main stand (29676137824).jpg',
  'man-city':  'File:City of Manchester Stadium 2023 cropped.jpg',
  'man-utd':   'File:2023 07 31 arne mueseler 00060-Verbessert-RR (53106651455).jpg',
  newcastle:   'File:Newcastle st-james-park stadium.jpg',
  spurs:       'File:London Tottenham Hotspur Stadium.jpg',
  sunderland:  'File:Sunderland stadium of light.jpg',
}

// Whitelist. Matched case-insensitively against the licence's short name.
const ALLOWED = [
  'cc0', 'public domain', 'pd-', 'cc by 1.0', 'cc by 2.0', 'cc by 2.5', 'cc by 3.0', 'cc by 4.0',
  'cc by-sa 1.0', 'cc by-sa 2.0', 'cc by-sa 2.5', 'cc by-sa 3.0', 'cc by-sa 4.0',
]
const isFree = s => {
  const l = String(s ?? '').toLowerCase()
  return l.length > 0 && ALLOWED.some(a => l.includes(a))
}

const strip = h => String(h ?? '')
  .replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()

const sleep = ms => new Promise(r => setTimeout(r, ms))

/**
 * Fetch with backoff.
 *
 * Commons answers 429 the moment you go at it in a tight loop, and the first
 * version of this script did exactly that: twenty requests four hundred
 * milliseconds apart, no retry, thirteen failures. Wikimedia tells you how long
 * to wait in Retry-After when it feels like it; when it does not, back off
 * exponentially rather than guessing a fixed delay.
 */
async function grab(url, tries = 5) {
  let wait = 2000
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': UA } })
    if (res.ok) return res

    const retryable = res.status === 429 || res.status === 503 || res.status >= 500
    if (!retryable || attempt >= tries) throw new Error(`HTTP ${res.status}`)

    const header = Number(res.headers.get('retry-after'))
    const pause  = Number.isFinite(header) && header > 0 ? header * 1000 : wait
    process.stdout.write(`(${res.status}, waiting ${Math.round(pause / 1000)}s) `)
    await sleep(pause)
    wait = Math.min(wait * 2, 30_000)
  }
}

async function api(params, host = API) {
  const url = `${host}?${new URLSearchParams({ format: 'json', formatversion: '2', ...params })}`
  const res = await grab(url)
  return res.json()
}

const exists = p => access(p).then(() => true, () => false)

/**
 * One named file. Commons first, then en.wikipedia — plenty of images used on
 * Wikipedia articles are stored locally rather than on Commons, and a Commons
 * lookup simply reports them missing.
 */
async function findNamed(title) {
  for (const host of [API, 'https://en.wikipedia.org/w/api.php']) {
    const body = await api({
      action: 'query', titles: title,
      prop: 'imageinfo', iiprop: 'url|size|extmetadata', iiurlwidth: '1600',
    }, host)
    const page = body?.query?.pages?.[0]
    const info = page?.imageinfo?.[0]
    if (!info) continue

    const meta    = info.extmetadata ?? {}
    const licence = strip(meta.LicenseShortName?.value)
    if (!isFree(licence)) {
      throw new Error(`licence is "${licence || 'unstated'}" — not free, skipped`)
    }
    return {
      title: page.title,
      url:      info.thumburl ?? info.url,
      descurl:  info.descriptionurl,
      licence,
      author:   strip(meta.Artist?.value) || 'Unknown',
      width: info.width ?? 0, height: info.height ?? 0,
    }
  }
  throw new Error('file not found on Commons or en.wikipedia')
}

/** Best free, landscape, reasonably large photograph for one search. */
async function findPhoto(search) {
  const body = await api({
    action: 'query', generator: 'search', gsrsearch: `filetype:bitmap ${search}`,
    gsrnamespace: '6', gsrlimit: '25',
    prop: 'imageinfo', iiprop: 'url|size|extmetadata', iiurlwidth: '1600',
  })
  const pages = body?.query?.pages ?? []

  const scored = pages.flatMap(p => {
    const info = p.imageinfo?.[0]
    if (!info) return []
    const meta    = info.extmetadata ?? {}
    const licence = strip(meta.LicenseShortName?.value)
    if (!isFree(licence)) return []

    const { width = 0, height = 0 } = info
    if (width < 1200) return []
    const ratio = width / (height || 1)
    if (ratio < 1.2) return []                       // portraits crop badly behind text

    // Prefer wide, big, and not a scan of a map or a crowd close-up.
    const title = p.title.toLowerCase()
    let score = Math.min(width, 4000) / 1000 + ratio
    if (/aerial|panoram|exterior|outside/.test(title)) score += 2
    if (/map|plan|diagram|logo|badge|ticket|programme|crowd/.test(title)) score -= 5
    // Interiors flatten into noise once the colour is stripped out — a stand
    // full of people becomes grey speckle. Prefer the outside of the ground.
    if (/interior|inside|pitch|stand |terrace|concourse|seat/.test(title)) score -= 2

    return [{
      score, title: p.title,
      url:      info.thumburl ?? info.url,
      descurl:  info.descriptionurl,
      licence,
      author:   strip(meta.Artist?.value) || 'Unknown',
      width, height,
    }]
  }).sort((a, b) => b.score - a.score)

  return scored[0] ?? null
}

async function main() {
  await mkdir(OUT, { recursive: true })

  // Resume rather than restart: keep what a previous run already fetched, and
  // keep its credits, which are the part that cannot be regenerated from the
  // file on disk.
  const credits = await readFile(join(OUT, 'credits.json'), 'utf8')
    .then(JSON.parse).catch(() => [])
  let missing = 0

  for (const [slug, ground, search] of GROUNDS) {
    process.stdout.write(`  ${ground.padEnd(34)} `)

    if (await exists(join(OUT, `${slug}.jpg`)) && credits.some(c => c.slug === slug)) {
      console.log('already have it')
      continue
    }

    try {
      const hit = PICKS[slug] ? await findNamed(PICKS[slug]) : await findPhoto(search)
      if (!hit) { console.log('— no freely licensed photo found'); missing++; continue }

      await sleep(700)                 // the images come from a different host
      const img = await grab(hit.url)
      const buf = Buffer.from(await img.arrayBuffer())
      await writeFile(join(OUT, `${slug}.jpg`), buf)

      credits.push({ slug, ground, ...hit, bytes: buf.length })
      console.log(`ok  ${hit.licence}  (${Math.round(buf.length / 1024)} KB)`)
    } catch (err) {
      console.log(`FAILED — ${err.message}`)
      missing++
    }
    await sleep(1500)                            // be polite to Commons
  }

  // Last entry wins. A re-download after deleting a club's photo appends a
  // second record for that slug, and the newer one describes the file actually
  // on disk — so keeping the first would credit the wrong photographer. For
  // CC BY-SA that is not a cosmetic error, it is the licence condition.
  const latest = new Map()
  for (const c of credits) latest.set(c.slug, c)
  const clean = [...latest.values()].sort((a, b) => a.slug.localeCompare(b.slug))

  await writeFile(join(OUT, 'credits.json'), JSON.stringify(clean, null, 2) + '\n')
  await writeFile(join(OUT, 'CREDITS.md'),
    '# Stadium photograph credits\n\n'
    + 'Every image in this folder is used under the licence shown. CC BY and\n'
    + 'CC BY-SA require the author to be credited wherever the image appears.\n\n'
    + clean.map(c =>
        `- **${c.ground}** — ${c.author}, ${c.licence}\n  ${c.descurl}`).join('\n') + '\n')

  console.log(`\n  ${clean.length}/${GROUNDS.length} in ${OUT}/`)
  if (missing) {
    console.log(`  ${missing} still missing — run it again, it will only retry those.`)
  }
  console.log('  Credits written to stadium-art/CREDITS.md — keep them.')
}

main().catch(e => { console.error(e); process.exitCode = 1 })
