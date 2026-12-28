const COLS = 6;
const ROWS = 12;
const COLORS = 4;
const DROP_INTERVAL = 720;
const LOCK_DELAY = 360;
const $ = (selector) => document.querySelector(selector);
const players = {};
let activeGame = false;
let paused = false;
let previousFrame = 0;
let audioContext = null;
let soundOn = false;
let round = 1;
let gameMode = 'two';
let difficulty = 'medium';
let computerThinkTimer = 0;
let computerActionTimer = 0;
let computerTarget = null;

function randomPair() {
  return [Math.floor(Math.random() * COLORS), Math.floor(Math.random() * COLORS)];
}
function makePlayer(id) {
  return {
    id,
    grid: Array.from({ length: ROWS }, () => Array(COLS).fill(null)),
    active: null,
    next: randomPair(),
    score: 0,
    chain: 0,
    chainCount: 0,
    pressure: 0,
    pendingRocks: 0,
    gravity: 0,
    lock: 0,
    clearTime: 0,
    clearing: [],
    board: $(`#board-${id}`),
    nextView: $(`#next-${id}`),
    scoreView: $(`#score-${id}`),
    chainView: $(`#chain-${id}`),
    meter: $(`#meter-${id}`),
    flash: $(`#flash-${id}`),
    overlay: $(`#overlay-${id}`),
  };
}
players.one = makePlayer('one');
players.two = makePlayer('two');

function spawn(player) {
  if (player.pendingRocks) {
    const count = player.pendingRocks;
    player.pendingRocks = 0;
    for (let i = 0; i < count; i += 1) {
      const column = Math.floor(Math.random() * COLS);
      let row = ROWS - 1;
      while (row >= 0 && player.grid[row][column] !== null) row -= 1;
      if (row < 0) {
        finishGame(player.id === 'one' ? 'two' : 'one');
        return;
      }
      player.grid[row][column] = 'rock';
    }
  }
  if (!activeGame) return;
  player.active = { x: 2, y: 1, dir: 0, colors: player.next };
  player.next = randomPair();
  player.gravity = 0;
  player.lock = 0;
  if (!canPlace(player, player.active.x, player.active.y, player.active.dir)) {
    finishGame(player.id === 'one' ? 'two' : 'one');
    return;
  }
  drawNext(player);
  render(player);
}

function pairCells(piece, x = piece.x, y = piece.y, dir = piece.dir) {
  const offsets = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  return [
    { x, y, color: piece.colors[0] },
    { x: x + offsets[dir][0], y: y + offsets[dir][1], color: piece.colors[1] },
  ];
}
function canPlace(player, x, y, dir) {
  if (!player.active) return false;
  return pairCells(player.active, x, y, dir).every(({ x: cellX, y: cellY }) =>
    cellX >= 0 && cellX < COLS && cellY < ROWS &&
    (cellY < 0 || player.grid[cellY][cellX] === null));
}
function move(player, dx, dy) {
  if (!activeGame || paused || !player.active || player.clearTime) return;
  const piece = player.active;
  if (canPlace(player, piece.x + dx, piece.y + dy, piece.dir)) {
    piece.x += dx;
    piece.y += dy;
    player.lock = 0;
    if (dy > 0) player.score += 1;
    render(player);
  }
}
function rotate(player) {
  if (!activeGame || paused || !player.active || player.clearTime) return;
  const piece = player.active;
  const nextDir = (piece.dir + 1) % 4;
  for (const kick of [0, -1, 1, -2, 2]) {
    if (canPlace(player, piece.x + kick, piece.y, nextDir)) {
      piece.x += kick;
      piece.dir = nextDir;
      player.lock = 0;
      render(player);
      return;
    }
  }
}
function hardDrop(player) {
  if (!activeGame || paused || !player.active || player.clearTime) return;
  while (canPlace(player, player.active.x, player.active.y + 1, player.active.dir)) {
    player.active.y += 1;
    player.score += 2;
  }
  playTone(210, .07);
  lockPiece(player);
}

