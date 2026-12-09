/* =====================================================================
   封面打光大作戰 COVER NIGHT — 共用核心（設定 / 資料庫 / 搖晃偵測 / 計分）
   手機端 index.html、電視牆 tv.html、後台 admin.html 都會載入這支檔案
   ===================================================================== */
(function () {
  'use strict';

  /* ───────── ① Firebase 設定（三個頁面共用這一份） ─────────
     沿用 Kuya-Candy Game 專案（Blaze），資料放在 cover_light 節點。
     網址加 ?local=1 ＝本機測試模式（同一個瀏覽器開多個分頁互通）。 */
  const FIREBASE_CONFIG = {
    apiKey: "AIzaSyDl_NqANwk_lsfEL5kOyC1RJi29DLvGPU8",
    authDomain: "kuya-candy-game.firebaseapp.com",
    databaseURL: "https://kuya-candy-game-default-rtdb.firebaseio.com",
    projectId: "kuya-candy-game",
    storageBucket: "kuya-candy-game.firebasestorage.app",
    messagingSenderId: "105923267148",
    appId: "1:105923267148:web:1f0e0db9de8cc2876c42e9"
  };
  const FORCE_LOCAL = /[?&]local=1\b/.test(location.search);
  const USE_FB = !!FIREBASE_CONFIG && !FORCE_LOCAL;

  const ROOT = 'cover_light';
  const SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';

  /* 後台可調的預設值 */
  const DEFAULT_CFG = {
    titleEn: 'COVER NIGHT',          // 電視牆／手機大標（英文）
    titleZh: '封面之夜',             // 大標（中文）
    issue: '2027 尾牙特刊',          // 刊號小字
    gameName: '封面打光大作戰',      // 遊戲名稱
    tables: '1-20',                  // 桌號清單（可寫 1-20,VIP,主桌）
    roundSec: 20,    // 每位明星打光秒數
    ownW: 2,         // 明星同桌的人，每下算幾倍
    fullRate: 5,     // 閃光滿格：支持者平均每人每秒搖幾下就算滿
    swing: 7,        // 甩動門檻（m/s²）：越小越容易算
    rate: 10         // 每人每秒最多算幾下（避免手機靈敏度差太多）
  };

  function loadScript(src) {
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = src; s.onload = res;
      s.onerror = () => rej(new Error('載入失敗：' + src));
      document.head.appendChild(s);
    });
  }

  /* ───────── Firebase 後端 ───────── */
  const FB = {
    async init() {
      await loadScript(SDK + 'firebase-app-compat.js');
      await loadScript(SDK + 'firebase-database-compat.js');
      firebase.initializeApp(FIREBASE_CONFIG);
      this.db = firebase.app().database(FIREBASE_CONFIG.databaseURL);
      this.offset = 0;
      this.db.ref('.info/serverTimeOffset').on('value', s => { this.offset = s.val() || 0; });
    },
    r(p) { return this.db.ref(p); },
    on(p, cb) {
      const ref = this.r(p); const h = s => cb(s.val());
      ref.on('value', h); return () => ref.off('value', h);
    },
    get(p) { return this.r(p).once('value').then(s => s.val()); },
    set(p, v) { return this.r(p).set(v); },
    update(p, o) { return this.r(p).update(o); },
    remove(p) { return this.r(p).remove(); },
    now() { return Date.now() + this.offset; },
    onConnected(cb) { this.r('.info/connected').on('value', s => cb(s.val() === true)); }
  };

  /* ───────── 本機測試後端（localStorage，同一瀏覽器多分頁互通） ───────── */
  const LP = 'clmock:';
  const LOCAL = {
    listeners: new Set(), pending: false,
    async init() {
      window.addEventListener('storage', e => { if (!e.key || e.key.startsWith(LP)) this.notify(); });
    },
    norm(p) { return String(p).replace(/^\/+|\/+$/g, '').replace(/\/+/g, '/'); },
    keys() {
      const a = [];
      for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(LP)) a.push(k); }
      return a;
    },
    read(p) {
      p = this.norm(p);
      const exact = localStorage.getItem(LP + p);
      if (exact !== null) return JSON.parse(exact);
      const pre = LP + p + '/'; let out = null;
      for (const k of this.keys()) {
        if (!k.startsWith(pre)) continue;
        const parts = k.slice(pre.length).split('/');
        out = out || {}; let o = out;
        for (let i = 0; i < parts.length - 1; i++) {
          if (!o[parts[i]] || typeof o[parts[i]] !== 'object') o[parts[i]] = {};
          o = o[parts[i]];
        }
        o[parts[parts.length - 1]] = JSON.parse(localStorage.getItem(k));
      }
      return out;
    },
    writeRaw(p, v) {
      p = this.norm(p);
      const parts = p.split('/');
      for (let i = 1; i < parts.length; i++) localStorage.removeItem(LP + parts.slice(0, i).join('/'));
      localStorage.removeItem(LP + p);
      const pre = LP + p + '/';
      for (const k of this.keys()) if (k.startsWith(pre)) localStorage.removeItem(k);
      this.flat(p, v);
    },
    flat(p, v) {
      if (v === null || v === undefined) return;
      if (typeof v === 'object') { for (const k in v) this.flat(p + '/' + k, v[k]); }
      else localStorage.setItem(LP + p, JSON.stringify(v));
    },
    set(p, v) { this.writeRaw(p, v); this.notify(); return Promise.resolve(); },
    update(p, o) { for (const k in o) this.writeRaw(p + '/' + k, o[k]); this.notify(); return Promise.resolve(); },
    remove(p) { this.writeRaw(p, null); this.notify(); return Promise.resolve(); },
    get(p) { return Promise.resolve(this.read(p)); },
    on(p, cb) { const L = { p, cb }; this.listeners.add(L); setTimeout(() => this.fire(L), 0); return () => this.listeners.delete(L); },
    fire(L) {
      if (!this.listeners.has(L)) return;
      const v = this.read(L.p); const j = JSON.stringify(v);
      if (j === L.last) return; L.last = j;
      try { L.cb(v); } catch (e) { console.error(e); }
    },
    notify() {
      if (this.pending) return; this.pending = true;
      setTimeout(() => { this.pending = false; for (const L of this.listeners) this.fire(L); }, 16);
    },
    now() { return Date.now(); },
    onConnected(cb) { setTimeout(() => cb(true), 0); }
  };

  /* ───────── 工具 ───────── */
  function hash(i) { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const toArr = x => Array.isArray(x) ? x.slice() : (x && typeof x === 'object' ? Object.keys(x).sort((a, b) => a - b).map(k => x[k]) : []);
  const num = (v, d, a, b) => { v = +v; return isFinite(v) && v !== 0 ? clamp(v, a, b) : d; };

  /* 桌號清單："1-20,VIP,主桌" → ['1',...,'20','VIP','主桌'] */
  function parseTables(str) {
    const out = [];
    String(str || '').split(/[,，、\s]+/).forEach(t => {
      t = t.trim(); if (!t) return;
      const m = t.match(/^(\d+)\s*[-~～]\s*(\d+)$/);
      if (m) { let a = +m[1], b = +m[2]; if (a > b) [a, b] = [b, a]; for (let i = a; i <= b && out.length < 300; i++) out.push(String(i)); }
      else out.push(t.slice(0, 10));
    });
    return [...new Set(out)];
  }

  const GS = window.GS = {
    ROOT, DEFAULT_CFG, LOCAL_MODE: !USE_FB, db: null, hash, clamp, toArr, TAU, parseTables,
    HB_MS: 15000,          // 玩家心跳間隔
    ALIVE_MS: 45000,       // 多久沒心跳就不算在線
    COUNT_MS: 3600,        // 開始打光前的 3‧2‧1 倒數
    async ready() {
      const b = USE_FB ? FB : LOCAL;
      await b.init(); GS.db = b;
      if (!USE_FB) {
        const tag = document.createElement('div');
        tag.textContent = '本機測試模式';
        tag.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:9999;font:12px sans-serif;color:#fff;background:rgba(200,30,90,.85);padding:3px 8px;border-radius:10px;pointer-events:none';
        document.body.appendChild(tag);
      }
      return b;
    },
    p(sub) { return ROOT + '/' + sub; },
    cleanName(n) { return String(n || '').replace(/[.#$\[\]\/\\<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 10); },
    uid() { return 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); },
    cfgOf(g) {
      const s = (g && g.cfg) || {}, D = DEFAULT_CFG;
      const c = Object.assign({}, D, s);
      c.roundSec = num(s.roundSec, D.roundSec, 5, 120);
      c.ownW = num(s.ownW, D.ownW, 1, 10); c.fullRate = num(s.fullRate, D.fullRate, 1, 15);
      c.swing = num(s.swing, D.swing, 3, 30); c.rate = num(s.rate, D.rate, 3, 20);
      c.titleEn = String(c.titleEn || D.titleEn).slice(0, 20);
      c.titleZh = String(c.titleZh || '').slice(0, 12);
      c.issue = String(c.issue || '').slice(0, 20);
      c.gameName = String(c.gameName || D.gameName).slice(0, 12);
      c.tables = String(c.tables || D.tables);
      return c;
    },
    tableList(cfg) { return parseTables(cfg.tables); },
    /* 本期明星：[{n,tb}]，依登場順序（第 1 位＝件數第 3 名先上） */
    stars(g) { return toArr(g && g.stars).filter(s => s && s.n).map(s => ({ n: String(s.n).slice(0, 10), tb: String(s.tb || '') })); },
    /* 每個人最多算多少下（避免動手腳） */
    capOf(cfg) { return Math.ceil(cfg.roundSec * cfg.rate) + 5; },
    /* 這位玩家搖一下算幾分：明星同桌 × ownW */
    weight(cfg, star, pl) { return star && pl && String(pl.tb) === String(star.tb) ? cfg.ownW : 1; },
    /* 某位明星這一輪的分數：只算「選了他」的人的下數 */
    score(cfg, g, j, prog, players) {
      const star = GS.stars(g)[j], cap = GS.capOf(cfg);
      let sum = 0, raw = 0, sup = 0;
      for (const pid in (prog || {})) {
        const pl = players && players[pid];
        if (!pl || pl.pk !== j) continue;
        const v = clamp(+prog[pid] || 0, 0, cap);
        raw += v; sum += v * GS.weight(cfg, star, pl); if (v > 0) sup++;
      }
      return { sum, raw, sup };
    },
    /* 依各輪成績排名：回傳 [{j, sum, rank}]，名次 1 在前 */
    ranking(g, resAll) {
      const R = toArr(resAll), st = GS.stars(g);
      const list = st.map((s, j) => ({ j, n: s.n, tb: s.tb, sum: (R[j] && R[j].sum) || 0, raw: (R[j] && R[j].raw) || 0, done: !!R[j] }));
      const ord = list.slice().sort((a, b) => b.sum - a.sum || b.raw - a.raw || b.j - a.j);
      ord.forEach((o, k) => o.rank = k + 1);
      return ord;
    }
  };

  /* ═════════════ 搖晃偵測（手機端，沿用極速維修站校正過的判定） ═════════════
     mode：motion＝手機感應器｜tap＝點擊模式（偵測不到時的備案）
     鍵盤（電腦測試）：空白鍵＝搖一下 */
  GS.Motion = function (getCfg) {
    const M = {
      mode: 'none', saw: false, shakes: 0, onShake: null, lin: 0,
      tokens: 10, lastTok: performance.now(), dir: null, strongAt: 0, lastShake: 0, peak: 0, peakAt: 0, src: '', grav: null,
      async request() {
        try {
          if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
            const r = await DeviceMotionEvent.requestPermission();
            if (r !== 'granted') return 'denied';
          }
        } catch (e) { return 'denied'; }
        if (!M._on) { window.addEventListener('devicemotion', M.handle, { passive: true }); M._on = true; }
        return 'ok';
      },
      token(now) {
        const r = getCfg().rate;
        M.tokens = Math.min(r, M.tokens + (now - M.lastTok) / 1000 * r); M.lastTok = now;
        if (M.tokens >= 1) { M.tokens -= 1; return true; }
        return false;
      },
      shake(src) {
        const now = performance.now();
        if (!M.token(now)) return;
        M.shakes++; M.lastShake = now;
        if (M.onShake) M.onShake(src);
      },
      handle(e) {
        const g = e.accelerationIncludingGravity, a = e.acceleration;
        const ok = v => v && v.x != null && isFinite(v.x);
        if (!ok(g) && !ok(a)) return;
        M.saw = true; if (M.mode !== 'motion') M.mode = 'motion';
        const now = performance.now(), c = getCfg();
        let lx, ly, lz;
        if (ok(g)) {
          if (!M.grav) M.grav = { x: g.x, y: g.y, z: g.z || 0 };
          const k = 0.1; M.grav.x += (g.x - M.grav.x) * k; M.grav.y += (g.y - M.grav.y) * k; M.grav.z += ((g.z || 0) - M.grav.z) * k;
        }
        if (ok(a)) { lx = a.x; ly = a.y; lz = a.z || 0; M.src = 'a'; }
        else { lx = g.x - M.grav.x; ly = g.y - M.grav.y; lz = (g.z || 0) - M.grav.z; M.src = 'g'; }
        const mag = Math.hypot(lx, ly, lz); M.lin = mag;
        /* 甩動判定（不分方向）：往某方向甩超過門檻，接著往「相反方向」也超過門檻＝一下 */
        if (now - M.strongAt > 600) M.dir = null;
        const T = c.swing;
        if (now - M.peakAt > 1000) { M.peak = 0; M.peakAt = now; }
        if (mag > M.peak) M.peak = mag;
        let rev = false;
        if (mag > T) {
          const u = [lx / mag, ly / mag, lz / mag];
          if (M.dir && u[0] * M.dir[0] + u[1] * M.dir[1] + u[2] * M.dir[2] < -0.3) rev = true;
          M.dir = u; M.strongAt = now;
        }
        if (rev && now - M.lastShake > 80) M.shake('m');
      },
      bindTap(el) {
        el.addEventListener('pointerdown', e => { if (M.mode !== 'motion') M.shake('t'); });
      },
      bindKeys() {
        window.addEventListener('keydown', e => {
          if (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
          if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) M.shake('k'); }
        });
      }
    };
    M.handle = M.handle.bind(M);
    return M;
  };
})();
