'use strict';
window.addEventListener('error', ev => {      // mostra qualquer erro de script na tela
  const m = document.getElementById('msg');
  if (m) m.textContent = 'Erro no script: ' + ev.message + ' (' + String(ev.filename || '').split('/').pop() + ':' + ev.lineno + ')';
});
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// ---------- estado ----------
let estacoes = [], selId = null, nextId = 1, R = null;
let selBase = false;
let pontos = [], selPonto = null, nextPid = 1;   // pontos intermediários
let playing = false, ultimo = 0;
let vis = {};           // id -> {mat, fila:[meshes]}
let opMeshes = [];

// ---------- cena 3D ----------
const vp = $('viewport');
const renderer = new THREE.WebGLRenderer({antialias: true});
renderer.setPixelRatio(window.devicePixelRatio || 1);
vp.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xE6EAEE);
const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);
camera.position.set(10, 14, 16);
const controls = new THREE.OrbitControls(camera, renderer.domElement);
controls.target.set(6, 0, 1);
controls.update();
scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 0.95));
const luz = new THREE.DirectionalLight(0xffffff, 0.5);
luz.position.set(10, 20, 8);
scene.add(luz);
scene.add(new THREE.GridHelper(80, 80, 0x9AA8B6, 0xC3CCD5));
const piso = new THREE.Mesh(new THREE.PlaneGeometry(80, 80).rotateX(-Math.PI / 2),
                            new THREE.MeshBasicMaterial({visible: false}));
scene.add(piso);
const grpEst = new THREE.Group(), grpOp = new THREE.Group(), grpBase = new THREE.Group();
scene.add(grpEst, grpOp, grpBase);

function resize() {
  const w = vp.clientWidth, h = vp.clientHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
new ResizeObserver(resize).observe(vp);
resize();

function etiqueta(txt) {
  const c = document.createElement('canvas');
  c.width = 320; c.height = 64;
  const x = c.getContext('2d');
  x.fillStyle = 'rgba(27,43,60,.88)'; x.fillRect(0, 0, 320, 64);
  x.fillStyle = '#fff'; x.font = '600 28px sans-serif';
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(txt.slice(0, 20), 160, 33);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({map: new THREE.CanvasTexture(c), depthTest: false}));
  s.scale.set(3, 0.6, 1);
  s.renderOrder = 10;
  return s;
}

function limpar(grp) {
  while (grp.children.length) {
    const o = grp.children[0];
    grp.remove(o);
    o.traverse(n => {
      if (n.geometry && !n.geometry.userData.keep) n.geometry.dispose();
      if (n.material) { if (n.material.map) n.material.map.dispose(); n.material.dispose(); }
    });
  }
}

// geometria do STL já escalada e centralizada (guardada em cache por estação)
function geoEstacao(e) {
  const key = e.esc + '|' + e.zup;
  if (!e._c || e._c.key !== key) {
    if (e._c) e._c.geo.dispose();
    const g = e.geo.clone();
    if (e.zup) g.rotateX(-Math.PI / 2);
    g.scale(e.esc, e.esc, e.esc);
    g.computeBoundingBox();
    const b = g.boundingBox;
    g.translate(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2);
    g.userData.keep = true;
    e._c = {key, geo: g};
  }
  return e._c.geo;
}

function desenhar() {
  limpar(grpEst); limpar(grpBase);
  vis = {};
  estacoes.forEach((e, i) => {
    const g = new THREE.Group();
    g.position.set(e.x, 0, e.z);
    g.userData.id = e.id;
    const mat = new THREE.MeshStandardMaterial({color: 0xB8C2CC, metalness: 0.15, roughness: 0.65});
    let geo;
    if (e.geo) {
      geo = geoEstacao(e);
    } else {
      geo = new THREE.BoxGeometry(1.6, 1.2, 1.6);
      geo.translate(0, 0.6, 0);
    }
    geo.computeBoundingBox();
    const bb = geo.boundingBox;
    g.add(new THREE.Mesh(geo, mat));

    const lb = etiqueta((i + 1) + '. ' + e.nome);
    lb.position.set(0, bb.max.y + 0.7, 0);
    g.add(lb);

    if (e.id === selId) {
      const anel = new THREE.Mesh(new THREE.RingGeometry(1.1, 1.25, 40).rotateX(-Math.PI / 2),
                                  new THREE.MeshBasicMaterial({color: 0x1F4E79}));
      anel.position.y = 0.02;
      anel.scale.set(Math.max(1, bb.max.x * 1.1), 1, Math.max(1, bb.max.z * 1.1));
      g.add(anel);
    }

    // seta visual de retorno no 3D se a estação retornar para outra
    if (e.retornoId != null && (e.maxRetornos || 0) > 0) {
      const dest = estacoes.find(x => x.id === e.retornoId);
      if (dest) {
        const ptsRet = [
          new THREE.Vector3(e.x, 0.08, e.z),
          new THREE.Vector3((e.x + dest.x) / 2, 0.08, Math.min(e.z, dest.z) - 1.4),
          new THREE.Vector3(dest.x, 0.08, dest.z)
        ];
        const curve = new THREE.QuadraticBezierCurve3(ptsRet[0], ptsRet[1], ptsRet[2]);
        grpBase.add(new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(curve.getPoints(24)),
          new THREE.LineBasicMaterial({color: 0xFF6B35})
        ));
      }
    }

    // fila de peças (caixas alinhadas à frente da estação)
    const fila = [];
    const fg = new THREE.Group();
    fg.position.set(-1.2, 0, Math.max(bb.max.z, 0.8) + 0.5);
    for (let k = 0; k < 20; k++) {
      const c = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.26, 0.26),
                               new THREE.MeshStandardMaterial({color: 0x1F4E79}));
      c.position.set(k * 0.32, 0.13, 0);
      c.visible = false;
      fg.add(c); fila.push(c);
    }
    g.add(fg);
    grpEst.add(g);
    vis[e.id] = {mat, fila};
  });

  // posto dos operadores
  const bx = +$('p_bx').value || 0, bz = +$('p_bz').value || 0;
  const posto = new THREE.Group();
  posto.userData.base = true;
  posto.position.set(bx, 0, bz);
  const mastro = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.8, 8),
                                new THREE.MeshStandardMaterial({color: 0xE8A317}));
  mastro.position.y = 0.9;
  posto.add(mastro);
  const disco = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.8, 0.06, 32),
                               new THREE.MeshStandardMaterial({color: 0xE8A317}));
  disco.position.y = 0.03;
  posto.add(disco);
  if (selBase) {
    const anel = new THREE.Mesh(new THREE.RingGeometry(0.95, 1.1, 40).rotateX(-Math.PI / 2),
                                new THREE.MeshBasicMaterial({color: 0x1F4E79}));
    anel.position.y = 0.04;
    posto.add(anel);
  }
  const lbp = etiqueta('Posto operadores');
  lbp.position.set(0, 2.2, 0);
  posto.add(lbp);
  grpBase.add(posto);
  const posLoc = v => v === 'base' ? [bx, bz] : (() => { const e = estacoes.find(x => x.id === v); return e ? [e.x, e.z + 1.5] : null; })();
  pontos.forEach((p, i) => {
    const g = new THREE.Group();
    g.userData.ponto = p.id;
    g.position.set(p.x, 0, p.z);
    const cor = new THREE.MeshStandardMaterial({color: 0x7B5EA7});
    const disco = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.05, 24), cor);
    disco.position.y = 0.025;
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.8, 4), cor);
    cone.position.y = 0.45;
    g.add(disco, cone);
    if (p.id === selPonto) {
      const anel = new THREE.Mesh(new THREE.RingGeometry(0.7, 0.85, 40).rotateX(-Math.PI / 2),
                                  new THREE.MeshBasicMaterial({color: 0x1F4E79}));
      anel.position.y = 0.04;
      g.add(anel);
    }
    const lb = etiqueta(`P${i + 1}. ${p.nome}`);
    lb.position.set(0, 1.4, 0);
    g.add(lb);
    grpBase.add(g);
    const a = posLoc(p.de), b = posLoc(p.para);     // trecho ao qual o ponto pertence
    if (a && b) {
      const pts = [new THREE.Vector3(a[0], 0.04, a[1]), new THREE.Vector3(p.x, 0.04, p.z), new THREE.Vector3(b[0], 0.04, b[1])];
      grpBase.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),
                                 new THREE.LineBasicMaterial({color: 0x7B5EA7, transparent: true, opacity: 0.55})));
    }
  });
  if (R) aplicarTempo(+$('tempo').value);
  checarSujo();
}

