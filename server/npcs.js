import fs from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { BIOME, getBiomeAt, isWalkable } from './mapgen.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

let config = {
  names: ['Aldeano', 'Campesino', 'Mercader', 'Viajero', 'Artesano', 'Guardián', 'Pescador', 'Herrero'],
  count: 6,
  speed: 1.6,
  patrolRadius: 8
};
try {
  config = { ...config, ...JSON.parse(fs.readFileSync(join(__dirname, 'data', 'npcs.json'), 'utf8')) };
} catch {}

let nextId = 1;

// Busca tile de pradera/arena válido
function randomLandTile(room) {
  const map = room.map;
  for (let attempt = 0; attempt < 100; attempt++) {
    const tx = Math.floor(Math.random() * map.width);
    const ty = Math.floor(Math.random() * map.height);
    const b = map.tiles[ty * map.width + tx];
    if (b === BIOME.GRASS || b === BIOME.SAND) {
      return {
        x: (tx - map.width / 2 + 0.5) * map.tileSize,
        z: (ty - map.height / 2 + 0.5) * map.tileSize
      };
    }
  }
  return { x: 0, z: 0 };
}

function pickName() {
  return config.names[Math.floor(Math.random() * config.names.length)];
}

export function createNpc(room, overrides = {}) {
  const pos = overrides.x !== undefined
    ? { x: overrides.x, z: overrides.z }
    : randomLandTile(room);
  const npc = {
    id: `npc-${nextId++}`,
    name: overrides.name || pickName(),
    x: pos.x, z: pos.z,
    facing: 0,
    hidden: false,
    speaking: false,
    _isNpc: true,
    _playerId: null,
    _playerName: null,
    _patrol: {
      x0: pos.x, z0: pos.z,
      radius: config.patrolRadius,
      phase: Math.random() * Math.PI * 2,
      speed: config.speed
    }
  };
  room.npcs.set(npc.id, npc);
  return npc;
}

export function initializeNpcs(room) {
  for (let i = 0; i < config.count; i++) createNpc(room);
}

export function createSpyNpc(room, playerId, playerName) {
  // Spawnear cerca del jugador para que no aparezca al otro lado del mundo
  const p = room.players.get(playerId);
  let pos;
  if (p && isWalkable(room.map, p.x + 4, p.z + 4)) {
    pos = { x: p.x + 4, z: p.z + 4 };
  } else {
    pos = randomLandTile(room);
  }
  const npc = {
    id: `npc-${nextId++}`,
    name: pickName(),
    x: pos.x, z: pos.z,
    facing: 0,
    hidden: false,
    speaking: false,
    _isNpc: false,
    _playerId: playerId,
    _playerName: playerName,
    _patrol: null
  };
  room.npcs.set(npc.id, npc);
  return npc;
}

export function findSpyNpc(room, playerId) {
  for (const npc of room.npcs.values()) {
    if (npc._isNpc === false && npc._playerId === playerId) return npc;
  }
  return null;
}

export function findNpcById(room, npcId) { return room.npcs.get(npcId) || null; }

// SERIALIZACIÓN PÚBLICA: elimina campos internos
export function publicNpc(npc) {
  return {
    id: npc.id, name: npc.name,
    x: npc.x, z: npc.z,
    facing: npc.facing || 0,
    hidden: npc.hidden || false,
    speaking: npc.speaking || false
  };
}
export function publicNpcList(room) {
  return Array.from(room.npcs.values()).map(publicNpc);
}

// Tick IA: solo NPCs reales, con validación de mapa
export function tickNpcs(room, dt) {
  const now = Date.now() / 1000;
  for (const npc of room.npcs.values()) {
    if (!npc._isNpc) continue;
    if (npc.hidden) continue;
    const p = npc._patrol;
    if (!p) continue;
    const targetX = p.x0 + Math.cos(now * 0.25 + p.phase) * p.radius;
    const targetZ = p.z0 + Math.sin(now * 0.25 + p.phase) * p.radius;
    const dx = targetX - npc.x;
    const dz = targetZ - npc.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.2) {
      const nx = npc.x + (dx / dist) * p.speed * dt;
      const nz = npc.z + (dz / dist) * p.speed * dt;
      // Validar que no entre en agua
      if (isWalkable(room.map, nx, nz)) {
        npc.x = nx; npc.z = nz;
        npc.facing = Math.atan2(dx, dz);
      } else {
        // Girar en redondo
        p.phase += 0.5;
      }
    }
  }
}

export function effectivePosition(room, playerId) {
  const spy = findSpyNpc(room, playerId);
  if (spy) return { x: spy.x, z: spy.z, entityId: spy.id };
  const player = room.players.get(playerId);
  return { x: player?.x || 0, z: player?.z || 0, entityId: playerId };
}

export function movePlayerOrSpy(room, playerId, x, z) {
  // Validación de mapa
  if (!isWalkable(room.map, x, z)) return { type: 'blocked' };
  const spy = findSpyNpc(room, playerId);
  if (spy) {
    const dx = x - spy.x, dz = z - spy.z;
    spy.facing = Math.atan2(dx, dz);
    spy.x = x; spy.z = z;
    return { type: 'npc', entityId: spy.id, x, z, facing: spy.facing };
  }
  const p = room.players.get(playerId);
  if (p) {
    const dx = x - p.x, dz = z - p.z;
    p.facing = Math.atan2(dx, dz);
    p.x = x; p.z = z;
    return { type: 'player', entityId: playerId, x, z, facing: p.facing };
  }
  return { type: 'noop' };
}
