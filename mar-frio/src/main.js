/** main.js — cena, laço de simulação e interface. */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Ocean } from './oceanModel.js';
import { Ship } from './shipModel.js';
import { createSky, createMountains, createWater, createSnow, Spray, SUN, HORIZON, FOG_DENSITY } from './environment.js';
import { createShip, rimY } from './shipMesh.js';
import { HullContact, ShipMirror } from './contact.js';
import { analyticCp, analyticWake, parseDataset, interp, rmse, MAX_FILE_BYTES } from './cfdData.js';
import { compareChart, History, fmt } from './charts.js';

const $ = (id) => document.getElementById(id);
const DEFAULTS = { U10: 20, fetchKm: 150, auto: true, dirDeg: 150, count: 8 };
const DEFAULT_SPEED = 12;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const mobile = matchMedia('(max-width: 760px)');
const lowPower = matchMedia('(pointer: coarse)').matches || (navigator.hardwareConcurrency || 8) <= 4;

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas: $('cena'), antialias: true, powerPreference: 'high-performance' });
} catch (err) {
  console.error(err);
  window.mostrarFallback('Este navegador ou dispositivo não oferece WebGL 2. Ative a aceleração gráfica ou tente outro navegador.');
}
if (renderer) start();

function start() {
  // ---------- Cena ----------
  const maxDpr = Math.min(window.devicePixelRatio || 1, lowPower ? 1.5 : 1.75);
  let dpr = maxDpr;
  renderer.setPixelRatio(dpr);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.95;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(HORIZON.clone(), FOG_DENSITY);
  const camera = new THREE.PerspectiveCamera(42, 1, 1, 16000);

  const sky = createSky();
  const mountains = createMountains(lowPower);
  scene.add(sky, mountains);

  // Captura única de céu + montanhas para os reflexos da água e a luz ambiente do navio
  const cubeRT = new THREE.WebGLCubeRenderTarget(lowPower ? 256 : 512, {
    type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter,
  });
  const cubeCam = new THREE.CubeCamera(1, 16000, cubeRT);
  cubeCam.position.set(0, 14, 0);
  // Mar escuro provisório: sem ele, a parte de baixo do navio receberia luz de céu.
  const floor = new THREE.Mesh(new THREE.CircleGeometry(9000, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#2b4a54', fog: false }));
  scene.add(floor);
  cubeCam.update(renderer, scene);
  scene.remove(floor); floor.geometry.dispose(); floor.material.dispose();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromCubemap(cubeRT.texture).texture;
  scene.environmentIntensity = 1.35;
  pmrem.dispose();

  const ocean = new Ocean(DEFAULTS);
  const ship = new Ship();
  const water = createWater(ocean, cubeRT.texture, lowPower);
  const U = water.material.uniforms;
  const contact = new HullContact(), mirror = new ShipMirror(lowPower);
  U.uContact.value = contact.texture;
  U.uMirror.value = mirror.target.texture;
  U.uMirrorVP.value = mirror.matrix;
  const shipView = createShip({ lowPower, contact: contact.texture });
  const snow = createSnow(lowPower ? 700 : 1600);
  const spray = new Spray(lowPower ? 350 : 700);
  scene.add(water, shipView.group, snow, spray.points);

  const sun = new THREE.DirectionalLight('#ffd0a6', 3.2);
  sun.position.copy(SUN).multiplyScalar(140);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -58, right: 58, top: 45, bottom: -45, near: 20, far: 280 });
  sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.12;
  scene.add(sun);

  // ---------- Câmera ----------
  const controls = new OrbitControls(camera, renderer.domElement);
  Object.assign(controls, {
    enableDamping: true, dampingFactor: 0.06, enablePan: false,
    minDistance: 28, maxDistance: 420, maxPolarAngle: Math.PI * 0.497,
  });
  controls.listenToKeyEvents(renderer.domElement);
  const VIEWS = {
    geral: [[96, 22, 98], [6, 6, 0]],
    proa: [[104, 7, 25], [18, 7, 0]],
    traves: [[-4, 10, 132], [0, 8, 0]],
    passadico: [[-14.8, 18.5, 1.5], [34, 8.5, 0]],
    esteira: [[-118, 74, 48], [-26, 0, 0]],
  };
  let tween = null, lift = 0;
  function setView(name, instant) {
    let [p, t] = VIEWS[name].map((v) => new THREE.Vector3(...v));
    // Em telas estreitas, recua para o navio caber na largura.
    const k = Math.min(Math.max(1.35 / camera.aspect, 1), 2.1);
    p = t.clone().add(p.sub(t).multiplyScalar(k));
    if (instant || reducedMotion) { camera.position.copy(p); controls.target.copy(t); tween = null; return; }
    tween = { t: 0, p0: camera.position.clone(), t0: controls.target.clone(), p1: p, t1: t };
  }
  controls.addEventListener('start', () => { tween = null; });
  $('cameras').addEventListener('click', (e) => { if (e.target.dataset.cam) setView(e.target.dataset.cam); });

  function updateCamera(dt) {
    camera.position.y -= lift; // desfaz a correção anterior para ela não se acumular
    lift = 0;
    if (tween) {
      tween.t = Math.min(tween.t + dt / 1.4, 1);
      const k = tween.t * tween.t * (3 - 2 * tween.t);
      // Interpola em coordenadas esféricas em torno do alvo, para não atravessar o navio.
      const sph = (p, t) => new THREE.Spherical().setFromVector3(p.clone().sub(t));
      const a = sph(tween.p0, tween.t0), b = sph(tween.p1, tween.t1);
      const dth = Math.atan2(Math.sin(b.theta - a.theta), Math.cos(b.theta - a.theta));
      controls.target.lerpVectors(tween.t0, tween.t1, k);
      camera.position.setFromSpherical(new THREE.Spherical(
        a.radius + (b.radius - a.radius) * k, a.phi + (b.phi - a.phi) * k, a.theta + dth * k,
      )).add(controls.target);
      if (tween.t >= 1) tween = null;
    }
    controls.update();
    // Anti-submersão: a câmera fica sempre acima da superfície local.
    const c = camera.position;
    let top = -Infinity;
    for (const [dx, dz] of [[0, 0], [2.5, 0], [-2.5, 0], [0, 2.5], [0, -2.5]]) {
      top = Math.max(top, ocean.sample(c.x + dx, c.z + dz).eta);
    }
    lift = Math.max(0, top + 1.6 - c.y);
    c.y += lift;
  }

  // ---------- Velocidade orbital: setas ----------
  const ARROWS = 19, STEP = 11;
  const arrowPos = new Float32Array(ARROWS * ARROWS * 18);
  const arrowGeo = new THREE.BufferGeometry();
  arrowGeo.setAttribute('position', new THREE.BufferAttribute(arrowPos, 3));
  const arrows = new THREE.LineSegments(arrowGeo, new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85, toneMapped: false }));
  arrows.frustumCulled = false; arrows.visible = false;
  scene.add(arrows);
  const vA = new THREE.Vector3(), vB = new THREE.Vector3(), vC = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  function updateArrows() {
    let o = 0;
    for (let i = 0; i < ARROWS; i++) for (let j = 0; j < ARROWS; j++) {
      const x = (i - (ARROWS - 1) / 2) * STEP, z = (j - (ARROWS - 1) / 2) * STEP;
      if (Math.abs(z) < 10 && Math.abs(x) < 50) { arrowPos.fill(0, o, o + 18); o += 18; continue; }
      const s = ocean.evaluate(x, z);
      vA.set(s.X, s.eta + 0.5, s.Z);
      vC.set(s.u, s.v, s.w).multiplyScalar(3.4);
      vB.copy(vA).add(vC);
      const len = vC.length();
      const side = vC.clone().cross(up).normalize().multiplyScalar(len * 0.13);
      const back = vB.clone().addScaledVector(vC, -0.28);
      arrowPos.set([...vA, ...vB, ...vB, ...back.clone().add(side), ...vB, ...back.sub(side)], o);
      o += 18;
    }
    arrowGeo.attributes.position.needsUpdate = true;
  }

  // ---------- Modos científicos ----------
  const SEQ = ['#12303b', '#3f94a6', '#d2f4f6'];
  const MODES = {
    1: { title: 'Elevação da superfície η (m)', ramp: ['#4ba3f2', '#39444a', '#f0854f'], range: (p) => [-0.8 * p.Hs, 0.8 * p.Hs], d: 1 },
    2: { title: 'Inclinação local |∇η|', ramp: SEQ, range: () => [0, Math.max(0.05, Math.round(3.2 * steepRms * 20) / 20)], d: 2 },
    3: { title: 'Velocidade orbital na superfície (m/s)', ramp: SEQ, range: (p) => [0, Math.max(0.2, Math.round(((1.7 * Math.PI * p.Hs) / p.Tp) * 5) / 5)], d: 1 },
  };
  let mode = 0, steepRms = 0;
  function applyMode() {
    U.uMode.value = mode;
    arrows.visible = mode === 3;
    snow.visible = mode === 0;
    document.querySelectorAll('[data-modo]').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.modo === mode)));
    const m = MODES[mode];
    $('legenda').hidden = !m;
    if (!m) return;
    steepRms = Math.sqrt(ocean.target.reduce((s, c) => s + (c.k * c.a) ** 2 / 2, 0));
    const [a, b] = m.range(ocean.params);
    U.uRange.value.set(a, b);
    m.ramp.forEach((c, i) => U.uRamp.value[i].set(c));
    $('leg-titulo').textContent = m.title;
    $('leg-min').textContent = fmt(a, m.d);
    $('leg-max').textContent = fmt(b, m.d);
    $('leg-rampa').style.background = `linear-gradient(90deg, ${m.ramp.join(',')})`;
  }
  $('modos').addEventListener('click', (e) => {
    if (e.target.dataset.modo) { mode = +e.target.dataset.modo; applyMode(); }
  });

  // ---------- Controles do mar ----------
  const seaName = (d) => {
    const a = d > 180 ? 360 - d : d;
    if (a <= 20) return 'popa';
    if (a < 70) return 'alheta';
    if (a <= 110) return 'través';
    return a < 160 ? 'bochecha' : 'proa';
  };
  const SLIDERS = {
    U10: (v) => `${fmt(v, 1)} m/s`, fetchKm: (v) => `${fmt(v, 0)} km`,
    Hs: (v) => `${fmt(v, 1)} m`, Tp: (v) => `${fmt(v, 1)} s`,
    dirDeg: (v) => `${fmt(v, 0)}° ${seaName(v)}`, count: (v) => String(v), speed: (v) => `${fmt(v, 1)} nós`,
  };
  function syncInputs() {
    const p = ocean.params;
    for (const id in SLIDERS) {
      const v = id === 'speed' ? ship.orderKnots : p[id];
      $(id).value = v;
      const text = SLIDERS[id](v);
      $(id).previousElementSibling.textContent = text;
      $(id).setAttribute('aria-valuetext', text);
    }
    $('auto').checked = p.auto;
    // Hs acima de ~7% do comprimento de onda de pico: ondas reais já teriam quebrado.
    const steep = p.Hs / (1.56 * p.Tp * p.Tp);
    $('aviso-mar').hidden = steep <= 0.07;
    $('aviso-mar').textContent = `Mar íngreme demais (Hs/λp = ${fmt(steep, 2)}). Ondas reais quebrariam antes. Aumente Tp ou reduza Hs.`;
    applyMode();
  }
  for (const id in SLIDERS) {
    $(id).addEventListener('input', () => {
      const v = +$(id).value;
      if (id === 'speed') ship.orderKnots = v;
      else if (id === 'Hs' || id === 'Tp') ocean.setParams({ auto: false, [id]: v });
      else ocean.setParams({ [id]: v });
      syncInputs();
    });
  }
  $('auto').addEventListener('change', () => { ocean.setParams({ auto: $('auto').checked }); syncInputs(); });
  $('restaurar').addEventListener('click', () => {
    ship.orderKnots = DEFAULT_SPEED; ocean.setParams(DEFAULTS); syncInputs();
  });

  // Painéis: recolhíveis; no celular só um aberto por vez
  const tops = [...document.querySelectorAll('.painel-topo')];
  const setOpen = (b, open) => b.setAttribute('aria-expanded', String(open));
  tops.forEach((b) => b.addEventListener('click', () => {
    const open = b.getAttribute('aria-expanded') !== 'true';
    if (mobile.matches && open) tops.forEach((o) => setOpen(o, false));
    setOpen(b, open);
  }));
  const layoutPanels = () => tops.forEach((b) => setOpen(b, !mobile.matches));
  mobile.addEventListener('change', layoutPanels);
  layoutPanels();

  // ---------- Instrumentos ----------
  const css = getComputedStyle(document.documentElement);
  const history = new History($('historico'), ['--laranja', '--azul'].map((v) => css.getPropertyValue(v).trim()));
  const probeRows = ship.probes.map((p) => {
    const row = document.createElement('div');
    const dt = document.createElement('dt'), bar = document.createElement('span'), dd = document.createElement('dd');
    dt.textContent = p.id[0].toUpperCase() + p.id.slice(1);
    bar.className = 'nivel';
    row.append(dt, bar, dd); $('sondas').append(row);
    return { bar, dd };
  });
  const DEG = 180 / Math.PI;
  function updateInstruments() {
    const pitch = ship.pitch * DEG, roll = ship.roll * DEG;
    $('m-pitch').textContent = `${fmt(pitch, 1)}°`;
    $('m-roll').textContent = `${fmt(roll, 1)}°`;
    $('m-v').textContent = `${fmt(ship.knots, 1)} nós`;
    $('m-fr').textContent = fmt(ship.froude, 3);
    $('m-heave').textContent = `${fmt(ship.heave, 2)} m`;
    const te = ocean.encounterPeriod(ship.V);
    $('m-te').textContent = te < 100 ? `${fmt(te, 1)} s` : '> 100 s';
    ship.probes.forEach((p, i) => {
      probeRows[i].bar.style.setProperty('--v', Math.max(-1, Math.min(1, p.rel / 2)).toFixed(3));
      probeRows[i].dd.textContent = `${fmt(p.force / 1e6, 1)} MN`;
    });
    history.draw();
  }

  // ---------- Comparação com CFD ----------
  let dataset = null;
  const cpColor = (cp) => { // divergente: sucção azul, neutro cinza, pressão laranja
    const [a, b, t] = cp < 0 ? ['#4ba3f2', '#c3ccd0', 1 + Math.max(cp / 0.3, -1)] : ['#c3ccd0', '#e0531f', Math.min(cp / 0.5, 1)];
    return new THREE.Color(a).lerp(new THREE.Color(b), t);
  };
  function paintHull() {
    const v = document.querySelector('[name=pintar]:checked').value;
    shipView.setHullColor(v === 'nao' ? null
      : v === 'modelo' ? (x) => cpColor(analyticCp(x)) : (x) => cpColor(interp(dataset.pressure, x)));
  }
  document.querySelectorAll('[name=pintar]').forEach((r) => r.addEventListener('change', paintHull));

  const grid = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
  function table(caption, head, rows) {
    const t = document.createElement('table');
    t.createCaption().textContent = caption;
    const tr = t.createTHead().insertRow();
    head.forEach((h) => { const th = document.createElement('th'); th.scope = 'col'; th.textContent = h; tr.append(th); });
    const body = t.createTBody();
    rows.forEach((r) => { const row = body.insertRow(); r.forEach((c) => { row.insertCell().textContent = c; }); });
    return t;
  }
  function drawCharts() {
    const p = dataset?.pressure, w = dataset?.wake;
    const Fr = (w && dataset.froude) || Math.max(ship.froude, 0.02);
    const wakeEnd = w ? Math.min(Math.max(w.at(-1)[0], 0.5), 6) : 2.5;
    const wake = (x) => analyticWake(x, Fr);
    const mCp = grid(0, 1, 160).map((x) => [x, analyticCp(x)]);
    const mWk = grid(0, wakeEnd, 400).map((x) => [x, wake(x)]);
    $('cp-info').textContent = 'Modelo: escoamento potencial em esferoide equivalente, sem efeitos viscosos.'
      + (p ? ` Diferença RMS: ${fmt(rmse(p, analyticCp), 3)}.` : '');
    $('wake-info').textContent = `Modelo: ondas transversais de Kelvin para Fr = ${fmt(Fr, 3)}, com amplitude calibrada à mão.`
      + (w ? ` Diferença RMS: ${fmt(rmse(w, wake), 5)}.` : '');
    compareChart($('g-cp'), { model: mCp, data: p, xLabel: 'x/L (0 = proa, 1 = popa)', digits: 3, yDigits: 1 });
    compareChart($('g-wake'), { model: mWk, data: w, xLabel: 'x/L a ré do espelho de popa', digits: 5, yDigits: 3 });
    const rows = (xs, f, d, n) => xs.map((x) => [fmt(x, 2), fmt(f(x), n), ...(d ? [fmt(interp(d, x), n)] : [])]);
    const head = (s, d) => ['x/L', `${s} modelo`, ...(d ? [`${s} arquivo`] : [])];
    $('tabela').replaceChildren(
      table('Pressão', head('Cp', p), rows(grid(0, 1, 10), analyticCp, p, 3)),
      table('Esteira', head('η/L', w), rows(grid(0, wakeEnd, 10), wake, w, 5)),
    );
  }
  function setDataset(d) {
    dataset = d;
    const st = $('arq-status');
    st.className = `status${d?.synthetic ? ' sintetico' : ''}`;
    st.textContent = !d ? 'Nenhum arquivo carregado.'
      : d.synthetic ? 'Exemplo sintético, criado para demonstrar o formato. Não é resultado de CFD.'
        : `${d.title}. Fonte: ${d.source}.`;
    $('arq-limpar').hidden = !d;
    $('chave-dados').hidden = !d;
    const radio = document.querySelector('[name=pintar][value=dados]');
    radio.disabled = !d?.pressure;
    if (radio.disabled && radio.checked) document.querySelector('[name=pintar][value=nao]').checked = true;
    paintHull();
    drawCharts();
  }
  async function load(name, read) {
    try { setDataset(parseDataset(name, await read())); } catch (err) {
      $('arq-status').className = 'status erro';
      $('arq-status').textContent = `Não foi possível ler ${name}. ${err.message}`;
    }
  }
  $('arq').addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (f) {
      load(f.name, () => {
        if (f.size > MAX_FILE_BYTES) throw new Error('O limite é 2 MB.');
        return f.text();
      });
    }
    e.target.value = '';
  });
  $('arq-exemplo').addEventListener('click', () => load('exemplo-sintetico.json', async () => {
    const r = await fetch('./data/exemplo-sintetico.json');
    if (!r.ok) throw new Error('Arquivo de exemplo não encontrado.');
    return r.text();
  }));
  $('arq-limpar').addEventListener('click', () => setDataset(null));
  document.querySelector('[data-abre="dlg-cfd"]').addEventListener('click', () => (dataset ? drawCharts() : setDataset(null)));

  // ---------- Laço ----------
  function resize() {
    const w = window.innerWidth, h = window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    const scale = (h * dpr) / (2 * Math.tan((camera.fov * Math.PI) / 360));
    snow.material.uniforms.uScale.value = scale;
    spray.points.material.uniforms.uScale.value = scale;
  }
  window.addEventListener('resize', resize);

  let paused = false;
  const setPaused = (v) => { paused = v; $('pausa').textContent = v ? 'Continuar' : 'Pausar'; };
  $('pausa').addEventListener('click', () => setPaused(!paused));

  const H = 1 / 120;
  let acc = 0, bowPrev = 0;
  const wind = U.uWind.value, drift = U.uDrift.value, snowOff = snow.material.uniforms.uOffset.value;
  function simulate(dt) {
    acc += dt;
    while (acc >= H) {
      ocean.update(H, ship.V);
      ship.step(H, ocean);
      acc -= H;
    }
    const a = (ocean.params.dirDeg * Math.PI) / 180, W = ocean.params.U10;
    wind.set(Math.cos(a), Math.sin(a));
    drift.x += ship.V * dt;
    U.uTime.value += dt;
    snowOff.x += (wind.x * W * 0.6 - ship.V) * dt;
    snowOff.z += wind.y * W * 0.6 * dt;
    snowOff.y -= 1.6 * dt;

    shipView.update(dt);
    const g = shipView.group;
    g.position.y = ship.heave;
    g.rotation.set(ship.roll, 0, ship.pitch);
    g.updateMatrixWorld();
    contact.update(dt, ocean, ship);
    U.uShipInv.value.copy(g.matrixWorld).invert();

    // Borrifo quando a onda sobe depressa em relação à roda de proa
    const eta = ocean.sample(45, 0).eta;
    const rel = eta - (ship.heave + 45 * ship.pitch);
    const rate = (rel - bowPrev) / Math.max(dt, 1e-3);
    bowPrev = rel;
    if (rel > -1.5 && rel < rimY(1) && rate > 1.3 && ship.V > 1) {
      spray.emit(Math.min(16, Math.ceil(rate * 2.2)), 46, eta, Math.min(3 + rate * 1.7, 11));
    }
    spray.update(dt, ship.V, wind.x * W, wind.y * W);
    history.push(dt, [ship.pitch * DEG, ship.roll * DEG]);
  }
  function syncUniforms() {
    U.uChop.value = ocean.chop; U.uFoamJ.value = ocean.foamThreshold; U.uSigmaJ.value = ocean.sigmaJ;
    U.uSpeed.value = ship.V; U.uU10.value = ocean.params.U10; U.uHs.value = ocean.params.Hs;
    U.uBow.value = contact.bow;
  }

  const notMirrored = [sky, mountains, water, snow, spray.points, arrows, ...shipView.fine];
  let tick = 0;
  let last = performance.now(), slow = 0, uiClock = 1;
  function frame(now) {
    const raw = (now - last) / 1000; last = now;
    const dt = Math.min(raw, 0.1);
    if (!paused && dt > 0) simulate(dt);
    syncUniforms();
    updateCamera(dt);
    sky.position.copy(camera.position);
    if (arrows.visible) updateArrows();
    // Espelho em quadros alternados: a imagem é reprojetada, e o atraso não se percebe.
    const mirrored = mode === 0 && (tick++ % 2 === 0);
    if (mirrored) mirror.render(renderer, scene, camera, notMirrored);
    renderer.shadowMap.autoUpdate = !mirrored; // o espelho já atualizou as sombras deste quadro
    renderer.render(scene, camera);
    renderer.shadowMap.autoUpdate = true;
    uiClock += dt;
    if (uiClock > 0.125) { updateInstruments(); uiClock = 0; }
    // Resolução adaptativa: reduz se ficar abaixo de ~36 fps por um tempo
    if (raw < 0.5) slow = raw > 0.028 ? slow + 1 : Math.max(0, slow - 2);
    if (slow > 70 && dpr > 0.8) { dpr = Math.max(0.75, dpr - 0.25); renderer.setPixelRatio(dpr); resize(); slow = 0; }
  }

  resize();
  setView('geral', true);
  syncInputs();
  ship.V = 11 * 0.514444;
  for (let i = 0; i < 20 * 30; i++) simulate(1 / 30); // estado inicial já em regime
  if (reducedMotion) setPaused(true);
  renderer.setAnimationLoop(frame);

  renderer.domElement.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    renderer.setAnimationLoop(null);
    window.mostrarFallback('A placa de vídeo interrompeu a cena. Recarregue a página para tentar de novo.');
  });

  if (new URLSearchParams(location.search).has('debug')) window.sim = { ocean, ship, camera, controls, renderer, setView, simulate, frame, water, contact, mirror, get dpr() { return dpr; } };
}