function desenharOps() {
  limpar(grpOp);
  opMeshes = [];
  (R ? R.operadores : []).forEach(() => {
    const g = new THREE.Group();
    const corpo = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 1.3, 14),
                                 new THREE.MeshStandardMaterial({color: 0xF2B705}));
    corpo.position.y = 0.65;
    const cab = new THREE.Mesh(new THREE.SphereGeometry(0.2, 14, 10),
                               new THREE.MeshStandardMaterial({color: 0xF2B705}));
    cab.position.y = 1.5;
    g.add(corpo, cab);
    grpOp.add(g); opMeshes.push(g);
  });
}

// ---------- animação ----------
const COR = {'trabalhando': 0x2E9E5B, 'aguardando operador': 0xE8A317, 'ocioso': 0xB8C2CC};

function valorEm(hist, t) {            // hist = [[t, valor], ...] ordenado
  let lo = 0, hi = hist.length - 1, r = 0;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (hist[m][0] <= t) { r = m; lo = m + 1; } else hi = m - 1;
  }
  return hist[r][1];
}

function posOp(op, t, base) {
  let seg = null;
  for (let i = op.segs.length - 1; i >= 0; i--) {
    if (op.segs[i][0] <= t) { seg = op.segs[i]; break; }
  }
  if (!seg) return base;
  const [t0, t1, x0, z0, x1, z1] = seg;
  if (t >= t1) return [x1, z1];
  const k = (t - t0) / (t1 - t0);
  return [x0 + (x1 - x0) * k, z0 + (z1 - z0) * k];
}

function aplicarTempo(t) {
  if (!R) return;
  R.estacoes.forEach(er => {
    const v = vis[er.id];
    if (!v) return;
    v.mat.color.setHex(COR[valorEm(er.hist, t)] || COR.ocioso);
    const n = Math.max(0, valorEm(er.fila_hist, t) - (valorEm(er.hist, t) === 'ocioso' ? 0 : 1));
    v.fila.forEach((c, k) => c.visible = k < n);
  });
  const base = [+$('p_bx').value || 0, +$('p_bz').value || 0];
  R.operadores.forEach((op, i) => {
    const m = opMeshes[i];
    if (!m) return;
    const [x, z] = posOp(op, t, base);
    m.position.set(x, 0, z);
  });
  $('tempo-txt').textContent = t.toFixed(1) + ' / ' + R.duracao + ' min';
}

$('tempo').addEventListener('input', () => aplicarTempo(+$('tempo').value));
$('btnPlay').addEventListener('click', () => {
  if (!R) { $('msg').textContent = 'Rode uma simulação primeiro.'; return; }
  playing = !playing;
  if (playing && +$('tempo').value >= R.duracao) $('tempo').value = 0;
  $('btnPlay').textContent = playing ? 'Pausar' : 'Reproduzir';
});

function loop(ts) {
  const dt = Math.min((ts - ultimo) / 1000, 0.1);
  ultimo = ts;
  if (playing && R) {
    let t = +$('tempo').value + dt * (+$('vel').value);
    if (t >= R.duracao) { t = R.duracao; playing = false; $('btnPlay').textContent = 'Reproduzir'; }
    $('tempo').value = t;
    aplicarTempo(t);
  }
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// ---------- seleção e movimentação por clique ----------
const rc = new THREE.Raycaster();
let down = null;
renderer.domElement.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', e => {
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
  const ae = document.activeElement;      // tira o foco de campos de texto para as setas funcionarem
  if (ae && ae !== document.body && ae.blur) ae.blur();
  const r = renderer.domElement.getBoundingClientRect();
  rc.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1,
                                     -((e.clientY - r.top) / r.height) * 2 + 1), camera);
  const hit = rc.intersectObjects([grpEst, grpBase], true).filter(h => h.object.type === 'Mesh');
  if (hit.length) {
    let o = hit[0].object;
    while (o && o.userData.id === undefined && !o.userData.base && o.userData.ponto === undefined) o = o.parent;
    if (o) {
      if (o.userData.base) selecionarBase();
      else if (o.userData.ponto !== undefined) selecionarPonto(o.userData.ponto);
      else selecionar(o.userData.id);
    }
    return;
  }
  if ((!sel() && !selBase && !selPt()) || !$('mover').checked) return;
  const h = rc.intersectObject(piso);
  if (h.length) setAlvo(+h[0].point.x.toFixed(1), +h[0].point.z.toFixed(1));
});


// ---------- escala de deslocamento (visor) ----------
const ESCALA = [0.01, 0.05, 0.1, 0.5, 1, 2];
const passoAtual = () => Math.max(0.001, +$('e_passo').value || 0.5);
const fm = v => (+v).toLocaleString('pt-BR', {maximumFractionDigits: 3});
function setPasso(v) {
  $('e_passo').value = v;
  atualizarHud();
}
function atualizarHud() {
  const p = passoAtual();
  $('hud_passos').innerHTML = ESCALA.map(v =>
    `<button type="button" data-p="${v}" class="${Math.abs(v - p) < 1e-9 ? 'on' : ''}">${fm(v)}</button>`).join('');
  const e = sel();
  $('hud_pos').textContent = selBase
    ? `Posto dos operadores · X ${fm(+$('p_bx').value || 0)} m · Z ${fm(+$('p_bz').value || 0)} m`
    : selPt() ? `Ponto intermediário ${selPt().nome} · X ${fm(selPt().x)} m · Z ${fm(selPt().z)} m`
    : e ? `${e.nome} · X ${fm(e.x)} m · Z ${fm(e.z)} m` : 'Nenhuma estação selecionada';
  $('hud_info').textContent = `Setas: ${fm(p)} m · Shift: ${fm(p * 10)} m`;
}
$('hud_passos').addEventListener('click', ev => {
  const b = ev.target.closest('button');
  if (b) { setPasso(+b.dataset.p); b.blur(); }
});
$('e_passo').addEventListener('input', atualizarHud);
$('hud_topo').addEventListener('click', () => {      // câmera de cima, olhando para baixo
  const t = controls.target, h = Math.max(20, camera.position.distanceTo(t));
  camera.position.set(t.x, h, t.z + 0.001);
  controls.update();
  $('hud_topo').blur();
});

// ---------- mover com as setas do teclado ----------
window.addEventListener('keydown', ev => {
  if (ev.ctrlKey || ev.altKey || ev.metaKey) return;
  const t = ev.target, tag = t && t.tagName;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || (t && t.isContentEditable)) return;
  if (ev.key === '[' || ev.key === ']') {          // percorre a escala de passos
    const i = ESCALA.findIndex(v => Math.abs(v - passoAtual()) < 1e-9);
    const j = Math.min(ESCALA.length - 1, Math.max(0, (i < 0 ? ESCALA.findIndex(v => v >= passoAtual()) : i) + (ev.key === ']' ? 1 : -1)));
    setPasso(ESCALA[j]); return;
  }
  if (!ev.key.startsWith('Arrow')) return;
  const pa = posAlvo();
  if (!pa) return;
  const dx = camera.position.x - controls.target.x, dz = camera.position.z - controls.target.z;
  const f = Math.abs(dx) > Math.abs(dz) ? [-Math.sign(dx), 0] : [0, -Math.sign(dz)];   // frente (eixo mais próximo)
  const r = [-f[1], f[0]];                                                              // direita da tela
  const passo = passoAtual() * (ev.shiftKey ? 10 : 1);
  const m = {ArrowUp: f, ArrowDown: [-f[0], -f[1]], ArrowRight: r, ArrowLeft: [-r[0], -r[1]]}[ev.key];
  if (!m) return;
  ev.preventDefault();
  setAlvo(+(pa[0] + m[0] * passo).toFixed(3), +(pa[1] + m[1] * passo).toFixed(3));
});

// ---------- estações e editor ----------
const sel = () => estacoes.find(e => e.id === selId);

