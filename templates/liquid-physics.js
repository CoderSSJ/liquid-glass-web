/*
 * @Author: 孙士杰 <static_ssj@outlook.com>
 * @Date: 2026-12-21 14:41:02 +08:00
 * @Description: 零依赖液态物理交互层：解析式阻尼弹簧、错频果冻悬停、保体积拖拽拉伸（PULL）、节奏控制与自动亮度反色
 * Copyright (c) 2026 杭州栖界科技有限公司. All rights reserved.
 */

(function (global) {
  'use strict';

  /**
   * 预设弹簧参数（解析式阻尼谐振子：omega = 固有角频率，zeta = 阻尼比）
   * 悬停 X/Y 刻意采用错频欠阻尼（out-of-phase），呈现自然液滴果冻微晃感
   */
  const SPRINGS = {
    press:  { omega: 16.0, zeta: 0.60 },
    hoverX: { omega: 17.0, zeta: 0.42 },
    hoverY: { omega: 12.0, zeta: 0.34 },
    pull:   { omega: 24.0, zeta: 0.66 },
    pullRelease: { omega: 15.0, zeta: 0.46 },
    glow:   { omega: 11.0, zeta: 0.85 },
  };

  /**
   * 解析式阻尼谐振子单步推进（永不发散、帧率无关）
   * @param {{ x: number, v: number }} state 弹簧当前状态（原地更新）
   * @param {number} target 目标位置
   * @param {{ omega: number, zeta: number }} cfg 弹簧参数
   * @param {number} dt 时间步长（秒）
   * @param {number} scale 收敛容差缩放
   * @returns {boolean} 是否仍在运动（false 表示已收敛可休眠）
   */
  function stepSpring(state, target, cfg, dt, scale = 1) {
    const x0 = state.x - target;
    const v0 = state.v;
    const epsX = 5e-4 * scale;
    const epsV = 5e-3 * scale;

    if (Math.abs(x0) < epsX && Math.abs(v0) < epsV) {
      state.x = target;
      state.v = 0;
      return false;
    }

    const w = cfg.omega;
    const z = cfg.zeta;
    const clampedDt = Math.min(Math.max(dt, 1e-4), 0.05);

    if (z < 1 - 1e-4) {
      // 欠阻尼：真实弹性过冲与回弹
      const wd = w * Math.sqrt(1 - z * z);
      const decay = Math.exp(-z * w * clampedDt);
      const cos = Math.cos(wd * clampedDt);
      const sin = Math.sin(wd * clampedDt);
      const c2 = (v0 + z * w * x0) / wd;
      const dx = decay * (x0 * cos + c2 * sin);
      const dv =
        decay *
        ((c2 * wd - x0 * z * w) * cos - (x0 * wd + c2 * z * w) * sin);
      state.x = target + dx;
      state.v = dv;
    } else if (Math.abs(z - 1) <= 1e-4) {
      // 临界阻尼：最快无过冲收敛
      const decay = Math.exp(-w * clampedDt);
      const c2 = v0 + w * x0;
      state.x = target + decay * (x0 + c2 * clampedDt);
      state.v = decay * (c2 - w * (x0 + c2 * clampedDt));
    } else {
      // 过阻尼
      const s = w * Math.sqrt(z * z - 1);
      const r1 = -z * w + s;
      const r2 = -z * w - s;
      const c1 = (v0 - r2 * x0) / (r1 - r2);
      const c2 = x0 - c1;
      const e1 = Math.exp(r1 * clampedDt);
      const e2 = Math.exp(r2 * clampedDt);
      state.x = target + c1 * e1 + c2 * e2;
      state.v = c1 * r1 * e1 + c2 * r2 * e2;
    }

    if (Math.abs(state.x - target) < epsX && Math.abs(state.v) < epsV) {
      state.x = target;
      state.v = 0;
      return false;
    }
    return true;
  }

  /**
   * 苹果风格橡皮筋非线性阻尼（位移越大阻力越强，有界渐近）
   */
  function rubberBand(offset, limit, resistance = 0.55) {
    if (limit <= 0) return 0;
    const sign = offset < 0 ? -1 : 1;
    const abs = Math.abs(offset);
    return sign * (1 - 1 / ((abs * resistance) / limit + 1)) * limit;
  }

  /**
   * 根据拖拽位移计算保体积（area-preserving）拉伸参数
   * 沿拖拽方向拉长，垂直方向按 1 / sqrt(stretch) 收缩
   */
  function computeVolumeStretch(pullX, pullY, width, height, speed = 0) {
    const minDim = Math.max(24, Math.min(width, height));
    const isSmall = minDim <= 72;
    const dist = Math.hypot(pullX, pullY);
    const maxStretch = isSmall ? 0.16 : 0.085;
    const raw = (0.45 * dist) / minDim + Math.min(0.05, speed * 5e-5);
    const stretch = 1 + Math.min(maxStretch, raw);
    const shrink = 1 / Math.sqrt(stretch);
    const angle = dist > 0.25 ? Math.atan2(pullY, pullX) : 0;
    return { stretch, shrink, angle, dist };
  }

  /**
   * 解析 CSS 颜色为 [r, g, b, a]
   */
  function parseCssColor(str) {
    if (!str || str === 'transparent') return [0, 0, 0, 0];
    const m = str.match(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?\s*\)/i);
    if (!m) return [0, 0, 0, 0];
    return [
      Number(m[1]),
      Number(m[2]),
      Number(m[3]),
      m[4] === undefined ? 1 : Number(m[4]),
    ];
  }

  /**
   * 沿 DOM 父链探测最近不透明背景色并计算感知亮度，自动写入 data-glass-tone="light" | "dark"
   * @param {HTMLElement} el
   * @returns {'light' | 'dark'}
   */
  function detectBackdropTone(el) {
    if (!el || typeof getComputedStyle === 'undefined') return 'dark';

    // 若根节点显式声明了主题，作为后备基准
    const rootTheme =
      document.documentElement.dataset.glassTheme ||
      document.body?.dataset?.glassTheme ||
      '';

    let cur = el.parentElement;
    while (cur && cur !== document.documentElement) {
      const cs = getComputedStyle(cur);
      const [r, g, b, a] = parseCssColor(cs.backgroundColor);
      if (a >= 0.45) {
        const luma = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        const tone = luma >= 0.52 ? 'light' : 'dark';
        el.dataset.glassTone = tone;
        return tone;
      }
      cur = cur.parentElement;
    }

    // 尝试探测固定背景层（如 .scene-bg）或 body
    const bgEl = document.querySelector('[data-glass-backdrop], .scene-bg') || document.body;
    if (bgEl) {
      const cs = getComputedStyle(bgEl);
      const [r, g, b, a] = parseCssColor(cs.backgroundColor);
      if (a >= 0.45) {
        const luma = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        const tone = luma >= 0.52 ? 'light' : 'dark';
        el.dataset.glassTone = tone;
        return tone;
      }
    }

    const fallback = rootTheme === 'light' ? 'light' : 'dark';
    el.dataset.glassTone = fallback;
    return fallback;
  }

  let globalTempo = 'default';

  function setGlassTempo(tempo) {
    globalTempo = tempo === 'quick' ? 'quick' : 'default';
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.glassTempo = globalTempo;
    }
  }

  function getTempoScale(el) {
    const local = el?.dataset?.lgTempo || globalTempo;
    return local === 'quick' ? 1.55 : 1.0;
  }

  function prefersReducedMotion() {
    return (
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  /**
   * 独立的零依赖物理控制器：为任意元素赋予错频果冻悬停 + 保体积 PULL 拖拽拉伸 + 按压回弹
   * 严格遵循静止零开销（Free at Rest）：所有弹簧收敛后自动停帧
   */
  class LiquidPhysicsController {
    constructor() {
      this.items = new Map();
      this.rafId = 0;
      this.lastTime = 0;
      this.onUpdateCallbacks = new Set();
    }

    onStep(fn) {
      this.onUpdateCallbacks.add(fn);
      return () => this.onUpdateCallbacks.delete(fn);
    }

    attach(el, opts = {}) {
      if (!el || this.items.has(el)) return this.items.get(el);

      const ds = el.dataset || {};
      const enablePull = opts.pull !== undefined ? opts.pull : ds.lgPull !== undefined && ds.lgPull !== 'false';
      const enableJelly = opts.jelly !== undefined ? opts.jelly : ds.lgJelly !== 'false';

      const item = {
        el,
        enablePull,
        enableJelly,
        dragging: false,
        hovered: false,
        pressed: false,
        startX: 0,
        startY: 0,
        lastPointerX: 0,
        lastPointerY: 0,
        lastPointerT: 0,
        speed: 0,
        // 物理状态（解析弹簧）
        press: { x: 0, v: 0 },
        hoverX: { x: 0, v: 0 },
        hoverY: { x: 0, v: 0 },
        pullX: { x: 0, v: 0 },
        pullY: { x: 0, v: 0 },
        glow: { x: 0, v: 0 },
        // 目标值
        tPress: 0,
        tHoverX: 0,
        tHoverY: 0,
        tPullX: 0,
        tPullY: 0,
        tGlow: 0,
        // 按压锚点（归一化 0..1）
        anchorX: 0.5,
        anchorY: 0.5,
        // 当前对外暴露的实时变换值
        tx: 0,
        ty: 0,
        sx: 1,
        sy: 1,
        onStateChange: opts.onStateChange || null,
      };

      const onEnter = (e) => {
        item.hovered = true;
        if (item.enableJelly && !prefersReducedMotion()) {
          const rect = el.getBoundingClientRect();
          const nx = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2;
          const ny = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2;
          // 施加轻柔脉冲速度产生果冻感
          item.hoverX.v += nx * 0.45;
          item.hoverY.v += ny * 0.45;
        }
        this._wake();
      };

      const onMove = (e) => {
        const rect = el.getBoundingClientRect();
        const lx = e.clientX - rect.left;
        const ly = e.clientY - rect.top;
        el.style.setProperty('--lg-mx', `${lx.toFixed(1)}px`);
        el.style.setProperty('--lg-my', `${ly.toFixed(1)}px`);
        el.style.setProperty('--lg-hover', '1');

        if (item.dragging && item.enablePull && !prefersReducedMotion()) {
          const now = performance.now();
          const dtMs = Math.max(4, now - item.lastPointerT);
          const dxStep = e.clientX - item.lastPointerX;
          const dyStep = e.clientY - item.lastPointerY;
          item.speed = Math.hypot(dxStep, dyStep) / (dtMs * 0.001);
          item.lastPointerX = e.clientX;
          item.lastPointerY = e.clientY;
          item.lastPointerT = now;

          const minDim = Math.min(rect.width, rect.height);
          const isSmall = minDim <= 72;
          const limit = isSmall ? 4 + 0.18 * minDim : 10;
          const rawX = e.clientX - item.startX;
          const rawY = e.clientY - item.startY;
          item.tPullX = rubberBand(rawX, limit, 0.55);
          item.tPullY = rubberBand(rawY, limit, 0.55);
        } else if (item.enableJelly) {
          const nx = (lx / Math.max(1, rect.width) - 0.5) * 2;
          const ny = (ly / Math.max(1, rect.height) - 0.5) * 2;
          item.tHoverX = nx * 0.012;
          item.tHoverY = ny * 0.012;
        }
        this._wake();
      };

      const onLeave = () => {
        item.hovered = false;
        el.style.setProperty('--lg-hover', '0');
        item.tHoverX = 0;
        item.tHoverY = 0;
        if (!item.dragging) {
          item.tPress = 0;
          item.tGlow = 0;
        }
        this._wake();
      };

      const onDown = (e) => {
        if (e.button !== 0) return;
        const rect = el.getBoundingClientRect();
        item.pressed = true;
        item.dragging = true;
        item.startX = e.clientX;
        item.startY = e.clientY;
        item.lastPointerX = e.clientX;
        item.lastPointerY = e.clientY;
        item.lastPointerT = performance.now();
        item.speed = 0;
        item.anchorX = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
        item.anchorY = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
        item.tPress = 1;
        item.tGlow = 1;
        if (item.enablePull && el.setPointerCapture) {
          try {
            el.setPointerCapture(e.pointerId);
          } catch (_) {
            // 忽略非捕获元素
          }
        }
        this._wake();
      };

      const onUp = (e) => {
        if (!item.dragging && !item.pressed) return;
        item.pressed = false;
        item.dragging = false;
        item.tPress = 0;
        item.tPullX = 0;
        item.tPullY = 0;
        item.tGlow = 0;
        item.speed = 0;
        if (el.hasPointerCapture && el.hasPointerCapture(e.pointerId)) {
          try {
            el.releasePointerCapture(e.pointerId);
          } catch (_) {
            // 忽略
          }
        }
        this._wake();
      };

      el.addEventListener('pointerenter', onEnter, { passive: true });
      el.addEventListener('pointermove', onMove, { passive: true });
      el.addEventListener('pointerleave', onLeave, { passive: true });
      el.addEventListener('pointerdown', onDown);
      el.addEventListener('pointerup', onUp);
      el.addEventListener('pointercancel', onUp);

      item.cleanup = () => {
        el.removeEventListener('pointerenter', onEnter);
        el.removeEventListener('pointermove', onMove);
        el.removeEventListener('pointerleave', onLeave);
        el.removeEventListener('pointerdown', onDown);
        el.removeEventListener('pointerup', onUp);
        el.removeEventListener('pointercancel', onUp);
        el.style.transform = '';
      };

      detectBackdropTone(el);
      this.items.set(el, item);
      return item;
    }

    detach(el) {
      const item = this.items.get(el);
      if (!item) return;
      item.cleanup();
      this.items.delete(el);
    }

    _wake() {
      if (this.rafId) return;
      this.lastTime = performance.now();
      this.rafId = requestAnimationFrame((now) => this._tick(now));
    }

    _tick(now) {
      this.rafId = 0;
      const rawDt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) * 0.001));
      this.lastTime = now;
      const reduced = prefersReducedMotion();
      let anyMoving = false;

      for (const item of this.items.values()) {
        const dt = rawDt * getTempoScale(item.el);
        const pullCfg = item.dragging ? SPRINGS.pull : SPRINGS.pullRelease;

        if (reduced) {
          item.press.x = item.tPress; item.press.v = 0;
          item.hoverX.x = 0; item.hoverX.v = 0;
          item.hoverY.x = 0; item.hoverY.v = 0;
          item.pullX.x = 0; item.pullX.v = 0;
          item.pullY.x = 0; item.pullY.v = 0;
          item.glow.x = item.tGlow; item.glow.v = 0;
        } else {
          const m1 = stepSpring(item.press, item.tPress, SPRINGS.press, dt, 1);
          const m2 = stepSpring(item.hoverX, item.tHoverX, SPRINGS.hoverX, dt, 0.25);
          const m3 = stepSpring(item.hoverY, item.tHoverY, SPRINGS.hoverY, dt, 0.25);
          const m4 = stepSpring(item.pullX, item.tPullX, pullCfg, dt, 4);
          const m5 = stepSpring(item.pullY, item.tPullY, pullCfg, dt, 4);
          const m6 = stepSpring(item.glow, item.tGlow, SPRINGS.glow, dt, 1);
          if (m1 || m2 || m3 || m4 || m5 || m6) anyMoving = true;
        }

        const rect = item.el.getBoundingClientRect();
        const { stretch, shrink, angle, dist } = computeVolumeStretch(
          item.pullX.x,
          item.pullY.x,
          rect.width || 80,
          rect.height || 44,
          item.speed
        );

        // 将沿拖动方向的保体积拉伸投影回 X/Y 轴 + 叠加错频果冻缩放 + 按压回弹
        const cos2 = Math.cos(angle) * Math.cos(angle);
        const sin2 = Math.sin(angle) * Math.sin(angle);
        const pullSx = dist > 0.1 ? stretch * cos2 + shrink * sin2 : 1;
        const pullSy = dist > 0.1 ? shrink * cos2 + stretch * sin2 : 1;

        const pressScale = 1 - item.press.x * (item.enablePull ? 0.025 : 0.018);
        const sx = pressScale * pullSx * (1 + item.hoverX.x);
        const sy = pressScale * pullSy * (1 - item.hoverY.x * 0.85);
        const tx = item.pullX.x;
        const ty = item.pullY.x;

        item.tx = tx;
        item.ty = ty;
        item.sx = sx;
        item.sy = sy;

        if (item.enablePull || item.enableJelly) {
          if (Math.abs(tx) > 0.02 || Math.abs(ty) > 0.02 || Math.abs(sx - 1) > 0.0005 || Math.abs(sy - 1) > 0.0005) {
            item.el.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
          } else {
            item.el.style.transform = '';
          }
        }

        if (item.onStateChange) item.onStateChange(item);
      }

      for (const fn of this.onUpdateCallbacks) fn(anyMoving);

      if (anyMoving) {
        this.rafId = requestAnimationFrame((t) => this._tick(t));
      }
    }
  }

  global.LiquidPhysics = {
    SPRINGS,
    stepSpring,
    rubberBand,
    computeVolumeStretch,
    detectBackdropTone,
    setGlassTempo,
    getTempoScale,
    LiquidPhysicsController,
  };
})(typeof window !== 'undefined' ? window : globalThis);
