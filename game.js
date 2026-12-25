const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');

const levelBadge = document.getElementById('level-badge');
const dawnFill = document.getElementById('dawn-fill');
const timerText = document.getElementById('timer-text');
const bearingsText = document.getElementById('bearings-text');
const scoreText = document.getElementById('score-text');
const grainText = document.getElementById('grain-text');
const flowText = document.getElementById('flow-text');
const hopperText = document.getElementById('hopper-text');

const overlay = document.getElementById('overlay');
const overlayTitle = document.getElementById('overlay-title');
const overlaySubtitle = document.getElementById('overlay-subtitle');
const overlayBody = document.getElementById('overlay-body');
const startBtn = document.getElementById('start-btn');

const LEVELS = [
  {
    id: 1,
    name: 'LEVEL 1: HARVEST NIGHT',
    duration: 90,
    wind: 0,
    driftSpeed: 0,
    chaffRate: 0,
    augersActive: false,
    bearingToleranceAngle: 0.14,
    bearingToleranceDist: 28,
    bearings: [
      { angle: -0.75, dist: 210, label: 'SPICA-I' },
      { angle: 0.1, dist: 280, label: 'ALTAIR-II' },
      { angle: 0.82, dist: 195, label: 'VEGA-III' }
    ]
  },
  {
    id: 2,
    name: 'LEVEL 2: EQUINOX SQUALL',
    duration: 75,
    wind: 38,
    driftSpeed: 0.22,
    chaffRate: 0.018,
    augersActive: true,
    bearingToleranceAngle: 0.12,
    bearingToleranceDist: 24,
    bearings: [
      { angle: -0.9, dist: 245, label: 'ARCTURUS-I' },
      { angle: 0.0, dist: 310, label: 'POLARIS-II' },
      { angle: 0.88, dist: 230, label: 'DENEB-III' }
    ]
  }
];

const SILO_X = canvas.width / 2;
const SILO_Y = canvas.height - 64;

const keys = {};
let state = 'MENU'; // MENU, PLAYING, LEVEL_CLEAR, GAME_OVER, VICTORY
let currentLevelIdx = 0;
let score = 0;
let grainSupply = 100;
let grainThroughput = 12;
let chuteBalance = 0.5; // 0 = all West, 0.5 = balanced, 1 = all East
let augerClog = { west: 0, east: 0 }; // 0..1, >= 1 means blocked
let pathwayPhase = 0;
let timeLeft = 90;
let lastTime = 0;

let astrolabe = {
  angle: 0,       // radians, -1.25 to +1.25 (0 is straight up)
  elevation: 220, // distance from silo pivot
  pulseTimer: 0
};

let bearings = [];
let motes = [];
let chaffs = [];
let particles = [];
let bgStars = [];
let beamFlash = null;
let triangulationToast = null;

// Web Audio API Arcade Synth & SFX
let audioCtx = null;
let musicInterval = null;
const MUSIC_NOTES = [220, 261.63, 329.63, 392, 329.63, 261.63, 293.66, 349.23];
let musicStep = 0;

function initAudio() {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume();
  }
  if (!musicInterval) {
    musicInterval = setInterval(() => {
      if (state !== 'PLAYING' || !audioCtx) return;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = MUSIC_NOTES[musicStep % MUSIC_NOTES.length];
      gain.gain.setValueAtTime(0.035, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.24);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.25);
      musicStep++;
    }, 280);
  }
}

