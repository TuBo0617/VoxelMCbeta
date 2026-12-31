'use strict';

// ---------------------------------------------------------------------------
// Vanilla entity models: the model layers, keyframe animations and entity data the local 26.2 client builds
// (tools/export_entities.py -> tools/build_entities.py -> entitydata.js, etex.js).
// A model is drawn the way vanilla's renderers do: in the model's own space (y down, 24 px above the feet at
// y = 0), turned into the entity's by scale(-1, -1, 1) and a 1.501 block drop; each part translates to its
// pivot, rotates Z, Y, X and scales. Animations work like vanilla's: each frame the parts go back to their
// initial pose, a mob's setupAnim moves them and keyframe animations add their offsets.
// ---------------------------------------------------------------------------
const EM = {
  models: {},
  // the model of a layer ('pig#main'), built on first use; null when the jar has no such layer
  get(r, key) {
    if (key in this.models) return this.models[key];
    const L = window.ENTITY_DATA && ENTITY_DATA.layers[key];
    if (!L) return this.models[key] = null;
    const parts = {},
      meshed = [];
    const mk = (name, a) => {
      const n = {
        name,
        ip: a.slice(0, 6),
        is: a[6] || null,
        faces: a[7] || null,
        mesh: null,
        kids: []
      };
      if (a[7]) meshed.push([n, a[7]]);
      if (a[8]) for (const k in a[8]) n.kids.push(mk(k, a[8][k]));
      if (name && !parts[name]) parts[name] = n;
      return n;
    };
    // the layer's own root is unnamed: models with a part called "root" get that one
    const m = {
      key,
      tw: L.tw,
      th: L.th,
      root: mk('', L.root),
      parts
    };
    // CEM（动作优化）：有对应 .jem 时替换几何、挂上 jpm 动画节点（必须在 emPack 之前）
    if (typeof CEM !== 'undefined') {
      try {
        CEM.attach(m, key, meshed, L);
      } catch (e) {
        console.warn('[CEM] 模型装载失败 ' + key, e);
      }
    }
    emPack(r, meshed);
    m.all = [];
    const walk = n => {
      m.all.push(n);
      n.kids.forEach(walk);
    };
    walk(m.root);
    this.reset(m);
    return this.models[key] = m;
  },
  has(key) {
    return !!(window.ENTITY_DATA && ENTITY_DATA.layers[key]);
  },
  reset(m) {
    for (const n of m.all) {
      n.x = n.ip[0];
      n.y = n.ip[1];
      n.z = n.ip[2];
      n.xRot = n.ip[3];
      n.yRot = n.ip[4];
      n.zRot = n.ip[5];
      n.xScale = n.is ? n.is[0] : 1;
      n.yScale = n.is ? n.is[1] : 1;
      n.zScale = n.is ? n.is[2] : 1;
      n.visible = true;
      n.skipDraw = false;
    }
  },
  // the pose of src's parts copied onto dst's parts of the same name (vanilla copyPropertiesTo, for layers drawn over a model)
  copy(src, dst) {
    for (const n of dst.all) {
      const s = src.parts[n.name];
      if (!s) continue;
      n.x = s.x;
      n.y = s.y;
      n.z = s.z;
      n.xRot = s.xRot;
      n.yRot = s.yRot;
      n.zRot = s.zRot;
      n.xScale = s.xScale;
      n.yScale = s.yScale;
      n.zScale = s.zScale;
      n.visible = s.visible;
    }
  },
  // a keyframe animation (ENTITY_DATA.anims, 'WardenAnimation.WARDEN_ROAR') at t seconds, its offsets scaled by k
  anim(m, name, t, k = 1) {
    const A = ENTITY_DATA.anims[name];
    if (!A || !m) return;
    const tt = A.loop ? t % A.len : t;
    for (const bone in A.bones) {
      const n = m.parts[bone];
      if (!n) continue;
      for (const ch of A.bones[bone]) {
        const v = emSample(ch.k, tt);
        if (ch.t === 'rot') {
          n.xRot += v[0] * k;
          n.yRot += v[1] * k;
          n.zRot += v[2] * k;
        } else if (ch.t === 'pos') {
          n.x += v[0] * k;
          n.y += v[1] * k;
          n.z += v[2] * k;
        } else {
          n.xScale += v[0] * k;
          n.yScale += v[1] * k;
          n.zScale += v[2] * k;
        }
      }
    }
  },
  // a walking animation driven by the limb swing like vanilla's applyWalk: time = swing position, strength = speed
  walk(m, name, pos, speed, tMul = 1, sMul = 1) {
    this.anim(m, name, pos * 0.05 * tMul, Math.min(speed * sMul, 1));
  },
  // a one-shot / looping animation an entity started (e.anims[name] = the tick it started)
  state(m, e, name, a, k = 1) {
    const s = e.anims && e.anims[name];
    if (s == null) return;
    this.anim(m, name, (e.age - s + a) / 20, k);
  }
};
// a channel's value at t: the keyframe at or before t and the next, linear or Catmull-Rom between them
const _emV = [0, 0, 0];
function emSample(K, t) {
  let i = 0;
  while (i + 1 < K.length && K[i + 1][0] < t) i++;
  if (K.length > 1 && K[0][0] >= t) i = 0;
  const j = Math.min(K.length - 1, i + 1),
    d = K[j][0] - K[i][0];
  const al = d > 0 ? clamp((t - K[i][0]) / d, 0, 1) : 0;
  if (K[j][1] === 0) {
    for (let c = 0; c < 3; c++) _emV[c] = lerp(K[i][5 + c], K[j][2 + c], al);
  } else {
    const p0 = K[Math.max(0, i - 1)],
      p1 = K[i],
      p2 = K[j],
      p3 = K[Math.min(K.length - 1, j + 1)];
    for (let c = 0; c < 3; c++) {
      const a = p0[5 + c],
        b = p1[5 + c],
        cc = p2[5 + c],
        dd = p3[5 + c];
      _emV[c] = 0.5 * (2 * b + (-a + cc) * al + (2 * a - 5 * b + 4 * cc - dd) * al * al + (-a + 3 * b - 3 * cc + dd) * al * al * al);
    }
  }
  return _emV;
}
// the parts' faces ([node, faces] each; a face: [nx, ny, nz, then x y z u v for each of 4 corners] in model pixels) as
// one mesh: one buffer and VAO a layer, each part drawn from its own first quad - off, a byte offset into the shared quad
// indices - so drawEM binds a model's VAO once, not once a part (~90 binds a frame with 28 mobs in view, 11-04)
function emPack(r, list) {
  if (!list.length) return;
  let total = 0;
  for (const [, faces] of list) total += faces.length;
  const gl = r.gl,
    data = new Float32Array(total * 32);
  let o = 0;
  for (const [n, faces] of list) {
    n.mesh = {
      vao: null,
      n: faces.length * 4,
      off: o / 32 * 24
    };
    for (const f of faces) for (let k = 0; k < 4; k++) {
      const b = 3 + k * 5;
      data[o++] = f[b] / 16;
      data[o++] = f[b + 1] / 16;
      data[o++] = f[b + 2] / 16;
      data[o++] = f[b + 3];
      data[o++] = f[b + 4];
      data[o++] = f[0];
      data[o++] = f[1];
      data[o++] = f[2];
    }
  }
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 32, 12);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 32, 20);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, r.quadIdx);
  gl.bindVertexArray(null);
  for (const [n] of list) n.mesh.vao = vao;
}

