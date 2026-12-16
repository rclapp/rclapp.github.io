// Preview a Thermal Flow card without Home Assistant.
// Emulates picture-elements: each element is absolutely positioned at its left/top %
// and centred with translate(-50%, -50%); conditional elements show when every
// condition matches.
//
// Usage: node preview.js CONFIG.json OUT_DIR MDI_FONT_DIR
// Writes OUT_DIR/preview-{idle,demo}-{1280,412}.png
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const [cfgPath, OUT, FONT] = process.argv.slice(2);
const cfg = JSON.parse(fs.readFileSync(cfgPath));
const card = JSON.parse(fs.readFileSync(path.join(OUT, 'elements.json')));
const [up, main] = cfg.floors;

function states(demo) {
  const S = {};
  const t = (e, v) => { if (e) S[e] = { s: String(v), u: '°F' }; };
  t(cfg.outside.temperature, 37);
  S[cfg.outside.weather] = { s: 'rainy' };
  let v = 67.8;
  for (const f of cfg.floors) {
    for (const r of f.rooms) t(r.temperature, (v += 0.4).toFixed(1));
    S[f.climate] = { s: 'heat_cool', a: { current_temperature: 69.4, target_temp_low: 68.5, target_temp_high: 73.5 } };
    S[f.action] = { s: 'idle' };
    S[f.openings] = { s: 'off' };
  }
  if (demo) {
    // Upstairs heating in plain heat mode (one setpoint); main floor paused by an
    // open kitchen window and the patio door.
    S[up.climate] = { s: 'heat', a: { current_temperature: 68.6, temperature: 69 } };
    S[up.action] = { s: 'heating' };
    S[main.climate] = { s: 'off', a: { current_temperature: 67.5, target_temp_low: 68.5, target_temp_high: 73.5 } };
    S[main.action] = { s: 'off' };
    S[main.openings] = { s: 'on' };
    for (const s of main.sensors.filter(s => s.room === 'KITCHEN' && s.x !== 488)) S[s.entity] = { s: 'on' };
  } else {
    S[main.action] = { s: 'fan' };
  }
  return S;
}

const get = (S, e) => S[e] || { s: 'off' };
const icon = (e, s) => e.startsWith('weather') ? 'mdi-weather-pouring'
  : /door/.test(e) ? (s === 'on' ? 'mdi-door-open' : 'mdi-door-closed')
  : (s === 'on' ? 'mdi-window-open-variant' : 'mdi-window-closed-variant');

function html(S) {
  const css = o => Object.entries(o).map(([k, v]) => `${k}:${v}`).join(';');
  const render = el => {
    if (el.type === 'conditional')
      return el.conditions.every(c => get(S, c.entity).s === c.state) ? el.elements.map(render).join('') : '';
    const pos = `position:absolute;transform:translate(-50%,-50%);${css(el.style)}`;
    if (el.type === 'image') return `<img src="${el.image}" style="${pos}">`;
    const x = get(S, el.entity);
    if (el.type === 'state-label') {
      // Like Home Assistant: temperature attributes are shown with their unit.
      if (el.attribute && x.a[el.attribute] === undefined) throw new Error(`${el.entity} has no ${el.attribute}`);
      let v = el.attribute ? Number(x.a[el.attribute]).toFixed(1) + ' °F' : x.s + (x.u ? ' ' + x.u : '');
      return `<div style="${pos}">${v}${el.suffix || ''}</div>`;
    }
    if (el.type === 'state-icon') {
      const color = el.style.color || (x.s === 'on' ? '#ff9800' : '#8a9199');
      return `<i class="mdi ${icon(el.entity, x.s)}" style="${pos};color:${color};font-size:var(--mdc-icon-size);line-height:1"></i>`;
    }
    throw new Error('unknown element ' + el.type);
  };
  return `<html><head><link rel="stylesheet" href="file://${FONT}/css/materialdesignicons.min.css">
  <style>body{margin:0;background:#111;font-family:Roboto,Helvetica,Arial,sans-serif}
  .card{position:relative;margin:8px;border-radius:12px;overflow:hidden}.card>img{display:block;width:100%}</style></head>
  <body><div class="card"><img src="${card.image}">${card.elements.map(render).join('')}</div></body></html>`;
}

(async () => {
  const b = await chromium.launch();
  for (const [name, demo] of [['idle', false], ['demo', true]]) {
    fs.writeFileSync(path.join(OUT, 'p.html'), html(states(demo)));
    for (const [w, scale] of [[1280, 1], [412, 2]]) {
      const p = await b.newPage({ viewport: { width: w, height: 900 }, deviceScaleFactor: scale });
      const errors = [];
      p.on('console', m => m.type() === 'error' && errors.push(m.text()));
      p.on('requestfailed', r => errors.push('failed: ' + r.url().slice(0, 80)));
      await p.goto('file://' + path.join(OUT, 'p.html'));
      await p.waitForTimeout(700);
      const broken = await p.$$eval('img', imgs => imgs.filter(i => !i.naturalWidth).length);
      if (broken || errors.length) throw new Error(`${name}@${w}: ${broken} broken images, ${errors}`);
      await p.locator('.card').screenshot({ path: path.join(OUT, `preview-${name}-${w}.png`) });
      await p.close();
    }
  }
  await b.close();
  console.log('previews ok');
})();