function playTone(freq, type, duration, vol = 0.08) {
  if (!audioCtx) return;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
  gain.gain.setValueAtTime(vol, audioCtx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
  osc.connect(gain);
  gain.connect(audioCtx.destination);
  osc.start();
  osc.stop(audioCtx.currentTime + duration);
}

function initBgStars() {
  bgStars = [];
  for (let i = 0; i < 95; i++) {
    bgStars.push({
      x: Math.random() * canvas.width,
      y: Math.random() * (canvas.height - 120),
      r: Math.random() * 1.6 + 0.4,
      twinkle: Math.random() * Math.PI * 2
    });
  }
}

function loadLevel(idx) {
  currentLevelIdx = idx;
  const lvl = LEVELS[idx];
  timeLeft = lvl.duration;
  astrolabe.angle = 0;
  astrolabe.elevation = 220;
  astrolabe.pulseTimer = 0;
  motes = [];
  chaffs = [];
  particles = [];
  beamFlash = null;
  grainSupply = 100;
  grainThroughput = 12;
  chuteBalance = 0.5;
  augerClog = { west: 0, east: 0 };

  bearings = lvl.bearings.map((b, i) => ({
    ...b,
    baseAngle: b.angle,
    locked: false,
    phase: i * 1.7
  }));

  levelBadge.textContent = lvl.name;
  updateHud();
}

function updateHud() {
  const lvl = LEVELS[currentLevelIdx];
  const elapsed = lvl.duration - timeLeft;
  const pct = Math.min(100, Math.max(0, (elapsed / lvl.duration) * 100));
  dawnFill.style.width = `${pct}%`;
  timerText.textContent = `${Math.ceil(timeLeft)}s`;

  const lockedCount = bearings.filter(b => b.locked).length;
  bearingsText.textContent = `${lockedCount} / ${bearings.length}`;
  scoreText.textContent = `${score}`;
  grainText.textContent = `${Math.round(grainSupply)}%`;
  flowText.textContent = `${grainThroughput}/s`;
  if (!lvl.augersActive) {
    hopperText.textContent = 'STANDBY';
    hopperText.style.color = '#70a1ff';
  } else if (augerClog.west >= 1 || augerClog.east >= 1) {
    hopperText.textContent = 'BLOCKED';
    hopperText.style.color = '#ff4757';
  } else if (augerClog.west >= 0.55 || augerClog.east >= 0.55) {
    hopperText.textContent = 'WARN';
    hopperText.style.color = '#ff9f43';
  } else {
    hopperText.textContent = 'CLEAR';
    hopperText.style.color = '#7bed9f';
  }
}

function showOverlay(title, subtitle, bodyHtml, btnText) {
  overlayTitle.textContent = title;
  overlaySubtitle.textContent = subtitle;
  overlayBody.innerHTML = bodyHtml;
  startBtn.textContent = btnText;
  overlay.classList.remove('hidden');
}

function hideOverlay() {
  overlay.classList.add('hidden');
}

function spawnParticles(x, y, color, count = 14) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = Math.random() * 120 + 40;
    particles.push({
      x,
      y,
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp,
      life: 0.6 + Math.random() * 0.3,
      maxLife: 0.9,
      color
    });
  }
}

function circlesCollide(x1, y1, r1, x2, y2, r2) {
  return Math.hypot(x1 - x2, y1 - y2) < r1 + r2;
}

function getReticlePos(angle, dist) {
  return {
    x: SILO_X + Math.sin(angle) * dist,
    y: SILO_Y - Math.cos(angle) * dist
  };
}

function tryTriangulate() {
  if (state !== 'PLAYING') return;
  const lvl = LEVELS[currentLevelIdx];
  astrolabe.pulseTimer = 0.25;

  const ret = getReticlePos(astrolabe.angle, astrolabe.elevation);
  let hit = false;

  for (const b of bearings) {
    if (b.locked) continue;
    const angleDiff = Math.abs(astrolabe.angle - b.angle);
    const distDiff = Math.abs(astrolabe.elevation - b.dist);
    if (angleDiff <= lvl.bearingToleranceAngle && distDiff <= lvl.bearingToleranceDist) {
      b.locked = true;
      hit = true;
      const pos = getReticlePos(b.angle, b.dist);
      const pts = 250 + Math.floor(timeLeft * 5);
      score += pts;
      beamFlash = { x1: SILO_X, y1: SILO_Y, x2: pos.x, y2: pos.y, life: 0.45, color: '#ffd166' };
      triangulationToast = { text: `TRIANGULATED ${b.label} +${pts}`, life: 1.6 };
      spawnParticles(pos.x, pos.y, '#ffd166', 24);
      playTone(523.25, 'sine', 0.14, 0.1);
      setTimeout(() => playTone(659.25, 'sine', 0.18, 0.1), 80);
      break;
    }
  }

  if (!hit) {
    beamFlash = { x1: SILO_X, y1: SILO_Y, x2: ret.x, y2: ret.y, life: 0.2, color: '#70a1ff' };
  }

  if (bearings.every(b => b.locked)) {
    if (currentLevelIdx < LEVELS.length - 1) {
      state = 'LEVEL_CLEAR';
      showOverlay(
        'SECTOR TRIANGULATED!',
        'HARVEST NIGHT COMPLETE',
        `<p>All 3 star bearings locked before dawn!</p><p>Current Score: <strong>${score}</strong></p><p>Next up: <strong>Level 2 — Equinox Squall</strong> (drifting stars &amp; crosswinds).</p>`,
        'NEXT LEVEL'
      );
    } else {
      state = 'VICTORY';
      showOverlay(
        'DAWN MASTERED!',
        'ALL STAR BEARINGS TRIANGULATED',
        `<p>You guided the Granary Astrolabe through both nights!</p><p>Final Score: <strong>${score}</strong></p>`,
        'PLAY AGAIN'
      );
    }
  }
  updateHud();
}