function addEstacao(d = {}) {
  const e = Object.assign({
    id: nextId++, nome: 'Estação ' + (estacoes.length + 1),
    x: estacoes.length * 4, z: 0, tc: 4, cv: 0.1, tcRetorno: null, op: true,
    retornoId: null, maxRetornos: 0,
    geo: null, esc: 1, zup: true, ext: null
  }, d);
  estacoes.push(e);
  selId = e.id; selBase = false; selPonto = null;
  renderLista(); preencherEditor(); desenhar();
  return e;
}

function selecionar(id) {
  selId = id; selBase = false; selPonto = null;
  renderLista(); preencherEditor(); desenhar();
}
function selecionarBase() {
  selBase = true; selId = null; selPonto = null;
  renderLista(); preencherEditor(); desenhar();
}
const selPt = () => pontos.find(p => p.id === selPonto);
const posAlvo = () => selBase ? [+$('p_bx').value || 0, +$('p_bz').value || 0]
                              : selPt() ? [selPt().x, selPt().z]
                              : (sel() ? [sel().x, sel().z] : null);
function setAlvo(x, z) {
  if (selBase) { $('p_bx').value = x; $('p_bz').value = z; }
  else if (selPt()) { selPt().x = x; selPt().z = z; }
  else { const s = sel(); if (!s) return; s.x = x; s.z = z; }
  preencherEditor(); desenhar();
}

function renderLista() {
  const ul = $('lista');
  ul.innerHTML = '';
  estacoes.forEach((e, i) => {
    const li = document.createElement('li');
    if (e.id === selId) li.className = 'sel';
    const retTag = (e.retornoId != null && (e.maxRetornos || 0) > 0) ? ' ↺' : '';
    const tcTxt = e.tcRetorno != null ? `${e.tc}/${e.tcRetorno}m` : `${e.tc} min`;
    li.innerHTML = `<span class="n">${i + 1}</span><span class="nm">${esc(e.nome)}${retTag}</span><span class="tc">${tcTxt}</span>`;
    const mk = (txt, titulo, fn, cls) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = txt; b.title = titulo;
      if (cls) b.className = cls;
      b.addEventListener('click', ev => { ev.stopPropagation(); fn(); });
      li.appendChild(b);
    };
    mk('↑', 'Mover para cima', () => mover(i, -1));
    mk('↓', 'Mover para baixo', () => mover(i, 1));
    mk('✕', 'Remover', () => remover(i), 'del');
    li.addEventListener('click', () => selecionar(e.id));
    ul.appendChild(li);
  });
  renderListaPt();
}

function mover(i, d) {
  const j = i + d;
  if (j < 0 || j >= estacoes.length) return;
  [estacoes[i], estacoes[j]] = [estacoes[j], estacoes[i]];
  renderLista(); preencherEditor(); desenhar();
}
function remover(i) {
  const [e] = estacoes.splice(i, 1);
  if (e._c) e._c.geo.dispose();
  estacoes.forEach(x => { if (x.retornoId === e.id) { x.retornoId = null; x.maxRetornos = 0; } });
  if (e.id === selId) selId = estacoes.length ? estacoes[Math.min(i, estacoes.length - 1)].id : null;
  renderLista(); preencherEditor(); desenhar();
}

function preencherEditor() {
  const e = sel();
  atualizarHud();
  preencherEditorPt();
  $('editor').hidden = !e;
  if (!e) return;
  $('e_nome').value = e.nome; $('e_tc').value = e.tc; $('e_cv').value = e.cv;
  $('e_tc_ret').value = e.tcRetorno != null ? e.tcRetorno : '';
  $('e_x').value = e.x; $('e_z').value = e.z; $('e_op').checked = e.op;

  const selRet = $('e_ret');
  selRet.innerHTML = '<option value="">— Seguir para próxima —</option>' +
    estacoes.map((x, idx) => `<option value="${x.id}">${idx + 1}. ${esc(x.nome)}</option>`).join('');
  selRet.value = e.retornoId == null ? '' : String(e.retornoId);
  $('e_max_ret').value = e.maxRetornos ?? 0;

  $('e_stl_box').hidden = !e.geo;
  $('e_esc').value = e.esc; $('e_zup').checked = e.zup;
  $('e_ext').textContent = e.ext
    ? `Tamanho original: ${e.ext.join(' × ')} unidades. Use escala 0,001 se o modelo estiver em mm.` : '';
}

const ligar = (id, campo, tipo) => $(id).addEventListener('input', () => {
  const e = sel(); if (!e) return;
  const el = $(id);
  let v = tipo === 'bool' ? el.checked : tipo === 'num' ? parseFloat(el.value) : el.value;
  if (tipo === 'num' && !isFinite(v)) return;
  e[campo] = v;
  if (campo === 'nome' || campo === 'tc') renderLista();
  desenhar();
});
ligar('e_nome', 'nome'); ligar('e_tc', 'tc', 'num'); ligar('e_cv', 'cv', 'num');
ligar('e_x', 'x', 'num'); ligar('e_z', 'z', 'num'); ligar('e_op', 'op', 'bool');
ligar('e_esc', 'esc', 'num'); ligar('e_zup', 'zup', 'bool');

$('e_tc_ret').addEventListener('input', () => {
  const e = sel(); if (!e) return;
  const raw = $('e_tc_ret').value.trim();
  if (raw === '') {
    e.tcRetorno = null;
  } else {
    const v = parseFloat(raw);
    if (!isFinite(v) || v < 0.05) return;
    e.tcRetorno = v;
  }
  renderLista();
  checarSujo();
});

$('e_ret').addEventListener('change', () => {
  const e = sel(); if (!e) return;
  e.retornoId = $('e_ret').value === '' ? null : +$('e_ret').value;
  if (e.retornoId !== null && (!e.maxRetornos || e.maxRetornos < 1)) {
    e.maxRetornos = 1;
    $('e_max_ret').value = 1;
  }
  renderLista();
  desenhar();
});

$('e_max_ret').addEventListener('input', () => {
  const e = sel(); if (!e) return;
  const v = parseInt($('e_max_ret').value, 10);
  if (!isFinite(v) || v < 0) return;
  e.maxRetornos = v;
  renderLista();
  desenhar();
});

['p_bx', 'p_bz'].forEach(id => $(id).addEventListener('input', () => { desenhar(); atualizarHud(); }));
$('btnPosto').addEventListener('click', selecionarBase);

$('btnAdd').addEventListener('click', () => addEstacao());

$('btnExemplo').addEventListener('click', () => {
  estacoes = []; selId = null;
  const nomes = [
    ['Corte', 3.5, 1.5],
    ['Torno CNC', 5.5, null],
    ['Fresa', 4, null],
    ['Montagem', 3, null],
    ['Inspeção', 2, null]
  ];
  nomes.forEach(([n, tc, tcRet], i) => addEstacao({nome: n, tc, tcRetorno: tcRet, x: i * 4, z: i % 2 ? 2 : 0}));
  selecionar(estacoes[0].id);
  controls.target.set(8, 0, 1);
});

$('arq').addEventListener('change', async ev => {
  for (const f of ev.target.files) {
    if (!/\.stl$/i.test(f.name)) { $('msg').textContent = f.name + ': envie um arquivo .stl'; continue; }
    try {
      $('msg').textContent = 'Lendo ' + f.name + '…';
      const geo = new THREE.STLLoader().parse(await f.arrayBuffer());
      geo.computeBoundingBox();
      const s = new THREE.Vector3();
      geo.boundingBox.getSize(s);
      const ext = [s.x, s.y, s.z].map(v => +v.toFixed(3));
      addEstacao({nome: f.name.replace(/\.stl$/i, '').slice(0, 40), geo, ext,
                  esc: Math.max(...ext) > 50 ? 0.001 : 1});   // >50 unidades: provavelmente mm
      $('msg').textContent = '';
    } catch (err) {
      $('msg').textContent = 'Não foi possível ler ' + f.name + '.';
    }
  }
  ev.target.value = '';
});

