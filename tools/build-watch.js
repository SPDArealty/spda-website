// Builds one watch page per film at media/<slug>/index.html, and the video entries in sitemap.xml.
// Google only indexes a video when it is the main content of its own page (a "watch page"),
// so every film gets one. The film data (description, upload date, length) is in data/videos.json;
// the eyebrow, title, price, poster and Instagram link come from the card in media/index.html.
// Run from the repo root after adding a film: node tools/build-watch.js
const fs = require('fs');
const SITE = 'https://spdarealty.com';
const media = fs.readFileSync('media/index.html', 'utf8');
const { videos } = JSON.parse(fs.readFileSync('data/videos.json', 'utf8'));
const esc = s => s.replace(/&(?!amp;|#?\w+;)/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const plain = s => s.replace(/&amp;/g, '&');
// Search results cut a meta description at about 155 characters, so the meta and og descriptions use
// the first whole sentences that fit (or whole words, if the first sentence is longer). The page text,
// the video schema and the video sitemap keep the full description.
const short = (s, max = 155) => {
  if (s.length <= max) return s;
  // Longest opening run of whole sentences that fits. A sentence ends at . ! or ? followed by a space,
  // so figures such as 9.9.2029 or AED 1.5M are not split.
  let end = -1;
  for (const m of s.matchAll(/[.!?](?=\s)/g)) { if (m.index + 1 <= max) end = m.index + 1; else break; }
  if (end > 60) return s.slice(0, end);
  const cut = s.slice(0, max - 1);
  return cut.slice(0, cut.lastIndexOf(' ')).replace(/[,;:\s]+$/, '') + '…';
};
// Dates are stored as days; Google wants a full date-time with a time zone. Dubai is UTC+4 all year.
const isoDate = d => (d.includes('T') ? d : d + 'T12:00:00+04:00');
const seconds = d => { const m = d.match(/PT(?:(\d+)M)?(?:(\d+)S)?/); return (+m[1] || 0) * 60 + (+m[2] || 0); };

// Shared page chrome, taken from the media page so the header, menu and footer stay identical.
const chromeTop = media.slice(media.indexOf('<body>'), media.indexOf('<main id="top">'));
const chromeBottom = media.slice(media.indexOf('</main>') + '</main>'.length);
const cssLinks = (media.match(/<link rel="stylesheet"[^>]*>\n?/g) || []).join('');

const cards = {};
for (const m of media.matchAll(/<article class="vid" id="v-([a-z0-9-]+)">([\s\S]*?)<\/article>/g)) {
  const b = m[2];
  if (!b.includes('<video')) continue; // photo cards have no watch page
  const price = b.match(/<p class="vid-price">(.*?) <span>(.*?)<\/span>/);
  cards[m[1]] = {
    ig: (b.match(/data-ig="([^"]+)"/) || [])[1],
    aria: (b.match(/aria-label="([^"]+)"/) || [])[1],
    eyebrow: b.match(/<p class="eyebrow">(.*?)<\/p>/)[1],
    title: b.match(/<h4>(?:<a [^>]*>)?(.*?)(?:<\/a>)?<\/h4>/)[1],
    aed: price && price[1], usd: price && price[2],
  };
}

const sitemapEntries = [];
for (const v of videos) {
  const c = cards[v.slug];
  if (!c) { console.error('No card in media/index.html for', v.slug); process.exitCode = 1; continue; }
  const url = `${SITE}/media/${v.slug}/`;
  const mp4 = `${SITE}/media/${v.file}.mp4`, jpg = `${SITE}/media/${v.file}.jpg`;
  const hasShare = fs.existsSync(`media/${v.slug}/share.jpg`);
  const ogImg = hasShare ? `${url}share.jpg` : jpg;
  const ttl = `${plain(c.title)} | SPDA Real Estate`;
  const ld = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'VideoObject', '@id': url + '#video', name: plain(c.title), description: v.description,
        thumbnailUrl: [jpg], contentUrl: mp4, uploadDate: isoDate(v.uploadDate), duration: v.duration,
        inLanguage: 'en', isFamilyFriendly: true,
        publisher: { '@type': 'RealEstateAgent', '@id': `${SITE}/#agency`, name: 'SPDA Real Estate L.L.C.', url: SITE + '/' },
      },
      {
        '@type': 'BreadcrumbList', itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'SPDA Real Estate', item: SITE + '/' },
          { '@type': 'ListItem', position: 2, name: 'Media', item: SITE + '/media/' },
          { '@type': 'ListItem', position: 3, name: plain(c.title), item: url },
        ],
      },
    ],
  };
  const price = c.aed ? `\n          <p class="vid-price">${c.aed} <span>${c.usd}</span></p>` : '';
  const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<!-- Built by tools/build-watch.js from data/videos.json and the card in media/index.html. Edit those, then re-run it. -->
