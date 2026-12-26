// Turns live map tiles into ground paintings, heights, buildings, trees and street furniture.
importScripts('https://cdn.jsdelivr.net/npm/earcut@2.2.4/dist/earcut.min.js');
const TAU = Math.PI * 2, tiles = new Map(), dems = new Map(); let TPL = '', base = null, bw = 1024, bh = 512, baseReady;
const DEM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/';
const rnd = s => { s = Math.sin(s * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s) };

// ---- vector tile decoding
function decode(buf) {
  const b = new Uint8Array(buf), dv = new DataView(buf), td = new TextDecoder(); let p = 0;
  const vi = () => { let r = 0, m = 1, c; do { c = b[p++]; r += (c & 127) * m; m *= 128 } while (c > 127); return r };
  const skip = w => { if (w === 0) vi(); else if (w === 1) p += 8; else if (w === 2) { const n = vi(); p += n } else p += 4 };
  const msg = (end, f) => { while (p < end) { const k = vi(), t = k >> 3, w = k & 7; if (!f(t, w)) skip(w) } };
  const out = {};
  msg(b.length, t => {
    if (t !== 3) return false;
    const e = vi() + p, L = { keys: [], vals: [], feats: [], extent: 4096 };
    msg(e, t => {
      if (t === 1 || t === 3) { const n = vi(), s = td.decode(b.subarray(p, p + n)); p += n; t === 1 ? L.name = s : L.keys.push(s) }
      else if (t === 5) L.extent = vi();
      else if (t === 4) {
        const e = vi() + p; let v = null;
        msg(e, t => {
          if (t === 1) { const n = vi(); v = td.decode(b.subarray(p, p + n)); p += n }
          else if (t === 2) { v = dv.getFloat32(p, true); p += 4 } else if (t === 3) { v = dv.getFloat64(p, true); p += 8 }
          else if (t === 6) { const z = vi(); v = z % 2 ? -(z + 1) / 2 : z / 2 } else if (t === 7) v = !!vi(); else v = vi();
          return true
        }); L.vals.push(v)
      } else if (t === 2) {
        const e = vi() + p, f = { tags: [], type: 0, g: 0, ge: 0 };
        msg(e, t => {
          if (t === 2) { const e = vi() + p; while (p < e) f.tags.push(vi()) } else if (t === 3) f.type = vi();
          else if (t === 4) { const n = vi(); f.g = p; f.ge = p + n; p += n } else return false; return true
        }); L.feats.push(f)
      } else return false; return true
    });
    for (const f of L.feats) {
      f.p = {}; for (let i = 0; i < f.tags.length; i += 2) f.p[L.keys[f.tags[i]]] = L.vals[f.tags[i + 1]];
      const rings = []; let r, x = 0, y = 0; p = f.g;
      while (p < f.ge) {
        const c = vi(), id = c & 7, n = c >> 3;
        if (id === 7) { r && r.push(r[0], r[1]); continue }
        for (let i = 0; i < n; i++) { const a = vi(), d = vi(); x += (a >> 1) ^ -(a & 1); y += (d >> 1) ^ -(d & 1); if (id === 1) rings.push(r = [x, y]); else r.push(x, y) }
      }
      f.r = rings; delete f.tags
    }
    p = e; out[L.name] = L.feats; return true
  });
  return out
}
const cached = (m, k, make, max) => { let v = m.get(k); if (!v) { v = make(); m.set(k, v); if (m.size > max) m.delete(m.keys().next().value) } return v };
async function get(url, kind) { for (let i = 0; i < 3; i++) { try { const r = await fetch(url); if (r.ok) return await r[kind](); if (r.status === 404 || r.status === 403 || r.status === 204) return null } catch (e) { } await new Promise(r => setTimeout(r, 400 * (i + 1) ** 2)) } return null }
const tile = (z, x, y) => cached(tiles, z + '/' + x + '/' + y, async () => { const b = await get(TPL.replace('{z}', z).replace('{x}', x).replace('{y}', y), 'arrayBuffer'); try { return b && b.byteLength ? decode(b) : {} } catch (e) { return {} } }, 40);
const dem = (z, x, y) => cached(dems, z + '/' + x + '/' + y, async () => {
  const n = 2 ** z; if (y < 0 || y >= n) return null; x = (x % n + n) % n;
  const bl = await get(DEM + z + '/' + x + '/' + y + '.png', 'blob'); if (!bl) return null;
  const im = await createImageBitmap(bl, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }), c = new OffscreenCanvas(256, 256), g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(im, 0, 0); const d = g.getImageData(0, 0, 256, 256).data, o = new Float32Array(65536);
  for (let i = 0; i < 65536; i++) o[i] = Math.max(0, d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768); return o
}, 60);
// Terrain: smooth in towns, full detail plus crags where it is steep, level under landmarks
let FL = []; const C0 = 40075016.686, ss = (a, b, v) => { v = Math.max(0, Math.min(1, (v - a) / (b - a))); return v * v * (3 - 2 * v) };
const h2 = (i, j) => { let n = Math.imul(i, 374761393) + Math.imul(j, 668265263) | 0; n = Math.imul(n ^ n >>> 13, 1274126177); return ((n ^ n >>> 16) >>> 0) / 4294967296 };
const vn = (x, y) => { const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g), a = h2(i, j), b = h2(i + 1, j), c = h2(i, j + 1), d = h2(i + 1, j + 1); return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v };
const ridge = (x, y) => { let s = 0, a = .55, w = 1; for (let k = 0; k < 4; k++) { const r = 1 - Math.abs(vn(x, y) * 2 - 1); s += r * r * a * w; w = r; const t = x * 1.62 - y * 1.18; y = x * 1.18 + y * 1.62 + 17.3; x = t + 9.1; a *= .52 } return s };
async function relief(x0, y0, x1, y1, z) {
  if (z < 10) return raw(x0, y0, x1, y1, Math.max(0, z - 1)); const lat = Math.atan(Math.sinh(Math.PI * (1 - (y0 + y1)))), w = C0 * Math.cos(lat), e = 55 / w, lo = await raw(x0 - e, y0 - e, x1 + e, y1 + e, Math.min(11, z - 2)); let any = false; for (let i = 0; i <= 6 && !any; i++)for (let j = 0; j <= 6; j++) { const x = x0 + (x1 - x0) * i / 6, y = y0 + (y1 - y0) * j / 6; if (Math.hypot(lo(x + e, y) - lo(x - e, y), lo(x, y + e) - lo(x, y - e)) / 110 > .06) { any = true; break } } if (!any) return lo;
  const hi = await raw(x0, y0, x1, y1, Math.min(13, z - 1));
  return (x, y) => { const s = Math.hypot(lo(x + e, y) - lo(x - e, y), lo(x, y + e) - lo(x, y - e)) / 110, a = lo(x, y), k = ss(.08, .24, s); if (k <= 0) return a; let h = a + (hi(x, y) - a) * k; const c = ss(.3, .85, s); if (c > 0 && z > 11) h += c * (ridge(x * w / 150, y * w / 150) - .42) * 46; return h }
}
async function sampler(x0, y0, x1, y1, z) {
  const f = await relief(x0, y0, x1, y1, z), near = z < 9 ? [] : FL.filter(l => l.x > x0 - l.R * 1.5 && l.x < x1 + l.R * 1.5 && l.y > y0 - l.R * 1.5 && l.y < y1 + l.R * 1.5); if (!near.length) return f;
  for (const l of near) if (l.h == null) l.h = (await relief(l.x, l.y, l.x, l.y, 14))(l.x, l.y);
  return (mx, my) => { let h = f(mx, my); for (const l of near) { const d = Math.hypot(mx - l.x, my - l.y) / l.R; if (d < 1.45) h += (l.h - h) * (1 - ss(1, 1.45, d)) } return h }
}
async function raw(x0, y0, x1, y1, z) {
  const S = 256 * 2 ** z, a = Math.floor((x0 * S - 3) / 256), b = Math.floor((x1 * S + 3) / 256), c = Math.floor((y0 * S - 3) / 256), d = Math.floor((y1 * S + 3) / 256), w = b - a + 1, T = [], ps = [];
  for (let y = c; y <= d; y++)for (let x = a; x <= b; x++)ps.push(dem(z, x, y).then(t => { T[(y - c) * w + x - a] = t })); await Promise.all(ps);
  const px = (x, y) => { const tx = (x >> 8) - a, ty = (y >> 8) - c, t = T[ty * w + tx]; return t ? t[(y & 255) * 256 + (x & 255)] : 0 };
  const W = f => { const g = 1 - f; return [g * g * g / 6, (4 - 6 * f * f + 3 * f * f * f) / 6, (4 - 6 * g * g + 3 * g * g * g) / 6, f * f * f / 6] };
  return (mx, my) => { const X = mx * S - .5, Y = my * S - .5, xi = Math.floor(X), yi = Math.floor(Y), wx = W(X - xi), wy = W(Y - yi); let h = 0; for (let j = 0; j < 4; j++) { let r = 0; for (let i = 0; i < 4; i++)r += wx[i] * px(xi - 1 + i, yi - 1 + j); h += r * wy[j] } return h }
}
// Satellite colour, brightened, with sea pixels filled from nearby land
async function loadBase(url) {
  const bl = await get(url, 'blob'); base = new OffscreenCanvas(bw, bh); const g = base.getContext('2d', { willReadFrequently: true });
  if (!bl) { g.fillStyle = '#8d8a5c'; g.fillRect(0, 0, bw, bh); return }
  g.drawImage(await createImageBitmap(bl), 0, 0, bw, bh); const im = g.getImageData(0, 0, bw, bh), d = im.data, sea = new Uint8Array(bw * bh);
  for (let i = 0; i < sea.length; i++)sea[i] = d[i * 4 + 2] > d[i * 4] * 1.15 + 6 && d[i * 4] < 110 ? 1 : 0;
  for (let k = 0; k < 10; k++) { const was = sea.slice(); for (let i = bw; i < sea.length - bw; i++)if (was[i]) for (const j of [i - 1, i + 1, i - bw, i + bw]) if (!was[j]) { d[i * 4] = d[j * 4]; d[i * 4 + 1] = d[j * 4 + 1]; d[i * 4 + 2] = d[j * 4 + 2]; sea[i] = 0; break } }
  for (let i = 0; i < sea.length; i++) { const L = (d[i * 4] + d[i * 4 + 1] * 1.3 + d[i * 4 + 2]) / 3.3; const k = L < 1 ? 1 : Math.pow(L / 255, .62) * 255 / L; for (let c = 0; c < 3; c++)d[i * 4 + c] = Math.min(235, (d[i * 4 + c] * .68 + L * .32) * k * (c === 0 ? .98 : c === 1 ? 1.02 : .94)) }
  g.putImageData(im, 0, 0)
}
const baseAt = (mx, my) => { const lat = 90 - Math.atan(Math.sinh(Math.PI * (1 - 2 * my))) * 180 / Math.PI; return [mx * bw, lat / 180 * bh] };