// ---------- pontos intermediários ----------
const copiaPts = l => l.map(p => ({...p}));
const nomeLoc = v => v === '*' ? 'Qualquer local' : v === 'base' ? 'Posto dos operadores'
  : (() => { const i = estacoes.findIndex(e => e.id === v); return i < 0 ? null : `${i + 1}. ${estacoes[i].nome}`; })();
const lerTrecho = el => el.value === '' ? null : (el.value === 'base' || el.value === '*') ? el.value : +el.value;

function addPonto() {
  let de = 'base', para = estacoes.length ? estacoes[0].id : null, x = 0, z = 3;
  const i = estacoes.findIndex(e => e.id === selId);
  if (i >= 0 && i + 1 < estacoes.length) {
    const a = estacoes[i], b = estacoes[i + 1];
    de = a.id; para = b.id;
    x = +((a.x + b.x) / 2).toFixed(1); z = +((a.z + b.z) / 2 + 1.5).toFixed(1);
  }
  const p = {id: nextPid++, nome: 'Ponto ' + (pontos.length + 1), x, z, de, para};
  pontos.push(p);
  selecionarPonto(p.id);
}
function selecionarPonto(id) {
  selPonto = id; selId = null; selBase = false;
  renderLista(); preencherEditor(); desenhar();
}
function renderListaPt() {
  const ul = $('lista_pt');
  ul.innerHTML = '';
  pontos.forEach((p, i) => {
    const li = document.createElement('li');
    if (p.id === selPonto) li.className = 'sel';
    const a = nomeLoc(p.de), b = nomeLoc(p.para);
    li.innerHTML = `<span class="n">P${i + 1}</span><span class="nm">${esc(p.nome)}<small>${a && b ? esc(a) + ' ↔ ' + esc(b) : 'sem trecho definido'}</small></span>`;
    const bt = document.createElement('button');
    bt.type = 'button'; bt.textContent = '✕'; bt.title = 'Remover'; bt.className = 'del';
    bt.addEventListener('click', ev => {
      ev.stopPropagation();
      pontos = pontos.filter(q => q.id !== p.id);
      if (selPonto === p.id) selPonto = null;
      renderListaPt(); preencherEditor(); desenhar();
    });
    li.appendChild(bt);
    li.addEventListener('click', () => selecionarPonto(p.id));
    ul.appendChild(li);
  });
}
function opcoesTrecho(el, valor) {
  const ops = [['', '— escolha —'], ['*', 'Qualquer local'], ['base', 'Posto dos operadores']]
    .concat(estacoes.map((e, i) => [String(e.id), `${i + 1}. ${e.nome}`]));
  el.innerHTML = ops.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('');
  el.value = valor === null || valor === undefined ? '' : String(valor);
}
function preencherEditorPt() {
  const p = selPt();
  $('editor_pt').hidden = !p;
  if (!p) return;
  $('pt_nome').value = p.nome; $('pt_x').value = p.x; $('pt_z').value = p.z;
  opcoesTrecho($('pt_de'), p.de); opcoesTrecho($('pt_para'), p.para);
}
[['pt_nome', 'nome', 0], ['pt_x', 'x', 1], ['pt_z', 'z', 1]].forEach(([id, campo, num]) =>
  $(id).addEventListener('input', () => {
    const p = selPt(); if (!p) return;
    const v = num ? parseFloat($(id).value) : $(id).value;
    if (num && !isFinite(v)) return;
    p[campo] = v;
    renderListaPt(); atualizarHud(); desenhar();
  }));
[['pt_de', 'de'], ['pt_para', 'para']].forEach(([id, campo]) =>
  $(id).addEventListener('change', () => {
    const p = selPt(); if (!p) return;
    p[campo] = lerTrecho($(id));
    renderListaPt(); desenhar();
  }));
$('btnAddPt').addEventListener('click', addPonto);
$('btnAviso').addEventListener('click', () => { simularUI(); });

// ---------- simulação ----------
function lerParams() {
  return {duracao: +$('p_dur').value, chegada: +$('p_che').value, dist: $('p_dist').value,
          n_op: +$('p_nop').value, vel_op: +$('p_vop').value, vel_t: +$('p_vt').value,
          base_x: +$('p_bx').value, base_z: +$('p_bz').value, seed: +$('p_seed').value};
}
function corpo(params, lista, pts) {
  return {params,
          estacoes: lista.map(e => ({
            id: e.id, nome: e.nome, x: e.x, z: e.z, tc: e.tc, cv: e.cv,
            tcRetorno: e.tcRetorno ?? null, op: e.op,
            retornoId: e.retornoId ?? null, maxRetornos: e.maxRetornos ?? 0
          })),
          pontos: (pts || []).map(q => ({id: q.id, nome: q.nome, x: q.x, z: q.z, de: q.de, para: q.para}))};
}
const montarBody = () => corpo(lerParams(), estacoes, pontos);
function checarSujo() {
  const a = $('aviso');
  if (a) a.hidden = !(R && R.sig && R.sig !== JSON.stringify(montarBody()));
}
document.addEventListener('input', checarSujo);
document.addEventListener('change', checarSujo);

async function simularUI() {
  const body = montarBody();
  const v = SimLean.validar(body);
  if (v.erro) { $('msg').textContent = v.erro; return false; }
  $('btnSim').disabled = true; $('msg').textContent = 'Simulando…';
  playing = false; $('btnPlay').textContent = 'Reproduzir';
  await new Promise(r => setTimeout(r, 20));
  try {
    R = SimLean.simular(v.cfg);
    R.layout = {params: lerParams(), estacoes: copiaEst(estacoes)};
    R.sig = JSON.stringify(body);
    checarSujo();
    $('tempo').max = R.duracao; $('tempo').value = 0;
    desenharOps(); aplicarTempo(0);
    mostrarResultados();
    $('msg').textContent = 'Pronto. Use Reproduzir para ver a animação.';
    return true;
  } catch (err) {
    console.error(err);
    $('msg').textContent = 'Erro na simulação: ' + err.message;
    return false;
  } finally {
    $('btnSim').disabled = false;
  }
}
$('btnSim').addEventListener('click', () => { simularUI(); });

// ---------- diagrama de espaguete (vista superior) ----------
const _peg = new WeakMap();
function pegada(e) {
  if (!e.geo) return [1.6, 1.6];
  const key = e.esc + '|' + e.zup;
  let m = _peg.get(e.geo);
  if (!m) { m = new Map(); _peg.set(e.geo, m); }
  if (!m.has(key)) {
    const g = e.geo.clone();
    if (e.zup) g.rotateX(-Math.PI / 2);
    g.scale(e.esc, e.esc, e.esc);
    g.computeBoundingBox();
    const b = g.boundingBox;
    m.set(key, [b.max.x - b.min.x, b.max.z - b.min.z]);
    g.dispose();
  }
  return m.get(key);
}
function limitesEsp(Rs) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  const pt = (x, z) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); };
  Rs.forEach(r => {
    const L = r.layout;
    L.estacoes.forEach(e => {
      const [w, d] = pegada(e);
      pt(e.x - w / 2, e.z - d / 2); pt(e.x + w / 2, e.z + d / 2); pt(e.x, e.z + 1.5);
    });
    pt(L.params.base_x, L.params.base_z);
    (r.pontos || []).forEach(q => pt(q.x, q.z));
    r.operadores.forEach(o => o.segs.forEach(g => { pt(g[2], g[3]); pt(g[4], g[5]); }));
  });
  return [x0 - 1.5, x1 + 1.5, z0 - 1.5, z1 + 1.5];
}
const CORES_OP = ['#1F4E79', '#C8452D', '#2E9E5B', '#7B5EA7', '#2A9DB0', '#8A6D3B', '#D6568C', '#555555'];

