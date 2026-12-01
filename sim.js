/* Motor de simulação de eventos discretos em JavaScript puro.
   Inspirado no Plant Simulation: Source -> Estações em linha -> Drain,
   com operadores (pool) que andam até a estação, suporte a retorno de peças
   entre estações e tempo de ciclo diferenciado no retorno.
   Funciona no navegador (window.SimLean) e no Node (module.exports). */
(function (root) {
  'use strict';
  const MAX_PECAS = 20000;
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const r3 = v => Math.round(v * 1000) / 1000;
  const r1 = v => Math.round(v * 10) / 10;
  const r2 = v => Math.round(v * 100) / 100;

  // gerador pseudoaleatório com semente (mulberry32)
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // fila de eventos (heap binário ordenado por tempo e ordem de inserção)
  const menor = (x, y) => x.t < y.t || (x.t === y.t && x.s < y.s);
  class Heap {
    constructor() { this.a = []; this.n = 0; }
    get size() { return this.a.length; }
    peek() { return this.a[0]; }
    push(t, fn) {
      const a = this.a;
      a.push({t, s: this.n++, fn});
      let i = a.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (!menor(a[i], a[p])) break;
        [a[i], a[p]] = [a[p], a[i]];
        i = p;
      }
    }
    pop() {
      const a = this.a, top = a[0], last = a.pop();
      if (a.length) {
        a[0] = last;
        let i = 0;
        for (;;) {
          const l = 2 * i + 1, r = l + 1;
          let m = i;
          if (l < a.length && menor(a[l], a[m])) m = l;
          if (r < a.length && menor(a[r], a[m])) m = r;
          if (m === i) break;
          [a[i], a[m]] = [a[m], a[i]];
          i = m;
        }
      }
      return top;
    }
  }

  // base: estado atual + tempo acumulado em cada estado
  class Objeto {
    constructor(sim, nome) {
      this.sim = sim; this.nome = nome;
      this.estado = 'ocioso'; this.t0 = 0;
      this.tempo = {};
      this.hist = [[0, 'ocioso']];
    }
    set(novo) {
      if (novo === this.estado) return;
      const agora = this.sim.now;
      this.tempo[this.estado] = (this.tempo[this.estado] || 0) + agora - this.t0;
      this.estado = novo; this.t0 = agora;
      const h = this.hist, ult = h[h.length - 1], t = r3(agora);
      if (ult[0] === t) {                       // mesma hora: troca o último estado
        ult[1] = novo;
        if (h.length > 1 && h[h.length - 2][1] === novo) h.pop();
      } else h.push([t, novo]);
    }
    fechar(tFim) {
      this.tempo[this.estado] = (this.tempo[this.estado] || 0) + tFim - this.t0;
      this.t0 = tFim;
    }
    pct(total) {
      const o = {};
      for (const k in this.tempo) o[k] = r1(100 * this.tempo[k] / total);
      return o;
    }
  }

  function validar(d) {
    const num = (v, lo, hi, pad) => {
      v = parseFloat(v);
      return isFinite(v) ? Math.min(Math.max(v, lo), hi) : pad;
    };
    const p = d.params || {}, ests = d.estacoes || [];
    if (!ests.length) return {erro: 'Adicione ao menos uma estação.'};
    if (ests.length > 30) return {erro: 'Máximo de 30 estações.'};
    const params = {
      duracao: num(p.duracao, 1, 100000, 480),
      chegada: num(p.chegada, 0.05, 10000, 5),
      dist: p.dist === 'constante' ? 'constante' : 'exponencial',
      n_op: Math.trunc(num(p.n_op, 0, 50, 1)),
      vel_op: num(p.vel_op, 1, 500, 72),      // m/min
      vel_t: num(p.vel_t, 1, 500, 60),        // m/min
      base_x: num(p.base_x, -1000, 1000, -3),
      base_z: num(p.base_z, -1000, 1000, 4),
      seed: Math.trunc(num(p.seed, 0, 1e9, 1)),
    };
    if (params.duracao / params.chegada > MAX_PECAS)
      return {erro: `Peças demais (máx. ${MAX_PECAS}). Aumente a chegada média ou reduza a duração.`};
    const usados = {}, lista = [];
    ests.forEach((e, i) => {
      let nome = String(e.nome || `Estação ${i + 1}`).slice(0, 40);
      usados[nome] = (usados[nome] || 0) + 1;
      if (usados[nome] > 1) nome = `${nome} (${usados[nome]})`;
      const tcRetVal = parseFloat(e.tcRetorno);
      lista.push({
        id: e.id, nome,
        x: num(e.x, -1000, 1000, 0), z: num(e.z, -1000, 1000, 0),
        tc: num(e.tc, 0.05, 1000, 4), cv: num(e.cv, 0, 1, 0.1),
        tcRetorno: (isFinite(tcRetVal) && tcRetVal >= 0.05) ? Math.min(tcRetVal, 1000) : null,
        op: e.op !== false,
        retornoId: (e.retornoId !== null && e.retornoId !== undefined && e.retornoId !== '') ? e.retornoId : null,
        maxRetornos: Math.max(0, Math.trunc(num(e.maxRetornos, 0, 20, 0))),
      });
    });
    if (params.n_op === 0 && lista.some(e => e.op))
      return {erro: 'Há estações que precisam de operador, mas o número de operadores é 0.'};
    const pontos = (d.pontos || []).slice(0, 50).map((q, i) => ({
      id: q.id, nome: String(q.nome || `Ponto ${i + 1}`).slice(0, 40),
      x: num(q.x, -1000, 1000, 0), z: num(q.z, -1000, 1000, 0),
      de: q.de, para: q.para,                 // ids de estação, ou 'base' (posto dos operadores)
    }));
    return {cfg: {params, estacoes: lista, pontos}};
  }

  function simular(cfg) {
    const p = cfg.params, dur = p.duracao, takt = p.chegada;
    const rand = rng(p.seed);
    const expo = m => -m * Math.log(1 - rand());
    const gauss = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
    const sim = {now: 0};
    const heap = new Heap();
    const agendar = (dt, fn) => heap.push(sim.now + dt, fn);

    const ops = [];
    for (let i = 0; i < p.n_op; i++) {
      const o = new Objeto(sim, `Operador ${i + 1}`);
      Object.assign(o, {pos: [p.base_x, p.base_z], vel: p.vel_op, segs: [], distancia: 0, loc: 'base'});
      ops.push(o);
    }
    const ociosos = ops.slice();     // operadores livres
    const esperando = [];            // estações aguardando operador (FIFO)

    const ests = cfg.estacoes.map((c, idx) => {
      const e = new Objeto(sim, c.nome);
      return Object.assign(e, {
        idx, id: c.id, pos: [c.x, c.z], posOp: [c.x, c.z + 1.5],   // posOp = "Workplace"
        tc: c.tc, cv: c.cv, tcRetorno: c.tcRetorno, precisaOp: c.op,
        retornoId: c.retornoId, maxRetornos: c.maxRetornos,
        fila: [], ocupada: false, atual: null, presentes: 0, filaMax: 0,
        processadas: 0, filaHist: [[0, 0]], esperas: [],
      });
    });

    const porId = new Map(ests.map(e => [e.id, e]));

    // pontos intermediários: ao ir entre dois locais, o operador passa pelos pontos, na ordem.
    const idx = new Map(ests.map(e => [e.id, e.idx]));
    const pontos = (cfg.pontos || []).map(q => Object.assign({}, q, {passagens: 0}));
    const loc = v => v === '*' ? '*' : v === 'base' ? 'base' : idx.has(v) ? String(idx.get(v)) : null;
    const regras = [];
    pontos.forEach(q => {
      const a = loc(q.de), b = loc(q.para);
      if (a === null || b === null) return;
      regras.push({q, a, b});
    });
    const casa = (r, x, y) => (r.a === '*' || r.a === x) && (r.b === '*' || r.b === y);
    function caminho(o, e) {
      const de = o.loc, para = String(e.idx), ida = [], volta = [];
      regras.forEach(r => {
        if (casa(r, de, para)) ida.push(r.q);
        else if (casa(r, para, de)) volta.push(r.q);
      });
      const via = ida.concat(volta.reverse());
      const pts = [o.pos].concat(via.map(q => [q.x, q.z]), [e.posOp]);
      let tot = 0;
      for (let i = 0; i + 1 < pts.length; i++) tot += dist(pts[i], pts[i + 1]);
      return {pts, via, tot};
    }

    const lead = [], va = [], wip = [[0, 0]];
    let wipN = 0;
    const flows = new Map();
    const fluxo = (de, para) => {
      const k = de + '\u0000' + para;
      if (!flows.has(k)) flows.set(k, {de, para, qtd: 0});
      flows.get(k).qtd++;
    };
    const marca = e => {
      e.filaHist.push([r3(sim.now), e.presentes]);
      e.filaMax = Math.max(e.filaMax, e.presentes - 1);
    };

    function chegar(i, peca, ehRetorno = false) {
      const e = ests[i];
      e.presentes++; marca(e);
      e.fila.push({peca, t: sim.now, ehRetorno});
      iniciar(e);
    }
    function iniciar(e) {
      if (e.ocupada || !e.fila.length) return;
      const it = e.fila.shift();
      e.ocupada = true;
      e.atual = it.peca;
      e.atualRetorno = !!it.ehRetorno;
      e.esperas.push(sim.now - it.t);
      if (e.precisaOp) { e.set('aguardando operador'); pedirOp(e); }
      else trabalhar(e, null);
    }
    function pedirOp(e) {                 // escolhe o operador livre mais próximo
      if (!ociosos.length) { esperando.push(e); return; }
      let k = 0, melhor = Infinity;
      ociosos.forEach((o, j) => {
        const d = caminho(o, e).tot;
        if (d < melhor) { melhor = d; k = j; }
      });
      atribuir(ociosos.splice(k, 1)[0], e);
    }
    function atribuir(o, e) {             // FootPath: anda até o posto da estação, passando pelos pontos
      const {pts, via, tot} = caminho(o, e);
      if (tot < 1e-6) { o.loc = String(e.idx); trabalhar(e, o); return; }
      const dt = tot / o.vel, t0 = sim.now;
      o.set('andando');
      agendar(dt, () => {
        let t = t0;
        for (let i = 0; i + 1 < pts.length; i++) {
          const d = dist(pts[i], pts[i + 1]);
          if (d < 1e-9) continue;
          const t1 = t + d / o.vel;
          o.segs.push([r3(t), r3(t1), r3(pts[i][0]), r3(pts[i][1]), r3(pts[i + 1][0]), r3(pts[i + 1][1])]);
          t = t1;
        }
        via.forEach(q => q.passagens++);
        o.pos = e.posOp.slice();
        o.loc = String(e.idx);
        o.distancia += tot;
        trabalhar(e, o);
      });
    }
    function trabalhar(e, o) {
      if (o) o.set('trabalhando');
      e.set('trabalhando');
      const tcBase = (e.atualRetorno && e.tcRetorno !== null) ? e.tcRetorno : e.tc;
      const durCiclo = e.cv <= 0 ? tcBase : Math.max(0.05, tcBase + gauss() * tcBase * e.cv);
      agendar(durCiclo, () => terminar(e, o, durCiclo));
    }
    function liberar(o) {
      o.set('ocioso');
      if (esperando.length) atribuir(o, esperando.shift());
      else ociosos.push(o);
    }
    function terminar(e, o, durCiclo) {
      const peca = e.atual;
      peca.va += durCiclo;
      e.processadas++; e.presentes--; marca(e);
      e.atual = null;
      e.atualRetorno = false;
      if (o) liberar(o);
      e.ocupada = false;
      if (e.fila.length) iniciar(e); else e.set('ocioso');

      // Verifica se a estação possui retorno configurado e se a peça ainda não atingiu o limite de retornos
      const feitos = peca.retornos[e.id] || 0;
      const estRetorno = (e.retornoId !== null && feitos < e.maxRetornos) ? porId.get(e.retornoId) : null;

      if (estRetorno) {
        peca.retornos[e.id] = feitos + 1;
        fluxo(e.nome, estRetorno.nome);
        const d = dist(e.pos, estRetorno.pos);
        if (d > 0) agendar(d / p.vel_t, () => chegar(estRetorno.idx, peca, true));
        else chegar(estRetorno.idx, peca, true);
      } else {
        // segue para a próxima estação (ou sai pelo Drain)
        const nx = ests[e.idx + 1];
        if (nx) {
          fluxo(e.nome, nx.nome);
          const d = dist(e.pos, nx.pos);
          if (d > 0) agendar(d / p.vel_t, () => chegar(nx.idx, peca, false));
          else chegar(nx.idx, peca, false);
        } else {
          fluxo(e.nome, 'Drain');
          wipN--; wip.push([r3(sim.now), wipN]);
          lead.push(sim.now - peca.t0);
          va.push(peca.va);
        }
      }
    }

    const intervalo = () => p.dist === 'exponencial' ? expo(takt) : takt;
    function gerar() {                    // Source
      const peca = {t0: sim.now, va: 0, retornos: {}};
      wipN++; wip.push([r3(sim.now), wipN]);
      fluxo('Source', ests[0].nome);
      chegar(0, peca, false);
      agendar(intervalo(), gerar);
    }
    agendar(intervalo(), gerar);

    while (heap.size && heap.peek().t < dur) {
      const ev = heap.pop();
      sim.now = ev.t;
      ev.fn();
    }
    sim.now = dur;
    ests.concat(ops).forEach(o => o.fechar(dur));

    // ---------- métricas ----------
    const n = lead.length;
    const soma = a => a.reduce((x, y) => x + y, 0);
    const leadMed = n ? soma(lead) / n : 0;
    const vaMed = n ? soma(va) / n : 0;
    const pce = leadMed ? 100 * vaMed / leadMed : 0;
    let area = 0;
    for (let i = 0; i < wip.length; i++) {
      const t2 = i + 1 < wip.length ? wip[i + 1][0] : dur;
      area += wip[i][1] * (t2 - wip[i][0]);
    }
    const wipMed = area / dur;

    const estOut = ests.map(e => {
      const pc = e.pct(dur);
      const ocup = (pc['trabalhando'] || 0) + (pc['aguardando operador'] || 0);
      return {
        id: e.id, nome: e.nome, tc: e.tc, tcRetorno: e.tcRetorno, pct: pc, ocupacao: r1(ocup),
        fila_max: e.filaMax, processadas: e.processadas,
        espera_media: e.esperas.length ? r2(soma(e.esperas) / e.esperas.length) : 0,
        hist: e.hist, fila_hist: e.filaHist,
      };
    });
    const opOut = ops.map(o => ({
      nome: o.nome, pct: o.pct(dur), distancia: r1(o.distancia), segs: o.segs, hist: o.hist,
    }));

    // ---------- diagnóstico lean ----------
    const diag = [];
    const g = estOut.reduce((a, b) => b.ocupacao > a.ocupacao ? b : a);
    diag.push(`Gargalo: ${g.nome} (${g.ocupacao}% do tempo ocupada).`);
    const tcMax = Math.max(...estOut.map(e => e.tc));
    if (tcMax > takt)
      diag.push(`Ciclo mais lento (${tcMax} min) é maior que o takt (${takt} min): a fila cresce sem parar. ` +
                'Reduza o ciclo, duplique a estação ou balanceie a linha.');
    opOut.forEach(o => {
      const trab = o.pct['trabalhando'] || 0, anda = o.pct['andando'] || 0, ocup = trab + anda;
      if (anda > 15)
        diag.push(`${o.nome} gasta ${anda}% do tempo andando (${o.distancia} m): desperdício de movimentação, aproxime as estações.`);
      if (ocup > 85) diag.push(`${o.nome} está saturado (${r1(ocup)}%): avalie mais um operador.`);
      else if (ocup < 40 && opOut.length > 1) diag.push(`${o.nome} está ocioso (${r1(100 - ocup)}%): avalie reduzir operadores.`);
    });
    if (n && pce < 25)
      diag.push(`Só ${r1(pce)}% do lead time é valor agregado; o resto é espera. Foque em reduzir filas e WIP.`);
    if (wip[wip.length - 1][1] > 2 * Math.max(wipMed, 1))
      diag.push('O WIP está crescendo no fim da simulação: o sistema não está estável.');

    const passo = Math.max(1, Math.floor(wip.length / 2000));
    return {
      duracao: dur, takt,
      resumo: {concluidas: n, throughput_h: r1(60 * n / dur), lead_time: r2(leadMed),
               wip_medio: r2(wipMed), pce: r1(pce), va_medio: r2(vaMed)},
      estacoes: estOut, operadores: opOut,
      pontos: pontos.map(q => ({nome: q.nome, x: q.x, z: q.z, de: q.de, para: q.para, passagens: q.passagens})),
      flows: Array.from(flows.values()),
      wip: wip.filter((_, i) => i % passo === 0),
      diagnostico: diag,
    };
  }

  const api = {simular, validar, MAX_PECAS};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SimLean = api;
})(typeof window !== 'undefined' ? window : globalThis);
