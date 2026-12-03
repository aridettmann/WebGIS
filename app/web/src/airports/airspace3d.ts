// The sized runways' protected airspace in the map's 3D view (owner, 26 Nov 2026: the old separate 3D view was "2D
// attempted to be stitched together" and could not be turned). One smooth surface: the lowest obstacle-surface height
// at each point of a grid over every runway's reach (runways.ts surfaceAt), triangulated and drawn by MapLibre's
// camera at its true height above sea level, coloured by which surface it is (approach, take-off, sides, the flat
// 45 m level, the cone). Where the ground rises above it nothing is drawn (the ground pokes through). Translucent, so
// the ground and turbines show through. Walls run from its outer edge down to the ground, so it reads as a solid shape
// (the flat 45 m level a slab, the approach slopes wedges), as in the aviation diagrams. Preliminary prospecting
// information only; needs an aviation assessment.
import { MercatorCoordinate, type CustomLayerInterface, type Map as MapLibreMap } from 'maplibre-gl';
import { fromMga } from '@webgis/geometry/land';
import { groundAt, surfaceAt, type PreparedRunway, type SurfaceName } from '@webgis/geometry/runways';
import type { TerrainGrid } from '@webgis/geometry/terrain';

export const AIRSPACE_LAYER = 'airport-airspace-3d';

export const SURFACE_COLORS: Record<SurfaceName, string> = {
  strip: '#f8f9fa',
  approach: '#f08c00',
  'take-off': '#fab005',
  sides: '#74c0fc',
  level: '#4dabf7',
  cone: '#9775fa',
};
export const SURFACE_WORDS: Record<Exclude<SurfaceName, 'strip'>, string> = {
  approach: 'approach slope',
  'take-off': 'take-off slope',
  sides: 'sides (steep)',
  level: 'flat 45 m level',
  cone: 'cone',
};
const ALPHA = 0.42;
/** The walls round the outside: a little darker and firmer, so the shape reads as a solid. */
const WALL_ALPHA = 0.55;

const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];

export interface AirspaceMesh {
  /** Triangle corners in MapLibre's mercator units (x, y, z), three per triangle. */
  positions: Float32Array;
  /** RGBA per corner. */
  colors: Float32Array;
  triangles: number;
}

/** The lowest surface over a point of any runway (height above sea level and which surface), or null outside them all. */
function lowest(runways: readonly PreparedRunway[], x: number, y: number): { limit: number; kind: SurfaceName } | null {
  let best: { limit: number; kind: SurfaceName } | null = null;
  for (const rw of runways) {
    const s = surfaceAt(rw, x, y);
    if (s.surface && Number.isFinite(s.limit) && (!best || s.limit < best.limit)) best = { limit: s.limit, kind: s.surface };
  }
  return best;
}

/**
 * The airspace as triangles over `box` (EPSG:7855 metres), cells about `maxSide` across at most (a 30 km area: 120 m
 * cells). `ground`: heights over the area (cells where the ground is above the surface are left out).
 */