function espaguete(div, r, lim, altura, titulo) {
  const L = r.layout;
  if (!L) return;
  $(div).style.height = (altura || 460) + 'px';
  const gar = ganc(r).nome;
  const shapes = [], tx = [], ty = [], tt = [];
  L.estacoes.forEach((e, i) => {
    const [w, d] = pegada(e);
    const er = r.estacoes.find(x => x.nome === e.nome);
    const oc = er ? er.ocupacao : 0, ehG = e.nome === gar;
    shapes.push({type: 'rect', x0: e.x - w / 2, x1: e.x + w / 2, y0: e.z - d / 2, y1: e.z + d / 2,
      fillcolor: `rgba(200,69,45,${(0.06 + 0.5 * oc / 100).toFixed(2)})`,
      line: {color: ehG ? '#C8452D' : '#5E6C7B', width: ehG ? 2.5 : 1}});
    tx.push(e.x); ty.push(e.z); tt.push(`${i + 1}. ${e.nome}`);
  });
  const traces = [{type: 'scatter', mode: 'text', x: tx, y: ty, text: tt, textfont: {size: 12, color: '#1B2B3C'},
                   hoverinfo: 'skip', showlegend: false}];

  const pos = new Map(L.estacoes.map(e => [e.nome, e]));
  const fx = [], fz = [];
  r.flows.forEach(f => {
    const a = pos.get(f.de), b = pos.get(f.para);
    if (a && b) { fx.push(a.x, b.x, null); fz.push(a.z, b.z, null); }
  });
  traces.push({type: 'scatter', mode: 'lines', name: 'Fluxo de peças', x: fx, y: fz, visible: 'legendonly',
               line: {color: '#6B7785', width: 2, dash: 'dash'}, hoverinfo: 'skip'});

  let distAll = 0, viagens = 0;
  const pares = new Map();
  r.operadores.forEach((o, k) => {
    const x = [], z = [];
    o.segs.forEach(g => {
      x.push(g[2], g[4], null); z.push(g[3], g[5], null);
      const a = g[2] + ',' + g[3], b = g[4] + ',' + g[5];
      const key = a < b ? a + '|' + b : b + '|' + a;
      if (!pares.has(key)) pares.set(key, {x: (g[2] + g[4]) / 2, z: (g[3] + g[5]) / 2, n: 0});
      pares.get(key).n++;
    });
    viagens += o.segs.length; distAll += o.distancia;
    traces.push({type: 'scatter', mode: 'lines', name: `${o.nome} (${f1(o.distancia)} m)`, x, y: z,
                 line: {color: CORES_OP[k % CORES_OP.length], width: 2.5}, opacity: 0.5, hoverinfo: 'skip'});
  });
  const pv = [...pares.values()];
  traces.push({type: 'scatter', mode: 'text', x: pv.map(p => p.x), y: pv.map(p => p.z),
               text: pv.map(p => p.n + '×'), textfont: {size: 11, color: '#A8321D', family: 'JetBrains Mono, monospace'},
               hoverinfo: 'skip', showlegend: false});
  if ((r.pontos || []).length)
    traces.push({type: 'scatter', mode: 'markers+text', name: 'Ponto intermediário',
                 x: r.pontos.map(q => q.x), y: r.pontos.map(q => q.z),
                 text: r.pontos.map(q => `${q.nome} (${q.passagens}×)`), textposition: 'bottom center',
                 textfont: {size: 10, color: '#7B5EA7'}, hoverinfo: 'skip',
                 marker: {symbol: 'triangle-up', size: 12, color: '#7B5EA7', line: {color: '#1B2B3C', width: 1}}});
  traces.push({type: 'scatter', mode: 'markers', name: 'Posto de trabalho', showlegend: true,
               x: L.estacoes.map(e => e.x), y: L.estacoes.map(e => e.z + 1.5),
               marker: {size: 6, color: '#fff', line: {color: '#1B2B3C', width: 1.5}}, hoverinfo: 'skip'});
  traces.push({type: 'scatter', mode: 'markers', name: 'Posto dos operadores',
               x: [L.params.base_x], y: [L.params.base_z],
               marker: {symbol: 'diamond', size: 12, color: '#E8A317', line: {color: '#1B2B3C', width: 1}},
               hovertemplate: 'Posto dos operadores<extra></extra>'});

  const txt = titulo ? `${titulo}: ` : '';
  const TXT = '#1B2B3C', EIXO = '#3A4A5C', GRADE = '#E3E8EE';
  const eixo = {zeroline: false, showline: true, linecolor: '#9AA7B5', linewidth: 1, ticks: 'outside',
                tickcolor: '#9AA7B5', gridcolor: GRADE, tickfont: {size: 11, color: EIXO}};
  Plotly.newPlot(div, traces, {...LAY, margin: {l: 52, r: 14, t: 40, b: 70}, shapes,
    font: {...LAY.font, color: TXT},
    title: {text: `${txt}${f1(distAll)} m andados em ${viagens} deslocamentos`,
            font: {size: 14, color: TXT}, x: 0.02, xanchor: 'left'},
    xaxis: {...eixo, title: {text: 'X (m)', font: {size: 12, color: EIXO}}, range: [lim[0], lim[1]], constrain: 'domain'},
    yaxis: {...eixo, title: {text: 'Z (m)', font: {size: 12, color: EIXO}}, range: [lim[3], lim[2]], scaleanchor: 'x'},
    legend: {orientation: 'h', y: -0.2, font: {size: 12, color: TXT}}}, CFG);
}

// ---------- resultados ----------
// Os gráficos ficam sobre fundo branco (.graf): texto e eixos precisam ser escuros.
const TXT_G = '#1B2B3C', TXT_EIXO = '#3A4A5C';
const _eixoBase = {gridcolor: '#E3E8EE', showline: true, linecolor: '#9AA7B5', linewidth: 1,
                   ticks: 'outside', tickcolor: '#9AA7B5', zerolinecolor: '#C5CDD6',
                   tickfont: {size: 11, color: TXT_EIXO}, title: {font: {size: 12, color: TXT_EIXO}}};
const LAY = {paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: 'rgba(0,0,0,0)',
             font: {family: 'IBM Plex Sans, system-ui, sans-serif', color: TXT_G, size: 12},
             template: {layout: {
               xaxis: _eixoBase, yaxis: _eixoBase,
               legend: {font: {size: 12, color: TXT_G}},
               title: {font: {size: 14, color: TXT_G}}}},
             margin: {l: 120, r: 12, t: 8, b: 40}};
const CFG = {displayModeBar: false, responsive: true};
const f1 = v => (v ?? 0).toLocaleString('pt-BR', {maximumFractionDigits: 1});

function mostrarResultados() {
  $('res').hidden = false;
  const s = R.resumo;
  const tcMax = Math.max(...R.estacoes.map(e => e.tc));
  const kp = [
    [s.concluidas, 'peças concluídas'],
    [f1(s.throughput_h), 'peças por hora'],
    [f1(s.lead_time) + ' min', 'lead time médio'],
    [f1(s.wip_medio), 'WIP médio'],
    [f1(s.pce) + '%', 'eficiência do fluxo (valor agregado ÷ lead time)'],
    [f1(R.takt) + ' / ' + f1(tcMax) + ' min', 'chegada média / ciclo mais lento']
  ];
  $('kpis').innerHTML = kp.map(([v, l]) => `<div class="kpi"><b>${v}</b><span>${l}</span></div>`).join('');
  $('diag').innerHTML = R.diagnostico.map(t => `<li>${esc(t)}</li>`).join('');

  const gar = R.estacoes.reduce((a, b) => b.ocupacao > a.ocupacao ? b : a);
  $('t_est').innerHTML =
    '<tr><th>Estação</th><th>Trabalhando</th><th>Aguard. operador</th><th>Ociosa</th><th>Fila máx.</th><th>Espera média (min)</th><th>Operações</th></tr>' +
    R.estacoes.map(e => `<tr class="${e === gar ? 'gargalo' : ''}"><td>${esc(e.nome)}</td>` +
      `<td>${f1(e.pct['trabalhando'])}%</td><td>${f1(e.pct['aguardando operador'])}%</td><td>${f1(e.pct['ocioso'])}%</td>` +
      `<td>${e.fila_max}</td><td>${f1(e.espera_media)}</td><td>${e.processadas}</td></tr>`).join('');
  $('t_op').innerHTML = R.operadores.length
    ? '<tr><th>Operador</th><th>Trabalhando</th><th>Andando</th><th>Ocioso</th><th>Distância (m)</th></tr>' +
      R.operadores.map(o => `<tr><td>${esc(o.nome)}</td><td>${f1(o.pct['trabalhando'])}%</td>` +
        `<td>${f1(o.pct['andando'])}%</td><td>${f1(o.pct['ocioso'])}%</td><td>${f1(o.distancia)}</td></tr>`).join('')
    : '<tr><td>Sem operadores</td></tr>';
  graficos();
}

