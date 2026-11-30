// Builds one 1200x630 link-card image (media/<slug>/share.jpg) per priced video in media/index.html.
// The page at media/<slug>/ is the film's watch page: run node tools/build-watch.js after this.
// Run from the repo root: NODE_PATH=$(npm root -g) node tools/build-share.js <fonts-dir>
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const fonts = process.argv[2];
const html = fs.readFileSync('media/index.html', 'utf8');
const esc = s => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const cards = [...html.matchAll(/<article class="vid" id="v-([a-z0-9-]+)">[\s\S]*?poster="([^"]+)"[\s\S]*?<p class="eyebrow">(.*?)<\/p><h4>(?:<a [^>]*>)?(.*?)(?:<\/a>)?<\/h4>\s*<p class="vid-price">(.*?) <span>(.*?)<\/span>/g)]
  .map(m => ({ slug: m[1], poster: m[2], eyebrow: m[3].replace(/&amp;/g, '&'), title: m[4].replace(/&amp;/g, '&'), aed: m[5], usd: m[6] }));
const wm = fs.readFileSync('images/spda-wordmark-bone.svg', 'utf8');
const b64 = f => fs.readFileSync(f).toString('base64');
const font = `@font-face{font-family:N;font-weight:700;src:url(data:font/otf;base64,${b64(fonts + '/NimbusSanL-Bol.otf')})}@font-face{font-family:N;font-weight:400;src:url(data:font/otf;base64,${b64(fonts + '/NimbusSanL-Reg.otf')})}`;
const base = `${font}*{margin:0;box-sizing:border-box}body{width:1200px;height:630px;background:#131313;color:#F2EDE7;font-family:N,sans-serif;position:relative;overflow:hidden}`;
(async () => {
  const br = await chromium.launch(); const pg = await br.newPage({ viewport: { width: 1200, height: 630 } });
  for (const c of cards) {
    const img = 'data:image/jpeg;base64,' + b64(c.poster.replace(/^\//, ''));
    await pg.setContent(`<style>${base}
.l{position:absolute;left:72px;top:64px;width:640px}.mk{width:150px}.mk svg{width:100%;height:auto;display:block}
.e{position:absolute;left:72px;top:230px;width:640px;font-size:20px;letter-spacing:.14em;text-transform:uppercase;color:#C9B8A3}
.t{position:absolute;left:72px;top:276px;width:640px;font-size:56px;line-height:1.08;font-weight:700}
.p{position:absolute;left:72px;bottom:64px;font-size:32px;font-weight:700}.p span{font-weight:400;color:#C9B8A3;margin-left:14px;font-size:26px}
.bar{position:absolute;left:72px;bottom:130px;width:56px;height:4px;background:#D94F2B}
.f{position:absolute;right:0;top:0;width:354px;height:630px;background:url(${img}) center/cover}
</style><div class="l"><div class="mk">${wm}</div></div><div class="e">${c.eyebrow.replace(/ · /g, '  /  ')}</div><div class="t">${c.title}</div><div class="bar"></div><div class="p">${c.aed}<span>${c.usd}</span></div><div class="f"></div>`);
    fs.mkdirSync(`media/${c.slug}`, { recursive: true });
    await pg.screenshot({ path: `media/${c.slug}/share.jpg`, type: 'jpeg', quality: 88 });
    console.log(c.slug);
  }
  // site-wide card: SPDA letters only
  await pg.setContent(`<style>${base}.c{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center}.mk{width:520px}.mk svg{width:100%;height:auto;display:block}.bar{display:none}.u{position:absolute;bottom:48px;width:100%;text-align:center;font-size:20px;letter-spacing:.2em;color:#C9B8A3}</style><div class="c"><div class="mk">${wm}</div><div class="bar"></div></div><div class="u">SPDAREALTY.COM</div>`);
  await pg.screenshot({ path: 'og-image.jpg', type: 'jpeg', quality: 90 });
  await br.close();
})();