function update(dt) {
  if (state !== 'PLAYING') return;

  const lvl = LEVELS[currentLevelIdx];
  timeLeft -= dt;
  if (timeLeft <= 0) {
    timeLeft = 0;
    state = 'GAME_OVER';
    updateHud();
    showOverlay(
      'DAWN BROKE',
      'TRIANGULATION INCOMPLETE',
      `<p>The sun rose before all star bearings were locked.</p><p>Final Score: <strong>${score}</strong></p>`,
      'TRY AGAIN'
    );
    return;
  }

  // Controls
  const rotSpeed = 1.65;
  const elevSpeed = 190;
  if (keys['ArrowLeft'] || keys['KeyA']) astrolabe.angle -= rotSpeed * dt;
  if (keys['ArrowRight'] || keys['KeyD']) astrolabe.angle += rotSpeed * dt;
  if (keys['ArrowUp'] || keys['KeyW']) astrolabe.elevation += elevSpeed * dt;
  if (keys['ArrowDown'] || keys['KeyS']) astrolabe.elevation -= elevSpeed * dt;
  if (keys['KeyQ'] || keys['BracketLeft']) chuteBalance = Math.max(0.1, chuteBalance - 0.65 * dt);
  if (keys['KeyE'] || keys['BracketRight']) chuteBalance = Math.min(0.9, chuteBalance + 0.65 * dt);

  astrolabe.angle = Math.max(-1.25, Math.min(1.25, astrolabe.angle));
  astrolabe.elevation = Math.max(110, Math.min(390, astrolabe.elevation));

  if (astrolabe.pulseTimer > 0) astrolabe.pulseTimer -= dt;
  pathwayPhase = (pathwayPhase + dt * (grainThroughput * 0.04)) % 1;

  // Auger hopper blockage detection (active in Level 2+)
  if (lvl.augersActive) {
    if (chuteBalance < 0.28) {
      augerClog.west = Math.min(1, augerClog.west + 0.22 * dt);
    } else {
      augerClog.west = Math.max(0, augerClog.west - 0.3 * dt);
    }
    if (chuteBalance > 0.72) {
      augerClog.east = Math.min(1, augerClog.east + 0.22 * dt);
    } else {
      augerClog.east = Math.max(0, augerClog.east - 0.3 * dt);
    }
    if (augerClog.west >= 1 || augerClog.east >= 1) {
      if (Math.random() < 0.08) {
        const bx = augerClog.west >= 1 ? SILO_X - 108 : SILO_X + 108;
        spawnParticles(bx, SILO_Y + 28, '#ff4757', 4);
        playTone(140, 'sawtooth', 0.12, 0.06);
        if (!triangulationToast) {
          triangulationToast = { text: 'HOPPER BLOCKED! REBALANCE [Q/E]', life: 1.0 };
        }
      }
      grainSupply = Math.max(10, grainSupply - 3.5 * dt);
    }
  }
  if (beamFlash) {
    beamFlash.life -= dt;
    if (beamFlash.life <= 0) beamFlash = null;
  }
  if (triangulationToast) {
    triangulationToast.life -= dt;
    if (triangulationToast.life <= 0) triangulationToast = null;
  }

  // Drift bearings in Level 2
  if (lvl.driftSpeed > 0) {
    for (const b of bearings) {
      if (!b.locked) {
        b.phase += dt * 0.9;
        b.angle = b.baseAngle + Math.sin(b.phase) * lvl.driftSpeed;
      }
    }
  }

  // Spawn star-grain motes
  if (Math.random() < 0.032) {
    motes.push({
      x: 80 + Math.random() * (canvas.width - 160),
      y: -10,
      vy: 75 + Math.random() * 55,
      r: 5
    });
  }

  // Spawn chaff in Level 2
  if (lvl.chaffRate > 0 && Math.random() < lvl.chaffRate) {
    chaffs.push({
      x: 60 + Math.random() * (canvas.width - 120),
      y: -12,
      vy: 95 + Math.random() * 50,
      r: 8
    });
  }

  const chuteTip = getReticlePos(astrolabe.angle, 72);

  // Update motes & clamp to playable bounds
  for (let i = motes.length - 1; i >= 0; i--) {
    const m = motes[i];
    m.x = Math.max(20, Math.min(canvas.width - 20, m.x + lvl.wind * dt));
    m.y += m.vy * dt;

    // Grain vs Chaff obstacle collision
    let destroyed = false;
    for (let j = chaffs.length - 1; j >= 0; j--) {
      const c = chaffs[j];
      if (circlesCollide(m.x, m.y, m.r, c.x, c.y, c.r)) {
        spawnParticles(m.x, m.y, '#ff9f43', 8);
        motes.splice(i, 1);
        destroyed = true;
        break;
      }
    }
    if (destroyed) continue;

    if (circlesCollide(m.x, m.y, m.r, chuteTip.x, chuteTip.y, 24)) {
      score += 50;
      grainSupply = Math.min(100, grainSupply + 4);
      grainThroughput = Math.min(36, grainThroughput + 2);
      spawnParticles(m.x, m.y, '#7bed9f', 10);
      playTone(740, 'sine', 0.08, 0.06);
      motes.splice(i, 1);
      continue;
    }
    if (m.y > canvas.height + 20) motes.splice(i, 1);
  }

  // Update chaff
  for (let i = chaffs.length - 1; i >= 0; i--) {
    const c = chaffs[i];
    c.x += lvl.wind * 1.2 * dt;
    c.y += c.vy * dt;

    const dx = c.x - chuteTip.x;
    const dy = c.y - chuteTip.y;
    if (Math.hypot(dx, dy) < 26) {
      score = Math.max(0, score - 40);
      grainSupply = Math.max(10, grainSupply - 6);
      grainThroughput = Math.max(6, grainThroughput - 2);
      spawnParticles(c.x, c.y, '#ff4757', 12);
      chaffs.splice(i, 1);
      continue;
    }
    if (c.y > canvas.height + 20) chaffs.splice(i, 1);
  }

  // Update particles
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.life -= dt;
    if (p.life <= 0) particles.splice(i, 1);
  }

  updateHud();
}

