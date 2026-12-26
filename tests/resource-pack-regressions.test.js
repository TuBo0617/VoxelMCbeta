// Regression coverage for high-resolution packs, leaf mipmaps, CEM channels and skybox UVs.
// Run with: node tests/resource-pack-regressions.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const cp = require('node:child_process');

const root = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');

function extractFunction(src, name) {
  const at = src.indexOf('function ' + name + '(');
  assert.ok(at >= 0, 'missing function ' + name);
  let i = src.indexOf('{', at), depth = 0, quote = null, esc = false;
  for (; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return src.slice(at, i + 1);
  }
  throw new Error('unterminated function ' + name);
}

const screens = read('src/js/screens.js');
const render = read('src/js/render.js');
const emodel = read('src/js/emodel.js');

// rpScalePx: nearest-neighbour resize in both directions, alpha included.
{
  const ctx = {};
  vm.runInNewContext(extractFunction(screens, 'rpScalePx') + ';this.f=rpScalePx;', ctx);
  const src = new Uint8Array(2 * 2 * 4);
  for (let i = 0; i < 4; i++) src.set([10 + i * 40, 20 + i * 30, 30 + i * 20, 40 + i * 50], i * 4);
  const up = ctx.f(src, 2, 4);
  assert.equal(up.length, 4 * 4 * 4);
  assert.deepEqual([...up.slice(0, 4)], [10, 20, 30, 40]);
  assert.deepEqual([...up.slice((3 * 4 + 3) * 4, (3 * 4 + 3) * 4 + 4)], [130, 110, 90, 190]);
  const down = ctx.f(up, 4, 2);
  assert.deepEqual([...down.slice(0, 8)], [10, 20, 30, 40, 50, 50, 50, 90]);
  assert.equal(ctx.f(src, 2, 2), src, 'same-size conversion should be allocation-free');
}

