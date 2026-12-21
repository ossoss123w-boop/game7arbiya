// Sprites procedurales dibujados a canvas offscreen.
// Cacheado por clave. Ningún asset externo.

const cache = new Map();

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

// ── Personaje (jugador / NPC / guardia) ──
// size: alto en px. Devuelve {frames: [canvasIdle, canvasWalk1, canvasWalk2], w, h}
export function getCharacterSprite({
  color = '#60a5fa',
  role = 'player',       // 'player' | 'npc' | 'guard' | 'spy'
  facing = 's',          // 'n' | 's' | 'e' | 'w'
  variant = 0
}) {
  const key = `char|${color}|${role}|${facing}|${variant}`;
  if (cache.has(key)) return cache.get(key);

  const W = 48, H = 72;
  const frames = [];

  for (let frame = 0; frame < 3; frame++) {
    const c = makeCanvas(W, H);
    const ctx = c.getContext('2d');
    drawCharacter(ctx, W, H, { color, role, facing, variant, frame });
    frames.push(c);
  }

  const result = { frames, w: W, h: H };
  cache.set(key, result);
  return result;
}

function drawCharacter(ctx, W, H, { color, role, facing, variant, frame }) {
  ctx.clearRect(0, 0, W, H);

  const cx = W / 2;
  const bottom = H - 6;

  // Sombra
  ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.beginPath();
  ctx.ellipse(cx, bottom, 14, 5, 0, 0, Math.PI * 2);
  ctx.fill();

  // Animación: caminar alterna piernas, idle = bob sutil
  const walk = frame > 0;
  const legSwing = frame === 1 ? 4 : frame === 2 ? -4 : 0;
  const bob = walk ? (frame === 1 ? -1 : 1) : Math.sin(Date.now() / 400) * 0.5;

  // ── Piernas ──
  const legY = bottom - 4 + bob;
  ctx.fillStyle = '#3a2a1a';
  ctx.fillRect(cx - 10 + legSwing, legY - 12, 6, 12);
  ctx.fillRect(cx + 4 - legSwing, legY - 12, 6, 12);

  // ── Cuerpo (túnica) ──
  const bodyTop = legY - 32;
  const bodyBottom = legY - 8;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx - 12, bodyBottom);
  ctx.lineTo(cx - 10, bodyTop);
  ctx.lineTo(cx + 10, bodyTop);
  ctx.lineTo(cx + 12, bodyBottom);
  ctx.closePath();
  ctx.fill();

  // Borde
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.5)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Cinturón
  ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.fillRect(cx - 10, bodyTop + 12, 20, 2);

  // ── Cabeza ──
  const headY = bodyTop - 8;
  const headR = 9;
  ctx.fillStyle = '#f5c9a3';
  ctx.beginPath();
  ctx.arc(cx, headY, headR, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Pelo (según variant)
  ctx.fillStyle = variant % 2 === 0 ? '#3a2a1a' : '#5c3a1e';
  if (facing !== 'n') {
    ctx.beginPath();
    ctx.arc(cx, headY - 2, headR, Math.PI, 0);
    ctx.fill();
    ctx.fillRect(cx - headR, headY - 2, headR * 2, 3);
  } else {
    // de espaldas: pelo cubre todo
    ctx.beginPath();
    ctx.arc(cx, headY, headR, 0, Math.PI * 2);
    ctx.fill();
  }

  // Ojos (solo si no es de espaldas)
  if (facing !== 'n') {
    ctx.fillStyle = '#000';
    if (facing === 'e') {
      ctx.fillRect(cx + 2, headY - 2, 2, 2);
      ctx.fillRect(cx + 6, headY - 2, 2, 2);
    } else if (facing === 'w') {
      ctx.fillRect(cx - 8, headY - 2, 2, 2);
      ctx.fillRect(cx - 4, headY - 2, 2, 2);
    } else {
      ctx.fillRect(cx - 4, headY - 2, 2, 2);
      ctx.fillRect(cx + 2, headY - 2, 2, 2);
    }
  }

  // ── Roles especiales ──
  if (role === 'guard') {
    // Casco metálico
    ctx.fillStyle = '#94a3b8';
    ctx.beginPath();
    ctx.arc(cx, headY - 3, headR + 2, Math.PI, 0);
    ctx.fill();
    ctx.fillRect(cx - headR - 2, headY - 3, headR * 2 + 4, 4);
    // Lanza
    ctx.fillStyle = '#64748b';
    ctx.fillRect(cx + 14, bodyTop - 8, 2, 40);
    ctx.fillStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.moveTo(cx + 15, bodyTop - 14);
    ctx.lineTo(cx + 11, bodyTop - 8);
    ctx.lineTo(cx + 19, bodyTop - 8);
    ctx.closePath();
    ctx.fill();
  } else if (role === 'spy') {
    // Capucha
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(cx, headY, headR + 3, Math.PI, 0);
    ctx.fill();
    ctx.fillRect(cx - headR - 3, headY, headR * 2 + 6, 4);
  } else if (variant === 3 || role === 'npc') {
    // NPC: sombrero pequeño
    ctx.fillStyle = '#78350f';
    ctx.fillRect(cx - 8, headY - headR - 2, 16, 3);
    ctx.fillRect(cx - 5, headY - headR - 6, 10, 4);
  }

  // ── Corona para rey ──
  if (role === 'leader') {
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.moveTo(cx - 9, headY - headR);
    ctx.lineTo(cx - 7, headY - headR - 6);
    ctx.lineTo(cx - 3, headY - headR - 3);
    ctx.lineTo(cx, headY - headR - 8);
    ctx.lineTo(cx + 3, headY - headR - 3);
    ctx.lineTo(cx + 7, headY - headR - 6);
    ctx.lineTo(cx + 9, headY - headR);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#92400e';
    ctx.stroke();
  }
}

