// Generador determinista de mapas por roomId.
// Mismo roomId ⇒ mismo mapa siempre. Todos los clientes reciben el mismo.
// 64x64 tiles · 4 world units por tile ⇒ mundo 256×256.

export const TILE_SIZE = 4;
export const WORLD_SIZE = 256;
export const MAP_W = 64;
export const MAP_H = 64;

// Biomas
export const BIOME = {
  DEEP_WATER: 0,
  SHALLOW_WATER: 1,
  SAND: 2,
  GRASS: 3,
  FOREST: 4,
  ROCK: 5,
  SNOW: 6
};

// Deterministic PRNG (mulberry32)
function mulberry32(seed) {
  return function () {
    let t = seed += 0x6D2B79F5;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// Value noise + bilinear
function makeNoise(rng, gridSize) {
  const grid = new Float32Array(gridSize * gridSize);
  for (let i = 0; i < grid.length; i++) grid[i] = rng();
  return function (x, y) {
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const fx = x - x0, fy = y - y0;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const ix0 = ((x0 % gridSize) + gridSize) % gridSize;
    const iy0 = ((y0 % gridSize) + gridSize) % gridSize;
    const ix1 = (ix0 + 1) % gridSize;
    const iy1 = (iy0 + 1) % gridSize;
    const a = grid[iy0 * gridSize + ix0];
    const b = grid[iy0 * gridSize + ix1];
    const c = grid[iy1 * gridSize + ix0];
    const d = grid[iy1 * gridSize + ix1];
    const ab = a + (b - a) * sx;
    const cd = c + (d - c) * sx;
    return ab + (cd - ab) * sy;
  };
}

export function generateMap(roomId) {
  const seed = hashString(String(roomId));
  const rng = mulberry32(seed);
  const n1 = makeNoise(rng, 12);
  const n2 = makeNoise(rng, 32);
  const n3 = makeNoise(rng, 64);

  const tiles = new Uint8Array(MAP_W * MAP_H);
  const heights = new Float32Array(MAP_W * MAP_H);

  // Heightmap via 3 octaves + falloff radial (isla)
  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      const u = x / MAP_W;
      const v = y / MAP_H;
      let h = 0;
      h += n1(u * 5,  v * 5)  * 0.55;
      h += n2(u * 10, v * 10) * 0.30;
      h += n3(u * 20, v * 20) * 0.15;
      // Isla: menos altura en bordes
      const dx = u - 0.5, dy = v - 0.5;
      const edge = 1 - Math.sqrt(dx * dx + dy * dy) * 1.35;
      h *= Math.max(0.15, edge);
      heights[y * MAP_W + x] = h;
    }
  }

  // Clasificación de biomas
  for (let i = 0; i < tiles.length; i++) {
    const h = heights[i];
    let b;
    if (h < 0.24)      b = BIOME.DEEP_WATER;
    else if (h < 0.30) b = BIOME.SHALLOW_WATER;
    else if (h < 0.36) b = BIOME.SAND;
    else if (h < 0.60) b = BIOME.GRASS;
    else if (h < 0.72) b = BIOME.FOREST;
    else if (h < 0.88) b = BIOME.ROCK;
    else               b = BIOME.SNOW;
    tiles[i] = b;
  }

  // Árboles: se plantan en bosque y rara vez en pradera
  const trees = [];
  for (let y = 1; y < MAP_H - 1; y++) {
    for (let x = 1; x < MAP_W - 1; x++) {
      const t = tiles[y * MAP_W + x];
      if (t === BIOME.FOREST && rng() < 0.62) {
        const wx = (x - MAP_W / 2 + 0.5) * TILE_SIZE + (rng() - 0.5) * TILE_SIZE * 0.5;
        const wz = (y - MAP_H / 2 + 0.5) * TILE_SIZE + (rng() - 0.5) * TILE_SIZE * 0.5;
        trees.push({
          x: wx, z: wz,
          scale: 0.85 + rng() * 0.55,
          variant: Math.floor(rng() * 3)
        });
      } else if (t === BIOME.GRASS && rng() < 0.05) {
        const wx = (x - MAP_W / 2 + 0.5) * TILE_SIZE;
        const wz = (y - MAP_H / 2 + 0.5) * TILE_SIZE;
        trees.push({ x: wx, z: wz, scale: 0.55 + rng() * 0.35, variant: 3 });
      }
    }
  }

  // Spawns: 8 puntos en anillo sobre pradera/arena
  const spawns = [];
  for (let i = 0; i < 12 && spawns.length < 8; i++) {
    const a = (i / 12) * Math.PI * 2 + rng() * 0.4;
    const r = 10 + rng() * 10;
    const cx = MAP_W / 2 + Math.cos(a) * r;
    const cy = MAP_H / 2 + Math.sin(a) * r;
    const tx = Math.floor(cx), ty = Math.floor(cy);
    if (tx < 2 || tx >= MAP_W - 2 || ty < 2 || ty >= MAP_H - 2) continue;
    const b = tiles[ty * MAP_W + tx];
    if (b === BIOME.GRASS || b === BIOME.SAND) {
      spawns.push({
        x: (tx - MAP_W / 2 + 0.5) * TILE_SIZE,
        z: (ty - MAP_H / 2 + 0.5) * TILE_SIZE
      });
    }
  }
  if (spawns.length === 0) spawns.push({ x: 0, z: 0 });

  return {
    width: MAP_W,
    height: MAP_H,
    tileSize: TILE_SIZE,
    worldSize: WORLD_SIZE,
    tiles: Array.from(tiles),
    heights: Array.from(heights),
    trees,
    spawns,
    seed
  };
}

