import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import fs from 'fs';

import rooms from './rooms.js';
import adminRouter from './admin.js';
import {
  createKingdom, publicKingdom, findKingdomOfPlayer,
  canAfford, spend, addResources
} from './kingdoms.js';
import { resolveCombat } from './combat.js';
import { declareWar, makePeace, areAtWar, listWars, warKey } from './war.js';
import {
  loadContracts, listAvailable, acceptContract, evaluateProgress, claimContract
} from './contracts.js';
import { startEconomyTick } from './economy.js';
import {
  initializeNpcs, createSpyNpc, findSpyNpc,
  publicNpc, publicNpcList, tickNpcs, effectivePosition, movePlayerOrSpy
} from './npcs.js';
import {
  initializeVaults, publicVaultList, getVaultContents, attemptTheft, tickAlarms
} from './vaults.js';
import { initializeGuards, publicGuardList, tickGuards } from './guards.js';
import {
  initializeHideouts, visibleHideouts, placeOwnHideout,
  startHideoutProximityCheck, canEnterHideout
} from './hideouts.js';
import {
  createFamily, publicFamily, findFamily, familyDefenseBonus
} from './families.js';
import {
  createPlot, advancePlot, publicPlot, listPlotsByPlotter, listPlotsAgainst
} from './murder.js';
import {
  publicMarketList, placeBet, resolveMarket, createWarMarket, createMurderMarket
} from './betting.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: true, credentials: true } });

const DATA_DIR = join(__dirname, 'data');
const CLIENT_DIR = join(__dirname, '..', 'client');

const content = { units: {}, buildings: {}, events: [] };
let kingdomConfig = {
  baseIncomePerTick: { gold: 10, food: 8, wood: 5 },
  tickSeconds: 30,
  startingResources: { gold: 500, food: 300, wood: 200 },
  startingArmy: { scout: 3, knight: 2 },
  startingBuildings: { townhall: 1 },
  defenseBonus: 1.2,
  plunderRatio: 0.2
};

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(join(DATA_DIR, file), 'utf8')); }
  catch { return fallback; }
}
function loadAll() {
  content.units = readJson('units.json', {});
  content.buildings = readJson('buildings.json', {});
  content.events = readJson('events.json', []);
  kingdomConfig = { ...kingdomConfig, ...readJson('kingdoms.json', {}) };
  loadContracts();
}
function saveContent() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(join(DATA_DIR, 'units.json'), JSON.stringify(content.units, null, 2));
  fs.writeFileSync(join(DATA_DIR, 'buildings.json'), JSON.stringify(content.buildings, null, 2));
  fs.writeFileSync(join(DATA_DIR, 'events.json'), JSON.stringify(content.events, null, 2));
}
loadAll();

app.use(express.json());
app.use(express.static(CLIENT_DIR));
app.locals.content = content;
app.locals.saveContent = saveContent;
app.locals.io = io;
app.locals.rooms = rooms;

app.use('/api/admin', adminRouter);
app.get('/api/rooms', (_req, res) => res.json(rooms.list()));

// ────────────────────────────────────────────────
// Helpers
// ────────────────────────────────────────────────
function pushKingdom(roomId, kingdom) {
  if (!kingdom) return;
  io.to(`kingdom:${kingdom.id}`).emit('kingdom:state', publicKingdom(kingdom));
}

function broadcastKingdoms(roomId) {
  const room = rooms.get(roomId);
  if (!room) return;
  const kingdoms = Array.from(room.kingdoms.values()).map(publicKingdom);
  io.to(roomId).emit('kingdoms:update', { kingdoms, wars: listWars(room) });
}

function broadcastNpcs(roomId) {
  const room = rooms.get(roomId);
  if (!room) return;
  io.to(roomId).emit('npcs:update', publicNpcList(room));
}

function voiceSourcesForRoom(room) {
  const sources = [];
  for (const player of room.players.values()) {
    const spy = findSpyNpc(room, player.id);
    const pos = spy
      ? { x: spy.x, z: spy.z, entityId: spy.id }
      : { x: player.x, z: player.z, entityId: player.id };
    sources.push({
      peerId: player.id,
      entityId: pos.entityId,
      x: pos.x,
      z: pos.z,
      volume: 1
    });
  }
  return sources;
}