// an entity texture from etex.js ('entity/horse/horse_white'), made into a GL texture once its image loads
// (null until then)
Renderer.prototype.etex = function (path) {
  // ETF 随机实体贴图：同一次绘制里按当前实体（CEM.ctx.e）挑一个变体路径（无规则时就是原路径）
  let rp = path;
  try {
    if (typeof rpEtfPick === 'function' && window.CEM && CEM.ctx && CEM.ctx.e) rp = rpEtfPick(path, CEM.ctx.e);
  } catch (e) {}
  const k = '@' + rp;
  if (this.entityTex[k]) return k;
  if (!this._etexWait) this._etexWait = new Set();
  if (this._etexWait.has(k)) return null;
  const src = (window.ETEX_OVERRIDE && (ETEX_OVERRIDE[rp] || ETEX_OVERRIDE[path])) || (window.ETEX && (ETEX[rp] || ETEX[path]));
  if (!src) return null;
  this._etexWait.add(k);
  const im = new Image();
  im.onload = () => {
    this.images[k] = im;
    this.entityTex[k] = this.tex2D(im, false);
  };
  im.src = src;
  return null;
};
// several entity textures painted over each other (optionally tinted [r, g, b] 0..1, multiplied like vanilla's
// dyed layers) into one texture, made once per combination; null until all the images have loaded
Renderer.prototype.etexMix = function (layers) {
  const key = '@mix:' + layers.map(l => typeof l === 'string' ? l : l.p + (l.c ? '*' + l.c.join(',') : '')).join('|');
  if (this.entityTex[key]) return key;
  const ims = layers.map(l => {
    const p = typeof l === 'string' ? l : l.p;
    this.etex(p);
    return this.images['@' + p];
  });
  if (ims.some(i => !i)) return null;
  const c = document.createElement('canvas');
  c.width = ims[0].width;
  c.height = ims[0].height;
  const x = c.getContext('2d');
  layers.forEach((l, i) => {
    const im = ims[i];
    if (typeof l !== 'string' && l.c) {
      const t = document.createElement('canvas');
      t.width = im.width;
      t.height = im.height;
      const tx = t.getContext('2d');
      tx.drawImage(im, 0, 0);
      const d = tx.getImageData(0, 0, t.width, t.height),
        p = d.data;
      for (let q = 0; q < p.length; q += 4) {
        p[q] *= l.c[0];
        p[q + 1] *= l.c[1];
        p[q + 2] *= l.c[2];
      }
      tx.putImageData(d, 0, 0);
      x.drawImage(t, 0, 0, c.width, c.height);
    } else x.drawImage(im, 0, 0, c.width, c.height);
  });
  this.entityTex[key] = this.tex2D(c, false);
  return key;
};

// draw a vanilla model posed as it is now; base: the entity's matrix (feet, body yaw applied).
// opts: overlay, tint, bright, vp, attach {part: fn(matrix)}, cull (default off: vanilla EntityModel's entityCutout
// draws both sides, so flat parts - warden tendrils, axolotl gills, allay wings, chicken legs - show from behind too;
// true for the few vanilla culls: bats, bells, books)
Renderer.prototype.drawEM = function (m, tex, base, light, env, opts = {}) {
  if (!m || !tex || !this.entityTex[tex]) return;
  // CEM 的 jpm 表达式动画：每帧一次（同一次 drawMob 里重复 draw 不重复求值）
  if (m.cem && typeof CEM !== 'undefined') {
    try {
      CEM.frame(m);
    } catch (e) {}
  }
  const gl = this.gl,
    E = this.entBegin(tex, light, env, opts);
  // (the matrices from the renderer's pool for this frame, render.js mat: a new array per part was ~10 a mob a frame)
  const mat = this.mat(base);
  M4.scale(mat, -1, -1, 1);
  M4.translate(mat, 0, -1.501, 0);
  const cull = opts.cull === true;
  if (cull) gl.enable(gl.CULL_FACE);else gl.disable(gl.CULL_FACE);
  // (depth LEQUAL like vanilla's pipelines: the two faces of a flat part lie on each other, and the later one shows from
  // both sides as in vanilla)
  gl.depthFunc(gl.LEQUAL);
  const att = [],
    glint = opts.glint ? [] : null;
  let vao = null;
  const rec = (n, pm) => {
    if (!n.visible) return;
    const mm = this.mat(pm);
    M4.translate(mm, n.x / 16, n.y / 16, n.z / 16);
    if (n.zRot) M4.rotZ(mm, n.zRot);
    if (n.yRot) M4.rotY(mm, n.yRot);
    if (n.xRot) M4.rotX(mm, n.xRot);
    if (n.xScale !== 1 || n.yScale !== 1 || n.zScale !== 1) M4.scale(mm, n.xScale, n.yScale, n.zScale);
    if (n.mesh && !n.skipDraw) {
      // (opts.glintOnly: only the enchantment glint over it, render.js drawGlint - armour under its trim)
      if (!opts.glintOnly) {
        gl.uniformMatrix4fv(E.u.u_model, false, mm);
        if (n.mesh.vao !== vao) {
          vao = n.mesh.vao;
          gl.bindVertexArray(vao);
        } // (the layer's parts share one: emPack)
        gl.drawElements(gl.TRIANGLES, n.mesh.n * 1.5, gl.UNSIGNED_INT, n.mesh.off);
      }
      if (glint) glint.push([n.mesh.vao, n.mesh.n, n.mesh.off, mm]);
    }
    if (opts.attach && opts.attach[n.name]) att.push([opts.attach[n.name], this.mat(mm)]);
    for (const k of n.kids) rec(k, mm);
  };
  rec(m.root, mat);
  if (glint) this.drawGlint(glint, opts.glint, env, opts.vp || this.vp, false);
  gl.enable(gl.CULL_FACE);
  gl.depthFunc(gl.LESS);
  this.unit0(); // (texture unit 0 again, before what is attached draws: render.js entBegin)
  for (const [fn, mm] of att) fn(mm);
};
// the same, drawn additively over what is there (eyes, glowing layers)
Renderer.prototype.drawEMGlow = function (m, tex, base, env, opts = {}) {
  const gl = this.gl;
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE);
  gl.depthFunc(gl.LEQUAL);
  gl.depthMask(false);
  this.drawEM(m, tex, base, [1, 1], env, {
    ...opts,
    bright: true
  });
  gl.disable(gl.BLEND);
  gl.depthFunc(gl.LESS);
  gl.depthMask(true);
};
// a layer drawn over the model at the same depth (markings, collars, saddles that are not inflated)
Renderer.prototype.drawEMOver = function (m, tex, base, light, env, opts = {}) {
  const gl = this.gl;
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.depthFunc(gl.LEQUAL);
  this.drawEM(m, tex, base, light, env, opts);
  gl.disable(gl.BLEND);
  gl.depthFunc(gl.LESS);
};

