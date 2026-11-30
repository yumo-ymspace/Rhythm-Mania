/*
 * RhythmMania - High-Performance Rhythm Game Platform
 * Copyright (C) 2026 Yumo (yumo-ymspace). All rights reserved.
 *
 * This source code is licensed under the PolyForm Perimeter License 1.0.1.
 * You may modify and use this file for non-competing purposes, provided
 * that open and explicit attribution is maintained.
 *
 * For the full license terms, see the LICENSE file in the root directory
 * from: https://github.com/yumo-ymspace/RhythmMania
 */

import { type IPlayfieldRenderer, type PlayfieldFrame, type PlayfieldRendererInitOptions } from '../types';
import { ARGON_COLUMN_GAP, ARGON_CORNER_RADIUS, getArgonNoteHeight } from '../skins/argonSkin';
import { darkenCached, getCachedNormalizedRgb, lightenCached } from '../helpers/colorCache';
import { getFlashlightRadius } from '../frame/flashlight';
import { getNoteVisualY } from '../frame/playfieldLayout';
import { TRIANGLES_HOLD_BODY_OPACITY, TRIANGLES_NOTE_CORNER_RADIUS, TRIANGLES_NOTE_HEIGHT } from '../skins/trianglesSkin';
import { resolvePlayfieldStyle } from '../skins/skinTheme';
import { lazerBodyFrameIndex, lazerExplosionState, lazerLightingFrameLength, lazerNoteFrameIndex, lazerSpriteHeightPx } from '../skins/oskSkin';
import { isHoldBodyAnchored, isHoldSuccessfullyCompleted } from '../frame/holdState';
import { mergeVisibleTailSegments } from '../frame/tailSegments';

/**
 * Raw WebGL2 batched quad playfield renderer (Argon and RhythmPlus skins).
 *
 * SV parity is structural: this renderer never recomputes scroll positions.
 * All Y values come from `PlayfieldFrame` (built by `getVisibleNotes` with
 * the shared `ScrollModel`), so SV freeze/reverse, upscroll, and HD/FI
 * cover opacity all come from shared frame math. Only rasterization happens
 * here: notes, holds, receptors, and the Flashlight vignette.
 *
 * Design for low latency / high throughput:
 * - One shader program, one VAO/VBO, ~1 draw call per frame.
 * - Preallocated Float32Array ring (zero per-frame allocation in steady state).
 * - Transparent-capable context (alpha:true, desynchronized, no AA, no
 *   preserveDrawingBuffer). Argon clears transparent so the dimmed
 *   background / video shows through behind the translucent lane bars
 *   like lazer; bar skins still clear opaque black.
 * - No text, no textures, no readback.
 * - Argon note glyphs (rice chevron, hold-head bar) are procedural SDFs in
 *   the fragment shader, keyed by a per-vertex glyph id. Zero extra quads,
 *   zero extra draw calls.
 */

const VERTEX_SRC = `#version 300 es
layout(location=0) in vec2 aPos;
layout(location=1) in vec4 aColorTop;
layout(location=2) in vec4 aColorBottom;
layout(location=3) in vec2 aUv;
layout(location=4) in vec2 aSize;
layout(location=5) in float aRadius;
layout(location=6) in float aGlyph;
uniform vec2 uResolution;
uniform float uDpr;
out vec4 vColorTop;
out vec4 vColorBottom;
out vec2 vUv;
out vec2 vSize;
out float vRadius;
out float vGlyph;
void main() {
  vec2 px = aPos * uDpr;
  vec2 clip = vec2(px.x / uResolution.x * 2.0 - 1.0, 1.0 - px.y / uResolution.y * 2.0);
  gl_Position = vec4(clip, 0.0, 1.0);
  vColorTop = aColorTop;
  vColorBottom = aColorBottom;
  vUv = aUv;
  vSize = aSize * uDpr;
  vRadius = aRadius * uDpr;
  vGlyph = aGlyph;
}
`;

const FRAGMENT_SRC = `#version 300 es
// highp (not mediump): uniforms shared with the vertex stage (uDpr,
// uGlyphFlip) must use identical precision in both stages or the link fails.
precision highp float;
in vec4 vColorTop;
in vec4 vColorBottom;
in vec2 vUv;
in vec2 vSize;
in float vRadius;
in float vGlyph;
uniform float uDpr;
uniform float uGlyphFlip;
uniform vec2 uVigCenter;
uniform sampler2D uTex;
uniform float uVigRadius;
out vec4 outColor;
float segDist(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  return length(pa - ba * h);
}
void main() {
  vec2 p = vUv * vSize;
  if (vGlyph > 2.5 && vGlyph < 3.5) {
    // Flashlight vignette (fullscreen quad): transparent hole of 0.45R at
    // the receptor, then the legacy ramp 0 -> 0.45 -> 0.88 -> 1.0.
    float dn = length((p - uVigCenter) / max(uVigRadius, 1e-3));
    float t = clamp((dn - 0.45) / 0.55, 0.0, 1.0);
    float va = t <= 0.0 ? 0.0 : (t < 0.5 ? mix(0.0, 0.45, t * 2.0) : (t < 0.8 ? mix(0.45, 0.88, (t - 0.5) / 0.3) : mix(0.88, 1.0, (t - 0.8) / 0.2)));
    outColor = vec4(0.0, 0.0, 0.0, va);
    return;
  }
  if (vGlyph > 4.5 && vGlyph < 5.5) {
    // Imported .osk sprite: vUv carries atlas UVs; vColorTop is tint+alpha.
    vec4 tex = texture(uTex, vUv);
    outColor = vec4(tex.rgb * vColorTop.rgb, tex.a * vColorTop.a);
    if (outColor.a <= 0.001) discard;
    return;
  }
  vec2 b = vSize * 0.5;
  float r = min(vRadius, min(b.x, b.y));
  vec2 q = abs(p - b) - b + r;
  float dist = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
  float aa = fwidth(dist) + 1e-4;
  float alpha = 1.0 - smoothstep(-aa, aa, dist);
  if (alpha <= 0.001) discard;
  vec4 col = mix(vColorTop, vColorBottom, vUv.y);
  if (vGlyph > 0.5) {
    // Argon glyphs live on the note slab: rice chevron and hold-head bar,
    // both geometrically centered on the slab per the skin reference.
    float gy = mix(p.y, vSize.y - p.y, uGlyphFlip);
    float cx = vSize.x * 0.5;
    float gsize = min(20.0 * uDpr, vSize.x * 0.42);
    float aa2 = uDpr;
    // The glyph quad is the full-height note slab, so the note center is
    // the quad center.
    float cy = vSize.y * 0.5;
    float mask = 0.0;
    if (vGlyph > 3.5) {
      // Triangles skin: filled triangle centred on the slab, apex toward
      // the far side (uGlyphFlip mirrors it for upscroll).
      float halfW = vSize.x * 0.44;
      float halfH = min(vSize.y * 0.48, gsize * 0.55);
      vec2 gp = vec2(p.x, gy);
      vec2 ta = vec2(cx, cy - halfH);
      vec2 tb = vec2(cx - halfW, cy + halfH);
      vec2 tc = vec2(cx + halfW, cy + halfH);
      float td = min(segDist(gp, ta, tb), min(segDist(gp, tb, tc), segDist(gp, tc, ta)));
      float s1 = (tb.x - ta.x) * (gp.y - ta.y) - (tb.y - ta.y) * (gp.x - ta.x);
      float s2 = (tc.x - tb.x) * (gp.y - tb.y) - (tc.y - tb.y) * (gp.x - tb.x);
      float s3 = (ta.x - tc.x) * (gp.y - tc.y) - (ta.y - tc.y) * (gp.x - tc.x);
      bool inside = (s1 >= 0.0 && s2 >= 0.0 && s3 >= 0.0) || (s1 <= 0.0 && s2 <= 0.0 && s3 <= 0.0);
      float signedDist = inside ? -td : td;
      mask = 1.0 - smoothstep(-aa2, aa2, signedDist);
    } else if (vGlyph < 1.5) {
      float halfW = gsize * 0.38;
      float halfH = gsize * 0.22;
      float t = max(4.2 * uDpr, gsize * 0.23);
      float cyy = cy;
      vec2 gp = vec2(p.x, gy);
      vec2 a = vec2(cx - halfW, cyy - halfH);
      vec2 bb = vec2(cx, cyy + halfH);
      vec2 c = vec2(cx + halfW, cyy - halfH);
      float d = min(segDist(gp, a, bb), segDist(gp, bb, c));
      mask = 1.0 - smoothstep(t * 0.5 - aa2, t * 0.5 + aa2, d);
    } else {
      float barH = 8.0 * uDpr;
      float cyy = cy;
      vec2 qq = abs(vec2(p.x - cx, gy - cyy)) - vec2(max(gsize * 0.5 - barH * 0.5, 0.0), 0.0);
      float d = length(max(qq, 0.0)) + min(max(qq.x, qq.y), 0.0) - barH * 0.5;
      mask = 1.0 - smoothstep(-aa2, aa2, d);
    }
    col.rgb = mix(col.rgb, vec3(1.0), mask);
  }
  col.a *= alpha;
  outColor = col;
}
`;

// Glyph ids for the aGlyph vertex attribute (SDF in the fragment shader).
const GLYPH_NONE = 0;
const GLYPH_CHEVRON = 1; // rice notes
const GLYPH_BAR = 2; // hold heads
const GLYPH_VIGNETTE = 3; // flashlight fullscreen vignette (radial, not SDF)
// Glyph 4 is retired: Triangles notes are now DefaultNotePiece lines; no quad emits it.
const GLYPH_TEX = 5; // imported .osk sprite sampled from the skin atlas

const FLOATS_PER_VERT = 16; // x,y + topRGBA + bottomRGBA + u,v + w,h + radius + glyph
const VERTS_PER_QUAD = 6;
const MAX_QUADS = 5120;
const BUFFER_FLOATS = MAX_QUADS * VERTS_PER_QUAD * FLOATS_PER_VERT;
const ADDITIVE_MAX_QUADS = 256;
const ADDITIVE_BUFFER_FLOATS = ADDITIVE_MAX_QUADS * VERTS_PER_QUAD * FLOATS_PER_VERT;