function lockPiece(player) {
  if (!player.active || player.clearTime) return;
  const piece = player.active;
  const cells = pairCells(piece);
  if (cells.some((cell) => cell.y < 0)) {
    finishGame(player.id === 'one' ? 'two' : 'one');
    return;
  }
  for (const cell of cells) player.grid[cell.y][cell.x] = cell.color;
  player.active = null;
  player.gravity = 0;
  player.lock = 0;
  playTone(150, .045);
  settle(player);
  render(player);
}

function findMatches(player) {
  const seen = new Set();
  const groups = [];
  for (let y = 0; y < ROWS; y += 1) {
    for (let x = 0; x < COLS; x += 1) {
      const color = player.grid[y][x];
      if (color === null || color === 'rock') continue;
      const key = y * COLS + x;
      if (seen.has(key)) continue;
      const stack = [[x, y]];
      const group = [];
      seen.add(key);
      while (stack.length) {
        const [cx, cy] = stack.pop();
        group.push([cx, cy]);
        for (const [nx, ny] of [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]]) {
          if (nx < 0 || nx >= COLS || ny < 0 || ny >= ROWS) continue;
          const nkey = ny * COLS + nx;
          if (!seen.has(nkey) && player.grid[ny][nx] === color) {
            seen.add(nkey);
            stack.push([nx, ny]);
          }
        }
      }
      if (group.length >= 4) groups.push(group);
    }
  }
  return groups;
}
function settle(player) {
  for (let x = 0; x < COLS; x += 1) {
    let target = ROWS - 1;
    for (let y = ROWS - 1; y >= 0; y -= 1) {
      if (player.grid[y][x] !== null) {
        if (target !== y) {
          player.grid[target][x] = player.grid[y][x];
          player.grid[y][x] = null;
        }
        target -= 1;
      }
    }
  }
  const groups = findMatches(player);
  if (!groups.length) {
    player.chain = 0;
    player.chainView.textContent = '—';
    spawn(player);
    return;
  }
  player.chain += 1;
  player.chainCount = groups.reduce((sum, group) => sum + group.length, 0);
  const toClear = new Set(groups.flat().map(([x, y]) => y * COLS + x));
  const rocks = new Set();
  for (const key of toClear) {
    const x = key % COLS;
    const y = Math.floor(key / COLS);
    for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
      if (nx >= 0 && nx < COLS && ny >= 0 && ny < ROWS && player.grid[ny][nx] === 'rock') rocks.add(ny * COLS + nx);
    }
  }
  for (const key of rocks) toClear.add(key);
  player.clearing = [...toClear];
  player.clearTime = 260;
  player.score += player.chainCount * 10 * player.chain;
  player.pressure += Math.max(1, Math.floor(player.chainCount / 4)) + (player.chain > 1 ? player.chain - 1 : 0);
  while (player.pressure >= 3) {
    player.pressure -= 3;
    players[player.id === 'one' ? 'two' : 'one'].pendingRocks += 1;
  }
  player.chainView.textContent = `${player.chain}×`;
  player.meter.style.width = `${(player.pressure / 3) * 100}%`;
  player.flash.classList.remove('flash');
  void player.flash.offsetWidth;
  player.flash.classList.add('flash');
  playTone(420 + player.chain * 100, .12);
  render(player);
}

function countConnections(grid) {
  let score = 0;
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    const value = grid[y][x];
    if (value === null || value === 'rock') continue;
    if (x + 1 < COLS && grid[y][x + 1] === value) score += 2;
    if (y + 1 < ROWS && grid[y + 1][x] === value) score += 2;
  }
  return score;
}