function graficos() {
  const nomes = R.estacoes.map(e => e.nome);
  const estados = [['trabalhando', '#2E9E5B'], ['aguardando operador', '#E8A317'], ['ocioso', '#C5CDD6']];
  Plotly.newPlot('g_util', estados.map(([k, c]) => ({
    type: 'bar', orientation: 'h', name: k, y: nomes, marker: {color: c},
    x: R.estacoes.map(e => e.pct[k] || 0)
  })), {...LAY, barmode: 'stack', xaxis: {range: [0, 100], ticksuffix: '%'},
        yaxis: {autorange: 'reversed'}, legend: {orientation: 'h', y: -0.2}}, CFG);

  let total = 0; R.estacoes.forEach(e => total += e.hist.length);
  const tmax = total > 6000 ? Math.min(120, R.duracao) : R.duracao;
  const traces = estados.map(([k, c]) => ({type: 'bar', orientation: 'h', name: k,
                                           marker: {color: c}, x: [], y: [], base: [], hoverinfo: 'skip'}));
  R.estacoes.forEach(e => e.hist.forEach((h, i) => {
    if (h[0] >= tmax) return;
    const fim = Math.min(i + 1 < e.hist.length ? e.hist[i + 1][0] : R.duracao, tmax);
    const d = fim - h[0];
    const tr = traces.find(t => t.name === h[1]);
    if (d <= 0 || !tr) return;
    tr.x.push(d); tr.base.push(h[0]); tr.y.push(e.nome);
  }));
  Plotly.newPlot('g_gantt', traces, {...LAY, barmode: 'overlay', bargap: 0.25,
    xaxis: {title: 'minutos' + (tmax < R.duracao ? ` (primeiros ${tmax})` : ''), range: [0, tmax]},
    yaxis: {autorange: 'reversed'}, legend: {orientation: 'h', y: -0.25}}, CFG);

  const nos = [...new Set(R.flows.flatMap(f => [f.de, f.para]))];
  const ix = n => nos.indexOf(n);
  Plotly.newPlot('g_sankey', [{type: 'sankey', arrangement: 'snap',
    node: {label: nos, pad: 16, thickness: 16, color: '#1F4E79'},
    textfont: {color: TXT_G, size: 12},
    link: {source: R.flows.map(f => ix(f.de)), target: R.flows.map(f => ix(f.para)),
           value: R.flows.map(f => f.qtd), color: 'rgba(31,78,121,.25)'}}],
    {...LAY, margin: {l: 10, r: 10, t: 8, b: 8}}, CFG);

  Plotly.newPlot('g_wip', [{type: 'scatter', mode: 'lines', line: {shape: 'hv', color: '#0077B6', width: 2},
    x: R.wip.map(p => p[0]), y: R.wip.map(p => p[1])}],
    {...LAY, margin: {l: 48, r: 12, t: 8, b: 40}, xaxis: {title: 'minutos'}, yaxis: {title: 'peças'}}, CFG);
  espaguete('g_esp', R, limitesEsp([R]), 460);
}

// ---------- cenários ----------
const PMAP = {duracao: 'p_dur', chegada: 'p_che', dist: 'p_dist', n_op: 'p_nop', vel_op: 'p_vop',
              vel_t: 'p_vt', base_x: 'p_bx', base_z: 'p_bz', seed: 'p_seed'};
const PLAB = {duracao: 'Duração (min)', chegada: 'Chegada média (min)', dist: 'Distribuição das chegadas',
              n_op: 'Operadores', vel_op: 'Velocidade a pé', vel_t: 'Transporte de peças',
              base_x: 'Posto dos operadores X', base_z: 'Posto dos operadores Z', seed: 'Semente'};
const CORES = ['#1F4E79', '#E8A317', '#2E9E5B', '#C8452D', '#7B5EA7', '#2A9DB0', '#8A6D3B', '#D6568C'];
const LS = 'simlean.cenarios';
let cenarios = [], cenAtivo = null, nextCen = 1;
const marcados = new Set();
const corDe = c => CORES[(c.id - 1) % CORES.length];

const copiaEst = lista => lista.map(e => ({
  id: e.id, nome: e.nome, x: e.x, z: e.z, tc: e.tc, cv: e.cv,
  tcRetorno: e.tcRetorno ?? null, op: e.op,
  retornoId: e.retornoId ?? null, maxRetornos: e.maxRetornos ?? 0,
  geo: e.geo || null, esc: e.esc, zup: e.zup, ext: e.ext ? e.ext.slice() : null
}));

function persistir() {
  try {
    localStorage.setItem(LS, JSON.stringify(cenarios.map(c => ({
      nome: c.nome, params: c.params, pontos: c.pontos || [],
      estacoes: c.estacoes.map(({geo, ...r}) => ({...r, tinhaStl: !!geo}))}))));
  } catch (e) {}
}

function calcular(params, lista, pts) {
  const body = corpo(params, lista, pts);
  const v = SimLean.validar(body);
  if (v.erro) return null;
  const r = SimLean.simular(v.cfg);
  r.sig = JSON.stringify(body);
  r.layout = {params, estacoes: copiaEst(lista)};
  return r;
}

function renderCen() {
  const ul = $('c_lista');
  ul.innerHTML = '';
  cenarios.forEach(c => {
    const li = document.createElement('li');
    if (c.id === cenAtivo) li.className = 'sel';
    const meta = c.R ? `${f1(c.R.resumo.throughput_h)} pç/h · lead ${f1(c.R.resumo.lead_time)} min` : 'sem resultado';
    li.innerHTML = `<input type="checkbox" ${marcados.has(c.id) ? 'checked' : ''} title="Incluir na comparação">` +
      `<span class="cor" style="background:${corDe(c)}"></span>` +
      `<span class="nm">${esc(c.nome)}<small>${meta}</small></span>`;
    li.querySelector('input').addEventListener('change', ev => {
      ev.target.checked ? marcados.add(c.id) : marcados.delete(c.id);
      comparar();
    });
    li.querySelector('input').addEventListener('click', ev => ev.stopPropagation());
    const mk = (txt, titulo, fn, cls) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = txt; b.title = titulo;
      if (cls) b.className = cls;
      b.addEventListener('click', ev => { ev.stopPropagation(); fn(); });
      li.appendChild(b);
    };
    mk('✎', 'Renomear', () => {
      const n = prompt('Novo nome do cenário:', c.nome);
      if (n && n.trim()) { c.nome = n.trim().slice(0, 40); if (c.id === cenAtivo) $('c_nome').value = c.nome; persistir(); renderCen(); comparar(); }
    });
    mk('✕', 'Excluir', () => {
      if (!confirm(`Excluir o cenário "${c.nome}"?`)) return;
      cenarios = cenarios.filter(x => x.id !== c.id);
      marcados.delete(c.id);
      if (cenAtivo === c.id) cenAtivo = null;
      persistir(); renderCen(); comparar();
    }, 'del');
    li.title = 'Clique para carregar este cenário' + (c.hora ? ' (salvo às ' + new Date(c.hora).toLocaleTimeString('pt-BR') + ')' : '');
    li.addEventListener('click', () => carregar(c.id));
    ul.appendChild(li);
  });
  $('c_atual').disabled = cenAtivo === null;
}

async function salvarCen(atualizar) {
  if ($('btnSim').disabled) return;
  if (!(await simularUI())) return;
  const nome = ($('c_nome').value.trim() || 'Cenário ' + nextCen).slice(0, 40);
  const dados = {nome, params: lerParams(), estacoes: copiaEst(estacoes), pontos: copiaPts(pontos), R, hora: Date.now()};
  const antigo = atualizar ? cenarios.find(c => c.id === cenAtivo) : null;
  if (antigo) Object.assign(antigo, dados);
  else {
    const c = Object.assign({id: nextCen++}, dados);
    cenarios.push(c); cenAtivo = c.id; marcados.add(c.id);
  }
  $('c_nome').value = nome;
  persistir(); renderCen(); comparar();
  $('msg').textContent = `Cenário "${nome}" ${antigo ? 'atualizado' : 'salvo'}.`;
}

