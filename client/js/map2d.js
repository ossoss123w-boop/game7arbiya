import { getCharacterSprite, getTreeSprite, getBuildingSprite } from './sprites.js';
import { isMySpyNpc } from './spy.js';

const PIXELS_PER_UNIT = 8;

export function initScene2D(state) {
  const canvas = document.getElementById('scene-2d');
  const ctx = canvas.getContext('2d');

  let W = 0, H = 0;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  let cameraX = 0, cameraZ = 0;      // world units (center of view)
  let zoom = 1.2;
  let terrainCache = null;           // offscreen canvas con terreno estático
  let time = 0;
  let lastEmit = 0;
  let movementTarget = null;         // {x, z}
  let facing = 's';
  let walkPhase = 0;
  let isMoving = false;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    W = rect.width; H = rect.height;
    canvas.width = W * dpr; canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    invalidateTerrain();
  }
  window.addEventListener('resize', resize);
  resize();

  // ── Input: click para mover ──
  canvas.addEventListener('click', (e) => {
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const worldX = (mx - W / 2) / (PIXELS_PER_UNIT * zoom) + cameraX;
    const worldZ = (my - H / 2) / (PIXELS_PER_UNIT * zoom) + cameraZ;
    movementTarget = { x: worldX, z: worldZ };
  });

  // Pan con botón derecho/central
  let dragging = false, lastX = 0, lastY = 0;
  canvas.addEventListener('mousedown', (e) => {
    if (e.button === 1 || e.button === 2) {
      dragging = true; lastX = e.clientX; lastY = e.clientY;
    }
  });
  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const dx = (e.clientX - lastX) / (PIXELS_PER_UNIT * zoom);
    const dz = (e.clientY - lastY) / (PIXELS_PER_UNIT * zoom);
    cameraX -= dx; cameraZ -= dz;
    lastX = e.clientX; lastY = e.clientY;
  });
  window.addEventListener('mouseup', () => dragging = false);
  canvas.addEventListener('contextmenu', e => e.preventDefault());

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoom *= e.deltaY < 0 ? 1.12 : 0.9;
    zoom = Math.max(0.5, Math.min(3.5, zoom));
  }, { passive: false });

  // ── Terreno cacheado ──
  function invalidateTerrain() { terrainCache = null; }

  function buildTerrainCache() {
    if (!state.map) return null;
    const { width, height, tileSize, tiles, heights } = state.map;
    const px = tileSize * PIXELS_PER_UNIT;
    const cw = width * px;
    const ch = height * px;
    const off = document.createElement('canvas');
    off.width = cw; off.height = ch;
    const octx = off.getContext('2d');

    // Colores por bioma
    const colors = {
      0: ['#0a2540', '#0d2f52'],  // deep water (gradient)
      1: ['#1a4d7a', '#2160a0'],  // shallow
      2: ['#d4b483', '#c8a670'],  // sand
      3: ['#4a7d3a', '#55893f'],  // grass
      4: ['#35592a', '#3e6530'],  // forest floor
      5: ['#6b6b6b', '#7a7a7a'],  // rock
      6: ['#e8e8e8', '#f0f0f0']   // snow
    };

    // Ruido determinista por tile (para variación)
    function tileNoise(tx, ty) {
      let h = (tx * 374761393 + ty * 668265263) >>> 0;
      h = (h ^ (h >>> 13)) * 1274126177;
      return ((h >>> 0) % 100) / 100;
    }

    for (let ty = 0; ty < height; ty++) {
      for (let tx = 0; tx < width; tx++) {
        const b = tiles[ty * width + tx];
        const h = heights[ty * width + tx];
        const n = tileNoise(tx, ty);
        const [c1, c2] = colors[b] || colors[3];
        // Sombra según altura
        const shade = b >= 5 ? (0.7 + h * 0.3) : (0.85 + h * 0.15);
        octx.fillStyle = n > 0.5 ? c2 : c1;
        octx.fillRect(tx * px, ty * px, px, px);
        // Sombra suave
        octx.fillStyle = `rgba(0, 0, 0, ${1 - shade})`;
        octx.fillRect(tx * px, ty * px, px, px);
        // Ruido muy sutil
        octx.fillStyle = `rgba(0, 0, 0, ${(n - 0.5) * 0.1})`;
        octx.fillRect(tx * px, ty * px, px, px);
      }
    }

    // Líneas de contorno entre biomas (efecto pixel-art suave)
    octx.strokeStyle = 'rgba(0, 0, 0, 0.15)';
    octx.lineWidth = 1;
    for (let ty = 0; ty < height; ty++) {
      for (let tx = 0; tx < width; tx++) {
        const b = tiles[ty * width + tx];
        if (b === 0 || b === 1) continue;
        if (tx + 1 < width && tiles[ty * width + tx + 1] !== b) {
          octx.beginPath();
          octx.moveTo((tx + 1) * px, ty * px);
          octx.lineTo((tx + 1) * px, (ty + 1) * px);
          octx.stroke();
        }
        if (ty + 1 < height && tiles[(ty + 1) * width + tx] !== b) {
          octx.beginPath();
          octx.moveTo(tx * px, (ty + 1) * px);
          octx.lineTo((tx + 1) * px, (ty + 1) * px);
          octx.stroke();
        }
      }
    }

    return { canvas: off, width: cw, height: ch, px };
  }

  function worldToScreen(wx, wz) {
    return {
      x: (wx - cameraX) * PIXELS_PER_UNIT * zoom + W / 2,
      y: (wz - cameraZ) * PIXELS_PER_UNIT * zoom + H / 2
    };
  }

  function render(dt) {
    time += dt;

    if (!state.map) {
      ctx.fillStyle = '#0a0e1a';
      ctx.fillRect(0, 0, W, H);
      return;
    }

    if (!terrainCache) terrainCache = buildTerrainCache();

    // ── Movimiento local ──
    if (movementTarget && state.localPos) {
      const dx = movementTarget.x - state.localPos.x;
      const dz = movementTarget.z - state.localPos.z;
      const dist = Math.hypot(dx, dz);
      const speed = 8;
      if (dist > 0.2) {
        const step = Math.min(dist, speed * dt);
        const nx = state.localPos.x + (dx / dist) * step;
        const nz = state.localPos.z + (dz / dist) * step;
        // Dirección para el sprite
        if (Math.abs(dx) > Math.abs(dz)) facing = dx > 0 ? 'e' : 'w';
        else facing = dz > 0 ? 's' : 'n';
        state.localPos.x = nx;
        state.localPos.z = nz;
        isMoving = true;
        walkPhase += dt * 8;
        const now = performance.now();
        if (now - lastEmit > 60) {
          state.socket?.emit('player:move', { x: nx, z: nz });
          lastEmit = now;
        }
      } else {
        isMoving = false;
        movementTarget = null;
      }
    }

    // ── Cámara suave ──
    if (state.localPos) {
      cameraX += (state.localPos.x - cameraX) * Math.min(1, dt * 6);
      cameraZ += (state.localPos.z - cameraZ) * Math.min(1, dt * 6);
      state.cameraFollow = { x: cameraX, z: cameraZ };
      state.voice?.setListenerPosition?.(state.localPos.x, state.localPos.z);
    }

    // ── Fondo (fuera del mapa) ──
    ctx.fillStyle = '#050810';
    ctx.fillRect(0, 0, W, H);

    // ── Terreno cacheado ──
    const p = PIXELS_PER_UNIT * zoom;
    const camLeft = cameraX - W / (2 * p);
    const camTop = cameraZ - H / (2 * p);
    const screenLeft = (-state.map.worldSize / 2 - camLeft) * p;
    const screenTop = (-state.map.worldSize / 2 - camTop) * p;
    const drawW = terrainCache.width * (zoom / 1);
    // Escala: terrainCache está a PIXELS_PER_UNIT, nosotros queremos zoom
    const scaleFactor = zoom;
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.scale(scaleFactor, scaleFactor);
    ctx.translate(-cameraX * PIXELS_PER_UNIT, -cameraZ * PIXELS_PER_UNIT);
    ctx.translate(state.map.worldSize / 2 * PIXELS_PER_UNIT, state.map.worldSize / 2 * PIXELS_PER_UNIT);
    ctx.drawImage(terrainCache.canvas, 0, 0);
    ctx.restore();

    // ── Agua animada (overlay) ──
    drawWaterAnimation(ctx, cameraX, cameraZ, zoom, time);

    // ── Árboles ──
    if (state.map.trees) {
      for (const t of state.map.trees) {
        const sp = worldToScreen(t.x, t.z);
        if (sp.x < -80 || sp.x > W + 80 || sp.y < -120 || sp.y > H + 80) continue;
        const tree = getTreeSprite({ variant: t.variant, scale: t.scale });
        ctx.drawImage(tree.canvas, sp.x - tree.w / 2, sp.y - tree.h + 4);
      }
    }

    // ── Bóvedas ──
    if (state.vaults) {
      for (const v of state.vaults) {
        const sp = worldToScreen(v.x, v.z);
        if (sp.x < -100 || sp.x > W + 100) continue;
        drawVault(ctx, sp.x, sp.y, v, zoom);
      }
    }

    // ── Jugadores + NPCs, ordenados por Y ──
    const entities = [];
    if (state.players) {
      for (const pl of state.players.values()) {
        if (pl.hidden) continue;
        if (pl.id === state.socket?.id && state.spy?.active) continue;
        entities.push({ kind: 'player', data: pl, isSelf: pl.id === state.socket?.id });
      }
    }
    if (state.npcs) {
      for (const npc of state.npcs.values()) {
        if (npc.hidden) continue;
        entities.push({ kind: 'npc', data: npc, isSelf: false });
      }
    }
    if (state.guards) {
      for (const g of state.guards) {
        entities.push({ kind: 'guard', data: g, isSelf: false });
      }
    }
    entities.sort((a, b) => a.data.z - b.data.z);

    for (const ent of entities) {
      const e = ent.data;
      const sp = worldToScreen(e.x, e.z);
      if (sp.x < -80 || sp.x > W + 80 || sp.y < -100 || sp.y > H + 100) continue;

      const isLocalPlayer = ent.isSelf;
      const isMineSpy = ent.kind === 'npc' && isMySpyNpc(state, e.id);

      // Reino del jugador (color)
      let color = '#60a5fa';
      let role = 'player';
      if (ent.kind === 'player' && e.kingdomId) {
        const k = state.kingdoms?.get(e.kingdomId);
        if (k) color = k.color;
        if (k && k.leaderId === e.id) role = 'leader';
      } else if (ent.kind === 'npc') {
        color = isMineSpy ? '#a855f7' : '#94a3b8';
        role = 'npc';
      } else if (ent.kind === 'guard') {
        color = e.alert >= 2 ? '#ef4444' : '#eab308';
        role = 'guard';
      }

      const facingStr = e.facing
        ? (Math.abs(e.facing) > 1.5 ? 'n' :
           e.facing > 0.7 ? 'e' : e.facing < -0.7 ? 'w' : 's')
        : 's';

      const facingKey = isLocalPlayer ? facing : facingStr;
      const sprite = getCharacterSprite({ color, role, facing: facingKey, variant: 0 });

      let frameIdx = 0;
      if (isLocalPlayer && isMoving) {
        frameIdx = 1 + (Math.floor(walkPhase) % 2);
      } else if (ent.kind === 'npc' && e.speaking) {
        frameIdx = 0;
      }

      const frame = sprite.frames[frameIdx];
      const scale = zoom;
      const dw = sprite.w * scale;
      const dh = sprite.h * scale;
      ctx.drawImage(frame, sp.x - dw / 2, sp.y - dh + 8 * scale, dw, dh);

      // Nombre
      const name = ent.kind === 'player' ? e.name :
                   ent.kind === 'npc' ? e.name : '🛡️';
      ctx.font = `bold ${Math.max(10, 11 * zoom)}px system-ui`;
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
      ctx.fillText(name, sp.x + 1, sp.y - dh + 6 * scale + 1);
      ctx.fillStyle = ent.kind === 'guard' ? '#fbbf24' :
                      isMineSpy ? '#c4b5fd' : '#e6ecff';
      ctx.fillText(name, sp.x, sp.y - dh + 6 * scale);

      // Indicador de habla
      if (e.speaking) {
        drawSpeakingIndicator(ctx, sp.x + 20 * zoom, sp.y - dh + 20 * zoom, time);
      }
    }

    // ── Efecto día/noche ──
    drawDayNightOverlay(ctx, W, H, time);
  }

  function drawWaterAnimation(ctx, cx, cz, zoom, t) {
    // Solo dibujamos "ondas" sobre las zonas de agua visibles
    if (!state.map) return;
    const map = state.map;
    const p = PIXELS_PER_UNIT * zoom;
    // Coordenadas del mundo visibles
    const leftW = cx - W / (2 * p);
    const topW = cz - H / (2 * p);
    const rightW = cx + W / (2 * p);
    const bottomW = cz + H / (2 * p);
    const tx0 = Math.max(0, Math.floor((leftW + map.worldSize / 2) / map.tileSize));
    const ty0 = Math.max(0, Math.floor((topW + map.worldSize / 2) / map.tileSize));
    const tx1 = Math.min(map.width - 1, Math.floor((rightW + map.worldSize / 2) / map.tileSize));
    const ty1 = Math.min(map.height - 1, Math.floor((bottomW + map.worldSize / 2) / map.tileSize));

    ctx.save();
    ctx.globalAlpha = 0.35;
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const b = map.tiles[ty * map.width + tx];
        if (b !== 0 && b !== 1) continue;
        const wx = (tx - map.width / 2 + 0.5) * map.tileSize;
        const wz = (ty - map.height / 2 + 0.5) * map.tileSize;
        const sp = worldToScreen(wx, wz);
        const tw = map.tileSize * p;
        // Ondas: dos líneas sinusoidales
        ctx.strokeStyle = b === 1 ? 'rgba(120, 180, 240, 0.8)' : 'rgba(80, 140, 200, 0.6)';
        ctx.lineWidth = Math.max(1, 1.5 * zoom);
        ctx.beginPath();
        for (let s = -tw / 2; s <= tw / 2; s += 4) {
          const yOff = Math.sin((s + t * 40 + tx * 100) * 0.3) * 1.5 * zoom;
          if (s === -tw / 2) ctx.moveTo(sp.x + s, sp.y + yOff);
          else ctx.lineTo(sp.x + s, sp.y + yOff);
        }
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function drawVault(ctx, x, y, v, zoom) {
    const s = 20 * zoom;
    // Base
    ctx.fillStyle = v.alarm ? '#7f1d1d' : '#334155';
    ctx.fillRect(x - s, y - s * 0.7, s * 2, s *