const ROAD = { motorway: 17, trunk: 15, primary: 13, secondary: 11, tertiary: 9.5, minor: 7.5, busway: 7, raceway: 13, service: 4.6, track: 3, path: 2.4 };
const ORDER = ['path', 'track', 'service', 'minor', 'busway', 'raceway', 'tertiary', 'secondary', 'primary', 'trunk', 'motorway'];
const COVER = { grass: '#82985c', wood: '#5f7f45', forest: '#5f7f45', sand: '#e0cd9c', ice: '#f2f6f8', wetland: '#7f9a68', farmland: '#a9ad68', rock: '#a59c8c' };
const USE = { residential: ['#cbbfa9', .55], suburb: ['#cbbfa9', .5], neighbourhood: ['#cbbfa9', .5], commercial: ['#cfc4b2', .7], retail: ['#d3c6b2', .7], industrial: ['#bdb7ad', .7], railway: ['#a49b8f', .8], cemetery: ['#93a870', .9], school: ['#cdbf9f', .7], university: ['#cdbf9f', .6], college: ['#cdbf9f', .7], hospital: ['#d6cbbd', .7], pitch: ['#74a457', 1], stadium: ['#c4bcae', .9], playground: ['#d8b98a', .9], track: ['#c4714d', 1], military: ['#b5ae93', .5], zoo: ['#8fa860', .7], theme_park: ['#a9b57c', .7], garages: ['#b8b0a4', .8], quarry: ['#bdaf95', 1] };
function trace(g, f, s, ox, oy) { for (const r of f.r) { g.moveTo(r[0] * s + ox, r[1] * s + oy); for (let i = 2; i < r.length; i += 2)g.lineTo(r[i] * s + ox, r[i + 1] * s + oy) } }