function carregar(id) {
  const c = cenarios.find(x => x.id === id);
  if (!c) return;
  estacoes.forEach(e => { if (e._c) e._c.geo.dispose(); });
  estacoes = c.estacoes.map(e => ({
    ...e,
    tcRetorno: e.tcRetorno ?? null,
    retornoId: e.retornoId ?? null,
    maxRetornos: e.maxRetornos ?? 0,
    ext: e.ext ? e.ext.slice() : null
  }));
  nextId = Math.max(nextId, ...estacoes.map(e => e.id + 1));
  selId = estacoes.length ? estacoes[0].id : null; selBase = false; selPonto = null;
  pontos = copiaPts(c.pontos || []);
  nextPid = Math.max(nextPid, ...pontos.map(p => p.id + 1));
  Object.entries(PMAP).forEach(([k, id]) => { $(id).value = c.params[k]; });
  $('c_nome').value = c.nome; cenAtivo = c.id;
  playing = false; $('btnPlay').textContent = 'Reproduzir';
  R = c.R;
  if (R) { $('tempo').max = R.duracao; $('tempo').value = 0; } else $('res').hidden = true;
  renderLista(); preencherEditor(); desenhar();
  if (R) { desenharOps(); aplicarTempo(0); mostrarResultados(); } else { limpar(grpOp); opMeshes = []; }
  renderCen();
  $('msg').textContent = `Cenário "${c.nome}" carregado.`;
}

$('c_novo').addEventListener('click', () => salvarCen(false));
$('c_atual').addEventListener('click', () => salvarCen(true));

$('c_exp').addEventListener('click', () => {
  if (!cenarios.length) { $('msg').textContent = 'Nenhum cenário para exportar.'; return; }
  const dados = cenarios.map(c => ({nome: c.nome, params: c.params, pontos: c.pontos || [],
    estacoes: c.estacoes.map(({geo, ...r}) => ({...r, tinhaStl: !!geo}))}));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(dados, null, 1)], {type: 'application/json'}));
  a.download = 'cenarios.json'; a.click();
  URL.revokeObjectURL(a.href);
});
$('c_imp').addEventListener('change', async ev => {
  try {
    const dados = JSON.parse(await ev.target.files[0].text());
    dados.forEach(d => {
      const est = d.estacoes.map(e => ({
        ...e, geo: null,
        tcRetorno: e.tcRetorno ?? null,
        retornoId: e.retornoId ?? null,
        maxRetornos: e.maxRetornos ?? 0
      }));
      const c = {id: nextCen++, nome: String(d.nome).slice(0, 40), params: d.params, estacoes: est, pontos: d.pontos || [],
                 R: calcular(d.params, est, d.pontos), hora: Date.now()};
      cenarios.push(c); marcados.add(c.id);
    });
    persistir(); renderCen(); comparar();
    $('msg').textContent = `${dados.length} cenário(s) importado(s).`;
  } catch (e) { $('msg').textContent = 'Arquivo de cenários inválido.'; }
  ev.target.value = '';
});

// ---------- comparação ----------
const ganc = R => R.estacoes.reduce((a, b) => b.ocupacao > a.ocupacao ? b : a);
const distTot = R => R.operadores.reduce((s, o) => s + o.distancia, 0);
const media = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
const MET = [
  ['Peças concluídas', R => R.resumo.concluidas, 1],
  ['Peças por hora', R => R.resumo.throughput_h, 1],
  ['Lead time médio (min)', R => R.resumo.lead_time, -1],
  ['WIP médio', R => R.resumo.wip_medio, -1],
  ['Eficiência do fluxo (%)', R => R.resumo.pce, 1],
  ['Gargalo', R => ganc(R).nome, 'txt'],
  ['Ocupação do gargalo (%)', R => ganc(R).ocupacao, 0],
  ['Operadores', R => R.operadores.length, 0],
  ['Distância andada pelos operadores (m)', R => distTot(R), -1],
  ['Tempo andando (% médio)', R => media(R.operadores.map(o => o.pct['andando'] || 0)), -1],
  ['Ocupação média dos operadores (%)', R => media(R.operadores.map(o => (o.pct['trabalhando'] || 0) + (o.pct['andando'] || 0))), 0],
];

function delta(v, ref, dir) {
  if (Math.abs(v - ref) < 1e-9) return '<small class="d">igual</small>';
  const dif = v - ref;
  const txt = (dif > 0 ? '+' : '−') + (ref ? f1(Math.abs(dif / ref * 100)) + '%' : f1(Math.abs(dif)));
  const cls = dir === 0 ? 'd' : (dif * dir > 0 ? 'd bom' : 'd ruim');
  return `<small class="${cls}">${txt}</small>`;
}

function mudancas(a, b) {
  const out = [];
  Object.keys(PMAP).forEach(k => {
    if (a.params[k] !== b.params[k]) out.push(`${PLAB[k]}: ${a.params[k]} → ${b.params[k]}`);
  });
  const ma = new Map(a.estacoes.map(e => [e.id, e])), mb = new Map(b.estacoes.map(e => [e.id, e]));
  b.estacoes.forEach(e => {
    const o = ma.get(e.id);
    if (!o) { out.push(`Estação "${e.nome}" adicionada`); return; }
    if (o.nome !== e.nome) out.push(`Estação renomeada: "${o.nome}" → "${e.nome}"`);
    const d = Math.hypot(e.x - o.x, e.z - o.z);
    if (d > 0.01) out.push(`${e.nome}: movida ${f1(d)} m, de (${o.x}; ${o.z}) para (${e.x}; ${e.z})`);
    if (o.tc !== e.tc) out.push(`${e.nome}: tempo de ciclo ${o.tc} → ${e.tc} min`);
    if ((o.tcRetorno ?? null) !== (e.tcRetorno ?? null))
      out.push(`${e.nome}: tempo de ciclo no retorno ${o.tcRetorno ?? 'padrão'} → ${e.tcRetorno ?? 'padrão'} min`);
    if (o.cv !== e.cv) out.push(`${e.nome}: variação do ciclo ${o.cv} → ${e.cv}`);
    if (o.op !== e.op) out.push(`${e.nome}: ${e.op ? 'passou a precisar' : 'deixou de precisar'} de operador`);
    if ((o.retornoId ?? null) !== (e.retornoId ?? null) || (o.maxRetornos ?? 0) !== (e.maxRetornos ?? 0))
      out.push(`${e.nome}: regra de retorno alterada`);
  });
  a.estacoes.forEach(o => { if (!mb.has(o.id)) out.push(`Estação "${o.nome}" removida`); });
  const pa = new Map((a.pontos || []).map(p => [p.id, p])), pb = new Map((b.pontos || []).map(p => [p.id, p]));
  (b.pontos || []).forEach(p => {
    const o = pa.get(p.id);
    if (!o) { out.push(`Ponto intermediário "${p.nome}" adicionado`); return; }
    if (o.nome !== p.nome) out.push(`Ponto intermediário renomeado: "${o.nome}" → "${p.nome}"`);
    const d = Math.hypot(p.x - o.x, p.z - o.z);
    if (d > 0.01) out.push(`Ponto "${p.nome}": movido ${f1(d)} m, de (${o.x}; ${o.z}) para (${p.x}; ${p.z})`);
    if (o.de !== p.de || o.para !== p.para) out.push(`Ponto "${p.nome}": trecho alterado`);
  });
  (a.pontos || []).forEach(o => { if (!pb.has(o.id)) out.push(`Ponto intermediário "${o.nome}" removido`); });
  const ordA = a.estacoes.filter(e => mb.has(e.id)).map(e => e.id).join();
  const ordB = b.estacoes.filter(e => ma.has(e.id)).map(e => e.id).join();
  if (ordA !== ordB) out.push('Ordem das estações na linha alterada');
  return out;
}

