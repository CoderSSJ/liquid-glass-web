/*
 * @Author: 孙士杰 <static_ssj@outlook.com>
 * @Date: 2026-12-21 15:28:29 +08:00
 * @Description: Chromium GPU 合成器零延迟真折射引擎 v2.1：圆润代理场法线位移、RGB 色散、底部暖色焦散与液态物理集成
 * Copyright (c) 2026 杭州栖界科技有限公司. All rights reserved.
 */

(function (global) {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const XLINK_NS = 'http://www.w3.org/1999/xlink';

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

  const DEFAULT_OPTIONS = {
    bezelWidth: 24,        // 凸面边缘折射带宽度 (px)
    refraction: 20,        // 位移折射强度 (feDisplacementMap scale)
    aberration: 2.2,       // RGB 边缘色散偏移系数 (0 = 关闭)
    blur: 4.5,             // 内部光学柔化半径 (px)
    saturate: 1.82,        // 通透色彩饱和度
    caustic: 0.60,         // 底部暖色焦散强度
    specularOpacity: 0.50, // 边缘折射高光与焦散贴图叠加透明度
    maxMapDim: 384,        // 离屏贴图最大边长
    forceSvg: false,       // 是否强制启用 SVG 滤镜（默认 Chromium 开启）
    onIdleChange: null,
  };

  /**
   * 检测浏览器是否支持将 SVG <filter> 用作原生 GPU 合成器 backdrop-filter: url(#...)
   * Blink / Chromium 原生支持在合成器线程 120Hz 实时采样真实背景（滚动 0 延迟、0 错位、0 卡顿）。
   */
  function supportsSvgBackdropFilter() {
    if (typeof navigator === 'undefined' || typeof CSS === 'undefined') return false;
    const ua = navigator.userAgent;
    const isChromium = /(Chrome|Chromium|Edg\/|Brave)/.test(ua) && !/Firefox/.test(ua);
    const supportsBackdrop =
      CSS.supports('backdrop-filter', 'blur(2px)') ||
      CSS.supports('-webkit-backdrop-filter', 'blur(2px)');
    return isChromium && supportsBackdrop;
  }

  function roundedRectSDF(px, py, halfW, halfH, radius) {
    const cr = Math.min(radius, Math.min(halfW, halfH));
    const qx = Math.abs(px) - (halfW - cr);
    const qy = Math.abs(py) - (halfH - cr);
    const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
    const inside = Math.min(Math.max(qx, qy), 0);
    return outside + inside - cr;
  }

  function convexBezelSlope(t) {
    const clamped = Math.max(0.001, Math.min(1, t));
    if (clamped >= 1) return 0;
    const inv = 1 - clamped;
    const pow3 = inv * inv * inv;
    const denom = Math.pow(Math.max(0.0001, 1 - pow3 * inv), 0.75);
    return Math.min(2.6, pow3 / denom);
  }

  /**
   * 为指定几何尺寸烘焙高精光学贴图（仅在尺寸或参数变化时烘焙一次，滚动时零开销）：
   * 1) displacementUrl: 圆润代理场法线位移贴图（消除小圆角对角线折射折痕）
   * 2) specularUrl: 左上迎光菲涅尔白边 + 右下反光 + 底部暖色焦散（Warm Caustic）
   */
  function bakeOpticalMaps(width, height, borderRadius, opts) {
    const safeW = Math.max(16, Math.round(width));
    const safeH = Math.max(16, Math.round(height));
    const scaleDown = Math.min(1, opts.maxMapDim / Math.max(safeW, safeH));
    const mapW = Math.max(16, Math.round(safeW * scaleDown));
    const mapH = Math.max(16, Math.round(safeH * scaleDown));

    const r = Math.min(borderRadius, Math.min(safeW, safeH) * 0.5) * scaleDown;
    const bezel = Math.max(4, Math.min(opts.bezelWidth * scaleDown, Math.min(mapW, mapH) * 0.48));
    // 圆润代理圆角：消除小圆角矩形对角线折痕
    const proxyR = Math.max(r, Math.min(bezel * 0.9, Math.min(mapW, mapH) * 0.48));

    const dispCanvas = document.createElement('canvas');
    dispCanvas.width = mapW;
    dispCanvas.height = mapH;
    const dispCtx = dispCanvas.getContext('2d');
    const dispImg = dispCtx.createImageData(mapW, mapH);
    const dData = dispImg.data;

    const specCanvas = document.createElement('canvas');
    specCanvas.width = mapW;
    specCanvas.height = mapH;
    const specCtx = specCanvas.getContext('2d');
    const specImg = specCtx.createImageData(mapW, mapH);
    const sData = specImg.data;

    const halfW = mapW * 0.5;
    const halfH = mapH * 0.5;
    const eps = 0.8;

    const lightX = -0.62;
    const lightY = -0.78;
    const causticStrength = opts.caustic ?? 0.6;

    for (let y = 0; y < mapH; y++) {
      const py = y + 0.5 - halfH;
      for (let x = 0; x < mapW; x++) {
        const px = x + 0.5 - halfW;
        const idx = (y * mapW + x) * 4;

        const d = roundedRectSDF(px, py, halfW, halfH, r);
        const depth = -d;

        if (depth <= 0 || depth >= bezel) {
          dData[idx] = 128;
          dData[idx + 1] = 128;
          dData[idx + 2] = 128;
          dData[idx + 3] = 255;

          sData[idx] = 255;
          sData[idx + 1] = 255;
          sData[idx + 2] = 255;
          sData[idx + 3] = 0;
          continue;
        }

        // 结合精确边界梯度与圆润代理场梯度，平滑消除折痕
        const gxExact =
          roundedRectSDF(px + eps, py, halfW, halfH, r) -
          roundedRectSDF(px - eps, py, halfW, halfH, r);
        const gyExact =
          roundedRectSDF(px, py + eps, halfW, halfH, r) -
          roundedRectSDF(px, py - eps, halfW, halfH, r);
        const gxProxy =
          roundedRectSDF(px + eps, py, halfW, halfH, proxyR) -
          roundedRectSDF(px - eps, py, halfW, halfH, proxyR);
        const gyProxy =
          roundedRectSDF(px, py + eps, halfW, halfH, proxyR) -
          roundedRectSDF(px, py - eps, halfW, halfH, proxyR);

        const gx = gxExact * 0.55 + gxProxy * 0.45;
        const gy = gyExact * 0.55 + gyProxy * 0.45;
        const gLen = Math.hypot(gx, gy) || 1;
        const nx = gx / gLen;
        const ny = gy / gLen;

        const t = depth / bezel;
        const edgeAA = Math.min(1, depth / 1.4);
        const slope = convexBezelSlope(t) * edgeAA;

        const mag = Math.min(1, slope * 0.42);
        const dx = -nx * mag;
        const dy = -ny * mag;

        dData[idx] = Math.max(0, Math.min(255, Math.round(128 + dx * 127)));
        dData[idx + 1] = Math.max(0, Math.min(255, Math.round(128 + dy * 127)));
        dData[idx + 2] = 128;
        dData[idx + 3] = 255;

        // 菲涅尔迎光高光 + 底部暖色焦散（Warm Caustic）
        const rimFactor = Math.pow(1 - t, 3.2) * edgeAA;
        const ndotl = nx * lightX + ny * lightY;
        const primarySpec = Math.pow(Math.max(0, ndotl), 2.3) * 1.05;
        const secondarySpec = Math.pow(Math.max(0, -ndotl), 3.0) * 0.44;
        const whiteSpec = rimFactor * (0.14 + primarySpec + secondarySpec) * opts.specularOpacity;

        // 底部法线朝下 (ny > 0) 汇聚一缕细腻暖色焦散
        const downFactor = Math.pow(Math.max(0, ny), 2.2);
        const warmCaustic = Math.pow(1 - t, 2.0) * edgeAA * downFactor * causticStrength * 0.36;

        const totalA = Math.min(1, whiteSpec + warmCaustic);
        const warmRatio = totalA > 1e-4 ? warmCaustic / totalA : 0;

        sData[idx] = 255;
        sData[idx + 1] = Math.round(255 - warmRatio * 18); // 暖白偏金
        sData[idx + 2] = Math.round(255 - warmRatio * 40);
        sData[idx + 3] = Math.round(totalA * 255);
      }
    }

    dispCtx.putImageData(dispImg, 0, 0);
    specCtx.putImageData(specImg, 0, 0);

    return {
      displacementUrl: dispCanvas.toDataURL('image/png'),
      specularUrl: specCanvas.toDataURL('image/png'),
    };
  }

  function createEl(tag, attrs) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'href') {
        el.setAttributeNS(XLINK_NS, 'xlink:href', String(v));
        el.setAttribute('href', String(v));
      } else {
        el.setAttribute(k, String(v));
      }
    }
    return el;
  }

  function buildFilterNode(id, width, height, maps, opts) {
    const filter = createEl('filter', {
      id,
      x: '0%',
      y: '0%',
      width: '100%',
      height: '100%',
      filterUnits: 'objectBoundingBox',
      primitiveUnits: 'userSpaceOnUse',
      'color-interpolation-filters': 'sRGB',
    });

    filter.appendChild(
      createEl('feImage', {
        href: maps.displacementUrl,
        x: 0,
        y: 0,
        width,
        height,
        preserveAspectRatio: 'none',
        result: 'dispMap',
      })
    );

    const isTinted = opts.material === 'tinted';
    const effectiveRefract = isTinted ? opts.refraction * 0.45 : opts.refraction;
    const effectiveBlur = isTinted ? Math.max(opts.blur, 7) : opts.blur;

    const blurIn = effectiveBlur > 0.1 ? 'softBg' : 'SourceGraphic';
    if (effectiveBlur > 0.1) {
      filter.appendChild(
        createEl('feGaussianBlur', {
          in: 'SourceGraphic',
          stdDeviation: (effectiveBlur * 0.48).toFixed(2),
          edgeMode: 'duplicate',
          result: 'softBg',
        })
      );
    }

    const refractedResult = 'refracted';

    if (!isTinted && opts.aberration > 0.05 && effectiveRefract > 0) {
      const scaleR = effectiveRefract + opts.aberration;
      const scaleG = effectiveRefract;
      const scaleB = Math.max(0, effectiveRefract - opts.aberration);

      filter.appendChild(
        createEl('feDisplacementMap', {
          in: blurIn,
          in2: 'dispMap',
          scale: scaleR.toFixed(2),
          xChannelSelector: 'R',
          yChannelSelector: 'G',
          result: 'dispR',
        })
      );
      filter.appendChild(
        createEl('feColorMatrix', {
          in: 'dispR',
          type: 'matrix',
          values: '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0',
          result: 'chanR',
        })
      );

      filter.appendChild(
        createEl('feDisplacementMap', {
          in: blurIn,
          in2: 'dispMap',
          scale: scaleG.toFixed(2),
          xChannelSelector: 'R',
          yChannelSelector: 'G',
          result: 'dispG',
        })
      );
      filter.appendChild(
        createEl('feColorMatrix', {
          in: 'dispG',
          type: 'matrix',
          values: '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0',
          result: 'chanG',
        })
      );

      filter.appendChild(
        createEl('feDisplacementMap', {
          in: blurIn,
          in2: 'dispMap',
          scale: scaleB.toFixed(2),
          xChannelSelector: 'R',
          yChannelSelector: 'G',
          result: 'dispB',
        })
      );
      filter.appendChild(
        createEl('feColorMatrix', {
          in: 'dispB',
          type: 'matrix',
          values: '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0',
          result: 'chanB',
        })
      );

      filter.appendChild(
        createEl('feBlend', {
          in: 'chanR',
          in2: 'chanG',
          mode: 'screen',
          result: 'chanRG',
        })
      );
      filter.appendChild(
        createEl('feBlend', {
          in: 'chanRG',
          in2: 'chanB',
          mode: 'screen',
          result: refractedResult,
        })
      );
    } else {
      filter.appendChild(
        createEl('feDisplacementMap', {
          in: blurIn,
          in2: 'dispMap',
          scale: effectiveRefract.toFixed(2),
          xChannelSelector: 'R',
          yChannelSelector: 'G',
          result: refractedResult,
        })
      );
    }

    if (opts.specularOpacity > 0.01) {
      filter.appendChild(
        createEl('feImage', {
          href: maps.specularUrl,
          x: 0,
          y: 0,
          width,
          height,
          preserveAspectRatio: 'none',
          result: 'specMap',
        })
      );
      filter.appendChild(
        createEl('feComposite', {
          in: 'specMap',
          in2: refractedResult,
          operator: 'over',
          result: 'finalOut',
        })
      );
    }

    return filter;
  }

  class LiquidGlassRefraction {
    constructor(globalOptions = {}) {
      this.globalOptions = { ...DEFAULT_OPTIONS, ...globalOptions };
      this.svgEnabled = this.globalOptions.forceSvg || supportsSvgBackdropFilter();
      this.mode = this.svgEnabled ? 'compositor-gpu' : 'css-fallback';
      this.dead = false;
      this.entries = new Map();
      this.counter = 0;
      this.svgRoot = null;
      this.defs = null;
      this.resizeObserver = null;
      this.isIdle = true;

      // 接入零依赖液态物理层（果冻悬停 + 保体积 PULL 拉伸 + 按压内散射发光 + 静止自动停帧）
      this.physics = global.LiquidPhysics
        ? new global.LiquidPhysics.LiquidPhysicsController()
        : null;
      if (this.physics) {
        this.physics.onStep((moving) => {
          const nextIdle = !moving;
          if (nextIdle !== this.isIdle) {
            this.isIdle = nextIdle;
            if (this.globalOptions.onIdleChange) {
              this.globalOptions.onIdleChange(this.isIdle, this);
            }
          }
        });
      }

      if (typeof ResizeObserver !== 'undefined') {
        this.resizeObserver = new ResizeObserver((list) => {
          for (const item of list) {
            const entry = this.entries.get(item.target);
            if (entry) this._scheduleUpdate(entry);
          }
        });
      }
    }

    _ensureSvgContainer() {
      if (this.svgRoot && document.body.contains(this.svgRoot)) return;
      const svg = createEl('svg', {
        id: 'liquid-glass-svg-defs',
        width: '0',
        height: '0',
        'aria-hidden': 'true',
        style: 'position:fixed;left:-9999px;top:-9999px;width:0;height:0;pointer-events:none;',
      });
      const defs = createEl('defs');
      svg.appendChild(defs);
      document.body.appendChild(svg);
      this.svgRoot = svg;
      this.defs = defs;
    }

    _readElementOptions(el, override = {}) {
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
      if (ds.lgSpecular !== undefined) parsed.specularOpacity = parseFloat(ds.lgSpecular);
      if (ds.lgMaterial !== undefined) parsed.material = ds.lgMaterial;
      return { ...this.globalOptions, ...presetOpts, ...parsed, ...override };
    }

    attach(el, options = {}) {
      if (!el || this.entries.has(el)) return;
      const id = `lg-filter-${++this.counter}`;
      const entry = {
        el,
        id,
        options: this._readElementOptions(el, options),
        rafId: 0,
        lastKey: '',
      };

      if (this.physics) {
        this.physics.attach(el, {
          onStateChange: (phys) => {
            el.style.setProperty('--lg-glow', phys.glow.x.toFixed(3));
            el.style.setProperty('--lg-press-x', `${(phys.anchorX * 100).toFixed(1)}%`);
            el.style.setProperty('--lg-press-y', `${(phys.anchorY * 100).toFixed(1)}%`);
          },
        });
      } else {
        const onPointerMove = (e) => {
          const rect = el.getBoundingClientRect();
          el.style.setProperty('--lg-mx', `${(e.clientX - rect.left).toFixed(1)}px`);
          el.style.setProperty('--lg-my', `${(e.clientY - rect.top).toFixed(1)}px`);
          el.style.setProperty('--lg-hover', '1');
        };
        const onPointerLeave = () => el.style.setProperty('--lg-hover', '0');
        el.addEventListener('pointermove', onPointerMove, { passive: true });
        el.addEventListener('pointerleave', onPointerLeave, { passive: true });
        entry.cleanupEvents = () => {
          el.removeEventListener('pointermove', onPointerMove);
          el.removeEventListener('pointerleave', onPointerLeave);
        };
      }

      this.entries.set(el, entry);
      if (this.resizeObserver) this.resizeObserver.observe(el);
      this._renderEntry(entry);
    }

    register(el, options = {}) {
      this.attach(el, options);
    }

    attachAll(selector = '[data-liquid-glass]') {
      document.querySelectorAll(selector).forEach((el) => this.attach(el));
      if (this.globalOptions.onIdleChange) {
        this.globalOptions.onIdleChange(true, this);
      }
      return this;
    }

    registerAll(selector = '[data-liquid-glass]') {
      return this.attachAll(selector);
    }

    invalidateAll() {
      for (const entry of this.entries.values()) {
        if (global.LiquidPhysics) {
          global.LiquidPhysics.detectBackdropTone(entry.el);
        }
      }
    }

    updateGlobalOptions(nextOptions = {}) {
      this.globalOptions = { ...this.globalOptions, ...nextOptions };
      for (const entry of this.entries.values()) {
        entry.options = this._readElementOptions(entry.el, nextOptions);
        entry.lastKey = '';
        this._scheduleUpdate(entry);
      }
    }

    updateElement(el, nextOptions = {}) {
      const entry = this.entries.get(el);
      if (!entry) return;
      entry.options = { ...entry.options, ...nextOptions };
      entry.lastKey = '';
      this._scheduleUpdate(entry);
    }

    _scheduleUpdate(entry) {
      if (entry.rafId) cancelAnimationFrame(entry.rafId);
      entry.rafId = requestAnimationFrame(() => {
        entry.rafId = 0;
        this._renderEntry(entry);
      });
    }

    _renderEntry(entry) {
      const { el, id, options } = entry;

      if (!this.svgEnabled || options.refraction <= 0.1) {
        el.style.removeProperty('--lg-filter');
        el.dataset.lgMode = 'css-fallback';
        return;
      }

      const rect = el.getBoundingClientRect();
      const width = Math.round(rect.width);
      const height = Math.round(rect.height);
      if (width < 12 || height < 12) return;

      const cs = getComputedStyle(el);
      const borderRadius = parseFloat(cs.borderTopLeftRadius) || 0;
      const key = `${width}x${height}r${borderRadius.toFixed(1)}b${options.bezelWidth}s${options.refraction}a${options.aberration}u${options.blur}c${options.caustic}m${options.material || 'clear'}`;

      if (entry.lastKey === key) return;
      entry.lastKey = key;

      this._ensureSvgContainer();
      const maps = bakeOpticalMaps(width, height, borderRadius, options);
      const newFilter = buildFilterNode(id, width, height, maps, options);

      const oldFilter = this.defs.querySelector(`#${id}`);
      if (oldFilter) {
        this.defs.replaceChild(newFilter, oldFilter);
      } else {
        this.defs.appendChild(newFilter);
      }

      el.style.setProperty(
        '--lg-filter',
        `url(#${id}) saturate(var(--lg-saturate, ${options.saturate})) brightness(var(--lg-brightness, 1.05))`
      );
      el.dataset.lgMode = 'compositor-gpu';
    }

    detach(el) {
      const entry = this.entries.get(el);
      if (!entry) return;
      if (entry.rafId) cancelAnimationFrame(entry.rafId);
      if (entry.cleanupEvents) entry.cleanupEvents();
      if (this.physics) this.physics.detach(el);
      if (this.resizeObserver) this.resizeObserver.unobserve(el);
      const oldFilter = this.defs && this.defs.querySelector(`#${entry.id}`);
      if (oldFilter) oldFilter.remove();
      el.style.removeProperty('--lg-filter');
      this.entries.delete(el);
    }

    destroy() {
      for (const el of Array.from(this.entries.keys())) {
        this.detach(el);
      }
      if (this.resizeObserver) this.resizeObserver.disconnect();
      if (this.svgRoot) this.svgRoot.remove();
    }
  }

  function initLiquidGlass(options = {}) {
    const engine = new LiquidGlassRefraction(options);
    engine.attachAll();
    return engine;
  }

  global.LiquidGlassRefraction = LiquidGlassRefraction;
  global.LiquidGlassPresets = { ...(global.LiquidGlassPresets || {}), ...PRESETS };
  global.initLiquidGlass = initLiquidGlass;
  global.supportsSvgBackdropFilter = supportsSvgBackdropFilter;
})(typeof window !== 'undefined' ? window : globalThis);