async function paint(z, x, y, res, W) {
  const vz = Math.min(z, 14), k = 2 ** (z - vz), t = await tile(vz, Math.floor(x / k), Math.floor(y / k)); await baseReady;
  const c = new OffscreenCanvas(res, res), g = c.getContext('2d'), n = 2 ** z, s = res * k / 4096, ox = -(x % k) * res, oy = -(y % k) * res, mpp = W / n / res, M = 1 / mpp;
  const [ax, ay] = baseAt(x / n, y / n), [bx, by] = baseAt((x + 1) / n, (y + 1) / n);
  g.imageSmoothingQuality = 'high'; const sw = bx - ax, sh = by - ay;
  if (sw > 1.5) g.drawImage(base, ax, ay, sw, sh, 0, 0, res, res);
  else { const d = base.getContext('2d').getImageData(Math.min(bw - 1, ax | 0), Math.max(0, Math.min(bh - 1, ay | 0)), 1, 1).data; g.fillStyle = `rgb(${d[0]},${d[1]},${d[2]})`; g.fillRect(0, 0, res, res) }
  const fill = (f, col, a = 1) => { g.beginPath(); trace(g, f, s, ox, oy); g.globalAlpha = a; g.fillStyle = col; g.fill('evenodd'); g.globalAlpha = 1 };
  const line = (f, w, col, dash) => { g.beginPath(); trace(g, f, s, ox, oy); g.lineWidth = w; g.strokeStyle = col; g.setLineDash(dash || []); g.stroke() };
  g.lineJoin = g.lineCap = 'round';
  for (const f of t.landuse || []) if (f.type === 3 && USE[f.p.class]) fill(f, ...USE[f.p.class]);
  for (const f of t.landcover || []) if (f.type === 3 && COVER[f.p.class]) fill(f, COVER[f.p.class], z < 9 ? .4 : .8);
  if (z > 10) for (const f of t.park || []) if (f.type === 3) fill(f, '#82985c', .3);
  for (const f of t.water || []) if (f.type === 3 && f.p.brunnel !== 'tunnel') { fill(f, '#1d5f96'); if (z > 14) { line(f, 2.4 * M, 'rgba(214,200,165,.55)'); fill(f, '#1d5f96') } }
  if (z > 8) for (const f of t.waterway || []) if (f.p.brunnel !== 'tunnel') line(f, Math.max(z > 11 ? .8 : .5, (f.p.class === 'river' ? 14 : f.p.class === 'canal' ? 8 : 2.5) * M), '#1d5f96');
  for (const f of t.aeroway || []) f.type === 3 ? fill(f, '#a8a59f', .9) : line(f, Math.max(1, (f.p.class === 'runway' ? 46 : 18) * M), '#6d6d6f');
  const roads = (t.transportation || []).filter(f => f.p.brunnel !== 'tunnel' && f.p.class !== 'ferry');
  for (const f of roads) if (f.type === 3) fill(f, '#d3cfc6');
  const L = roads.filter(f => f.type === 2 && ROAD[f.p.class]).sort((a, b) => ORDER.indexOf(a.p.class) - ORDER.indexOf(b.p.class)), wd = f => ROAD[f.p.class] * (f.p.ramp ? .6 : 1);
  if (z >= 15) for (const f of t.building || []) if (f.type === 3 && !f.p.hide_3d && f.p.render_height !== 0) { line(f, 3.2 * M, 'rgba(60,48,40,.16)'); line(f, 1.3 * M, 'rgba(50,40,34,.22)') }
  if (z >= 14) for (const f of L) { const cl = f.p.class; if (cl !== 'path' && cl !== 'track' && cl !== 'service') { line(f, (wd(f) + 5.4) * M, '#c4c1ba'); if (z > 16) line(f, (wd(f) + .7) * M, '#e6dfd1') } }
  for (const f of L) {
    const cl = f.p.class, i = ORDER.indexOf(cl); if (z < 14 && i < 6 || z < 11 && i < 8 || z < 8) continue;
    const w = Math.max(z < 12 ? .7 : 1, wd(f) * M); line(f, w, cl === 'path' ? '#d2c3a4' : cl === 'track' ? '#b79c74' : i > 8 ? '#5d5c60' : '#69676a')
  }
  for (const f of roads) if (f.type === 2 && (f.p.class === 'rail' || f.p.class === 'transit') && z > 12) { line(f, Math.max(.8, 3.4 * M), '#8d8174'); if (z > 16) { g.lineCap = 'butt'; line(f, 2.6 * M, '#5e4c40', [.3 * M, .5 * M]); line(f, 1.7 * M, '#8d8a88'); line(f, 1.45 * M, '#7f7266'); g.lineCap = 'round' } }
  if (z >= 17) { g.lineCap = 'butt'; for (const f of L) if (ORDER.indexOf(f.p.class) > 6) { const w = wd(f); g.globalAlpha = .75; line(f, (w - .7) * M, '#efeadd'); g.globalAlpha = 1; line(f, (w - 1) * M, '#5f5e62') } for (const f of L) { const i = ORDER.indexOf(f.p.class); if (i < 3) continue; if (i > 5) line(f, .22 * M, '#efeadd', i > 7 ? [4 * M, 5 * M] : [3 * M, 4.5 * M]) } }
  if (z >= 17) { const Z = t.zeb || (t.zeb = zebra(t, W / 16384 / 4096)); g.strokeStyle = '#f1ede2'; g.lineWidth = .5 * M; g.setLineDash([]); g.lineCap = 'butt'; g.beginPath(); for (const [X, Y, ux, uy, hw] of Z) { const px = X * s + ox, py = Y * s + oy; if (px < -40 * M || py < -40 * M || px > res + 40 * M || py > res + 40 * M) continue; for (let a = -hw + .5; a < hw - .2; a += 1) { const bx = px - uy * a * M, by = py + ux * a * M; g.moveTo(bx - ux * 1.5 * M, by - uy * 1.5 * M); g.lineTo(bx + ux * 1.5 * M, by + uy * 1.5 * M) } } g.stroke() }
  return c.transferToImageBitmap()
}
// crossings where a main road meets another street
function zebra(t, S) { const m = new Map(), out = []; for (const f of t.transportation || []) { const i = ORDER.indexOf(f.p.class); if (f.type !== 2 || i < 3 || i === 5 || i > 9 || f.p.brunnel || f.p.ramp) continue; for (const r of f.r) for (let k = 0; k < r.length; k += 2) { const key = r[k] * 8192 + r[k + 1], a = m.get(key) || m.set(key, []).get(key); for (const d of [-2, 2]) if (r[k + d] !== undefined) { const dx = r[k + d] - r[k], dy = r[k + d + 1] - r[k + 1], l = Math.hypot(dx, dy); if (l * S > 11) a.push([dx / l, dy / l, ROAD[f.p.class] / 2, i]) } } } for (const [key, a] of m) { if (a.length < 3 || Math.max(...a.map(q => q[3])) < 6) continue; const x = Math.floor(key / 8192), y = key - x * 8192, mw = Math.max(...a.map(q => q[2])); if (x < 0 || y < 0 || x > 4096 || y > 4096) continue; for (const [ux, uy, hw] of a) out.push([x + ux * (mw + 3.2) / S, y + uy * (mw + 3.2) / S, ux, uy, hw]) } return out }
async function heights(z, x, y, G) {
  const n = 2 ** z, e = 1 / G, s = await sampler((x - e) / n, (y - e) / n, (x + 1 + e) / n, (y + 1 + e) / n, z), o = new Float32Array((G + 3) ** 2); let k = 0;
  for (let j = -1; j <= G + 1; j++)for (let i = -1; i <= G + 1; i++)o[k++] = s((x + i * e) / n, (y + j * e) / n); return o
}