function chooseComputerMove() {
  const player = players.two;
  if (!player.active) return null;
  const piece = player.active;
  const choices = [];
  for (let dir = 0; dir < 4; dir++) {
    const offsets = [[0, 0], [1, 0], [0, 1], [-1, 0]][dir];
    for (let x = 0; x < COLS; x++) {
      let y = 1;
      while (canPlace(player, x, y + 1, dir)) y++;
      if (!canPlace(player, x, y, dir)) continue;
      const grid = player.grid.map(row => row.slice());
      const cells = [[x, y], [x + offsets[0], y + offsets[1]]];
      let valid = true;
      for (let i = 0; i < 2; i++) {
        const [cx, cy] = cells[i];
        if (cy < 0 || cy >= ROWS || cx < 0 || cx >= COLS) { valid = false; break; }
        grid[cy][cx] = piece.colors[i];
      }
      if (!valid) continue;
      let holes = 0;
      for (let col = 0; col < COLS; col++) {
        let filled = false;
        for (let row = 0; row < ROWS; row++) {
          if (grid[row][col] !== null) filled = true;
          else if (filled) holes++;
        }
      }
      let highest = 0;
      for (let col = 0; col < COLS; col++) for (let row = 0; row < ROWS; row++) {
        if (grid[row][col] !== null) highest = Math.max(highest, ROWS - row);
      }
      const score = countConnections(grid) * 12 - holes * 18 - highest * 2 - Math.abs(COLS / 2 - x);
      choices.push({ dir, x, score });
    }
  }
  if (!choices.length) return null;
  choices.sort((a, b) => b.score - a.score);
  const mistakeChance = difficulty === 'easy' ? .55 : difficulty === 'medium' ? .18 : .02;
  if (Math.random() < mistakeChance) return choices[Math.min(choices.length - 1, Math.floor(Math.random() * Math.min(6, choices.length)))];
  return choices[0];
}

function updateComputer(dt) {
  if (gameMode !== 'computer' || !activeGame || paused) return;
  const player = players.two;
  if (!player.active || player.clearTime) return;
  const settings = {
    easy: { think: 1000, step: 180 },
    medium: { think: 650, step: 120 },
    hard: { think: 320, step: 75 }
  }[difficulty];
  computerThinkTimer += dt;
  if (!computerTarget && computerThinkTimer >= settings.think) {
    computerTarget = chooseComputerMove();
    computerThinkTimer = 0;
  }
  if (!computerTarget) return;
  computerActionTimer += dt;
  if (computerActionTimer < settings.step) return;
  computerActionTimer = 0;
  if (player.active.dir !== computerTarget.dir) rotate(player);
  else if (player.active.x < computerTarget.x) move(player, 1, 0);
  else if (player.active.x > computerTarget.x) move(player, -1, 0);
  else {
    hardDrop(player);
    computerTarget = null;
  }
}

function update(player, dt) {
  if (!player.active || paused || player.clearTime || !activeGame) return;
  player.gravity += dt;
  if (player.gravity >= DROP_INTERVAL) {
    player.gravity %= DROP_INTERVAL;
    if (canPlace(player, player.active.x, player.active.y + 1, player.active.dir)) {
      player.active.y += 1;
      player.lock = 0;
    } else {
      player.lock += DROP_INTERVAL;
    }
  } else if (!canPlace(player, player.active.x, player.active.y + 1, player.active.dir)) {
    player.lock += dt;
  } else player.lock = 0;
  if (player.lock >= LOCK_DELAY) lockPiece(player);
  else render(player);
}
function frame(timestamp) {
  const dt = Math.min(timestamp - (previousFrame || timestamp), 60);
  previousFrame = timestamp;
  if (activeGame && !paused) {
    updateComputer(dt);
    for (const player of Object.values(players)) {
      if (player.clearTime) {
        player.clearTime -= dt;
        if (player.clearTime <= 0) {
          for (const key of player.clearing) player.grid[Math.floor(key / COLS)][key % COLS] = null;
          player.clearing = [];
          player.clearTime = 0;
          settle(player);
        }
      } else update(player, dt);
    }
  }
  requestAnimationFrame(frame);
}