function broadcastVoiceSources(roomId) {
  const room = rooms.get(roomId);
  if (!room) return;
  io.to(roomId).emit('voice:sources', voiceSourcesForRoom(room));
}

function emitEvents(roomId, events) {
  const room = rooms.get(roomId);
  if (!room) return;
  for (const ev of events) {
    content.events.push({
      id: `ev-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      ts: Date.now(),
      ...ev
    });
    io.to(roomId).emit('event:new', ev);
  }
  saveContent();
}

// ────────────────────────────────────────────────
// Socket.io
// ────────────────────────────────────────────────
io.on('connection', (socket) => {
  console.log('[socket] connect', socket.id);

  // ── Entrar a la sala ──
  socket.on('room:join', ({ roomId, name }, cb) => {
    const safeName = String(name || 'Anónimo').slice(0, 20);
    const room = rooms.join(roomId, socket.id, safeName);
    if (!room) return cb?.({ ok: false, error: 'Room not found' });

    if (room.npcs.size === 0) initializeNpcs(room);
    initializeVaults(room);
    initializeGuards(room);
    initializeHideouts(room);

    let kingdom = findKingdomOfPlayer(room, socket.id);
    if (!kingdom) {
      kingdom = createKingdom(room, socket.id, safeName, {
        startingResources: kingdomConfig.startingResources,
        startingArmy: kingdomConfig.startingArmy,
        startingBuildings: kingdomConfig.startingBuildings,
        defenseBonus: kingdomConfig.defenseBonus
      });
      const p = room.players.get(socket.id);
      if (p) p.kingdomId = kingdom.id;
    }

    socket.join(`kingdom:${kingdom.id}`);
    socket.join(roomId);
    socket.data.roomId = roomId;
    socket.data.name = safeName;
    socket.data.kingdomId = kingdom.id;

    let family = findFamily(room, kingdom.id);
    if (!family) family = createFamily(room, kingdom, safeName);

    const player = room.players.get(socket.id);
    const spawn = player ? { x: player.x, z: player.z } : { x: 0, z: 0 };

    cb?.({
      ok: true,
      room: rooms.serialize(room, true),
      map: room.map,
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

    socket.to(roomId).emit('player:joined', {
      id: socket.id,
      name: safeName,
      x: spawn.x,
      z: spawn.z,
      kingdomId: kingdom.id,
      hidden: false,
      speaking: false
    });

    io.to(roomId).emit('room:update', rooms.serialize(room));
    broadcastKingdoms(roomId);
    broadcastNpcs(roomId);
    broadcastVoiceSources(roomId);
    io.to(roomId).emit('vaults:update', publicVaultList(room));
    io.to(roomId).emit('guards:update', publicGuardList(room));
    io.to(roomId).emit('markets:update', publicMarketList(room));

    emitEvents(roomId, [{
      title: '🛡️ Nuevo reino',
      message: `${kingdom.name} ha entrado al mundo.`,
      severity: 'info'
    }]);
  });

  // ── Movimiento ──
  socket.on('player:move', ({ x, z }) => {
    const roomId = socket.data.roomId;
    if (!roomId) return;
    const room = rooms.get(roomId);
    if (!room) return;

    const result = movePlayerOrSpy(room, socket.id, x, z);
    if (!result || result.type === 'blocked') return;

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

  // ── Spy ──
  socket.on('spy:enter', (_data, cb) => {
    const roomId = socket.data.roomId;
    if (!roomId) return cb?.({ ok: false, error: 'No estás en una sala' });
    const room = rooms.get(roomId);
    if (!room) return cb?.({ ok: false, error: 'Sala no encontrada' });

    if (findSpyNpc(room, socket.id)) {
      return cb?.({ ok: false, error: 'Ya estás en modo sigilo' });
    }

    const spyNpc = createSpyNpc(room, socket.id, socket.data.name || 'Anónimo');
    io.to(roomId).emit('npc:spawned', publicNpc(spyNpc));

    // Ocultar la entidad "jugador" para que otros no vean duplicado
    socket.to(roomId).emit('player:left', { id: socket.id });

    cb?.({
      ok: true,
      npcId: spyNpc.id,
      spawn: { x: spyNpc.x, z: spyNpc.z }
    });
    broadcastVoiceSources(roomId);
  });

  socket.on('spy:exit', (_data, cb) => {
    const roomId = socket.data.roomId;
    if (!roomId) return cb?.({ ok: false, error: 'No estás en una sala' });
    const room = rooms.get(roomId);
    if (!room) return cb?.({ ok: false, error: 'Sala no encontrada' });

    const spyNpc = findSpyNpc(room, socket.id);
    if (!spyNpc) return cb?.({ ok: false, error: 'No estás en modo sigilo' });

    room.npcs.delete(spyNpc.id);
    io.to(roomId).emit('npc:despawned', { id: spyNpc.id });

    const player = room.players.get(socket.id);
    const pos = player ? { x: player.x, z: player.z } : { x: 0, z: 0 };

    io.to(roomId).emit('player:joined', {
      id: socket.id,
      name: socket.data.name,
      x: pos.x,
      z: pos.z,
      kingdomId: socket.data.kingdomId,
      hidden: false,
      speaking: false
    });

    cb?.({ ok: true, position: pos });
    broadcastVoiceSources(roomId);
  });

  // ── Escondites ──
  socket.on('hideout:enter', (_data, cb) => {
    const roomId = socket.data.roomId;
    if (!roomId) return cb?.({ ok: false, error: 'No estás en una sala' });
    const room = rooms.get(roomId);
    if (!room) return cb?.({ ok: false, error: 'Sala no encontrada' });

    const pos = effectivePosition(room, socket.id);
    const validation = canEnterHideout(room, socket.id, pos);
    if (!validation.ok) return cb?.(validation);

    const player = room.players.get(socket.id);
    if (player) player.hidden = true;
    const spy = findSpyNpc(room, socket.id);
    if (spy) spy.hidden = true;

    io.to(roomId).emit('player:hidden', { id: socket.id, hidden: true });
    if (spy) io.to(roomId).emit('npc:hidden', { id: spy.id, hidden: true });

    cb?.({ ok: true });
  });

  socket.on('hideout:exit', (_data, cb) => {
    const roomId = socket.data.roomId;
    if (!roomId) return cb?.({ ok: false, error: 'No estás en una sala' });
    const room = rooms.get(roomId);
    if (!room) return cb?.({ ok: false, error: 'Sala no encontrada' });

    const player = room.players.get(socket.id);
    if (player) player.hidden = false;
    const spy = findSpyNpc(room, socket.id);
    if (spy) spy.hidden = false;

    io.to(roomId).emit('player:hidden', { id: socket.id, hidden: false });
    if (spy) io.to(roomId).emit('npc:hidden', { id: spy.id, hidden: false });
    cb?.({ ok: true });
  });

  socket.on('hideout:place', ({ x, z }, cb) => {
    const roomId = socket.data.roomId;
    if (!roomId) return cb?.({ ok: false, error: 'No estás en una sala' });
    const room = rooms.get(roomId);
    if (!room) return cb?.({ ok: false, error: 'Sala no encontrada' });
    const kingdom = room.kingdoms.get(socket.data.kingdomId);
    if (!kingdom) return cb?.({ ok: false, error: 'Reino no encontrado' });

    const pos = effectivePosition(room, socket.id);
    const dist = Math.hypot(pos.x - x, pos.z - z);
    if (dist > 4) return cb?.({ ok: false, error: 'Debes estar en el lugar para construir el escondite' });

    const result = placeOwnHideout(room, socket.id, kingdom, x, z, { gold: 150 });
    if (!result.ok) return cb?.(result);

    pushKingdom(roomId, kingdom);
    broadcastKingdoms(roomId);
    socket.emit('hideouts:update', visibleHideouts(room, socket.id));
    cb?.({ ok: true, hideout: result.hideout });
  });

  // ── Voz ──
  socket.on('voice:speaking', ({ speaking }) => {
    const roomId = socket.data.roomId;
    if (!roomId) return;
    const room = rooms.get(roomId);
    if (!room) return;

    const spy = findSpyNpc(room, socket.id);
    if (spy) {
      spy.speaking = !!speaking;
      io.to(roomId).emit('npc:speaking', { id: spy.id, speaking: !!speaking });
    } else {
      const player = room.players.get(socket.id);
      if (player) player.speaking = !!speaking;
      io.to(roomId).emit('player:speaking', { id: socket.id, speaking: !!speaking });
    }
    broadcastVoiceSources(roomId);
  });

  socket.on('voice:offer', ({ to, offer }) => {
    io.to(to).emit('voice:offer', { from: socket.id, offer });
  });
  socket.on('voice:answer', ({ to, answer }) => {
    io.to(to).emit('voice:answer', { from: socket.id, answer });
  });
  socket.on('voice:ice', ({ to, candidate }) => {
    io.to(to).emit('voice:ice', { from: socket.id, candidate });
  });

  // ── Reino: reclutar / construir ──
  socket.on('kingdom:recruit', ({ unitId, count }, cb) => {
    const roomId = socket.data.roomId;
    if (!roomId) return cb?.({ ok: false, error: 'No estás en una sala' });
    const room = rooms.get(roomId);
    if (!room) return cb?.({ ok: false, error: 'Sala no encontrada' });
    const k = room.kingdoms.get(socket.data.kingdomId);
    if (!k) return cb?.({ ok: false, error: 'Reino no encontrado' });

    const unit = content.units[unitId];
    if (!unit) return cb?.({ ok: false, error: 'Unidad desconocida' });
    const n = Math.max(1, Math.floor(count || 1));
    const cost = {};
    for (const key of ['gold', 'food', 'wood']) {
      cost[key] = (unit.cost?.[key] || 0) * n;
    }
    if (!canAfford(k, cost)) return cb?.({ ok: false, error: 'Recursos insuficientes' });

    spend(k, cost);
    k.army[unitId] = (k.army[unitId] || 0) + n;
    k.counters.recruited += n;

    const done = evaluateProgress(k);
    pushKingdom(roomId, k);
    broadcastKingdoms(roomId);
    cb?.({ ok: true, army: k.army, resources: k.resources, completedContracts: done });
  });

  socket.on('kingdom:build', ({ buildingId }, cb) => {
    const roomId = socket.data.roomId;
    if (!roomId) return cb?.({ ok: false, error: 'No estás en una sala' });
    const room = rooms.get(roomId);
    if (!room) return cb?.({ ok: false, error: 'Sala no encontrada' });
    const k = room.kingdoms.get(socket.data.kingdomId);
    if (!k) return cb?.({ ok: false, error: 'Reino no encontrado' });

    const b = content.buildings[buildingId];
    if (!b) return cb?.({ ok: false, error: 'Edificio desconocido' });
    if (!canAfford(k, b.cost)) return cb?.({ ok: false, error: 'Recursos insuficientes' });

    spend(k, b.cost);
    k.buildings[buildingId] = (k.buildings[buildingId] || 0) + 1;
    k.counters.buildingsBuilt++;

    const done = evaluateProgress(k);
    pushKingdom(roomId, k);
    broadcastKingdoms(roomId);
    cb?.({ ok: true, buildings: k.buildings, resources: k.resources, completedContracts: done });
  });

  // ── Guerra ──
  socket.on('war:declare', ({ targetKingdomId }, cb) => {
    const roomId = socket.data.roomId;
    if (!roomId) return cb?.({ ok: false, error: 'No estás en una sala' });
    const room = rooms.get(roomId);
    if (!room) return cb?.({ ok: false, error: 'Sala no encontrada' });

    const result = declareWar(room, socket.data.kingdomId, targetKingdomId);
    if (!result.ok) return cb?.(result);

    const a = room.kingdoms.get(socket.data.kingdomId);
    const b = room.kingdoms.get(targetKingdomId);
    const doneA = evaluateProgress(a);

    // Crear mercado de apuestas sobre la guerra
    createWarMarket(room, warKey(a.id, b.id), a, b);
    io.to(roomId).emit('markets:update', publicMarketList(room));

    pushKingdom(roomId, a);
    pushKingdom(roomId, b);
    broadcastKingdoms(roomId);

    emitEvents(roomId, [{
      title: '⚔️ Guerra declarada',
      message: `${a.name} ha declarado la guerra a ${b.name}.`,
      severity: 'danger'
    }]);
    cb?.({ ok: true, completedContracts: doneA });
  });

  socket.on('war:peace', ({ targetKingdomId }, cb) => {
    const roomId = socket.data.roomId;
    if (!roomId) return cb?.({ ok: false, error: 'No estás en una sala' });
    const room = rooms.get(roomId);
    if (!room) return cb?.({ ok: false, error: 'Sala no encontrada' });

    const result = makePeace(room, socket.data.kingdomId, targetKingdomId);
    if (!result.ok) return cb?.(result);

    const a = room.kingdoms.get(socket.data.kingdomId);
    const b = room.kingdoms.get(targetKingdomId);

    pushKingdom(roomId, a);
    pushKingdom(roomId, b);
    broadcastKingdoms(roomId);

    emitEvents(roomId, [{
      title: '🕊️ Paz firmada',
      message: `${a.name} y ${b.name} han firmado la paz.`,
      severity: 'info'
    }]);
    cb?.({ ok: true });
  });

  socket.on('war:attack', ({ targetKingdomId, army }, cb) => {
    const roomId = socket.data.roomId;
    if (!roomId) return cb?.({ ok: false, error: 'No estás en una sala' });
    const room = rooms.get(roomId);
    if (!room) return cb?.({ ok: false, error: 'Sala no encontrada' });

    const attacker = room.kingdoms.get(socket.data.kingdomId);
    const defender = room.kingdoms.get(targetKingdomId);
    if (!attacker || !defender) return cb?.({ ok: false, error: 'Reino no encontrado' });
    if (!areAtWar(room, attacker.id, defender.id)) {
      return cb?.({ ok: false, error: 'No estáis en guerra' });
    }

    const send = {};
    for (const [id, count] of Object.entries(army || {})) {
      const have = attacker.army[id] || 0;
      const n = Math.max(0, Math.floor(count));
      if (n > have) return cb?.({ ok: false, error: `No tienes suficientes ${id}` });
      if (n > 0) send[id] = n;
    }
    if (Object.keys(send).length === 0) {
      return cb?.({ ok: false, error: 'Debes enviar al menos 1 unidad' });
    }

    for (const [id, n] of Object.entries(send)) {
      attacker.army[id] = (attacker.army[id] || 0) - n;
    }

    const defense = { ...defender.army };
    const report = resolveCombat(send, defense, defender, content);

    attacker.army = { ...attacker.army, ...report.attackerRemaining };
    defender.army = { ...report.defenderRemaining };

    let loot = { gold: 0, food: 0, wood: 0 };
    if (report.winner === 'attacker') {
      const ratio = kingdomConfig.plunderRatio ?? 0.2;
      for (const key of ['gold', 'food', 'wood']) {
        const take = Math.floor((defender.resources[key] || 0) * ratio);
        loot[key] = take;
        defender.resources[key] -= take;
        attacker.resources[key] += take;
      }
      attacker.counters.wins++;
      defender.counters.losses++;
    } else if (report.winner === 'defender') {
      defender.counters.wins++;
      attacker.counters.losses++;
    }

    const doneA = evaluateProgress(attacker);
    const doneD = evaluateProgress(defender);

    pushKingdom(roomId, attacker);
    pushKingdom(roomId, defender);
    broadcastKingdoms(roomId);

    emitEvents(roomId, [{
      title: report.winner === 'attacker' ? '🔥 Victoria'
           : report.winner === 'defender' ? '🛡️ Defensa exitosa'
           : '💀 Empate',
      message: `${attacker.name} atacó a ${defender.name} → ${report.winner}`
        + (report.winner === 'attacker'
          ? ` · botín ${loot.gold}💰 ${loot.food}🌾 ${loot.wood}🪵`
          : ''),
      severity: report.winner === 'attacker' ? 'warning' : 'info'
    }]);

    cb?.({
      ok: true,
      report,
      loot,
      completedContracts: { attacker: doneA, defender: doneD }
    });
  });

  // ── Contratos ──
  socket.on('contracts:list', (_data, cb) => {
    cb?.({ ok: true, contracts: listAvailable(loadContracts()) });
  });

  socket.on('contract:accept', ({ contractId }, cb) => {
    const roomId = socket.data.roomId;
    if (!roomId) return cb?.({ ok: false, error: 'No estás en una sala' });
    const room = rooms.get(roomId);
    if (!room) return cb?.({ ok: false, error: 'Sala no encontrada' });
    const k = room.kingdoms.get(socket.data.kingdomId);
    if (!k) return cb?.({ ok: false, error: 'Reino no encontrado' });

    const result = acceptContract(k, contractId);
    if (!result.ok) return cb?.(result);

    const done = evaluateProgress(k);
    pushKingdom(roomId, k);
    broadcastKingdoms(roomId);
    cb?.({ ok: true, contract: result.contract, completedContracts: done });
  });

  socket.on('contract:claim', ({ contractId }, cb) => {
    const roomId = socket.data.roomId;
    if (!roomId) return cb?.({ ok: false, error: 'No estás en una sala' });
    const room = rooms.get(roomId);
    if (!room) return cb?.({ ok: false, error: 'Sala no encontrada' });
    const k = room.kingdoms.get(socket.data.kingdomId);
    if (!k) return cb?.({ ok: false, error: 'Reino no encontrado' });

    const result = claimContract(k, contractId);
    if (!result.ok) return cb?.(result);

    addResources(k, result.reward);
    pushKingdom(roomId, k);
    broadcastKingdoms(roomId);

    emitEvents(roomId, [{
      title: '📜 Contrato cumplido',
      message: `${k.name} ha reclamado recompensa del Notario IA.`,
      severity: 'info'
    }]);
    cb?.({ ok: true, reward: result.reward });
  });

  // ── Bóvedas ──
  socket.on('vault:contents', ({ vaultId }, cb) => {
    const roomId = socket.data.roomId;
    if (!roomId) return cb?.({ ok: false, error: 'No estás en una sala' });
    const room = rooms.get(roomId);
    if (!room) return cb?.({ ok: false, error: 'Sala no encontrada' });

    const contents = getVaultContents(room, vaultId, socket.data.kingdomId);
    if (!contents) return cb?.({ ok: false, error: 'Bóveda no encontrada' });
    cb?.({ ok: true, items: contents });
  });

  socket.on('vault:steal', ({ vaultId, itemId }, cb) => {
    const roomId = socket.data.roomId;
    if (!roomId) return cb?.({ ok: false, error: 'No estás en una sala' });
    const room = rooms.get(roomId);
    if (!room) return cb?.({ ok: false, error: 'Sala no encontrada' });
    const kingdom = room.kingdoms.get(socket.data.kingdomId);
    if (!kingdom) return cb?.({ ok: false, error: 'Reino no encontrado' });

    const pos = effectivePosition(room, socket.id);
    const isSpy = !!findSpyNpc(room, socket.id);
    const famBonus = familyDefenseBonus(room, socket.data.kingdomId) * 0.3;

    const result = attemptTheft(room, socket.id, kingdom, vaultId, itemId, {
      effectivePosition: pos,
      isSpy,
      familyBonus: famBonus,
      guards: Array.from(room.guards.values())
    });

    if (!result.ok) {
      if (result.detected) {
        emitEvents(roomId, [{
          title: '🚨 Alarma en bóveda',
          message: `${kingdom.name} ha intentado robar y ha sido detectado.`,
          severity: 'danger'
        }]);
      }
      return cb?.(result);
    }

    if (!Array.isArray(kingdom.titles)) kingdom.titles = [];
    kingdom.titles.push(result.kingdomItem);

    pushKingdom(roomId, kingdom);
    broadcastKingdoms(roomId);
    io.to(roomId).emit('vaults:update', publicVaultList(room));
    io.to(roomId).emit('guards:update', publicGuardList(room));

    emitEvents(roomId, [{
      title: '📜 Robo consumado',
      message: `${kingdom.name} ha robado "${result.item.name}".`,
      severity: 'warning'
    }]);

    cb?.({
      ok: true,
      item: result.kingdomItem,
      alarmTriggered: result.alarmTriggered
    });
  });

  // ── Familia ──
  socket.on('family:get', ({ kingdomId }, cb) => {
    const roomId = socket.data.roomId;
    if (!roomId) return cb?.({ ok: false, error: 'No estás en una sala' });
    const room = rooms.get(roomId);
    if (!room) return cb?.({ ok: false, error: 'Sala no encontrada' });

    const fam = findFamily(room, kingdomId);
    if (!fam) return cb?.({ ok: false, error: 'Familia no encontrada' });
    cb?.({ ok: true, family: publicFamily(fam) });
  });

  // ── Asesinatos ──
  socket.on('murder:start', ({ targetKingdomId, targetMemberId, approach }, cb) => {
    const roomId = socket.data.roomId;
    if (!roomId) return cb?.({ ok: false, error: 'No estás en una sala' });
    const room = rooms.get(roomId);
    if (!room) return cb?.({ ok: false, error: 'Sala no encontrada' });

    const plotter = room.kingdoms.get(socket.data.kingdomId);
    if (!plotter) return cb?.({ ok: false, error: 'Reino no encontrado' });
    if (plotter.resources.gold < 300) {
      return cb?.({ ok: false, error: 'Necesitas 300💰 para tramar un asesinato' });
    }

    plotter.resources.gold -= 300;
    const result = createPlot(room, plotter, targetKingdomId, targetMemberId, approach);
    if (!result.ok) {
      plotter.resources.gold += 300;
      return cb?.(result);
    }

    pushKingdom(roomId, plotter);
    broadcastKingdoms(roomId);

    const targetFam = findFamily(room, targetKingdomId);
    const target = targetFam?.members.find(m => m.id === targetMemberId);
    if (target) {
      createMurderMarket(room, result.plot.id, target);
      io.to(roomId).emit('markets:update', publicMarketList(room));
    }

    emitEvents(roomId, [{
      title: '🗡️ Conspiración en marcha',
      message: `Corren rumores de un plan siniestro contra ${target?.name || 'un noble'}.`,
      severity: 'warning'
    }]);

    cb?.({ ok: true, plot: publicPlot(result.plot) });
  });

  socket.on('murder:advance', ({ plotId }, cb) => {
    const roomId = socket.data.roomId;
    if (!roomId) return cb?.({ ok: false, error: 'No estás en una sala' });
    const room = rooms.get(roomId);
    if (!room) return cb?.({ ok: false, error: 'Sala no encontrada' });

    const plot = room.plots.get(plotId);
    if (!plot) return cb?.({ ok: false, error: 'Trama no encontrada' });
    if (plot.plotterKingdomId !== socket.data.kingdomId) {
      return cb?.({ ok: false, error: 'Solo el conspirador puede avanzar' });
    }

    const bonuses = {};
    for (const k of room.kingdoms.values()) {
      bonuses[k.id] = familyDefenseBonus(room, k.id);
    }

    const result = advancePlot(room, plotId, bonuses);

    if (['target_killed', 'success', 'exposed', 'caught'].includes(result.outcome)) {
      for (const m of room.bets.values()) {
        if (m.eventKey === `murder:${plot.id}` && m.status === 'open') {
          const winner = (result.outcome === 'target_killed' || result.outcome === 'success')
            ? 'dies' : 'lives';
          const r = resolveMarket(room, m.id, winner);
          if (r.ok) {
            io.to(roomId).emit('market:resolved', {
              marketId: m.id,
              winningOption: winner,
              payouts: r.payouts
            });
          }
        }
      }
      io.to(roomId).emit('markets:update', publicMarketList(room));

      emitEvents(roomId, [{
        title: result.outcome === 'success' ? '💀 Asesinato consumado'
             : result.outcome === 'caught' ? '⛓️ Conspirador capturado'
             : result.outcome === 'exposed' ? '👁️ Complot descubierto'
             : '📜 Trama resuelta',
        message: plot.log[plot.log.length - 1],
        severity: 'danger'
      }]);
    }

    for (const k of room.kingdoms.values()) {
      const fam = findFamily(room, k.id);
      if (fam) io.to(`kingdom:${k.id}`).emit('family:update', publicFamily(fam));
    }

    cb?.({ ok: true, plot: publicPlot(plot), outcome: result.outcome });
  });

  // ── Apuestas ──
  socket.on('market:list', (_data, cb) => {
    const roomId = socket.data.roomId;
    if (!roomId) return cb?.({ ok: false, error: 'No estás en una sala' });
    const room = rooms.get(roomId);
    if (!room) return cb?.({ ok: false, error: 'Sala no encontrada' });
    cb?.({ ok: true, markets: publicMarketList(room) });
  });

  socket.on('market:bet', ({ marketId, optionId, amount }, cb) => {
    const roomId = socket.data.roomId;
    if (!roomId) return cb?.({ ok: false, error: 'No estás en una sala' });
    const room = rooms.get(roomId);
    if (!room) return cb?.({ ok: false, error: 'Sala no encontrada' });
    const kingdom = room.kingdoms.get(socket.data.kingdomId);
    if (!kingdom) return cb?.({ ok: false, error: 'Reino no encontrado' });

    const result = placeBet(room, socket.id, kingdom, marketId, optionId, amount);
    if (!result.ok) return cb?.(result);

    pushKingdom(roomId, kingdom);
    broadcastKingdoms(roomId);
    io.to(roomId).emit('markets:update', publicMarketList(room));
    cb?.({ ok: true, market: result.market, escrowed: result.escrowed });
  });

  // ── Desconexión ──
  socket.on('disconnect', () => {
    const roomId = socket.data.roomId;
    if (!roomId) return;
    rooms.leave(roomId, socket.id);
    io.to(roomId).emit('player:left', { id: socket.id });

    const room = rooms.get(roomId);
    if (room) {
      io.to(roomId).emit('room:update', rooms.serialize(room));
      broadcastKingdoms(roomId);
      broadcastNpcs(roomId);
      broadcastVoiceSources(roomId);
      io.to(roomId).emit('vaults:update', publicVaultList(room));
      io.to(roomId).emit('guards:update', publicGuardList(room));
      io.to(roomId).emit('markets:update', publicMarketList(room));
    }
    console.log('[socket] disconnect', socket.id);
  });
});

// ────────────────────────────────────────────────
// Ticks del servidor
// ────────────────────────────────────────────────

// Economía
startEconomyTick({
  rooms,
  config: { ...kingdomConfig, buildingsDef: content.buildings },
  onTick: (roomId) => {
    const room = rooms.get(roomId);
    if (!room) return;
    for (const k of room.kingdoms.values()) pushKingdom(roomId, k);
  }
});

// NPCs + guardias + alarmas (10 Hz)
let lastTick = Date.now();
setInterval(() => {
  const now = Date.now();
  const dt = Math.min(0.1, (now - lastTick) / 1000);
  lastTick = now;

  for (const room of rooms.all().values()) {
    if (room.players.size === 0) continue;
    tickNpcs(room, dt);
    tickGuards(room, dt);
    tickAlarms(room);

    io.to(room.id).emit('npcs:update', publicNpcList(room));
    io.to(room.id).emit('guards:update', publicGuardList(room));
  }
}, 100);

// Proximidad de escondites
startHideoutProximityCheck(rooms, io, (room, playerId) => effectivePosition(room, playerId));

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () => {
  console.log(`🚀 Reinos on http://localhost:${PORT}`);
  console.log(`   Juego : http://localhost:${PORT}/`);
  console.log(`   Admin : http://localhost:${PORT}/admin.html`);
});