// ---- 3D city for one z14 tile, split in 4x4 cells. Wall type = kind + 10 * region
class Mesh { constructor() { this.p = []; this.n = []; this.u = []; this.a = []; this.c = []; this.i = []; this.v = 0 }
  add(x, y, z, nx, ny, nz, u, v, w, h, c, type, seed) { this.p.push(x, y, z); this.n.push(nx, ny, nz); this.u.push(u, v); this.a.push(w, h, type, seed); this.c.push(c[0], c[1], c[2]); return this.v++ }
  quad(a, b, c, d) { this.i.push(a, b, c, a, c, d) }
  box(x, y, z, w, h, d, r, col, seed, ty = 3) { const C = Math.cos(r), S = Math.sin(r), P = (i, j) => [x + (i * w * C - j * d * S) / 2, z + (i * w * S + j * d * C) / 2], k = [P(-1, -1), P(1, -1), P(1, 1), P(-1, 1)];
    for (let e = 0; e < 4; e++) { const a = k[e], b = k[(e + 1) % 4], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = (b[1] - a[1]) / l, nz = -(b[0] - a[0]) / l, q = (p, yy, u, v) => this.add(p[0], yy, p[1], nx, 0, nz, u, v, l, h, col, ty, seed); this.quad(q(a, y, l, 0), q(a, y + h, l, h), q(b, y + h, 0, h), q(b, y, 0, 0)) }
    const t = k.map(p => this.add(p[0], y + h, p[1], 0, 1, 0, 0, 0, 1, 1, col, 3, seed)); this.quad(t[0], t[3], t[2], t[1]) } }