// vanilla-style head turn: yaw and pitch (this game's radians) on a part in model space
function emHead(n, e, a) {
  if (!n) return;
  n.yRot = -(e.headYaw || 0);
  n.xRot = -(e.pitch || 0);
}
// the limb swing the way vanilla passes it to setupAnim: position and speed (0..1), interpolated
function emLimbs(e, a) {
  const amt = e.limbAmt || 0,
    pos = (e.limbSwing || 0) - amt * (1 - a);
  return [pos, Math.min(1, amt)];
}
// four-legged walk (vanilla QuadrupedModel)
function emQuad(m, pos, spd, names = ['right_hind_leg', 'left_hind_leg', 'right_front_leg', 'left_front_leg']) {
  const P = m.parts,
    c = Math.cos(pos * 0.6662) * 1.4 * spd,
    d = Math.cos(pos * 0.6662 + Math.PI) * 1.4 * spd;
  if (P[names[0]]) P[names[0]].xRot = c;
  if (P[names[1]]) P[names[1]].xRot = d;
  if (P[names[2]]) P[names[2]].xRot = d;
  if (P[names[3]]) P[names[3]].xRot = c;
}
// humanoid arms and legs (vanilla HumanoidModel's walk; aggressive: arms held forward like zombies)
function emHumanoid(m, e, a, opts = {}) {
  const P = m.parts,
    [pos, spd] = emLimbs(e, a);
  emHead(P.head, e, a); // (the hat is the head's child in vanilla 26.x's models: it follows the head by itself)
  const ra = P.right_arm,
    la = P.left_arm,
    rl = P.right_leg,
    ll = P.left_leg;
  if (ra) {
    ra.xRot = Math.cos(pos * 0.6662 + Math.PI) * 2 * spd * 0.5;
    ra.zRot = 0;
    ra.yRot = 0;
  }
  if (la) {
    la.xRot = Math.cos(pos * 0.6662) * 2 * spd * 0.5;
    la.zRot = 0;
    la.yRot = 0;
  }
  if (rl) {
    rl.xRot = Math.cos(pos * 0.6662) * 1.4 * spd;
    rl.yRot = 0;
    rl.zRot = 0;
  }
  if (ll) {
    ll.xRot = Math.cos(pos * 0.6662 + Math.PI) * 1.4 * spd;
    ll.yRot = 0;
    ll.zRot = 0;
  }
  if (e.riding && rl && ll) {
    if (ra) ra.xRot -= Math.PI / 5;
    if (la) la.xRot -= Math.PI / 5;
    rl.xRot = -1.4137167;
    rl.yRot = Math.PI / 10;
    rl.zRot = 0.07853982;
    ll.xRot = -1.4137167;
    ll.yRot = -Math.PI / 10;
    ll.zRot = -0.07853982;
  }
  const t = e.age + a;
  if (opts.zombie && ra && la) {
    // arms forward, raised further while attacking
    const atk = e.swingT > 0 ? Math.sin((1 - e.swingT / 6) * Math.PI) : 0,
      f = Math.sin(atk * Math.PI);
    const g = Math.sin((1 - (1 - atk) * (1 - atk)) * Math.PI),
      raise = -Math.PI / (e.aggressive || e.target ? 1.5 : 2.25);
    ra.zRot = 0;
    la.zRot = 0;
    ra.yRot = -(0.1 - f * 0.6);
    la.yRot = 0.1 - f * 0.6;
    ra.xRot = raise + f * 1.2 - g * 0.4;
    la.xRot = raise + f * 1.2 - g * 0.4;
  } else if (e.swingT > 0 && ra) {
    const s = 1 - e.swingT / 6,
      f = Math.sin(Math.sqrt(s) * Math.PI);
    ra.xRot -= f * 1.2 + Math.sin(s * Math.PI) * -(P.head ? P.head.xRot - 0.7 : 0) * 0.75;
    ra.yRot += P.body ? Math.sin(Math.sqrt(s) * Math.PI * 2) * 0.2 : 0;
  }
  if (opts.bow && ra && la) {
    // vanilla bow pose: both arms toward the target
    ra.yRot = -0.1 + P.head.yRot;
    la.yRot = 0.1 + P.head.yRot + 0.4;
    ra.xRot = -Math.PI / 2 + P.head.xRot;
    la.xRot = -Math.PI / 2 + P.head.xRot;
  }
  // idle arm sway
  if (ra) {
    ra.zRot += Math.cos(t * 0.09) * 0.05 + 0.05;
    ra.xRot += Math.sin(t * 0.067) * 0.05;
  }
  if (la) {
    la.zRot -= Math.cos(t * 0.09) * 0.05 + 0.05;
    la.xRot -= Math.sin(t * 0.067) * 0.05;
  }
}

