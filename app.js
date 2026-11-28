(() => {
  'use strict';

  const ROWS = 6;
  const COLS = 7;
  const SIZE = ROWS * COLS;
  const WEAPONS = ['rock', 'scissors', 'paper'];
  const BEATS = { rock: 'scissors', scissors: 'paper', paper: 'rock' };
  const ROLES = {
    flag: { label: 'Флаг', icon: '🚩' },
    trap: { label: 'Ловушка', icon: '🕳️' },
    rock: { label: 'Камень', icon: '✊' },
    scissors: { label: 'Ножницы', icon: '✌️' },
    paper: { label: 'Бумага', icon: '✋' }
  };
  const ROLE_LIMITS = { flag: 1, trap: 1, rock: 4, scissors: 4, paper: 4 };
  const DIRS = [
    { dr: -1, dc: 0 }, { dr: 1, dc: 0 },
    { dr: 0, dc: -1 }, { dr: 0, dc: 1 }
  ];
  const STATS_KEY = 'ninjaRpsStats_v1';
  const SOUND_KEY = 'ninjaRpsSound_v1';

  const el = {
    board: document.getElementById('board'),
    clash: document.getElementById('clashOverlay'),
    phaseChip: document.getElementById('phaseChip'),
    turnChip: document.getElementById('turnChip'),
    hint: document.getElementById('hintText'),
    message: document.getElementById('message'),
    shuffle: document.getElementById('shuffleBtn'),
    fight: document.getElementById('fightBtn'),
    newGame: document.getElementById('newGameBtn'),
    resetStats: document.getElementById('resetStatsBtn'),
    sound: document.getElementById('soundBtn'),
    statWins: document.getElementById('statWins'),
    statGames: document.getElementById('statGames'),
    statRate: document.getElementById('statRate'),
    duel: document.getElementById('duelOverlay'),
    duelInfo: document.getElementById('duelInfo'),
    result: document.getElementById('resultOverlay'),
    resultTitle: document.getElementById('resultTitle'),
    resultText: document.getElementById('resultText'),
    resultIcon: document.getElementById('resultIcon'),
    replay: document.getElementById('replayBtn')
  };

  let board = new Array(SIZE).fill(null);
  let phase = 'setup';
  let turn = 'blue';
  let lastWinner = null;
  let selected = null;
  let selectedSetupPiece = null;
  let targets = new Set();
  let busy = false;
  let duel = null;
  let messageText = 'Синий клан готовится к бою…';
  let effects = new Map();
  let aiTimer = null;
  let clashTimer = null;
  let nextId = 1;
  let stats = loadStats();
  let soundOn = loadSoundPreference();
  let audioCtx = null;

  /* ---------------- Utilities ---------------- */

  function rc(index) {
    return { row: Math.floor(index / COLS), col: index % COLS };
  }

  function shuffle(array) {
    for (let i = array.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [array[i], array[j]] = [array[j], array[i]];
    }
    return array;
  }

  function isMovable(piece) {
    return !!piece && WEAPONS.includes(piece.role);
  }

  function teamName(team) {
    return team === 'blue' ? 'Синие' : 'Красные';
  }

  function roleLabel(role) {
    return ROLES[role] ? ROLES[role].label : 'пустой';
  }

  function randomWeapon() {
    return WEAPONS[Math.floor(Math.random() * WEAPONS.length)];
  }

  function loadStats() {
    try {
      const raw = localStorage.getItem(STATS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          wins: Number(parsed.wins) || 0,
          games: Number(parsed.games) || 0
        };
      }
    } catch (err) { /* storage may be unavailable */ }
    return { wins: 0, games: 0 };
  }

  function saveStats() {
    try { localStorage.setItem(STATS_KEY, JSON.stringify(stats)); } catch (err) { /* ignore */ }
  }

  function loadSoundPreference() {
    try {
      const raw = localStorage.getItem(SOUND_KEY);
      return raw === null ? true : raw === '1';
    } catch (err) { return true; }
  }

  function saveSoundPreference() {
    try { localStorage.setItem(SOUND_KEY, soundOn ? '1' : '0'); } catch (err) { /* ignore */ }
  }

  /* ---------------- Audio (Web Audio API only) ---------------- */

  function withAudio(callback) {
    if (!soundOn) return;
    try {
      const AudioClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioClass) return;
      if (!audioCtx) audioCtx = new AudioClass();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      callback(audioCtx, audioCtx.currentTime + 0.01);
    } catch (err) { /* audio is optional */ }
  }

  function tone(ctx, freq, at, duration, type, volume, endFreq) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, at);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), at + duration);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + duration + 0.03);
  }

  function noiseBurst(ctx, at, duration, volume, freq, type) {
    const length = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = type || 'bandpass';
    filter.frequency.setValueAtTime(freq, at);
    filter.frequency.exponentialRampToValueAtTime(Math.max(80, freq * 0.35), at + duration);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, at);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    source.connect(filter).connect(gain).connect(ctx.destination);
    source.start(at);
    source.stop(at + duration);
  }

  function soundBleat() {
    withAudio((ctx, t) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(430, t);
      osc.frequency.linearRampToValueAtTime(360, t + 0.3);
      lfo.frequency.value = 12;
      lfoGain.gain.value = 20;
      lfo.connect(lfoGain).connect(osc.frequency);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.085, t + 0.04);
      gain.gain.setValueAtTime(0.085, t + 0.18);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t); osc.stop(t + 0.36);
      lfo.start(t); lfo.stop(t + 0.36);
      tone(ctx, 720, t + 0.02, 0.16, 'sine', 0.02, 560);
    });
  }

  function soundStep() {
    withAudio((ctx, t) => tone(ctx, 380, t, 0.09, 'sine', 0.05, 540));
  }

  function soundTap() {
    withAudio((ctx, t) => tone(ctx, 620, t, 0.06, 'sine', 0.05, 480));
  }

  function soundShuriken() {
    withAudio((ctx, t) => {
      tone(ctx, 1500, t, 0.2, 'sine', 0.045, 420);
      noiseBurst(ctx, t, 0.12, 0.035, 2600, 'bandpass');
    });
  }

  function soundClash() {
    withAudio((ctx, t) => {
      noiseBurst(ctx, t, 0.14, 0.075, 1900, 'bandpass');
      tone(ctx, 260, t, 0.16, 'triangle', 0.055, 110);
      tone(ctx, 340, t + 0.02, 0.12, 'square', 0.025, 180);
    });
  }

  function soundRockSmash() {
    withAudio((ctx, t) => {
      tone(ctx, 130, t, 0.3, 'sine', 0.11, 42);
      tone(ctx, 190, t, 0.18, 'triangle', 0.05, 70);
      noiseBurst(ctx, t, 0.22, 0.085, 520, 'lowpass');
    });
  }

  function soundScissorsCut() {
    withAudio((ctx, t) => {
      noiseBurst(ctx, t, 0.1, 0.065, 4200, 'bandpass');
      tone(ctx, 2500, t, 0.11, 'sine', 0.05, 1200);
      tone(ctx, 1500, t + 0.05, 0.08, 'triangle', 0.03, 720);
    });
  }

  function soundPaperWrap() {
    withAudio((ctx, t) => {
      noiseBurst(ctx, t, 0.3, 0.055, 3200, 'highpass');
      noiseBurst(ctx, t + 0.12, 0.24, 0.04, 1800, 'bandpass');
      tone(ctx, 430, t, 0.22, 'sine', 0.025, 260);
    });
  }

  function soundTrap() {
    withAudio((ctx, t) => {
      tone(ctx, 320, t, 0.5, 'sawtooth', 0.06, 60);
      tone(ctx, 950, t, 0.62, 'sine', 0.045, 90);
      noiseBurst(ctx, t + 0.04, 0.32, 0.05, 600, 'lowpass');
    });
  }

  function soundVictory() {
    withAudio((ctx, t) => {
      [523, 659, 784, 1047].forEach((freq, i) => {
        tone(ctx, freq, t + i * 0.13, 0.24, 'triangle', 0.075);
      });
      [659, 784, 1047].forEach((freq, i) => {
        tone(ctx, freq, t + 0.56 + i * 0.02, 0.45, 'sine', 0.045);
      });
      tone(ctx, 131, t, 0.5, 'triangle', 0.05);
    });
  }

  function soundDefeat() {
    withAudio((ctx, t) => {
      [392, 349, 311, 262].forEach((freq, i) => {
        tone(ctx, freq, t + i * 0.17, 0.3, 'triangle', 0.07);
        tone(ctx, freq / 2, t + i * 0.17, 0.3, 'sine', 0.035);
      });
      tone(ctx, 110, t, 0.9, 'sawtooth', 0.035, 55);
      noiseBurst(ctx, t + 0.05, 0.35, 0.03, 400, 'lowpass');
    });
  }

  function speak(text, win) {
    if (!soundOn || !('speechSynthesis' in window)) return;
    try {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'en-US';
      utterance.rate = win ? 1.1 : 0.85;
      utterance.pitch = win ? 1.35 : 0.65;
      utterance.volume = 0.9;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
    } catch (err) { /* voice is optional */ }
  }

  /* ---------------- Board setup ---------------- */

  function makePiece(team, role) {
    return { id: nextId++, team, role, revealed: false, idx: -1 };
  }

  function place(index, piece) {
    if (!piece) return;
    if (board[index] && board[index] !== piece) board[index].idx = -1;
    board[index] = piece;
    piece.idx = index;
  }

  function clearCell(index) {
    const piece = board[index];
    if (piece) piece.idx = -1;
    board[index] = null;
  }

  function fullRoleSet() {
    const roles = ['flag', 'trap'];
    WEAPONS.forEach((role) => {
      for (let i = 0; i < ROLE_LIMITS[role]; i++) roles.push(role);
    });
    return shuffle(roles);
  }

  function roster(team) {
    return fullRoleSet().map((role) => makePiece(team, role));
  }

  function setupBoard() {
    board = new Array(SIZE).fill(null);
    const blues = roster('blue');
    const reds = roster('red');
    blues.forEach((piece, i) => place((4 + Math.floor(i / COLS)) * COLS + (i % COLS), piece));
    reds.forEach((piece, i) => place(Math.floor(i / COLS) * COLS + (i % COLS), piece));
  }

  function shuffleBlue() {
    const cells = [];
    for (let i = 0; i < SIZE; i++) {
      if (board[i] && board[i].team === 'blue') cells.push(i);
    }
    const roles = fullRoleSet();
    cells.forEach((index, i) => {
      board[index].role = roles[i];
      board[index].revealed = false;
    });
    selected = null;
    selectedSetupPiece = null;
    targets.clear();
    messageText = 'Все 14 ролей перемешаны! Можно менять ниндзя местами.';
    soundShuriken();
    render();
  }

  function newGame() {
    clearTimeout(aiTimer);
    aiTimer = null;
    hideClash();
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    board = new Array(SIZE).fill(null);
    phase = 'setup';
    turn = 'blue';
    lastWinner = null;
    selected = null;
    selectedSetupPiece = null;
    targets = new Set();
    busy = false;
    duel = null;
    effects.clear();
    messageText = 'Новая расстановка готова!';
    setupBoard();
    soundTap();
    render();
  }

  /* ---------------- SVG ninja ---------------- */

  function pieceSvg(piece) {
    const band = piece.team === 'blue' ? '#2563EB' : '#DC2626';
    const bandDark = piece.team === 'blue' ? '#1741B4' : '#A91E1E';
    const hasRole = !!piece.role;
    const hidden = piece.team === 'red' && !piece.revealed;
    const badge = hidden ? '?' : (hasRole ? ROLES[piece.role].icon : '+');
    const badgeStroke = hasRole || hidden ? band : '#93A69A';
    const dash = !hasRole && !hidden ? ' stroke-dasharray="3 2"' : '';

    const eyeBadge = (piece.team === 'blue' && piece.revealed) ? `
      <g transform="translate(19 80)">
        <circle r="9" fill="#FFFFFF" stroke="#2E7D32" stroke-width="2"/>
        <ellipse cy="-0.5" rx="5.5" ry="3.5" fill="none" stroke="#2E7D32" stroke-width="1.5"/>
        <circle cy="-0.5" r="2" fill="#2E7D32"/>
      </g>` : '';

    const label = hidden
      ? 'Красный ниндзя, оружие скрыто'
      : hasRole ? `${teamName(piece.team)}: ${roleLabel(piece.role)}` : 'Синий ниндзя без роли';

    return `<svg class="piece" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${label}">
      <g>
        <path d="M11 98 Q13 72 33 65 L67 65 Q87 72 89 98 Z" fill="#38464E" stroke="#233038" stroke-width="2"/>
        <path d="M20 58 Q19 16 50 12 Q81 16 80 58 Q80 79 50 84 Q20 79 20 58 Z" fill="#43515A" stroke="#233038" stroke-width="2.2"/>
        <path d="M27 45 Q50 32 73 45 L70 63 Q50 74 30 63 Z" fill="#1D262B"/>
        <path d="M18 40 Q50 27 82 40 L83 50 Q50 38 17 50 Z" fill="${band}"/>
        <path d="M18 40 Q50 27 82 40 L82 43 Q50 31 18 43 Z" fill="${bandDark}" opacity="0.4"/>
        <path d="M79 39 Q90 28 97 32 Q93 39 96 46 Q87 49 79 46 Z" fill="${band}"/>
        <path d="M79 46 Q88 52 93 61 Q88 62 90 70 Q81 62 77 52 Z" fill="${bandDark}"/>
        <circle cx="79" cy="44" r="4.6" fill="${bandDark}"/>
        <path d="M31 47 L47 51 M69 47 L53 51" stroke="#0D1418" stroke-width="2.2" stroke-linecap="round"/>
        <path d="M32 54 Q40 50 48 54 Q40 58 32 54 Z" fill="#EAF4FF"/>
        <path d="M52 54 Q60 50 68 54 Q60 58 52 54 Z" fill="#EAF4FF"/>
        <circle cx="40" cy="54" r="1.7" fill="#0D1418"/>
        <circle cx="60" cy="54" r="1.7" fill="#0D1418"/>
        <path d="M33 68 Q50 76 67 68 M37 74 Q50 80 63 74" fill="none" stroke="#607079" stroke-width="1.3" opacity="0.85"/>
        <g>
          <circle cx="81" cy="80" r="16" fill="#FFFFFF" stroke="${badgeStroke}" stroke-width="3"${dash}/>
          <text x="81" y="80" text-anchor="middle" dominant-baseline="central" font-size="19" font-family="system-ui, 'Segoe UI Emoji', 'Apple Color Emoji', sans-serif">${badge}</text>
        </g>
        ${eyeBadge}
      </g>
    </svg>`;
  }

  function setEffect(index, cls, duration) {
    effects.set(index, (effects.get(index) || []).concat(cls));
    render();
    setTimeout(() => {
      const rest = (effects.get(index) || []).filter((item) => item !== cls);
      if (rest.length) effects.set(index, rest);
      else effects.delete(index);
      render();
    }, duration || 700);
  }

  /* ---------------- Attack mini-scene ---------------- */

  function hideClash() {
    clearTimeout(clashTimer);
    clashTimer = null;
    el.clash.hidden = true;
    el.clash.innerHTML = '';
  }

  function clashFighter(side, role, extraClass) {
    const icon = ROLES[role] ? ROLES[role].icon : '👤';
    return `<div class="clash-fighter clash-fighter--${side} ${extraClass || ''}">
      <div class="clash-head"><span class="clash-eye"></span><span class="clash-eye"></span></div>
      <div class="clash-band"></div>
      <div class="clash-weapon">${icon}</div>
      <div class="clash-trap">🕳️</div>
    </div>`;
  }

  function showClash(options) {
    clearTimeout(clashTimer);
    el.clash.hidden = false;

    if (options.kind === 'trap') {
      const attacker = options.attackerTeam;
      const other = attacker === 'blue' ? 'red' : 'blue';
      el.clash.innerHTML = `<div class="clash-scene clash-scene--trap">
        ${clashFighter(attacker, options.attackerRole, 'is-trapped')}
        <div class="clash-vs">💥</div>
        ${clashFighter(other, options.defenderRole || 'trap')}
      </div>`;
      soundTrap();
    } else {
      const blueWins = options.winnerTeam === 'blue';
      el.clash.innerHTML = `<div class="clash-scene clash-scene--${options.kind}">
        ${clashFighter('blue', options.blueRole, blueWins ? 'is-winner' : 'is-loser')}
        <div class="clash-vs">VS</div>
        ${clashFighter('red', options.redRole, blueWins ? 'is-loser' : 'is-winner')}
      </div>`;
      if (options.kind === 'rock') soundRockSmash();
      else if (options.kind === 'scissors') soundScissorsCut();
      else if (options.kind === 'paper') soundPaperWrap();
    }

    clashTimer = setTimeout(hideClash, 1100);
  }

  /* ---------------- Rendering ---------------- */

  function render() {
    let html = '';
    for (let i = 0; i < SIZE; i++) {
      const pos = rc(i);
      const piece = board[i];
      const classes = ['cell', (pos.row + pos.col) % 2 === 0 ? 'cell--a' : 'cell--b'];
      if (i === selected || i === selectedSetupPiece) classes.push('is-selected');
      if (targets.has(i)) {
        classes.push('is-target');
        if (piece && piece.team === 'red') classes.push('is-target--attack');
      }
      const canPick = phase === 'setup'
        || (phase === 'battle' && turn === 'blue' && !busy && !duel && isMovable(piece));
      if (piece && piece.team === 'blue' && canPick) classes.push('has-blue');
      const fxHtml = (effects.get(i) || []).map((cls) => {
        const icon = cls === 'fx--smoke' ? '💨' : cls === 'fx--trap' ? '🕳️'
          : cls === 'fx--clash' ? '⚡' : cls === 'fx--flag' ? '🎉' : '🐾';
        return `<span class="fx ${cls}">${icon}</span>`;
      }).join('');
      html += `<div class="${classes.join(' ')}" data-index="${i}" role="gridcell">${piece ? pieceSvg(piece) : ''}${fxHtml}</div>`;
    }
    el.board.innerHTML = html;

    el.phaseChip.textContent = phase === 'setup' ? 'Расстановка' : phase === 'battle' ? 'Схватка' : 'Партия завершена';
    el.phaseChip.className = 'chip';

    if (phase === 'over') {
      el.turnChip.textContent = lastWinner === 'blue' ? '🏆 YOU WIN!' : '💥 YOU LOSE!';
      el.turnChip.className = 'chip ' + (lastWinner === 'blue' ? 'chip--win' : 'chip--red');
      el.hint.textContent = 'Реванш — нажми «Ещё раз» на плашке.';
    } else if (phase === 'setup') {
      el.turnChip.textContent = selectedSetupPiece === null ? 'Подготовка' : 'Выбор ниндзя';
      el.turnChip.className = 'chip chip--blue';
      el.hint.textContent = selectedSetupPiece !== null
        ? 'Выбери второго ниндзя, чтобы поменять их местами'
        : 'Нажми на двух своих ниндзя, чтобы поменять их местами';
    } else {
      el.turnChip.textContent = turn === 'blue' ? 'Ход Синих' : 'Ход Красных…';
      el.turnChip.className = 'chip ' + (turn === 'blue' ? 'chip--blue' : 'chip--red');
      el.hint.textContent = turn === 'blue'
        ? 'Выбери бойца и подсвеченную клетку. Камень бьёт ножницы, ножницы — бумагу, бумага — камень.'
        : 'Красный клан думает над ходом…';
    }

    el.message.textContent = messageText;
    el.message.className = 'message' + (phase === 'over' ? (lastWinner === 'blue' ? ' is-win' : ' is-lose') : '');

    el.shuffle.hidden = phase !== 'setup';
    el.fight.hidden = phase !== 'setup';
    el.newGame.hidden = phase !== 'over';
    document.getElementById('controlsHint').textContent = phase === 'setup'
      ? 'Нажми на двух своих ниндзя, чтобы поменять их местами'
      : phase === 'battle'
        ? 'Если оружие совпало — появится окно переигровки.'
        : 'Статистика обновлена. Удачи в новой схватке!';

    el.statWins.textContent = String(stats.wins);
    el.statGames.textContent = String(stats.games);
    el.statRate.textContent = (stats.games ? Math.round(stats.wins / stats.games * 100) : 0) + '%';

    el.duel.hidden = !duel;
    el.duel.classList.toggle('is-pending', !!duel && duel.pending);
    if (duel) el.duelInfo.textContent = duel.text;

    el.result.hidden = phase !== 'over';
    if (phase === 'over') {
      const won = lastWinner === 'blue';
      el.result.className = 'result-overlay ' + (won ? 'is-win' : 'is-lose');
      el.resultTitle.textContent = won ? 'YOU WIN!' : 'YOU LOSE!';
      el.resultIcon.textContent = won ? '🏆' : '💥';
      el.resultText.textContent = won
        ? 'Флаг захвачен! Твой клан победил! 🎉'
        : 'Клан повержен! Попробуем ещё раз? 💥';
    }
    el.sound.textContent = soundOn ? '🔊' : '🔇';
  }

  /* ---------------- Turn logic ---------------- */

  function computeTargets() {
    targets.clear();
    if (selected === null) return;
    const piece = board[selected];
    if (!isMovable(piece)) return;
    const pos = rc(selected);
    DIRS.forEach((dir) => {
      const row = pos.row + dir.dr;
      const col = pos.col + dir.dc;
      if (row < 0 || row >= ROWS || col < 0 || col >= COLS) return;
      const index = row * COLS + col;
      const other = board[index];
      if (!other || other.team === 'red') targets.add(index);
    });
  }

  function onBoardClick(index) {
    const piece = board[index];

    if (phase === 'setup') {
      if (!piece || piece.team !== 'blue') return;
      if (selectedSetupPiece === null) {
        selectedSetupPiece = index;
        messageText = 'Выбери второго ниндзя, чтобы поменять их местами';
        soundBleat();
      } else if (selectedSetupPiece === index) {
        selectedSetupPiece = null;
        messageText = 'Выделение снято — выбери другого ниндзя.';
        soundTap();
      } else {
        const firstIndex = selectedSetupPiece;
        const firstPiece = board[firstIndex];
        place(firstIndex, piece);
        place(index, firstPiece);
        selectedSetupPiece = null;
        messageText = 'Бойцы поменялись местами!';
        soundTap();
      }
      render();
      return;
    }

    if (phase !== 'battle' || turn !== 'blue' || busy || duel) return;

    if (piece && piece.team === 'blue') {
      if (!isMovable(piece)) {
        messageText = 'Флаг и ловушка не ходят — выбери бойца.';
        render();
        return;
      }
      selected = selected === index ? null : index;
      computeTargets();
      soundBleat();
      render();
      return;
    }

    if (selected !== null && targets.has(index)) {
      performMove(selected, index);
      return;
    }

    if (piece && piece.team === 'red') {
      messageText = 'Сначала выбери своего ниндзя, затем клетку для хода.';
      render();
    }
  }

  function performMove(from, to) {
    if (phase !== 'battle') return;
    busy = true;
    selected = null;
    targets.clear();

    const attacker = board[from];
    const defender = board[to];
    if (!attacker) { busy = false; render(); return; }

    if (!defender) {
      clearCell(from);
      place(to, attacker);
      setEffect(to, 'fx--hop', 420);
      soundStep();
      messageText = `${teamName(attacker.team)} продвигаются вперёд.`;
      setTimeout(() => { busy = false; checkEndOrTurn(); }, 290);
      return;
    }

    soundShuriken();

    if (defender.role === 'flag') {
      clearCell(from);
      place(to, attacker);
      setEffect(to, 'fx--flag', 900);
      messageText = `${teamName(attacker.team)} захватили Флаг клана!`;
      finish(attacker.team, 'flag');
      return;
    }

    if (defender.role === 'trap') {
      showClash({
        kind: 'trap',
        attackerTeam: attacker.team,
        attackerRole: attacker.role,
        defenderRole: defender.role
      });
      clearCell(from);
      clearCell(to);
      setEffect(to, 'fx--trap', 700);
      messageText = `${roleLabel(attacker.role)} попал в Ловушку-яму и выбыл!`;
      setTimeout(() => { busy = false; checkEndOrTurn(); }, 1100);
      return;
    }

    setEffect(to, 'fx--clash', 450);

    if (BEATS[attacker.role] === defender.role) {
      resolveBattle(attacker, defender, from, to, attacker.role);
    } else if (BEATS[defender.role] === attacker.role) {
      resolveBattle(defender, attacker, from, to, defender.role);
    } else {
      soundClash();
      duel = {
        attacker, defender, from, to, round: 1, pending: false,
        text: `${roleLabel(attacker.role)} против ${roleLabel(defender.role)} — одинаковое оружие!`
      };
      soundBleat();
      render();
    }
  }

  function resolveBattle(winner, loser, from, to, newRole) {
    const blueRole = winner.team === 'blue' ? newRole : loser.role;
    const redRole = winner.team === 'red' ? newRole : loser.role;
    showClash({ kind: newRole, blueRole, redRole, winnerTeam: winner.team });

    winner.role = newRole;
    winner.revealed = true;
    clearCell(loser.idx);
    clearCell(from);
    place(to, winner);
    messageText = `${teamName(winner.team)}: ${roleLabel(newRole)} победил в схватке!`;
    setEffect(to, 'fx--smoke', 700);
    setTimeout(() => { busy = false; checkEndOrTurn(); }, 1100);
  }

  function handleDuelChoice(gesture) {
    if (!duel || duel.pending || !WEAPONS.includes(gesture)) return;

    // Fighters are identified by team, never by attacker/defender order.
    const blueNinja = duel.attacker.team === 'blue' ? duel.attacker : duel.defender;
    const redNinja = duel.attacker.team === 'red' ? duel.attacker : duel.defender;
    const aiChoice = randomWeapon();

    // Both fighters get their new signs immediately, before the round is judged.
    blueNinja.role = gesture;
    redNinja.role = aiChoice;

    duel.pending = true;
    duel.text = `Твой выбор: ${roleLabel(gesture)} vs Соперник: ${roleLabel(aiChoice)}`;
    render();

    setTimeout(() => {
      if (!duel || !duel.pending) return;
      duel.pending = false;

      if (gesture === aiChoice) {
        duel.round++;
        duel.text = 'Снова ничья! Выбери ещё раз!';
        messageText = duel.text;
        soundBleat();
        render();
        return;
      }

      const playerWon = BEATS[gesture] === aiChoice;
      const winner = playerWon ? blueNinja : redNinja;
      const loser = playerWon ? redNinja : blueNinja;
      const chosen = playerWon ? gesture : aiChoice;
      const from = duel.from;
      const to = duel.to;
      duel = null;
      resolveBattle(winner, loser, from, to, chosen);
    }, 1000);
  }

  function countMovable(team) {
    let count = 0;
    board.forEach((piece) => {
      if (piece && piece.team === team && isMovable(piece)) count++;
    });
    return count;
  }

  function checkEndOrTurn() {
    if (phase !== 'battle') return;
    if (countMovable('red') === 0) { finish('blue', 'army'); return; }
    if (countMovable('blue') === 0) { finish('red', 'army'); return; }
    turn = turn === 'blue' ? 'red' : 'blue';
    render();
    if (turn === 'red') scheduleAI();
  }

  function finish(winner, reason) {
    clearTimeout(aiTimer);
    aiTimer = null;
    hideClash();
    phase = 'over';
    busy = false;
    duel = null;
    selected = null;
    targets.clear();
    lastWinner = winner;
    stats.games++;
    if (winner === 'blue') stats.wins++;
    saveStats();

    const how = reason === 'flag' ? 'Флаг клана захвачен!' : 'У противника не осталось бойцов!';
    messageText = winner === 'blue' ? `🏆 YOU WIN! ${how}` : `💥 YOU LOSE! ${how}`;
    if (winner === 'blue') {
      soundVictory();
      speak('You win!', true);
    } else {
      soundDefeat();
      speak('You lose!', false);
    }
    render();
  }

  /* ---------------- Computer AI ---------------- */

  function scheduleAI() {
    clearTimeout(aiTimer);
    aiTimer = setTimeout(aiTurn, 540);
  }

  function dangerousNeighbour(index, redRole) {
    const pos = rc(index);
    return DIRS.some((dir) => {
      const row = pos.row + dir.dr;
      const col = pos.col + dir.dc;
      if (row < 0 || row >= ROWS || col < 0 || col >= COLS) return false;
      const other = board[row * COLS + col];
      return !!other && other.team === 'blue' && other.revealed && BEATS[other.role] === redRole;
    });
  }

  function threatDistance(index, redRole) {
    const pos = rc(index);
    let best = 10;
    board.forEach((piece, i) => {
      if (!piece || piece.team !== 'blue' || !piece.revealed || BEATS[piece.role] !== redRole) return;
      const other = rc(i);
      best = Math.min(best, Math.abs(pos.row - other.row) + Math.abs(pos.col - other.col));
    });
    return best;
  }

  function aiTurn() {
    if (phase !== 'battle' || turn !== 'red') return;
    const moves = [];

    for (let i = 0; i < SIZE; i++) {
      const piece = board[i];
      if (!piece || piece.team !== 'red' || !isMovable(piece)) continue;
      const pos = rc(i);

      DIRS.forEach((dir) => {
        const row = pos.row + dir.dr;
        const col = pos.col + dir.dc;
        if (row < 0 || row >= ROWS || col < 0 || col >= COLS) return;
        const to = row * COLS + col;
        const target = board[to];
        if (target && target.team === 'red') return;

        let score = dir.dr === 1 ? 14 : (dir.dr === -1 ? -8 : 4);

        if (!target) {
          score += 22;
        } else if (target.role === 'flag') {
          score += 1000;
        } else if (target.revealed) {
          if (BEATS[piece.role] === target.role) score += 95;
          else if (BEATS[target.role] === piece.role) score -= 120;
          else score += 12;
        } else {
          score += 30;
        }

        if (dangerousNeighbour(to, piece.role)) score -= 45;
        if (dangerousNeighbour(i, piece.role)) {
          score += (threatDistance(to, piece.role) - threatDistance(i, piece.role)) * 12;
        }
        score += Math.random() * 12;
        moves.push({ from: i, to, score });
      });
    }

    if (!moves.length) {
      messageText = 'Красный клан не нашёл безопасного хода.';
      checkEndOrTurn();
      return;
    }

    moves.sort((a, b) => b.score - a.score);
    performMove(moves[0].from, moves[0].to);
  }

  /* ---------------- Events & boot ---------------- */

  el.board.addEventListener('click', (event) => {
    const cell = event.target.closest('.cell');
    if (cell) onBoardClick(Number(cell.dataset.index));
  });

  el.shuffle.addEventListener('click', shuffleBlue);

  el.fight.addEventListener('click', () => {
    if (phase !== 'setup') return;
    phase = 'battle';
    turn = 'blue';
    selected = null;
    selectedSetupPiece = null;
    targets.clear();
    messageText = 'Схватка началась! Ход Синих.';
    soundTap();
    render();
  });

  el.newGame.addEventListener('click', newGame);
  el.replay.addEventListener('click', newGame);

  el.resetStats.addEventListener('click', () => {
    stats = { wins: 0, games: 0 };
    saveStats();
    soundTap();
    render();
  });

  el.sound.addEventListener('click', () => {
    soundOn = !soundOn;
    saveSoundPreference();
    if (soundOn) soundTap();
    render();
  });

  el.duel.querySelectorAll('.duel-btn').forEach((button) => {
    button.addEventListener('click', () => handleDuelChoice(button.dataset.gesture));
  });

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => { /* offline support is optional */ });
    });
  }

  setupBoard();
  render();
})();