function render(player) {
  const display = player.grid.map((row) => row.slice());
  const ghost = player.active ? { ...player.active } : null;
  if (ghost) {
    while (canPlace(player, ghost.x, ghost.y + 1, ghost.dir)) ghost.y += 1;
    for (const cell of pairCells(ghost)) if (cell.y >= 0) display[cell.y][cell.x] = `ghost-${cell.color}`;
  }
  if (player.active) {
    for (const cell of pairCells(player.active)) if (cell.y >= 0) display[cell.y][cell.x] = cell.color;
  }
  const clearing = new Set(player.clearing);
  player.board.innerHTML = display.map((row, y) => row.map((value, x) => {
    const key = y * COLS + x;
    const isGhost = typeof value === 'string' && value.startsWith('ghost-');
    const isRock = value === 'rock';
    if (value === null) return '<div class="cell" role="gridcell"></div>';
    const color = isGhost ? Number(value.slice(6)) : value;
    const bean = isRock ? '<span class="rock"></span>' : `<span class="bean c${color}${isGhost ? ' ghost' : ''}"><i class="mouth"></i></span>`;
    return `<div class="cell${clearing.has(key) ? ' clearing' : ''}" role="gridcell">${bean}</div>`;
  }).join('')).join('');
  player.scoreView.textContent = String(player.score).padStart(5, '0');
}
function drawNext(player) {
  player.nextView.innerHTML = `<span class="bean c${player.next[0]}"><i class="mouth"></i></span><span class="bean c${player.next[1]}"><i class="mouth"></i></span>`;
}
function resetPlayer(player) {
  player.grid = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
  player.active = null;
  player.next = randomPair();
  player.score = 0;
  player.chain = 0;
  player.chainCount = 0;
  player.pressure = 0;
  player.pendingRocks = 0;
  player.gravity = 0;
  player.lock = 0;
  player.clearTime = 0;
  player.clearing = [];
  player.chainView.textContent = '—';
  player.meter.style.width = '0%';
  player.overlay.hidden = true;
  drawNext(player);
  render(player);
}
function startGame() {
  round += activeGame ? 1 : 0;
  activeGame = true;
  computerThinkTimer = 0;
  computerActionTimer = 0;
  computerTarget = null;
  paused = false;
  document.body.classList.add('game-active');
  $('#intro').hidden = true;
  $('#match').hidden = false;
  $('#result-modal').hidden = true;
  $('#pause-button').innerHTML = 'Ⅱ <span>PAUSE</span>';
  const playerTwoName = $('#panel-two').querySelector('.player-name b');
  const playerTwoSmall = $('#panel-two').querySelector('.player-name small');
  playerTwoName.textContent = gameMode === 'computer' ? 'COMPUTER' : 'PLAYER TWO';
  playerTwoSmall.textContent = gameMode === 'computer' ? `${difficulty.toUpperCase()} DIFFICULTY` : 'ARROWS · ENTER DROP';
  $('#panel-two').querySelector('.touch-controls').hidden = gameMode === 'computer';
  for (const player of Object.values(players)) {
    resetPlayer(player);
    spawn(player);
  }
  $('.round-label').innerHTML = `<i></i> ROUND ${String(round).padStart(2, '0')}`;
}
function finishGame(winner) {
  if (!activeGame) return;
  activeGame = false;
  paused = false;
  $('#result-title').textContent = `Player ${winner === 'one' ? 'One' : 'Two'} wins!`;
  $('#result-copy').textContent = `Final score: ${players[winner].score.toLocaleString()} beans. Rematch?`;
  $('#result-modal').hidden = false;
}
function togglePause() {
  if (!activeGame) return;
  paused = !paused;
  $('#pause-button').innerHTML = paused ? '▶ <span>RESUME</span>' : 'Ⅱ <span>PAUSE</span>';
  for (const player of Object.values(players)) {
    player.overlay.hidden = !paused;
    if (paused) player.overlay.querySelector('span').textContent = 'PAUSED';
    else player.overlay.querySelector('span').textContent = 'GET READY';
  }
}