function comparar() {
  const sel = cenarios.filter(c => marcados.has(c.id) && c.R);
  const box = $('cmp');
  if (sel.length < 2) { box.hidden = true; return; }
  box.hidden = false;
  const rs = $('c_ref'), antes = +rs.value;
  rs.innerHTML = sel.map(c => `<option value="${c.id}">${esc(c.nome)}</option>`).join('');
  rs.value = sel.some(c => c.id === antes) ? antes : sel[0].id;
  const ref = sel.find(c => c.id === +rs.value);

  let h = '<tr><th>Indicador</th>' + sel.map(c =>
    `<th><span class="cor" style="background:${corDe(c)}"></span>${esc(c.nome)}${c === ref ? ' (ref.)' : ''}</th>`).join('') + '</tr>';
  MET.forEach(([lab, fn, dir]) => {
    const rv = fn(ref.R);
    h += `<tr><td>${lab}</td>` + sel.map(c => {
      const v = fn(c.R);
      if (dir === 'txt') return `<td>${esc(v)}</td>`;
      return `<td>${f1(v)}${c === ref ? '' : ' ' + delta(v, rv, dir)}</td>`;
    }).join('') + '</tr>';
  });
  $('c_tab').innerHTML = h;

  $('c_diff').innerHTML = sel.filter(c => c !== ref).map(c => {
    const m = mudancas(ref, c);
    return `<h4><span class="cor" style="background:${corDe(c)}"></span>${esc(c.nome)}</h4>` +
      (m.length ? '<ul>' + m.map(t => `<li>${esc(t)}</li>`).join('') + '</ul>' : '<p class="dica">Sem diferenças em relação à referência.</p>');
  }).join('');

  const nm = sel.map(c => c.nome), cores = sel.map(corDe);
  const barra = (div, titulo, fn) => {
    const y = sel.map(c => fn(c.R));
    Plotly.newPlot(div, [{type: 'bar', x: nm, y, marker: {color: cores}, text: y.map(f1),
      textposition: 'outside', cliponaxis: false, hoverinfo: 'skip'}],
      {...LAY, margin: {l: 40, r: 10, t: 34, b: 50}, title: {text: titulo, font: {size: 13}},
       showlegend: false, yaxis: {rangemode: 'tozero'}}, CFG);
  };
  barra('c_g1', 'Peças por hora', R => R.resumo.throughput_h);
  barra('c_g2', 'Lead time médio (min)', R => R.resumo.lead_time);
  barra('c_g3', 'WIP médio', R => R.resumo.wip_medio);
  barra('c_g4', 'Distância andada (m)', R => distTot(R));

  const nomes = [...new Set(sel.flatMap(c => c.R.estacoes.map(e => e.nome)))];
  $('c_util').style.height = Math.max(300, nomes.length * sel.length * 22 + 90) + 'px';
  Plotly.newPlot('c_util', sel.map(c => ({type: 'bar', orientation: 'h', name: c.nome, marker: {color: corDe(c)},
    y: nomes, x: nomes.map(n => { const e = c.R.estacoes.find(e => e.nome === n); return e ? e.ocupacao : null; })})),
    {...LAY, barmode: 'group', xaxis: {range: [0, 100], ticksuffix: '%'}, yaxis: {autorange: 'reversed'},
     legend: {orientation: 'h', y: -0.15}}, CFG);

  const tl = [];
  sel.forEach(c => {
    tl.push({type: 'scatter', mode: 'lines+markers+text', name: c.nome, line: {color: corDe(c), width: 2},
      marker: {color: corDe(c), size: 9}, x: c.estacoes.map(e => e.x), y: c.estacoes.map(e => e.z),
      text: c.estacoes.map((e, i) => String(i + 1)), textposition: 'top center',
      customdata: c.estacoes.map(e => e.nome), hovertemplate: '%{customdata}<br>X %{x} · Z %{y}<extra>' + esc(c.nome) + '</extra>'});
    tl.push({type: 'scatter', mode: 'markers', name: 'Posto ' + c.nome, showlegend: false,
      marker: {symbol: 'diamond-open', size: 12, color: corDe(c), line: {width: 2}},
      x: [c.params.base_x], y: [c.params.base_z], hovertemplate: 'Posto dos operadores<extra>' + esc(c.nome) + '</extra>'});
    if ((c.pontos || []).length) tl.push({type: 'scatter', mode: 'markers', name: 'Pontos ' + c.nome, showlegend: false,
      marker: {symbol: 'triangle-up-open', size: 11, color: corDe(c), line: {width: 2}},
      x: c.pontos.map(p => p.x), y: c.pontos.map(p => p.z), text: c.pontos.map(p => p.nome),
      hovertemplate: '%{text}<extra>' + esc(c.nome) + '</extra>'});
  });
  Plotly.newPlot('c_lay', tl, {...LAY, margin: {l: 48, r: 12, t: 8, b: 40},
    xaxis: {title: 'X (m)', zeroline: false}, yaxis: {title: 'Z (m)', autorange: 'reversed', scaleanchor: 'x', zeroline: false},
    legend: {orientation: 'h', y: -0.2}}, CFG);

  const lim = limitesEsp(sel.map(c => c.R));
  $('c_esp').innerHTML = sel.map((c, i) => `<div id="c_esp${i}" class="graf"></div>`).join('');
  sel.forEach((c, i) => espaguete('c_esp' + i, c.R, lim, 420, c.nome));

  Plotly.newPlot('c_wip', sel.map(c => ({type: 'scatter', mode: 'lines', name: c.nome,
    line: {shape: 'hv', color: corDe(c), width: 2}, x: c.R.wip.map(p => p[0]), y: c.R.wip.map(p => p[1])})),
    {...LAY, margin: {l: 48, r: 12, t: 8, b: 40}, xaxis: {title: 'minutos'}, yaxis: {title: 'peças'},
     legend: {orientation: 'h', y: -0.25}}, CFG);
}
$('c_ref').addEventListener('change', comparar);

try {
  JSON.parse(localStorage.getItem(LS) || '[]').forEach(d => {
    const est = d.estacoes.map(e => ({
      ...e, geo: null,
      tcRetorno: e.tcRetorno ?? null,
      retornoId: e.retornoId ?? null,
      maxRetornos: e.maxRetornos ?? 0
    }));
    const c = {id: nextCen++, nome: d.nome, params: d.params, estacoes: est, pontos: d.pontos || [], R: calcular(d.params, est, d.pontos), hora: null};
    cenarios.push(c); marcados.add(c.id);
  });
} catch (e) { cenarios = []; }
renderCen(); comparar();

// ---------- limpar ----------
const PINI = Object.fromEntries(Object.entries(PMAP).map(([k, id]) => [k, $(id).value]));

function limparTudo() {
  if (!confirm('Limpar estações, pontos, parâmetros e resultados? (Os cenários salvos são mantidos.)')) return;
  playing = false; $('btnPlay').textContent = 'Reproduzir';
  estacoes.forEach(e => { if (e._c) e._c.geo.dispose(); });
  estacoes = []; pontos = [];
  selId = null; selPonto = null; selBase = false; nextId = 1; nextPid = 1;
  R = null; vis = {}; opMeshes = [];
  limpar(grpOp);
  Object.entries(PMAP).forEach(([k, id]) => { $(id).value = PINI[k]; });
  ['g_util', 'g_gantt', 'g_sankey', 'g_wip', 'g_esp'].forEach(id => { try { Plotly.purge(id); } catch (e) {} });
  $('res').hidden = true; $('aviso').hidden = true;
  $('tempo').max = PINI.duracao; $('tempo').value = 0; $('tempo-txt').textContent = '0 / ' + PINI.duracao + ' min';
  cenAtivo = null; $('c_nome').value = '';
  renderLista(); if (typeof renderListaPt === 'function') renderListaPt();
  preencherEditor(); desenhar(); renderCen();
  $('msg').textContent = 'Tudo limpo. Adicione estações ou use "Carregar exemplo".';
}
$('btnLimpar').addEventListener('click', limparTudo);

$('c_limpar').addEventListener('click', () => {
  if (!cenarios.length) { $('msg').textContent = 'Nenhum cenário salvo.'; return; }
  if (!confirm(`Apagar TODOS os ${cenarios.length} cenários salvos? Isso não pode ser desfeito.`)) return;
  cenarios = []; marcados.clear(); cenAtivo = null;
  try { localStorage.removeItem(LS); } catch (e) {}
  $('c_nome').value = '';
  renderCen(); comparar();
  $('msg').textContent = 'Cenários apagados.';
});


$('btnExemplo').click();