// Helpers puros de consulta
export function getBiomeAt(map, wx, wz) {
  const tx = Math.floor((wx + map.worldSize / 2) / map.tileSize);
  const tz = Math.floor((wz + map.worldSize / 2) / map.tileSize);
  if (tx < 0 || tx >= map.width || tz < 0 || tz >= map.height) return BIOME.DEEP_WATER;
  return map.tiles[tz * map.width + tx];
}

export function getHeightAt(map, wx, wz) {
  const tx = Math.floor((wx + map.worldSize / 2) / map.tileSize);
  const tz = Math.floor((wz + map.worldSize / 2) / map.tileSize);
  if (tx < 0 || tx >= map.width || tz < 0 || tz >= map.height) return 0;
  return map.heights[tz * map.width + tx];
}

// Muestreo bilineal de altura para terreno suave 3D
export function sampleHeight(map, wx, wz) {
  const fx = (wx + map.worldSize / 2) / map.tileSize;
  const fz = (wz + map.worldSize / 2) / map.tileSize;
  const tx0 = Math.floor(fx), tz0 = Math.floor(fz);
  const tx1 = Math.min(map.width - 1, tx0 + 1);
  const tz1 = Math.min(map.height - 1, tz0 + 1);
  const ix0 = Math.max(0, Math.min(map.width - 1, tx0));
  const iz0 = Math.max(0, Math.min(map.height - 1, tz0));
  const u = fx - tx0, v = fz - tz0;
  const h00 = map.heights[iz0 * map.width + ix0];
  const h10 = map.heights[iz0 * map.width + tx1];
  const h01 = map.heights[tz1 * map.width + ix0];
  const h11 = map.heights[tz1 * map.width + tx1];
  const h0 = h00 + (h10 - h00) * u;
  const h1 = h01 + (h11 - h01) * u;
  return h0 + (h1 - h0) * v;
}

// ¿Es transitable?
export function isWalkable(map, wx, wz) {
  const b = getBiomeAt(map, wx, wz);
  return b !== BIOME.DEEP_WATER && b !== BIOME.SHALLOW_WATER;
}