// ── Árbol ──
export function getTreeSprite({ variant = 0, scale = 1 }) {
  const key = `tree|${variant}|${scale.toFixed(2)}`;
  if (cache.has(key)) return cache.get(key);

  const W = 48 * scale, H = 72 * scale;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  const cx = W / 2, bottom = H - 4;

  // Sombra
  ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.beginPath();
  ctx.ellipse(cx, bottom, W * 0.35, H * 0.08, 0, 0, Math.PI * 2);
  ctx.fill();

  // Tronco
  ctx.fillStyle = '#5c3a1e';
  ctx.fillRect(cx - W * 0.08, bottom - H * 0.35, W * 0.16, H * 0.32);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.4)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(cx - W * 0.08, bottom - H * 0.35, W * 0.16, H * 0.32);

  // Follaje (varios círculos)
  const green = ['#3d6b2a', '#4a7d2f', '#35592a'][variant % 3];
  const light = ['#5a8a3a', '#6a9a3a', '#4d7a34'][variant % 3];
  ctx.fillStyle = green;
  ctx.beginPath();
  ctx.arc(cx, bottom - H * 0.55, W * 0.34, 0, Math.PI * 2);
  ctx.arc(cx - W * 0.15, bottom - H * 0.45, W * 0.28, 0, Math.PI * 2);
  ctx.arc(cx + W * 0.15, bottom - H * 0.45, W * 0.28, 0, Math.PI * 2);
  ctx.fill();

  // Highlights
  ctx.fillStyle = light;
  ctx.beginPath();
  ctx.arc(cx - W * 0.08, bottom - H * 0.65, W * 0.18, 0, Math.PI * 2);
  ctx.fill();

  // Contorno suave
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.3)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, bottom - H * 0.55, W * 0.34, 0, Math.PI * 2);
  ctx.stroke();

  const result = { canvas: c, w: W, h: H };
  cache.set(key, result);
  return result;
}

// ── Construcción (edificios) ──
export function getBuildingSprite({ kind = 'townhall', color = '#f59e0b', icon = '🏠', size = 1 }) {
  const key = `building|${kind}|${color}|${icon}|${size}`;
  if (cache.has(key)) return cache.get(key);

  const S = 64 * size;
  const c = makeCanvas(S, S * 1.1);
  const ctx = c.getContext('2d');
  const cx = S / 2, bottom = S * 1.05;

  // Sombra
  ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.beginPath();
  ctx.ellipse(cx, bottom, S * 0.4, S * 0.1, 0, 0, Math.PI * 2);
  ctx.fill();

  // Cuerpo
  const bodyW = S * 0.75, bodyH = S * 0.55;
  ctx.fillStyle = color;
  ctx.fillRect(cx - bodyW / 2, bottom - bodyH, bodyW, bodyH);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.5)';
  ctx.lineWidth = 2;
  ctx.strokeRect(cx - bodyW / 2, bottom - bodyH, bodyW, bodyH);

  // Techo
  ctx.fillStyle = '#7c2d12';
  ctx.beginPath();
  ctx.moveTo(cx - bodyW / 2 - 6, bottom - bodyH);
  ctx.lineTo(cx, bottom - bodyH - S * 0.25);
  ctx.lineTo(cx + bodyW / 2 + 6, bottom - bodyH);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Icono
  ctx.font = `${Math.floor(S * 0.32)}px system-ui`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(icon, cx, bottom - bodyH / 2);

  const result = { canvas: c, w: S, h: S * 1.1 };
  cache.set(key, result);
  return result;
}

export function clearSpriteCache() { cache.clear(); }