<title>${esc(ttl)}</title>
<meta name="description" content="${esc(short(v.description))}">
<link rel="canonical" href="${url}">
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/favicon-192.png" type="image/png" sizes="192x192">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta property="og:type" content="video.other">
<meta property="og:site_name" content="SPDA Real Estate">
<meta property="og:url" content="${url}">
<meta property="og:title" content="${esc(ttl)}">
<meta property="og:description" content="${esc(short(v.description))}">
<meta property="og:image" content="${ogImg}">
<meta property="og:image:type" content="image/jpeg">${hasShare ? '\n<meta property="og:image:width" content="1200">\n<meta property="og:image:height" content="630">' : ''}
<meta property="og:image:alt" content="${esc(plain(c.title))}, a film by SPDA Real Estate">
<meta property="og:video" content="${mp4}">
<meta property="og:video:type" content="video/mp4">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#131313">
<script type="application/ld+json">
${JSON.stringify(ld, null, 1)}
</script>
${cssLinks}</head>
${chromeTop}<main id="top">
  <section class="sec watch" aria-labelledby="w-h">
    <div class="wrap watch-grid">
      <article class="vid" id="v-${v.slug}">
        <div class="vid-frame"><video controls playsinline preload="metadata"${c.ig ? ` data-ig="${c.ig}"` : ''} poster="/media/${v.file}.jpg" aria-label="${c.aria || esc(plain(c.title))}"><source src="/media/${v.file}.mp4" type="video/mp4"></video></div>
      </article>
      <div class="watch-text">
        <p class="eyebrow v"><a href="/media/">Media</a></p>
        <h1 id="w-h">${c.title}</h1>
        <p class="eyebrow">${c.eyebrow}</p>${price}
        <p>${esc(v.description)}</p>
        <p class="cap mono">Released ${new Date(v.uploadDate.slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })} · ${Math.floor(seconds(v.duration) / 60)}:${String(seconds(v.duration) % 60).padStart(2, '0')}</p>
        <div class="actions"><a class="btn ink" href="/#contact">Talk to a founder</a><a class="btn" href="/media/">All films</a></div>
      </div>
    </div>
  </section>
</main>${chromeBottom}`;
  fs.mkdirSync(`media/${v.slug}`, { recursive: true });
  fs.writeFileSync(`media/${v.slug}/index.html`, page);
  sitemapEntries.push(`  <url>
    <loc>${url}</loc>
    <lastmod>${new Date().toISOString().slice(0, 10)}</lastmod>
    <video:video>
      <video:thumbnail_loc>${jpg}</video:thumbnail_loc>
      <video:title>${esc(plain(c.title))}</video:title>
      <video:description>${esc(v.description)}</video:description>
      <video:content_loc>${mp4}</video:content_loc>
      <video:duration>${seconds(v.duration)}</video:duration>
      <video:publication_date>${isoDate(v.uploadDate)}</video:publication_date>
      <video:family_friendly>yes</video:family_friendly>
    </video:video>
  </url>`);
  console.log(v.slug);
}

// sitemap.xml: replace everything between the WATCH PAGES markers.
let sm = fs.readFileSync('sitemap.xml', 'utf8');
const A = '  <!-- WATCH PAGES: built by tools/build-watch.js -->', B = '  <!-- /WATCH PAGES -->';
const block = `${A}\n${sitemapEntries.join('\n')}\n${B}`;
sm = sm.includes(A) ? sm.replace(new RegExp(A.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&') + '[\\s\\S]*?' + B.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')), block)
  : sm.replace('</urlset>', block + '\n</urlset>');
fs.writeFileSync('sitemap.xml', sm);