function drawSky() {
  const lvl = LEVELS[currentLevelIdx];
  const dawnProgress = 1 - timeLeft / lvl.duration;

  const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
  const topR = Math.floor(6 + dawnProgress * 55);
  const topG = Math.floor(10 + dawnProgress * 32);
  const topB = Math.floor(28 + dawnProgress * 34);
  const botR = Math.floor(14 + dawnProgress * 165);
  const botG = Math.floor(20 + dawnProgress * 78);
  const botB = Math.floor(48 + dawnProgress * 22);

  grad.addColorStop(0, `rgb(${topR}, ${topG}, ${topB})`);
  grad.addColorStop(0.7, `rgb(${Math.floor((topR + botR) / 2)}, ${Math.floor((topG + botG) / 2)}, ${Math.floor((topB + botB) / 2)})`);
  grad.addColorStop(1, `rgb(${botR}, ${botG}, ${botB})`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Horizon dawn glow
  if (dawnProgress > 0.15) {
    const glowAlpha = Math.min(0.65, (dawnProgress - 0.15) * 0.8);
    const sunGrad = ctx.createRadialGradient(
      canvas.width * 0.5, canvas.height - 40, 10,
      canvas.width * 0.5, canvas.height - 40, 340
    );
    sunGrad.addColorStop(0, `rgba(255, 175, 75, ${glowAlpha})`);
    sunGrad.addColorStop(1, 'rgba(255, 100, 50, 0)');
    ctx.fillStyle = sunGrad;
    ctx.fillRect(0, canvas.height - 340, canvas.width, 340);
  }

  // Crescent moon (fades as dawn approaches)
  const moonAlpha = Math.max(0.1, 1 - dawnProgress * 0.9);
  ctx.save();
  ctx.globalAlpha = moonAlpha;
  ctx.fillStyle = '#f4e8c1';
  ctx.beginPath();
  ctx.arc(130, 86, 20, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = `rgb(${topR}, ${topG}, ${topB})`;
  ctx.beginPath();
  ctx.arc(138, 82, 18, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Background stars fade as dawn approaches
  const starAlpha = Math.max(0.1, 1 - dawnProgress * 0.9);
  const now = performance.now() * 0.002;
  for (const s of bgStars) {
    const twinkle = 0.55 + 0.45 * Math.sin(now + s.twinkle);
    ctx.fillStyle = `rgba(244, 232, 193, ${starAlpha * twinkle * 0.85})`;
    ctx.beginPath();
    ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Distant terraced hills
  ctx.fillStyle = '#0d1322';
  ctx.beginPath();
  ctx.moveTo(0, canvas.height - 95);
  ctx.lineTo(180, canvas.height - 125);
  ctx.lineTo(360, canvas.height - 98);
  ctx.lineTo(560, canvas.height - 130);
  ctx.lineTo(760, canvas.height - 102);
  ctx.lineTo(canvas.width, canvas.height - 118);
  ctx.lineTo(canvas.width, canvas.height);
  ctx.lineTo(0, canvas.height);
  ctx.closePath();
  ctx.fill();

  // Level 2: Split gameplay lanes & crosswind streaks
  if (lvl.id === 2) {
    ctx.save();
    ctx.strokeStyle = 'rgba(112, 161, 255, 0.14)';
    ctx.setLineDash([8, 10]);
    ctx.beginPath();
    ctx.moveTo(SILO_X, 60);
    ctx.lineTo(SILO_X, SILO_Y - 80);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = 'rgba(112, 161, 255, 0.28)';
    ctx.font = '10px Courier New';
    ctx.textAlign = 'center';
    ctx.fillText('WEST LANE', SILO_X - 180, 32);
    ctx.fillText('EAST LANE', SILO_X + 180, 32);
    ctx.restore();
  }
}

function drawAstrolabeArcs() {
  // Rotating concentric brass altitude rings
  const ringConfigs = [
    { r: 140, speed: 0.35, dash: [14, 8] },
    { r: 220, speed: -0.25, dash: [20, 10] },
    { r: 300, speed: 0.18, dash: [26, 12] },
    { r: 380, speed: -0.12, dash: [] }
  ];

  ctx.font = '10px Courier New';
  ctx.textAlign = 'left';

  ringConfigs.forEach(cfg => {
    ctx.save();
    ctx.translate(SILO_X, SILO_Y);
    ctx.rotate(astrolabe.angle * cfg.speed);
    ctx.strokeStyle = 'rgba(201, 154, 59, 0.28)';
    ctx.lineWidth = 1.25;
    ctx.setLineDash(cfg.dash);
    ctx.beginPath();
    ctx.arc(0, 0, cfg.r, Math.PI * 1.08, Math.PI * 1.92);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = 'rgba(201, 154, 59, 0.6)';
    ctx.fillText(`${cfg.r}m`, SILO_X + cfg.r * 0.82, SILO_Y - cfg.r * 0.52);
  });
  ctx.setLineDash([]);

  // Azimuth tick marks along outer astrolabe array
  const tickAngles = [-1.05, -0.52, 0, 0.52, 1.05];
  const tickLabels = ['-60°', '-30°', '0°', '+30°', '+60°'];
  ctx.textAlign = 'center';
  tickAngles.forEach((ang, idx) => {
    const p1 = getReticlePos(ang, 374);
    const p2 = getReticlePos(ang, 386);
    ctx.strokeStyle = 'rgba(201, 154, 59, 0.45)';
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();
    const lbl = getReticlePos(ang, 398);
    ctx.fillStyle = 'rgba(244, 232, 193, 0.55)';
    ctx.fillText(tickLabels[idx], lbl.x, lbl.y);
  });

  // Elevation ring matching player's current elevation
  ctx.strokeStyle = 'rgba(112, 161, 255, 0.42)';
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  ctx.arc(SILO_X, SILO_Y, astrolabe.elevation, Math.PI * 1.1, Math.PI * 1.9);
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawBearings() {
  const lvl = LEVELS[currentLevelIdx];
  const lockedPositions = [];

  for (const b of bearings) {
    const pos = getReticlePos(b.angle, b.dist);
    if (b.locked) lockedPositions.push(pos);

    const aligned =
      !b.locked &&
      Math.abs(astrolabe.angle - b.angle) <= lvl.bearingToleranceAngle &&
      Math.abs(astrolabe.elevation - b.dist) <= lvl.bearingToleranceDist;

    ctx.save();
    ctx.translate(pos.x, pos.y);

    // 4-point star indicator
    const starColor = b.locked ? '#7bed9f' : aligned ? '#ffd166' : '#70a1ff';
    ctx.strokeStyle = starColor;
    ctx.fillStyle = starColor;
    ctx.lineWidth = aligned ? 2.5 : 1.5;

    ctx.beginPath();
    ctx.arc(0, 0, b.locked ? 13 : 14, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      ctx.moveTo(Math.cos(a) * 4, Math.sin(a) * 4);
      ctx.lineTo(Math.cos(a) * 10, Math.sin(a) * 10);
    }
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, 3.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = b.locked ? '#7bed9f' : '#cfd8e3';
    ctx.font = '11px Courier New';
    ctx.textAlign = 'center';
    ctx.fillText(b.locked ? `${b.label} [LOCKED]` : b.label, 0, -20);
    ctx.restore();
  }

  // Triangulation constellation lines between locked bearings and silo
  if (lockedPositions.length > 0) {
    ctx.save();
    ctx.strokeStyle = 'rgba(123, 237, 159, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 5]);
    for (let i = 0; i < lockedPositions.length; i++) {
      ctx.beginPath();
      ctx.moveTo(SILO_X, SILO_Y);
      ctx.lineTo(lockedPositions[i].x, lockedPositions[i].y);
      ctx.stroke();
      if (i > 0) {
        ctx.beginPath();
        ctx.moveTo(lockedPositions[i - 1].x, lockedPositions[i - 1].y);
        ctx.lineTo(lockedPositions[i].x, lockedPositions[i].y);
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}

function drawGrainSilo(x, y, w, h, grainFill) {
  // Silo body with cylindrical shading
  const bodyGrad = ctx.createLinearGradient(x, y, x + w, y);
  bodyGrad.addColorStop(0, '#232c43');
  bodyGrad.addColorStop(0.35, '#3b486b');
  bodyGrad.addColorStop(1, '#181f30');
  ctx.fillStyle = bodyGrad;
  ctx.fillRect(x, y, w, h);

  ctx.strokeStyle = '#5c6f9e';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x, y, w, h);

  // Corrugated horizontal ribs
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  for (let ry = y + 14; ry < y + h; ry += 14) {
    ctx.beginPath();
    ctx.moveTo(x + 2, ry);
    ctx.lineTo(x + w - 2, ry);
    ctx.stroke();
  }

  // Conical roof
  ctx.fillStyle = '#4e5d82';
  ctx.beginPath();
  ctx.moveTo(x - 4, y);
  ctx.lineTo(x + w / 2, y - 22);
  ctx.lineTo(x + w + 4, y);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#c99a3b';
  ctx.stroke();

  // Grain storage level gauge window
  const gx = x + w * 0.35;
  const gw = w * 0.3;
  const gh = h * 0.55;
  const gy = y + h * 0.25;
  ctx.fillStyle = '#090d16';
  ctx.fillRect(gx, gy, gw, gh);
  const fillH = gh * grainFill;
  ctx.fillStyle = '#ffd166';
  ctx.fillRect(gx + 1, gy + gh - fillH, gw - 2, fillH);
}

function drawSiloChute() {
  // Terraced grain elevator platforms
  ctx.fillStyle = '#141a2b';
  ctx.fillRect(0, canvas.height - 62, 270, 62);
  ctx.fillRect(canvas.width - 270, canvas.height - 62, 270, 62);

  ctx.fillStyle = '#1b2236';
  ctx.fillRect(0, canvas.height - 40, canvas.width, 40);

  // Terrace retaining lines
  ctx.strokeStyle = '#3c486b';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, canvas.height - 62);
  ctx.lineTo(270, canvas.height - 62);
  ctx.lineTo(270, canvas.height - 40);
  ctx.moveTo(canvas.width, canvas.height - 62);
  ctx.lineTo(canvas.width - 270, canvas.height - 62);
  ctx.lineTo(canvas.width - 270, canvas.height - 40);
  ctx.stroke();

  // Flanking Grain Silos & Storage Areas
  drawGrainSilo(55, canvas.height - 152, 56, 90, 0.72);
  drawGrainSilo(125, canvas.height - 134, 52, 72, 0.54);
  drawGrainSilo(canvas.width - 177, canvas.height - 134, 52, 72, 0.65);
  drawGrainSilo(canvas.width - 111, canvas.height - 152, 56, 90, 0.85);

  // Overhead grain conveyor bridge connecting silos to central elevator
  ctx.strokeStyle = '#7082a8';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(83, canvas.height - 174);
  ctx.lineTo(SILO_X - 42, SILO_Y - 12);
  ctx.moveTo(canvas.width - 83, canvas.height - 174);
  ctx.lineTo(SILO_X + 42, SILO_Y - 12);
  ctx.stroke();

  // Animated grain packets moving through silo pathways
  ctx.fillStyle = '#ffd166';
  for (let i = 0; i < 4; i++) {
    const t = (pathwayPhase + i * 0.25) % 1;
    const lx = 83 + (SILO_X - 42 - 83) * t;
    const ly = canvas.height - 174 + (SILO_Y - 12 - (canvas.height - 174)) * t;
    ctx.beginPath();
    ctx.arc(lx, ly, 3.2, 0, Math.PI * 2);
    ctx.fill();

    const rx = canvas.width - 83 + (SILO_X + 42 - (canvas.width - 83)) * t;
    const ry = canvas.height - 174 + (SILO_Y - 12 - (canvas.height - 174)) * t;
    ctx.beginPath();
    ctx.arc(rx, ry, 3.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // Central Astrolabe Silo Base
  ctx.fillStyle = '#3c486b';
  ctx.fillRect(SILO_X - 42, SILO_Y - 12, 84, 52);
  ctx.strokeStyle = '#c99a3b';
  ctx.lineWidth = 2;
  ctx.strokeRect(SILO_X - 42, SILO_Y - 12, 84, 52);

  // Left & Right Competing Output Chutes
  const isBalanced = Math.abs(chuteBalance - 0.5) <= 0.1;
  const westFlow = Math.round(grainThroughput * (1 - chuteBalance));
  const eastFlow = Math.round(grainThroughput * chuteBalance);

  ctx.fillStyle = '#25304d';
  ctx.strokeStyle = isBalanced ? '#7bed9f' : '#c99a3b';
  ctx.lineWidth = isBalanced ? 2 : 1.5;
  // Left output chute (West)
  ctx.beginPath();
  ctx.moveTo(SILO_X - 42, SILO_Y + 6);
  ctx.lineTo(SILO_X - 78, SILO_Y + 26);
  ctx.lineTo(SILO_X - 78, SILO_Y + 38);
  ctx.lineTo(SILO_X - 42, SILO_Y + 24);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Right output chute (East)
  ctx.beginPath();
  ctx.moveTo(SILO_X + 42, SILO_Y + 6);
  ctx.lineTo(SILO_X + 78, SILO_Y + 26);
  ctx.lineTo(SILO_X + 78, SILO_Y + 38);
  ctx.lineTo(SILO_X + 42, SILO_Y + 24);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Chute throughput labels & balance feedback
  ctx.font = 'bold 10px Courier New';
  ctx.fillStyle = isBalanced ? '#7bed9f' : '#ffd166';
  ctx.textAlign = 'right';
  ctx.fillText(`W: ${westFlow}/s`, SILO_X - 84, SILO_Y + 35);
  ctx.textAlign = 'left';
  ctx.fillText(`E: ${eastFlow}/s`, SILO_X + 84, SILO_Y + 35);
  if (isBalanced) {
    ctx.textAlign = 'center';
    ctx.fillText('BALANCED', SILO_X, SILO_Y + 52);
  }

  // Auger Hopper Obstacles & Clog Warnings (moving in Level 2)
  const lvl = LEVELS[currentLevelIdx];
  const augerOffset = lvl.augersActive ? Math.sin(performance.now() * 0.0025) * 26 : 0;
  const hoppers = [
    { x: SILO_X - 108 - augerOffset, y: SILO_Y + 28, clog: augerClog.west, label: 'W-AUGER' },
    { x: SILO_X + 108 + augerOffset, y: SILO_Y + 28, clog: augerClog.east, label: 'E-AUGER' }
  ];
  hoppers.forEach(h => {
    const blocked = h.clog >= 1;
    const warning = h.clog >= 0.55 && !blocked;
    ctx.fillStyle = blocked ? '#ff4757' : warning ? '#ff9f43' : '#2c3a59';
    ctx.strokeStyle = blocked ? '#ffffff' : '#c99a3b';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(h.x - 16, h.y - 10);
    ctx.lineTo(h.x + 16, h.y - 10);
    ctx.lineTo(h.x + 9, h.y + 10);
    ctx.lineTo(h.x - 9, h.y + 10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    if (blocked || warning) {
      ctx.fillStyle = blocked ? '#ff4757' : '#ff9f43';
      ctx.font = 'bold 10px Courier New';
      ctx.textAlign = 'center';
      ctx.fillText(blocked ? 'BLOCKED!' : 'CLOG WARN', h.x, h.y - 15);
    }
  });

  // Rotating Silo-Chute
  ctx.save();
  ctx.translate(SILO_X, SILO_Y);
  ctx.rotate(astrolabe.angle);

  ctx.fillStyle = '#c99a3b';
  ctx.fillRect(-10, -72, 20, 72);
  ctx.strokeStyle = '#ffd166';
  ctx.strokeRect(-10, -72, 20, 72);

  // Catcher mouth
  ctx.fillStyle = '#ffd166';
  ctx.beginPath();
  ctx.moveTo(-18, -72);
  ctx.lineTo(18, -72);
  ctx.lineTo(12, -62);
  ctx.lineTo(-12, -62);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Reticle at (angle, elevation)
  const ret = getReticlePos(astrolabe.angle, astrolabe.elevation);
  const lvl = LEVELS[currentLevelIdx];
  const isAligned = bearings.some(
    b =>
      !b.locked &&
      Math.abs(astrolabe.angle - b.angle) <= lvl.bearingToleranceAngle &&
      Math.abs(astrolabe.elevation - b.dist) <= lvl.bearingToleranceDist
  );

  ctx.strokeStyle = isAligned ? 'rgba(255, 209, 102, 0.75)' : 'rgba(255, 209, 102, 0.3)';
  ctx.lineWidth = isAligned ? 2 : 1;
  ctx.beginPath();
  ctx.moveTo(SILO_X, SILO_Y);
  ctx.lineTo(ret.x, ret.y);
  ctx.stroke();

  ctx.strokeStyle = isAligned ? '#ffd166' : astrolabe.pulseTimer > 0 ? '#ffd166' : '#70a1ff';
  ctx.lineWidth = isAligned ? 3 : 2;
  ctx.beginPath();
  ctx.arc(ret.x, ret.y, isAligned ? 20 : 16, 0, Math.PI * 2);
  ctx.stroke();

  if (isAligned) {
    ctx.fillStyle = '#ffd166';
    ctx.font = 'bold 11px Courier New';
    ctx.textAlign = 'center';
    ctx.fillText('ALIGNED - PRESS SPACE', ret.x, ret.y - 26);
  }
}

function drawEntities() {
  // Star-grain motes
  for (const m of motes) {
    ctx.fillStyle = '#7bed9f';
    ctx.beginPath();
    ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Chaff obstacles
  for (const c of chaffs) {
    ctx.fillStyle = '#ff4757';
    ctx.beginPath();
    ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Beam flash
  if (beamFlash) {
    ctx.strokeStyle = beamFlash.color;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(beamFlash.x1, beamFlash.y1);
    ctx.lineTo(beamFlash.x2, beamFlash.y2);
    ctx.stroke();
  }

  // Particles
  for (const p of particles) {
    ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
    ctx.fillStyle = p.color;
    ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
  }
  ctx.globalAlpha = 1;

  // Successful triangulation feedback toast
  if (triangulationToast) {
    ctx.save();
    ctx.globalAlpha = Math.min(1, triangulationToast.life * 1.5);
    ctx.fillStyle = '#131a2c';
    ctx.strokeStyle = '#7bed9f';
    ctx.lineWidth = 2;
    ctx.fillRect(canvas.width / 2 - 150, 22, 300, 32);
    ctx.strokeRect(canvas.width / 2 - 150, 22, 300, 32);
    ctx.fillStyle = '#7bed9f';
    ctx.font = 'bold 13px Courier New';
    ctx.textAlign = 'center';
    ctx.fillText(triangulationToast.text, canvas.width / 2, 42);
    ctx.restore();
  }
}

function render() {
  drawSky();
  drawAstrolabeArcs();
  drawBearings();
  drawEntities();
  drawSiloChute();
}

function loop(timestamp) {
  const dt = Math.min(0.05, (timestamp - lastTime) / 1000 || 0);
  lastTime = timestamp;

  update(dt);
  render();
  requestAnimationFrame(loop);
}

window.addEventListener('keydown', e => {
  keys[e.code] = true;
  if (e.code === 'Space') {
    e.preventDefault();
    tryTriangulate();
  }
  if (e.code === 'KeyR' && state !== 'MENU') {
    score = 0;
    loadLevel(0);
    state = 'PLAYING';
    hideOverlay();
  }
});

window.addEventListener('keyup', e => {
  keys[e.code] = false;
});

function aimFromMouse(clientX, clientY) {
  if (state !== 'PLAYING') return;
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  const mx = (clientX - rect.left) * scaleX;
  const my = (clientY - rect.top) * scaleY;

  const dx = mx - SILO_X;
  const dy = SILO_Y - my;
  if (dy > 10) {
    const angle = Math.atan2(dx, dy);
    const dist = Math.hypot(dx, dy);
    astrolabe.angle = Math.max(-1.25, Math.min(1.25, angle));
    astrolabe.elevation = Math.max(110, Math.min(390, dist));
  }
}

canvas.addEventListener('mousemove', e => {
  aimFromMouse(e.clientX, e.clientY);
});

canvas.addEventListener('mousedown', e => {
  if (e.button === 0 && state === 'PLAYING') {
    aimFromMouse(e.clientX, e.clientY);
    tryTriangulate();
  }
});

canvas.addEventListener('wheel', e => {
  if (state !== 'PLAYING') return;
  e.preventDefault();
  astrolabe.elevation = Math.max(110, Math.min(390, astrolabe.elevation - Math.sign(e.deltaY) * 18));
}, { passive: false });

startBtn.addEventListener('click', () => {
  initAudio();
  if (state === 'MENU' || state === 'GAME_OVER' || state === 'VICTORY') {
    score = 0;
    loadLevel(0);
    state = 'PLAYING';
    hideOverlay();
  } else if (state === 'LEVEL_CLEAR') {
    loadLevel(currentLevelIdx + 1);
    state = 'PLAYING';
    hideOverlay();
  }
});

initBgStars();
loadLevel(0);
requestAnimationFrame(loop);