export class WebGL2PlayfieldRenderer implements IPlayfieldRenderer {
  private canvas: HTMLCanvasElement | null = null;
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private vbo: WebGLBuffer | null = null;
  private uResolution: WebGLUniformLocation | null = null;
  private uDpr: WebGLUniformLocation | null = null;
  private uGlyphFlip: WebGLUniformLocation | null = null;
  private uVigCenter: WebGLUniformLocation | null = null;
  private uVigRadius: WebGLUniformLocation | null = null;
  private uTex: WebGLUniformLocation | null = null;
  private skinTexture: WebGLTexture | null = null;
  private skinAtlasCanvas: HTMLCanvasElement | null = null;
  // Flashlight vignette for the frame being uploaded (CSS px; null = off).
  // Stored at emission time, uploaded with the other uniforms.
  private vigRadiusCss: number | null = null;
  private buffer = new Float32Array(BUFFER_FLOATS);
  private quadCount = 0;
  // Hit lighting (lightingN explosion / lightingL hold light) is drawn in
  // a second, additive pass like lazer (`Blending = Additive`): those
  // sprites ship on opaque black, which must add nothing instead of
  // showing a square around the glow.
  private additiveBuffer = new Float32Array(ADDITIVE_BUFFER_FLOATS);
  private additiveQuadCount = 0;
  private dpr = 1;
  private keyCount = 4;
  private onContextLost: ((e: Event) => void) | null = null;
  // Per-frame lane color scratch (max 10 lanes): reused to avoid 5×
  // Array(keyCount) allocations every rAF.
  private laneBaseScratch: Array<readonly [number, number, number] | null> = new Array(10).fill(null);
  private laneDarkLaneScratch: Array<readonly [number, number, number] | null> = new Array(10).fill(null);
  private laneDarkBodyScratch: Array<readonly [number, number, number] | null> = new Array(10).fill(null);
  private laneLightHeadScratch: Array<readonly [number, number, number] | null> = new Array(10).fill(null);
  private laneLightPulseScratch: Array<readonly [number, number, number] | null> = new Array(10).fill(null);
  private laneTriAccentScratch: Array<readonly [number, number, number] | null> = new Array(10).fill(null);
  private laneTriHoldScratch: Array<readonly [number, number, number] | null> = new Array(10).fill(null);
  private laneTriTintScratch: Array<readonly [number, number, number] | null> = new Array(10).fill(null);
  // Hold-light (lightingL) playback state per column: release fade + frozen frame.
  private holdLightPrevScratch: boolean[] = new Array(10).fill(false);
  private holdLightFadeStartScratch = new Float64Array(10).fill(Number.NEGATIVE_INFINITY);
  private holdLightFrameScratch = new Float64Array(10).fill(0);

  async init(canvas: HTMLCanvasElement, opts: PlayfieldRendererInitOptions): Promise<void> {
    this.destroy();
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      desynchronized: true,
      preserveDrawingBuffer: false,
      antialias: false,
      powerPreference: 'high-performance',
    }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error('WebGL2 not available');
    if (gl.isContextLost()) throw new Error('WebGL2 context is lost');
    this.canvas = canvas;
    this.gl = gl;
    this.keyCount = opts.keyCount;

