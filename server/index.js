// ── IMPORTS nuevos ──
import { generateMap, isWalkable } from './mapgen.js';
import rooms from './rooms.js'; // ahora genera mapa al crear

// ── En room:join: añadir el mapa al payload inicial ──
// Justo después de los campos existentes en cb?.({...}):
        cb?.({
          ok: true,
          room: rooms.serialize(room, /*includeMap=*/true), // ← incluye room.map
          map: room.map,                                   // ← alias directo
          // ...resto de campos de Sprint 2/3/4/5 sin cambios:
          content,
          kingdom: publicKingdom(kingdom),
          kingdoms: Array.from(room.kingdoms.values()).map(publicKingdom),
          wars: listWars(room),
          contracts: listAvailable(loadContracts()),
          npcs: publicNpcList(room),
          voiceSources: voiceSourcesForRoom(room),
          vaults: publicVaultList(room),
          guards: publicGuardList(room),
          hideoutsVisible: visibleHideouts(room, socket.id),
          family: publicFamily(family),
          myPlots: listPlotsByPlotter(room, kingdom.id),
          plotsAgainstMe: listPlotsAgainst(room, kingdom.id),
          markets: publicMarketList(room)
        });

// ── Handler player:move: usa movePlayerOrSpy que ya valida mapa ──
  socket.on('player:move', ({ x, z }) => {
    const roomId = socket.data.roomId;
    if (!roomId) return;
    const room = rooms.get(roomId);
    if (!room) return;
    const result = movePlayerOrSpy(room, socket.id, x, z);
    if (result.type === 'blocked') return; // intento de entrar en agua / fuera de mapa
    if (result.type === 'npc') {
      socket.to(roomId).emit('npc:moved', {
        id: result.entityId, x: result.x, z: result.z, facing: result.facing
      });
    } else if (result.type === 'player') {
      socket.to(roomId).emit('player:moved', {
        id: socket.id, x: result.x, z: result.z, facing: result.facing
      });
    }
  });

// ── También hay que añadir `facing` a la serialización de jugadores ──
// En rooms.serialize() ya lo incluimos arriba.

// ── NPC tick: llamar a tickNpcs con dt (ya existe en Sprint 3) ──
// Emitir también facing en npcs:moved:
    if (changes.length) {
      io.to(room.id).emit('npcs:moved', changes.map(c => ({
        id: c.id, x: c.x, z: c.z, facing: c.facing
      })));
    }