const NAMED = { white: '#f3f0e8', black: '#3c3b3e', grey: '#a9a7a3', gray: '#a9a7a3', brown: '#8a6248', red: '#a8503c', beige: '#e2d3b2', yellow: '#e3c46c', orange: '#d58d4c', blue: '#6d8fae', green: '#7f9a78', cream: '#efe3c6', pink: '#d9a79c' }, hex = h => { h = NAMED[h] || h; return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)] };
const SIGN = ['#c8281e', '#0f5fa8', '#f0b400', '#0d7a45', '#e8e4da', '#7a1f5c', '#e0641c', '#14223c'].map(hex);
async function city(x, y, W, st, holes) {
  const n = 16384, S = W / n / 4096, size = W / n, t = await tile(14, x, y), h = await sampler(x / n, y / n, (x + 1) / n, (y + 1) / n, 14), H = (X, Z) => h((x + X / size) / n, (y + Z / size) / n);
  const cells = Array.from({ length: 16 }, () => new Mesh()), B = [], P = [], rg = st.reg * 10, walls = st.walls.map(hex), roofs = st.roofs.map(hex), isHole = (X, Z) => holes.some(o => Math.hypot(X - o[0], Z - o[1]) < o[2]);
  // surface class raster: 0 open, 1 grass, 2 wood, 3 paved road, 4 building, 5 water, 6 farmland, 7 plaza
  const RS = 1024, c = new OffscreenCanvas(RS, RS), g = c.getContext('2d', { willReadFrequently: true }), s = RS / 4096, M1 = RS / size; g.lineCap = g.lineJoin = 'round';
  const cl = i => `rgb(${i * 30},0,0)`, F = (f, i) => { g.beginPath(); trace(g, f, s, 0, 0); g.fillStyle = cl(i); g.fill('evenodd') }, Ln = (f, w, i) => { g.beginPath(); trace(g, f, s, 0, 0); g.strokeStyle = cl(i); g.lineWidth = w * M1; g.stroke() }; g.fillStyle = '#000'; g.fillRect(0, 0, RS, RS);
  for (const f of t.landuse || []) if (f.type === 3 && /pitch|cemetery|zoo|playground|stadium/.test(f.p.class)) F(f, 1); for (const f of t.park || []) if (f.type === 3) F(f, 1);
  for (const f of t.landcover || []) if (f.type === 3) F(f, { grass: 1, wood: 2, forest: 2, farmland: 6, wetland: 1 }[f.p.class] || 0);
  const roads = (t.transportation || []).filter(f => f.p.brunnel !== 'tunnel' && (ROAD[f.p.class] || f.type === 3 || f.p.class === 'rail'));
  for (const f of t.water || []) if (f.type === 3) F(f, 5); for (const f of t.waterway || []) Ln(f, f.p.class === 'river' ? 14 : 4, 5);
  for (const f of t.aeroway || []) f.type === 3 ? F(f, 7) : Ln(f, 46, 3);
  for (const f of roads) f.type === 3 ? F(f, 7) : Ln(f, (ROAD[f.p.class] || 4) + 1, 3);
  const real = (t.building || []).filter(f => f.type === 3 && !f.p.hide_3d && f.p.render_height !== 0), rd0 = g.getImageData(0, 0, RS, RS).data, cls = new Uint8Array(RS * RS), conv = d => { for (let i = 0; i < cls.length; i++) { const v = d[i * 4], k = Math.round(v / 30); cls[i] = Math.abs(v - k * 30) > 2 ? 0 : k } }; conv(rd0);
  const at = (X, Z) => X < 0 || Z < 0 || X >= size || Z >= size ? 9 : cls[(Z * M1 | 0) * RS + (X * M1 | 0)];
  const emit = (r, hs, ht, min, colour, made) => {
    const m = r.length / 2; let A = 0, cx = 0, cz = 0; for (let i = 0; i < m; i++) { const j = (i + 1) % m; A += r[i * 2] * r[j * 2 + 1] - r[j * 2] * r[i * 2 + 1]; cx += r[i * 2] / m; cz += r[i * 2 + 1] / m } A /= 2;
    if (A < 5 || cx < 0 || cz < 0 || cx >= size || cz >= size || isHole(cx, cz)) return;
    const seed = Math.floor(rnd(cx * .37 + cz * 1.91) * 2048) / 2048, sd2 = rnd(seed * 91.7 + 3); if (ht <= 5.01 && min < 1) ht = A < 28 ? 3.1 : (A > 900 ? st.h[0] * 1.2 + 4 : st.h[0]) + Math.floor(seed * seed * st.h[1] / 3.1) * 3.1;
    let lo = 1e9, hi = -1e9; for (let i = 0; i < m; i++) { const v = H(r[i * 2], r[i * 2 + 1]); lo = Math.min(lo, v); hi = Math.max(hi, v) } hi = Math.min(hi, lo + 5) + .12; const dn = min ? 0 : lo - hi - 1.5, y0 = hi + min + dn, y1 = hi + ht, M = cells[Math.min(3, cz / size * 4 | 0) * 4 + Math.min(3, cx / size * 4 | 0)];
    let col = walls[seed * walls.length | 0]; if (typeof colour === 'string' && (NAMED[colour] || /^#[0-9a-f]{6}$/i.test(colour))) { const k = hex(colour); col = k.map((v, i) => v * .72 + col[i] * .28) } const j8 = .92 + sd2 * .13; col = col.map(v => Math.min(255, v * j8)); const rc = roofs[sd2 * roofs.length | 0], glass = ht > 42 && sd2 > .35 ? 4 : 0;
    const mans = st.mansard && !min && !hs.length && ht > 9 && ht < 34 && A > 70 && m <= 14 && sd2 < .85;
    for (const ring of [r, ...hs]) { const m = ring.length / 2; for (let i = 0; i < m; i++) { const j = (i + 1) % m, X0 = ring[i * 2], Z0 = ring[i * 2 + 1], X1 = ring[j * 2], Z1 = ring[j * 2 + 1], l = Math.hypot(X1 - X0, Z1 - Z0); if (l < .2) continue; const nx = (Z1 - Z0) / l, nz = -(X1 - X0) / l, hh = ht - min, mx = (X0 + X1) / 2, mz = (Z0 + Z1) / 2; let road = 0; if (!min && l > 3) for (const d of [4, 7, 11]) if (at(mx + nx * d, mz + nz * d) === 3) { road = 1; break }
      const ty = rg + (l < 1.6 ? 3 : glass || (road && sd2 < st.shop ? 5 : 0));
      M.quad(M.add(X0, y0, Z0, nx, 0, nz, 0, dn, l, hh, col, ty, seed), M.add(X0, y1, Z0, nx, 0, nz, 0, hh, l, hh, col, ty, seed), M.add(X1, y1, Z1, nx, 0, nz, l, hh, l, hh, col, ty, seed), M.add(X1, y0, Z1, nx, 0, nz, l, dn, l, hh, col, ty, seed));
      if (road && sd2 < st.shop && !st.lite && ht > 5 && l > 3.2 && (st.reg === 1 || st.reg === 3)) { const an = Math.atan2(Z1 - Z0, X1 - X0), k = Math.max(1, Math.round(l / 5.5)); for (let q = 0; q < k; q++) { const e = rnd(seed * 71 + q * 3.7 + i); if (e < .22) continue; const f = (q + .5) / k, w = l / k * .92; M.box(X0 + (X1 - X0) * f + nx * .16, hi + 2.75, Z0 + (Z1 - Z0) * f + nz * .16, w, .55 + e * .75, .3, an, SIGN[e * 977 % 8 | 0], Math.floor(e * 2048) / 2048, 6); if (st.reg === 3 && e > .7 && ht > 9) M.box(X0 + (X1 - X0) * f + nx * .75, hi + 4.4, Z0 + (Z1 - Z0) * f + nz * .75, 1, Math.min(6, ht - 6), .22, an + Math.PI / 2, SIGN[e * 331 % 8 | 0], Math.floor(e * 2048) / 2048, 6); if (e > .6 && st.reg === 1) M.box(X0 + (X1 - X0) * f + nx * .75, hi + 2.62, Z0 + (Z1 - Z0) * f + nz * .75, w, .08, 1.3, an, SIGN[e * 551 % 8 | 0], seed) } } } }
    let top = y1; const E = i => Math.hypot(r[(i + 1) % 4 * 2] - r[i * 2], r[(i + 1) % 4 * 2 + 1] - r[i * 2 + 1]);
    const flat = (fl, hi2, yy, fc) => { const b = M.v; for (let i = 0; i < fl.length; i += 2)M.add(fl[i], yy, fl[i + 1], 0, 1, 0, fl[i], fl[i + 1], 1, 1, fc, 2, seed); const tr = (earcut.default || earcut)(fl, hi2.length ? hi2 : null); for (let i = 0; i < tr.length; i += 3) { const a = tr[i], c = tr[i + 1], d = tr[i + 2], cr = (fl[c * 2] - fl[a * 2]) * (fl[d * 2 + 1] - fl[a * 2 + 1]) - (fl[c * 2 + 1] - fl[a * 2 + 1]) * (fl[d * 2] - fl[a * 2]); cr > 0 ? M.i.push(b + a, b + d, b + c) : M.i.push(b + a, b + c, b + d) } };
    if (mans) { // steep zinc roof with dormers
      const d = 1.5, q = []; for (let i = 0; i < m; i++) { const a = (i + m - 1) % m, b = (i + 1) % m, e = (p, s) => { const dx = r[s * 2] - r[p * 2], dz = r[s * 2 + 1] - r[p * 2 + 1], l = Math.hypot(dx, dz) || 1; return [-dz / l, dx / l] }, u = e(a, i), v = e(i, b), k = Math.max(.45, 1 + u[0] * v[0] + u[1] * v[1]); q.push(r[i * 2] + (u[0] + v[0]) / k * d, r[i * 2 + 1] + (u[1] + v[1]) / k * d) } let A2 = 0; for (let i = 0; i < m; i++) { const j = (i + 1) % m; A2 += q[i * 2] * q[j * 2 + 1] - q[j * 2] * q[i * 2 + 1] }
      if (A2 / 2 > A * .3) { const yt = y1 + 3.1; for (let i = 0; i < m; i++) { const j = (i + 1) % m, dx = r[j * 2] - r[i * 2], dz = r[j * 2 + 1] - r[i * 2 + 1], l = Math.hypot(dx, dz) || 1, nx = dz / l * .9, nz = -dx / l * .9, z = (a, b, yy, u, v) => M.add(a, yy, b, nx, .43, nz, u, v, l, 3.1, rc, 7, seed); M.quad(z(r[i * 2], r[i * 2 + 1], y1, 0, 0), z(q[i * 2], q[i * 2 + 1], yt, 0, 3.1), z(q[j * 2], q[j * 2 + 1], yt, l, 3.1), z(r[j * 2], r[j * 2 + 1], y1, l, 0)) } flat(q, [], yt, rc.map(v => v * .95)); top = yt; if (!st.lite) for (let i = 0; i < 2 + seed * 3; i++) { const e = i % m, f = .25 + .5 * rnd(i + seed * 9); M.box(q[e * 2] + (cx - q[e * 2]) * f * .5, yt - .3, q[e * 2 + 1] + (cz - q[e * 2 + 1]) * f * .5, 1.7, 1.5, .6, seed * 6, [176, 104, 78], seed) } B.push(m, y0, top, 0); for (const v of r) P.push(v); return } }
    if (m === 4 && !hs.length && !min && A > 25 && A < 420 && ht < 17 && sd2 < st.pitched) {
      const s = E(0) >= E(1) ? 0 : 1, v = [0, 1, 2, 3].map(i => { const k = (i + s) % 4, dx = r[k * 2] - cx, dz = r[k * 2 + 1] - cz, l = Math.hypot(dx, dz) || 1; return [r[k * 2] + dx / l * .55, r[k * 2 + 1] + dz / l * .55] }), wd = Math.min(E(0), E(1)), rh = wd * .36, inset = seed > .5 ? .5 * wd / Math.max(E(0), E(1)) : 0, mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], e1 = mid(v[1], v[2]), e0 = mid(v[3], v[0]), lp = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k], g0 = lp(e0, e1, inset), g1 = lp(e1, e0, inset), yE = y1 - .15, yR = y1 + rh; top = yR;
      const face = (pts, tp, c) => { const [a, b, d] = pts, ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], wx = d[0] - a[0], wy = d[1] - a[1], wz = d[2] - a[2]; let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx, l = Math.hypot(nx, ny, nz) || 1, fl = ny < 0 || (Math.abs(ny / l) < .05 && (nx * (a[0] - cx) + nz * (a[2] - cz)) < 0) ? -1 : 1; nx *= fl / l; ny *= fl / l; nz *= fl / l; const dl = Math.hypot(ux, uz) || 1, ids = pts.map(p => M.add(p[0], p[1], p[2], nx, ny, nz, ((p[0] - a[0]) * ux + (p[2] - a[2]) * uz) / dl, (p[1] - yE) * 1.8, 1, 1, c, tp, seed)); for (let i = 1; i < ids.length - 1; i++)fl > 0 ? M.i.push(ids[0], ids[i], ids[i + 1]) : M.i.push(ids[0], ids[i + 1], ids[i]) }, V = (p, yy) => [p[0], yy, p[1]];
      face([V(v[0], yE), V(v[1], yE), V(g1, yR), V(g0, yR)], 1, rc); face([V(v[2], yE), V(v[3], yE), V(g0, yR), V(g1, yR)], 1, rc); face([V(v[1], yE), V(v[2], yE), V(g1, yR)], inset ? 1 : 3, inset ? rc : col); face([V(v[3], yE), V(v[0], yE), V(g0, yR)], inset ? 1 : 3, inset ? rc : col)
    } else {
      const fl = r.slice(), hi2 = []; for (const q of hs) { hi2.push(fl.length / 2); for (const v of q) fl.push(v) } flat(fl, hi2, y1, col.map(v => v * .28 + 118 * st.warm));
      if (A > 45 && !min && !hs.length) {
        const w = Math.sqrt(A), an = Math.atan2(r[3] - r[1], r[2] - r[0]); if (!made || !st.lite) for (let i = 0; i < m && A < 3000 && m < 24; i++) { const j = (i + 1) % m, l = Math.hypot(r[j * 2] - r[i * 2], r[j * 2 + 1] - r[i * 2 + 1]); if (l > 1.5) M.box((r[i * 2] + r[j * 2]) / 2, y1 - .1, (r[i * 2 + 1] + r[j * 2 + 1]) / 2, l, .85, .22, Math.atan2(r[j * 2 + 1] - r[i * 2 + 1], r[j * 2] - r[i * 2]), col, seed) }
        if (seed > .25) M.box(cx, y1, cz, Math.min(3.4, w * .3), 2.4, Math.min(3, w * .3), an, col, seed);
        const k = 1 + seed * 2 | 0; for (let i = 0; i < k; i++) { const q = i * 1.9 + seed * 9, X = cx + Math.cos(q) * w * .24, Z = cz + Math.sin(q) * w * .24; st.tanks ? (M.box(X, y1, Z, 1.1, .5, 1.1, an, [120, 112, 104], seed), M.box(X, y1 + .5, Z, 1, 1.2, 1, an + .78, [38, 38, 42], seed)) : M.box(X, y1, Z, 1.5, 1, 1.1, an, [190, 188, 184], seed) }
      }
    }
    B.push(m, y0, top, hs.length); for (const v of r) P.push(v)
  };
  const CN = 12, cs = size / CN, nReal = new Float32Array(CN * CN), rl = new Float32Array(CN * CN), ci = (X, Z) => X < 0 || Z < 0 || X >= size || Z >= size ? -1 : (Z / cs | 0) * CN + (X / cs | 0);
  for (const f of real) for (let q = 0; q < f.r.length; q++) {
    const clean = src => { const r = []; for (let i = 0; i < src.length - 2; i += 2) { const X = src[i] * S, Z = src[i + 1] * S, l = r.length; if (l && Math.hypot(X - r[l - 2], Z - r[l - 1]) < .35) continue; r.push(X, Z) } return r }, area = u => { let a = 0; for (let j = 0; j < u.length - 2; j += 2)a += u[j] * u[j + 3] - u[j + 2] * u[j + 1]; return a };
    if (area(f.r[q]) < 0) continue; const r = clean(f.r[q]); if (r.length < 6) continue; const hs = []; for (let i = q + 1; i < f.r.length && area(f.r[i]) < 0; i++) { const u = clean(f.r[i]); if (u.length >= 6) hs.push(u) }
    const k = ci(r[0], r[1]); if (k >= 0) nReal[k]++; const ht = +f.p.render_height; emit(r, hs, isFinite(ht) ? ht : 5, +f.p.render_min_height || 0, f.p.colour)
  }
  for (const f of real) { F(f, 4); Ln(f, 1, 4) } conv(g.getImageData(0, 0, RS, RS).data);
  // where the map has streets but no buildings, line them with plausible ones
  const local = roads.filter(f => f.type === 2 && /minor|tertiary|secondary/.test(f.p.class) && !f.p.brunnel && !f.p.ramp), walk = (f, stp, cb) => { for (const r of f.r) { let d = 0; for (let i = 0; i < r.length - 2; i += 2) { const X0 = r[i] * S, Z0 = r[i + 1] * S, dx = r[i + 2] * S - X0, dz = r[i + 3] * S - Z0, l = Math.hypot(dx, dz); if (l < .01) continue; for (; d < l;)d += cb(X0 + dx / l * d, Z0 + dz / l * d, dx / l, dz / l) || stp; d -= l } } };
  for (const f of local) walk(f, 10, (X, Z) => { const k = ci(X, Z); if (k >= 0) rl[k] += 10 });
  let made = 0; const cap = st.lite ? 900 : 2600; for (const f of local) { const hw = ROAD[f.p.class] / 2; for (const sd of [1, -1]) walk(f, 6, (X, Z, ux, uz) => {
    const k = ci(X, Z); if (k < 0 || made > cap || rl[k] < 110 || nReal[k] > rl[k] / 45) return 25; const e = rnd(X * 1.17 + Z * .73 + sd), e2 = rnd(e * 313 + 7), w = st.lot[0] + e * st.lot[1], dp = 8 + e2 * 7, nx = -uz * sd, nz = ux * sd, off = hw + 2.9 + e2 * st.lot[2]; if (e2 > .93) return w; if (Math.abs(H(X + nx * 14, Z + nz * 14) - H(X, Z)) > 4.5) return 12; let ok = 1; for (let a = 0; a <= 1 && ok; a += .25)for (const b of [0, .33, .66, 1]) if (at(X + ux * w * a + nx * (off + dp * b), Z + uz * w * a + nz * (off + dp * b)) !== 0) { ok = 0; break } if (!ok) return 3;
    const q = (a, b) => [X + ux * a + nx * b, Z + uz * a + nz * b], g1 = .15 + (e2 > .7 ? st.lot[2] * .5 : 0); let r = [...q(g1, off), ...q(w - g1, off), ...q(w - g1, off + dp), ...q(g1, off + dp)]; if (sd < 0) r = [r[6], r[7], r[4], r[5], r[2], r[3], r[0], r[1]]; for (let a = 0; a <= w; a += 1.5)for (let b = 0; b <= dp; b += 1.5) { const p = q(a, off + b), xx = p[0] * M1 | 0, zz = p[1] * M1 | 0; if (xx >= 0 && zz >= 0 && xx < RS && zz < RS) cls[zz * RS + xx] = 4 }
    made++; emit(r, [], (f.p.class === 'minor' ? 3.3 : 6.6) + 3.2 * Math.floor(e2 * e2 * st.lot[3] + e * 1.4), 0, null, 1); return w }) }
  const trees = [], lamps = [], cars = [];
  const step = 8.5, N = size / step | 0; for (let j = 0; j < N; j++)for (let i = 0; i < N; i++) { const a = rnd(i * 13.7 + j * 71.3 + x), b = rnd(i * 3.1 + j * 17.9 + y), X = (i + a) * step, Z = (j + b) * step, k = at(X, Z), q = rnd(a * 77 + b * 31); if (q < [.014 * st.green, .1 * st.green, .8, 0, 0, 0, .008, 0, 0, 0][k] && !isHole(X, Z)) { const y = H(X, Z); if (y < st.line - 1200 && Math.abs(H(X + 3, Z) - y) + Math.abs(H(X, Z + 3) - y) < 3.4) trees.push(X, y, Z, .7 + b * .7, a * TAU) } }
  for (const f of roads) {
    if (f.type !== 2 || !ROAD[f.p.class] || /path|track|service|motorway/.test(f.p.class) || f.p.brunnel) continue; const w = ROAD[f.p.class] / 2; let k = 0; walk(f, 6.5, (X, Z, ux, uz) => { k++; const sd = k & 1 ? 1 : -1, o = w + 2.1, px = X - uz * o * sd, pz = Z + ux * o * sd, q = rnd(px * 1.3 + pz * 2.7); if (isHole(X, Z)) return;
      if (k % 5 === 0) { const c = at(px, pz); if (c !== 3 && c !== 4 && c < 9 && c !== 5) lamps.push(px, H(px, pz), pz, Math.atan2(uz * sd, -ux * sd) + Math.PI / 2) } else if (q < .34 * st.green) { const c = at(px, pz); if (c !== 3 && c !== 4 && c !== 5 && c < 9 && H(px, pz) < st.line - 1200) trees.push(px, H(px, pz), pz, .55 + q, q * 40) }
      else if (q > .78 && w > 3.4 && k % 2) { const o2 = w - 1.1, cx = X - uz * o2 * sd, cz = Z + ux * o2 * sd; if (at(cx, cz) === 3) cars.push(cx, H(cx, cz), cz, Math.atan2(ux * sd, uz * sd), q) } })
  }
  const out = cells.map(m => m.v ? { p: new Float32Array(m.p), n: new Int8Array(m.n.map(v => v * 127)), u: new Float32Array(m.u), a: new Float32Array(m.a), c: new Uint8Array(m.c), i: new Uint32Array(m.i) } : null);
  const names = []; for (const f of t.transportation_name || []) if (f.type === 2 && (f.p['name:latin'] || f.p.name)) for (const r of f.r) { const k = r.length >> 2 << 1; names.push([f.p['name:latin'] || f.p.name, r[k] * S, r[k + 1] * S]) }
  return { cells: out, B: new Float32Array(B), P: new Float32Array(P), cls, trees: new Float32Array(trees), lamps: new Float32Array(lamps), cars: new Float32Array(cars), names, size, made }
}
onmessage = async ({ data: m }) => {
  if (m.t === 'init') { TPL = m.tpl; FL = m.flats; baseReady = loadBase(m.base); return }
  try {
    if (m.t === 'node') { const [bmp, h] = await Promise.all([paint(m.z, m.x, m.y, m.res, m.W), heights(m.z, m.x, m.y, m.G)]); postMessage({ id: m.id, bmp, h }, [bmp, h.buffer]) }
    else if (m.t === 'city') { const r = await city(m.x, m.y, m.W, m.st, m.holes), tr = [r.B.buffer, r.P.buffer, r.cls.buffer, r.trees.buffer, r.lamps.buffer, r.cars.buffer]; for (const c of r.cells) if (c) tr.push(c.p.buffer, c.n.buffer, c.u.buffer, c.a.buffer, c.c.buffer, c.i.buffer); postMessage({ id: m.id, ...r }, tr) }
  } catch (e) { postMessage({ id: m.id, err: String(e && e.stack || e) }) }
};