    const vs = this.compile(gl.VERTEX_SHADER, VERTEX_SRC);
    const fs = this.compile(gl.FRAGMENT_SHADER, FRAGMENT_SRC);
    const program = gl.createProgram();
    if (!program) throw new Error('WebGL2 program creation failed');
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program);
      gl.deleteProgram(program);
      throw new Error(`WebGL2 link failed: ${log}`);
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    this.program = program;
    this.uResolution = gl.getUniformLocation(program, 'uResolution');
    this.uDpr = gl.getUniformLocation(program, 'uDpr');
    this.uGlyphFlip = gl.getUniformLocation(program, 'uGlyphFlip');
    this.uVigCenter = gl.getUniformLocation(program, 'uVigCenter');
    this.uVigRadius = gl.getUniformLocation(program, 'uVigRadius');
    this.uTex = gl.getUniformLocation(program, 'uTex');
    const dummyTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, dummyTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.skinTexture = dummyTex;
    this.skinAtlasCanvas = null;

    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    if (!vao || !vbo) throw new Error('WebGL2 buffer creation failed');
    this.vao = vao;
    this.vbo = vbo;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.buffer.byteLength, gl.DYNAMIC_DRAW);
    const stride = FLOATS_PER_VERT * 4;
    const attrib = (loc: number, offset: number, size: number) => {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offset * 4);
    };
    attrib(0, 0, 2); // aPos
    attrib(1, 2, 4); // aColorTop
    attrib(2, 6, 4); // aColorBottom
    attrib(3, 10, 2); // aUv
    attrib(4, 12, 2); // aSize
    attrib(5, 14, 1); // aRadius
    attrib(6, 15, 1); // aGlyph
    gl.bindVertexArray(null);

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    this.onContextLost = (e: Event) => e.preventDefault();
    canvas.addEventListener('webglcontextlost', this.onContextLost);
  }

  private compile(type: number, src: string): WebGLShader {
    const gl = this.gl;
    if (!gl) throw new Error('WebGL2 context not initialized');
    const shader = gl.createShader(type);
    if (!shader) throw new Error('WebGL2 shader creation failed');
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(`WebGL2 compile failed: ${log}`);
    }
    return shader;
  }

  resize(width: number, height: number, dpr: number): void {
    if (!this.canvas || !this.gl) return;
    this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = Math.max(1, Math.round(height * dpr));
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
  }

  private pushQuadNumbers(
    x: number, y: number, w: number, h: number,
    tr: number, tg: number, tb: number, ta: number,
    br: number, bg: number, bb: number, ba: number,
    radius: number,
  ): void {
    if (w <= 0 || h <= 0) return;
    if (this.quadCount >= MAX_QUADS) return; // drop overflow; counters stay bounded
    const base = this.quadCount * VERTS_PER_QUAD * FLOATS_PER_VERT;
    const buf = this.buffer;
    const x1 = x + w;
    const y1 = y + h;
    // Unrolled two triangles: (x,y)-(x1,y)-(x,y1) and (x1,y)-(x1,y1)-(x,y1).
    // No per-quad xs/ys/us/vs array allocations. Quad slots are reused
    // across frames, so the glyph lane (o+15) is explicitly zeroed here;
    // pushGlyphQuadNumbers patches it back for glyph quads only.
    // v0 (0,0)
    let o = base;
    buf[o] = x; buf[o + 1] = y;
    buf[o + 2] = tr; buf[o + 3] = tg; buf[o + 4] = tb; buf[o + 5] = ta;
    buf[o + 6] = br; buf[o + 7] = bg; buf[o + 8] = bb; buf[o + 9] = ba;
    buf[o + 10] = 0; buf[o + 11] = 0; buf[o + 12] = w; buf[o + 13] = h; buf[o + 14] = radius; buf[o + 15] = 0;
    // v1 (1,0)
    o += FLOATS_PER_VERT;
    buf[o] = x1; buf[o + 1] = y;
    buf[o + 2] = tr; buf[o + 3] = tg; buf[o + 4] = tb; buf[o + 5] = ta;
    buf[o + 6] = br; buf[o + 7] = bg; buf[o + 8] = bb; buf[o + 9] = ba;
    buf[o + 10] = 1; buf[o + 11] = 0; buf[o + 12] = w; buf[o + 13] = h; buf[o + 14] = radius; buf[o + 15] = 0;
    // v2 (0,1)
    o += FLOATS_PER_VERT;
    buf[o] = x; buf[o + 1] = y1;
    buf[o + 2] = tr; buf[o + 3] = tg; buf[o + 4] = tb; buf[o + 5] = ta;
    buf[o + 6] = br; buf[o + 7] = bg; buf[o + 8] = bb; buf[o + 9] = ba;
    buf[o + 10] = 0; buf[o + 11] = 1; buf[o + 12] = w; buf[o + 13] = h; buf[o + 14] = radius; buf[o + 15] = 0;
    // v3 (1,0)
    o += FLOATS_PER_VERT;
    buf[o] = x1; buf[o + 1] = y;
    buf[o + 2] = tr; buf[o + 3] = tg; buf[o + 4] = tb; buf[o + 5] = ta;
    buf[o + 6] = br; buf[o + 7] = bg; buf[o + 8] = bb; buf[o + 9] = ba;
    buf[o + 10] = 1; buf[o + 11] = 0; buf[o + 12] = w; buf[o + 13] = h; buf[o + 14] = radius; buf[o + 15] = 0;
    // v4 (1,1)
    o += FLOATS_PER_VERT;
    buf[o] = x1; buf[o + 1] = y1;
    buf[o + 2] = tr; buf[o + 3] = tg; buf[o + 4] = tb; buf[o + 5] = ta;
    buf[o + 6] = br; buf[o + 7] = bg; buf[o + 8] = bb; buf[o + 9] = ba;
    buf[o + 10] = 1; buf[o + 11] = 1; buf[o + 12] = w; buf[o + 13] = h; buf[o + 14] = radius; buf[o + 15] = 0;
    // v5 (0,1)
    o += FLOATS_PER_VERT;
    buf[o] = x; buf[o + 1] = y1;
    buf[o + 2] = tr; buf[o + 3] = tg; buf[o + 4] = tb; buf[o + 5] = ta;
    buf[o + 6] = br; buf[o + 7] = bg; buf[o + 8] = bb; buf[o + 9] = ba;
    buf[o + 10] = 0; buf[o + 11] = 1; buf[o + 12] = w; buf[o + 13] = h; buf[o + 14] = radius; buf[o + 15] = 0;
    this.quadCount++;
  }

  /** pushQuadNumbers + glyph patch, without per-note tuple allocations. */
  private pushGlyphQuadNumbers(
    x: number, y: number, w: number, h: number,
    tr: number, tg: number, tb: number, ta: number,
    br: number, bg: number, bb: number, ba: number,
    radius: number, glyph: number,
  ): void {
    const before = this.quadCount;
    this.pushQuadNumbers(x, y, w, h, tr, tg, tb, ta, br, bg, bb, ba, radius);
    if (glyph !== GLYPH_NONE && this.quadCount > before) {
      const start = before * VERTS_PER_QUAD * FLOATS_PER_VERT;
      for (let k = 0; k < VERTS_PER_QUAD; k++) {
        this.buffer[start + k * FLOATS_PER_VERT + 15] = glyph;
      }
    }
  }

  /** Upload the skin atlas when the frame's atlas identity changes. */
  private syncSkinTexture(atlas: HTMLCanvasElement | null): void {
    const gl = this.gl;
    if (!gl) return;
    if (atlas === this.skinAtlasCanvas) return;
    this.skinAtlasCanvas = atlas;
    if (!this.skinTexture) this.skinTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.skinTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (atlas) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    }
  }

  /** Textured quad sampling an atlas region; tint RGB + alpha multiply. */
  private pushTexQuad(
    x: number, y: number, w: number, h: number,
    region: { u0: number; v0: number; u1: number; v1: number },
    r: number, g: number, b: number, a: number,
    flipV = false,
    vFrac = 1,
  ): void {
    if (w <= 0 || h <= 0 || a <= 0) return;
    const before = this.quadCount;
    this.pushQuadNumbers(x, y, w, h, r, g, b, a, r, g, b, a, 0);
    if (this.quadCount <= before) return;
    const vTop = flipV ? region.v1 : region.v0;
    const vBottomFull = flipV ? region.v0 : region.v1;
    const vBottom = vTop + (vBottomFull - vTop) * Math.min(1, Math.max(0, vFrac));
    const uvs: Array<[number, number]> = [
      [region.u0, vTop], [region.u1, vTop], [region.u0, vBottom],
      [region.u1, vTop], [region.u1, vBottom], [region.u0, vBottom],
    ];
    const start = before * VERTS_PER_QUAD * FLOATS_PER_VERT;
    for (let k = 0; k < VERTS_PER_QUAD; k++) {
      const uv = uvs[k];
      if (!uv) continue;
      const o = start + k * FLOATS_PER_VERT;
      this.buffer[o + 10] = uv[0];
      this.buffer[o + 11] = uv[1];
      this.buffer[o + 15] = GLYPH_TEX;
    }
  }
  /** pushTexQuad into the additive pass (lazer hit-lighting blending). */
  private pushAdditiveTexQuad(
    x: number, y: number, w: number, h: number,
    region: { u0: number; v0: number; u1: number; v1: number },
    r: number, g: number, b: number, a: number,
    flipV = false,
    vFrac = 1,
  ): void {
    if (this.additiveQuadCount >= ADDITIVE_MAX_QUADS) return;
    const savedBuffer = this.buffer;
    const savedCount = this.quadCount;
    this.buffer = this.additiveBuffer;
    this.quadCount = this.additiveQuadCount;
    this.pushTexQuad(x, y, w, h, region, r, g, b, a, flipV, vFrac);
    this.additiveQuadCount = this.quadCount;
    this.buffer = savedBuffer;
    this.quadCount = savedCount;
  }
  private quadRgb(
    x: number, y: number, w: number, h: number,
    rgb: readonly [number, number, number], alpha: number, radius = 0,
    gradientRgb?: readonly [number, number, number], gradientAlpha?: number,
  ): void {
    const a = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
    if (gradientRgb !== undefined) {
      const ga = gradientAlpha ?? alpha;
      const gb = ga < 0 ? 0 : ga > 1 ? 1 : ga;
      this.pushQuadNumbers(x, y, w, h, rgb[0], rgb[1], rgb[2], a, gradientRgb[0], gradientRgb[1], gradientRgb[2], gb, radius);
    } else {
      this.pushQuadNumbers(x, y, w, h, rgb[0], rgb[1], rgb[2], a, rgb[0], rgb[1], rgb[2], a, radius);
    }
  }

  render(frame: PlayfieldFrame): void {
    const gl = this.gl;
    const canvas = this.canvas;
    if (!gl || !canvas || !this.program || !this.vao || !this.vbo) return;
    if (gl.isContextLost()) return;
    const { width, height, columns, notes, settingsSlice } = frame;
    const receptorY = frame.receptorY;
    if (width <= 0 || height <= 0) return;

    this.quadCount = 0;
    this.additiveQuadCount = 0;

    const upscroll = !!settingsSlice.scrollUpwards;
    // Note/receptor size + opacity are permanently locked at 100% for all skins (non-adjustable).
    const noteScale = 1;
    const receptorScale = 1;
    const receptorOpacity = 1;
    const noteHeight = getArgonNoteHeight(settingsSlice);
    const keyCount = this.keyCount;

    // Per-column RGB resolved once per frame (no CSS parsing per note;
    // scratch arrays reused to avoid per-frame Array allocations).
    const laneBase = this.laneBaseScratch;
    const laneDarkLane = this.laneDarkLaneScratch;
    const laneDarkBody = this.laneDarkBodyScratch;
    const laneLightHead = this.laneLightHeadScratch;
    const laneLightPulse = this.laneLightPulseScratch;
    const laneTriAccent = this.laneTriAccentScratch;
    const laneTriHold = this.laneTriHoldScratch;
    const laneTriTint = this.laneTriTintScratch;
    const styleForLanes = resolvePlayfieldStyle(settingsSlice);
    const trianglesLanes = styleForLanes === 'triangles';
    for (let i = 0; i < keyCount; i++) {
      const col = columns[i];
      if (!col) { laneBase[i] = null; laneDarkLane[i] = null; laneDarkBody[i] = null; laneLightHead[i] = null; laneLightPulse[i] = null; laneTriAccent[i] = null; laneTriHold[i] = null; laneTriTint[i] = null; continue; }
      const base = getCachedNormalizedRgb(col.color);
      laneBase[i] = base;
      if (trianglesLanes) {
        // Reference lanes are near-black tints of the accent, not the
        // saturated lookup colour: keep ~22% of the hue over the dimmed
        // background. Accent/hold/tint are brighter derivatives.
        const bg = col.bgColor ? getCachedNormalizedRgb(col.bgColor) : base;
        laneDarkLane[i] = [bg[0] * 0.22, bg[1] * 0.22, bg[2] * 0.22];
        const acc: readonly [number, number, number] = [Math.min(1, bg[0] * 2.1), Math.min(1, bg[1] * 2.1), Math.min(1, bg[2] * 2.1)];
        laneTriAccent[i] = acc;
        laneTriHold[i] = [Math.min(1, bg[0] * 1.45), Math.min(1, bg[1] * 1.45), Math.min(1, bg[2] * 1.45)];
        laneTriTint[i] = [1 + (acc[0] - 1) * 0.12, 1 + (acc[1] - 1) * 0.12, 1 + (acc[2] - 1) * 0.12];
      } else {
        laneDarkLane[i] = col.bgColor ? getCachedNormalizedRgb(col.bgColor) : darkenCached(col.color, 3);
        laneTriAccent[i] = null;
        laneTriHold[i] = null;
        laneTriTint[i] = null;
      }
      laneDarkBody[i] = darkenCached(col.color, 0.6);
      laneLightHead[i] = lightenCached(col.color, 0.1);
      laneLightPulse[i] = lightenCached(col.color, 0.2);
    }
    const failedRgb = getCachedNormalizedRgb('rgb(48,52,64)');
    const whiteRgb = getCachedNormalizedRgb('#ffffff');
    const blackRgb = getCachedNormalizedRgb('#000000');
    const grayRgb = getCachedNormalizedRgb('rgb(196,196,196)');
    const separatorRgb = getCachedNormalizedRgb('rgb(71,85,105)');
    const laneGlowRgb = getCachedNormalizedRgb('rgb(59,130,246)');
    const failedOutlineRgb = getCachedNormalizedRgb('#64748b');

    // RhythmPlus bar skins share geometry: full column width, slim 8px bars.
    const playStyle = styleForLanes;
    const isBarStyle = playStyle === 'rhythmplus' || playStyle === 'rhythmplus-dynamic';
    const isTriangles = playStyle === 'triangles';
    const isDynamicBar = playStyle === 'rhythmplus-dynamic';
    const barH = 8 * noteScale;
    // Imported .osk skin (textured path): regions present = sprite drawn,
    // absent = the procedural paths below stay as per-element fallback.
    const osk = frame.oskSkin ?? null;
    const oskRegions = osk?.regions ?? null;
    const hasOskTex = !!(osk?.atlas && oskRegions);
    // .osk assets only skin the default (Argon-style) playfield. The built-in
    // Triangles and RhythmPlus skins are excluded from .osk modifications.
    const oskActive = hasOskTex && !isBarStyle && !isTriangles;
    // Lazer GetAnimation playback: notes/heads/tails loop at 60fps on a
    // global clock phase; hold bodies tick at 30ms only while being hit
    // (frame 0 otherwise); keys are static (handled by absent frameCounts).
    const oskRegionFor = (part: string, col: number) => {
      if (!oskRegions) return undefined;
      const count = osk?.frameCounts[`${part}:${col}`] ?? 0;
      if (count > 1) {
        const f = lazerNoteFrameIndex(frame.timeMs, count);
        return oskRegions[`${part}:${col}#${f}`] ?? oskRegions[`${part}:${col}`];
      }
      return oskRegions[`${part}:${col}`];
    };
    const oskBodyRegionFor = (col: number, noteTime: number, isHolding: boolean) => {
      if (!oskRegions) return undefined;
      const count = osk?.frameCounts[`noteL:${col}`] ?? 0;
      if (count > 1) {
        const f = isHolding ? lazerBodyFrameIndex(frame.timeMs - noteTime, count) : 0;
        return oskRegions[`noteL:${col}#${f}`] ?? oskRegions[`noteL:${col}`];
      }
      return oskRegions[`noteL:${col}`];
    };
    const oskNamedRegionFor = (regionKey: string, frameIndex: number) => {
      if (!oskRegions) return undefined;
      const count = osk?.frameCounts[regionKey] ?? 0;
      if (count > 1) {
        return oskRegions[`${regionKey}#${frameIndex % count}`] ?? oskRegions[regionKey];
      }
      return oskRegions[regionKey];
    };

    if (isBarStyle) {
      // Bar-skin lanes: separator lines + border + fixed-blue press glow.
      // No filled lane background (the playfield clear color shows through).
      const sepA = settingsSlice.laneSeparatorOpacity ?? 0.30;
      const borderA = Math.min(1, sepA * 1.5);
      for (let i = 0; i < keyCount; i++) {
        const col = columns[i];
        if (!col) continue;
        this.quadRgb(col.x, 0, 1, height, separatorRgb, sepA, 0);
        if (col.glow > 0) {
          const ga = 0.3 * col.glow;
          if (upscroll) this.pushQuadNumbers(col.x, 0, col.width, receptorY, laneGlowRgb[0], laneGlowRgb[1], laneGlowRgb[2], ga, laneGlowRgb[0], laneGlowRgb[1], laneGlowRgb[2], 0, 0);
          else this.pushQuadNumbers(col.x, receptorY, col.width, height - receptorY, laneGlowRgb[0], laneGlowRgb[1], laneGlowRgb[2], 0, laneGlowRgb[0], laneGlowRgb[1], laneGlowRgb[2], ga, 0);
        }
      }
      this.quadRgb(0, 0, width, 1, separatorRgb, borderA, 0);
      this.quadRgb(0, height - 1, width, 1, separatorRgb, borderA, 0);
      this.quadRgb(0, 0, 1, height, separatorRgb, borderA, 0);
      this.quadRgb(width - 1, 0, 1, height, separatorRgb, borderA, 0);
    } else if (isTriangles) {
      // Triangles lanes: full-width near-black tinted lanes (outer magenta,
      // inner green in 4K) with thin black separators. Pressing a lane
      // washes it with the accent, peaking at the judgement line and
      // spilling into the footer below it.
      for (let i = 0; i < keyCount; i++) {
        const col = columns[i];
        if (!col) continue;
        const lane = laneDarkLane[i];
        if (lane) this.quadRgb(col.x, 0, col.width, height, lane, 0.94, 0);
        if (i > 0) this.quadRgb(col.x - 0.5, 0, 1, height, blackRgb, 0.55, 0);
        const press = Math.max(col.glow, col.pressed ? 1 : 0);
        const accent = laneTriAccent[i];
        if (press > 0 && accent) {
          const aboveH = Math.min(190, receptorY);
          const belowH = Math.min(140, height - receptorY);
          if (upscroll) {
            this.pushQuadNumbers(col.x, receptorY, col.width, belowH, accent[0], accent[1], accent[2], 0.26 * press, accent[0], accent[1], accent[2], 0, 0);
            this.pushQuadNumbers(col.x, receptorY - aboveH, col.width, aboveH, accent[0], accent[1], accent[2], 0, accent[0], accent[1], accent[2], 0.26 * press, 0);
          } else {
            this.pushQuadNumbers(col.x, receptorY - aboveH, col.width, aboveH, accent[0], accent[1], accent[2], 0, accent[0], accent[1], accent[2], 0.30 * press, 0);
            this.pushQuadNumbers(col.x, receptorY, col.width, belowH, accent[0], accent[1], accent[2], 0.22 * press, accent[0], accent[1], accent[2], 0, 0);
          }
        }
      }
      this.quadRgb(0, 0, 1, height, blackRgb, 0.6, 0);
      this.quadRgb(width - 1, 0, 1, height, blackRgb, 0.6, 0);
    } else {
      // Argon lanes: translucent lane-colour bars over the background
      // (lazer parity) — no opaque black stage behind them, so the dimmed
      // beatmap background / video shows through the gaps and tints the
      // bars. The transient pressed-lane glow draws on top.
      for (let i = 0; i < keyCount; i++) {
        const col = columns[i];
        if (!col) continue;
        const ix = col.x + ARGON_COLUMN_GAP / 2;
        const iw = Math.max(1, col.width - ARGON_COLUMN_GAP);
        const dark = laneDarkLane[i];
        const oskBg = hasOskTex && osk ? osk.columnBackgrounds[i] : null;
        if (oskBg) {
          // Skin lane background (ini Colour#): replaces the Argon bar.
          this.quadRgb(col.x, 0, col.width, height, [oskBg.r, oskBg.g, oskBg.b], oskBg.a, 0);
        } else if (dark) this.quadRgb(ix, 0, iw, height, dark, 0.8, ARGON_CORNER_RADIUS);
        const press = Math.max(col.glow, col.pressed ? 1 : 0);
        if (press > 0) {
          // Pressed-lane glow, concentrated around the receptor: the bottom
          // third of the note lane above it and the top half of the key strip
          // below it, peak alpha at the judgement line (normal blending).
          const base = laneBase[i];
          if (base) {
            const peak = 0.5 * press;
            const above = receptorY / 3;
            const below = (height - receptorY) / 2;
            this.pushQuadNumbers(ix, receptorY - above, iw, above, base[0], base[1], base[2], 0, base[0], base[1], base[2], peak, 0);
            this.pushQuadNumbers(ix, receptorY, iw, below, base[0], base[1], base[2], peak, base[0], base[1], base[2], 0, 0);
          }
        }
      }
      // Lane borders (.osk only): lazer LegacyStageBackground lines
      // (ColourColumnLine, ColumnLineWidth[0..Keys] at x0.74, doubled alpha;
      // right line only on the last column before skin version 2.4, since
      // older skins use the next column's left line). Built-in skins
      // (Argon/Triangles/RhythmPlus) draw no separator lines here.
      if (osk?.columnLineWidthRatios && columns.length > 0) {
        const lineRatios = osk.columnLineWidthRatios;
        const lc = osk.columnLineColor;
        const lineRgb: readonly [number, number, number] = lc ? [lc.r, lc.g, lc.b] : whiteRgb;
        const lineA = Math.min(1, (lc?.a ?? 1) * 2);
        const drawRight = (osk.skinVersion ?? 0) >= 2.4;
        for (let i = 0; i < keyCount; i++) {
          const col = columns[i];
          if (!col) continue;
          const lw = (lineRatios[i] ?? 0) * width;
          if (lw > 0) this.quadRgb(col.x, 0, lw, height, lineRgb, lineA, 0);
          const isLast = i === keyCount - 1;
          if (drawRight || isLast) {
            const rw = (lineRatios[i + 1] ?? 0) * width;
            if (rw > 0) this.quadRgb(col.x + col.width - rw, 0, rw, height, lineRgb, lineA, 0);
          }
        }
      }
    }

    // OSK hit target + key area, behind the notes (lazer LegacyStageBackground
    // / LegacyHitTarget parity): stage-width hint sprite at x1.4425 vertical
    // scale centred on the judgement line, plus the 1px judgement line.
    const drawOskKeys = () => {
      if (!oskActive || !oskRegions) return;
      for (let i = 0; i < keyCount; i++) {
        const col = columns[i];
        if (!col) continue;
        const keyRegion = (col.pressed ? oskRegionFor('keyD', i) : oskRegionFor('key', i)) ?? oskRegionFor('key', i) ?? oskRegionFor('keyD', i);
        if (!keyRegion) continue;
        const kh = lazerSpriteHeightPx(keyRegion.dh ?? keyRegion.h, height);
        const ky = upscroll ? 0 : height - kh;
        this.pushTexQuad(col.x, ky, col.width, kh, keyRegion, 1, 1, 1, receptorOpacity, upscroll);
      }
    };
    if (oskActive && oskRegions && osk) {
      const hintRegion = oskRegions['stageHint'];
      if (hintRegion && hintRegion.w > 0) {
        const hh = lazerSpriteHeightPx(hintRegion.dh ?? hintRegion.h, height, 1.44225);
        this.pushTexQuad(0, receptorY - hh / 2, width, hh, hintRegion, 1, 1, 1, 1);
      } else {
        this.quadRgb(0, receptorY - 1.5, width, 3, whiteRgb, 0.85, 0);
      }
      if (osk.showJudgementLine) {
        const jc = osk.judgementLineColor;
        const jRgb: readonly [number, number, number] = jc ? [jc.r, jc.g, jc.b] : whiteRgb;
        this.quadRgb(0, receptorY - 0.5, width, Math.max(1, height / 768), jRgb, 0.9 * (jc?.a ?? 1), 0);
      }
      if (osk.keysUnderNotes) drawOskKeys();
    }

    // Measure guide lines (visual only, osu!lazer mania parity): thin white
    // lines scrolling with the beat, brighter on the downbeat of every
    // time-signature group, fading out 150ms after crossing the receptor.
    // Never hit objects — drawn behind holds and notes.
    const frameBarLines = frame.barLines;
    if (settingsSlice.showMeasureLines !== false && frameBarLines && frameBarLines.length > 0) {
      const nowMs = frame.timeMs;
      for (let i = 0; i < frameBarLines.length; i++) {
        const guide = frameBarLines[i];
        if (!guide) continue;
        const pastMs = nowMs - guide.time;
        const fade = pastMs <= 0 ? 1 : Math.max(0, 1 - pastMs / 150);
        if (fade <= 0.001) continue;
        const guideH = guide.major ? 1.7 : 1.2;
        const guideAlpha = (guide.major ? 0.5 : 0.2) * fade;
        this.quadRgb(0, guide.y - guideH / 2, width, guideH, whiteRgb, guideAlpha, 0);
      }
    }

    // Hold bodies. Segment Y values are already SV-projected by
    // getVisibleNotes; only the anchored start snaps to the receptor.
    // Pulse phase is constant for the frame: hoist the sin out of the loop.
    const pulsePhase = (frame.timeMs / 160) * Math.PI * 2;
    const pulseBase = 0.75 + 0.25 * Math.sin(pulsePhase);
    // Bar-skin hold geometry (legacy bar path): trims the endpoint join and
    // extends free ends by half a bar, with square joins. Single-radius SDF
    // quads cannot round one end only, so joined ends rely on the endpoint
    // cap drawn over the joint (same as the legacy overdraw).
    const useBarPadding = playStyle === 'rhythmplus';
    const barPad = (8 * noteScale) / 2;
    const barSegRect = (a: number, b: number, trimStart: boolean, trimEnd: boolean) => {
      const lowerY = Math.min(a, b);
      const upperY = Math.max(a, b);
      const startsAtLowerEdge = a <= b;
      const lowerExtension = startsAtLowerEdge ? (trimStart ? 0 : barPad) : (trimEnd ? 0 : barPad);
      const upperExtension = startsAtLowerEdge ? (trimEnd ? 0 : barPad) : (trimStart ? 0 : barPad);
      return { drawY: lowerY - lowerExtension, drawH: upperY - lowerY + lowerExtension + upperExtension };
    };
    // 2px dynamic-style outline: sides always, caps unless trimmed at the
    // endpoint join. Square corners (the legacy roundRect-4 arcs are not
    // representable in the single-radius batched quad).
    const barOutline = (x: number, y: number, w: number, h: number, rgb: readonly [number, number, number], alpha: number, skipTop: boolean, skipBottom: boolean) => {
      const t = 2;
      if (h > t * 2 && w > t) {
        this.quadRgb(x, y + t, t, h - t * 2, rgb, alpha, 0);
        this.quadRgb(x + w - t, y + t, t, h - t * 2, rgb, alpha, 0);
      }
      if (!skipTop && w > t * 2) this.quadRgb(x + t, y, w - t * 2, t, rgb, alpha, 0);
      if (!skipBottom && w > t * 2) this.quadRgb(x + t, y + h - t, w - t * 2, t, rgb, alpha, 0);
    };
    for (const n of notes) {
      if (n.type !== 'hold' || n.endY === undefined) continue;
      if (isHoldSuccessfullyCompleted(n)) continue;
      const col = columns[n.column];
      if (!col) continue;
      const anchored = isHoldBodyAnchored(n);
      let visualStartY = getNoteVisualY(n.bodyStartY ?? n.y, settingsSlice);
      if (anchored) visualStartY = receptorY;
      const visualEndY = getNoteVisualY(n.endY, settingsSlice);
      // A held long note is eaten by the receptor: once the held tail reaches
      // or passes the judgement line the whole body is consumed and must not
      // trail below it.
      if (anchored && (upscroll ? visualEndY <= receptorY : visualEndY >= receptorY)) {
        continue;
      }
      const bodySegments = n.tailSegments !== undefined
        ? n.tailSegments
        : [{ startY: visualStartY, endY: visualEndY }];
      const missed = n.missedTailSegments;
      // Avoid concat/merge allocs when there is nothing missed to union.
      let renderSegments = bodySegments;
      if (n.holdRulesVersion === 2 && missed && missed.length > 0) {
        const combined = new Array(bodySegments.length + missed.length);
        for (let s = 0; s < bodySegments.length; s++) combined[s] = bodySegments[s];
        for (let s = 0; s < missed.length; s++) combined[bodySegments.length + s] = missed[s];
        renderSegments = mergeVisibleTailSegments(combined);
      }
      const failed = !!n.isHoldFailed;
      const hitting = n.isHolding !== undefined
        ? n.isHolding
        : (n.isHit && !n.isReleased && !n.isHoldFailed);
      const pulse = hitting && !failed ? pulseBase : 0;
      if (oskActive && oskRegions) {
        const bodyRegion = oskBodyRegionFor(n.column, n.time, hitting);
        if (bodyRegion) {
          const tint = failed ? 0.35 : 1;
          const bodyAlpha = n.opacity * (failed ? 0.45 : 1);
          for (const seg of renderSegments) {
            const topY = Math.min(seg.startY, seg.endY);
            const h = Math.abs(seg.endY - seg.startY);
            if (h <= 0.5 || topY > height + 100 || topY + h < -100) continue;
            if (osk?.noteBodyStyle === 0) {
              // NoteBodyStyle Stretch: single stretched sprite per segment.
              this.pushTexQuad(col.x, topY, col.width, h, bodyRegion, tint, tint, tint, bodyAlpha, upscroll);
            } else {
              // Lazer default: body texture repeats at natural aspect.
              const tileH = Math.max(1, col.width * (bodyRegion.h / Math.max(1, bodyRegion.w)));
              for (let ty = topY; ty < topY + h - 0.5; ty += tileH) {
                const th = Math.min(tileH, topY + h - ty);
                this.pushTexQuad(col.x, ty, col.width, th, bodyRegion, tint, tint, tint, bodyAlpha, upscroll, th / tileH);
              }
            }
          }
          continue;
        }
      }
      if (isTriangles) {
        // Triangles hold body: full column width, bright accent near-solid
        // (magenta outer / green inner in the reference shots).
        const triBase = laneBase[n.column];
        if (!triBase) continue;
        const bodyC = failed ? failedRgb : (laneTriHold[n.column] ?? triBase);
        const bodyA = n.opacity * (failed ? 0.45 : TRIANGLES_HOLD_BODY_OPACITY);
        for (const seg of renderSegments) {
          const topY = Math.min(seg.startY, seg.endY);
          const h = Math.abs(seg.endY - seg.startY);
          if (h <= 0.5 || topY > height + 100 || topY + h < -100) continue;
          this.quadRgb(col.x, topY, col.width, h, bodyC, bodyA, 0);
          if (pulse > 0) this.quadRgb(col.x, topY, col.width, h, bodyC, 0.3 * pulse * n.opacity, 0);
        }
        if (n.hitSegmentStartY !== undefined && n.hitSegmentEndY !== undefined) {
          const hs = getNoteVisualY(n.hitSegmentStartY, settingsSlice);
          const he = getNoteVisualY(n.hitSegmentEndY, settingsSlice);
          this.quadRgb(col.x, Math.min(hs, he), col.width, Math.abs(he - hs), bodyC, n.opacity * (failed ? 0.45 : 1), 0);
        }
        continue;
      }
      const baseRgb = laneBase[n.column];
      if (isBarStyle) {
        if (!baseRgb) continue;
        const colW = col.width;
        const bw = colW * noteScale;
        const bx = col.x + (colW - bw) / 2;
        const fadeStart = n.opacity;
        const fadeEnd = n.endOpacity ?? n.opacity;
        // Legacy v2 bar padding: segments shift by half a bar so the body
        // meets the endpoint cap (classic style only).
        const needPadShift = useBarPadding && n.holdRulesVersion === 2;
        let barSegs = renderSegments;
        let barEp = n.endpointTailSegment;
        if (needPadShift) {
          barSegs = renderSegments.map((s) => ({
            startY: getNoteVisualY(s.startY, settingsSlice),
            endY: getNoteVisualY(s.endY, settingsSlice),
          }));
          barEp = n.endpointTailSegment
            ? {
              startY: getNoteVisualY(n.endpointTailSegment.startY, settingsSlice),
              endY: getNoteVisualY(n.endpointTailSegment.endY, settingsSlice),
            }
            : undefined;
        }
        const drawBarFill = (x: number, y: number, w: number, h: number, radius: number) => {
          if (h <= 0.5) return;
          if (y > height + 100 || y + h < -100) return;
          // Dynamic bodies are a 0.55-alpha lane wash; classic bodies are
          // solid. Both dim to the failed gray while failed (classic failed
          // is the legacy 0.5-alpha gray, dynamic a flat 0.55 wash).
          const c = failed ? failedOutlineRgb : baseRgb;
          const alphaScale = isDynamicBar ? 0.55 : (failed ? 0.5 : 1);
          const a0 = fadeStart * alphaScale;
          const a1 = fadeEnd * alphaScale;
          this.pushQuadNumbers(x, y, w, h, c[0], c[1], c[2], a0, c[0], c[1], c[2], a1, radius);
        };
        for (const seg of barSegs) {
          const epStart = barEp?.startY;
          const joinsStart = epStart !== undefined && Math.abs(seg.startY - epStart) < 0.001;
          const joinsEnd = epStart !== undefined && Math.abs(seg.endY - epStart) < 0.001;
          const r = barSegRect(seg.startY, seg.endY, joinsStart, joinsEnd);
          const startsLower = seg.startY <= seg.endY;
          const compact = Math.abs(seg.startY - seg.endY) <= Math.max(24, 20 * noteScale);
          drawBarFill(bx, r.drawY, bw, r.drawH, isDynamicBar && !compact ? 4 : 0);
          if (isDynamicBar) {
            const oc = failed ? failedOutlineRgb : baseRgb;
            barOutline(bx, r.drawY, bw, r.drawH, oc, Math.min(1, fadeStart), startsLower ? joinsStart : joinsEnd, startsLower ? joinsEnd : joinsStart);
          }
        }
        if (barEp) {
          const r = barSegRect(barEp.startY, barEp.endY, true, false);
          drawBarFill(bx, r.drawY, bw, r.drawH, isDynamicBar ? 4 : 0);
          if (isDynamicBar) {
            const oc = failed ? failedOutlineRgb : baseRgb;
            const startsLower = barEp.startY <= barEp.endY;
            barOutline(bx, r.drawY, bw, r.drawH, oc, Math.min(1, fadeStart), startsLower, !startsLower);
          }
        }
        if (n.hitSegmentStartY !== undefined && n.hitSegmentEndY !== undefined) {
          const hs = getNoteVisualY(n.hitSegmentStartY, settingsSlice);
          const he = getNoteVisualY(n.hitSegmentEndY, settingsSlice);
          const r = barSegRect(hs, he, false, false);
          if (baseRgb) this.pushQuadNumbers(bx, r.drawY, bw, r.drawH, baseRgb[0], baseRgb[1], baseRgb[2], fadeStart, baseRgb[0], baseRgb[1], baseRgb[2], fadeEnd, isDynamicBar ? 4 : 0);
        }
        continue;
      }
      const ix = col.x + ARGON_COLUMN_GAP / 2;
      const iw = Math.max(1, col.width - ARGON_COLUMN_GAP);
      const rw = iw * noteScale;
      const rx = ix + (iw - rw) / 2;
      const bodyRgb = failed ? failedRgb : laneDarkBody[n.column];
      const pulseRgb = laneLightPulse[n.column];
      for (const seg of renderSegments) {
        const topY = Math.min(seg.startY, seg.endY);
        const h = Math.abs(seg.endY - seg.startY);
        if (h <= 0.5) continue;
        if (topY > height + 100 || topY + h < -100) continue;
        const alpha = n.opacity * (failed ? 0.45 : 1);
        if (bodyRgb) this.quadRgb(rx, topY, rw, h, bodyRgb, alpha, ARGON_CORNER_RADIUS);
        if (pulse > 0 && pulseRgb) {
          const glowAlpha = 0.3 * pulse * n.opacity;
          this.pushQuadNumbers(rx, topY, rw, h, pulseRgb[0], pulseRgb[1], pulseRgb[2], glowAlpha, pulseRgb[0], pulseRgb[1], pulseRgb[2], 0, 0);
        }
      }
      if (n.hitSegmentStartY !== undefined && n.hitSegmentEndY !== undefined) {
        const hs = getNoteVisualY(n.hitSegmentStartY, settingsSlice);
        const he = getNoteVisualY(n.hitSegmentEndY, settingsSlice);
        if (baseRgb) this.quadRgb(rx, Math.min(hs, he), rw, Math.abs(he - hs), baseRgb, n.opacity, ARGON_CORNER_RADIUS);
      }
    }

    // Note heads + tails. Rice/hold-head notes are a single solid argon
    // slab (full-height vivid gradient + white judgement-side lip + white
    // glyph drawn procedurally in the shader), with no dark far-side cap
    // and no translucent overhang.
    // Like lazer argon there is no separation shadow: notes sit flush with
    // no transparent overhang on the far side. Hold tails reuse the hold
    // body treatment (same dark base + same hold pulse over the full piece,
    // no lip, no glyph) so the tail reads as one seamless structure with
    // the middle instead of a detached darker cap. The closure performs no
    // allocations: colors resolve to cached tuples and quads write directly
    // into the preallocated buffer.
    // Triangles note piece: a near-white capsule spanning the full lane
    // width, with a soft accent bloom underneath and a faint accent
    // accent edge on the judgement side. Hold caps reuse it in white.
    const drawTrianglesPiece = (x: number, w: number, column: number, centerY: number, o: number) => {
      if (o <= 0 || centerY > height + 100 || centerY < -100) return;
      const base = laneBase[column];
      if (!base) return;
      const by = centerY - TRIANGLES_NOTE_HEIGHT / 2;
      const inset = 0;
      const coreW = Math.max(1, w - inset * 2);
      const accent = laneTriAccent[column];
      const tint = laneTriTint[column] ?? whiteRgb;
      if (accent) this.quadRgb(x, by - 3, coreW, TRIANGLES_NOTE_HEIGHT + 6, accent, o * 0.22, TRIANGLES_NOTE_CORNER_RADIUS + 3);
      this.quadRgb(x + inset, by, coreW, TRIANGLES_NOTE_HEIGHT, tint, o, TRIANGLES_NOTE_CORNER_RADIUS);
      const edgeY = upscroll ? by : by + TRIANGLES_NOTE_HEIGHT - 2;
      if (accent) this.quadRgb(x, edgeY, coreW, 2, accent, o * 0.18, 1);
    };
    const drawNotePiece = (rx: number, topY: number, rw: number, column: number, opacity: number, variant: 'rice' | 'head' | 'tail', tailPulse = 0, tailFailed = false) => {
      if (topY > height + 100 || topY + noteHeight < -100) return;
      const o = opacity;
      if (o <= 0) return;
      const dark = laneDarkBody[column];
      const base = laneBase[column];
      const light = laneLightHead[column];
      if (!dark || !base) return;
      if (variant === 'tail') {
        // Seamless with the hold middle: same base color as the body
        // (failed gray when failed, otherwise the darkened lane color) and
        // the same hold pulse glow across the full piece height, so the end
        // fades in and out together with the middle instead of sitting dark.
        const tailBase = tailFailed ? failedRgb : dark;
        const tailAlpha = o * (tailFailed ? 0.45 : 1);
        if (tailBase) this.quadRgb(rx, topY, rw, noteHeight, tailBase, tailAlpha, ARGON_CORNER_RADIUS);
        if (tailPulse > 0 && !tailFailed) {
          const pulseRgb = laneLightPulse[column];
          if (pulseRgb) {
            const glowAlpha = 0.3 * tailPulse * o;
            this.pushQuadNumbers(rx, topY, rw, noteHeight, pulseRgb[0], pulseRgb[1], pulseRgb[2], glowAlpha, pulseRgb[0], pulseRgb[1], pulseRgb[2], 0, 0);
          }
        }
        return;
      }
      // Solid argon slab: one full-height vivid gradient (light far side
      // into the lane base at the judgement side) carrying the glyph, plus
      // the white judgement-side lip below. No dark cap on top, so the note
      // reads as a single solid colour.
      const solidTop = light ?? base;
      const glyph = variant === 'rice' ? GLYPH_CHEVRON : GLYPH_BAR;
      this.pushGlyphQuadNumbers(rx, topY, rw, noteHeight, solidTop[0], solidTop[1], solidTop[2], o, base[0], base[1], base[2], o, ARGON_CORNER_RADIUS, glyph);
      const lipH = ARGON_CORNER_RADIUS * 2;
      const lipY = upscroll ? topY : topY + noteHeight - lipH;
      this.quadRgb(rx, lipY, rw, lipH, whiteRgb, o, lipH / 2);
    };

    for (const n of notes) {
      if (n.type === 'normal' && (n.isHit || n.isMissed)) continue;
      const col = columns[n.column];
      if (!col) continue;
      const shouldDrawHead = n.type === 'normal'
        ? (!n.isHit && !n.isMissed)
        : (n.isMissed || !n.isHit);
      if (oskActive && oskRegions) {
        const headRegion = oskRegionFor(n.type === 'hold' ? 'noteH' : 'note', n.column)
          ?? (n.type === 'hold' ? oskRegionFor('note', n.column) : undefined);
        const tailRegion = n.type === 'hold'
          ? oskRegionFor('noteT', n.column) ?? oskRegionFor('noteH', n.column) ?? oskRegionFor('note', n.column)
          : undefined;
        if (headRegion || tailRegion) {
          const drawOskPiece = (region: { u0: number; v0: number; u1: number; v1: number; w: number; h: number }, centerY: number, opacity: number, flipV = upscroll) => {
            const spriteH = osk?.noteHeightScaleRatio
              ? (region.h / Math.max(1, region.w)) * osk.noteHeightScaleRatio * width
              : col.width * (region.h / Math.max(1, region.w));
            this.pushTexQuad(col.x, centerY - spriteH / 2, col.width, spriteH, region, 1, 1, 1, opacity, flipV);
          };
          if (shouldDrawHead) {
            let o = n.opacity;
            if (n.type === 'hold' && n.isHoldFailed) o *= 0.35;
            if (headRegion) drawOskPiece(headRegion, getNoteVisualY(n.y, settingsSlice), o);
          }
          if (n.type === 'hold' && n.endY !== undefined && tailRegion) {
            const releaseDone = n.holdRulesVersion !== 2
              ? (n.isReleased && !n.isReleaseMissed)
              : n.isReleaseHit;
            const tailConsumed = n.holdRulesVersion === 3 && n.isHit && !n.isMissed &&
              n.earlyReleaseTime === undefined && !!n.isEndPassed;
            if (!releaseDone && !tailConsumed) {
              let o = n.endOpacity ?? n.opacity;
              if (n.isHoldFailed) o *= 0.35;
              /* Lazer tails flip opposite to heads: the cap points away from the body. */
              drawOskPiece(tailRegion, getNoteVisualY(n.endY, settingsSlice), o, !upscroll);
            }
          }
          continue;
        }
      }
      if (isTriangles) {
        if (shouldDrawHead) {
          let o = n.opacity;
          if (n.type === 'hold' && n.isHoldFailed) o *= 0.35;
          drawTrianglesPiece(col.x, col.width, n.column, getNoteVisualY(n.y, settingsSlice), o);
        }
        if (n.type === 'hold' && n.endY !== undefined) {
          const releaseDone = n.holdRulesVersion !== 2
            ? (n.isReleased && !n.isReleaseMissed)
            : n.isReleaseHit;
          const tailConsumed = n.holdRulesVersion === 3 && n.isHit && !n.isMissed &&
            n.earlyReleaseTime === undefined && !!n.isEndPassed;
          if (!releaseDone && !tailConsumed) {
            let o = n.endOpacity ?? n.opacity;
            if (n.isHoldFailed) o *= 0.35;
            drawTrianglesPiece(col.x, col.width, n.column, getNoteVisualY(n.endY, settingsSlice), o);
          }
        }
        continue;
      }
      if (isBarStyle) {
        // RhythmPlus bars: slim 8px timing bars, full column width. Classic
        // fills; dynamic outlines in white (hold heads outline only, normal
        // notes get a filled bar + white inner highlight).
        const colW = col.width;
        const bw = colW * noteScale;
        const bx = col.x + (colW - bw) / 2;
        const baseRgb = laneBase[n.column];
        if (!baseRgb) continue;
        if (shouldDrawHead) {
          const centerY = getNoteVisualY(n.y, settingsSlice);
          let o = n.opacity;
          if (n.type === 'hold' && n.isHoldFailed) o *= 0.35;
          const by = centerY - barH / 2;
          if (isDynamicBar) {
            const isHoldHead = n.type === 'hold';
            if (!isHoldHead) {
              this.quadRgb(bx, by, bw, barH, baseRgb, o, 0);
            }
            barOutline(bx, by, bw, barH, whiteRgb, o, false, false);
            if (!isHoldHead) {
              this.quadRgb(bx + 3, centerY - 1, Math.max(1, bw - 6), 2, whiteRgb, 0.85 * o, 1);
            }
          } else {
            this.quadRgb(bx, by, bw, barH, baseRgb, o, 0);
          }
        }
        if (n.type === 'hold' && n.endY !== undefined) {
          const releaseDone = n.holdRulesVersion !== 2
            ? (n.isReleased && !n.isReleaseMissed)
            : n.isReleaseHit;
          // Head hit, never early-released, tail already at/past the receptor:
          // the held tail was consumed, so the cap must not trail below.
          const tailConsumed = n.holdRulesVersion === 3 && n.isHit && !n.isMissed &&
            n.earlyReleaseTime === undefined && !!n.isEndPassed;
          if (releaseDone || tailConsumed) continue;
          const centerY = getNoteVisualY(n.endY, settingsSlice);
          let o = n.endOpacity ?? n.opacity;
          if (n.isHoldFailed) o *= 0.35;
          const by = centerY - barH / 2;
          if (isDynamicBar) {
            const oc = n.isHoldFailed ? failedOutlineRgb : baseRgb;
            if (!n.isHoldFailed) {
              // Legacy 5px glow stroke ≈ a translucent rect extended 2.5px.
              this.quadRgb(bx - 2.5, by - 2.5, bw + 5, barH + 5, oc, 0.35 * o, 4.5);
            }
            barOutline(bx, by, bw, barH, oc, Math.min(1, o), false, false);
          } else {
            this.quadRgb(bx, by, bw, barH, baseRgb, o, 0);
          }
        }
        continue;
      }
      const ix = col.x + ARGON_COLUMN_GAP / 2;
      const iw = Math.max(1, col.width - ARGON_COLUMN_GAP);
      const rw = iw * noteScale;
      const rx = ix + (iw - rw) / 2;
      if (shouldDrawHead) {
        const centerY = getNoteVisualY(n.y, settingsSlice);
        let opacity = n.opacity;
        if (n.type === 'hold' && n.isHoldFailed) opacity *= 0.35;
        drawNotePiece(rx, centerY - noteHeight / 2, rw, n.column, opacity, n.type === 'hold' ? 'head' : 'rice');
      }
      if (n.type === 'hold' && n.endY !== undefined) {
        const releaseDone = n.holdRulesVersion !== 2
          ? (n.isReleased && !n.isReleaseMissed)
          : n.isReleaseHit;
        // Head hit, never early-released, tail already at/past the receptor:
        // the held tail was consumed, so the cap must not trail below.
        const tailConsumed = n.holdRulesVersion === 3 && n.isHit && !n.isMissed &&
          n.earlyReleaseTime === undefined && !!n.isEndPassed;
        if (releaseDone || tailConsumed) continue;
        const centerY = getNoteVisualY(n.endY, settingsSlice);
        const tailOpacity = n.endOpacity ?? n.opacity;
        const tailFailed = !!n.isHoldFailed;
        const tailHitting = n.isHolding !== undefined
          ? n.isHolding
          : (n.isHit && !n.isReleased && !n.isHoldFailed);
        const tailPulse = tailHitting && !tailFailed ? pulseBase : 0;
        drawNotePiece(rx, centerY - noteHeight / 2, rw, n.column, tailOpacity, 'tail', tailPulse, tailFailed);
      }
    }

    // Receptors (target + lip + key pill + pressed glow). Key labels stay DOM-only.
    // Argon receptor: translucent white hit target with
    // a solid lip on the judgement line, plus the outlined oval key pill
    // below/above the receptor (hollow white ring idle, lane-color fill
    // when pressed). Rings are two rounded quads (outer white, inner fill);
    // still zero textures, zero extra draw calls.
    // Receptor target matches the normal note height (not the 82% accent
    // zone), so keys read at the same vertical size as incoming notes.
    const hitTargetH = noteHeight * receptorScale;
    const lipH = ARGON_CORNER_RADIUS * 2;
    const CORE_H = 46;
    if (oskActive && oskRegions && osk) {
      // Stage foreground: lazer draws mania-stage-bottom at 1.6x scale,
      // anchored to the centre of the receptor end (not stretched to width).
      const bottomRegion = oskNamedRegionFor('stageBottom', lazerNoteFrameIndex(frame.timeMs, osk.frameCounts['stageBottom'] ?? 0));
      if (bottomRegion && bottomRegion.w > 0) {
        const bw = lazerSpriteHeightPx(bottomRegion.dw ?? bottomRegion.w, height, 1.6);
        const bh = lazerSpriteHeightPx(bottomRegion.dh ?? bottomRegion.h, height, 1.6);
        this.pushTexQuad((width - bw) / 2, upscroll ? 0 : height - bh, bw, bh, bottomRegion, 1, 1, 1, 0.95, upscroll);
      }
      // Stage light: animated at LightFramePerSecond, ColourLight# tint,
      // anchored at the judgement line; press lights it and release
      // squashes it back into the line over ~250ms (the glow envelope).
      const lightFrameMs = 1000 / Math.max(1, osk.lightFramePerSecond || 60);
      const lightRegion = oskNamedRegionFor('stageLight', Math.floor(Math.max(0, frame.timeMs) / lightFrameMs));
      // lightingN explosion + lightingL hold light, emitted into the
      // additive pass (drawn after the normal pass below).
      const burstCount = osk.frameCounts['lightingN'] ?? (oskRegions['lightingN'] ? 1 : 0);
      const holdLightCount = osk.frameCounts['lightingL'] ?? (oskRegions['lightingL'] ? 1 : 0);
      for (let i = 0; i < keyCount; i++) {
        const col = columns[i];
        if (!col) continue;
        const glow = col.glow;
        const flash = glow > 1 ? 1 : glow < 0 ? 0 : glow;
        const lit = col.pressed ? 1 : flash;
        if (lightRegion && lit > 0) {
          const tint = osk.columnLightColors[i];
          const squash = Math.max(0.02, lit);
          const lh = lazerSpriteHeightPx(lightRegion.dh ?? lightRegion.h, height) * squash;
          const lightIni = osk.lightPosition ?? 413;
          const hitIni = osk.hitPositionRatio !== null ? osk.hitPositionRatio * 480 : 402;
          const bottomY = receptorY + ((lightIni - hitIni) / 480) * height;
          const ly = upscroll ? bottomY : bottomY - lh;
          this.pushTexQuad(col.x, ly, col.width, lh, lightRegion, tint?.r ?? 1, tint?.g ?? 1, tint?.b ?? 1, lit * (tint?.a ?? 1));
        }
        if (burstCount > 0 && col.lastHitTimeMs !== undefined) {
          const state = lazerExplosionState(frame.timeMs - col.lastHitTimeMs, burstCount);
          const region = state ? oskNamedRegionFor('lightingN', state.frame) : undefined;
          if (state && region) {
            const ratio = osk.lightingNWidthRatios?.[i];
            const qw = ratio !== undefined && ratio > 0 ? ratio * width : col.width * 1.7;
            const qh = qw * (region.h / Math.max(1, region.w));
            this.pushAdditiveTexQuad(col.x + col.width / 2 - qw / 2, receptorY - qh / 2, qw, qh, region, 1, 1, 1, state.alpha);
          }
        }
        if (holdLightCount > 0) {
          let holdingNote: (typeof notes)[number] | undefined;
          for (const hn of notes) {
            if (hn.type === 'hold' && hn.column === i && hn.isHolding) { holdingNote = hn; break; }
          }
          let alpha = 0;
          let frameIdx = this.holdLightFrameScratch[i] ?? 0;
          if (holdingNote) {
            const age = frame.timeMs - holdingNote.time;
            alpha = Math.min(1, Math.max(0, age) / 80);
            frameIdx = Math.floor(Math.max(0, age) / lazerLightingFrameLength(holdLightCount)) % holdLightCount;
            this.holdLightFrameScratch[i] = frameIdx;
            this.holdLightPrevScratch[i] = true;
          } else {
            if (this.holdLightPrevScratch[i]) {
              this.holdLightPrevScratch[i] = false;
              this.holdLightFadeStartScratch[i] = frame.timeMs;
            }
            const fadeAge = frame.timeMs - (this.holdLightFadeStartScratch[i] ?? Number.NEGATIVE_INFINITY);
            if (fadeAge >= 0 && fadeAge < 120) alpha = 1 - fadeAge / 120;
          }
          if (alpha > 0) {
            const region = oskNamedRegionFor('lightingL', frameIdx);
            const ratio = osk.lightingLWidthRatios?.[i];
            if (region && ratio !== undefined && ratio > 0) {
              const qw = ratio * width;
              const qh = qw * (region.h / Math.max(1, region.w));
              this.pushAdditiveTexQuad(col.x + col.width / 2 - qw / 2, receptorY - qh / 2, qw, qh, region, 1, 1, 1, alpha);
            } else if (region) {
              const qw = col.width * 1.7;
              const qh = qw * (region.h / Math.max(1, region.w));
              this.pushAdditiveTexQuad(col.x + col.width / 2 - qw / 2, receptorY - qh / 2, qw, qh, region, 1, 1, 1, alpha);
            }
          }
        }
      }
      if (!osk.keysUnderNotes) drawOskKeys();
    } else if (isTriangles) {
      // Triangles receptors: a thin tinted hit line and a small hollow
      // rounded square in the footer of each lane. Press glow stays
      // strictly inside the pressed lane; no pill sits on the line.
      for (let i = 0; i < keyCount; i++) {
        const col = columns[i];
        if (!col) continue;
        const accent = laneTriAccent[i];
        const tint = laneTriTint[i] ?? whiteRgb;
        const glow = col.glow;
        const flash = glow > 1 ? 1 : glow < 0 ? 0 : glow;
        const lit = col.pressed ? 1 : flash;
        const cx = col.x + col.width / 2;
        if (lit > 0 && accent) {
          this.pushQuadNumbers(col.x, receptorY - 30, col.width, 30, accent[0], accent[1], accent[2], 0, accent[0], accent[1], accent[2], 0.42 * lit, 0);
          this.pushQuadNumbers(col.x, receptorY, col.width, 30, accent[0], accent[1], accent[2], 0.42 * lit, accent[0], accent[1], accent[2], 0, 0);
        }
        this.quadRgb(col.x, receptorY - 1.5, col.width, 3, tint, 0.95, 0);
        const sq = Math.max(11, Math.min(16, col.width * 0.20));
        const sqCY = upscroll ? receptorY - 30 : receptorY + 30;
        if (lit > 0 && accent) { const glowSize = Math.min(sq + 14, col.width); this.quadRgb(cx - glowSize / 2, sqCY - glowSize / 2, glowSize, glowSize, accent, 0.32 * lit, 8); }
        const ringRgb = lit > 0 ? whiteRgb : tint;
        this.quadRgb(cx - sq / 2, sqCY - sq / 2, sq, sq, ringRgb, lit > 0 ? 1 : 0.92, 4);
        const inner = sq - 5;
        const lane = laneDarkLane[i];
        if (lane && inner > 0) this.quadRgb(cx - inner / 2, sqCY - inner / 2, inner, inner, lane, 1, 2);
        if (col.pressed) this.quadRgb(cx - 2, sqCY - 2, 4, 4, whiteRgb, 0.9, 2);
      }
    } else {
    // Non-Triangles: bar skins keep their line receptor; Argon uses the else below.
    if (isBarStyle) {
      // RhythmPlus receptor: a slim 4px full-width line. Pressed adds a
      // translucent lane-color pad, a white line, and the lane flash.
      const rh = 4;
      const ry = receptorY - rh / 2;
      for (let i = 0; i < keyCount; i++) {
        const col = columns[i];
        if (!col) continue;
        const base = laneBase[i];
        if (col.pressed && base) {
          this.quadRgb(col.x, ry - 3, col.width, rh + 6, base, 0.45 * receptorOpacity, 0);
          this.quadRgb(col.x, ry, col.width, rh, whiteRgb, receptorOpacity, 0);
          const ga = 0.35 * receptorOpacity;
          if (upscroll) {
            this.pushQuadNumbers(col.x, 0, col.width, receptorY, base[0], base[1], base[2], ga, base[0], base[1], base[2], 0, 0);
          } else {
            this.pushQuadNumbers(col.x, receptorY, col.width, height - receptorY, base[0], base[1], base[2], 0, base[0], base[1], base[2], ga, 0);
          }
        } else {
          this.quadRgb(col.x, ry, col.width, rh, whiteRgb, 0.45 * receptorOpacity, 0);
        }
      }
    } else {
      for (let i = 0; i < keyCount; i++) {
        const col = columns[i];
        if (!col) continue;
        const ix = col.x + ARGON_COLUMN_GAP / 2;
        const iw = Math.max(1, col.width - ARGON_COLUMN_GAP);
        const pressed = col.pressed;
        // Hit flash: every note / long-note-head hit lights the receptor and
        // fades with the decaying lane glow, so a quick tap still flashes it.
        const glow = col.glow;
        const flash = glow > 1 ? 1 : glow < 0 ? 0 : glow;
        const lit = pressed ? 1 : flash;
        const base = laneBase[i];
        const darkLane = laneDarkLane[i];
        if (lit > 0) {
          // White-hot core hugging the judgement line, fading into the lane.
          const coreAlpha = 0.45 * lit * receptorOpacity;
          if (upscroll) {
            this.pushQuadNumbers(ix, receptorY, iw, CORE_H, whiteRgb[0], whiteRgb[1], whiteRgb[2], coreAlpha, whiteRgb[0], whiteRgb[1], whiteRgb[2], 0, 0);
          } else {
            this.pushQuadNumbers(ix, receptorY - CORE_H, iw, CORE_H, whiteRgb[0], whiteRgb[1], whiteRgb[2], 0, whiteRgb[0], whiteRgb[1], whiteRgb[2], coreAlpha, 0);
          }
        }
        // Idle: translucent white. Pressed: fills with the lane colour
        // (near-opaque) while the white judgement lip stays on top.
        const targetY = upscroll ? receptorY : receptorY - hitTargetH;
        const tr = base ? whiteRgb[0] + (base[0] - whiteRgb[0]) * lit : whiteRgb[0];
        const tg = base ? whiteRgb[1] + (base[1] - whiteRgb[1]) * lit : whiteRgb[1];
        const tb = base ? whiteRgb[2] + (base[2] - whiteRgb[2]) * lit : whiteRgb[2];
        const targetAlpha = (0.3 + 0.6 * lit) * receptorOpacity;
        this.pushQuadNumbers(
          ix, targetY, iw, hitTargetH,
          tr, tg, tb, targetAlpha,
          tr, tg, tb, targetAlpha,
          ARGON_CORNER_RADIUS,
        );
        // Lip ramps gray -> white with the hit flash.
        const lipR = grayRgb[0] + (1 - grayRgb[0]) * lit;
        const lipG = grayRgb[1] + (1 - grayRgb[1]) * lit;
        const lipB = grayRgb[2] + (1 - grayRgb[2]) * lit;
        this.pushQuadNumbers(
          ix, receptorY - lipH / 2, iw, lipH,
          lipR, lipG, lipB, receptorOpacity,
          lipR, lipG, lipB, receptorOpacity,
          lipH / 2,
        );
        if (base && darkLane) {
          const ovalW = Math.min(22, iw * 0.42);
          const ovalH = 14;
          const ovalCY = upscroll ? receptorY - 30 : receptorY + 30;
          const cx = ix + iw / 2;
          if (pressed) {
            const glowAlpha = 0.28 * receptorOpacity;
            const ox = cx - (ovalW + 12) / 2;
            this.pushQuadNumbers(ox, ovalCY - (ovalH + 12) / 2, ovalW + 12, ovalH + 12, base[0], base[1], base[2], glowAlpha, base[0], base[1], base[2], 0, (ovalH + 12) / 2);
          }
          // Outer white ring.
          const outerW = ovalW + 4;
          const outerH = ovalH + 4;
          this.quadRgb(cx - outerW / 2, ovalCY - outerH / 2, outerW, outerH, whiteRgb, (pressed ? 0.95 : 0.7) * receptorOpacity, outerH / 2);
          // Inner fill: lane color when pressed, lane background when idle.
          if (pressed) {
            this.quadRgb(cx - ovalW / 2, ovalCY - ovalH / 2, ovalW, ovalH, base, 0.85 * receptorOpacity, ovalH / 2);
          } else {
            this.quadRgb(cx - ovalW / 2, ovalCY - ovalH / 2, ovalW, ovalH, darkLane, 0.8 * receptorOpacity, ovalH / 2);
          }
        }
      }

      // Argon lane-bottom dots: three decorative circles per lane (one top,
      // two below). Purely cosmetic, no gameplay meaning; they brighten with
      // the same press / hit flash as the receptor.
      const dotMargin = 14;
      for (let i = 0; i < keyCount; i++) {
        const col = columns[i];
        if (!col) continue;
        const dotBase = laneBase[i];
        if (!dotBase) continue;
        const glow = col.glow;
        const flash = glow > 1 ? 1 : glow < 0 ? 0 : glow;
        const lit = col.pressed ? 1 : flash;
        const dotR = Math.max(2, Math.min(3, col.width * 0.055)) * noteScale;
        const cx = col.x + col.width / 2;
        const bottomCY = height - dotMargin - dotR;
        const topCY = bottomCY - dotR * 2.1;
        const offX = dotR * 1.9;
        const w = 0.45 * lit;
        const dr = dotBase[0] + (1 - dotBase[0]) * w;
        const dg = dotBase[1] + (1 - dotBase[1]) * w;
        const db = dotBase[2] + (1 - dotBase[2]) * w;
        const da = (0.55 + 0.45 * lit) * receptorOpacity;
        this.pushQuadNumbers(cx - dotR, topCY - dotR, dotR * 2, dotR * 2, dr, dg, db, da, dr, dg, db, da, dotR);
        this.pushQuadNumbers(cx - offX - dotR, bottomCY - dotR, dotR * 2, dotR * 2, dr, dg, db, da, dr, dg, db, da, dotR);
        this.pushQuadNumbers(cx + offX - dotR, bottomCY - dotR, dotR * 2, dotR * 2, dr, dg, db, da, dr, dg, db, da, dotR);
      }
    }

    }
    // Flashlight vignette draws last, over notes and receptors. Radius
    // math lives in flashlight.ts (combo steps + break easing, CSS px).
    this.vigRadiusCss = getFlashlightRadius(
      settingsSlice.selectedMods,
      frame.combo ?? 0,
      frame.timeMs,
      frame.breaks,
      width,
      height,
    );
    if (this.vigRadiusCss !== null && this.vigRadiusCss > 0) {
      this.pushGlyphQuadNumbers(0, 0, width, height, 0, 0, 0, 1, 0, 0, 0, 1, 0, GLYPH_VIGNETTE);
    }

    // Upload + draw in one shot.
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.buffer, 0, this.quadCount * VERTS_PER_QUAD * FLOATS_PER_VERT);
    gl.useProgram(this.program);
    gl.uniform2f(this.uResolution, canvas.width, canvas.height);
    gl.uniform1f(this.uDpr, this.dpr);
    gl.uniform1f(this.uGlyphFlip, upscroll ? 1 : 0);
    this.syncSkinTexture(osk?.atlas ?? null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.skinTexture);
    if (this.uTex) gl.uniform1i(this.uTex, 0);
    if (this.vigRadiusCss !== null && this.vigRadiusCss > 0) {
      // Fragment math runs in device px (vSize folds in uDpr).
      gl.uniform2f(this.uVigCenter, (width * 0.5) * this.dpr, receptorY * this.dpr);
      gl.uniform1f(this.uVigRadius, this.vigRadiusCss * this.dpr);
    }
    gl.viewport(0, 0, canvas.width, canvas.height);
    // Argon clears transparent (dimmed background / video shows through,
    // lazer parity); bar skins keep the opaque black stage.
    gl.clearColor(0, 0, 0, isBarStyle ? 1 : 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, this.quadCount * VERTS_PER_QUAD);
    if (this.additiveQuadCount > 0) {
      // Lazer LegacyHitExplosion / hold light: additive blending, so the
      // sprites' opaque black background adds nothing (no square).
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.additiveBuffer, 0, this.additiveQuadCount * VERTS_PER_QUAD * FLOATS_PER_VERT);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.drawArrays(gl.TRIANGLES, 0, this.additiveQuadCount * VERTS_PER_QUAD);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    }
    gl.bindVertexArray(null);
  }

  isReady(): boolean {
    return this.gl !== null && !this.gl.isContextLost() && this.program !== null;
  }

  destroy(): void {
    if (this.canvas && this.onContextLost) {
      this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    }
    // NOTE: never lose the context here. The canvas node outlives the
    // renderer (same-kind re-init, StrictMode remount) and a lost context
    // makes every later getContext call return a dead context, blanking the
    // playfield. Just drop GL objects; the context stays reusable.
    const gl = this.gl;
    if (gl && !gl.isContextLost()) {
      if (this.program) gl.deleteProgram(this.program);
      if (this.vbo) gl.deleteBuffer(this.vbo);
      if (this.vao) gl.deleteVertexArray(this.vao);
      if (this.skinTexture) gl.deleteTexture(this.skinTexture);
    }
    this.canvas = null;
    this.gl = null;
    this.program = null;
    this.vao = null;
    this.vbo = null;
    this.uResolution = null;
    this.uDpr = null;
    this.uGlyphFlip = null;
    this.uVigCenter = null;
    this.uVigRadius = null;
    this.vigRadiusCss = null;
    this.uTex = null;
    this.skinTexture = null;
    this.skinAtlasCanvas = null;
    this.onContextLost = null;
    this.quadCount = 0;
  }
}