// ---------------------------------------------------------------------------
// CEM（动作优化）：OptiFine / EMF 的 Custom Entity Models。
// 资源包里的 assets/minecraft/optifine/cem（或 emf/cem）下的 .jem（模型）与 .jpm（动画表达式）：
//   · .jem：part 对应原版部件名；boxes 换成四边形几何、submodels 挂成子节点；
//     translate / rotate / invertAxis / mirrorTexture / textureSize 按官方 cem_part.txt + EMF 行为处理；
//   · .jpm：每帧对模型节点求值的一串表达式（var./varb. 变量，<id>.rx/ry/rz/tx/ty/tz/sx/sy/sz/visible）。
// 资源包启用时由 ResourcePacks.apply 调 CEM.apply()：重新解析并清掉 EM 的模型缓存。
// ---------------------------------------------------------------------------
const CEM = {
  fid: 0,
  ctx: null,
  jems: null,
  _cc: null,
  // 重新解析启用包给的 CEM 文件（ResourcePacks.apply 调用）
  apply() {
    this.jems = {};
    const files = window.CEM_FILES || {};
    for (const path in files) {
      const m = /^(.*?)([^/]+?)(\d*)\.jem$/i.exec(path);
      if (!m) continue;
      const name = m[2],
        variant = m[3] ? +m[3] : 1,
        dir = m[1] || '';
      let d;
      try {
        d = JSON.parse(files[path]);
      } catch (e) {
        continue;
      }
      if (!d || !Array.isArray(d.models)) continue;
      const cur = this.jems[name];
      if (!cur || variant < cur.variant) this.jems[name] = {
        name,
        variant,
        dir,
        data: d,
        path
      };
    }
    // 清 EM 模型缓存：下次 EM.get 重建（装/卸 CEM 都要）
    try {
      for (const k in EM.models) delete EM.models[k];
    } catch (e) {}
  },
  // 这一层（'allay#main'）对应的 cem 名（'allay'；'sheep#wool' → 'sheep_wool'）
  jemFor(key) {
    if (!this.jems) return null;
    const i = key.indexOf('#'),
      type = i < 0 ? key : key.slice(0, i),
      layer = i < 0 ? 'main' : key.slice(i + 1);
    const name = layer === 'main' ? type : type + '_' + layer;
    return this.jems[name] || null;
  },
  // .jem 条目里 "model": "xxx.jpm" 的引用：按同目录解析
  jpmFor(jem, ent) {
    if (!ent.model) return null;
    const files = window.CEM_FILES || {};
    let m = String(ent.model).replace(/\\/g, '/').replace(/^\.\//, '');
    if (m.charAt(0) === '~') m = m.slice(2);
    const dir = jem.dir || '';
    const cands = [dir + m, m, dir + m.split('/').pop()];
    for (const base of cands) for (const f of [base, base + '.jpm']) if (files[f] !== undefined) return files[f];
    const baseName = m.split('/').pop();
    for (const k in files) if (k === baseName || k.endsWith('/' + baseName)) return files[k];
    return null;
  },
  // 把 "model" 引用的 .jpm（可能带 boxes/submodels/animations）与条目本身合并
  resolveEnt(ent, jem) {
    if (!ent.model) return ent;
    const jp = this.jpmFor(jem, ent);
    if (!jp) return ent;
    let d;
    try {
      d = JSON.parse(jp);
    } catch (e) {
      return ent;
    }
    if (!d || typeof d !== 'object') return ent;
    const out = Object.assign({}, d, ent);
    for (const k of ['boxes', 'submodels', 'submodel', 'translate', 'rotate', 'invertAxis', 'mirrorTexture', 'textureSize', 'animations']) {
      if (ent[k] === undefined && d[k] !== undefined) out[k] = d[k];
    }
    if (Array.isArray(d.animations) && Array.isArray(ent.animations)) out.animations = d.animations.concat(ent.animations);
    return out;
  },
  // 单个盒子的 6 个面 → EM 的面格式 [nx,ny,nz, 4×(x,y,z,u,v)]（位置是模型像素，uv 归一化）
  // 顶点与 UV 布局逐项对照 EMF（EMFModelPartCustom.EMFCube）与 26.4 的 ModelPart.Cube/Polygon。
  boxFaces(box, W, H, invX, invY, invZ, mirror) {
    const c = box.coordinates;
    if (!c || c.length < 6) return null;
    let cx = c[0],
      cy = c[1],
      cz = c[2],
      w = c[3],
      h = c[4],
      d = c[5];
    if (invX) cx = -cx - w;
    if (invY) cy = -cy - h;
    if (invZ) cz = -cz - d;
    let gx = 0,
      gy = 0,
      gz = 0;
    if (Array.isArray(box.sizesAdd) && box.sizesAdd.length === 3) {
      gx = +box.sizesAdd[0] || 0;
      gy = +box.sizesAdd[1] || 0;
      gz = +box.sizesAdd[2] || 0;
    } else if (box.sizeAdd) {
      gx = gy = gz = +box.sizeAdd;
    }
    const x0 = cx - gx,
      y0 = cy - gy,
      z0 = cz - gz,
      x1 = cx + w + gx,
      y1 = cy + h + gy,
      z1 = cz + d + gz;
    const V = [
      [x0, y0, z0],
      [x1, y0, z0],
      [x1, y1, z0],
      [x0, y1, z0],
      [x0, y0, z1],
      [x1, y0, z1],
      [x1, y1, z1],
      [x0, y1, z1]
    ];
    const mU = mirror.indexOf('u') >= 0,
      mV = mirror.indexOf('v') >= 0;
    const faces = [];
    const emit = (verts, a, b, c2, d2, normal) => {
      // vanilla Polygon(vertices, u0=a, v0=b, u1=c2, v1=d2)（mirror=false 的那条路径）
      const uv = [[c2 / W, b / H], [a / W, b / H], [a / W, d2 / H], [c2 / W, d2 / H]];
      const f = [normal[0], normal[1], normal[2]];
      for (let i = 0; i < 4; i++) {
        const v = verts[i];
        f.push(v[0], v[1], v[2], uv[i][0], uv[i][1]);
      }
      faces.push(f);
    };
    const DOWN = [0, -1, 0],
      UP = [0, 1, 0],
      WEST = [-1, 0, 0],
      EAST = [1, 0, 0],
      NORTH = [0, 0, -1],
      SOUTH = [0, 0, 1];
    if (Array.isArray(box.textureOffset) && box.textureOffset.length === 2) {
      // 盒式 UV（原版 Cube 展开布局）
      const U = box.textureOffset[0],
        Vv = box.textureOffset[1];
      const j = U,
        k = U + d,
        l = U + d + w,
        m = U + d + 2 * w,
        n = U + d + w + d,
        o = U + d + w + d + w;
      const p = Vv,
        q = Vv + d,
        r = Vv + d + h;
      emit(mV ? [V[2], V[3], V[7], V[6]] : [V[5], V[4], V[0], V[1]], mU ? l : k, mV ? q : p, mU ? k : l, mV ? p : q, mV ? UP : DOWN);
      emit(mV ? [V[5], V[4], V[0], V[1]] : [V[2], V[3], V[7], V[6]], mU ? m : l, mV ? p : q, mU ? l : m, mV ? q : p, mV ? DOWN : UP);
      emit(mU ? [V[5], V[1], V[2], V[6]] : [V[0], V[4], V[7], V[3]], mU ? k : j, mV ? r : q, mU ? j : k, mV ? q : r, mU ? EAST : WEST);
      emit([V[1], V[0], V[3], V[2]], mU ? l : k, mV ? r : q, mU ? k : l, mV ? q : r, NORTH);
      emit(mU ? [V[0], V[4], V[7], V[3]] : [V[5], V[1], V[2], V[6]], mU ? n : l, mV ? r : q, mU ? l : n, mV ? q : r, mU ? WEST : EAST);
      emit([V[4], V[5], V[6], V[7]], mU ? o : n, mV ? r : q, mU ? n : o, mV ? q : r, SOUTH);
      return faces;
    }
    // 单独指定每个面的 UV（uvNorth/uvSouth/uvWest/uvEast/uvUp/uvDown，含别名）
    const ok = u => Array.isArray(u) && u.length === 4;
    const uvUp = ok(box.uvUp) ? box.uvUp : null,
      uvDown = ok(box.uvDown) ? box.uvDown : null,
      uvNorth = ok(box.uvNorth) ? box.uvNorth : ok(box.uvFront) ? box.uvFront : ok(box.uvLeft) ? box.uvLeft : null,
      uvSouth = ok(box.uvSouth) ? box.uvSouth : null,
      uvWest = ok(box.uvWest) ? box.uvWest : ok(box.uvBack) ? box.uvBack : null,
      uvEast = ok(box.uvEast) ? box.uvEast : ok(box.uvRight) ? box.uvRight : null;
    const emitUV = (verts, uv, normal) => {
      if (!uv) return;
      const a = mU ? uv[2] : uv[0],
        b = mV ? uv[3] : uv[1],
        c2 = mU ? uv[0] : uv[2],
        d2 = mV ? uv[1] : uv[3];
      emit(verts, a, b, c2, d2, normal);
    };
    emitUV(mV ? [V[7], V[6], V[2], V[3]] : [V[0], V[1], V[5], V[4]], uvUp, mV ? UP : DOWN);
    emitUV(mV ? [V[0], V[1], V[5], V[4]] : [V[7], V[6], V[2], V[3]], uvDown, mV ? DOWN : UP);
    emitUV(mU ? [V[0], V[4], V[7], V[3]] : [V[5], V[1], V[2], V[6]], uvWest, mU ? WEST : EAST);
    emitUV([V[1], V[0], V[3], V[2]], uvNorth, NORTH);
    emitUV(mU ? [V[5], V[1], V[2], V[6]] : [V[0], V[4], V[7], V[3]], uvEast, mU ? EAST : WEST);
    emitUV([V[4], V[5], V[6], V[7]], uvSouth, SOUTH);
    return faces;
  },
  // 由条目（含 submodels 递归）造 EM 节点
  nodeFrom(ent, jem, W, H, meshed, reg) {
    const ia = String(ent.invertAxis || '');
    const invX = ia.indexOf('x') >= 0,
      invY = ia.indexOf('y') >= 0,
      invZ = ia.indexOf('z') >= 0;
    const tr = ent.translate || [0, 0, 0],
      ro = ent.rotate || [0, 0, 0],
      D = Math.PI / 180;
    const sc = ent.scale != null ? +ent.scale : 1;
    const n = {
      name: String(ent.id != null ? ent.id : ent.part || 'part'),
      ip: [invX ? -tr[0] : tr[0], invY ? -tr[1] : tr[1], invZ ? -tr[2] : tr[2], (invX ? -ro[0] : ro[0]) * D, (invY ? -ro[1] : ro[1]) * D, (invZ ? -ro[2] : ro[2]) * D],
      is: sc !== 1 ? [sc, sc, sc] : null,
      faces: null,
      mesh: null,
      kids: [],
      cem: true
    };
    if (n.name && reg) reg(n);
    const ts = Array.isArray(ent.textureSize) && ent.textureSize.length === 2 ? ent.textureSize : null;
    const TW = ts ? ts[0] : W,
      TH = ts ? ts[1] : H;
    const faces = [];
    if (Array.isArray(ent.boxes)) for (const box of ent.boxes) {
      try {
        const f = this.boxFaces(box, TW, TH, invX, invY, invZ, String(ent.mirrorTexture || ''));
        if (f) for (const q of f) faces.push(q);
      } catch (e) {}
    }
    if (faces.length) {
      n.faces = faces;
      meshed.push([n, faces]);
    }
    if (Array.isArray(ent.submodels)) for (const sub of ent.submodels) n.kids.push(this.nodeFrom(sub, jem, TW, TH, meshed, reg));
    if (ent.submodel && typeof ent.submodel === 'object') n.kids.push(this.nodeFrom(ent.submodel, jem, TW, TH, meshed, reg));
    return n;
  },
  // CEM（OptiFine 老名）→ 本项目 26.2 导出的语义化部件名的别名
  ALIAS: {
    headwear: 'hat',
    headwear2: 'hat_rim',
    bodywear: 'jacket',
    torso: 'body',
    mouth: 'upper_mouth',
    chest_left: 'left_chest',
    chest_right: 'right_chest',
    front_left_leg: 'left_front_leg',
    front_right_leg: 'right_front_leg',
    back_left_leg: 'left_hind_leg',
    back_right_leg: 'right_hind_leg',
    spine: 'spike',
    stick: 'part',
    body: 'segment',
    bill: 'beak',
    outer_left_wing: 'left_wing_tip',
    outer_right_wing: 'right_wing_tip',
    hair_left_top: 'left_top_bristle',
    hair_left_middle: 'left_middle_bristle',
    hair_left_bottom: 'left_bottom_bristle',
    hair_right_top: 'right_top_bristle',
    hair_right_middle: 'right_middle_bristle',
    hair_right_bottom: 'right_bottom_bristle'
  },
  // 一个 jem 条目的几何中心（算上 invertAxis）：找不到盒子返回 null
  centerOf(ent) {
    const ia = String(ent.invertAxis || '');
    let sx = 0, sy = 0, sz = 0, n = 0;
    const walk = e => {
      for (const b of (e.boxes || [])) {
        const c = b.coordinates;
        if (!c || c.length < 6) continue;
        let x = c[0], y = c[1], z = c[2];
        const w = c[3], h = c[4], d = c[5];
        if (ia.indexOf('x') >= 0) x = -x - w;
        if (ia.indexOf('y') >= 0) y = -y - h;
        if (ia.indexOf('z') >= 0) z = -z - d;
        sx += x + w / 2; sy += y + h / 2; sz += z + d / 2; n++;
      }
      for (const sub of (e.submodels || [])) walk(sub);
      if (e.submodel && typeof e.submodel === 'object') walk(e.submodel);
    };
    walk(ent);
    return n ? [sx / n, sy / n, sz / n] : null;
  },
  // jem 的 part 名 → 本层（26.2 语义名）的部件名；对不上返回 null（该条目不替换）
  resolvePart(P, vm, used, ent, pos) {
    if (vm.has(P)) return P;
    const A = this.ALIAS[P];
    if (A && vm.has(A) && !used.has(A)) return A;
    // 词序归一：front_left_leg ↔ left_front_leg
    const tok = n => n.split('_').sort().join('_');
    const tp = tok(P);
    for (const nm of vm.keys()) if (!used.has(nm) && tok(nm) === tp) return nm;
    // 编号偏移 + 前缀别名：tentacle9→tentacle8、spine1→spike0、stick2→part1……
    const mm = /^(.*?)(\d+)$/.exec(P);
    if (mm) {
      const pre = mm[1], num = +mm[2];
      for (const t2 of [pre, this.ALIAS[pre]]) {
        if (!t2) continue;
        for (const dn of [-1, 1]) {
          const q = t2 + (num + dn);
          if (vm.has(q) && !used.has(q)) return q;
        }
      }
    }
    // 无编号的前缀族：tail → tail1
    for (const nm of vm.keys()) if (!used.has(nm) && nm.indexOf(P) === 0 && /^[\d_]*$/.test(nm.slice(P.length))) return nm;
    // 几何（x,z 中心对位置）：leg1 → right_hind_leg、spineN → spikeN 等
    const c = this.centerOf(ent);
    if (c) {
      let best = null, bd = 1e9;
      for (const [nm, p] of pos) {
        if (used.has(nm)) continue;
        const d2 = Math.abs(p[0] - c[0]) + Math.abs(p[2] - c[2]);
        if (d2 < bd) { bd = d2; best = nm; }
      }
      if (best && bd <= 3) return best;
    }
    // 同词族未占用（蜘蛛 leg1..8 这类空壳条目：只为隐藏原版腿）
    const words = new Set(P.split('_').filter(w => /[a-z]/i.test(w) && /\D/.test(w)));
    for (const nm of vm.keys()) {
      if (used.has(nm)) continue;
      if (nm.split('_').some(w => words.has(w))) return nm;
    }
    return null;
  },
  // 在 emPack 之前给 EM 模型装上 CEM：替换 part 的几何，挂上自定义节点与动画
  attach(m, key, meshed, L) {
    const jem = this.jemFor(key);
    if (!jem) return false;
    this.hook();
    const d = jem.data;
    // 原版部件表 + 累计位置 + 父子关系
    const vanilla = new Map(),
      pos = new Map(),
      parentOf = new Map();
    (function walk(n, px, py, pz, pn) {
      const x = px + n.ip[0], y = py + n.ip[1], z = pz + n.ip[2];
      parentOf.set(n, pn || null);
      if (n.name && !vanilla.has(n.name)) {
        vanilla.set(n.name, n);
        pos.set(n.name, [x, y, z]);
      }
      n.kids.forEach(k => walk(k, x, y, z, n));
    })(m.root, 0, 0, 0);
    // jem 的 part → 原版部件名（'' 表示未命名根 m.root）
    const used = new Set();
    const plan = [];
    for (const ent0 of d.models) {
      if (!ent0 || !ent0.part) continue;
      const ent = this.resolveEnt(ent0, jem);
      let name = null;
      if (ent0.part === 'root' && !vanilla.has('root')) name = '';
      else {
        if (vanilla.has(ent0.part)) name = ent0.part;
        else if (this.ALIAS[ent0.part] && vanilla.has(this.ALIAS[ent0.part])) name = this.ALIAS[ent0.part];
        else name = this.resolvePart(ent0.part, vanilla, used, ent, pos);
      }
      if (name === null) continue;
      used.add(name);
      plan.push({ ent, name, alias: ent0.part });
    }
    if (!plan.length) return false;
    // 被替换的部件：保留自身与祖先链/子树链（清掉旧几何），其余原版子树整棵剪掉
    const specNodes = new Set();
    for (const { name } of plan) specNodes.add(name === '' ? m.root : vanilla.get(name));
    const keep = new Set();
    const mark = nd => {
      let k = specNodes.has(nd);
      for (const kid of nd.kids) if (mark(kid)) k = true;
      if (k) keep.add(nd);
      return k;
    };
    mark(m.root);
    for (const nd of keep) {
      nd.faces = null;
      for (let i = meshed.length - 1; i >= 0; i--) if (meshed[i][0] === nd) meshed.splice(i, 1);
      nd.kids = nd.kids.filter(kid => keep.has(kid));
    }
    // 动画通道表：原版部件优先（EMF 的 allPartsByHierarchicalId 里原版部件占住名字，自定义节点 id 只有在
    // 原版没有同名部件时才会被 <id>.rx/tx... 命中；否则如 Fresh Animations 的 body.ty/leg1.ty 会落到自定义
    // 子节点上，和原版父节点的位置/旋转叠加，身体竖起、四肢错位）。
    const nodes = new Map(),
      nodeNames = new Map(),
      anims = [];
    const canonical = new Map();
    nodes.set('root', m.root);
    canonical.set('root', m.root);
    nodeNames.set(m.root, 'root');
    for (const [nm, nd] of vanilla) {
      nodes.set(nm, nd);
      canonical.set(nm, nd);
      nodeNames.set(nd, nm);
    }
    // jem 里的 part 别名（leg1..4、back_left_leg…）也指向替换后的原版部件
    for (const { name, alias } of plan) {
      const v = name === '' ? m.root : vanilla.get(name);
      if (v && alias && !nodes.has(alias)) {
        nodes.set(alias, v);
        canonical.set(alias, v);
        nodeNames.set(v, name === '' ? 'root' : name);
      }
    }
    const reg = n => {
      if (n.name && !nodes.has(n.name)) {
        nodes.set(n.name, n);
        canonical.set(n.name, n);
        nodeNames.set(n, n.name);
      }
    };
    const tw0 = (Array.isArray(d.textureSize) && d.textureSize[0]) || 64,
      th0 = (Array.isArray(d.textureSize) && d.textureSize[1]) || tw0;
    for (const { ent, name } of plan) {
      const cn = this.nodeFrom(ent, jem, tw0, th0, meshed, reg);
      if (Array.isArray(ent.animations)) for (const a of ent.animations) if (a && typeof a === 'object') anims.push(a);
      (name === '' ? m.root : vanilla.get(name)).kids.push(cn);
    }
    m.cem = { anims, nodes, canonical, nodeNames, mstate: {}, lastFid: -1 };
    return true;
  },
  // 农场动物（drawFarmMob）与幼年人形（drawBabyHumanoid）在 mobitems.js 的 drawMob 包装里被直接短路，
  // 不经过更早装的 drawMob 包装：单独包它们来记录当前实体（首次需要时才装，此时所有脚本都已加载）
  hook() {
    if (this._hooked) return;
    this._hooked = true;
    for (const name of ['drawFarmMob', 'drawBabyHumanoid']) {
      const orig = Game.prototype[name];
      if (typeof orig !== 'function') continue;
      Game.prototype[name] = function (e, ip, a, env, l) {
        const prev = CEM.ctx;
        CEM.ctx = { e, a, fid: ++CEM.fid };
        try {
          return orig.call(this, e, ip, a, env, l);
        } finally {
          CEM.ctx = prev;
        }
      };
    }
  },
  // ---- 表达式 ----
  // 把 JPM 的 if(cond, then, else...) 函数式表达式改成 JS 条件表达式。
  // JPM 的 if 支持多个“条件,值”分支，最后一项是兜底值；不能用只认 3 个参数的正则。
  rewriteIf(src) {
    let s = String(src), out = '', i = 0;
    while (i < s.length) {
      const m = /\bifb?\s*\(/i.exec(s.slice(i));
      if (!m) { out += s.slice(i); break; }
      const at = i + m.index;
      out += s.slice(i, at);
      let p = at + m[0].length, depth = 1, quote = null, esc = false, parts = [], start = p;
      for (; p < s.length; p++) {
        const c = s[p];
        if (quote) {
          if (esc) esc = false;
          else if (c === '\\') esc = true;
          else if (c === quote) quote = null;
          continue;
        }
        if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
        if (c === '(' || c === '[' || c === '{') depth++;
        else if (c === ')' || c === ']' || c === '}') {
          if (c === ')' && depth === 1) {
            parts.push(s.slice(start, p).trim());
            break;
          }
          depth--;
        } else if (c === ',' && depth === 1) {
          parts.push(s.slice(start, p).trim());
          start = p + 1;
        }
      }
      if (parts.length < 2 || p >= s.length) {
        out += s.slice(at, p < s.length ? p + 1 : s.length);
        i = p < s.length ? p + 1 : s.length;
        continue;
      }
      let expr = this.rewriteIf(parts[parts.length - 1]);
      for (let q = parts.length - 2; q >= 0; q -= 2) {
        const yes = this.rewriteIf(parts[q]);
        if (q === 0) {
          expr = '(' + yes + ' ? ' + expr + ' : 0)';
        } else {
          const cond = this.rewriteIf(parts[q - 1]);
          expr = '(' + cond + ' ? ' + yes + ' : ' + expr + ')';
        }
      }
      out += expr;
      i = p + 1;
    }
    return out;
  },
  compile(src) {
    const cc = this._cc || (this._cc = new Map());
    if (cc.has(src)) return cc.get(src);
    let js = this.rewriteIf(String(src))
      .replace(/\bvar\s*\.\s*([A-Za-z0-9_]+)/g, '__v.$1')
      .replace(/\bvarb\s*\.\s*([A-Za-z0-9_]+)/g, '__vb.$1')
      // JPM 变量名以数字开头（如 varb.21_2_plus）不能直接变成 JS 成员名；改成安全标识符。
      .replace(/(__v|__vb)\.(\d[A-Za-z0-9_]*)/g, (_, obj, n) => obj + '.__j' + n)
      .replace(/\bin\s*\(/g, '__in(')
      .replace(/\bbetween\s*\(/g, '__between(')
      .replace(/\bequals\s*\(/g, '__equals(')
      .replace(/\bclamp\s*\(/g, '__clamp(')
      .replace(/\btorad\s*\(/g, '__torad(')
      .replace(/\btodeg\s*\(/g, '__todeg(')
      .replace(/\brandom\s*\(/g, '__random(')
      .replace(/\blerp\s*\(/g, '__lerp(')
      .replace(/\bprintb?\s*\(/g, '__print(')
      .replace(/\bsignum\s*\(/g, '__signum(')
      .replace(/\bfrac\s*\(/g, '__frac(')
      .replace(/\bfmod\s*\(/g, '__fmod(');
    // `var` 是 JPM 的变量前缀，但替换后的 `__v.x` 里仍会留下正则边界，先统一成合法成员访问。
    js = js.replace(/\b__v\./g, '__v.').replace(/\b__vb\./g, '__vb.');
    let fn;
    try {
      fn = new Function('__s', 'with(__s){ return (' + js + '); }');
    } catch (e) {
      console.warn('[CEM] 表达式语法错误', String(src).slice(0, 90), e && e.message);
      fn = () => 0;
    }
    cc.set(src, fn);
    return fn;
  },
  evalExpr(src, s) {
    try {
      const v = this.compile(src)(s);
      return typeof v === 'boolean' ? (v ? 1 : 0) : +v;
    } catch (e) {
      return 0;
    }
  },
  scopeFor(m, e, a) {
    const st = m.cem;
    const s = Object.create(null);
    s.sin = Math.sin;
    s.cos = Math.cos;
    s.tan = Math.tan;
    s.asin = Math.asin;
    s.acos = Math.acos;
    s.atan = Math.atan;
    s.atan2 = Math.atan2;
    s.sqrt = Math.sqrt;
    s.exp = Math.exp;
    s.log = Math.log;
    s.pow = Math.pow;
    s.floor = Math.floor;
    s.ceil = Math.ceil;
    s.round = Math.round;
    s.abs = Math.abs;
    s.min = Math.min;
    s.max = Math.max;
    s.pi = Math.PI;
    s.__if = function () {
      for (let i = 0; i + 1 < arguments.length; i += 2) if (arguments[i]) return arguments[i + 1];
      return arguments.length % 2 ? arguments[arguments.length - 1] : 0;
    };
    s.__clamp = (x, lo, hi) => x < lo ? lo : x > hi ? hi : x;
    s.__between = (x, lo, hi) => x >= lo && x <= hi;
    s.__equals = (x, y, eps) => Math.abs(x - y) <= (eps == null ? 1e-4 : eps);
    s.__in = function (x) {
      for (let i = 1; i < arguments.length; i++) if (Math.abs(x - arguments[i]) < 0.001) return true;
      return false;
    };
    s.__torad = x => x * Math.PI / 180;
    s.__todeg = x => x * 180 / Math.PI;
    s.__lerp = (k, x, y) => x + (y - x) * k;
    s.__signum = x => Math.sign(x);
    s.__frac = x => x - Math.floor(x);
    s.__fmod = (x, y) => y ? x % y : 0;
    s.__print = () => 0;
    s.__random = x => {
      const v = Math.sin((x == null ? (e.id || 1) : x) * 12.9898 + 78.233) * 43758.5453;
      return v - Math.floor(v);
    };
    // 实体持久变量（var./varb.）：默认 0 / false
    const vars = e.__cemV || (e.__cemV = {});
    s.__v = new Proxy(vars, {
      get: (t, k) => k in t ? t[k] : 0,
      set: (t, k, v) => {
        t[k] = +v || 0;
        return true;
      }
    });
    const bvars = e.__cemvb || (e.__cemvb = {});
    s.__vb = new Proxy(bvars, {
      get: (t, k) => k in t ? t[k] : false,
      set: (t, k, v) => {
        t[k] = !!v;
        return true;
      }
    });
    // 渲染参数与实体状态（近似到本游戏的实体字段；没有的取默认）
    const deg = 180 / Math.PI;
    let limbSwing = 0,
      limbSpeed = 0;
    try {
      if (typeof emLimbs === 'function') {
        const r = emLimbs(e, a);
        limbSwing = r[0];
        limbSpeed = r[1];
      }
    } catch (err) {}
    s.age = (e.age || 0) + a;
    s.limb_swing = limbSwing;
    s.limb_speed = limbSpeed;
    s.head_pitch = -(e.pitch || 0) * deg;
    s.head_yaw = -(e.headYaw || 0) * deg;
    s.frame_time = 1 / 60;
    s.frame_counter = (typeof game !== 'undefined' && game && game.frameCount) || Math.floor(performance.now() / 16.6) % 27720;
    s.time = Math.floor(Date.now() / 1000) % 24000;
    s.day_time = s.time;
    s.day_count = 0;
    s.dimension = 0;
    s.hurt_time = e.hurtTime || 0;
    s.death_time = e.deathTime || 0;
    s.health = e.health != null ? e.health : e.T && e.T.hp || 0;
    s.max_health = e.T && e.T.hp || 20;
    s.anger_time = e.angerTime || 0;
    s.anger_time_start = 0;
    s.pos_x = e.pos ? e.pos[0] : 0;
    s.pos_y = e.pos ? e.pos[1] : 0;
    s.pos_z = e.pos ? e.pos[2] : 0;
    s.rot_y = (e.bodyYaw != null ? e.bodyYaw : e.yaw || 0) * deg;
    s.rot_x = (e.pitch || 0) * deg;
    s.swing_progress = e.swingT > 0 ? 1 - e.swingT / 6 : 0;
    s.id = e.id != null ? e.id : 0;
    s.is_aggressive = !!(e.target || e.aggressive);
    s.is_alive = !e.dead;
    s.is_burning = (e.fire || 0) > 0;
    s.is_child = !!e.baby;
    s.is_glowing = !!e.glowing;
    s.is_hurt = (e.hurtTime || 0) > 0;
    s.is_in_hand = false;
    s.is_in_item_frame = false;
    s.is_in_ground = false;
    s.is_in_gui = false;
    s.is_in_lava = !!e.inLava;
    s.is_in_water = !!(e.inWater || e.headInWater);
    s.is_invisible = !!(e.invisible || e.hasEffect && e.hasEffect('invisibility'));
    s.is_on_ground = !!e.onGround;
    s.is_on_head = false;
    s.is_on_shoulder = false;
    s.is_ridden = false;
    s.is_riding = !!e.riding;
    s.is_sitting = !!e.sit;
    s.is_sneaking = !!e.sneaking;
    s.is_sprinting = !!e.sprinting;
    s.is_tamed = !!e.tamed;
    s.is_wet = !!(e.inWater || e.wet);
    // 模型节点通道：先把原版动画算完后的当前姿态读出来
    const ms = st.mstate,
      seen = new Map();
    for (const [id, nd] of st.nodes) {
      // 多个别名（leg1 / right_hind_leg 等）指向同一个原版部件：共享同一份状态，避免互相覆盖。
      let o = seen.get(nd);
      if (!o) {
        const key = (st.nodeNames && st.nodeNames.get(nd)) || id;
        o = ms[key] || (ms[key] = {});
        o.rx = nd.xRot || 0;
        o.ry = nd.yRot || 0;
        o.rz = nd.zRot || 0;
        o.tx = nd.x;
        o.ty = nd.y;
        o.tz = nd.z;
        o.sx = nd.xScale == null ? 1 : nd.xScale;
        o.sy = nd.yScale == null ? 1 : nd.yScale;
        o.sz = nd.zScale == null ? 1 : nd.zScale;
        o.visible = nd.visible !== false;
        o.visible_boxes = nd.visible !== false && !nd.skipDraw;
        seen.set(nd, o);
      }
      s[id] = o;
      if (st.nodeNames && st.nodeNames.get(nd)) s[st.nodeNames.get(nd)] = o;
    }
    // 自定义节点（例如 Fresh Animations 的 head2 / right_eye / r_pupil）既可能是被写入的动画通道，
    // 也可能是同一组表达式随后读取的通道。表达式按 JPM 顺序执行，读取到的必须是本帧截至目前写入的新值，
    // 而不是初始姿态；否则 eye_white.sy / visible 会读到旧值，眨眼后眼睛不再恢复。
    const live = Object.create(null);
    const nodeState = nd => {
      const key = (st.nodeNames && st.nodeNames.get(nd)) || '';
      return key && st.mstate[key];
    };
    for (const [id, nd] of st.nodes) {
      const o = s[id];
      if (!o) continue;
      live[id] = new Proxy(o, {
        get: (t, k) => {
          const cur = nodeState(nd);
          return cur && k in cur ? cur[k] : t[k];
        },
        set: (t, k, v) => {
          const cur = nodeState(nd);
          if (cur) cur[k] = v;
          t[k] = v;
          return true;
        }
      });
    }
    return s;
  },
  frame(m) {
    const c = this.ctx,
      st = m && m.cem;
    if (!st || !c || st.lastFid === c.fid) return;
    st.lastFid = c.fid;
    const e = c.e;
    if (!e || !st.anims || !st.anims.length) return;
    const s = this.scopeFor(m, e, c.a || 0);
    const live = Object.create(null);
    const nodeState = nd => {
      const key = (st.nodeNames && st.nodeNames.get(nd)) || '';
      return key && st.mstate[key];
    };
    for (const [id, nd] of st.nodes) {
      const o = s[id];
      if (!o) continue;
      live[id] = new Proxy(o, {
        get: (t, k) => {
          const cur = nodeState(nd);
          return cur && k in cur ? cur[k] : t[k];
        },
        set: (t, k, v) => {
          const cur = nodeState(nd);
          if (cur) cur[k] = v;
          t[k] = v;
          return true;
        }
      });
    }
    for (const obj of st.anims) {
      for (const k in obj) {
        const src = obj[k];
        if (typeof src !== 'string') continue;
        const val = this.evalExpr(src, s);
        if (!isFinite(val)) continue;
        if (k.indexOf('var.') === 0) {
          s.__v[k.slice(4)] = val;
          continue;
        }
        if (k.indexOf('varb.') === 0) {
          s.__vb[k.slice(5)] = !!val;
          continue;
        }
        if (k.indexOf('render.') === 0) continue;
        const i = k.lastIndexOf('.');
        if (i <= 0) continue;
        const id = k.slice(0, i),
          ch = k.slice(i + 1),
          o = live[id] || s[id];
        if (!o || typeof o !== 'object') continue;
        if (ch === 'visible' || ch === 'visible_boxes') o[ch] = !!val;else if (ch in o) o[ch] = val;
      }
    }
    // 写回节点（下一次 EM.reset 会重置，但本帧绘制要用）。所有实际节点都写回：
    // Fresh Animations 的 eye / eye_white / pupil / eyelid 是 jem 自定义节点，不是原版通道别名；
    // 之前只写 canonical 节点会把它们本帧的 visible / sy 等动画结果丢掉，表现为眼睛整个不见。
    const written = new Set();
    for (const [id, nd] of st.nodes) {
      if (!nd || written.has(nd)) continue;
      const o = st.mstate[id] || st.mstate[(st.nodeNames && st.nodeNames.get(nd)) || ''];
      if (!o) continue;
      written.add(nd);
      nd.xRot = o.rx;
      nd.yRot = o.ry;
      nd.zRot = o.rz;
      nd.x = o.tx;
      nd.y = o.ty;
      nd.z = o.tz;
      nd.xScale = o.sx;
      nd.yScale = o.sy;
      nd.zScale = o.sz;
      nd.visible = o.visible !== false;
      nd.skipDraw = o.visible_boxes === false;
    }
  }
};
window.CEM = CEM;
// 实体绘制期间记录当前实体（jpm 的 age / limb_swing / is_riding 等来自它）
(function () {
  const dm = Game.prototype.drawMob;
  Game.prototype.drawMob = function (e, ip, a, env, l) {
    const prev = CEM.ctx;
    CEM.ctx = {
      e,
      a,
      fid: ++CEM.fid
    };
    try {
      return dm.call(this, e, ip, a, env, l);
    } finally {
      CEM.ctx = prev;
    }
  };
})();