export function airspaceMesh(runways: readonly PreparedRunway[], box: [number, number, number, number], ground: TerrainGrid | null, maxSide = 260): AirspaceMesh {
  const step = Math.max(40, Math.ceil(Math.max(box[2] - box[0], box[3] - box[1]) / maxSide));
  const cols = Math.ceil((box[2] - box[0]) / step) + 1;
  const rows = Math.ceil((box[3] - box[1]) / step) + 1;
  const n = cols * rows;
  const limit = new Float32Array(n).fill(NaN);
  /** No surface over the point at all (outside the airspace). */
  const outside = new Uint8Array(n);
  const groundZ = new Float32Array(n);
  const lonlat: [number, number][] = new Array(n);
  const merc = new Float32Array(n * 3);
  const datum = Math.min(...runways.map((rw) => rw.datum));
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const x = box[0] + c * step;
      const y = box[1] + r * step;
      const i = r * cols + c;
      lonlat[i] = fromMga(x, y) as [number, number];
      const g = groundAt(ground, x, y);
      groundZ[i] = g ?? datum;
      const l = lowest(runways, x, y);
      if (!l) {
        outside[i] = 1;
        continue;
      }
      // Left out where the ground is above it or within 5 m of it (lying on the ground it read as orange blobs).
      if (g !== null && g >= l.limit - 5) continue;
      limit[i] = l.limit;
      const m = MercatorCoordinate.fromLngLat(lonlat[i]!, l.limit);
      merc[i * 3] = m.x;
      merc[i * 3 + 1] = m.y;
      merc[i * 3 + 2] = m.z;
    }
  const pos: number[] = [];
  const col: number[] = [];
  const corner = (i: number, colour: [number, number, number], alpha = ALPHA): void => {
    pos.push(merc[i * 3]!, merc[i * 3 + 1]!, merc[i * 3 + 2]!);
    col.push(colour[0], colour[1], colour[2], alpha);
  };
  const foot = (i: number, colour: [number, number, number], alpha: number): void => {
    const m = MercatorCoordinate.fromLngLat(lonlat[i]!, groundZ[i]!);
    pos.push(m.x, m.y, m.z);
    col.push(colour[0], colour[1], colour[2], alpha);
  };
  const drawn = (r: number, c: number): boolean => {
    if (r < 0 || c < 0 || r + 1 >= rows || c + 1 >= cols) return false;
    const a = r * cols + c;
    return [a, a + 1, a + cols, a + cols + 1].every((i) => Number.isFinite(limit[i]!));
  };
  /** A neighbouring cell outside the airspace (or off the grid): this cell's edge there gets a wall. */
  const beyond = (r: number, c: number): boolean => {
    if (r < 0 || c < 0 || r + 1 >= rows || c + 1 >= cols) return true;
    const a = r * cols + c;
    return [a, a + 1, a + cols, a + cols + 1].some((i) => outside[i] === 1);
  };
  /** A wall from the surface down to the ground under the edge p-q (owner, 26 Nov 2026: a 3D shape, as in the OLS diagrams). */
  const wall = (p: number, q: number, colour: [number, number, number]): void => {
    const shade: [number, number, number] = [colour[0] * 0.72, colour[1] * 0.72, colour[2] * 0.72];
    corner(p, shade, WALL_ALPHA);
    corner(q, shade, WALL_ALPHA);
    foot(q, shade, WALL_ALPHA);
    corner(p, shade, WALL_ALPHA);
    foot(q, shade, WALL_ALPHA);
    foot(p, shade, WALL_ALPHA);
  };
  for (let r = 0; r + 1 < rows; r++)
    for (let c = 0; c + 1 < cols; c++) {
      if (!drawn(r, c)) continue;
      const a = r * cols + c;
      const b = a + 1;
      const d = a + cols;
      const e = d + 1;
      const mid = lowest(runways, box[0] + (c + 0.5) * step, box[1] + (r + 0.5) * step);
      if (!mid || mid.kind === 'strip') continue;
      const colour = rgb(SURFACE_COLORS[mid.kind]);
      corner(a, colour);
      corner(b, colour);
      corner(e, colour);
      corner(a, colour);
      corner(e, colour);
      corner(d, colour);
      if (beyond(r - 1, c)) wall(a, b, colour);
      if (beyond(r + 1, c)) wall(d, e, colour);
      if (beyond(r, c - 1)) wall(a, d, colour);
      if (beyond(r, c + 1)) wall(b, e, colour);
    }
  return { positions: Float32Array.from(pos), colors: Float32Array.from(col), triangles: pos.length / 9 };
}

const VERTEX = `#version 300 es
uniform mat4 u_matrix;
in vec3 a_pos;
in vec4 a_color;
out vec4 v_color;
void main() {
  gl_Position = u_matrix * vec4(a_pos, 1.0);
  v_color = a_color;
}`;
const FRAGMENT = `#version 300 es
precision mediump float;
in vec4 v_color;
out vec4 fragColor;
void main() {
  fragColor = vec4(v_color.rgb * v_color.a, v_color.a);
}`;

/** The mesh as a MapLibre layer drawn with the map's own camera (3D: hidden behind nearer ground and shapes). */
export function airspaceLayer(mesh: AirspaceMesh): CustomLayerInterface {
  let program: WebGLProgram | null = null;
  let pos: WebGLBuffer | null = null;
  let colour: WebGLBuffer | null = null;
  let aPos = -1;
  let aColor = -1;
  let uMatrix: WebGLUniformLocation | null = null;
  const compile = (gl: WebGL2RenderingContext, type: number, src: string): WebGLShader => {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    return sh;
  };
  return {
    id: AIRSPACE_LAYER,
    type: 'custom',
    renderingMode: '3d',
    onAdd(_map: MapLibreMap, gl: WebGL2RenderingContext): void {
      program = gl.createProgram()!;
      gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
      gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
      gl.linkProgram(program);
      aPos = gl.getAttribLocation(program, 'a_pos');
      aColor = gl.getAttribLocation(program, 'a_color');
      uMatrix = gl.getUniformLocation(program, 'u_matrix');
      pos = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, pos);
      gl.bufferData(gl.ARRAY_BUFFER, mesh.positions, gl.STATIC_DRAW);
      colour = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, colour);
      gl.bufferData(gl.ARRAY_BUFFER, mesh.colors, gl.STATIC_DRAW);
    },
    render(gl: WebGL2RenderingContext, options): void {
      if (!program || !mesh.triangles) return;
      gl.useProgram(program);
      gl.uniformMatrix4fv(uMatrix, false, options.defaultProjectionData.mainMatrix as Float32Array);
      gl.bindBuffer(gl.ARRAY_BUFFER, pos);
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, colour);
      gl.enableVertexAttribArray(aColor);
      gl.vertexAttribPointer(aColor, 4, gl.FLOAT, false, 0, 0);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      // One clean sheet: not cut up by the ground's small bumps (parts under the ground are already left out); the
      // turbines are drawn after it, in front (owner, 26 Nov 2026: "very glitchy").
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);
      gl.drawArrays(gl.TRIANGLES, 0, mesh.triangles * 3);
      gl.depthMask(true);
    },
    onRemove(_map: MapLibreMap, gl: WebGL2RenderingContext): void {
      if (pos) gl.deleteBuffer(pos);
      if (colour) gl.deleteBuffer(colour);
      if (program) gl.deleteProgram(program);
    },
  };
}
