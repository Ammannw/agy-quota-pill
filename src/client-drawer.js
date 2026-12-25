(function () {
  'use strict';

  const NAV_ATTR = 'data-agy-quota-nav';
  const DRAWER_ATTR = 'data-agy-quota-drawer';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null) continue;
        if (k === 'text') node.textContent = String(v);
        else if (k === 'cls') node.className = String(v);
        else if (k === 'hidden') node.hidden = Boolean(v);
        else if (k === 'value') node.value = String(v);
        else node.setAttribute(k, String(v));
      }
    }
    if (Array.isArray(children)) {
      for (const c of children) if (c) node.appendChild(c);
    }
    return node;
  }

  function svgEl(tag, attrs, children) {
    const node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v !== undefined && v !== null) node.setAttribute(k, String(v));
      }
    }
    if (Array.isArray(children)) {
      for (const c of children) if (c) node.appendChild(c);
    }
    return node;
  }

  function icoAccounts() {
    return svgEl('svg', { viewBox: '0 0 24 24', class: 'nav-ico', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
      svgEl('path', { d: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2' }),
      svgEl('circle', { cx: '9', cy: '7', r: '3.5' }),
      svgEl('path', { d: 'M19 8v6' }),
      svgEl('path', { d: 'M16 11h6' }),
    ]);
  }

  function icoPlus() {
    return svgEl('svg', { viewBox: '0 0 24 24', class: 'ico-sm', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.2', 'stroke-linecap': 'round' }, [
      svgEl('line', { x1: '12', y1: '5', x2: '12', y2: '19' }),
      svgEl('line', { x1: '5', y1: '12', x2: '19', y2: '12' }),
    ]);
  }

  function icoRefresh() {
    return svgEl('svg', { viewBox: '0 0 24 24', class: 'ico-sm', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.1', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
      svgEl('path', { d: 'M21 12a9 9 0 1 1-2.64-6.36' }),
      svgEl('polyline', { points: '21 3 21 9 15 9' }),
    ]);
  }

  function icoClose() {
    return svgEl('svg', { viewBox: '0 0 24 24', class: 'ico-md', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round' }, [
      svgEl('line', { x1: '18', y1: '6', x2: '6', y2: '18' }),
      svgEl('line', { x1: '6', y1: '6', x2: '18', y2: '18' }),
    ]);
  }

  function icoArrowUp() {
    return svgEl('svg', { viewBox: '0 0 24 24', class: 'ico-xs', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
      svgEl('polyline', { points: '18 15 12 9 6 15' }),
    ]);
  }

  function icoArrowDown() {
    return svgEl('svg', { viewBox: '0 0 24 24', class: 'ico-xs', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
      svgEl('polyline', { points: '6 9 12 15 18 9' }),
    ]);
  }

  function icoTrash() {
    return svgEl('svg', { viewBox: '0 0 24 24', class: 'ico-xs', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
      svgEl('polyline', { points: '3 6 5 6 21 6' }),
      svgEl('path', { d: 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2' }),
      svgEl('path', { d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' }),
    ]);
  }

  function icoTag() {
    return svgEl('svg', { viewBox: '0 0 24 24', class: 'ico-xs', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
      svgEl('path', { d: 'M12 20h9' }),
      svgEl('path', { d: 'M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z' }),
    ]);
  }

  function icoSearch() {
    return svgEl('svg', { viewBox: '0 0 24 24', class: 'ico-xs', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
      svgEl('circle', { cx: '11', cy: '11', r: '7' }),
      svgEl('line', { x1: '20', y1: '20', x2: '16.5', y2: '16.5' }),
    ]);
  }

  function icoBack() {
    return svgEl('svg', { viewBox: '0 0 24 24', class: 'ico-sm', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.1', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
      svgEl('line', { x1: '19', y1: '12', x2: '5', y2: '12' }),
      svgEl('polyline', { points: '12 19 5 12 12 5' }),
    ]);
  }

  function icoGlobe(cls = 'ico-sm') {
    return svgEl('svg', { viewBox: '0 0 24 24', class: cls, fill: 'none', stroke: 'currentColor', 'stroke-width': '1.9', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
      svgEl('circle', { cx: '12', cy: '12', r: '9' }),
      svgEl('line', { x1: '3', y1: '12', x2: '21', y2: '12' }),
      svgEl('path', { d: 'M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18Z' }),
    ]);
  }

  function icoKey(cls = 'ico-sm') {
    return svgEl('svg', { viewBox: '0 0 24 24', class: cls, fill: 'none', stroke: 'currentColor', 'stroke-width': '1.9', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
      svgEl('circle', { cx: '7.5', cy: '15.5', r: '4.5' }),
      svgEl('path', { d: 'm21 2-9.6 9.6' }),
      svgEl('path', { d: 'm15.5 7.5 3 3L22 7l-3-3' }),
    ]);
  }

  function icoCopy() {
    return svgEl('svg', { viewBox: '0 0 24 24', class: 'ico-xs', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
      svgEl('rect', { x: '9', y: '9', width: '13', height: '13', rx: '2' }),
      svgEl('path', { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' }),
    ]);
  }

  function icoExternal() {
    return svgEl('svg', { viewBox: '0 0 24 24', class: 'ico-xs', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
      svgEl('path', { d: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6' }),
      svgEl('polyline', { points: '15 3 21 3 21 9' }),
      svgEl('line', { x1: '10', y1: '14', x2: '21', y2: '3' }),
    ]);
  }

  function icoCheckCircle() {
    return svgEl('svg', { viewBox: '0 0 24 24', class: 'ico-lg', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
      svgEl('circle', { cx: '12', cy: '12', r: '9.5' }),
      svgEl('polyline', { points: '8.5 12.5 11 15 16 9.5' }),
    ]);
  }

  function icoAlert() {
    return svgEl('svg', { viewBox: '0 0 24 24', class: 'ico-lg', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
      svgEl('circle', { cx: '12', cy: '12', r: '9.5' }),
      svgEl('line', { x1: '12', y1: '8', x2: '12', y2: '13' }),
      svgEl('line', { x1: '12', y1: '16.5', x2: '12.01', y2: '16.5' }),
    ]);
  }

  function icoShield() {
    return svgEl('svg', { viewBox: '0 0 24 24', class: 'ico-xs', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
      svgEl('path', { d: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z' }),
    ]);
  }

  function icoEye(hidden) {
    if (hidden) {
      return svgEl('svg', { viewBox: '0 0 24 24', class: 'ico-xs', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
        svgEl('path', { d: 'M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94' }),
        svgEl('path', { d: 'M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19' }),
        svgEl('line', { x1: '1', y1: '1', x2: '23', y2: '23' }),
      ]);
    }
    return svgEl('svg', { viewBox: '0 0 24 24', class: 'ico-xs', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
      svgEl('path', { d: 'M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8Z' }),
      svgEl('circle', { cx: '12', cy: '12', r: '3' }),
    ]);
  }

  const NAV_CSS = `
    :host, *, *::before, *::after { box-sizing: border-box; }
    :host {
      --nav-fg: #475569;
      --nav-fg-hover: #0f172a;
      --nav-hover: rgba(15, 23, 42, 0.07);
      --nav-active-bg: rgba(37, 99, 235, 0.12);
      --nav-active-fg: #2563eb;
      --tip-bg: #18181b;
      --tip-fg: #fafafa;
      display: inline-flex;
      align-items: center;
      position: relative;
      flex: 0 0 auto;
      -webkit-app-region: no-drag;
      app-region: no-drag;
      font-family: Inter, system-ui, -apple-system, "Segoe UI", "Microsoft YaHei UI", sans-serif;
    }
    :host([data-theme="dark"]) {
      --nav-fg: #94a3b8;
      --nav-fg-hover: #f1f5f9;
      --nav-hover: rgba(255, 255, 255, 0.09);
      --nav-active-bg: rgba(59, 130, 246, 0.22);
      --nav-active-fg: #60a5fa;
      --tip-bg: #27272a;
      --tip-fg: #f4f4f5;
    }
    .nav-btn {
      appearance: none;
      border: 0;
      background: transparent;
      color: var(--nav-fg);
      width: 28px;
      height: 28px;
      padding: 0;
      border-radius: 7px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      -webkit-app-region: no-drag;
      app-region: no-drag;
      transition: background 0.15s ease, color 0.15s ease;
    }
    .nav-btn:hover { background: var(--nav-hover); color: var(--nav-fg-hover); }
    .nav-btn[aria-pressed="true"] { background: var(--nav-active-bg); color: var(--nav-active-fg); }
    .nav-ico { width: 15.5px; height: 15.5px; display: block; }
    .nav-tip {
      position: absolute;
      top: calc(100% + 6px);
      left: 50%;
      transform: translateX(-50%) translateY(-3px);
      background: var(--tip-bg);
      color: var(--tip-fg);
      border-radius: 7px;
      padding: 4px 8px;
      font-size: 11px;
      font-weight: 500;
      white-space: nowrap;
      pointer-events: none;
      opacity: 0;
      box-shadow: 0 6px 16px rgba(0, 0, 0, 0.22);
      transition: opacity 0.13s ease, transform 0.13s ease;
      z-index: 10002;
    }
    .nav-btn:hover + .nav-tip {
      opacity: 1;
      transform: translateX(-50%) translateY(0);
    }
  `;

  const DRAWER_CSS = `
    :host, *, *::before, *::after { box-sizing: border-box; }
    :host {
      --bg: #ffffff;
      --bg-subtle: #f8fafc;
      --bg-card: #ffffff;
      --bg-pool: #f8fafc;
      --bg-chip: #f1f5f9;
      --bg-hover: rgba(15, 23, 42, 0.055);
      --border: #e2e8f0;
      --border-soft: #eef2f6;
      --fg: #0f172a;
      --fg-muted: #64748b;
      --fg-dim: #94a3b8;
      --accent: #2563eb;
      --accent-2: #0ea5e9;
      --accent-soft: rgba(37, 99, 235, 0.08);
      --week-1: #059669;
      --week-2: #10b981;
      --ok: #16a34a;
      --warn: #d97706;
      --err: #dc2626;
      --scrim: rgba(15, 23, 42, 0.24);
      --panel-shadow: -12px 0 38px rgba(15, 23, 42, 0.16), -2px 0 8px rgba(15, 23, 42, 0.05);
      position: fixed;
      inset: 0;
      z-index: 99990;
      pointer-events: none;
      font-family: Inter, system-ui, -apple-system, "Segoe UI", "Microsoft YaHei UI", sans-serif;
      font-size: 12.5px;
      line-height: 1.45;
      color: var(--fg);
    }
    :host([data-theme="dark"]) {
      --bg: #11141c;
      --bg-subtle: #0d1017;
      --bg-card: #161a24;
      --bg-pool: #11151f;
      --bg-chip: rgba(148, 163, 184, 0.14);
      --bg-hover: rgba(255, 255, 255, 0.07);
      --border: rgba(148, 163, 184, 0.18);
      --border-soft: rgba(148, 163, 184, 0.11);
      --fg: #eef2f7;
      --fg-muted: #94a3b8;
      --fg-dim: #64748b;
      --accent: #3b82f6;
      --accent-2: #38bdf8;
      --accent-soft: rgba(59, 130, 246, 0.16);
      --week-1: #10b981;
      --week-2: #34d399;
      --ok: #34d399;
      --warn: #f59e0b;
      --err: #f87171;
      --scrim: rgba(2, 6, 23, 0.52);
      --panel-shadow: -18px 0 46px rgba(0, 0, 0, 0.55);
    }
    :host([data-open="true"]) { pointer-events: none; }
    :host([data-open="true"]) .scrim,
    :host([data-open="true"]) .panel { pointer-events: auto; }
    [hidden] { display: none !important; }
    .mono { font-variant-numeric: tabular-nums; }

    .scrim {
      position: fixed;
      inset: 46px 0 0 0;
      background: var(--scrim);
      backdrop-filter: blur(2px);
      -webkit-app-region: no-drag;
      app-region: no-drag;
      opacity: 0;
      transition: opacity 0.18s ease;
    }
    :host([data-open="true"]) .scrim { opacity: 1; }

    .panel {
      position: fixed;
      top: 46px;
      right: 0;
      bottom: 0;
      width: min(740px, calc(100vw - 48px));
      background: var(--bg);
      border-left: 1px solid var(--border);
      box-shadow: var(--panel-shadow);
      -webkit-app-region: no-drag;
      app-region: no-drag;
      display: flex;
      flex-direction: column;
      transform: translateX(100%);
      transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1);
    }
    :host([data-open="true"]) .panel { transform: translateX(0); }

    /* 顶栏 */
    .hd {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 13px 18px;
      border-bottom: 1px solid var(--border);
      background: var(--bg-card);
      flex: 0 0 auto;
    }
    .hd-left { display: flex; align-items: center; gap: 9px; min-width: 0; }
    .hd-title { font-size: 15px; font-weight: 700; letter-spacing: -0.01em; }
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 1px 8px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
      background: var(--bg-chip);
      color: var(--fg-muted);
    }
    .pill-live { background: rgba(22, 163, 74, 0.12); color: var(--ok); }
    .pill-cur { background: var(--accent-soft); color: var(--accent); }
    .pill-warn { background: rgba(217, 119, 6, 0.14); color: var(--warn); }
    .pill-err { background: rgba(220, 38, 38, 0.13); color: var(--err); }

    .hd-actions { display: flex; align-items: center; gap: 8px; flex: 0 0 auto; }
    .btn {
      appearance: none;
      border: 1px solid var(--border);
      background: var(--bg-card);
      color: var(--fg);
      font: inherit;
      font-size: 12px;
      font-weight: 500;
      padding: 5px 11px;
      border-radius: 8px;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      cursor: pointer;
      transition: background 0.14s ease, border-color 0.14s ease, filter 0.14s ease;
    }
    .btn:hover:not(:disabled) { background: var(--bg-hover); }
    .btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .btn-primary {
      border-color: var(--accent);
      background: var(--accent);
      color: #ffffff;
      font-weight: 600;
    }
    .btn-primary:hover:not(:disabled) { background: var(--accent); filter: brightness(1.08); }
    .btn-danger {
      border-color: var(--err);
      background: var(--err);
      color: #ffffff;
      font-weight: 600;
    }
    .btn-danger:hover:not(:disabled) { background: var(--err); filter: brightness(1.08); }
    .btn-xs { padding: 3px 8px; font-size: 11.5px; border-radius: 6px; }
    .btn-ico {
      appearance: none;
      border: 1px solid transparent;
      background: transparent;
      color: var(--fg-muted);
      width: 26px;
      height: 26px;
      padding: 0;
      border-radius: 7px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease;
    }
    .btn-ico:hover:not(:disabled) { background: var(--bg-hover); color: var(--fg); }
    .btn-ico.danger:hover:not(:disabled) { color: var(--err); background: rgba(220, 38, 38, 0.1); }
    .btn-ico:disabled { opacity: 0.35; cursor: not-allowed; }
    .ico-xs { width: 13px; height: 13px; display: block; flex: 0 0 auto; }
    .ico-sm { width: 14px; height: 14px; display: block; flex: 0 0 auto; }
    .ico-md { width: 16px; height: 16px; display: block; flex: 0 0 auto; }
    .ico-lg { width: 20px; height: 20px; display: block; flex: 0 0 auto; }
    .btn-lg { padding: 9px 18px; font-size: 13px; border-radius: 10px; font-weight: 600; }
    .btn-ghost { border-color: transparent; background: transparent; color: var(--fg-muted); padding: 5px 8px; }
    .btn-ghost:hover:not(:disabled) { background: var(--bg-hover); color: var(--fg); }
    @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
    .spinning { animation: spin 0.72s linear infinite; }
    @keyframes pulseSoft { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.45; transform: scale(0.86); } }

    /* 添加账号引导提示条 */
    .guide-banner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 9px 18px;
      background: var(--accent-soft);
      border-bottom: 1px solid var(--border);
      font-size: 12px;
      color: var(--fg);
      flex: 0 0 auto;
    }
    .guide-text { display: flex; align-items: center; gap: 7px; min-width: 0; }
    .pulse-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--accent);
      flex: 0 0 auto;
    }

    /* 当前登录概览 + 搜索筛选条 */
    .subbar {
      display: flex;
      flex-direction: column;
      gap: 9px;
      padding: 11px 18px;
      background: var(--bg-subtle);
      border-bottom: 1px solid var(--border-soft);
      flex: 0 0 auto;
    }
    .live-strip {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 8px 12px;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: var(--bg-card);
      flex-wrap: wrap;
    }
    .live-strip-left { display: inline-flex; align-items: center; gap: 7px; min-width: 0; }
    .live-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--ok); flex: 0 0 auto; }
    .live-strip-right { display: inline-flex; align-items: center; gap: 10px; font-size: 11.5px; color: var(--fg-muted); }
    .live-stat { display: inline-flex; align-items: center; gap: 4px; }
    .live-stat strong { color: var(--fg); font-weight: 600; }

    .filter-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
    }
    .search-box {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex: 1 1 220px;
      max-width: 340px;
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 4px 9px;
      color: var(--fg-muted);
    }
    .search-box:focus-within { border-color: var(--accent); }
    .search-inp {
      appearance: none;
      border: 0;
      outline: 0;
      background: transparent;
      color: var(--fg);
      font: inherit;
      font-size: 12px;
      width: 100%;
    }
    .search-inp::placeholder { color: var(--fg-dim); }
    .filter-chips { display: inline-flex; align-items: center; gap: 5px; }
    .chip {
      appearance: none;
      border: 1px solid var(--border);
      background: var(--bg-card);
      color: var(--fg-muted);
      font: inherit;
      font-size: 11.5px;
      font-weight: 500;
      padding: 3px 10px;
      border-radius: 999px;
      cursor: pointer;
      transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease;
    }
    .chip:hover { color: var(--fg); background: var(--bg-hover); }
    .chip.active { background: var(--accent); border-color: var(--accent); color: #ffffff; }

    /* 主列表区域 */
    .body {
      flex: 1 1 auto;
      overflow-y: auto;
      padding: 14px 18px 20px;
      display: flex;
      flex-direction: column;
      gap: 11px;
      background: var(--bg-subtle);
    }

    .card {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 12px 14px;
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
    }
    .card.is-active {
      border-color: var(--accent);
      box-shadow: 0 0 0 1px var(--accent-soft);
    }
    .card-hd {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 10px;
      flex-wrap: wrap;
    }
    .card-id { display: inline-flex; align-items: center; gap: 7px; min-width: 0; flex: 1 1 auto; flex-wrap: wrap; }
    .ord { font-size: 11px; font-weight: 600; color: var(--fg-dim); min-width: 18px; }
    .email { font-size: 13.5px; font-weight: 600; color: var(--fg); word-break: break-all; }
    .label-chip {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 1px 7px;
      border-radius: 6px;
      font-size: 11px;
      border: 1px dashed var(--border);
      background: transparent;
      color: var(--fg-muted);
      cursor: pointer;
      font-family: inherit;
    }
    .label-chip.has-val { border-style: solid; background: var(--bg-chip); color: var(--fg); }
    .label-chip:hover { border-color: var(--accent); color: var(--accent); }

    .label-edit {
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }
    .label-inp {
      border: 1px solid var(--accent);
      background: var(--bg);
      color: var(--fg);
      font: inherit;
      font-size: 11.5px;
      padding: 2px 7px;
      border-radius: 6px;
      width: 136px;
      outline: none;
    }

    .card-ops { display: inline-flex; align-items: center; gap: 4px; flex: 0 0 auto; }
    .age { font-size: 11px; color: var(--fg-dim); margin-right: 4px; white-space: nowrap; }

    /* 套餐分图标徽章（与小弹窗统一） */
    .tier-badge {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      padding: 1px 6px;
      border-radius: 5px;
      font-size: 10.5px;
      font-weight: 700;
      letter-spacing: 0.02em;
      line-height: 1.45;
      flex: 0 0 auto;
    }
    .tier-ico { width: 10.5px; height: 10.5px; display: block; flex: 0 0 auto; }
    .tier-free { background: rgba(100, 116, 139, 0.14); color: #64748b; }
    :host([data-theme="dark"]) .tier-free { background: rgba(148, 163, 184, 0.18); color: #cbd5e1; }
    .tier-pro { background: rgba(37, 99, 235, 0.12); color: #2563eb; }
    :host([data-theme="dark"]) .tier-pro { background: rgba(59, 130, 246, 0.22); color: #60a5fa; }
    .tier-ultra5x { background: rgba(124, 58, 237, 0.13); color: #7c3aed; }
    :host([data-theme="dark"]) .tier-ultra5x { background: rgba(139, 92, 246, 0.24); color: #c4b5fd; }
    .tier-ultra20x { background: rgba(217, 119, 6, 0.16); color: #b45309; border: 1px solid rgba(217, 119, 6, 0.32); }
    :host([data-theme="dark"]) .tier-ultra20x { background: rgba(245, 158, 11, 0.22); color: #fcd34d; border: 1px solid rgba(251, 191, 36, 0.35); }
    .tier-team { background: rgba(13, 148, 136, 0.13); color: #0f766e; }
    :host([data-theme="dark"]) .tier-team { background: rgba(20, 184, 166, 0.22); color: #5eead4; }
    .tier-team_premium { background: rgba(79, 70, 229, 0.12); color: #4338ca; border: 1px solid rgba(79, 70, 229, 0.28); }
    :host([data-theme="dark"]) .tier-team_premium { background: rgba(99, 102, 241, 0.24); color: #c7d2fe; border: 1px solid rgba(129, 140, 248, 0.35); }

    /* 双共享池配额卡（复刻 agy-switch 直观双栏） */
    .pools-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 9px;
    }
    @media (max-width: 640px) {
      .pools-grid { grid-template-columns: 1fr; }
    }
    .pool-box {
      background: var(--bg-pool);
      border: 1px solid var(--border-soft);
      border-radius: 9px;
      padding: 8px 10px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .pool-box-hd {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 11.5px;
      font-weight: 600;
      color: var(--fg);
    }
    .pool-state { font-size: 10.5px; font-weight: 600; }
    .pool-state.ok { color: var(--ok); }
    .pool-state.warn { color: var(--warn); }
    .pool-state.low { color: var(--err); }
    .pool-state.idle { color: var(--fg-dim); }

    .q-row {
      display: grid;
      grid-template-columns: 42px 1fr 92px;
      align-items: center;
      gap: 8px;
      font-size: 11.5px;
    }
    .q-lbl { color: var(--fg-muted); white-space: nowrap; }
    .q-bar { height: 6px; border-radius: 999px; background: var(--bg-chip); overflow: hidden; }
    .q-fill { height: 100%; border-radius: 999px; background: linear-gradient(90deg, var(--accent), var(--accent-2)); transition: width 0.25s ease; }
    .q-fill.week { background: linear-gradient(90deg, var(--week-1), var(--week-2)); }
    .q-fill[data-lvl="warn"] { background: linear-gradient(90deg, #d97706, #f59e0b); }
    .q-fill[data-lvl="low"] { background: linear-gradient(90deg, #dc2626, #f87171); }
    .q-val { text-align: right; white-space: nowrap; font-weight: 500; color: var(--fg); }
    .q-val.low { color: var(--err); font-weight: 600; }
    .q-val.warn { color: var(--warn); font-weight: 600; }
    .q-val.dim { color: var(--fg-dim); font-weight: 400; }
    .pool-note { font-size: 10.5px; line-height: 1.38; color: var(--fg-muted); }

    /* 行内二次确认条 */
    .confirm-bar {
      margin-top: 9px;
      padding: 8px 10px;
      border-radius: 8px;
      border: 1px dashed var(--border);
      background: var(--bg-subtle);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      font-size: 12px;
    }
    .confirm-bar.warn { border-color: rgba(217, 119, 6, 0.45); color: var(--warn); }
    .confirm-bar.danger { border-color: rgba(220, 38, 38, 0.45); color: var(--err); }
    .confirm-btns { display: inline-flex; gap: 6px; flex: 0 0 auto; }

    .empty {
      padding: 42px 20px;
      text-align: center;
      color: var(--fg-muted);
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 10px;
    }

    /* 底栏 */
    .ft {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 9px 18px;
      border-top: 1px solid var(--border);
      background: var(--bg-card);
      font-size: 11.5px;
      color: var(--fg-muted);
      flex: 0 0 auto;
    }
    .ft-tag {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      color: var(--fg-dim);
      font-size: 11px;
      white-space: nowrap;
    }

    .pill-btn {
      appearance: none;
      border: 0;
      cursor: pointer;
      font: inherit;
      font-size: 11px;
      font-weight: 600;
      padding: 1px 8px;
      border-radius: 999px;
      background: rgba(217, 119, 6, 0.14);
      color: var(--warn);
      transition: filter 0.14s ease;
    }
    .pill-btn:hover { filter: brightness(0.94); }

    /* ── 抽屉内嵌图形化「添加账号」视图 ── */
    .add-view {
      flex: 1 1 auto;
      overflow-y: auto;
      padding: 18px 20px 24px;
      display: flex;
      flex-direction: column;
      gap: 14px;
      background: var(--bg-subtle);
    }
    .mode-tabs {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 5px;
    }
    .mode-tab {
      appearance: none;
      border: 1px solid transparent;
      background: transparent;
      color: var(--fg-muted);
      font: inherit;
      border-radius: 9px;
      padding: 10px 12px;
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: 10px;
      text-align: left;
      transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease, box-shadow 0.15s ease;
    }
    .mode-tab:hover:not(.active) { background: var(--bg-hover); color: var(--fg); }
    .mode-tab.active {
      background: var(--accent-soft);
      border-color: rgba(37, 99, 235, 0.28);
      color: var(--accent);
    }
    .mode-tab-ico {
      width: 32px;
      height: 32px;
      border-radius: 9px;
      background: var(--bg-chip);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex: 0 0 auto;
    }
    .mode-tab.active .mode-tab-ico {
      background: var(--accent);
      color: #ffffff;
    }
    .mode-tab-meta { display: flex; flex-direction: column; min-width: 0; }
    .mode-tab-title { font-size: 13px; font-weight: 600; color: var(--fg); }
    .mode-tab.active .mode-tab-title { color: var(--accent); }
    .mode-tab-sub { font-size: 11px; color: var(--fg-muted); margin-top: 1px; }

    .add-card {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 20px;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    .add-hero {
      display: flex;
      align-items: flex-start;
      gap: 13px;
    }
    .add-hero-badge {
      width: 42px;
      height: 42px;
      border-radius: 12px;
      background: var(--accent-soft);
      color: var(--accent);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex: 0 0 auto;
    }
    .add-hero-title { font-size: 14.5px; font-weight: 700; color: var(--fg); line-height: 1.35; }
    .add-hero-desc { font-size: 12px; color: var(--fg-muted); margin-top: 4px; line-height: 1.55; }

    .steps-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 10px;
    }
    @media (max-width: 600px) {
      .steps-grid { grid-template-columns: 1fr; }
    }
    .step-tile {
      background: var(--bg-pool);
      border: 1px solid var(--border-soft);
      border-radius: 10px;
      padding: 11px 12px;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .step-tile.active {
      border-color: rgba(37, 99, 235, 0.45);
      background: var(--accent-soft);
    }
    .step-tile.done {
      border-color: rgba(22, 163, 74, 0.35);
      background: rgba(22, 163, 74, 0.06);
    }
    .step-num {
      font-size: 10.5px;
      font-weight: 700;
      color: var(--accent);
      letter-spacing: 0.04em;
    }
    .step-tile.done .step-num { color: var(--ok); }
    .step-title { font-size: 12.5px; font-weight: 600; color: var(--fg); }
    .step-desc { font-size: 11px; color: var(--fg-muted); line-height: 1.45; }

    .auth-live-box {
      border: 1px solid rgba(37, 99, 235, 0.32);
      background: var(--accent-soft);
      border-radius: 12px;
      padding: 14px 16px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .auth-live-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .auth-live-left {
      display: inline-flex;
      align-items: center;
      gap: 9px;
      min-width: 0;
    }
    .auth-spinner {
      width: 18px;
      height: 18px;
      border-radius: 50%;
      border: 2.2px solid rgba(37, 99, 235, 0.25);
      border-top-color: var(--accent);
      animation: spin 0.78s linear infinite;
      flex: 0 0 auto;
    }
    .auth-live-msg { font-size: 13px; font-weight: 600; color: var(--fg); }
    .auth-timer {
      font-size: 11.5px;
      color: var(--fg-muted);
      background: var(--bg-card);
      border: 1px solid var(--border);
      padding: 2px 8px;
      border-radius: 999px;
      flex: 0 0 auto;
    }
    .url-fallback {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 11px 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .url-fallback-lbl { font-size: 11.5px; color: var(--fg-muted); }
    .url-code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 11px;
      color: var(--fg);
      background: var(--bg-pool);
      border: 1px solid var(--border-soft);
      border-radius: 7px;
      padding: 7px 9px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .add-actions { display: flex; align-items: center; gap: 9px; flex-wrap: wrap; }

    .result-box {
      border-radius: 12px;
      padding: 14px 16px;
      display: flex;
      align-items: flex-start;
      gap: 11px;
      border: 1px solid var(--border);
    }
    .result-box.ok {
      border-color: rgba(22, 163, 74, 0.34);
      background: rgba(22, 163, 74, 0.08);
      color: var(--ok);
    }
    .result-box.err {
      border-color: rgba(220, 38, 38, 0.34);
      background: rgba(220, 38, 38, 0.07);
      color: var(--err);
    }
    .result-box.warn {
      border-color: rgba(217, 119, 6, 0.34);
      background: rgba(217, 119, 6, 0.08);
      color: var(--warn);
    }
    .result-body { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
    .result-title { font-size: 13px; font-weight: 700; color: var(--fg); }
    .result-desc { font-size: 12px; color: var(--fg-muted); word-break: break-word; }

    .field-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 6px;
    }
    .field-lbl { font-size: 12px; font-weight: 600; color: var(--fg); }
    .token-inp {
      width: 100%;
      border: 1px solid var(--border);
      background: var(--bg-pool);
      color: var(--fg);
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 12px;
      padding: 10px 12px;
      border-radius: 9px;
      outline: none;
      transition: border-color 0.14s ease, box-shadow 0.14s ease;
    }
    .token-inp:focus {
      border-color: var(--accent);
      box-shadow: 0 0 0 3px var(--accent-soft);
    }
    .field-hint { font-size: 11.5px; color: var(--fg-muted); margin-top: 6px; }
    .hot-reload-toggle {
      appearance: none;
      border: 1px solid var(--border);
      background: var(--bg-card);
      color: var(--fg-muted);
      font: inherit;
      font-size: 11px;
      font-weight: 500;
      border-radius: 999px;
      padding: 4px 10px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      white-space: nowrap;
      transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
    }
    .hot-reload-toggle:hover { background: var(--bg-hover); color: var(--fg); }
    .hot-reload-toggle[aria-pressed="true"] {
      background: var(--warn-soft, rgba(245, 158, 11, 0.14));
      border-color: var(--warn, #d97706);
      color: var(--warn, #b45309);
      font-weight: 600;
    }
    .hot-reload-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: currentColor;
      opacity: 0.55;
    }
    .hot-reload-toggle[aria-pressed="true"] .hot-reload-dot { opacity: 1; }
    .code-submit-row {
      display: flex;
      gap: 8px;
      align-items: center;
      margin-top: 8px;
    }
    .code-submit-row .token-inp { flex: 1 1 auto; min-width: 0; }
    .code-submit-row .btn { flex: 0 0 auto; white-space: nowrap; }

    .privacy-note {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 10px 14px;
      border-radius: 10px;
      background: var(--bg-card);
      border: 1px solid var(--border-soft);
      font-size: 11.5px;
      color: var(--fg-muted);
    }
  `;

  window.__agyQuotaDrawerFactory = function createDrawerModule(deps) {
    const {
      callDaemon,
      getHostState,
      applyUpdatedAccounts,
      detectLightTheme,
      createTierBadge,
      formatEta,
      formatRelativeAge,
      levelFromFraction,
      resolveDisplayPool,
      mergePoolForDisplay,
      refreshAccounts,
      switchAccount,
      syncCurrentAccount,
      reloadCachedAccounts,
    } = deps;

    const HOT_RELOAD_EXP_KEY = 'agyQuotaPill.hotReloadExp';
    function readHotReloadPref() {
      try { return window.localStorage?.getItem(HOT_RELOAD_EXP_KEY) === '1'; } catch { return false; }
    }
    function writeHotReloadPref(on) {
      try { window.localStorage?.setItem(HOT_RELOAD_EXP_KEY, on ? '1' : '0'); } catch {}
    }

    const ui = {
      open: false,
      view: 'list', // 'list' | 'add'
      addTab: 'oauth', // 'oauth' | 'token'
      search: '',
      tierFilter: 'all',
      hotReloadExp: readHotReloadPref(),
      editingLabelId: '',
      editingLabelVal: '',
      confirmAction: null, // { type: 'switch'|'delete', accountId }
      busyActionId: '',
      toast: '',
      oauth: {
        state: 'idle', // idle | starting | waiting_code | waiting_browser | verifying | success | error | cancelled
        message: '',
        authUrl: '',
        email: '',
        error: '',
        startedAt: 0,
        copied: false,
      },
      tokenForm: {
        visible: false,
        submitting: false,
        state: 'idle', // idle | success | error
        email: '',
        error: '',
      },
    };

    let destroyed = false;
    let navHost = null;
    let navShadow = null;
    let navBtn = null;
    let drawerHost = null;
    let drawerShadow = null;
    let dRefs = null;
    let oauthPollTimer = null;
    let oauthTickTimer = null;
    let copyResetTimer = null;
    let toastTimer = null;
    let lastOAuthRenderKey = '';

    function formatElapsed(startedAt) {
      if (!startedAt) return '00:00';
      const sec = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
      const m = String(Math.floor(sec / 60)).padStart(2, '0');
      const s = String(sec % 60).padStart(2, '0');
      return `${m}:${s}`;
    }

    function setToast(msg, durationMs = 3600) {
      ui.toast = String(msg || '');
      if (toastTimer) {
        clearTimeout(toastTimer);
        toastTimer = null;
      }
      renderDrawer();
      if (ui.toast && durationMs > 0) {
        toastTimer = setTimeout(() => {
          toastTimer = null;
          if (!destroyed && ui.toast === msg) {
            ui.toast = '';
            renderDrawer();
          }
        }, durationMs);
      }
    }

    function stopOAuthPolling() {
      if (oauthPollTimer) {
        clearInterval(oauthPollTimer);
        oauthPollTimer = null;
      }
      if (oauthTickTimer) {
        clearInterval(oauthTickTimer);
        oauthTickTimer = null;
      }
    }

    function isOAuthRunning() {
      return ui.oauth.state === 'starting' || ui.oauth.state === 'waiting_code' || ui.oauth.state === 'waiting_browser' || ui.oauth.state === 'verifying';
    }

    function resetOAuthUi() {
      ui.oauth = {
        state: 'idle',
        message: '',
        authUrl: '',
        email: '',
        error: '',
        startedAt: 0,
        copied: false,
      };
      lastOAuthRenderKey = '';
    }

    function applyOAuthStatus(data) {
      if (!data || typeof data !== 'object') return;
      const st = String(data.state || 'idle');
      ui.oauth.state = st;
      ui.oauth.message = String(data.message || '');
      if (data.authUrl) ui.oauth.authUrl = String(data.authUrl);
      ui.oauth.email = String(data.email || '');
      ui.oauth.error = String(data.error || '');
      if (data.startedAt) ui.oauth.startedAt = Number(data.startedAt) || ui.oauth.startedAt;

      if (st === 'success') {
        stopOAuthPolling();
        if (dRefs?.oauthCodeInp) dRefs.oauthCodeInp.value = '';
        if (Array.isArray(data.accounts)) applyUpdatedAccounts(data.accounts);
        else void reloadCachedAccounts();
        setToast(ui.oauth.message || `账号添加成功：${ui.oauth.email || '新账号'}`, 5000);
      } else if (st === 'error' || st === 'cancelled' || st === 'idle') {
        stopOAuthPolling();
      }
      renderDrawer();
    }

    async function doSubmitAuthCode() {
      if (!dRefs?.oauthCodeInp) return;
      if (ui.oauth.state !== 'waiting_code' && ui.oauth.state !== 'waiting_browser') return;
      const code = String(dRefs.oauthCodeInp.value || '').trim();
      if (!code) {
        setToast('请先粘贴浏览器显示的授权码或完整回调链接', 4000);
        try { dRefs.oauthCodeInp.focus(); } catch {}
        return;
      }
      ui.oauth.state = 'verifying';
      ui.oauth.message = '正在通过官方 agy CLI 验证授权码并入库...';
      ui.oauth.error = '';
      lastOAuthRenderKey = '';
      renderDrawer();
      try {
        const data = await callDaemon('accounts:add:code', { code }, 60000);
        if (destroyed) return;
        applyOAuthStatus(data);
      } catch (err) {
        if (destroyed) return;
        ui.oauth.state = 'error';
        ui.oauth.error = String(err?.message || '提交授权码失败');
        ui.oauth.message = ui.oauth.error;
        lastOAuthRenderKey = '';
        renderDrawer();
      }
    }

    function startOAuthPolling() {
      stopOAuthPolling();
      oauthPollTimer = setInterval(async () => {
        if (destroyed || !isOAuthRunning()) {
          stopOAuthPolling();
          return;
        }
        try {
          const data = await callDaemon('accounts:add:status', {}, 6000);
          if (destroyed) return;
          applyOAuthStatus(data);
        } catch {}
      }, 900);
      oauthTickTimer = setInterval(() => {
        if (destroyed || !isOAuthRunning()) {
          stopOAuthPolling();
          return;
        }
        if (dRefs?.oauthTimerEl) {
          dRefs.oauthTimerEl.textContent = formatElapsed(ui.oauth.startedAt);
        }
      }, 1000);
    }

    async function doStartOAuth() {
      if (isOAuthRunning()) return;
      if (dRefs?.oauthCodeInp) dRefs.oauthCodeInp.value = '';
      ui.oauth = {
        state: 'starting',
        message: '正在通过官方 agy CLI 生成隔离授权链接...',
        authUrl: '',
        email: '',
        error: '',
        startedAt: Date.now(),
        copied: false,
      };
      lastOAuthRenderKey = '';
      renderDrawer();
      try {
        const data = await callDaemon('accounts:add:start', {}, 20000);
        if (destroyed) return;
        applyOAuthStatus(data);
        if (isOAuthRunning()) startOAuthPolling();
      } catch (err) {
        if (destroyed) return;
        stopOAuthPolling();
        ui.oauth.state = 'error';
        ui.oauth.error = String(err?.message || '无法启动 Google OAuth 授权服务');
        ui.oauth.message = ui.oauth.error;
        renderDrawer();
      }
    }

    async function doCancelOAuth(silent = false) {
      const wasRunning = isOAuthRunning();
      stopOAuthPolling();
      if (wasRunning) {
        try {
          await callDaemon('accounts:add:cancel', {}, 5000);
        } catch {}
      }
      if (destroyed) return;
      if (silent) {
        resetOAuthUi();
      } else {
        ui.oauth.state = 'cancelled';
        ui.oauth.message = '已取消本次 Google 授权';
        ui.oauth.error = '';
      }
      lastOAuthRenderKey = '';
      renderDrawer();
    }

    async function doReopenAuthUrl() {
      if (!ui.oauth.authUrl) return;
      try {
        await callDaemon('accounts:add:openUrl', { url: ui.oauth.authUrl }, 5000);
        setToast('已重新在系统浏览器中打开授权页面');
      } catch (err) {
        setToast(String(err?.message || '无法打开浏览器，请点击复制链接手动访问'), 4500);
      }
    }

    async function doCopyAuthUrl() {
      if (!ui.oauth.authUrl) return;
      let ok = false;
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(ui.oauth.authUrl);
          ok = true;
        }
      } catch {}
      if (!ok) {
        try {
          const ta = document.createElement('textarea');
          ta.value = ui.oauth.authUrl;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          ok = document.execCommand('copy');
          ta.remove();
        } catch {}
      }
      if (ok) {
        ui.oauth.copied = true;
        lastOAuthRenderKey = '';
        renderDrawer();
        if (copyResetTimer) clearTimeout(copyResetTimer);
        copyResetTimer = setTimeout(() => {
          copyResetTimer = null;
          if (!destroyed && ui.oauth.copied) {
            ui.oauth.copied = false;
            lastOAuthRenderKey = '';
            renderDrawer();
          }
        }, 2200);
      } else {
        setToast('复制失败，请手动选中上方链接复制');
      }
    }

    async function doSubmitToken() {
      if (ui.tokenForm.submitting || !dRefs?.tokenInp) return;
      const val = String(dRefs.tokenInp.value || '').trim();
      if (!val || val.length < 16) {
        ui.tokenForm.state = 'error';
        ui.tokenForm.error = '请粘贴完整的 Google Refresh Token（通常以 1// 开头）';
        renderTokenResult();
        return;
      }
      if (/[\r\n]/.test(val)) {
        ui.tokenForm.state = 'error';
        ui.tokenForm.error = 'Refresh Token 不能包含换行符，请检查粘贴内容';
        renderTokenResult();
        return;
      }
      ui.tokenForm.submitting = true;
      ui.tokenForm.state = 'idle';
      ui.tokenForm.email = '';
      ui.tokenForm.error = '';
      renderTokenControls();
      renderTokenResult();
      try {
        const res = await callDaemon('accounts:add:token', { refreshToken: val }, 50000);
        if (destroyed) return;
        if (res?.state === 'success') {
          dRefs.tokenInp.value = '';
          ui.tokenForm.state = 'success';
          ui.tokenForm.email = String(res.email || '');
          ui.tokenForm.error = '';
          if (Array.isArray(res.accounts)) applyUpdatedAccounts(res.accounts);
          else void reloadCachedAccounts();
          setToast(`账号导入成功：${ui.tokenForm.email || '新账号'}`, 4500);
        } else {
          ui.tokenForm.state = 'error';
          ui.tokenForm.error = String(res?.error || res?.message || '验证 Refresh Token 失败，请检查凭据和网络后重试');
        }
      } catch (err) {
        if (destroyed) return;
        ui.tokenForm.state = 'error';
        ui.tokenForm.error = String(err?.message || '导入 Refresh Token 失败');
      } finally {
        ui.tokenForm.submitting = false;
        renderTokenControls();
        renderTokenResult();
      }
    }

    function enterAddView(tab = 'oauth') {
      ui.view = 'add';
      ui.addTab = tab === 'token' ? 'token' : 'oauth';
      ui.confirmAction = null;
      ui.editingLabelId = '';
      lastOAuthRenderKey = '';
      renderDrawer();
    }

    function backToListView() {
      if (isOAuthRunning()) {
        void doCancelOAuth(true);
      }
      ui.view = 'list';
      ui.tokenForm.state = 'idle';
      ui.tokenForm.error = '';
      if (dRefs?.tokenInp) dRefs.tokenInp.value = '';
      renderDrawer();
      void reloadCachedAccounts();
    }

    async function doSaveLabel(acc) {
      if (ui.busyActionId) return;
      ui.busyActionId = acc.id;
      renderDrawer();
      try {
        const res = await callDaemon('accounts:label', {
          accountId: acc.id,
          customLabel: ui.editingLabelVal,
        }, 8000);
        if (destroyed) return;
        ui.editingLabelId = '';
        ui.editingLabelVal = '';
        if (Array.isArray(res?.accounts)) applyUpdatedAccounts(res.accounts);
        setToast('备注已保存');
      } catch (err) {
        if (destroyed) return;
        setToast(String(err?.message || '保存备注失败'), 4500);
      } finally {
        ui.busyActionId = '';
        renderDrawer();
      }
    }

    async function doDeleteAccount(acc) {
      if (ui.busyActionId) return;
      ui.busyActionId = acc.id;
      ui.confirmAction = null;
      renderDrawer();
      try {
        const res = await callDaemon('accounts:delete', { accountId: acc.id }, 8000);
        if (destroyed) return;
        if (Array.isArray(res?.accounts)) applyUpdatedAccounts(res.accounts);
        if (res?.removed?.vaultWarning) {
          setToast(res.removed.vaultWarning, 12000);
        } else {
          setToast(`已移除账号 ${acc.email}（并已清理系统凭据）`);
        }
      } catch (err) {
        if (destroyed) return;
        setToast(String(err?.message || '删除账号失败'), 4500);
      } finally {
        ui.busyActionId = '';
        renderDrawer();
      }
    }

    async function doMoveAccount(index, delta) {
      const accounts = getHostState().accounts || [];
      const target = index + delta;
      if (ui.busyActionId || target < 0 || target >= accounts.length) return;
      const orderedIds = accounts.map((a) => a.id);
      const [moved] = orderedIds.splice(index, 1);
      orderedIds.splice(target, 0, moved);
      ui.busyActionId = moved;
      renderDrawer();
      try {
        const res = await callDaemon('accounts:reorder', { orderedIds }, 8000);
        if (destroyed) return;
        if (Array.isArray(res?.accounts)) applyUpdatedAccounts(res.accounts);
        setToast('账号顺序已更新');
      } catch (err) {
        if (destroyed) return;
        setToast(String(err?.message || '调整排序失败'), 4500);
      } finally {
        ui.busyActionId = '';
        renderDrawer();
      }
    }

    async function doSyncLiveIntoStore() {
      if (ui.busyActionId || typeof syncCurrentAccount !== 'function') return;
      ui.busyActionId = '__sync_live__';
      setToast('正在从本机凭据同步当前登录账号...', 6000);
      try {
        const res = await syncCurrentAccount();
        if (destroyed) return;
        if (res?.action === 'imported') {
          setToast(`已自动同步入库：${res.email || '当前账号'}`, 4000);
        } else if (res?.action === 'updated_token' || res?.action === 'updated_quota') {
          setToast(`已更新本地凭据与额度：${res.email || '当前账号'}`, 4000);
        } else {
          setToast('当前账号信息已是最新，或未在系统凭据中找到匹配登录态', 4500);
        }
      } catch (err) {
        if (!destroyed) setToast(String(err?.message || '同步当前账号失败'), 5000);
      } finally {
        ui.busyActionId = '';
        renderDrawer();
      }
    }

    async function doSwitchFromDrawer(acc, extraOpts = {}) {
      if (ui.busyActionId) return;
      const hotReload = Boolean(ui.hotReloadExp);
      ui.busyActionId = acc.id;
      ui.confirmAction = null;
      setToast(
        hotReload
          ? `正在校验并热切至 ${acc.email}（实验：不关窗）...`
          : `正在同步当前账号并切换至 ${acc.email}...`,
        30000
      );
      try {
        const res = await switchAccount(acc, {
          hotReload,
          confirmMultiWindow: Boolean(extraOpts?.confirmMultiWindow),
          onHotReloadResult: (outcome) => {
            if (!destroyed && outcome?.message) {
              setToast(outcome.message, outcome.ok ? 10000 : 14000);
            }
          },
        });
        if (!destroyed) {
          if (res?.needsMultiWindowConfirm) {
            ui.confirmAction = { type: 'switch_multi', accountId: acc.id, windowCount: Number(res.windowCount || 2) };
            setToast(res.message || '检测到多个窗口，请确认是否关闭全部窗口后切换', 14000);
            return;
          }
          setToast(
            res?.hotReload
              ? `已写入 ${acc.email} 凭据，正在热重启后台服务并等待回执...`
              : `已写入 ${acc.email} 凭据，正在自动重启 Antigravity...`,
            res?.hotReload ? 22000 : 12000
          );
        }
      } catch (err) {
        if (!destroyed) {
          setToast(`切换失败：${String(err?.message || '未知错误')}`, 8000);
        }
      } finally {
        ui.busyActionId = '';
        renderDrawer();
      }
    }

    function syncTheme() {
      const t = detectLightTheme() ? 'light' : 'dark';
      if (navHost) navHost.setAttribute('data-theme', t);
      if (drawerHost) drawerHost.setAttribute('data-theme', t);
    }

    // ── 左上角搜索按钮旁快捷入口 ──
    function buildNavDom() {
      navHost = el('div', {
        [NAV_ATTR]: '1',
        'data-no-drag': '',
        style: 'app-region: no-drag; -webkit-app-region: no-drag;',
        'data-ag-no-i18n': '',
        translate: 'no',
        'data-no-translate': 'true',
        'data-agy-no-translate': 'true',
      });
      navShadow = navHost.attachShadow({ mode: 'open' });
      navShadow.appendChild(el('style', { text: NAV_CSS }));
      navBtn = el('button', {
        type: 'button',
        cls: 'nav-btn',
        'aria-label': '账号管理',
        'aria-pressed': 'false',
      }, [icoAccounts()]);
      const navTip = el('div', { cls: 'nav-tip', role: 'tooltip', text: '账号管理' });
      navBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        toggle();
      });
      navShadow.appendChild(navBtn);
      navShadow.appendChild(navTip);
    }

    function ensureNavMounted() {
      if (destroyed) return false;
      const searchBtn = document.querySelector('[data-testid="sidebar-search-button"]');
      if (!searchBtn || !searchBtn.isConnected || !searchBtn.parentElement) return false;
      if (!navHost) buildNavDom();
      document.querySelectorAll(`[${NAV_ATTR}="1"]`).forEach((n) => {
        if (n !== navHost) n.remove();
      });
      if (navHost.previousElementSibling !== searchBtn || navHost.parentElement !== searchBtn.parentElement) {
        searchBtn.insertAdjacentElement('afterend', navHost);
      }
      syncTheme();
      return true;
    }

    // ── 右侧大抽屉 DOM ──
    function buildDrawerDom() {
      drawerHost = el('div', {
        [DRAWER_ATTR]: '1',
        'data-ag-no-i18n': '',
        translate: 'no',
        'data-no-translate': 'true',
        'data-agy-no-translate': 'true',
        'data-open': 'false',
      });
      drawerShadow = drawerHost.attachShadow({ mode: 'open' });
      drawerShadow.appendChild(el('style', { text: DRAWER_CSS }));

      const scrim = el('div', { cls: 'scrim' });
      scrim.addEventListener('click', () => close());

      const btnBack = el('button', { type: 'button', cls: 'btn btn-ghost', hidden: true }, [icoBack(), el('span', { text: '返回列表' })]);
      const hdTitle = el('span', { cls: 'hd-title', text: 'AGY 账号管理' });
      const countPill = el('span', { cls: 'pill mono', text: '0 个账号' });
      const kernelPill = el('span', { cls: 'pill', text: 'agy 隔离引擎' });
      const addModePill = el('span', { cls: 'pill pill-live', hidden: true, text: '无黑窗原生授权' });
      const btnAdd = el('button', { type: 'button', cls: 'btn btn-primary' }, [icoPlus(), el('span', { text: '添加账号' })]);
      const icoRefAll = icoRefresh();
      const btnRefAll = el('button', { type: 'button', cls: 'btn', title: '手动联网刷新全部账号并识别 Ultra 5x/20x' }, [icoRefAll, el('span', { text: '刷新全部' })]);
      const btnClose = el('button', { type: 'button', cls: 'btn-ico', title: '关闭 (Esc)', 'aria-label': '关闭' }, [icoClose()]);

      btnBack.addEventListener('click', () => backToListView());
      btnAdd.addEventListener('click', () => enterAddView('oauth'));
      btnRefAll.addEventListener('click', () => void refreshAccounts(''));
      btnClose.addEventListener('click', () => close());

      const hd = el('header', { cls: 'hd' }, [
        el('div', { cls: 'hd-left' }, [
          btnBack,
          hdTitle,
          countPill,
          kernelPill,
          addModePill,
        ]),
        el('div', { cls: 'hd-actions' }, [btnAdd, btnRefAll, btnClose]),
      ]);

      const liveStrip = el('div', { cls: 'live-strip' });
      const searchInp = el('input', {
        type: 'search',
        cls: 'search-inp',
        placeholder: '按邮箱或备注搜索...',
        'aria-label': '按邮箱或备注搜索',
      });
      searchInp.addEventListener('input', () => {
        ui.search = searchInp.value;
        renderCards();
      });

      const filterDefs = [
        ['all', '全部'],
        ['ultra', 'Ultra'],
        ['pro', 'Pro'],
        ['team', 'Team'],
        ['free', 'Free'],
      ];
      const filterChips = new Map();
      const chipsWrap = el('div', { cls: 'filter-chips' });
      for (const [key, label] of filterDefs) {
        const cBtn = el('button', { type: 'button', cls: `chip${key === 'all' ? ' active' : ''}`, text: label });
        cBtn.addEventListener('click', () => {
          ui.tierFilter = key;
          for (const [k, node] of filterChips.entries()) node.classList.toggle('active', k === key);
          renderCards();
        });
        filterChips.set(key, cBtn);
        chipsWrap.appendChild(cBtn);
      }

      const btnHotReload = el('button', {
        type: 'button',
        cls: 'hot-reload-toggle',
        'aria-pressed': String(ui.hotReloadExp),
        title: '实验功能：切换时仅重启 Antigravity 直属 language_server.exe 子进程，不关闭主窗口。默认关闭；如热切后账号未变化，请关闭此项使用完整重启。',
      }, [
        el('span', { cls: 'hot-reload-dot' }),
        el('span', { text: '实验：免关窗热切' }),
      ]);
      btnHotReload.addEventListener('click', () => {
        ui.hotReloadExp = !ui.hotReloadExp;
        writeHotReloadPref(ui.hotReloadExp);
        btnHotReload.setAttribute('aria-pressed', String(ui.hotReloadExp));
        setToast(
          ui.hotReloadExp
            ? '已开启实验性「免关窗热切」：切号仅重启 language_server.exe，不关闭窗口'
            : '已切回稳健模式：切号将自动重启 Antigravity 窗口',
          3800
        );
      });

      const subbar = el('div', { cls: 'subbar' }, [
        liveStrip,
        el('div', { cls: 'filter-row' }, [
          el('div', { cls: 'search-box' }, [icoSearch(), searchInp]),
          chipsWrap,
          btnHotReload,
        ]),
      ]);

      const body = el('div', { cls: 'body' });

      // ── 内嵌图形化「添加账号」页面 DOM ──
      const tabOAuth = el('button', { type: 'button', cls: 'mode-tab active' }, [
        el('span', { cls: 'mode-tab-ico' }, [icoGlobe('ico-md')]),
        el('span', { cls: 'mode-tab-meta' }, [
          el('span', { cls: 'mode-tab-title', text: '官方 agy 授权登录' }),
          el('span', { cls: 'mode-tab-sub', text: '推荐 · 隔离零污染，切号不掉登录' }),
        ]),
      ]);
      const tabToken = el('button', { type: 'button', cls: 'mode-tab' }, [
        el('span', { cls: 'mode-tab-ico' }, [icoKey('ico-md')]),
        el('span', { cls: 'mode-tab-meta' }, [
          el('span', { cls: 'mode-tab-title', text: '手动导入 Refresh Token' }),
          el('span', { cls: 'mode-tab-sub', text: '自动识别新旧通道 · 官方 agy 验证' }),
        ]),
      ]);
      tabOAuth.addEventListener('click', () => {
        ui.addTab = 'oauth';
        lastOAuthRenderKey = '';
        renderDrawer();
      });
      tabToken.addEventListener('click', () => {
        ui.addTab = 'token';
        renderDrawer();
      });

      const oauthPanel = el('section', { cls: 'add-card' });

      // 持久授权码输入区（避免轮询重绘时丢失输入内容或焦点）
      const oauthCodeInp = el('input', {
        type: 'text',
        cls: 'token-inp',
        autocomplete: 'off',
        spellcheck: 'false',
        placeholder: '粘贴浏览器显示的授权码（或完整回调网址 https://antigravity.google/oauth-callback?...）',
        'aria-label': 'Google 授权码',
      });
      const btnCodeSubmit = el('button', { type: 'button', cls: 'btn btn-primary btn-lg', text: '提交授权码并入库' });
      oauthCodeInp.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          void doSubmitAuthCode();
        }
      });
      btnCodeSubmit.addEventListener('click', () => void doSubmitAuthCode());
      const oauthCodeBox = el('section', { cls: 'add-card', hidden: true }, [
        el('div', { cls: 'field-lbl', text: 'STEP 03 · 粘贴授权码完成绑定' }),
        el('div', { cls: 'code-submit-row' }, [oauthCodeInp, btnCodeSubmit]),
        el('div', { cls: 'field-hint', text: '在浏览器完成 Google 登录并点击同意后，复制页面显示的授权码（或整条回调 URL）粘到这里回车即可。' }),
      ]);

      // 持久 Token 表单（防止后台轮询刷新时丢失输入框焦点与内容）
      const tokenToggleBtn = el('button', { type: 'button', cls: 'btn btn-xs' }, [icoEye(false), el('span', { text: '显示凭据' })]);
      const tokenInp = el('input', {
        type: 'password',
        cls: 'token-inp',
        autocomplete: 'off',
        spellcheck: 'false',
        placeholder: '粘贴 Google Refresh Token（通常以 1// 开头）...',
        'aria-label': 'Google Refresh Token',
      });
      tokenToggleBtn.addEventListener('click', () => {
        ui.tokenForm.visible = !ui.tokenForm.visible;
        renderTokenControls();
      });
      tokenInp.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          void doSubmitToken();
        }
      });

      const btnTokenSubmit = el('button', { type: 'button', cls: 'btn btn-primary btn-lg', text: '验证并导入账号' });
      const btnTokenClear = el('button', { type: 'button', cls: 'btn btn-lg', text: '清空' });
      btnTokenSubmit.addEventListener('click', () => void doSubmitToken());
      btnTokenClear.addEventListener('click', () => {
        tokenInp.value = '';
        ui.tokenForm.state = 'idle';
        ui.tokenForm.error = '';
        ui.tokenForm.email = '';
        renderTokenResult();
        tokenInp.focus();
      });
      const tokenResultSlot = el('div');

      const tokenPanel = el('section', { cls: 'add-card', hidden: true }, [
        el('div', { cls: 'add-hero' }, [
          el('span', { cls: 'add-hero-badge' }, [icoKey('ico-lg')]),
          el('div', {}, [
            el('div', { cls: 'add-hero-title', text: '通过 Google Refresh Token 导入账号' }),
            el('div', { cls: 'add-hero-desc', text: '适合已有刷新凭据的场景。提交后经官方隔离 agy CLI 验证并将令牌存入系统凭据管理器，不记录明文日志。' }),
          ]),
        ]),
        el('div', {}, [
          el('div', { cls: 'field-head' }, [
            el('label', { cls: 'field-lbl', text: 'Google Refresh Token' }),
            tokenToggleBtn,
          ]),
          tokenInp,
          el('div', { cls: 'field-hint', text: '支持直接 Ctrl+V 粘贴；回车即可开始验证，全程无命令行弹窗。' }),
        ]),
        tokenResultSlot,
        el('div', { cls: 'add-actions' }, [btnTokenSubmit, btnTokenClear]),
      ]);

      const privacyNote = el('div', { cls: 'privacy-note' }, [
        icoShield(),
        el('span', { text: '展示信息保存在本机 ~/.antigravity_tools，敏感令牌加密存放在 Windows 凭据管理器，不依赖 agy-switch。' }),
      ]);

      const addView = el('div', { cls: 'add-view', hidden: true }, [
        el('div', { cls: 'mode-tabs' }, [tabOAuth, tabToken]),
        oauthPanel,
        oauthCodeBox,
        tokenPanel,
        privacyNote,
      ]);

      const ftMsg = el('span', { text: '本地缓存零风控 · 仅点击刷新才联网查询' });
      const ftTag = el('span', { cls: 'ft-tag' }, [icoShield(), el('span', { text: '图形化无黑窗模式' })]);
      const ft = el('footer', { cls: 'ft' }, [ftMsg, ftTag]);

      const panel = el('aside', { cls: 'panel', role: 'dialog', 'aria-label': 'AGY 账号管理' }, [
        hd,
        subbar,
        body,
        addView,
        ft,
      ]);

      drawerShadow.appendChild(scrim);
      drawerShadow.appendChild(panel);
      document.body.appendChild(drawerHost);

      dRefs = {
        btnBack,
        hdTitle,
        countPill,
        kernelPill,
        addModePill,
        btnAdd,
        btnRefAll,
        icoRefAll,
        subbar,
        liveStrip,
        searchInp,
        body,
        addView,
        tabOAuth,
        tabToken,
        oauthPanel,
        oauthCodeBox,
        oauthCodeInp,
        btnCodeSubmit,
        btnHotReload,
        oauthTimerEl: null,
        tokenPanel,
        tokenInp,
        tokenToggleBtn,
        btnTokenSubmit,
        btnTokenClear,
        tokenResultSlot,
        ftMsg,
      };
    }

    function ensureDrawerMounted() {
      if (destroyed || !document.body) return false;
      if (!drawerHost) buildDrawerDom();
      document.querySelectorAll(`[${DRAWER_ATTR}="1"]`).forEach((n) => {
        if (n !== drawerHost) n.remove();
      });
      if (!drawerHost.isConnected) document.body.appendChild(drawerHost);
      syncTheme();
      return true;
    }

    function renderPoolBox(title, rawPoolObj, isLive = false, isTeam = false, alreadyResolved = false) {
      const poolObj = (!alreadyResolved && typeof resolveDisplayPool === 'function')
        ? resolveDisplayPool(rawPoolObj, { isLive, isTeam })
        : rawPoolObj;
      const f5 = poolObj?.fiveHour?.fraction;
      const fw = poolObj?.weekly?.fraction;
      const minF = Math.min(Number.isFinite(f5) ? f5 : 2, Number.isFinite(fw) ? fw : 2);
      const lvl = minF > 1 ? 'idle' : levelFromFraction(minF);
      const lvlTxt = lvl === 'low' ? '偏低' : lvl === 'warn' ? '偏紧' : lvl === 'ok' ? '充裕' : (isTeam ? '团队版' : '待刷新');

      const mkRow = (label, b, isWeek, emptyLabel = '—') => {
        const frac = b?.fraction;
        const known = Number.isFinite(frac);
        const pct = known ? Math.round(frac * 100) : 0;
        const eta = known ? formatEta(b.resetTime) : '';
        const rlvl = known ? levelFromFraction(frac) : 'idle';
        const fill = el('div', { cls: `q-fill${isWeek ? ' week' : ''}`, 'data-lvl': rlvl === 'idle' ? 'ok' : rlvl });
        fill.style.width = `${known ? pct : 0}%`;
        if (known && pct > 0) fill.style.minWidth = '6px';
        let valText = emptyLabel;
        if (known) {
          if (b.expiredRefreshing) valText = `${pct}% · 刷新中`;
          else if (b.estimatedReset) valText = `${pct}% · 已重置`;
          else valText = `${pct}%${eta ? ` · ${eta}` : ''}`;
        }
        return el('div', { cls: 'q-row', title: b?.estimatedReset ? '缓存冷却倒计时已结束，已按重置显示；点刷新可联网核实' : '' }, [
          el('span', { cls: 'q-lbl', text: label }),
          el('div', { cls: 'q-bar' }, [fill]),
          el('span', { cls: `q-val mono${rlvl === 'low' ? ' low' : rlvl === 'warn' ? ' warn' : (!known && emptyLabel !== '—' ? ' dim' : '')}`, text: valText }),
        ]);
      };

      const children = [
        el('div', { cls: 'pool-box-hd' }, [
          el('span', { text: title }),
          el('span', { cls: `pool-state ${lvl}`, text: lvlTxt }),
        ]),
        mkRow('5h 窗口', poolObj?.fiveHour, false, isTeam ? '不适用' : '—'),
        mkRow('周额度', poolObj?.weekly, true, '—'),
      ];
      let noteTxt = '';
      if (isTeam && (Number.isFinite(f5) || Number.isFinite(fw))) {
        noteTxt = poolObj?.note ? `${poolObj.note} · 桌面端统计` : '团队配额 · 桌面端统计';
      } else if (poolObj?.note) {
        noteTxt = poolObj.note;
      } else if (isTeam) {
        noteTxt = '团队配额（由管理员管控）';
      }
      if (noteTxt) children.push(el('div', { cls: 'pool-note', text: noteTxt }));
      return el('div', { cls: 'pool-box' }, children);
    }

    function renderCards() {
      if (!dRefs || !ui.open) return;
      const st = getHostState();
      const allAccounts = Array.isArray(st.accounts) ? st.accounts : [];
      const liveEmailLow = String(st.liveEmail || '').toLowerCase();
      const q = ui.search.trim().toLowerCase();

      const filtered = allAccounts.filter((acc) => {
        if (ui.tierFilter === 'ultra' && acc.tier?.id !== 'ultra5x' && acc.tier?.id !== 'ultra20x') return false;
        if (ui.tierFilter === 'pro' && acc.tier?.id !== 'pro') return false;
        if (ui.tierFilter === 'team' && acc.tier?.id !== 'team' && acc.tier?.id !== 'team_premium') return false;
        if (ui.tierFilter === 'free' && acc.tier?.id !== 'free') return false;
        if (q) {
          const hay = `${acc.email} ${acc.customLabel || ''} ${acc.name || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      while (dRefs.body.firstChild) dRefs.body.firstChild.remove();

      if (!filtered.length) {
        const emptyBtn = el('button', { type: 'button', cls: 'btn btn-primary' }, [icoPlus(), el('span', { text: '添加 Google 账号' })]);
        emptyBtn.addEventListener('click', () => void doLaunchAddWizard());
        dRefs.body.appendChild(
          el('div', { cls: 'empty' }, [
            el('div', { text: allAccounts.length ? '没有匹配筛选条件的账号' : '账号库为空，点击下方按钮添加你的第一个 Google 账号' }),
            allAccounts.length ? null : emptyBtn,
          ])
        );
        return;
      }

      const canReorder = !q && ui.tierFilter === 'all' && allAccounts.length > 1;
      for (const acc of filtered) {
        const origIdx = allAccounts.findIndex((a) => a.id === acc.id);
        const isLiveMatch = Boolean(liveEmailLow && acc.email.toLowerCase() === liveEmailLow);
        const isBusy = Boolean(st.refreshingAll || st.refreshingId || ui.busyActionId);

        const idChildren = [
          el('span', { cls: 'ord mono', text: `#${origIdx + 1}` }),
          createTierBadge(acc.tier),
          el('span', { cls: 'email', text: acc.email }),
        ];
        if (isLiveMatch) idChildren.push(el('span', { cls: 'pill pill-live', text: '当前登录' }));
        else if (acc.isCurrent) idChildren.push(el('span', { cls: 'pill pill-cur', text: '上次选中' }));
        if (acc.disabled) idChildren.push(el('span', { cls: 'pill pill-err', text: '已禁用' }));
        else if (acc.isForbidden) idChildren.push(el('span', { cls: 'pill pill-err', text: '403受限' }));
        else if (acc.validationBlocked) idChildren.push(el('span', { cls: 'pill pill-warn', text: '需验证' }));
        if (acc.authChannel === 'personal') {
          idChildren.push(el('span', {
            cls: 'pill pill-warn',
            title: '该账号仍使用旧版 OAuth 通道（1071006060591），建议点右上角「添加账号」重新授权升级为稳定统一通道。',
            text: '旧通道',
          }));
        }

        if (ui.editingLabelId === acc.id) {
          const inp = el('input', {
            type: 'text',
            cls: 'label-inp',
            value: ui.editingLabelVal,
            placeholder: '如: 主力 20x / 备用',
          });
          inp.addEventListener('input', () => { ui.editingLabelVal = inp.value; });
          inp.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter') { ev.preventDefault(); void doSaveLabel(acc); }
            if (ev.key === 'Escape') { ev.stopPropagation(); ui.editingLabelId = ''; renderCards(); }
          });
          const saveBtn = el('button', { type: 'button', cls: 'btn btn-primary btn-xs', text: '保存' });
          saveBtn.addEventListener('click', () => void doSaveLabel(acc));
          const cancelBtn = el('button', { type: 'button', cls: 'btn btn-xs', text: '取消' });
          cancelBtn.addEventListener('click', () => { ui.editingLabelId = ''; renderCards(); });
          idChildren.push(el('span', { cls: 'label-edit' }, [inp, saveBtn, cancelBtn]));
          setTimeout(() => { try { inp.focus(); inp.select(); } catch {} }, 10);
        } else {
          const lblBtn = el('button', {
            type: 'button',
            cls: `label-chip${acc.customLabel ? ' has-val' : ''}`,
            title: '点击编辑备注（填写 5x / 20x 可手动覆盖档位显示）',
          }, [icoTag(), el('span', { text: acc.customLabel || '备注' })]);
          lblBtn.addEventListener('click', () => {
            ui.editingLabelId = acc.id;
            ui.editingLabelVal = acc.customLabel || '';
            renderCards();
          });
          idChildren.push(lblBtn);
        }

        const ageText = acc.lastUpdated ? `缓存 ${formatRelativeAge(acc.lastUpdated)}` : '未刷新';
        const btnUp = el('button', { type: 'button', cls: 'btn-ico', title: '上移排序' }, [icoArrowUp()]);
        btnUp.disabled = !canReorder || origIdx <= 0 || isBusy;
        btnUp.addEventListener('click', () => void doMoveAccount(origIdx, -1));

        const btnDown = el('button', { type: 'button', cls: 'btn-ico', title: '下移排序' }, [icoArrowDown()]);
        btnDown.disabled = !canReorder || origIdx >= allAccounts.length - 1 || isBusy;
        btnDown.addEventListener('click', () => void doMoveAccount(origIdx, 1));

        const refIco = icoRefresh();
        if (st.refreshingId === acc.id) refIco.classList.add('spinning');
        const btnRef = el('button', { type: 'button', cls: 'btn-ico', title: '单独联网刷新此账号并识别 Ultra 档位' }, [refIco]);
        btnRef.disabled = isBusy;
        btnRef.addEventListener('click', () => void refreshAccounts(acc.id));

        const btnSw = el('button', { type: 'button', cls: 'btn btn-xs', text: isLiveMatch ? '重切' : '切换' });
        btnSw.disabled = Boolean(acc.disabled) || isBusy;
        btnSw.addEventListener('click', () => {
          ui.confirmAction = ui.confirmAction?.type === 'switch' && ui.confirmAction.accountId === acc.id
            ? null
            : { type: 'switch', accountId: acc.id };
          renderCards();
        });

        const btnDel = el('button', { type: 'button', cls: 'btn-ico danger', title: '从本地账号库移除此账号' }, [icoTrash()]);
        btnDel.disabled = isBusy;
        btnDel.addEventListener('click', () => {
          ui.confirmAction = ui.confirmAction?.type === 'delete' && ui.confirmAction.accountId === acc.id
            ? null
            : { type: 'delete', accountId: acc.id };
          renderCards();
        });

        const cardNodes = [
          el('div', { cls: 'card-hd' }, [
            el('div', { cls: 'card-id' }, idChildren),
            el('div', { cls: 'card-ops' }, [
              el('span', { cls: 'age', text: ageText }),
              btnUp,
              btnDown,
              btnRef,
              btnSw,
              btnDel,
            ]),
          ]),
          el('div', { cls: 'pools-grid' }, [
            renderPoolBox(
              'Gemini 共享池',
              isLiveMatch && typeof mergePoolForDisplay === 'function'
                ? mergePoolForDisplay(st.livePools?.gemini, acc.pools?.gemini, { isTeam: Boolean(acc.tier?.isTeam) })
                : acc.pools?.gemini,
              isLiveMatch,
              Boolean(acc.tier?.isTeam),
              isLiveMatch && typeof mergePoolForDisplay === 'function'
            ),
            renderPoolBox(
              'Claude / GPT 共享池',
              isLiveMatch && typeof mergePoolForDisplay === 'function'
                ? mergePoolForDisplay(st.livePools?.claude, acc.pools?.claude, { isTeam: Boolean(acc.tier?.isTeam) })
                : acc.pools?.claude,
              isLiveMatch,
              Boolean(acc.tier?.isTeam),
              isLiveMatch && typeof mergePoolForDisplay === 'function'
            ),
          ]),
        ];

        if (ui.confirmAction?.accountId === acc.id) {
          const isDel = ui.confirmAction.type === 'delete';
          const isMulti = ui.confirmAction.type === 'switch_multi';
          const multiCount = Number(ui.confirmAction.windowCount || 2);
          const yesBtn = el('button', {
            type: 'button',
            cls: `btn btn-xs ${isDel ? 'btn-danger' : 'btn-primary'}`,
            text: isDel ? '确认移除' : (isMulti ? '确认关闭全部并切换' : '确认切换'),
          });
          yesBtn.addEventListener('click', () => {
            if (isDel) {
              void doDeleteAccount(acc);
            } else {
              void doSwitchFromDrawer(acc, isMulti ? { confirmMultiWindow: true } : {});
            }
          });
          const noBtn = el('button', { type: 'button', cls: 'btn btn-xs', text: '取消' });
          noBtn.addEventListener('click', () => {
            ui.confirmAction = null;
            renderCards();
          });
          cardNodes.push(
            el('div', { cls: `confirm-bar ${isDel ? 'danger' : 'warn'}` }, [
              el('span', {
                text: isDel
                  ? `确定从本地移除 ${acc.email} 并清理系统凭据？移除后需重新登录才能切回。`
                  : isMulti
                    ? `检测到当前打开了 ${multiCount} 个 Antigravity 窗口，常规重启切号会关闭全部窗口并中断其中任务，确认继续？`
                    : acc.validationBlocked
                      ? `注意：${acc.email} 上次触发了 Google 安全核验，切入后可能需要先在网页验证；${ui.hotReloadExp ? '将热重启后台服务（实验：不关窗）' : '将同步当前账号并重启 Antigravity'}，确认切换？`
                      : ui.hotReloadExp
                        ? `实验模式：将先同步当前账号并写入 ${acc.email} 凭据，再仅重启 language_server.exe（不关闭窗口），确认切换？`
                        : `将先同步当前账号最新额度与凭据，再切换至 ${acc.email} 并自动重启 Antigravity，确认切换？`,
              }),
              el('div', { cls: 'confirm-btns' }, [yesBtn, noBtn]),
            ])
          );
        }

        dRefs.body.appendChild(el('article', { cls: `card${isLiveMatch ? ' is-active' : ''}` }, cardNodes));
      }
    }

    function renderTokenControls() {
      if (!dRefs) return;
      dRefs.tokenInp.type = ui.tokenForm.visible ? 'text' : 'password';
      dRefs.tokenInp.disabled = ui.tokenForm.submitting;
      dRefs.btnTokenClear.disabled = ui.tokenForm.submitting;
      dRefs.btnTokenSubmit.disabled = ui.tokenForm.submitting;
      while (dRefs.tokenToggleBtn.firstChild) dRefs.tokenToggleBtn.firstChild.remove();
      dRefs.tokenToggleBtn.appendChild(icoEye(ui.tokenForm.visible));
      dRefs.tokenToggleBtn.appendChild(el('span', { text: ui.tokenForm.visible ? '隐藏凭据' : '显示凭据' }));
      while (dRefs.btnTokenSubmit.firstChild) dRefs.btnTokenSubmit.firstChild.remove();
      if (ui.tokenForm.submitting) {
        dRefs.btnTokenSubmit.appendChild(el('span', { cls: 'auth-spinner', style: 'width:14px;height:14px;border-color:rgba(255,255,255,0.35);border-top-color:#fff;' }));
        dRefs.btnTokenSubmit.appendChild(el('span', { text: '正在向 Google 验证凭据...' }));
      } else {
        dRefs.btnTokenSubmit.appendChild(el('span', { text: '验证并导入账号' }));
      }
    }

    function renderTokenResult() {
      if (!dRefs) return;
      const slot = dRefs.tokenResultSlot;
      while (slot.firstChild) slot.firstChild.remove();
      if (ui.tokenForm.state === 'success') {
        const btnBackNow = el('button', { type: 'button', cls: 'btn btn-primary btn-xs', text: '返回账号列表' });
        btnBackNow.addEventListener('click', () => backToListView());
        slot.appendChild(
          el('div', { cls: 'result-box ok' }, [
            icoCheckCircle(),
            el('div', { cls: 'result-body' }, [
              el('div', { cls: 'result-title', text: `账号导入成功：${ui.tokenForm.email || '新账号'}` }),
              el('div', { cls: 'result-desc', text: '已自动同步至本地账号库，可立即查看双共享池额度或切换使用。' }),
              el('div', { cls: 'add-actions', style: 'margin-top:6px;' }, [btnBackNow]),
            ]),
          ])
        );
      } else if (ui.tokenForm.state === 'error' && ui.tokenForm.error) {
        slot.appendChild(
          el('div', { cls: 'result-box err' }, [
            icoAlert(),
            el('div', { cls: 'result-body' }, [
              el('div', { cls: 'result-title', text: '凭据验证未通过' }),
              el('div', { cls: 'result-desc', text: ui.tokenForm.error }),
            ]),
          ])
        );
      }
    }

    function renderOAuthPanel() {
      if (!dRefs) return;
      const o = ui.oauth;
      const key = `${o.state}|${o.message}|${o.authUrl}|${o.email}|${o.error}|${o.copied}`;
      if (key === lastOAuthRenderKey) return;
      lastOAuthRenderKey = key;

      const box = dRefs.oauthPanel;
      while (box.firstChild) box.firstChild.remove();
      dRefs.oauthTimerEl = null;

      const s1Class = o.state === 'starting' ? 'active' : (o.state === 'waiting_code' || o.state === 'waiting_browser' || o.state === 'verifying' || o.state === 'success') ? 'done' : '';
      const s2Class = (o.state === 'waiting_code' || o.state === 'waiting_browser') ? 'active' : (o.state === 'verifying' || o.state === 'success') ? 'done' : '';
      const s3Class = o.state === 'verifying' ? 'active' : o.state === 'success' ? 'done' : '';

      box.appendChild(
        el('div', { cls: 'add-hero' }, [
          el('span', { cls: 'add-hero-badge' }, [icoGlobe('ico-lg')]),
          el('div', {}, [
            el('div', { cls: 'add-hero-title', text: '通过官方 agy CLI 隔离授权 Google 账号（原生稳定通道）' }),
            el('div', { cls: 'add-hero-desc', text: '在临时隔离目录运行 agy login --no-browser，不碰当前桌面登录、不弹黑窗；若邮箱已在列表中，会原地升级为稳定统一授权并保留备注与排序。' }),
          ]),
        ])
      );

      box.appendChild(
        el('div', { cls: 'steps-grid' }, [
          el('div', { cls: `step-tile ${s1Class}` }, [
            el('span', { cls: 'step-num mono', text: 'STEP 01' }),
            el('span', { cls: 'step-title', text: '生成隔离授权链接' }),
            el('span', { cls: 'step-desc', text: '调用官方 agy 生成 PKCE 登录链接并打开浏览器' }),
          ]),
          el('div', { cls: `step-tile ${s2Class}` }, [
            el('span', { cls: 'step-num mono', text: 'STEP 02' }),
            el('span', { cls: 'step-title', text: '浏览器登录授权' }),
            el('span', { cls: 'step-desc', text: '在系统浏览器选择 Google 账号并同意授权' }),
          ]),
          el('div', { cls: `step-tile ${s3Class}` }, [
            el('span', { cls: 'step-num mono', text: 'STEP 03' }),
            el('span', { cls: 'step-title', text: '粘贴授权码入库' }),
            el('span', { cls: 'step-desc', text: '粘回授权码完成绑定并自动拉取最新额度' }),
          ]),
        ])
      );

      if (o.state === 'idle') {
        const btnStart = el('button', { type: 'button', cls: 'btn btn-primary btn-lg' }, [
          icoExternal(),
          el('span', { text: '生成授权链接并打开浏览器' }),
        ]);
        btnStart.addEventListener('click', () => void doStartOAuth());
        box.appendChild(el('div', { cls: 'add-actions' }, [btnStart]));
        return;
      }

      if (o.state === 'starting' || o.state === 'waiting_code' || o.state === 'waiting_browser' || o.state === 'verifying') {
        const timerEl = el('span', { cls: 'auth-timer mono', text: formatElapsed(o.startedAt) });
        dRefs.oauthTimerEl = timerEl;
        const liveNodes = [
          el('div', { cls: 'auth-live-head' }, [
            el('div', { cls: 'auth-live-left' }, [
              el('span', { cls: 'auth-spinner' }),
              el('span', { cls: 'auth-live-msg', text: o.message || '正在等待完成 Google 授权...' }),
            ]),
            timerEl,
          ]),
        ];

        if (o.authUrl) {
          const btnCopy = el('button', { type: 'button', cls: 'btn btn-xs' }, [
            icoCopy(),
            el('span', { text: o.copied ? '已复制链接' : '复制授权链接' }),
          ]);
          const btnOpenAgain = el('button', { type: 'button', cls: 'btn btn-xs' }, [
            icoExternal(),
            el('span', { text: '重新打开浏览器' }),
          ]);
          btnCopy.addEventListener('click', () => void doCopyAuthUrl());
          btnOpenAgain.addEventListener('click', () => void doReopenAuthUrl());
          liveNodes.push(
            el('div', { cls: 'url-fallback' }, [
              el('div', { cls: 'url-fallback-lbl', text: '浏览器已自动拉起；如未弹出，可复制或重新打开以下官方授权链接：' }),
              el('div', { cls: 'url-code', title: o.authUrl, text: o.authUrl }),
              el('div', { cls: 'add-actions' }, [btnCopy, btnOpenAgain]),
            ])
          );
        }

        const btnCancel = el('button', { type: 'button', cls: 'btn' }, [el('span', { text: '取消本次授权' })]);
        btnCancel.addEventListener('click', () => void doCancelOAuth(false));
        liveNodes.push(el('div', { cls: 'add-actions' }, [btnCancel]));

        box.appendChild(el('div', { cls: 'auth-live-box' }, liveNodes));
        return;
      }

      if (o.state === 'success') {
        const btnBackList = el('button', { type: 'button', cls: 'btn btn-primary' }, [el('span', { text: '返回查看账号列表' })]);
        const btnAddAnother = el('button', { type: 'button', cls: 'btn' }, [icoPlus(), el('span', { text: '继续添加下一个账号' })]);
        btnBackList.addEventListener('click', () => backToListView());
        btnAddAnother.addEventListener('click', () => {
          resetOAuthUi();
          renderDrawer();
        });
        box.appendChild(
          el('div', { cls: 'result-box ok' }, [
            icoCheckCircle(),
            el('div', { cls: 'result-body' }, [
              el('div', { cls: 'result-title', text: `账号添加成功：${o.email || '新账号'}` }),
              el('div', { cls: 'result-desc', text: '新账号已自动同步到本地账号库，现在可以回到列表查看双共享池额度或一键切换。' }),
            ]),
          ])
        );
        box.appendChild(el('div', { cls: 'add-actions' }, [btnBackList, btnAddAnother]));
        return;
      }

      const isCancelled = o.state === 'cancelled';
      const btnRetry = el('button', { type: 'button', cls: 'btn btn-primary' }, [icoExternal(), el('span', { text: '重新发起 Google 授权' })]);
      const btnTryToken = el('button', { type: 'button', cls: 'btn' }, [icoKey(), el('span', { text: '改用 Refresh Token 导入' })]);
      btnRetry.addEventListener('click', () => void doStartOAuth());
      btnTryToken.addEventListener('click', () => {
        ui.addTab = 'token';
        renderDrawer();
      });
      box.appendChild(
        el('div', { cls: `result-box ${isCancelled ? 'warn' : 'err'}` }, [
          icoAlert(),
          el('div', { cls: 'result-body' }, [
            el('div', { cls: 'result-title', text: isCancelled ? '已取消 Google 授权' : 'Google 授权未完成' }),
            el('div', { cls: 'result-desc', text: o.error || o.message || '请检查网络连接或系统代理后重试。' }),
          ]),
        ])
      );
      box.appendChild(el('div', { cls: 'add-actions' }, [btnRetry, btnTryToken]));
    }

    function renderDrawer() {
      if (navBtn) navBtn.setAttribute('aria-pressed', String(ui.open));
      if (!drawerHost || !dRefs) return;
      drawerHost.setAttribute('data-open', String(ui.open));
      if (!ui.open) return;

      const st = getHostState();
      const accounts = Array.isArray(st.accounts) ? st.accounts : [];
      const inAdd = ui.view === 'add';

      dRefs.btnBack.hidden = !inAdd;
      dRefs.hdTitle.textContent = inAdd ? '添加 Google 账号' : 'AGY 账号管理';
      dRefs.countPill.hidden = inAdd;
      dRefs.kernelPill.hidden = inAdd;
      dRefs.addModePill.hidden = !inAdd;
      dRefs.btnAdd.hidden = inAdd;
      dRefs.btnRefAll.hidden = inAdd;
      dRefs.subbar.hidden = inAdd;
      dRefs.body.hidden = inAdd;
      dRefs.addView.hidden = !inAdd;

      dRefs.countPill.textContent = `${accounts.length} 个账号`;
      dRefs.kernelPill.textContent = st.agyCli?.quotaReady
        ? `官方 agy ${st.agyCli.version || ''} · 保险库`.trim()
        : '系统凭据保险库';
      dRefs.btnRefAll.disabled = Boolean(st.refreshingAll || st.refreshingId || ui.busyActionId);
      dRefs.icoRefAll.classList.toggle('spinning', Boolean(st.refreshingAll));

      if (inAdd) {
        dRefs.tabOAuth.classList.toggle('active', ui.addTab === 'oauth');
        dRefs.tabToken.classList.toggle('active', ui.addTab === 'token');
        dRefs.oauthPanel.hidden = ui.addTab !== 'oauth';
        dRefs.tokenPanel.hidden = ui.addTab !== 'token';
        const showCodeBox = ui.addTab === 'oauth' && (ui.oauth.state === 'waiting_code' || ui.oauth.state === 'waiting_browser' || ui.oauth.state === 'verifying');
        dRefs.oauthCodeBox.hidden = !showCodeBox;
        dRefs.oauthCodeInp.disabled = ui.oauth.state === 'verifying';
        dRefs.btnCodeSubmit.disabled = ui.oauth.state === 'verifying';
        dRefs.btnCodeSubmit.textContent = ui.oauth.state === 'verifying' ? '正在验证并入库...' : '提交授权码并入库';
        if (ui.addTab === 'oauth') {
          renderOAuthPanel();
        } else {
          renderTokenControls();
          renderTokenResult();
        }
      } else {
        // 当前登录号概览条
        while (dRefs.liveStrip.firstChild) dRefs.liveStrip.firstChild.remove();
        const liveEmail = st.liveEmail || '';
        const inPool = Boolean(liveEmail && accounts.some((a) => a.email.toLowerCase() === liveEmail.toLowerCase()));
        const leftParts = [
          el('span', { cls: 'live-dot' }),
          el('span', { style: 'color: var(--fg-muted); font-size: 11.5px;', text: '当前窗口登录' }),
        ];
        if (st.liveTier) leftParts.push(createTierBadge(st.liveTier));
        leftParts.push(el('strong', { style: 'font-size: 12.5px;', text: liveEmail || '本地实时会话' }));
        if (st.liveValidation?.required) {
          const valBtn = el('button', {
            type: 'button',
            cls: 'pill-btn',
            title: st.liveValidation?.message || 'Google 要求完成网页安全核验',
            text: st.liveValidation?.url ? '需 Google 网页验证 · 去验证' : '需 Google 网页验证',
          });
          if (st.liveValidation?.url) {
            valBtn.addEventListener('click', () => {
              void callDaemon('accounts:add:openUrl', { url: st.liveValidation.url }, 5000).catch(() => {});
            });
          }
          leftParts.push(valBtn);
        }
        if (liveEmail && !inPool) {
          const btnSyncNow = el('button', { type: 'button', cls: 'pill-btn', text: '未入库 · 一键同步' });
          btnSyncNow.disabled = Boolean(ui.busyActionId);
          btnSyncNow.addEventListener('click', () => void doSyncLiveIntoStore());
          leftParts.push(btnSyncNow);
        }

        const curLiveAcc = liveEmail ? accounts.find((a) => a.email.toLowerCase() === liveEmail.toLowerCase()) : null;
        const isLiveTeam = Boolean(st.liveTier?.isTeam || curLiveAcc?.tier?.isTeam);
        const dispG = typeof mergePoolForDisplay === 'function'
          ? mergePoolForDisplay(st.livePools?.gemini, curLiveAcc?.pools?.gemini, { isTeam: isLiveTeam })
          : (typeof resolveDisplayPool === 'function' ? resolveDisplayPool(st.livePools?.gemini, { isLive: true, isTeam: isLiveTeam }) : st.livePools?.gemini);
        const dispC = typeof mergePoolForDisplay === 'function'
          ? mergePoolForDisplay(st.livePools?.claude, curLiveAcc?.pools?.claude, { isTeam: isLiveTeam })
          : (typeof resolveDisplayPool === 'function' ? resolveDisplayPool(st.livePools?.claude, { isLive: true, isTeam: isLiveTeam }) : st.livePools?.claude);
        const g5 = dispG?.fiveHour?.percentage;
        const gw = dispG?.weekly?.percentage;
        const c5 = dispC?.fiveHour?.percentage;
        const cw = dispC?.weekly?.percentage;
        const mkLiveStat = (name, p5, pw) => el('span', { cls: 'live-stat mono' }, [
          el('span', { text: `${name}:` }),
          el('strong', { text: isLiveTeam && p5 === undefined && pw === undefined ? '团队配额' : `5h ${p5 ?? (isLiveTeam ? '不适用' : '—')}${p5 !== undefined ? '%' : ''} / 周 ${pw ?? '—'}%` }),
        ]);

        dRefs.liveStrip.appendChild(el('div', { cls: 'live-strip-left' }, leftParts));
        dRefs.liveStrip.appendChild(
          el('div', { cls: 'live-strip-right' }, [
            mkLiveStat('Gemini', g5, gw),
            mkLiveStat('Claude', c5, cw),
          ])
        );

        renderCards();
      }

      if (ui.toast) {
        dRefs.ftMsg.textContent = ui.toast;
      } else if (inAdd) {
        dRefs.ftMsg.textContent = '全程图形化操作 · 令牌加密存放在 Windows 凭据管理器';
      } else if (st.refreshingAll) {
        dRefs.ftMsg.textContent = '正在刷新全部账号并识别 Ultra 档位...';
      } else if (st.refreshingId) {
        dRefs.ftMsg.textContent = '正在刷新单个账号额度...';
      } else if (st.accountsError) {
        dRefs.ftMsg.textContent = `错误：${st.accountsError}`;
      } else {
        dRefs.ftMsg.textContent = '本地缓存零风控 · 仅点击刷新才联网查询 · 数据与 ~/.antigravity_tools 互通';
      }
    }

    function open() {
      if (destroyed) return;
      if (typeof deps.onDrawerOpen === 'function') deps.onDrawerOpen();
      ensureDrawerMounted();
      ui.open = true;
      ui.confirmAction = null;
      syncTheme();
      renderDrawer();
      void reloadCachedAccounts();
    }

    function close() {
      if (!ui.open) return;
      if (isOAuthRunning()) {
        void doCancelOAuth(true);
      }
      ui.open = false;
      ui.view = 'list';
      ui.confirmAction = null;
      ui.editingLabelId = '';
      if (dRefs?.tokenInp) dRefs.tokenInp.value = '';
      if (dRefs?.oauthCodeInp) dRefs.oauthCodeInp.value = '';
      stopOAuthPolling();
      renderDrawer();
    }

    function toggle() {
      if (ui.open) close();
      else open();
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      stopOAuthPolling();
      if (copyResetTimer) clearTimeout(copyResetTimer);
      if (toastTimer) clearTimeout(toastTimer);
      try { navHost?.remove(); } catch {}
      try { drawerHost?.remove(); } catch {}
      navHost = null;
      navShadow = null;
      navBtn = null;
      drawerHost = null;
      drawerShadow = null;
      dRefs = null;
    }

    ensureNavMounted();

    return {
      open,
      close,
      toggle,
      isOpen: () => ui.open,
      getView: () => ui.view,
      setAddViewForTest: (mode) => {
        if (!ui.open) open();
        if (mode === 'list') {
          backToListView();
        } else if (mode === 'waiting_code') {
          enterAddView('oauth');
          ui.oauth.state = 'waiting_code';
          ui.oauth.authUrl = 'https://accounts.google.com/o/oauth2/auth?client_id=884354919052-example&state=preview';
          ui.oauth.message = '预览：请在浏览器完成授权后粘贴授权码';
          ui.oauth.startedAt = Date.now() - 8000;
          lastOAuthRenderKey = '';
          renderDrawer();
        } else {
          enterAddView(mode === 'token' ? 'token' : 'oauth');
        }
      },
      isNavMounted: () => Boolean(navHost && navHost.isConnected),
      ensureMounted: () => {
        ensureNavMounted();
        if (ui.open) ensureDrawerMounted();
      },
      syncTheme,
      render: renderDrawer,
      destroy,
    };
  };
})();
