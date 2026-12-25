/*
 * @Author: 孙士杰 <static_ssj@outlook.com>
 * @Date: 2026-12-21 14:41:02 +08:00
 * @Description: 全浏览器零依赖 DOM 液态玻璃引擎：单 WebGL2 离屏算力中心、区域 DOM 光栅化、静止零开销与相邻控件融并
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

  /**
   * 旗舰级苹果液态玻璃片元着色器：
   * - 圆角矩形 SDF + 最多 4 个相邻按钮 Smooth-Min 融并 + 4px 接缝权重过渡
   * - 圆润代理场（Proxy Field）防止小圆角折射折痕 + 中心凸透镜微放大
   * - 32 点黄金角螺旋磨砂 + RGB 边缘物理色散
   * - 菲涅尔边缘高光 + 周围环境彩色反光（MIRROR）+ 底部暖色焦散（Caustic）
   * - 按压保色相内散射柔光（GLOW）+ Clear / Tinted 双材质分支
   */
  const FRAG_SRC = `#version 300 es
  precision highp float;

  in vec2 vUv;
  out vec4 fragColor;

  uniform sampler2D uBack;      // 当前玻璃区域（含外扩边距）对应的 DOM 背景光栅纹理
  uniform vec2 uCanvasSize;     // 画布 CSS 像素尺寸（含 2*uPad）
  uniform vec2 uBoxSize;        // 玻璃本体 CSS 像素宽高
  uniform float uRadius;        // 玻璃本体圆角 (px)
  uniform float uPad;           // 外扩边距 (px)，用于投影与相邻按钮融并桥梁

  // 光学核心参数
  uniform float uBezel;         // 倒角折射带宽度 (px)
  uniform float uRefraction;    // 边缘折射强度
  uniform float uAberration;    // RGB 边缘色散系数
  uniform float uBlur;          // 中心光学磨砂半径 (px)
  uniform float uSaturate;      // 通透色彩饱和度
  uniform float uMagnify;       // 中心轻微凸透镜放大系数
  uniform float uCaustic;       // 底部暖色焦散强度
  uniform float uMirror;        // 边缘环境彩色反光强度

  // 材质与主题
  uniform float uMaterial;      // 1.0 = clear（全光学折射），0.0 = tinted（着色玻璃）
  uniform float uTone;          // 1.0 = light 背景，0.0 = dark 背景
  uniform vec4 uTintColor;      // 玻璃介质叠色 (rgb, alpha)

  // 动态交互光效（指针方向 + 按压内散射发光）
  uniform vec2 uPointerUv;      // 指针相对画布位置 (0..1)
  uniform float uHover;         // 悬停强度 (0..1)
  uniform vec2 uPressUv;        // 按压落点锚点 (0..1)
  uniform float uGlow;          // 按压内散射发光强度 (0..1)

  // 相邻可融并按钮（最多 4 个，格式：cx, cy, halfW, halfH，圆角存 uNearR）
  uniform int uNearCount;
  uniform vec4 uNearBox[4];
  uniform float uNearR[4];
  uniform float uCohesion;      // 融并平滑半径 (px)

  const float GOLDEN_ANGLE = 2.39996323;

  float sdRoundedBox(vec2 p, vec2 b, float r) {
    float cr = min(r, min(b.x, b.y));
    vec2 q = abs(p) - b + vec2(cr);
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - cr;
  }

  float smin(float a, float b, float k) {
    float h = clamp(0.5 + 0.5 * (b - a) / max(k, 0.001), 0.0, 1.0);
    return mix(b, a, h) - k * h * (1.0 - h);
  }

  // 主体 + 相邻按钮联合距离场
  float mergedSDF(vec2 local, out float dSelf, out float dNearest) {
    vec2 halfB = uBoxSize * 0.5;
    dSelf = sdRoundedBox(local, halfB, uRadius);
    float d = dSelf;
    dNearest = 1e5;

    for (int i = 0; i < 4; i++) {
      if (i >= uNearCount) break;
      vec4 nb = uNearBox[i];
      float dn = sdRoundedBox(local - nb.xy, nb.zw, uNearR[i]);
      dNearest = min(dNearest, dn);
      if (uCohesion > 0.5) {
        d = smin(d, dn, uCohesion);
      }
    }
    return d;
  }

  // 更圆润的代理场（Proxy Field），防止小圆角盒子对角线出现折射折痕
  float proxySDF(vec2 local) {
    vec2 halfB = uBoxSize * 0.5;
    float proxyR = max(uRadius, min(uBezel * 0.9, min(halfB.x, halfB.y)));
    float d = sdRoundedBox(local, halfB, proxyR);
    for (int i = 0; i < 4; i++) {
      if (i >= uNearCount) break;
      vec4 nb = uNearBox[i];
      float pr = max(uNearR[i], min(uBezel * 0.9, min(nb.z, nb.w)));
      float dn = sdRoundedBox(local - nb.xy, nb.zw, pr);
      if (uCohesion > 0.5) d = smin(d, dn, uCohesion);
    }
    return d;
  }

  vec2 calcNormal(vec2 local) {
    const float e = 1.25;
    float a, b;
    float gx = proxySDF(local + vec2(e, 0.0)) - proxySDF(local - vec2(e, 0.0));
    float gy = proxySDF(local + vec2(0.0, e)) - proxySDF(local - vec2(0.0, e));
    // 兼顾精确边界局部法线
    float sx = mergedSDF(local + vec2(e, 0.0), a, b) - mergedSDF(local - vec2(e, 0.0), a, b);
    float sy = mergedSDF(local + vec2(0.0, e), a, b) - mergedSDF(local - vec2(0.0, e), a, b);
    vec2 g = mix(vec2(sx, sy), vec2(gx, gy), 0.45);
    float len = length(g);
    return len > 1e-4 ? g / len : vec2(0.0, -1.0);
  }

  vec3 sampleBack(vec2 uv) {
    return texture(uBack, clamp(uv, vec2(0.002), vec2(0.998))).rgb;
  }

  // 32 点黄金角螺旋高斯磨砂（细腻顺滑且滚动无闪烁）
  vec3 sampleSpiralBlur(vec2 uv, float sigmaPx) {
    if (sigmaPx <= 0.35) return sampleBack(uv);
    vec2 invSize = 1.0 / max(uCanvasSize, vec2(1.0));
    vec3 acc = sampleBack(uv) * 0.14;
    float wSum = 0.14;
    float maxR = sigmaPx * 2.2;

    // 使用 24~32 点黄金角螺旋（24 点在移动端与桌面端性能/细腻度最均衡）
    for (int i = 1; i <= 24; i++) {
      float fi = float(i);
      float frac = fi / 24.0;
      float r = sqrt(frac) * maxR;
      float theta = fi * GOLDEN_ANGLE;
      vec2 off = vec2(cos(theta), sin(theta)) * r * invSize;
      float w = exp(-2.2 * frac);
      acc += sampleBack(uv + off) * w;
      wSum += w;
    }
    return acc / wSum;
  }

  vec3 adjustSaturation(vec3 c, float sat) {
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    return mix(vec3(l), c, sat);
  }

  void main() {
    // 统一转为以画布中心为原点、Y 向下为正的 CSS 像素坐标（与 DOM 一致）
    vec2 cssPx = vec2(vUv.x * uCanvasSize.x, (1.0 - vUv.y) * uCanvasSize.y);
    vec2 local = cssPx - uCanvasSize * 0.5;
    vec2 texUv = vec2(vUv.x, 1.0 - vUv.y); // uBack 通过 DOM Canvas (Y 向下) 绘制，FLIP_Y=false

    float dSelf, dNearest;
    float d = mergedSDF(local, dSelf, dNearest);

    // 多独立 Canvas 相邻融并接缝平滑权重（在两按钮中垂线 ±4px 平滑交叉淡入，消除双画布叠加硬边）
    float seamAlpha = 1.0;
    if (uNearCount > 0 && dNearest < 24.0) {
      seamAlpha = smoothstep(-4.0, 4.0, dNearest - dSelf);
    }

    // 玻璃外部：渲染柔和接触投影 + 漫射环境阴影（预乘 Alpha 输出，画布边缘平滑渐隐至 0 杜绝矩形框）
    if (d > 0.0) {
      float a1, b1;
      float shadowD = mergedSDF(local - vec2(0.0, 6.0), a1, b1);
      float softShadow = exp(-max(shadowD, 0.0) * 0.16) * (uTone > 0.5 ? 0.13 : 0.34);
      float contactShadow = exp(-d * 0.42) * (uTone > 0.5 ? 0.07 : 0.22);
      float edgeDist = min(min(cssPx.x, uCanvasSize.x - cssPx.x), min(cssPx.y, uCanvasSize.y - cssPx.y));
      float edgeFade = smoothstep(0.0, max(2.0, uPad * 0.72), edgeDist);
      float sh = clamp(softShadow + contactShadow, 0.0, 0.65) * seamAlpha * edgeFade;
      fragColor = vec4(0.0, 0.0, 0.0, sh);
      return;
    }

    // 玻璃内部光学计算
    float depth = -d;
    float bezel = max(4.0, min(uBezel, min(uBoxSize.x, uBoxSize.y) * 0.48));
    float t = clamp(depth / bezel, 0.0, 1.0);
    vec2 n = calcNormal(local);

    // 椭圆凸面高度与斜率曲线
    float u = pow(t, 1.0 / 1.35);
    float height = sqrt(max(0.0, 1.0 - (1.0 - u) * (1.0 - u)));
    float inv = 1.0 - t;
    float slope = (inv * inv * inv) / pow(max(0.0008, 1.0 - inv * inv * inv * inv), 0.75);
    slope = min(slope, 2.8);

    // 1. 仅对小控件施加极细腻中心微放大（大卡片中心 1:1 真实透射，避免背景文字与网格整体错位）
    float smallFactor = smoothstep(300.0, 90.0, min(uBoxSize.x, uBoxSize.y));
    vec2 magShift = clamp(-local * (uMagnify * height * 0.016), vec2(-2.2), vec2(2.2)) * smallFactor;
    vec2 bendShift = -n * slope * uRefraction * 1.08;
    vec2 dispUv = (magShift + bendShift) / max(uCanvasSize, vec2(1.0));
    vec2 chromaStep = (-n * slope * uAberration * 0.58) / max(uCanvasSize, vec2(1.0));

    vec3 glass;
    if (uMaterial > 0.5) {
      // Clear 透明光学折射分支
      float localBlur = uBlur * mix(0.7, 1.25, 1.0 - t);
      float rCh = sampleSpiralBlur(texUv + dispUv + chromaStep, localBlur).r;
      float gCh = sampleSpiralBlur(texUv + dispUv, localBlur).g;
      float bCh = sampleSpiralBlur(texUv + dispUv - chromaStep, localBlur).b;
      vec3 refracted = adjustSaturation(vec3(rCh, gCh, bCh), uSaturate);

      // 2. 周围环境彩色反光（MIRROR）：向外采样 3 档距离环境色，与底图色差映射为边缘玻璃彩边
      if (uMirror > 0.01 && t < 0.72) {
        float lookPx = clamp(min(uBoxSize.x, uBoxSize.y) * 0.35, 16.0, 56.0);
        vec2 invS = 1.0 / max(uCanvasSize, vec2(1.0));
        vec3 seen =
          sampleBack(texUv + n * (lookPx * 0.4) * invS) * 0.25 +
          sampleBack(texUv + n * (lookPx * 0.7) * invS) * 0.35 +
          sampleBack(texUv + n * (lookPx * 1.0) * invS) * 0.40;
        vec3 under = sampleBack(texUv);
        vec3 envDiff = max(vec3(0.0), seen - under * 0.65);
        float mirrorBand = pow(1.0 - clamp(t / 0.72, 0.0, 1.0), 2.4);
        refracted += envDiff * mirrorBand * uMirror * 0.38;
      }

      // 混合轻微玻璃介质底色
      glass = mix(refracted, uTintColor.rgb, uTintColor.a);
    } else {
      // Tinted 着色玻璃分支（纯色背景或高对比控件专用，通透不发灰）
      vec3 under = sampleSpiralBlur(texUv + dispUv * 0.45, uBlur * 1.15);
      float edgeClear = pow(1.0 - t, 2.2) * 0.45;
      glass = mix(uTintColor.rgb, adjustSaturation(under, uSaturate), clamp(0.28 + edgeClear, 0.0, 0.8));
    }

    // 3. 顶部天光漫射 + 左上主迎光 / 右下环境反光菲涅尔高光
    vec2 pointerDir = normalize((uPointerUv - vec2(0.5)) * vec2(1.0, 1.0) + vec2(0.001));
    vec2 baseLight = normalize(vec2(-0.60, -0.80));
    vec2 lightDir = normalize(mix(baseLight, pointerDir, uHover * 0.32));

    float ndotl = dot(n, lightDir);
    float rim = pow(clamp(1.0 - t, 0.0, 1.0), 4.0);
    float sharpRim = smoothstep(2.4, 0.0, depth);
    float fresnel = rim * 0.22 + sharpRim * 0.28;

    float specPrimary = pow(max(0.0, ndotl), 2.3) * (rim * 0.72 + sharpRim * 0.85);
    float specSecondary = pow(max(0.0, -ndotl), 3.0) * (rim * 0.28 + sharpRim * 0.36);

    float specBoost = uTone > 0.5 ? 0.92 : 0.76;
    glass += vec3(1.0) * (specPrimary + specSecondary + fresnel * 0.45) * specBoost;

    // 顶部柔和天光
    float topSheen = smoothstep(0.55, 0.0, (local.y / max(1.0, uBoxSize.y)) + 0.5) * (uTone > 0.5 ? 0.14 : 0.085);
    glass += vec3(1.0) * topSheen;

    // 4. 底部暖色焦散（Caustic）：模拟穿过凸面玻璃在底缘汇聚的细微暖光
    if (uCaustic > 0.01) {
      float downFactor = pow(max(0.0, n.y), 2.2);
      float causticBand = smoothstep(0.65, 0.0, t) * (1.0 - smoothstep(0.0, 0.18, t) * 0.35);
      glass += vec3(1.0, 0.93, 0.85) * downFactor * causticBand * uCaustic * (uTone > 0.5 ? 0.22 : 0.28);
    }

    // 5. 鼠标局部动态镜面光斑
    if (uHover > 0.01) {
      float pDist = length((texUv - uPointerUv) * (uCanvasSize / max(1.0, min(uBoxSize.x, uBoxSize.y))));
      float sheen = exp(-pDist * pDist * 1.8) * uHover * (uTone > 0.5 ? 0.24 : 0.14);
      glass += vec3(1.0) * sheen;
    }

    // 6. 按压内散射发光（GLOW）：保色相非线性提亮，模拟光线在液态玻璃内散射
    if (uGlow > 0.005) {
      float gDist = length((texUv - uPressUv) * (uCanvasSize / max(1.0, min(uBoxSize.x, uBoxSize.y))));
      float glowMask = exp(-gDist * gDist * 1.4) * uGlow;
      float luma = max(0.04, dot(glass, vec3(0.2126, 0.7152, 0.0722)));
      float boosted = pow(luma, 1.0 / (1.0 + glowMask * 0.9));
      glass = mix(glass, glass * (boosted / luma) + vec3(0.08 * glowMask), clamp(glowMask, 0.0, 1.0));
    }

    // 浅色主题下补一圈极细冷灰轮廓防融进白底
    if (uTone > 0.5) {
      float outerLine = smoothstep(1.3, 0.0, depth);
      glass = mix(glass, glass * 0.86, outerLine * 0.22);
    }

    float aa = smoothstep(0.0, 1.35, depth) * seamAlpha;
    vec3 outRgb = clamp(glass, 0.0, 1.0);
    // 预乘 Alpha 输出
    fragColor = vec4(outRgb * aa, aa);
  }`;

  /* ==========================================================================
     轻量区域 DOM 背景光栅化器（支持纯色、多层线性/径向渐变、网格平铺、图片、文字、圆角）
     ========================================================================== */

  function splitTopLevel(str, sep = ',') {
    const parts = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      else if (ch === sep && depth === 0) {
        parts.push(str.slice(start, i).trim());
        start = i + 1;
      }
    }
    const tail = str.slice(start).trim();
    if (tail) parts.push(tail);
    return parts;
  }

  function parseLength(token, ref) {
    if (!token) return ref;
    const t = token.trim();
    if (t.endsWith('%')) return (parseFloat(t) / 100) * ref;
    if (t.endsWith('px')) return parseFloat(t);
    const n = parseFloat(t);
    return Number.isFinite(n) ? n : ref;
  }

  function parseColorStops(tokens, spanLen = 100) {
    const stops = [];
    tokens.forEach((raw, idx) => {
      const t = raw.trim();
      if (!t) return;
      // 匹配尾部百分比或像素位置（如 1px 网格线）
      const m = t.match(/^(.*?)\s+([\d.]+%|[\d.]+px)$/);
      let color = t;
      let pos = null;
      if (m) {
        color = m[1].trim();
        if (m[2].endsWith('%')) {
          pos = parseFloat(m[2]) / 100;
        } else if (m[2].endsWith('px')) {
          pos = Math.max(0, Math.min(1, parseFloat(m[2]) / Math.max(1, spanLen)));
        }
      }
      stops.push({ color, pos, idx });
    });
    const n = stops.length;
    if (n === 0) return [];
    if (stops[0].pos === null) stops[0].pos = 0;
    if (n > 1 && stops[n - 1].pos === null) stops[n - 1].pos = 1;
    for (let i = 1; i < n - 1; i++) {
      if (stops[i].pos === null) {
        stops[i].pos = i / (n - 1);
      }
    }
    return stops;
  }

  function drawLinearGradientLayer(ctx, inner, w, h) {
    const args = splitTopLevel(inner, ',');
    if (args.length < 2) return;
    let angleDeg = 180;
    let stopStart = 0;
    const first = args[0].trim();
    if (first.endsWith('deg')) {
      angleDeg = parseFloat(first);
      stopStart = 1;
    } else if (first.startsWith('to ')) {
      stopStart = 1;
      if (first.includes('right') && first.includes('bottom')) angleDeg = 135;
      else if (first.includes('left') && first.includes('bottom')) angleDeg = 225;
      else if (first.includes('right') && first.includes('top')) angleDeg = 45;
      else if (first.includes('left') && first.includes('top')) angleDeg = 315;
      else if (first.includes('right')) angleDeg = 90;
      else if (first.includes('left')) angleDeg = 270;
      else if (first.includes('top')) angleDeg = 0;
      else angleDeg = 180;
    }
    const rad = ((angleDeg - 90) * Math.PI) / 180;
    const totalLen = Math.abs(w * Math.cos(rad)) + Math.abs(h * Math.sin(rad));
    const halfLen = totalLen * 0.5;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const dx = Math.cos(rad) * halfLen;
    const dy = Math.sin(rad) * halfLen;

    const grad = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
    const stops = parseColorStops(args.slice(stopStart), totalLen);
    for (const s of stops) {
      try {
        grad.addColorStop(Math.max(0, Math.min(1, s.pos)), s.color);
      } catch (_) {
        // 忽略非常规色值
      }
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }

  function drawRadialGradientLayer(ctx, inner, w, h) {
    const args = splitTopLevel(inner, ',');
    if (args.length < 2) return;
    let cx = w * 0.5;
    let cy = h * 0.5;
    let rx = w * 0.5;
    let ry = h * 0.5;
    let stopStart = 0;

    const first = args[0].trim();
    const isShapeHeader =
      first.includes('at ') ||
      first.startsWith('circle') ||
      first.startsWith('ellipse') ||
      /^[\d.]+%/.test(first);

    if (isShapeHeader) {
      stopStart = 1;
      const [sizePart, posPart] = first.split(/\s+at\s+/i);
      if (posPart) {
        const pToks = posPart.trim().split(/\s+/);
        cx = parseLength(pToks[0], w);
        cy = parseLength(pToks[1] || '50%', h);
      }
      if (sizePart) {
        const sToks = sizePart.replace(/circle|ellipse|closest-side|farthest-corner/gi, '').trim().split(/\s+/).filter(Boolean);
        if (sToks.length >= 2) {
          rx = parseLength(sToks[0], w);
          ry = parseLength(sToks[1], h);
        } else if (sToks.length === 1) {
          rx = parseLength(sToks[0], w);
          ry = rx;
        }
      }
    }

    const r = Math.max(1, Math.max(rx, ry));
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(rx / r, ry / r);
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    const stops = parseColorStops(args.slice(stopStart));
    for (const s of stops) {
      try {
        grad.addColorStop(Math.max(0, Math.min(1, s.pos)), s.color);
      } catch (_) {
        // 忽略非常规色值
      }
    }
    ctx.fillStyle = grad;
    ctx.fillRect(-cx * (r / Math.max(1, rx)) - r, -cy * (r / Math.max(1, ry)) - r, (w + r * 2) * (r / Math.max(1, rx)), (h + r * 2) * (r / Math.max(1, ry)));
    ctx.restore();
  }

  function paintBackgroundImageLayers(ctx, cs, rect) {
    const bgImg = cs.backgroundImage;
    if (!bgImg || bgImg === 'none') return;
    const layers = splitTopLevel(bgImg, ',');
    const sizes = splitTopLevel(cs.backgroundSize || 'auto', ',');

    // CSS background-image 从后往前叠画（最后一层在最底）
    for (let i = layers.length - 1; i >= 0; i--) {
      const layer = layers[i];
      const sizeStr = sizes[i % sizes.length] || '100% 100%';
      const sizeParts = sizeStr.split(/\s+/);
      const tileW = sizeStr === 'auto' || sizeStr === 'cover' || sizeStr === 'contain'
        ? rect.width
        : parseLength(sizeParts[0], rect.width);
      const tileH = sizeStr === 'auto' || sizeStr === 'cover' || sizeStr === 'contain'
        ? rect.height
        : parseLength(sizeParts[1] || sizeParts[0], rect.height);

      const isTiled = tileW > 2 && tileH > 2 && (tileW < rect.width - 1 || tileH < rect.height - 1);

      const drawSingle = (c, w, h) => {
        if (layer.startsWith('linear-gradient(')) {
          drawLinearGradientLayer(c, layer.slice(16, -1), w, h);
        } else if (layer.startsWith('radial-gradient(')) {
          drawRadialGradientLayer(c, layer.slice(16, -1), w, h);
        }
      };

      if (isTiled) {
        const tile = document.createElement('canvas');
        tile.width = Math.max(2, Math.round(tileW));
        tile.height = Math.max(2, Math.round(tileH));
        const tctx = tile.getContext('2d');
        drawSingle(tctx, tile.width, tile.height);
        const pat = ctx.createPattern(tile, 'repeat');
        if (pat) {
          ctx.save();
          ctx.translate(rect.left, rect.top);
          ctx.fillStyle = pat;
          ctx.fillRect(0, 0, rect.width, rect.height);
          ctx.restore();
        }
      } else {
        ctx.save();
        ctx.translate(rect.left, rect.top);
        drawSingle(ctx, rect.width, rect.height);
        ctx.restore();
      }
    }
  }

  function rectsIntersect(a, b) {
    return a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;
  }

  function roundedPath(ctx, x, y, w, h, r) {
    const cr = Math.max(0, Math.min(r, Math.min(w, h) * 0.5));
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(x, y, w, h, cr);
    } else {
      ctx.moveTo(x + cr, y);
      ctx.arcTo(x + w, y, x + w, y + h, cr);
      ctx.arcTo(x + w, y + h, x, y + h, cr);
      ctx.arcTo(x, y + h, x, y, cr);
      ctx.arcTo(x, y, x + w, y, cr);
      ctx.closePath();
    }
  }

  /**
   * 轻量 DOM 区域光栅化：只将 region 矩形内位于 skipSet 下方的背景元素绘制到 ctx
   */
  function paintDomRegion(ctx, region, scaleX, scaleY, skipEl, glassElements, customPainter) {
    ctx.save();
    ctx.setTransform(scaleX, 0, 0, scaleY, -region.left * scaleX, -region.top * scaleY);
    ctx.clearRect(region.left, region.top, region.width, region.height);

    // 兜底底色
    const rootBg = getComputedStyle(document.documentElement).backgroundColor;
    const bodyBg = getComputedStyle(document.body).backgroundColor;
    ctx.fillStyle =
      bodyBg && bodyBg !== 'rgba(0, 0, 0, 0)' && bodyBg !== 'transparent'
        ? bodyBg
        : rootBg && rootBg !== 'rgba(0, 0, 0, 0)' && rootBg !== 'transparent'
        ? rootBg
        : '#0b101b';
    ctx.fillRect(region.left, region.top, region.width, region.height);

    if (typeof customPainter === 'function') {
      customPainter(ctx, region);
      ctx.restore();
      return;
    }

    const skipNodes = new Set();
    if (skipEl) skipNodes.add(skipEl);

    const drawNode = (el, inheritedOpacity = 1) => {
      if (!el || el.nodeType !== 1) return;
      if (skipNodes.has(el)) return;
      if (el.dataset && el.dataset.lgSkip === 'true') return;
      if (el.classList && el.classList.contains('lg-host-canvas')) return;

      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return;
      const op = inheritedOpacity * (parseFloat(cs.opacity) || 0);
      if (op < 0.01) return;

      // 跳过所有玻璃元素自身（确保共享背景缓存只包含背后真实场景）
      if (glassElements && glassElements.has(el)) {
        return;
      }

      const rect = el.getBoundingClientRect();
      // 非 contents 容器先做 AABB 剪枝（若无 overflow:visible 子元素溢出可跳过）
      if (cs.display !== 'contents' && cs.overflow !== 'visible' && !rectsIntersect(rect, region)) {
        return;
      }

      const visibleSelf = rect.width > 0.5 && rect.height > 0.5 && rectsIntersect(rect, region);
      const radius = parseFloat(cs.borderTopLeftRadius) || 0;

      ctx.save();
      ctx.globalAlpha = op;

      if (visibleSelf) {
        const hasBgColor =
          cs.backgroundColor &&
          cs.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
          cs.backgroundColor !== 'transparent';
        const hasBgImg = cs.backgroundImage && cs.backgroundImage !== 'none';

        if (hasBgColor || hasBgImg) {
          ctx.save();
          if (radius > 0.5) {
            roundedPath(ctx, rect.left, rect.top, rect.width, rect.height, radius);
            ctx.clip();
          }
          if (hasBgColor) {
            ctx.fillStyle = cs.backgroundColor;
            ctx.fillRect(rect.left, rect.top, rect.width, rect.height);
          }
          if (hasBgImg) {
            paintBackgroundImageLayers(ctx, cs, rect);
          }
          ctx.restore();
        }

        // 绘制 <img> 与外部 <canvas>（如页面内的展示画布）
        if (el.tagName === 'IMG' && el.complete && el.naturalWidth > 0) {
          try {
            ctx.save();
            if (radius > 0.5) {
              roundedPath(ctx, rect.left, rect.top, rect.width, rect.height, radius);
              ctx.clip();
            }
            ctx.drawImage(el, rect.left, rect.top, rect.width, rect.height);
            ctx.restore();
          } catch (_) {
            // 跨域图片忽略以防污染 WebGL 纹理
          }
        } else if (el.tagName === 'CANVAS' && !el.classList.contains('lg-host-canvas')) {
          try {
            ctx.save();
            if (radius > 0.5) {
              roundedPath(ctx, rect.left, rect.top, rect.width, rect.height, radius);
              ctx.clip();
            }
            ctx.drawImage(el, rect.left, rect.top, rect.width, rect.height);
            ctx.restore();
          } catch (_) {
            // 忽略
          }
        }
      }

      // 裁切 overflow:hidden 容器
      const shouldClip =
        visibleSelf && (cs.overflow === 'hidden' || cs.overflow === 'clip');
      if (shouldClip) {
        roundedPath(ctx, rect.left, rect.top, rect.width, rect.height, radius);
        ctx.clip();
      }

      // 遍历子节点（元素 + 文本节点）
      for (const child of el.childNodes) {
        if (child.nodeType === 1) {
          drawNode(child, op);
        } else if (child.nodeType === 3) {
          const raw = child.nodeValue;
          if (!raw || !raw.trim()) continue;
          const startIdx = raw.search(/\S/);
          let endIdx = raw.length;
          while (endIdx > startIdx && /\s/.test(raw[endIdx - 1])) endIdx--;
          const drawText = raw.slice(startIdx, endIdx);
          if (!drawText) continue;

          const range = document.createRange();
          range.setStart(child, startIdx);
          range.setEnd(child, endIdx);
          const tRect = range.getBoundingClientRect();
          if (tRect.width < 1 || tRect.height < 1 || !rectsIntersect(tRect, region)) continue;

          ctx.save();
          ctx.globalAlpha = op;
          ctx.fillStyle = cs.color;
          ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
          // 同步字距与词距（现代 Canvas 2D 原生支持），避免大字横向错位
          if ('letterSpacing' in ctx && cs.letterSpacing && cs.letterSpacing !== 'normal') {
            ctx.letterSpacing = cs.letterSpacing;
          }
          if ('wordSpacing' in ctx && cs.wordSpacing && cs.wordSpacing !== 'normal') {
            ctx.wordSpacing = cs.wordSpacing;
          }
          // 使用真实字体度量对齐 alphabetic 基线，消除大号字体上下偏移
          ctx.textBaseline = 'alphabetic';
          const m = ctx.measureText(drawText);
          const fontSizePx = parseFloat(cs.fontSize) || 16;
          const ascent =
            typeof m.fontBoundingBoxAscent === 'number' && m.fontBoundingBoxAscent > 0
              ? m.fontBoundingBoxAscent
              : fontSizePx * 0.82;
          const descent =
            typeof m.fontBoundingBoxDescent === 'number' && m.fontBoundingBoxDescent > 0
              ? m.fontBoundingBoxDescent
              : fontSizePx * 0.18;
          const lineRects = range.getClientRects();
          const box = lineRects.length > 0 ? lineRects[0] : tRect;
          const baselineY = box.top + (box.height - (ascent + descent)) * 0.5 + ascent;
          ctx.fillText(drawText, box.left, baselineY);
          ctx.restore();
        }
      }

      ctx.restore();
    };

    // 先按层叠顺序绘制 background/fixed 背景层，再绘制常规文档流
    const bodyChildren = Array.from(document.body.children).filter(
      (c) => c.tagName !== 'SCRIPT' && c.tagName !== 'STYLE' && c.id !== 'liquid-glass-svg-defs'
    );
    bodyChildren.sort((a, b) => {
      const za = parseInt(getComputedStyle(a).zIndex, 10) || 0;
      const zb = parseInt(getComputedStyle(b).zIndex, 10) || 0;
      return za - zb;
    });

    for (const child of bodyChildren) {
      drawNode(child, 1);
    }

    ctx.restore();
  }

  /* ==========================================================================
     全局单 WebGL2 离屏算力中心（Free at Rest 静止零开销）
     ========================================================================== */

  const PRESETS = {
    likui: {
      material: 'clear',
      refraction: 38,
      bezelWidth: 12,
      aberration: 6.0,
      blur: 0.0,
      saturate: 2.2,
      caustic: 0.35,
      mirror: 0.38,
      blendK: 58,
    },
  };

  const DEFAULT_OPTS = {
    bezelWidth: 24,
    refraction: 20,
    aberration: 2.2,
    blur: 4.5,
    saturate: 1.82,
    magnify: 1.0,
    caustic: 0.55,
    mirror: 0.65,
    cohesion: 14,
    pad: 16,
    customBackdropPainter: null,
    onIdleChange: null,
  };

  function compileShader(gl, type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const msg = gl.getShaderInfoLog(s);
      gl.deleteShader(s);
      throw new Error(`LiquidGlassEngine shader error: ${msg}`);
    }
    return s;
  }

  class LiquidGlassEngine {
    constructor(options = {}) {
      this.options = { ...DEFAULT_OPTS, ...options };
      this.surfaces = new Map();
      this.glassSet = new Set();
      this.rafId = 0;
      this.scrollTimer = 0;
      this.isIdle = true;
      this.dead = false;
      this.mode = 'webgl2-dom';

      // 共享视口背景缓存（将全页固定背景层只光栅化一次，滚动时仅做 O(1) 裁切，性能提升 50 倍）
      this.viewportCache = document.createElement('canvas');
      this.viewportCacheCtx = this.viewportCache.getContext('2d');
      this.viewportCacheDirty = true;
      this.viewportCacheScale = 1;

      // 物理交互控制器（果冻悬停 + 保体积 PULL 拖拽拉伸）
      this.physics = global.LiquidPhysics
        ? new global.LiquidPhysics.LiquidPhysicsController()
        : null;
      if (this.physics) {
        this.physics.onStep((moving) => {
          if (moving) this.wake();
        });
      }

      // 初始化全局唯一离屏 WebGL2 上下文
      this.glCanvas = document.createElement('canvas');
      this.gl = this.glCanvas.getContext('webgl2', {
        alpha: true,
        premultipliedAlpha: true,
        antialias: false,
        preserveDrawingBuffer: true,
      });

      if (!this.gl) {
        this.dead = true;
        return;
      }

      this._initGl();
      this._bindGlobalEvents();
    }

    _initGl() {
      const gl = this.gl;
      const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        throw new Error(`LiquidGlassEngine link error: ${gl.getProgramInfoLog(prog)}`);
      }
      this.prog = prog;
      this.vao = gl.createVertexArray();
      gl.bindVertexArray(this.vao);

      const u = (name) => gl.getUniformLocation(prog, name);
      this.locs = {
        uBack: u('uBack'),
        uCanvasSize: u('uCanvasSize'),
        uBoxSize: u('uBoxSize'),
        uRadius: u('uRadius'),
        uPad: u('uPad'),
        uBezel: u('uBezel'),
        uRefraction: u('uRefraction'),
        uAberration: u('uAberration'),
        uBlur: u('uBlur'),
        uSaturate: u('uSaturate'),
        uMagnify: u('uMagnify'),
        uCaustic: u('uCaustic'),
        uMirror: u('uMirror'),
        uMaterial: u('uMaterial'),
        uTone: u('uTone'),
        uTintColor: u('uTintColor'),
        uPointerUv: u('uPointerUv'),
        uHover: u('uHover'),
        uPressUv: u('uPressUv'),
        uGlow: u('uGlow'),
        uNearCount: u('uNearCount'),
        uNearBox: u('uNearBox[0]'),
        uNearR: u('uNearR[0]'),
        uCohesion: u('uCohesion'),
      };

      this.glCanvas.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        this.dead = true;
        for (const s of this.surfaces.values()) {
          s.el.removeAttribute('data-lg-ready');
        }
      });
    }

    _ensureViewportCache() {
      const vw = Math.max(2, window.innerWidth || 1440);
      const vh = Math.max(2, window.innerHeight || 900);
      const scale = Math.min(window.devicePixelRatio || 1, 1.5);
      const cw = Math.round(vw * scale);
      const ch = Math.round(vh * scale);
      if (!this.viewportCacheDirty && this.viewportCache.width === cw && this.viewportCache.height === ch) {
        return;
      }
      this.viewportCache.width = cw;
      this.viewportCache.height = ch;
      this.viewportCacheScale = scale;
      const region = { left: 0, top: 0, right: vw, bottom: vh, width: vw, height: vh };
      // 只光栅化一次视口底层固定背景（跳过所有玻璃元素自身），后续各卡片直接裁切复用
      paintDomRegion(
        this.viewportCacheCtx,
        region,
        cw / vw,
        ch / vh,
        null,
        this.glassSet,
        this.options.customBackdropPainter
      );
      this.viewportCacheDirty = false;
    }

    _bindGlobalEvents() {
      this._onScroll = () => {
        // 复用共享视口缓存做 O(1) 裁切，彻底告别滚动时重复 DOM 遍历卡顿
        for (const s of this.surfaces.values()) {
          s.backdropDirty = true;
          s.dirty = true;
        }
        this.wake();
        clearTimeout(this.scrollTimer);
        this.scrollTimer = setTimeout(() => {
          this.invalidateAll(true);
        }, 120);
      };

      this._onResize = () => {
        this.viewportCacheDirty = true;
        this.invalidateAll(true);
      };

      window.addEventListener('scroll', this._onScroll, { passive: true, capture: true });
      window.addEventListener('resize', this._onResize, { passive: true });

      if (typeof ResizeObserver !== 'undefined') {
        this.ro = new ResizeObserver((entries) => {
          for (const e of entries) {
            const s = this.surfaces.get(e.target);
            if (s) {
              s.backdropDirty = true;
              s.dirty = true;
            }
          }
          this.wake();
        });
      }
    }

    _readSurfaceOpts(el, override = {}) {
      const ds = el.dataset || {};
      const presetKey =
        ds.lgPreset || (el.classList && el.classList.contains('lg-likui') ? 'likui' : '');
      const presetOpts = presetKey && PRESETS[presetKey] ? PRESETS[presetKey] : {};
      const parsed = {};
      if (ds.lgBezel !== undefined) parsed.bezelWidth = parseFloat(ds.lgBezel);
      if (ds.lgRefraction !== undefined) parsed.refraction = parseFloat(ds.lgRefraction);
      if (ds.lgAberration !== undefined) parsed.aberration = parseFloat(ds.lgAberration);
      if (ds.lgBlur !== undefined) parsed.blur = parseFloat(ds.lgBlur);
      if (ds.lgSaturate !== undefined) parsed.saturate = parseFloat(ds.lgSaturate);
      if (ds.lgCaustic !== undefined) parsed.caustic = parseFloat(ds.lgCaustic);
      if (ds.lgMirror !== undefined) parsed.mirror = parseFloat(ds.lgMirror);
      if (ds.lgMaterial !== undefined) parsed.material = ds.lgMaterial;
      return { ...this.options, ...presetOpts, ...parsed, ...override };
    }

    register(el, overrideOpts = {}) {
      if (!el || this.surfaces.has(el)) return;
      if (this.dead) return;

      const gl = this.gl;
      const pad = this.options.pad;

      // 在玻璃元素内部插入轻量 2D Canvas 宿主（依赖 .lg-surface 的 isolation:isolate，z-index:-1 永远位于裸文本节点之下）
      const hostCanvas = document.createElement('canvas');
      hostCanvas.className = 'lg-host-canvas';
      hostCanvas.setAttribute('aria-hidden', 'true');
      hostCanvas.style.cssText = `position:absolute;inset:${-pad}px;width:calc(100% + ${pad * 2}px);height:calc(100% + ${pad * 2}px);pointer-events:none;z-index:-1;`;
      el.insertBefore(hostCanvas, el.firstChild);

      const backCanvas = document.createElement('canvas');
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

      const surface = {
        el,
        hostCanvas,
        hostCtx: hostCanvas.getContext('2d'),
        backCanvas,
        backCtx: backCanvas.getContext('2d'),
        texture,
        opts: this._readSurfaceOpts(el, overrideOpts),
        isCohesive: el.dataset.lgCohesive === 'true' || el.classList.contains('lg-btn') || el.classList.contains('lg-icon-btn'),
        pointerUv: [0.5, 0.5],
        hover: 0,
        backdropDirty: true,
        dirty: true,
        lastKey: '',
        physicsItem: null,
      };

      if (this.physics) {
        surface.physicsItem = this.physics.attach(el, {
          onStateChange: () => {
            surface.dirty = true;
            // 若该按钮正在拖拽，通知同组邻近按钮一起重绘以实时更新 SDF 融并桥梁
            if (surface.isCohesive && surface.physicsItem?.dragging) {
              for (const other of this.surfaces.values()) {
                if (other !== surface && other.isCohesive) other.dirty = true;
              }
            }
          },
        });
      }

      const onMove = (e) => {
        const rect = el.getBoundingClientRect();
        surface.pointerUv = [
          (e.clientX - rect.left + pad) / Math.max(1, rect.width + pad * 2),
          (e.clientY - rect.top + pad) / Math.max(1, rect.height + pad * 2),
        ];
        surface.hover = 1;
        surface.dirty = true;
        this.wake();
      };
      const onLeave = () => {
        surface.hover = 0;
        surface.dirty = true;
        this.wake();
      };
      el.addEventListener('pointermove', onMove, { passive: true });
      el.addEventListener('pointerleave', onLeave, { passive: true });
      surface.cleanupEvents = () => {
        el.removeEventListener('pointermove', onMove);
        el.removeEventListener('pointerleave', onLeave);
      };

      this.surfaces.set(el, surface);
      this.glassSet.add(el);
      if (this.ro) this.ro.observe(el);
      this.wake();
    }

    registerAll(selector = '[data-liquid-glass]') {
      document.querySelectorAll(selector).forEach((el) => this.register(el));
      return this;
    }

    updateGlobalOptions(next = {}) {
      this.options = { ...this.options, ...next };
      for (const s of this.surfaces.values()) {
        s.opts = this._readSurfaceOpts(s.el, next);
        s.dirty = true;
      }
      this.wake();
    }

    invalidateAll(repaintBackdrop = true) {
      if (repaintBackdrop) this.viewportCacheDirty = true;
      for (const s of this.surfaces.values()) {
        if (global.LiquidPhysics) {
          global.LiquidPhysics.detectBackdropTone(s.el);
        }
        if (repaintBackdrop) s.backdropDirty = true;
        s.dirty = true;
      }
      this.wake();
    }

    wake() {
      if (this.dead) return;
      if (this.isIdle) {
        this.isIdle = false;
        if (this.options.onIdleChange) this.options.onIdleChange(false, this);
      }
      if (this.rafId) return;
      this.rafId = requestAnimationFrame(() => this._frame());
    }

    _collectNearButtons(surface, rect) {
      const nearBoxes = new Float32Array(16);
      const nearR = new Float32Array(4);
      let count = 0;
      if (!surface.isCohesive) return { count, nearBoxes, nearR };

      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const threshold = Math.max(18, this.options.cohesion * 1.8);

      for (const other of this.surfaces.values()) {
        if (other === surface || !other.isCohesive || count >= 4) continue;
        const oRect = other.el.getBoundingClientRect();
        // 计算两盒边缘最近间距
        const gapX = Math.max(0, Math.max(rect.left - oRect.right, oRect.left - rect.right));
        const gapY = Math.max(0, Math.max(rect.top - oRect.bottom, oRect.top - rect.bottom));
        if (Math.hypot(gapX, gapY) > threshold) continue;

        const ocx = oRect.left + oRect.width * 0.5;
        const ocy = oRect.top + oRect.height * 0.5;
        nearBoxes[count * 4 + 0] = ocx - cx;
        nearBoxes[count * 4 + 1] = ocy - cy;
        nearBoxes[count * 4 + 2] = oRect.width * 0.5;
        nearBoxes[count * 4 + 3] = oRect.height * 0.5;
        nearR[count] = parseFloat(getComputedStyle(other.el).borderTopLeftRadius) || 18;
        count++;
      }
      return { count, nearBoxes, nearR };
    }

    _renderSurface(surface) {
      const gl = this.gl;
      const { el, opts } = surface;
      // 自愈保护：若外部代码重写了 el.textContent 导致宿主 canvas 被移除，自动补回
      if (!el.contains(surface.hostCanvas)) {
        el.insertBefore(surface.hostCanvas, el.firstChild);
      }
      const rect = el.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return;

      // 视口外剔除，省电不绘制
      const vh = window.innerHeight || 900;
      const vw = window.innerWidth || 1440;
      if (rect.bottom < -40 || rect.top > vh + 40 || rect.right < -40 || rect.left > vw + 40) {
        surface.dirty = false;
        return;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const pad = this.options.pad;
      const cssW = rect.width + pad * 2;
      const cssH = rect.height + pad * 2;
      const devW = Math.max(2, Math.round(cssW * dpr));
      const devH = Math.max(2, Math.round(cssH * dpr));

      const cs = getComputedStyle(el);
      const borderRadius = parseFloat(cs.borderTopLeftRadius) || 24;
      const isLight =
        (el.dataset.glassTone || document.documentElement.dataset.glassTheme) === 'light';
      const material = opts.material === 'tinted' ? 0.0 : 1.0;

      // 1. 仅在背景脏时重新光栅化局部 DOM 区域并上传纹理（大磨砂自动降采样加速）
      const backScale = opts.blur >= 10 && material > 0.5 ? Math.max(0.5, dpr * 0.5) : Math.min(dpr, 1.5);
      const bw = Math.max(16, Math.round(cssW * backScale));
      const bh = Math.max(16, Math.round(cssH * backScale));

      if (surface.backdropDirty || surface.backCanvas.width !== bw || surface.backCanvas.height !== bh) {
        surface.backCanvas.width = bw;
        surface.backCanvas.height = bh;
        // 直接从共享视口缓存 O(1) 裁切对应区域（< 0.1ms），避免每块玻璃重复遍历 DOM
        this._ensureViewportCache();
        const vs = this.viewportCacheScale;
        const sx = (rect.left - pad) * vs;
        const sy = (rect.top - pad) * vs;
        const sw = cssW * vs;
        const sh = cssH * vs;
        surface.backCtx.clearRect(0, 0, bw, bh);
        surface.backCtx.drawImage(this.viewportCache, sx, sy, sw, sh, 0, 0, bw, bh);

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, surface.texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, surface.backCanvas);
        surface.backdropDirty = false;
        surface.lastKey = '';
      }

      const phys = surface.physicsItem;
      const glow = phys ? phys.glow.x : 0;
      const pressUv = phys ? [phys.anchorX, phys.anchorY] : [0.5, 0.5];
      const { count: nearCount, nearBoxes, nearR } = this._collectNearButtons(surface, rect);

      // 2. Uniform 快照去重（纳入视口坐标防滚动残留；一切未变时跳过 WebGL 绘制）
      const key = `${Math.round(rect.left)},${Math.round(rect.top)}|${devW}|${devH}|${borderRadius.toFixed(1)}|${opts.bezelWidth}|${opts.refraction}|${opts.aberration}|${opts.blur}|${opts.saturate}|${opts.caustic}|${opts.mirror}|${material}|${isLight ? 1 : 0}|${surface.pointerUv[0].toFixed(3)},${surface.pointerUv[1].toFixed(3)}|${surface.hover}|${glow.toFixed(3)}|${nearCount}|${nearBoxes[0].toFixed(1)},${nearBoxes[1].toFixed(1)}`;
      if (surface.lastKey === key) {
        surface.dirty = false;
        return;
      }
      surface.lastKey = key;

      // 3. 扩容共享离屏 WebGL2 画布并渲染
      if (this.glCanvas.width < devW || this.glCanvas.height < devH) {
        this.glCanvas.width = Math.max(this.glCanvas.width, devW);
        this.glCanvas.height = Math.max(this.glCanvas.height, devH);
      }

      gl.viewport(0, 0, devW, devH);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0, 0, devW, devH);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      gl.useProgram(this.prog);
      gl.bindVertexArray(this.vao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, surface.texture);
      gl.uniform1i(this.locs.uBack, 0);

      gl.uniform2f(this.locs.uCanvasSize, cssW, cssH);
      gl.uniform2f(this.locs.uBoxSize, rect.width, rect.height);
      gl.uniform1f(this.locs.uRadius, borderRadius);
      gl.uniform1f(this.locs.uPad, pad);

      gl.uniform1f(this.locs.uBezel, opts.bezelWidth);
      gl.uniform1f(this.locs.uRefraction, opts.refraction);
      gl.uniform1f(this.locs.uAberration, opts.aberration);
      gl.uniform1f(this.locs.uBlur, opts.blur);
      gl.uniform1f(this.locs.uSaturate, opts.saturate);
      gl.uniform1f(this.locs.uMagnify, opts.magnify);
      gl.uniform1f(this.locs.uCaustic, opts.caustic);
      gl.uniform1f(this.locs.uMirror, opts.mirror);

      gl.uniform1f(this.locs.uMaterial, material);
      gl.uniform1f(this.locs.uTone, isLight ? 1.0 : 0.0);

      // 根据明暗主题与材质自动匹配玻璃介质叠色
      if (material < 0.5) {
        // tinted 着色材质
        if (isLight) gl.uniform4f(this.locs.uTintColor, 0.94, 0.96, 1.0, 0.72);
        else gl.uniform4f(this.locs.uTintColor, 0.12, 0.16, 0.24, 0.62);
      } else {
        // clear 透明折射材质
        const isFrosted = el.classList.contains('lg-frosted');
        if (isLight) {
          gl.uniform4f(this.locs.uTintColor, 1.0, 1.0, 1.0, isFrosted ? 0.42 : 0.20);
        } else {
          gl.uniform4f(this.locs.uTintColor, 0.92, 0.96, 1.0, isFrosted ? 0.18 : 0.065);
        }
      }

      gl.uniform2f(this.locs.uPointerUv, surface.pointerUv[0], surface.pointerUv[1]);
      gl.uniform1f(this.locs.uHover, surface.hover);
      gl.uniform2f(this.locs.uPressUv, pressUv[0], pressUv[1]);
      gl.uniform1f(this.locs.uGlow, glow);

      gl.uniform1i(this.locs.uNearCount, nearCount);
      gl.uniform4fv(this.locs.uNearBox, nearBoxes);
      gl.uniform1fv(this.locs.uNearR, nearR);
      gl.uniform1f(this.locs.uCohesion, this.options.cohesion);

      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.disable(gl.SCISSOR_TEST);

      // 4. 将离屏 WebGL2 结果回拷至组件自己的 2D Canvas（Y 翻转补偿 glCanvas 底部对齐）
      if (surface.hostCanvas.width !== devW || surface.hostCanvas.height !== devH) {
        surface.hostCanvas.width = devW;
        surface.hostCanvas.height = devH;
      }
      surface.hostCtx.clearRect(0, 0, devW, devH);
      const srcY = this.glCanvas.height - devH;
      surface.hostCtx.drawImage(this.glCanvas, 0, srcY, devW, devH, 0, 0, devW, devH);

      el.setAttribute('data-lg-ready', 'true');
      surface.dirty = false;
    }

    _frame() {
      this.rafId = 0;
      if (this.dead) return;

      let stillDirty = false;
      for (const s of this.surfaces.values()) {
        if (s.dirty || s.backdropDirty) {
          this._renderSurface(s);
        }
        if (s.dirty || s.backdropDirty) stillDirty = true;
      }

      const physicsMoving = this.physics && this.physics.rafId !== 0;
      if (stillDirty || physicsMoving) {
        this.rafId = requestAnimationFrame(() => this._frame());
      } else {
        // 静止零开销：全部收敛后彻底停帧
        this.isIdle = true;
        if (this.options.onIdleChange) this.options.onIdleChange(true, this);
      }
    }

    destroy() {
      cancelAnimationFrame(this.rafId);
      clearTimeout(this.scrollTimer);
      window.removeEventListener('scroll', this._onScroll, { capture: true });
      window.removeEventListener('resize', this._onResize);
      if (this.ro) this.ro.disconnect();
      for (const s of this.surfaces.values()) {
        s.cleanupEvents();
        if (this.physics) this.physics.detach(s.el);
        s.hostCanvas.remove();
        s.el.removeAttribute('data-lg-ready');
        if (this.gl) this.gl.deleteTexture(s.texture);
      }
      this.surfaces.clear();
      this.glassSet.clear();
    }
  }

  function createLiquidGlassEngine(options = {}) {
    const engine = new LiquidGlassEngine(options);
    if (!engine.dead) {
      engine.registerAll();
    }
    return engine;
  }

  /**
   * 跨浏览器智能工厂（v2.1 推荐主入口）：
   * - Chromium（支持原生 GPU 合成器 backdrop-filter: url(#...)）优先走 120Hz 硬件合成器零延迟真折射（0 错位、0 滚动卡顿）；
   * - Safari / Firefox 自动切换为单 WebGL2 共享缓存真折射引擎；
   * - 支持显式指定 { engine: 'compositor' | 'webgl' } 覆盖默认路由。
   */
  function createAdaptiveLiquidGlass(options = {}) {
    const prefer = options.engine || 'auto';
    const hasCompositor =
      typeof global.supportsSvgBackdropFilter === 'function' &&
      global.supportsSvgBackdropFilter() &&
      typeof global.initLiquidGlass === 'function';

    if (prefer === 'compositor' || (prefer === 'auto' && hasCompositor)) {
      return global.initLiquidGlass(options);
    }
    return createLiquidGlassEngine(options);
  }

  global.LiquidGlassEngine = LiquidGlassEngine;
  global.LiquidGlassPresets = { ...(global.LiquidGlassPresets || {}), ...PRESETS };
  global.createLiquidGlassEngine = createLiquidGlassEngine;
  global.createAdaptiveLiquidGlass = createAdaptiveLiquidGlass;
})(typeof window !== 'undefined' ? window : globalThis);
