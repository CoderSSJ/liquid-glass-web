/*
 * @Author: 孙士杰 <static_ssj@outlook.com>
 * @Date: 2026-12-21 14:41:02 +08:00
 * @Description: 零依赖 WebGL2 SDF 液态融合舞台 v2.0：黄金角螺旋磨砂、暖色焦散、环境彩色反光、按压内散射与离屏节能调度
 * Copyright (c) 2026 杭州栖界科技有限公司. All rights reserved.
 */

(function (global) {
  'use strict';

  const VERT_SRC = `#version 300 es
  precision highp float;
  const vec2 POS[3] = vec2[3](
    vec2(-1.0, -1.0),
    vec2( 3.0, -1.0),
    vec2(-1.0,  3.0)
  );
  out vec2 vUv;
  void main() {
    vec2 p = POS[gl_VertexID];
    vUv = p * 0.5 + 0.5;
    gl_Position = vec4(p, 0.0, 1.0);
  }`;

  const FRAG_SRC = `#version 300 es
  precision highp float;

  in vec2 vUv;
  out vec4 fragColor;

  uniform vec2 uResolution;
  uniform float uTime;
  uniform vec2 uDropPos;        // 可拖拽液滴中心（像素坐标）
  uniform float uDropRadius;    // 可拖拽液滴半径 (px)
  uniform vec2 uPanelCenter;    // 主液态胶囊中心 (px)
  uniform vec2 uPanelHalfSize;  // 主液态胶囊半宽高 (px)
  uniform float uPanelRadius;   // 主液态胶囊圆角 (px)
  uniform float uBlendK;        // Smooth-Min 液态融合系数 (px)

  uniform float uBezel;         // 边缘折射倒角宽度 (px)
  uniform float uRefraction;    // 折射强度
  uniform float uAberration;    // RGB 色散强度
  uniform float uBlur;          // 中心微模糊半径 (px)
  uniform float uSaturate;      // 通透色彩饱和度
  uniform float uCaustic;       // 底部暖色焦散强度
  uniform float uMirror;        // 周围环境反光强度
  uniform float uGlow;          // 按压内散射强度
  uniform vec2 uPressUv;        // 按压点 (0..1)
  uniform int uBgMode;          // 0=极光流体 1=暖阳渐变 2=浅色晨光 3=光学网格

  const float GOLDEN_ANGLE = 2.39996323;

  float sdRoundedBox(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + vec2(r);
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
  }

  float sdCircle(vec2 p, float r) {
    return length(p) - r;
  }

  float smin(float a, float b, float k) {
    float h = clamp(0.5 + 0.5 * (b - a) / max(k, 0.001), 0.0, 1.0);
    return mix(b, a, h) - k * h * (1.0 - h);
  }

  float sceneSDF(vec2 px) {
    float panel = sdRoundedBox(px - uPanelCenter, uPanelHalfSize, uPanelRadius);
    float dropA = sdCircle(px - uDropPos, uDropRadius);
    vec2 satPos = uPanelCenter + vec2(
      uPanelHalfSize.x * 0.72 + sin(uTime * 0.85) * 18.0,
      -uPanelHalfSize.y * 0.92 + cos(uTime * 0.7) * 14.0
    );
    float dropB = sdCircle(px - satPos, uDropRadius * 0.56);
    float merged = smin(panel, dropA, uBlendK);
    return smin(merged, dropB, uBlendK * 0.72);
  }

  vec2 calcNormal(vec2 px) {
    const float e = 1.1;
    float gx = sceneSDF(px + vec2(e, 0.0)) - sceneSDF(px - vec2(e, 0.0));
    float gy = sceneSDF(px + vec2(0.0, e)) - sceneSDF(px - vec2(0.0, e));
    float len = length(vec2(gx, gy));
    return len > 1e-4 ? vec2(gx, gy) / len : vec2(0.0);
  }

  vec3 sampleBackground(vec2 uv) {
    vec2 p = uv * 2.0 - 1.0;
    p.x *= uResolution.x / max(uResolution.y, 1.0);

    if (uBgMode == 3) {
      vec2 gridUv = uv * vec2(uResolution.x / 32.0, uResolution.y / 32.0);
      vec2 f = abs(fract(gridUv - 0.5) - 0.5) / fwidth(gridUv);
      float line = 1.0 - min(min(f.x, f.y), 1.0);
      vec3 base = mix(vec3(0.07, 0.09, 0.13), vec3(0.11, 0.14, 0.20), uv.y);
      float orb1 = smoothstep(0.65, 0.0, length(p - vec2(-0.55, 0.25)));
      float orb2 = smoothstep(0.60, 0.0, length(p - vec2(0.55, -0.20)));
      float orb3 = smoothstep(0.45, 0.0, length(p - vec2(0.05, 0.45)));
      base += vec3(0.10, 0.56, 0.96) * orb1 * 0.85;
      base += vec3(0.98, 0.34, 0.48) * orb2 * 0.85;
      base += vec3(0.18, 0.86, 0.68) * orb3 * 0.65;
      base = mix(base, vec3(0.88, 0.93, 1.0), line * 0.28);
      float stripe = smoothstep(0.015, 0.0, abs(fract((p.x + p.y) * 2.8) - 0.5) - 0.06);
      return base + vec3(0.14) * stripe * 0.35;
    }

    if (uBgMode == 2) {
      vec3 sky = mix(vec3(0.85, 0.92, 0.99), vec3(0.97, 0.94, 0.90), uv.y);
      float c1 = smoothstep(0.9, 0.0, length(p - vec2(-0.45 + sin(uTime * 0.25) * 0.12, 0.3)));
      float c2 = smoothstep(0.85, 0.0, length(p - vec2(0.52, -0.25 + cos(uTime * 0.2) * 0.1)));
      float c3 = smoothstep(0.65, 0.0, length(p - vec2(0.1, -0.55)));
      sky = mix(sky, vec3(0.24, 0.64, 0.98), c1 * 0.62);
      sky = mix(sky, vec3(0.98, 0.52, 0.42), c2 * 0.55);
      sky = mix(sky, vec3(0.32, 0.82, 0.66), c3 * 0.45);
      float wave = sin(p.x * 14.0 + sin(p.y * 5.0 + uTime * 0.4) * 1.4) * 0.5 + 0.5;
      sky = mix(sky, sky * 0.86, smoothstep(0.75, 0.95, wave) * 0.28);
      return sky;
    }

    if (uBgMode == 1) {
      vec3 bg = mix(vec3(0.09, 0.06, 0.12), vec3(0.24, 0.10, 0.14), uv.y);
      float s1 = smoothstep(0.85, 0.0, length(p - vec2(-0.38, 0.18 + sin(uTime * 0.25) * 0.08)));
      float s2 = smoothstep(0.80, 0.0, length(p - vec2(0.42, -0.18)));
      float s3 = smoothstep(0.65, 0.0, length(p - vec2(0.05, 0.42)));
      bg += vec3(0.98, 0.44, 0.18) * s1 * 0.95;
      bg += vec3(0.95, 0.22, 0.52) * s2 * 0.78;
      bg += vec3(0.99, 0.78, 0.34) * s3 * 0.62;
      float ribbon = smoothstep(0.18, 0.0, abs(p.y - sin(p.x * 3.4 + uTime * 0.35) * 0.26));
      bg += vec3(1.0, 0.86, 0.68) * ribbon * 0.25;
      return bg;
    }

    vec3 bg = mix(vec3(0.04, 0.06, 0.11), vec3(0.07, 0.11, 0.20), uv.y);
    float a1 = smoothstep(0.95, 0.0, length(p - vec2(-0.48 + sin(uTime * 0.22) * 0.12, 0.22)));
    float a2 = smoothstep(0.85, 0.0, length(p - vec2(0.48, -0.22 + cos(uTime * 0.28) * 0.1)));
    float a3 = smoothstep(0.70, 0.0, length(p - vec2(0.0, -0.45)));
    bg += vec3(0.08, 0.52, 0.98) * a1 * 0.92;
    bg += vec3(0.08, 0.84, 0.72) * a2 * 0.76;
    bg += vec3(0.92, 0.30, 0.54) * a3 * 0.55;
    float bands = sin(p.x * 11.0 - p.y * 6.0 + uTime * 0.3) * 0.5 + 0.5;
    bg += vec3(0.16, 0.42, 0.75) * smoothstep(0.62, 0.95, bands) * 0.24;
    return bg;
  }

  // 24 点黄金角螺旋高斯磨砂（更柔和、无网格条纹）
  vec3 sampleBlurredBg(vec2 uv, float radiusPx) {
    if (radiusPx <= 0.3) return sampleBackground(uv);
    vec2 invRes = 1.0 / max(uResolution, vec2(1.0));
    vec3 sum = sampleBackground(uv) * 0.15;
    float wSum = 0.15;
    float maxR = radiusPx * 2.1;
    for (int i = 1; i <= 24; i++) {
      float fi = float(i);
      float frac = fi / 24.0;
      float r = sqrt(frac) * maxR;
      float a = fi * GOLDEN_ANGLE;
      float w = exp(-2.2 * frac);
      sum += sampleBackground(uv + vec2(cos(a), sin(a)) * r * invRes) * w;
      wSum += w;
    }
    return sum / wSum;
  }

  vec3 adjustSaturation(vec3 c, float sat) {
    float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
    return mix(vec3(luma), c, sat);
  }

  void main() {
    vec2 px = vUv * uResolution;
    float d = sceneSDF(px);
    vec3 bgColor = sampleBackground(vUv);

    if (d > 0.0) {
      float shadowD = sceneSDF(px - vec2(0.0, -10.0));
      float shadow = exp(-max(shadowD, 0.0) * 0.055) * (uBgMode == 2 ? 0.16 : 0.38);
      float tightShadow = exp(-d * 0.22) * (uBgMode == 2 ? 0.08 : 0.22);
      fragColor = vec4(bgColor * (1.0 - shadow - tightShadow), 1.0);
      return;
    }

    float depth = -d;
    float t = clamp(depth / max(uBezel, 1.0), 0.0, 1.0);
    vec2 n = calcNormal(px);

    float inv = 1.0 - t;
    float slope = (inv * inv * inv) / pow(max(0.0005, 1.0 - inv * inv * inv * inv), 0.75);
    slope = min(slope, 3.0);

    // 中心凸透镜微放大 + 边缘强弯曲折射
    float u = pow(t, 1.0 / 1.35);
    float h = sqrt(max(0.0, 1.0 - (1.0 - u) * (1.0 - u)));
    vec2 centerMag = -(px - uPanelCenter) * (0.025 * h);
    vec2 offsetPx = centerMag - n * slope * uRefraction * 1.15;
    vec2 dispUv = offsetPx / uResolution;
    vec2 dispStep = (-n * slope * uAberration * 0.65) / uResolution;

    float localBlur = uBlur * mix(0.65, 1.25, 1.0 - t);

    float rCh = sampleBlurredBg(vUv + dispUv + dispStep, localBlur).r;
    float gCh = sampleBlurredBg(vUv + dispUv, localBlur).g;
    float bCh = sampleBlurredBg(vUv + dispUv - dispStep, localBlur).b;
    vec3 refracted = adjustSaturation(vec3(rCh, gCh, bCh), uSaturate);

    // 边缘环境彩色反光（MIRROR）
    if (uMirror > 0.01 && t < 0.72) {
      float look = 36.0;
      vec2 invRes = 1.0 / uResolution;
      vec3 seen =
        sampleBackground(vUv + n * (look * 0.4) * invRes) * 0.25 +
        sampleBackground(vUv + n * (look * 0.7) * invRes) * 0.35 +
        sampleBackground(vUv + n * (look * 1.0) * invRes) * 0.40;
      vec3 envDiff = max(vec3(0.0), seen - bgColor * 0.65);
      float band = pow(1.0 - clamp(t / 0.72, 0.0, 1.0), 2.4);
      refracted += envDiff * band * uMirror * 0.38;
    }

    vec3 tint = uBgMode == 2 ? vec3(1.0) : vec3(0.92, 0.96, 1.0);
    float tintStrength = uBgMode == 2 ? 0.22 : 0.07;
    vec3 glass = mix(refracted, tint, tintStrength);

    // 菲涅尔迎光/背光边缘高光
    vec2 lightDir = normalize(vec2(-0.62, 0.78));
    float ndotl = dot(n, lightDir);
    float rim = pow(clamp(1.0 - t, 0.0, 1.0), 4.2);
    float sharpEdge = smoothstep(2.6, 0.0, depth);
    float specPrimary = pow(max(0.0, ndotl), 2.2) * (rim * 0.68 + sharpEdge * 0.74);
    float specBack = pow(max(0.0, -ndotl), 3.0) * (rim * 0.28 + sharpEdge * 0.34);
    float fresnelBase = sharpEdge * 0.18 + rim * 0.08;
    glass += vec3(1.0) * (specPrimary + specBack + fresnelBase) * (uBgMode == 2 ? 0.92 : 0.78);

    // 底部暖色焦散（Caustic，WebGL 坐标系 Y 向上，底部法线指向 -Y）
    if (uCaustic > 0.01) {
      float downFactor = pow(max(0.0, -n.y), 2.2);
      float cBand = smoothstep(0.65, 0.0, t);
      glass += vec3(1.0, 0.93, 0.85) * downFactor * cBand * uCaustic * 0.28;
    }

    // 按压内散射发光（GLOW）
    if (uGlow > 0.005) {
      float gDist = length((vUv - uPressUv) * vec2(uResolution.x / max(1.0, uResolution.y), 1.0));
      float gMask = exp(-gDist * gDist * 4.5) * uGlow;
      float luma = max(0.04, dot(glass, vec3(0.2126, 0.7152, 0.0722)));
      float boosted = pow(luma, 1.0 / (1.0 + gMask * 0.95));
      glass = mix(glass, glass * (boosted / luma) + vec3(0.07 * gMask), clamp(gMask, 0.0, 1.0));
    }

    float aa = smoothstep(0.0, 1.5, depth);
    fragColor = vec4(mix(bgColor, clamp(glass, 0.0, 1.0), aa), 1.0);
  }`;

  function compileShader(gl, type, src) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const err = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(`LiquidGlass WebGL2 shader compile failed: ${err}`);
    }
    return shader;
  }

  function createLiquidGlassStage(canvas, initialParams = {}) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false });
    if (!gl) return null;

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(`LiquidGlass WebGL2 program link failed: ${gl.getProgramInfoLog(prog)}`);
    }

    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);

    const locs = {
      uResolution: gl.getUniformLocation(prog, 'uResolution'),
      uTime: gl.getUniformLocation(prog, 'uTime'),
      uDropPos: gl.getUniformLocation(prog, 'uDropPos'),
      uDropRadius: gl.getUniformLocation(prog, 'uDropRadius'),
      uPanelCenter: gl.getUniformLocation(prog, 'uPanelCenter'),
      uPanelHalfSize: gl.getUniformLocation(prog, 'uPanelHalfSize'),
      uPanelRadius: gl.getUniformLocation(prog, 'uPanelRadius'),
      uBlendK: gl.getUniformLocation(prog, 'uBlendK'),
      uBezel: gl.getUniformLocation(prog, 'uBezel'),
      uRefraction: gl.getUniformLocation(prog, 'uRefraction'),
      uAberration: gl.getUniformLocation(prog, 'uAberration'),
      uBlur: gl.getUniformLocation(prog, 'uBlur'),
      uSaturate: gl.getUniformLocation(prog, 'uSaturate'),
      uCaustic: gl.getUniformLocation(prog, 'uCaustic'),
      uMirror: gl.getUniformLocation(prog, 'uMirror'),
      uGlow: gl.getUniformLocation(prog, 'uGlow'),
      uPressUv: gl.getUniformLocation(prog, 'uPressUv'),
      uBgMode: gl.getUniformLocation(prog, 'uBgMode'),
    };

    const params = {
      bezel: 26,
      refraction: 20,
      aberration: 2.2,
      blur: 3.5,
      saturate: 1.82,
      caustic: 0.55,
      mirror: 0.65,
      blendK: 42,
      bgMode: 0,
      autoOrbit: true,
      ...initialParams,
    };

    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    let width = 0;
    let height = 0;
    let dragging = false;
    let hasInteracted = false;
    let inViewport = true;
    let glow = 0;
    let pressUv = [0.5, 0.5];

    const dropTarget = { x: 0.28, y: 0.66 };
    const dropCurrent = { x: 0.28, y: 0.66 };

    function resize() {
      const rect = canvas.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(2, Math.round(rect.width * dpr));
      height = Math.max(2, Math.round(rect.height * dpr));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      gl.viewport(0, 0, width, height);
    }

    function updateDropFromPointer(e) {
      const rect = canvas.getBoundingClientRect();
      const nx = Math.max(0.08, Math.min(0.92, (e.clientX - rect.left) / rect.width));
      const ny = Math.max(0.1, Math.min(0.9, 1 - (e.clientY - rect.top) / rect.height));
      dropTarget.x = nx;
      dropTarget.y = ny;
      pressUv = [nx, ny];
      hasInteracted = true;
    }

    const onDown = (e) => {
      dragging = true;
      canvas.setPointerCapture(e.pointerId);
      updateDropFromPointer(e);
      wake();
    };
    const onMove = (e) => {
      if (dragging) {
        updateDropFromPointer(e);
        wake();
      }
    };
    const onUp = (e) => {
      dragging = false;
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
      wake();
    };

    canvas.style.touchAction = 'none';
    canvas.style.cursor = 'grab';
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => { resize(); wake(); }) : null;
    if (ro) ro.observe(canvas);

    // 离屏自动休眠，节省电量与 GPU
    const io = typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver((entries) => {
          inViewport = entries[0]?.isIntersecting !== false;
          if (inViewport) wake();
        }, { threshold: 0.02 })
      : null;
    if (io) io.observe(canvas);

    resize();

    let rafId = 0;
    const startMs = performance.now();

    function wake() {
      if (rafId || !inViewport) return;
      rafId = requestAnimationFrame(frame);
    }

    function frame(now) {
      rafId = 0;
      if (!inViewport) return;

      const t = (now - startMs) * 0.001;
      const shouldOrbit = params.autoOrbit && !hasInteracted;
      if (shouldOrbit) {
        dropTarget.x = 0.5 + Math.cos(t * 0.72) * 0.25;
        dropTarget.y = 0.5 + Math.sin(t * 0.96) * 0.20;
      }

      dropCurrent.x += (dropTarget.x - dropCurrent.x) * 0.14;
      dropCurrent.y += (dropTarget.y - dropCurrent.y) * 0.14;

      const targetGlow = dragging ? 1.0 : 0.0;
      glow += (targetGlow - glow) * 0.18;

      const minDim = Math.min(width, height);
      const panelW = Math.min(width * 0.28, 170 * dpr);
      const panelH = Math.min(height * 0.20, 74 * dpr);

      gl.useProgram(prog);
      gl.bindVertexArray(vao);

      gl.uniform2f(locs.uResolution, width, height);
      gl.uniform1f(locs.uTime, t);
      gl.uniform2f(locs.uDropPos, dropCurrent.x * width, dropCurrent.y * height);
      gl.uniform1f(locs.uDropRadius, Math.max(32 * dpr, minDim * 0.14));
      gl.uniform2f(locs.uPanelCenter, width * 0.52, height * 0.5);
      gl.uniform2f(locs.uPanelHalfSize, panelW, panelH);
      gl.uniform1f(locs.uPanelRadius, Math.min(panelH, 40 * dpr));
      gl.uniform1f(locs.uBlendK, params.blendK * dpr);

      gl.uniform1f(locs.uBezel, params.bezel * dpr);
      gl.uniform1f(locs.uRefraction, params.refraction * dpr);
      gl.uniform1f(locs.uAberration, params.aberration * dpr);
      gl.uniform1f(locs.uBlur, params.blur * dpr);
      gl.uniform1f(locs.uSaturate, params.saturate);
      gl.uniform1f(locs.uCaustic, params.caustic);
      gl.uniform1f(locs.uMirror, params.mirror);
      gl.uniform1f(locs.uGlow, glow);
      gl.uniform2f(locs.uPressUv, pressUv[0], pressUv[1]);
      gl.uniform1i(locs.uBgMode, params.bgMode);

      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // 只要在自动演示或拖拽/阻尼未收敛时继续渲染；用户拖动松手停稳后也可随时节能
      const moving =
        shouldOrbit ||
        dragging ||
        Math.hypot(dropTarget.x - dropCurrent.x, dropTarget.y - dropCurrent.y) > 0.0008 ||
        Math.abs(targetGlow - glow) > 0.005;
      if (moving) {
        rafId = requestAnimationFrame(frame);
      }
    }

    wake();

    return {
      setParams(next) {
        Object.assign(params, next);
        wake();
      },
      destroy() {
        cancelAnimationFrame(rafId);
        if (ro) ro.disconnect();
        if (io) io.disconnect();
        canvas.removeEventListener('pointerdown', onDown);
        canvas.removeEventListener('pointermove', onMove);
        canvas.removeEventListener('pointerup', onUp);
        canvas.removeEventListener('pointercancel', onUp);
        gl.deleteVertexArray(vao);
        gl.deleteProgram(prog);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
      },
    };
  }

  global.createLiquidGlassStage = createLiquidGlassStage;
})(typeof window !== 'undefined' ? window : globalThis);
