import { generateMap, isWalkable } from './mapgen.js';

const rooms = new Map();
let nextRoomId = 1;

function ensure(roomId) {
  if (!rooms.has(roomId)) {
    const map = generateMap(roomId);
    rooms.set(roomId, {
      id: roomId,
      map,
      players: new Map(),
      npcs: new Map(),
      guards: new Map(),
      vaults: new Map(),
      hideouts: new Map(),
      ownedHideouts: new Map(),
      kingdoms: new Map(),
      families: new Map(),
      plots: new Map(),
      bets: new Map(),
      wars: new Set(),
      createdAt: Date.now()
    });
  }
  return rooms.get(roomId);
}

export default {
  create() {
    const id = `room-${nextRoomId++}`;
    ensure(id);
    return id;
  },
  join(roomId, socketId, name) {
    const room = ensure(roomId);
    // Spawn: primer spawn libre
    const spawn = room.map.spawns[(room.players.size) % room.map.spawns.length];
    room.players.set(socketId, {
      id: socketId, name, x: spawn.x, z: spawn.z,
      kingdomId: null, hidden: false, speaking: false
    });
    return room;
  },
  leave(roomId, socketId) {
    const room = rooms.get(roomId);
    if (!room) return;
    room.players.delete(socketId);
    for (const [npcId, npc] of room.npcs) {
      if (npc._playerId === socketId) { room.npcs.delete(npcId); break; }
    }
    if (room.players.size === 0) rooms.delete(roomId);
  },
  movePlayer(roomId, socketId, x, z) {
    const room = rooms.get(roomId);
    if (!room) return;
    // Validación de mapa server-side (anti-cheat)
    if (!isWalkable(room.map, x, z)) return;
    const p = room.players.get(socketId);
    if (p) { p.x = x; p.z = z; }
  },
  get(roomId) { return rooms.get(roomId); },
  all() { return rooms; },
  list() {
    return Array.from(rooms.values()).map(r => ({
      id: r.id,
      playerCount: r.players.size,
      npcCount: r.npcs.size,
      kingdomCount: r.kingdoms.size,
      warCount: r.wars.size,
      createdAt: r.createdAt
    }));
  },
  serialize(room, includeMap = false) {
    if (!room) return null;
    const out = {
      id: room.id,
      createdAt: room.createdAt,
      players: Array.from(room.players.values()).map(p => ({
        id: p.id, name: p.name, x: p.x, z: p.z,
        hidden: p.hidden || false,
        speaking: p.speaking || false,
        kingdomId: p.kingdomId
      }))
    };
    if (includeMap) out.map = room.map;
    return out;
  }
};