// The mip helper must average alpha for leaves, point-sample cutouts, and bleed leaf RGB.
{
  const src = render.slice(render.indexOf('  setLayer(k, px) {'), render.indexOf('  // a flat sprite into RGBA pixels', render.indexOf('  setLayer(k, px) {')));
  assert.match(src, /const leaf = !!\(this\._leafLayers && this\._leafLayers\.has\(k\)\)/);
  assert.match(src, /if \(leaf && px && px\.length/);
  assert.match(src, /const cp = new Uint8Array\(px\);/);
  assert.match(src, /this\.fillTransparent\(cp, S, 1\);/);
  assert.match(src, /point = cut && some/);
  assert.match(src, /const ww = al \+ 1/);
}

// CEM animation channels must resolve custom JEM names to vanilla parent parts.
{
  assert.match(emodel, /const canonical = new Map\(\);/);
  assert.match(emodel, /canonical\.set\(nm, nd\)/);
  assert.match(emodel, /canonical\.set\(alias, v\)/);
  assert.match(emodel, /st\.canonical && st\.canonical\.get\(id\) !== nd/);
  assert.match(emodel, /m\.cem = \{ anims, nodes, canonical,/);
  const nodesBlock = emodel.slice(emodel.indexOf('const canonical = new Map();'), emodel.indexOf('m.cem = {'));
  assert.ok(nodesBlock.indexOf("nodes.set('root'") < nodesBlock.indexOf('for (const [nm, nd] of vanilla)'));
  assert.ok(nodesBlock.indexOf('for (const [nm, nd] of vanilla)') < nodesBlock.indexOf('const reg = n =>'));
}

// OptiFine's 3x2 layout: bottom/up/south on row 0, west/north/east on row 1.
{
  const fsSrc = render.slice(render.indexOf('const SKYBOX_FS = `'), render.indexOf('const TEX_VS = `'));
  const checks = [
    ['d.y >= 0.0', 'fi = 1.0'],
    ['d.x >= 0.0', 'fi = 5.0'],
    ['d.z >= 0.0', 'fi = 2.0'],
    ['vec2 cell = vec2(mod(fi, 3.0), floor(fi / 3.0));', 'texture(u_tex, (cell + uv) / vec2(3.0, 2.0))']
  ];
  for (const [a, b] of checks) {
    assert.ok(fsSrc.indexOf(a) >= 0, 'missing skybox branch ' + a);
    assert.ok(fsSrc.indexOf(b) > fsSrc.indexOf(a), 'missing skybox target ' + b);
  }
  // The shader's six cells must stay inside the 3x2 atlas and cover all six faces once.
  const cell = fi => [fi % 3, Math.floor(fi / 3)];
  const got = [0, 1, 2, 3, 4, 5].map(cell).map(p => p.join(',')).sort();
  assert.deepEqual(got, ['0,0', '0,1', '1,0', '1,1', '2,0', '2,1']);
  assert.match(fsSrc, /vec2 uv; float fi;/);
  assert.match(fsSrc, /0\.5 \+ 0\.5 \* d\.x \* inv/);
  assert.match(fsSrc, /0\.5 - 0\.5 \* d\.y \* inv/);
}

// Fresh Animations' real pig JEM/JPM must attach to vanilla parts, compile every
// expression, and animate the parent without double-applying transforms to custom nodes.
{
  const zip = path.resolve(root, '../rp-tests/packs/00_50dA9Sha.zip');
  if (fs.existsSync(zip)) {
    const readZip = p => cp.execFileSync('tar', ['-xOf', zip, p], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    const jem = JSON.parse(readZip('assets/minecraft/optifine/cem/pig.jem'));
    const jpm = JSON.parse(readZip('assets/minecraft/optifine/cem/pig_animations.jpm'));
    function Game() {}
    Game.prototype.drawFarmMob = () => {};
    Game.prototype.drawBabyHumanoid = () => {};
    const ctx = { console, Math, Map, Set, Object, Array, JSON, String, Number, isFinite, window: {}, Game, performance: { now: () => 0 } };
    vm.createContext(ctx);
    vm.runInContext(emodel.slice(emodel.indexOf('const CEM = {'), emodel.indexOf('\nwindow.CEM = CEM;')) + ';this.CEM=CEM', ctx);
    const CEM = ctx.CEM;
    const warns = [];
    const origWarn = console.warn;
    console.warn = (...a) => { if (String(a[0]).includes('表达式语法错误')) warns.push(a); };
    for (const obj of jpm.animations) for (const k in obj) if (typeof obj[k] === 'string') CEM.compile(obj[k]);
    assert.equal(warns.length, 0, 'JPM expression compile errors: ' + warns.map(w => w[1]).join('; '));

    CEM.jems = { pig: { name: 'pig', dir: '', data: jem, path: 'pig.jem' } };
    ctx.window.CEM_FILES = { 'pig_animations.jpm': JSON.stringify(jpm) };
    const mk = (name, ip = [0, 0, 0, 0, 0, 0]) => ({
      name, ip, is: null, faces: null, mesh: null, kids: [],
      x: ip[0], y: ip[1], z: ip[2], xRot: ip[3], yRot: ip[4], zRot: ip[5],
      xScale: 1, yScale: 1, zScale: 1, visible: true, skipDraw: false
    });
    const root = mk('');
    for (const [nm, ip] of [
      ['head', [0, 12, -6]], ['right_front_leg', [-3, 18, -5]], ['right_hind_leg', [-3, 18, 7]],
      ['left_hind_leg', [3, 18, 7]], ['body', [0, 11, 2, 1.5708]], ['left_front_leg', [3, 18, -5]]
    ]) root.kids.push(mk(nm, ip));
    const meshed = [];
    for (const n of root.kids) { n.faces = [[0, 0, 0]]; meshed.push([n, n.faces]); }
    const m = { key: 'pig#main', tw: 64, th: 64, root, parts: {}, all: [] };
    for (const n of root.kids) m.parts[n.name] = n;
    assert.equal(CEM.attach(m, 'pig#main', meshed, { tw: 64, th: 64 }), true);
    m.all = [];
    (function walk(n) { m.all.push(n); n.kids.forEach(walk); })(m.root);
    for (const n of m.all) {
      n.x = n.ip[0]; n.y = n.ip[1]; n.z = n.ip[2];
      n.xRot = n.ip[3]; n.yRot = n.ip[4]; n.zRot = n.ip[5];
      n.xScale = n.yScale = n.zScale = 1; n.visible = true; n.skipDraw = false;
    }
    assert.equal(CEM.scopeFor(m, { id: 1, age: 1 }, 0).body.ty, m.parts.body.y);
    assert.equal(CEM.nodes && CEM.nodes.get, undefined); // nodes live on the model, not the global
    assert.equal(m.cem.nodes.get('body'), m.parts.body);
    assert.equal(m.cem.nodes.get('leg1'), m.parts.right_hind_leg);
    CEM.ctx = { e: { id: 1, age: 1, limbSwing: 1, limbAmt: 1, onGround: true, bodyYaw: 0, yaw: 0 }, a: 0, fid: 1 };
    warns.length = 0;
    CEM.frame(m);
    console.warn = origWarn;
    assert.equal(warns.length, 0, 'JPM runtime errors: ' + warns.map(w => w[1]).join('; '));
    assert.notEqual(m.parts.body.xRot, 0, 'body animation must move the vanilla body part');
    assert.notEqual(m.parts.right_hind_leg.xRot, 0, 'leg1 animation must move the vanilla hind leg');
    assert.equal(m.parts.body.kids[0].xRot || 0, 0, 'custom body mesh must not receive parent animation channels');
  }
}

console.log('resource-pack regressions: all checks passed');