function act(playerId, action) {
  const player = players[playerId];
  if (!player) return;
  if (action === 'left') move(player, -1, 0);
  if (action === 'right') move(player, 1, 0);
  if (action === 'down') move(player, 0, 1);
  if (action === 'rotate') rotate(player);
  if (action === 'drop') hardDrop(player);
}
function keyAction(event) {
  if (event.repeat && [' ', 'Enter', 'Shift', 'f', 'F'].includes(event.key)) return;
  const key = event.key.toLowerCase();
  if (key === ' ' || key === 'escape') {
    event.preventDefault();
    togglePause();
    return;
  }
  if (key === 'r') {
    if (activeGame) startGame();
    return;
  }
  const map = {
    a: ['one', 'left'], d: ['one', 'right'], s: ['one', 'down'], w: ['one', 'rotate'], f: ['one', 'drop'],
  };
  if (gameMode === 'two') {
    Object.assign(map, {
      arrowleft: ['two', 'left'], arrowright: ['two', 'right'], arrowdown: ['two', 'down'], arrowup: ['two', 'rotate'], enter: ['two', 'drop'],
    });
  }
  const binding = map[key];
  if (binding) {
    event.preventDefault();
    act(...binding);
  }
}
function playTone(frequency, duration) {
  if (!soundOn || !audioContext) return;
  const oscillator = audioContext.createOscillator();
  const gain = audioContext.createGain();
  oscillator.type = 'sine';
  oscillator.frequency.value = frequency;
  gain.gain.setValueAtTime(.035, audioContext.currentTime);
  gain.gain.exponentialRampToValueAtTime(.001, audioContext.currentTime + duration);
  oscillator.connect(gain);
  gain.connect(audioContext.destination);
  oscillator.start();
  oscillator.stop(audioContext.currentTime + duration);
}

document.querySelectorAll('.mode-button').forEach((button) => {
  button.addEventListener('click', () => {
    gameMode = button.dataset.mode;
    document.querySelectorAll('.mode-button').forEach(item => item.classList.toggle('active', item === button));
    $('#difficulty-picker').hidden = gameMode !== 'computer';
  });
});
document.querySelectorAll('.difficulty-button').forEach((button) => {
  button.addEventListener('click', () => {
    difficulty = button.dataset.difficulty;
    document.querySelectorAll('.difficulty-button').forEach(item => item.classList.toggle('active', item === button));
  });
});
$('#start-button').addEventListener('click', startGame);
$('#play-again').addEventListener('click', startGame);
$('#pause-button').addEventListener('click', togglePause);
$('#restart-button').addEventListener('click', startGame);
document.addEventListener('keydown', keyAction);
$('#sound-toggle').addEventListener('click', () => {
  soundOn = !soundOn;
  if (soundOn && !audioContext) audioContext = new AudioContext();
  $('.sound-state').textContent = soundOn ? 'ON' : 'OFF';
  $('#sound-toggle').setAttribute('aria-label', soundOn ? 'Mute sound' : 'Enable sound');
  if (soundOn) playTone(620, .08);
});
document.querySelectorAll('.touch-controls button').forEach((button) => {
  let repeatTimer;
  const playerId = button.dataset.player;
  const action = button.dataset.action;
  button.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    act(playerId, action);
    if (action === 'left' || action === 'right' || action === 'down') {
      repeatTimer = window.setInterval(() => act(playerId, action), action === 'down' ? 85 : 130);
    }
  });
  const stop = () => { window.clearInterval(repeatTimer); repeatTimer = null; };
  button.addEventListener('pointerup', stop);
  button.addEventListener('pointercancel', stop);
  button.addEventListener('lostpointercapture', stop);
});
players.one.grid = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
players.two.grid = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
for (const player of Object.values(players)) {
  drawNext(player);
  render(player);
}
requestAnimationFrame(frame);
