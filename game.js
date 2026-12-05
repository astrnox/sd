/* =========================================================
   查无此人 · NO SUCH PERSON —— 纯前端光影潜行游戏 (Build 2.5 · 墨黑朱红)
   主题 v4.0：被统计抹除的人——活着，但不在任何记录里。
   核心：静止贴黑砖即"抹除可识别性"；注视者因你消失而愣住；出口即登记。

   你是一块黑色方块。贴着黑砖静止 0.08 秒，"眼睛"消失，
   你和砖块融为一体——你从"可识别的东西"里被抹掉了。
   一旦移动、起跳、或离开黑砖，眼睛睁开，登记系统重新锁定你，
   被照满即"被读完"——你作为一个不在记录里的人，无法承受被归档。

   因此：黑砖 = 抹除可识别性；移动 = 暴露；冲刺 = 用命换距离。
   出口也是一道注视：走进去的那一刻，你被登记了——代价是成为登记别人的人。
   ========================================================= */
(function () {
  'use strict';

  /* ------------------------- 常量 ------------------------- */
  const TILE = 32, ROWS = 17, VIEW_W = 960, VIEW_H = 544;
  // 触屏设备（含横屏手机）降低后备缓冲分辨率：像素量 ∝ DPR²，1.5 上限比 2 少约 44% 填充。
  // 判定按「触屏能力 + 宽度 <1400」覆盖 iPhone 横屏到 iPad 横屏（最长边 1366）；桌面窄窗口不降画质。
  // 代价：窄窗触屏笔记本(<1400)也会降到 1.5，仅损失一点清晰度，无掉帧风险。
  // 测试沙箱没有 innerWidth、maxTouchPoints=0，视为桌面（上限 2），避免依赖缺失导致崩溃。
  const dprCap = () => {
    const w = typeof window !== 'undefined' ? window.innerWidth : 0;
    const nav = typeof navigator !== 'undefined' ? navigator : (typeof window !== 'undefined' ? window.navigator : null);
    const touch = !!nav && (((nav.maxTouchPoints || 0) > 0) ||
      (typeof window !== 'undefined' && 'ontouchstart' in window));
    return (touch && typeof w === 'number' && w > 0 && w < 1400) ? 1.5 : 2;
  };
  const GRAV = 2400, RUN = 340, ACC = 2800, FRIC = 3400;
  const JUMP_V = 790, COYOTE = 0.09, JBUF = 0.12, JCUT = 0.42;
  const DASH_V = 900, DASH_T = 0.13, DASH_CD = 0.8;
  // 暴露致死时间见 exposureSec()（按进度 1.0→0.35 s 收紧）；这里只留恢复速率
  const EXP_DN = 1 / 0.55;
  const MERGE_T = 0.08;      // 静止多久后融入
  const MERGE_V = 34;        // 低于该速度视为静止
  const SAVE_KEY = 'nsp.save.v1';
  const LEGACY_SAVE_KEY = 'umbra.save.v2';   // 旧版《暗隙》存档，升级时一次性迁移

  /* 五条表现层创意的总开关（可单独关掉做 A/B） */
  const FX = { warden: true, tide: true, burn: true, shard: true, pressure: true };

  /* 调色板：单色世界。光=纯白，黑=同类/障碍，灰=石头。 */
  const PAL = {
    bgTop: '#43484d',      // 背景上缘（v3.1 再压一档）
    bgBottom: '#5f646a',   // 背景下缘
    hard: '#3a3f44',       // 硬砖：可走不可藏
    hardTop: '#4e555b',
    hardLine: 'rgba(255,255,255,.07)',
    soft: '#060606',       // 黑砖：同类材质
    softTop: '#141414',
    softLine: 'rgba(255,255,255,.05)',
    player: '#000000'
  };
  // 墨黑朱红（Build 2.5）：单色世界里唯一强调色，只给"注视者的眼/危险/出口信号"。
  // 光锥本身保持纯白——白=注视是核心语义，不能被强调色污染。
  const RED = '#c0392b', RED_SOFT = 'rgba(192,57,43,';
  const RAY_CONE = 64, RAY_POINT = 72;

  /* 美术图像资产（Build 2.2）：AI生成可平铺纹理，裁剪去水印；失败时回退PAL纯色，file://可用 */
  const ART = { wall: null, brick: null, ghost: null, key: null, warden: null, bg: null, title: null, wallPat: null, brickPat: null };
  function loadArt() {
    if (typeof Image === 'undefined') return;   // Node 无 Image：回退纯色
    const load = (src, key, pat) => {
      const im = new Image();
      im.onload = () => {
        ART[key] = im;
        if (pat) { try { ART[pat] = ctx.createPattern(im, 'repeat'); } catch (e) { ART[pat] = null; } }
      };
      im.onerror = () => { ART[key] = null; if (pat) ART[pat] = null; };
      im.src = src;
    };
    load('assets/wall-small.png', 'wall', 'wallPat');
    load('assets/brick-small.png', 'brick', 'brickPat');
    load('assets/ghost.png', 'ghost', null);   // 闭眼人形刻痕
    load('assets/key.png', 'key', null);       // 记忆碎片
    load('assets/warden.png', 'warden', null); // 看守灯头
    load('assets/bg-atmos-small.png', 'bg', null); // 标题页氛围远景（不在游戏内每帧绘制）
    load('assets/title-cinnabar.png', 'title', null); // A 墨黑朱红标题图：废墟 + 唯一红眼
  }

  // 瓦片材质
  const EMPTY = 0, SOFT = 1, HARD = 2;

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const angDiff = (a, b) => {
    let d = (a - b + Math.PI) % (Math.PI * 2);
    if (d < 0) d += Math.PI * 2;
    return d - Math.PI;
  };

  /* ------------------------- 关卡数据 -------------------------
     hard : 硬砖（不可融合，浅灰石质）
     soft : 黑砖（可融合的安全点）
     spawn 为像素坐标（脚底贴地 y=456）
  ------------------------------------------------------------ */
  const LEVELS = [
    {
      id: 1, name: '列名', cols: 46,
      hint: '站上黑砖，别动。眼睛闭上，光就找不到你。',
      spawn: [208, 456],   // 出生即站在第一块黑砖(col6)上：不动就会自动融合，无威胁地教会"停下"这件事
      ghosts: [[8, 15]],   // 出生砖右侧的闭眼刻痕：给玩家一个"这里有人来过"的参照物，便于看清自己在哪
      hard: [
        [0, 15, 46, 2], [0, 0, 1, 17], [45, 0, 1, 17]
      ],
      soft: [
        [6, 15, 7, 2],
        [5, 12, 4, 1], [11, 10, 3, 1], [16, 12, 4, 1], [22, 10, 4, 1],
        [28, 12, 3, 1], [33, 10, 4, 1], [38, 12, 5, 1]
      ],
      spikes: [],
      // 引导不预置，等玩家第一次被光照到才出现（目的 → 过程 → 结果）
      clue: [16, 12],
      ms: [[6,12,'g'],[14,14,'s'],[17,12,'g'],[31,14,'s'],[39,12,'g']],
      keys: [[6, 11], [23, 9], [39, 11]],
      exit: [42, 13],
      lights: [
        // 教学灯：从右边慢慢把视线挪到你身上——跑不掉，只能停下变成砖
        { type: 'cone', x: 352, y: 40, angle: 0.7, spread: 0.40, range: 580, track: true, speed: 0.5, amp: 0.1, phase: 0 },
        { type: 'cone', x: 576, y: 40, angle: Math.PI / 2, spread: 0.56, range: 640, amp: 0.28, speed: 0.55, phase: 0 },
        { type: 'cone', x: 1120, y: 40, angle: Math.PI / 2, spread: 0.50, range: 620, amp: 0.30, speed: 0.70, phase: 2.0 }
      ]
    },
    {
      id: 2, name: '点名', cols: 52,
      hint: '激光亮 0.9 秒、灭 1.3 秒。等它灭了再动。',
      spawn: [64, 456],
      hard: [
        [0, 15, 14, 2], [18, 15, 14, 2], [36, 15, 16, 2],
        [0, 0, 1, 17], [51, 0, 1, 17]
      ],
      soft: [
        [6, 12, 3, 1], [12, 10, 3, 1], [19, 12, 3, 1], [25, 10, 3, 1],
        [31, 12, 3, 1], [38, 11, 4, 1], [44, 12, 4, 1], [48, 10, 3, 1]
      ],
      spikes: [[21, 14, 3, 1], [42, 14, 2, 1]],
      keys: [[7, 11], [26, 9], [45, 11]],
      ms: [[7,12,'g'],[20,14,'s'],[26,10,'g'],[45,12,'g']],
      exit: [49, 13],
      lights: [
        { type: 'laser', x1: 608, y1: 464, x2: 992, y2: 464, period: 2.2, dur: 0.9, warn: 0.5, phase: 0 },
        { type: 'laser', x1: 1152, y1: 464, x2: 1504, y2: 464, period: 2.6, dur: 1.0, warn: 0.5, phase: 1.1 },
        { type: 'cone', x: 832, y: 40, angle: Math.PI / 2, spread: 0.50, range: 580, amp: 0.32, speed: 1.0, phase: 0 }
      ]
    },
    {
      id: 3, name: '空档', cols: 56,
      hint: '灯在找你的眼睛。闭上它，灯就从你身上滑过去。',
      spawn: [64, 456],
      hard: [
        [0, 15, 56, 2], [0, 0, 1, 17], [55, 0, 1, 17],
        [10, 11, 1, 4], [19, 12, 1, 3], [31, 11, 1, 4], [44, 12, 1, 3]
      ],
      soft: [
        [6, 11, 3, 1], [14, 9, 4, 1], [22, 12, 3, 1], [27, 10, 4, 1],
        [34, 12, 3, 1], [40, 9, 4, 1], [47, 11, 4, 1], [51, 13, 3, 1]
      ],
      spikes: [[17, 14, 2, 1], [30, 14, 2, 1], [36, 14, 2, 1]],
      ghosts: [[23, 12], [24, 12]], scars: [[33, 14]],
      ms: [[23,12,'g'],[28,10,'g'],[34,14,'s'],[41,9,'g']],
      keys: [[7, 10], [28, 10, 1], [41, 8]],
      exit: [52, 11],
      lights: [
        { type: 'cone', x: 288, y: 40, angle: Math.PI / 2, spread: 0.56, range: 540, amp: 0.34, speed: 1.05, phase: 0 },
        { type: 'cone', x: 832, y: 40, angle: Math.PI / 2, spread: 0.46, range: 520, amp: 0.42, speed: 1.35, phase: 1.4 },
        { type: 'cone', x: 1408, y: 40, angle: Math.PI / 2, spread: 0.54, range: 540, amp: 0.34, speed: 1.15, phase: 0.7 },
        { type: 'point', x: 1056, y: 424, range: 210, pulse: 1.9, phase: 0 }
      ]
    },
    {
      id: 4, name: '升格', cols: 44,
      hint: '一格一格往上。黑砖是台阶，也是掩体。',
      spawn: [64, 456],
      hard: [
        [0, 15, 44, 2], [0, 0, 1, 17], [43, 0, 1, 17]
      ],
      soft: [
        [4, 13, 3, 1], [9, 11, 3, 1], [14, 13, 3, 1], [19, 11, 3, 1],
        [24, 13, 3, 1], [29, 11, 3, 1], [33, 9, 6, 1]
      ],
      spikes: [[12, 14, 2, 1]],
      keys: [[10, 10], [25, 12], [35, 8, 2]],
      ms: [[10,11,'g'],[25,13,'g'],[20,14,'s'],[35,9,'g']],
      exit: [36, 7],
      lights: [
        { type: 'point', x: 448, y: 192, range: 250, pulse: 1.5, phase: 0 },
        { type: 'laser', x1: 720, y1: 320, x2: 720, y2: 480, period: 2.4, dur: 1.0, warn: 0.45, phase: 0.4 },
        { type: 'cone', x: 1184, y: 40, angle: Math.PI / 2, spread: 0.50, range: 460, amp: 0.30, speed: 1.2, phase: 0 }
      ]
    },
    {
      id: 5, name: '注销', cols: 60,
      hint: '灯、线、断崖一起上。你已经知道怎么活了。',
      spawn: [64, 456],
      hard: [
        [0, 15, 18, 2], [22, 15, 14, 2], [40, 15, 20, 2],
        [0, 0, 1, 17], [59, 0, 1, 17],
        [16, 13, 1, 2], [34, 12, 1, 3]
      ],
      soft: [
        [5, 12, 4, 1], [11, 10, 3, 1], [19, 11, 4, 1], [25, 12, 3, 1],
        [30, 10, 4, 1], [36, 11, 3, 1], [42, 12, 4, 1], [48, 10, 4, 1], [53, 12, 4, 1]
      ],
      spikes: [[26, 14, 3, 1], [45, 14, 2, 1]],
      ghosts: [[43, 12], [44, 12], [45, 12]], scars: [[39, 14]],
      ms: [[6,12,'g'],[31,10,'g'],[43,12,'g'],[50,10,'g'],[27,14,'s']],
      keys: [[6, 11], [31, 10, 1], [49, 9, 2]],
      exit: [57, 13],
      lights: [
        { type: 'cone', x: 256, y: 40, angle: Math.PI / 2, spread: 0.52, range: 560, amp: 0.34, speed: 1.45, phase: 0 },
        { type: 'cone', x: 768, y: 40, angle: Math.PI / 2, spread: 0.44, range: 540, amp: 0.42, speed: 1.65, phase: 2.0 },
        { type: 'laser', x1: 544, y1: 384, x2: 544, y2: 480, period: 1.9, dur: 0.75, warn: 0.4, phase: 0 },
        { type: 'laser', x1: 1280, y1: 464, x2: 1760, y2: 464, period: 2.4, dur: 0.9, warn: 0.45, phase: 0.8 },
        { type: 'point', x: 1120, y: 400, range: 190, pulse: 2.4, phase: 0.5 }
      ]
    }
  ];

  /* ------------------------- 音频（全合成，零资源） ------------------------- */
  const Audio = {
    ctx: null, master: null, noiseBuf: null, heat: null, muted: false,
    init() {
      if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.5;
      this.lp = this.ctx.createBiquadFilter();
      this.lp.type = 'lowpass';
      this.lp.frequency.value = 20000;
      this.master.connect(this.lp);
      this.lp.connect(this.ctx.destination);
      const len = this.ctx.sampleRate * 2;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.startAmbient();
      this.startHeat();
      document.addEventListener('visibilitychange', () => {
        if (!this.ctx) return;
        if (document.hidden) this.ctx.suspend(); else this.ctx.resume();
      });
    },
    startAmbient() {
      const c = this.ctx, g = c.createGain(); g.gain.value = 0.055;
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 320;
      const o1 = c.createOscillator(); o1.type = 'sine'; o1.frequency.value = 55;
      const o2 = c.createOscillator(); o2.type = 'sine'; o2.frequency.value = 82.4;
      o1.connect(lp); o2.connect(lp); lp.connect(g); g.connect(this.master);
      const lfo = c.createOscillator(); lfo.frequency.value = 0.09;
      const lg = c.createGain(); lg.gain.value = 0.028;
      lfo.connect(lg); lg.connect(g.gain);
      o1.start(); o2.start(); lfo.start();
    },
    startHeat() {
      const c = this.ctx, src = c.createBufferSource();
      src.buffer = this.noiseBuf; src.loop = true;
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1400; bp.Q.value = 0.8;
      const g = c.createGain(); g.gain.value = 0;
      src.connect(bp); bp.connect(g); g.connect(this.master); src.start();
      this.heat = g;
    },
    setMerged(on) {
      if (!this.lp) return;
      this.lp.frequency.setTargetAtTime(on ? 620 : 20000, this.ctx.currentTime, 0.07);
    },
    setHeat(v) { if (this.heat) this.heat.gain.setTargetAtTime(v * 0.16, this.ctx.currentTime, 0.06); },
    blip(freq, dur, type, vol, slide) {
      if (!this.ctx || this.muted) return;
      const c = this.ctx, t = c.currentTime;
      const o = c.createOscillator(), g = c.createGain();
      o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
      if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, slide), t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol || 0.2, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.02);
    },
    noise(dur, vol, freq) {
      if (!this.ctx || this.muted) return;
      const c = this.ctx, t = c.currentTime;
      const s = c.createBufferSource(); s.buffer = this.noiseBuf;
      const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq || 900; f.Q.value = 1.2;
      const g = c.createGain();
      g.gain.setValueAtTime(vol || 0.25, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      s.connect(f); f.connect(g); g.connect(this.master); s.start(t); s.stop(t + dur);
    },
    jump() { this.blip(420, 0.1, 'triangle', 0.16, 620); },
    dash() { this.noise(0.16, 0.20, 1800); this.blip(180, 0.12, 'sawtooth', 0.08, 90); },
    merge() { this.noise(0.14, 0.10, 480); this.blip(140, 0.16, 'sine', 0.10, 90); },
    // 完美融合：被照着的瞬间消失——一声上扬的"吸气"，随连击升高
    perfect(n) {
      const base = 520 + Math.min(6, n) * 55;
      this.blip(base, 0.16, 'sine', 0.13, base * 1.5);
      setTimeout(() => this.blip(base * 1.5, 0.22, 'triangle', 0.10), 55);
      this.noise(0.12, 0.05, 2400);
    },
    unmerge() { this.blip(300, 0.09, 'sine', 0.07, 420); },
    key() { this.blip(880, 0.09, 'sine', 0.20); setTimeout(() => this.blip(1320, 0.14, 'sine', 0.16), 70); },
    die() { this.blip(220, 0.4, 'sawtooth', 0.20, 60); this.noise(0.3, 0.16, 500); },
    curious() { this.blip(190, 0.22, 'sine', 0.10, 120); this.noise(0.14, 0.05, 700); },
    land() { this.noise(0.06, 0.09, 320); },
    win() { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => this.blip(f, 0.22, 'triangle', 0.14), i * 90)); },
    ui() { this.blip(660, 0.05, 'square', 0.07); }
  };

  /* ------------------------- DOM ------------------------- */
  const $ = (s) => document.querySelector(s);
  const cv = $('#cv'), ctx = cv.getContext('2d', { alpha: false });
  const lcan = document.createElement('canvas');
  const lctx = lcan.getContext('2d');
  const el = {
    hud: $('#hud'), lvPips: $('#lvPips'), hudKeys: $('#hudKeys'),
    expose: $('#expose'), exposeFill: $('#exposeFill'),
    status: $('#status'), fps: $('#fps'),
    scrTitle: $('#scrTitle'), scrPause: $('#scrPause'), scrClear: $('#scrClear'),
    lvList: $('#lvList'), touch: $('#touch'),
    clearMark: $('#clearMark'), btnNext: $('#btnNext'),
    csTime: $('#csTime'), csBest: $('#csBest'), combo: $('#combo')
  };

  /* ------------------------- 状态 ------------------------- */
  let DPR = Math.min(window.devicePixelRatio || 1, dprCap());
  let state = 'title';
  let level = null, levelIndex = 0, player = null;
  let cam = 0, shakeT = 0, shakeMag = 0, gameTime = 0, fx = 0;
  let particles = [];
  let bgGrad = null;
  let negT = 0;
  let waves = [];
  let waveCount = 0;
  let curious = null;
  let noisePat = null;
  let dirFlash = 0;
  let endT = 0, endingKind = 'light', runClean = true;
  // 完美融合（A）+ 氛围余韵（B）：在被注视的瞬间消失 = 卡准了；连击与余韵都是纯表现层
  let combo = 0, comboBest = 0, perfectFlash = 0;
  let memT = 0;
  let wakeT = 0;
  let memFreeze = false;   // 光"愣住"的状态：{L, t, ang}
  let save = { unlocked: 1, best: {}, depth: 0, lastTrace: null, lastEvents: null, ach: {} };
  const input = { left: false, right: false, jump: false, jumpEdge: false, dashEdge: false };
  // 清空所有按键状态与「本帧边沿」。切关/暂停/恢复时调用，避免旧输入残留触发意外跳跃/冲刺。
  function clearInputEdges() {
    input.left = input.right = input.jump = false;
    input.jumpEdge = false; input.dashEdge = false;
  }

  // 存档消毒：外部存档（旧版本 / 手动改写 / 配额异常）字段类型不可信。
  // 只接受白名单且类型正确的字段，任何异常字段回退默认值，避免 makeLevel 里 .map/.find 抛错。
  function sanitizeSave(o) {
    const out = { unlocked: 1, best: {}, depth: 0, lastTrace: null, lastEvents: null, ach: {} };
    if (!o || typeof o !== 'object' || Array.isArray(o)) return out;
    const finite = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
    out.unlocked = clamp(Math.floor(finite(o.unlocked, 1)), 1, LEVELS.length);
    out.depth = clamp(Math.floor(finite(o.depth, 0)), 0, LEVELS.length);
    // best：只保留数值型 [数字键, 有限数] 项
    if (o.best && typeof o.best === 'object' && !Array.isArray(o.best)) {
      for (const k of Object.keys(o.best)) {
        const v = o.best[k];
        if (/^\d+$/.test(k) && typeof v === 'number' && isFinite(v)) out.best[k] = v;
      }
    }
    // lastEvents：必须是数组，且每项都有可用的 u/v 数值；否则丢弃整项
    const validEvent = (e) => e && typeof e === 'object' &&
      typeof e.u === 'number' && isFinite(e.u) && typeof e.v === 'number' && isFinite(e.v);
    if (Array.isArray(o.lastEvents)) {
      const ev = o.lastEvents.filter(validEvent).map((e) => ({
        type: typeof e.type === 'string' ? e.type : 'hold', u: e.u, v: e.v
      }));
      out.lastEvents = ev.length ? ev : null;
    }
    // lastTrace：数组且每点都有 u/v 数值
    if (Array.isArray(o.lastTrace)) {
      const tr = o.lastTrace.filter(validEvent).map((e) => ({
        u: e.u, v: e.v, m: !!e.m
      }));
      out.lastTrace = tr.length > 2 ? tr : null;
    }
    // ach：只保留布尔/数字真值项
    if (o.ach && typeof o.ach === 'object' && !Array.isArray(o.ach)) {
      for (const k of Object.keys(o.ach)) if (o.ach[k]) out.ach[k] = 1;
    }
    return out;
  }
  let saveWarn = false;
  let migrated = false;
  try {
    // 迁移：新版读新键；新键为空时读旧版《暗隙》存档，然后写回新键并删旧键（一次性）
    let raw = localStorage.getItem(SAVE_KEY);
    if (!raw) { raw = localStorage.getItem(LEGACY_SAVE_KEY); if (raw) migrated = true; }
    if (raw) {
      const o = JSON.parse(raw);
      if (o && typeof o === 'object') {
        const clean = sanitizeSave(o);
        // 发现被污染的字段：记录一次告警并把消毒结果写回，避免下次重复加载坏数据
        const keys = ['unlocked', 'best', 'depth', 'lastTrace', 'lastEvents', 'ach'];
        const dirty = keys.some((k) => JSON.stringify(o[k]) !== JSON.stringify(clean[k]));
        save = clean;
        if (dirty) saveWarn = true;
      }
    }
  } catch (e) { saveWarn = true; }
  function persist() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) { saveWarn = true; } }
  if (migrated) {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); localStorage.removeItem(LEGACY_SAVE_KEY); } catch (e) { saveWarn = true; }
    if (typeof console !== 'undefined' && console.info) console.info('[NO SUCH PERSON] 已迁移旧版《暗隙》存档。');
  }
  if (saveWarn) {
    if (typeof console !== 'undefined' && console.warn) console.warn('[NO SUCH PERSON] 存档数据已消毒或不可用，部分进度可能已重置。');
    persist(); // 把消毒后的干净存档写回，避免下次重复加载坏数据
  }
  // 成就数据层：只记不舍。真正的 Steam 成就需在发行时用 Steamworks SDK 上报，
  // 这里先把达成状态落到本地存档，保证判定逻辑与文案一一对应。
  const ACH = {
    firstHide: '第一次伪装成砖', stare: '第一次让灯愣住', clean: '一路无痕走完一关',
    light: '成为灯', brick: '成为砖', shade: '无痕结局', allKeys: '集齐全部碎片'
  };
  function achieve(id) {
    if (!save.ach) save.ach = {};
    if (save.ach[id]) return;
    save.ach[id] = 1; persist();
  }

  /* ------------------------- 关卡构建 ------------------------- */
  function fillRect(grid, cols, [x, y, w, h], v) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const gx = x + i, gy = y + j;
      if (gx >= 0 && gx < cols && gy >= 0 && gy < ROWS) grid[gy][gx] = v;
    }
  }

  function makeLevel(def) {
    const cols = def.cols;
    const grid = [];
    for (let y = 0; y < ROWS; y++) grid.push(new Array(cols).fill(EMPTY));
    (def.hard || []).forEach((r) => fillRect(grid, cols, r, HARD));
    (def.soft || []).forEach((r) => fillRect(grid, cols, r, SOFT));
    // 上一局的三个瞬间：吸附到下方最近的实体砖格，避免浮在半空
    const wallTraces = (save.lastEvents || []).map((q) => {
      const gx = clamp(Math.floor(q.u * cols), 0, cols - 1);
      const gy = clamp(Math.floor(q.v * ROWS), 0, ROWS - 1);
      let bx = gx, by = ROWS - 1, found = false;
      // 先向下找该列的实体砖；整列是断崖时，向左右找最近的实体列
      for (let d = 0; d <= 6 && !found; d++) {
        for (const cx of [gx - d, gx + d]) {
          if (cx < 0 || cx >= cols) continue;
          for (let y = gy; y < ROWS; y++) {
            if (grid[y][cx] !== EMPTY) { bx = cx; by = y; found = true; break; }
          }
          if (found) break;
        }
      }
      return { x: bx * TILE, y: by * TILE, type: q.type, onSolid: found };
    });
    // 远景视差层：给平面世界一点纵深，避免平台读成浮空的 UI 条
    const parallax = [];
    {
      let s = (def.id || 1) * 9176 + 37;
      const rr = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
      const span = cols * TILE;
      for (let i = 0; i < 30; i++) {
        parallax.push({ x: rr() * (span + 200) - 100, y: 30 + rr() * 400, w: 24 + rr() * 130, h: 50 + rr() * 220, a: 0.035 + rr() * 0.055 });
      }
    }
    return {
      def, cols, rows: ROWS, grid, parallax,
      spikes: (def.spikes || []).map(([x, y, w, h]) => ({ x: x * TILE + 5, y: y * TILE + 14, w: w * TILE - 10, h: h * TILE - 14 })),
      keys: (def.keys || []).map(([x, y, flag]) => ({
        x: x * TILE + TILE / 2, y: y * TILE + TILE / 2, got: false,
        inWall: flag === 1, live: flag === 2, liveIn: 0,
        hx: x * TILE + TILE / 2, hy: (y + 1) * TILE + TILE / 2
      })),
      exit: { x: def.exit[0] * TILE, y: def.exit[1] * TILE, w: 40, h: 64 },
      spawn: { x: def.spawn[0], y: def.spawn[1] },
      lights: (function () {
        const ls = def.lights.map((L) => Object.assign({}, L));
        // 灯记得你上一局死在哪：离那个位置最近的锥光会更不安地扫动
        const death = (save.lastEvents || []).find((e) => e.type === 'death');
        if (death) {
          const dx = death.u * cols * TILE;
          let best = null, bd = 1e9;
          for (const L of ls) {
            if (L.type !== 'cone') continue;
            const d = Math.abs(L.x - dx);
            if (d < bd) { bd = d; best = L; }
          }
          if (best && bd < 520) {
            best.amp = Math.min(0.6, (best.amp || 0.3) + 0.16);
            best.phase = (best.phase || 0) + 0.7;
          }
        }
        return ls;
      })(),
      time: 0, deaths: 0, lockMsgT: 0, lockFlash: 0, marks: [], clueT: -1, trace: [], traceT: 0,
      prevTrace: save.lastTrace || null, prevEvents: save.lastEvents || null, wallTraces,
      events: [], holdT: 0, holdBest: 0, holdAt: null, events3: null,
    };
  }

  function val(cx, cy) {
    if (!level) return EMPTY;
    if (cx < 0 || cx >= level.cols || cy < 0 || cy >= level.rows) return EMPTY;
    return level.grid[cy][cx];
  }
  function isSolid(cx, cy) {
    if (!level) return true;
    if (cx < 0 || cx >= level.cols || cy < 0 || cy >= level.rows) return true;
    return level.grid[cy][cx] !== EMPTY;
  }

  function startLevel(i) {
    levelIndex = clamp(i, 0, LEVELS.length - 1);
    level = makeLevel(LEVELS[levelIndex]);
    if (levelIndex === 0) runClean = true;   // 每一轮从头开始记「有没有被光看见过」
    player = {
      x: level.spawn.x, y: level.spawn.y, w: 22, h: 24,
      vx: 0, vy: 0, face: 1, onGround: false, coyote: 0, jumpBuf: 0,
      dashT: 0, dashCd: 0, exposure: 0, alive: true, deadT: 0, trail: 0, _wasGround: false,
      merged: false, mergeT: 0, eye: 1, mergePop: 0, press: 0, holdT: 0
    };
    cam = clamp(player.x - VIEW_W / 2, 0, Math.max(0, level.cols * TILE - VIEW_W));
    particles = [];
    clearEffects(); curious = null; negT = 0; dirFlash = 0;
    combo = 0; perfectFlash = 0;   // 连击按关重置，最佳成绩保留在本局
    clearInputEdges();
    shakeT = 0; shakeMag = 0; gameTime = 0; fx = 0;
    state = 'play';
    memFreeze = false;
    el.scrTitle.classList.add('hide');
    el.scrPause.classList.add('hide');
    el.scrClear.classList.add('hide');
    el.hud.classList.remove('hide');
    buildLvPips();
    buildComboPips(); syncCombo();
    syncKeys();
    updateHud(true);
    showTouch();
  }

  /* ------------------------- 输入 ------------------------- */
  function onKeyDown(e) {
    const k = e.code;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].indexOf(k) >= 0) e.preventDefault();
    Audio.init();
    if (e.repeat) return;
    // 只有 play 态才写入移动/跳跃/冲刺输入。暂停时按键不得进入 input，避免恢复后残留。
    if (state === 'play') {
      if (k === 'ArrowLeft' || k === 'KeyA') input.left = true;
      if (k === 'ArrowRight' || k === 'KeyD') input.right = true;
      if (k === 'Space' || k === 'KeyW' || k === 'ArrowUp' || k === 'KeyJ') { input.jump = true; input.jumpEdge = true; }
      if (k === 'ShiftLeft' || k === 'ShiftRight' || k === 'KeyZ' || k === 'KeyK') input.dashEdge = true;
    }
    if (k === 'KeyR' && (state === 'play' || state === 'pause')) restartLevel();
    if (k === 'Escape' || k === 'KeyP') togglePause();
    if (k === 'KeyM') toggleMute();
    if (k === 'Enter' && state === 'clear') nextOrMenu();
  }
  function onKeyUp(e) {
    const k = e.code;
    if (k === 'ArrowLeft' || k === 'KeyA') input.left = false;
    if (k === 'ArrowRight' || k === 'KeyD') input.right = false;
    if (k === 'Space' || k === 'KeyW' || k === 'ArrowUp' || k === 'KeyJ') {
      input.jump = false;
      if (player && player.vy < -220) player.vy *= JCUT;
    }
  }
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  el.touch.querySelectorAll('.tbtn').forEach((b) => {
    const k = b.dataset.k;
    let pid = null;   // 记录按在这个按钮上的指针，避免多指互相覆盖
    const on = (e) => {
      e.preventDefault(); Audio.init();
      if (pid !== null) return;
      pid = (e.pointerId != null) ? e.pointerId : 1;
      // 捕获指针：手指滑出按钮后仍持续收到事件，不再因 pointerleave 断掉移动（手机上很致命）
      if (b.setPointerCapture && e.pointerId != null) { try { b.setPointerCapture(e.pointerId); } catch (err) {} }
      if (k === 'left') input.left = true;
      if (k === 'right') input.right = true;
      if (k === 'jump') { input.jump = true; input.jumpEdge = true; }
      if (k === 'dash') input.dashEdge = true;
    };
    const off = (e) => {
      e.preventDefault();
      if (pid !== null && e.pointerId != null && e.pointerId !== pid) return;  // 只响应最初那根手指
      pid = null;
      if (k === 'left') input.left = false;
      if (k === 'right') input.right = false;
      if (k === 'jump') { input.jump = false; if (player && player.vy < -220) player.vy *= JCUT; }
    };
    b.addEventListener('pointerdown', on);
    b.addEventListener('pointerup', off);
    b.addEventListener('pointercancel', off);
    // 不再监听 pointerleave：靠 setPointerCapture 保证滑出后仍有效
  });
  // 全局兜底只挂"异常结束"（cancel / 失焦），不挂 pointerup——否则多点触控松开跳键会误松方向键
  const releaseAll = () => { input.left = false; input.right = false; input.jump = false; };
  window.addEventListener('pointercancel', releaseAll);
  window.addEventListener('blur', releaseAll);

  function showTouch() {
    const touch = ('ontouchstart' in window) || navigator.maxTouchPoints > 0;
    el.touch.classList.toggle('hide', !touch);
  }

  /* ------------------------- 物理 ------------------------- */
  function moveX(p, dx) {
    p.x += dx;
    const y0 = Math.floor((p.y + 2) / TILE), y1 = Math.floor((p.y + p.h - 2) / TILE);
    if (dx > 0) {
      const cx = Math.floor((p.x + p.w - 0.01) / TILE);
      for (let cy = y0; cy <= y1; cy++) if (isSolid(cx, cy)) { p.x = cx * TILE - p.w; p.vx = 0; break; }
    } else if (dx < 0) {
      const cx = Math.floor(p.x / TILE);
      for (let cy = y0; cy <= y1; cy++) if (isSolid(cx, cy)) { p.x = (cx + 1) * TILE; p.vx = 0; break; }
    }
  }

  function moveY(p, dy) {
    p.y += dy;
    const x0 = Math.floor((p.x + 2) / TILE), x1 = Math.floor((p.x + p.w - 2) / TILE);
    if (dy > 0) {
      const cy = Math.floor((p.y + p.h - 0.01) / TILE);
      for (let cx = x0; cx <= x1; cx++) if (isSolid(cx, cy)) {
        p.y = cy * TILE - p.h; p.vy = 0;
        if (!p._wasGround) {              // 只在"真的刚落地"时触发一次
          p._wasGround = true;
          p.onGround = true;
          Audio.land();
          spawnDust(p.x + p.w / 2, p.y + p.h);
        }
        p.onGround = true;
        break;
      }
    } else if (dy < 0) {
      const cy = Math.floor(p.y / TILE);
      for (let cx = x0; cx <= x1; cx++) if (isSolid(cx, cy)) { p.y = (cy + 1) * TILE; p.vy = 0; break; }
    }
  }

  function rectsOverlap(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  // 是否贴着黑砖（脚下 / 左右）
  function touchSoft(p) {
    const x0 = Math.floor((p.x + 3) / TILE), x1 = Math.floor((p.x + p.w - 3) / TILE);
    if (p.onGround) {
      const by = Math.floor((p.y + p.h + 2) / TILE);
      for (let cx = x0; cx <= x1; cx++) if (val(cx, by) === SOFT) return true;
    }
    const cy0 = Math.floor((p.y + 4) / TILE), cy1 = Math.floor((p.y + p.h - 4) / TILE);
    const lx = Math.floor((p.x - 2) / TILE), rx = Math.floor((p.x + p.w + 2) / TILE);
    for (let cy = cy0; cy <= cy1; cy++) {
      if (val(lx, cy) === SOFT) return true;
      if (val(rx, cy) === SOFT) return true;
    }
    return false;
  }

  /* ------------------------- 光照 ------------------------- */
  function castRay(ox, oy, ang, maxD) {
    const dx = Math.cos(ang), dy = Math.sin(ang);
    let mx = Math.floor(ox / TILE), my = Math.floor(oy / TILE);
    const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
    const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
    const invX = dx !== 0 ? Math.abs(TILE / dx) : Infinity;
    const invY = dy !== 0 ? Math.abs(TILE / dy) : Infinity;
    let tMaxX = dx !== 0 ? ((dx > 0 ? (mx + 1) * TILE - ox : ox - mx * TILE) / Math.abs(dx)) : Infinity;
    let tMaxY = dy !== 0 ? ((dy > 0 ? (my + 1) * TILE - oy : oy - my * TILE) / Math.abs(dy)) : Infinity;
    if (isSolid(mx, my)) return 0;
    let t = 0;
    // 最长射程 640 px ÷ TILE 32 = 20 次轴向跨越；40 步留 2× 余量
    for (let i = 0; i < 40; i++) {
      if (tMaxX < tMaxY) { t = tMaxX; mx += stepX; tMaxX += invX; }
      else { t = tMaxY; my += stepY; tMaxY += invY; }
      if (t > maxD) return maxD;
      if (isSolid(mx, my)) return t;
    }
    return maxD;
  }

  function coneAngle(L, t) {
    const natural = L.angle + Math.sin(t * L.speed + L.phase) * L.amp;
    if (curious && curious.L === L) {
      // 停顿：完全静止，不抖。停够之后用 0.9 s 平滑回到原本的摆动轨道
      if (curious.hold > 0) return curious.ang;
      const k = Math.min(1, 1 - curious.fade / 0.9);
      return curious.ang + (natural - curious.ang) * k;
    }
    // 教学灯：2.2 s 内把视线从初始方向平滑摆到你身上（跑不掉，只能停住）
    if (L.track && !L._tutDone && player && player.alive) {
      const px = player.x + player.w / 2, py = player.y + player.h / 2;
      const want = Math.atan2(py - L.y, px - L.x);
      const tt = Math.min(1, level.time / 2.2);
      const k = tt * tt * (3 - 2 * tt);
      return L.angle + (want - L.angle) * k;
    }
    return natural;
  }

  // 灯发现"猎物刚还在"—— 停下、眯起、找一下
  function noticeLight() {
    if (curious) return;
    const p = player;
    const cx = p.x + p.w / 2, cy = p.y + p.h / 2;
    for (let i = 0; i < level.lights.length; i++) {
      const L = level.lights[i];
      if (L.type !== 'cone') continue;
      if (!litBy(L, gameTime, cx, cy)) continue;
      curious = { L: L, ang: coneAngle(L, gameTime), hold: 3.6, fade: 0.9 };
      if (L.track) L._tutDone = true;   // 教学灯演过一次就不再追你
      achieve('stare');
      if (Audio.curious) Audio.curious();
      return;
    }
  }
  function pointRange(L, t) {
    const k = L.pulse ? 0.82 + 0.18 * Math.sin(t * L.pulse + L.phase) : 1;
    return L.range * k;
  }
  function laserState(L, t) {
    const per = L.period;
    let tt = (t + (L.phase || 0)) % per;
    if (tt < 0) tt += per;
    return { on: tt < L.dur, warn: tt > per - (L.warn || 0.45) && tt >= L.dur };
  }
  function laserSeg(L) {
    const dx = L.x2 - L.x1, dy = L.y2 - L.y1;
    const len = Math.hypot(dx, dy) || 1;
    const ang = Math.atan2(dy, dx);
    const d = Math.min(len, castRay(L.x1, L.y1, ang, len));
    return { x1: L.x1, y1: L.y1, x2: L.x1 + Math.cos(ang) * d, y2: L.y1 + Math.sin(ang) * d };
  }
  function segRectHit(x1, y1, x2, y2, r) {
    let t0 = 0, t1 = 1;
    const dx = x2 - x1, dy = y2 - y1;
    const p = [-dx, dx, -dy, dy];
    const q = [x1 - r.x, r.x + r.w - x1, y1 - r.y, r.y + r.h - y1];
    for (let i = 0; i < 4; i++) {
      if (Math.abs(p[i]) < 1e-9) { if (q[i] < 0) return false; }
      else {
        const t = q[i] / p[i];
        if (p[i] < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
        else { if (t < t0) return false; if (t < t1) t1 = t; }
      }
    }
    return true;
  }

  function litBy(L, t, px, py) {
    if (L.type === 'laser') {
      const st = laserState(L, t);
      if (!st.on) return false;
      const s = laserSeg(L);
      return segRectHit(s.x1, s.y1, s.x2, s.y2, { x: px - 10, y: py - 12, w: 20, h: 24 });
    }
    const dx = px - L.x, dy = py - L.y;
    const d = Math.hypot(dx, dy);
    if (L.type === 'cone') {
      if (d > L.range * 0.97) return false;
      const a = Math.atan2(dy, dx);
      if (Math.abs(angDiff(a, coneAngle(L, t))) > L.spread / 2 - 0.02) return false;
      return castRay(L.x, L.y, a, d + 2) >= d - 1;
    }
    const r = pointRange(L, t) * 0.97;
    if (d > r) return false;
    return castRay(L.x, L.y, Math.atan2(dy, dx), d + 2) >= d - 1;
  }

  function playerLit() {
    if (!player) return false;
    const p = player;
    const cx = p.x + p.w / 2, cy = p.y + p.h / 2;
    for (let i = 0; i < level.lights.length; i++) {
      const L = level.lights[i];
      if (L.type === 'laser') { if (litBy(L, gameTime, cx, cy)) return true; continue; }
      if (litBy(L, gameTime, cx, cy)) return true;
      if (litBy(L, gameTime, p.x + 3, p.y + 3)) return true;
      if (litBy(L, gameTime, p.x + p.w - 3, p.y + 3)) return true;
      if (litBy(L, gameTime, p.x + 3, p.y + p.h - 3)) return true;
      if (litBy(L, gameTime, p.x + p.w - 3, p.y + p.h - 3)) return true;
    }
    return false;
  }

  /* ------------------------- 粒子 ------------------------- */
  function burst(x, y, color, n) {
    n = n || 18;
    for (let i = 0; i < n; i++) {
      const a = rnd(0, Math.PI * 2), s = rnd(40, 260);
      particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 60, life: rnd(0.3, 0.8), max: 0.8, c: color, r: rnd(1.2, 3.2), g: 900 });
    }
  }
  function spawnDust(x, y) {
    for (let i = 0; i < 5; i++) {
      particles.push({ x: x + rnd(-8, 8), y, vx: rnd(-40, 40), vy: rnd(-60, -10), life: rnd(0.2, 0.4), max: 0.4, c: 'rgba(255,255,255,.85)', r: rnd(0.8, 1.8), g: 300 });
    }
  }
  function spawnTrail() {
    const p = player;
    particles.push({ x: p.x + p.w / 2, y: p.y + p.h / 2 + rnd(-6, 6), vx: -p.face * rnd(20, 90), vy: rnd(-20, 20), life: 0.3, max: 0.3, c: 'rgba(255,255,255,1)', r: rnd(1.5, 3), g: 0 });
  }
  function updateParticles(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const q = particles[i];
      q.life -= dt;
      if (q.life <= 0) { particles.splice(i, 1); continue; }
      q.vy += q.g * dt;
      q.x += q.vx * dt; q.y += q.vy * dt;
      q.vx *= 0.98;
    }
  }

  // 波纹（影压）与烧痕的生命周期：旧版只 push 不衰减，波纹永久定格、数组无上限增长。
  // 统一在这里递减 t 并回收；waveCount 是累计计数（供调试观察），不随回收减少。
  const WAVE_CAP = 64;
  // 即时裁剪：所有波纹都经此加入，避免同一步内 push 多条时暂时越过硬上限
  function pushWave(w) {
    waves.push(w); waveCount++;
    if (waves.length > WAVE_CAP) waves.splice(0, waves.length - WAVE_CAP);
  }
  function updateEffects(dt) {
    if (perfectFlash > 0) perfectFlash = Math.max(0, perfectFlash - dt);
    for (let i = waves.length - 1; i >= 0; i--) {
      waves[i].t -= dt;
      if (waves[i].t <= 0) waves.splice(i, 1);
    }
    if (waves.length > WAVE_CAP) waves.splice(0, waves.length - WAVE_CAP);
    if (level) {
      for (let i = level.marks.length - 1; i >= 0; i--) {
        level.marks[i].t -= dt;
        if (level.marks[i].t <= 0) level.marks.splice(i, 1);
      }
    }
  }
  function clearEffects() { waves = []; waveCount = 0; }

  /* ------------------------- 逻辑 ------------------------- */
  function die(reason) {
    const p = player;
    if (!p.alive) return;
    p.alive = false; p.deadT = 0.7; p.vx = 0; p.vy = 0; p.dashT = 0; p.merged = false;
    combo = 0;   // 被抓到，连击中断
    Audio.setMerged(false);
    level.deaths++;
    level.events.push({ type: 'death', u: clamp((p.x + p.w / 2) / (level.cols * TILE), 0, 1), v: clamp((p.y + p.h / 2) / (level.rows * TILE), 0, 1) });
    shakeT = 0.35; shakeMag = 9;
    Audio.die();
    burst(p.x + p.w / 2, p.y + p.h / 2, 'rgba(255,255,255,1)', 26);
    if (reason === 'light') {
      burst(p.x + p.w / 2, p.y + p.h / 2, 'rgba(0,0,0,.9)', 14);
      if (FX.burn) {
        negT = 0.12;
        level.marks.push({ x: p.x, y: p.y, w: p.w, h: p.h, t: 6, max: 6 });
        if (level.marks.length > 8) level.marks.shift();
      }
    }
    updateHud(true);
  }

  function respawn() {
    const p = player;
    p.x = level.spawn.x; p.y = level.spawn.y;
    p.vx = 0; p.vy = 0; p.exposure = 0; p.dashT = 0; p.dashCd = 0;
    p.alive = true; p.deadT = 0; p.onGround = false; p.coyote = 0; p.jumpBuf = 0;
    p.merged = false; p.mergeT = 0; p.eye = 1; p.press = 0; p._wasGround = false;
    // 重生只清"边沿"（避免一复活就自动跳/冲），保留按住的方向——按住右键穿过死亡应继续走
    input.jumpEdge = false; input.dashEdge = false;
  }

  function restartLevel() {
    const keepDeaths = level ? level.deaths : 0;
    startLevel(levelIndex);
    if (level) level.deaths = keepDeaths;
    updateHud(true);
  }

  // 暴露致死时间：随进度收紧（越往后越短 = 越难）。第一关最松 ~1.0s，第五关 0.4s。
  // 旧版 1.0→0.6 一次收紧 40% 并同时上激光，导致第一关到第二关难度跳变过陡；现改为 1.0→0.7→0.55→0.45→0.4。
  function exposureSec() {
    return [1.0, 0.7, 0.55, 0.45, 0.4][levelIndex] || 0.5;
  }

  function step(dt) {
    if (state !== 'play') return;
    gameTime += dt;
    level.time += dt;
    fx = Math.max(0, fx - dt * 3);
    if (shakeT > 0) shakeT -= dt;
    updateEffects(dt);

    const p = player;

    if (negT > 0) negT -= dt;
    if (!p.alive) {
      p.deadT -= dt;
      if (p.deadT <= 0) respawn();
      updateParticles(dt);
      updateCamera(dt);
      return;
    }

    // 采样玩家真实走过的路（记忆演出的素材，不是通用动画）
    level.traceT -= dt;
    if (level.traceT <= 0 && p.alive) {
      level.traceT = 0.09;
      level.trace.push({
        u: clamp((p.x + p.w / 2) / (level.cols * TILE), 0, 1),
        v: clamp((p.y + p.h / 2) / (level.rows * TILE), 0, 1),
        m: p.merged
      });
      if (level.trace.length > 240) level.trace.shift();
    }
    if (p.jumpBuf > 0) p.jumpBuf -= dt;
    if (p.coyote > 0) p.coyote -= dt;
    if (p.dashCd > 0) p.dashCd -= dt;
    if (p.mergePop > 0) p.mergePop -= dt;
    if (level.lockFlash > 0) level.lockFlash -= dt;
    if (dirFlash > 0) dirFlash -= dt;
    if (level.clueT >= 0 && level.clueT < 1) level.clueT = Math.min(1, level.clueT + dt * 1.6);
    if (curious) {
      if (curious.hold > 0) curious.hold -= dt;
      else { curious.fade -= dt; if (curious.fade <= 0) curious = null; }
    }

    if (input.jumpEdge) { p.jumpBuf = JBUF; input.jumpEdge = false; }
    if (input.dashEdge) {
      input.dashEdge = false;
      if (p.dashCd <= 0) {
        p.dashT = DASH_T; p.dashCd = DASH_CD; p.vy = 0;
        level.events.push({ type: 'dash', u: clamp((p.x + p.w / 2) / (level.cols * TILE), 0, 1), v: clamp((p.y + p.h / 2) / (level.rows * TILE), 0, 1) });
        if (input.left) p.face = -1; else if (input.right) p.face = 1;
        Audio.dash();
      }
    }

    const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);

    if (p.dashT > 0) {
      p.dashT -= dt;
      p.vx = p.face * DASH_V;
      p.vy *= 0.25;
      p.trail -= dt;
      if (p.trail <= 0) { spawnTrail(); p.trail = 0.03; }
    } else {
      if (dir !== 0) {
        p.vx += dir * ACC * dt;
        p.vx = clamp(p.vx, -RUN, RUN);
        p.face = dir;
      } else {
        const s = Math.sign(p.vx);
        p.vx -= s * FRIC * dt;
        if (Math.sign(p.vx) !== s) p.vx = 0;
      }
      p.vy += GRAV * dt;
      if (p.vy > 1400) p.vy = 1400;
    }

    if (p.jumpBuf > 0 && (p.onGround || p.coyote > 0)) {
      p.vy = -JUMP_V; p.jumpBuf = 0; p.coyote = 0; p.onGround = false; p._wasGround = false;
      Audio.jump(); spawnDust(p.x + p.w / 2, p.y + p.h);
    }

    const wasGround = p.onGround;
    p.onGround = false;
    p._wasGround = wasGround;
    moveX(p, p.vx * dt);
    moveY(p, p.vy * dt);
    if (!p.onGround && p.vy >= 0) {
      const fy = p.y + p.h;
      const x0 = Math.floor((p.x + 2) / TILE), x1 = Math.floor((p.x + p.w - 2) / TILE);
      const cy = Math.floor((fy + 1) / TILE);
      for (let cx = x0; cx <= x1; cx++) if (isSolid(cx, cy) && fy + 1 >= cy * TILE) { p.onGround = true; break; }
    }
    if (wasGround && !p.onGround && p.vy >= 0) p.coyote = COYOTE;

    // ---- 融合：贴着黑砖 + 基本静止 0.08s ----
    const still = Math.abs(p.vx) < MERGE_V;
    const canMerge = p.onGround && still && touchSoft(p);
    if (p.merged) {
      if (!canMerge) {
        p.merged = false; Audio.unmerge(); Audio.setMerged(false);
        if (FX.pressure) { pushWave({ x: p.x + p.w / 2, y: p.y + p.h / 2, t: 0.34, dur: 0.34, from: 8, to: 54 }); }
      }
    } else {
      if (canMerge) {
        p.mergeT += dt;
        if (p.mergeT >= MERGE_T) {
          const wasLit = playerLit();
          p.merged = true; p.mergeT = 0; p.mergePop = 0.22;
          Audio.merge(); Audio.setMerged(true);
          if (FX.pressure) { pushWave({ x: p.x + p.w / 2, y: p.y + p.h / 2, t: 0.16, dur: 0.16, from: 74, to: 8 }); }
          // 完美融合：在被注视的那一瞬间停止 —— 不是躲开光，是当着它的面消失。
          // wasLit 为真即判定，与 noticeLight（灯愣住）同一个瞬间，不新增时机系统。
          if (wasLit) {
            noticeLight();
            combo++; if (combo > comboBest) comboBest = combo;
            perfectFlash = 0.42;
            Audio.perfect(combo);
            if (FX.pressure) { pushWave({ x: p.x + p.w / 2, y: p.y + p.h / 2, t: 0.42, dur: 0.42, from: 22, to: 120 }); }
            burst(p.x + p.w / 2, p.y + p.h / 2, 'rgba(255,255,255,1)', 20);
            updateHud(true);
          } else {
            // 普通融合（没被照着）不断连击——只有死亡和被照满才断，避免把"安全融合"惩罚成失败
          }
          burst(p.x + p.w / 2, p.y + p.h / 2, 'rgba(255,255,255,.9)', 8);
        }
      } else p.mergeT = 0;
    }
    // 眼睛闭合与身体压平加速：原 0.0005 需 ~0.39s，比 0.08s 的融合判定慢近 5 倍（"按停了画面还在变形"）。
    // 0.0000001 → 95% 约 0.22s，跟手且与 mergePop 对齐。
    p.eye = lerp(p.eye, p.merged ? 0 : 1, 1 - Math.pow(0.0000001, dt));
    // 让手替他记：上局憋过的地方伪装更快，死过的地方更难冷静。
    // 三档按"目标时间"重标定（rate = 0.05^(1/t)）：基准 0.19s、憋过 0.15s、死过 0.34s。
    // 整体比旧版（0.31/0.37/0.43s）更快更跟手，且三档差距可感知（旧版仅差 ~0.1s）。
    let memRate = 1.42e-7;
    if (level.prevEvents) {
      const px = p.x + p.w / 2, py = p.y + p.h / 2;
      for (let i = 0; i < level.prevEvents.length; i++) {
        const q = level.prevEvents[i];
        const dx = px - q.u * level.cols * TILE, dy = py - q.v * level.rows * TILE;
        if (dx * dx + dy * dy > 56 * 56) continue;
        if (q.type === 'hold') memRate = 2.12e-9;
        else if (q.type === 'death') memRate = 1.49e-4;
      }
    }
    p.memRate = memRate;
    p.press = lerp(p.press, p.merged ? 1 : 0, 1 - Math.pow(memRate, dt));
    if (p.merged) {
      p.holdT += dt;
      if (p.holdT > level.holdBest) {
        level.holdBest = p.holdT;
        level.holdAt = { u: clamp((p.x + p.w / 2) / (level.cols * TILE), 0, 1), v: clamp((p.y + p.h / 2) / (level.rows * TILE), 0, 1) };
      }
    } else p.holdT = 0;

    // ---- 危险 ----
    const body = { x: p.x + 4, y: p.y + 6, w: p.w - 8, h: p.h - 6 };
    for (let i = 0; i < level.spikes.length; i++) {
      if (rectsOverlap(body, level.spikes[i])) { die('spike'); return; }
    }
    if (p.y > level.rows * TILE + 120) { die('fall'); return; }

    const lit = p.merged ? false : playerLit();
    if (lit && level.def.clue && level.clueT < 0) level.clueT = 0;
    if (lit) {
      p.exposure = Math.min(1, p.exposure + dt / exposureSec());
      if (p.exposure > 0.1) runClean = false;   // 被光看到，就再也不是「无痕」了
      if (p.exposure >= 1) {
        if (levelIndex === 0 && !level._mercy) {
          // 教学关免死一次：灯"被吓退"愣住 3.6 s，给你一口喘息看清"停住"这件事
          level._mercy = true;
          p.exposure = 0;
          negT = 0.16;
          const L = level.lights.find((x) => x.track) || level.lights[0];
          if (L && L.type === 'cone' && !curious) curious = { L, ang: coneAngle(L, gameTime), hold: 3.6, fade: 0.9 };
          if (Audio.curious) Audio.curious();
        } else { die('light'); return; }
      }
      if (Math.random() < dt * 24) burst(p.x + p.w / 2 + rnd(-9, 9), p.y + rnd(0, p.h), 'rgba(255,255,255,1)', 1);
    } else {
      p.exposure = Math.max(0, p.exposure - EXP_DN * (p.merged ? 3 : 1) * dt);
    }
    Audio.setHeat(p.exposure);

    // ---- 碎片 ----
    for (let i = 0; i < level.keys.length; i++) {
      const k = level.keys[i];
      if (k.got) continue;
      const kdx = (p.x + p.w / 2) - k.x, kdy = (p.y + p.h / 2) - k.y;
      const d2 = kdx * kdx + kdy * kdy;

      // 活碎片：你一露出眼睛，它就缩回砖里；你融进去，它才慢慢探出来
      if (k.live && FX.shard) {
        const near = d2 < 110 * 110;
        const wantHide = near && !p.merged;
        k.liveIn = lerp(k.liveIn, wantHide ? 1 : 0, 1 - Math.pow(0.0012, dt));
        if (k.liveIn > 0.5) continue;
      }

      if (k.inWall || k.live) {
        if (!p.merged || d2 > 42 * 42) continue;
      } else if (d2 > 26 * 26) continue;
      k.got = true;
      dirFlash = 0.45;
      Audio.key();
      burst(k.x, k.y, 'rgba(255,255,255,1)', k.inWall ? 30 : 22);
      if (FX.pressure) { pushWave({ x: k.x, y: k.y, t: 0.3, dur: 0.3, from: 6, to: 46 }); }
      syncKeys(); updateHud(true);
    }

    // ---- 出口 ----
    if (keysLeft() === 0 && rectsOverlap(body, level.exit)) { clearLevel(); return; }
    if (keysLeft() > 0 && rectsOverlap(body, level.exit)) {
      level.lockMsgT -= dt;
      if (level.lockMsgT <= 0) { level.lockFlash = 0.55; level.lockMsgT = 0.75; }
    }

    // ---- 结局分歧：集齐碎片后不去开门、而是伪装着不动，就慢慢融回墙里（成为砖）----
    // 末关判定必须按当前模式取局部进度：旧版用全局 levelIndex，导致玩过战役第5关后
    // 进 run 模式任意房间都能误触发 brick，而全新会话进 run 又永远触发不了。
    const isFinalStage = levelIndex === LEVELS.length - 1;
    if (isFinalStage && keysLeft() === 0 && !rectsOverlap(body, level.exit)) {
      level.stayT = p.merged ? (level.stayT || 0) + dt : 0;
      if (level.stayT >= 5) { triggerBrick(); return; }
    } else if (level.stayT) level.stayT = 0;

    updateParticles(dt);
    updateCamera(dt);
  }

  function keysLeft() {
    let n = 0;
    for (let i = 0; i < level.keys.length; i++) if (!level.keys[i].got) n++;
    return n;
  }

  function updateCamera(dt) {
    // 相机跟随：0.001→0.00005 让 95% 收敛从 0.43s 缩到约 0.30s；转身前瞻 40→20 减弱目标跳变（原 80px）
    const target = clamp(player.x + player.w / 2 - VIEW_W / 2 + player.face * 20, 0, Math.max(0, level.cols * TILE - VIEW_W));
    cam = lerp(cam, target, 1 - Math.pow(0.00005, dt));
  }

  function clearLevel() {
    // 记忆跨房间/跨关卡都保留：这一局走过的路 + 三个瞬间
    const keep = [];
    for (let i = 0; i < level.trace.length; i += 3) keep.push(level.trace[i]);
    save.lastTrace = keep.length > 2 ? keep : null;
    const ev = level.events;
    let d = null, sh = null;
    for (let i = 0; i < ev.length; i++) {
      if (ev[i].type === 'death') d = ev[i];
      if (ev[i].type === 'dash') sh = ev[i];
    }
    level.events3 = [
      d ? { type: 'death', u: d.u, v: d.v } : { type: 'hold', u: 0.25, v: 0.85 },
      level.holdAt ? { type: 'hold', u: level.holdAt.u, v: level.holdAt.v } : { type: 'hold', u: 0.55, v: 0.7 },
      sh ? { type: 'dash', u: sh.u, v: sh.v } : { type: 'dash', u: 0.9, v: 0.8 }
    ];
    save.lastEvents = level.events3;
    save.depth = Math.max(save.depth, Math.min(LEVELS.length, levelIndex + 1));
    const prevBest = save.best[levelIndex];
    const isRecord = !prevBest || level.time < prevBest;
    if (isRecord) save.best[levelIndex] = level.time;
    save.unlocked = Math.max(save.unlocked, Math.min(LEVELS.length, levelIndex + 2));
    persist();
    showClearStats(isRecord, sh !== null, comboBest);
    el.hud.classList.add('hide');
    el.touch.classList.add('hide');
    el.scrClear.classList.add('hide');
    Audio.win();
    Audio.setHeat(0);

    // 战役模式：记忆演出期间 step() 不跑，白闪会卡住不衰减，所以不设 fx
    if (levelIndex === LEVELS.length - 1) {
      endingKind = runClean ? 'shade' : 'light';
      achieve(endingKind);
      state = 'ending'; endT = 3.4;
    }
    else { state = 'memory'; memT = 2.4; }
  }

  // 成为砖：不走进门，选择融回墙里
  function triggerBrick() {
    endingKind = 'brick';
    achieve('brick');
    save.depth = Math.max(save.depth, LEVELS.length);
    persist();
    el.hud.classList.add('hide');
    el.touch.classList.add('hide');
    el.scrClear.classList.add('hide');
    Audio.setHeat(0);
    state = 'ending'; endT = 3.4;
  }

  function nextOrMenu() {
    Audio.ui();
    if (levelIndex === LEVELS.length - 1) { toTitle(); return; }
    startLevel(levelIndex + 1);
  }

  /* ------------------------- 渲染 ------------------------- */
  function resizeCanvas() {
    DPR = Math.min(window.devicePixelRatio || 1, dprCap());
    cv.width = Math.round(VIEW_W * DPR);
    cv.height = Math.round(VIEW_H * DPR);
    lcan.width = Math.round(VIEW_W * DPR);
    lcan.height = Math.round(VIEW_H * DPR);
    // 画布尺寸变化会重置上下文；渐变缓存按旧 ctx 建，需随之失效
    if (level && level.lights) {
      for (let i = 0; i < level.lights.length; i++) level.lights[i]._fanGrad = null;
    }
  }

  // 一次性生成 128×128 灰度颗粒，multiply 叠加，只压暗不染色
  function ensureNoise() {
    if (noisePat !== null) return noisePat;
    try {
      const c = document.createElement('canvas');
      c.width = c.height = 128;
      const g = c.getContext('2d');
      const d = g.createImageData(128, 128);
      for (let i = 0; i < d.data.length; i += 4) {
        const v = 234 + Math.floor(Math.random() * 22);
        d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
        d.data[i + 3] = 255;
      }
      g.putImageData(d, 0, 0);
      noisePat = ctx.createPattern(c, 'repeat');
    } catch (e) { noisePat = false; }
    return noisePat;
  }

  // 记忆演出：回放玩家本关真实走过的路，然后让这条路的末端长出一盏灯。
  // 一镜因果，不解释、不猜谜 —— 玩家认得自己刚做过的事。
  // 三种事件的图形，全部复用玩家在游戏里已经见过的视觉：
  // 烧痕（死过）／闭眼砖屑（憋住过）／冲刺拖尾（冲过去）
  function drawEventMark(mx, my, type, a, ink, dark) {
    ctx.save();
    ctx.globalAlpha = a;
    if (type === 'death') {
      const g = ctx.createRadialGradient(mx, my, 1, mx, my, 15);
      g.addColorStop(0, 'rgba(255,255,255,.95)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(mx, my, 15, 0, Math.PI * 2); ctx.fill();
    } else if (type === 'hold') {
      ctx.fillStyle = ink;
      ctx.fillRect(mx - 6, my - 6, 12, 12);
      ctx.fillStyle = dark;
      ctx.fillRect(mx - 3.5, my, 3, 1);
      ctx.fillRect(mx + 1, my, 3, 1);
    } else {
      ctx.strokeStyle = ink;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(mx - 10, my); ctx.lineTo(mx + 10, my);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawMemoryStage(k, invert) {
    const W = 480, H = 250, X = (VIEW_W - W) / 2, Y = (VIEW_H - H) / 2;
    const ink = invert ? '#101216' : '#f2f3f4';
    const soft = invert ? 'rgba(16,18,22,.35)' : 'rgba(242,243,244,.35)';
    ctx.save();
    ctx.fillStyle = invert ? '#e8eaec' : '#0e1013';
    ctx.fillRect(X, Y, W, H);
    ctx.strokeStyle = invert ? 'rgba(0,0,0,.18)' : 'rgba(255,255,255,.18)';
    ctx.lineWidth = 1;
    ctx.strokeRect(X + 0.5, Y + 0.5, W - 1, H - 1);

    const px = (u) => X + 34 + u * (W - 68);
    const py = (v) => Y + 34 + v * (H - 68);
    const tr = level.trace || [];
    const reveal = clamp(k / 0.66, 0, 1);
    const n = Math.max(1, Math.floor(tr.length * reveal));

    // 描出这一局走过的路；伪装过的点留一块闭眼砖屑
    if (tr.length > 1) {
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1.5;
      ctx.globalAlpha = 0.22;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const q = tr[i];
        if (i === 0) ctx.moveTo(px(q.u), py(q.v));
        else ctx.lineTo(px(q.u), py(q.v));
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
      for (let i = 0; i < n; i += 7) {
        if (!tr[i].m) continue;
        ctx.fillStyle = ink;
        ctx.fillRect(px(tr[i].u) - 2.5, py(tr[i].v) - 2.5, 5, 5);
        ctx.fillStyle = invert ? '#e8eaec' : '#0e1013';
        ctx.fillRect(px(tr[i].u) - 1.5, py(tr[i].v), 3, 0.8);
      }
    }

    // 三个玩家一定记得的瞬间，依次亮起。不是坐标曲线，是「我死过 / 我憋过 / 我冲过去」
    const marks = level.events3 || [];
    const dark = invert ? '#e8eaec' : '#0e1013';
    for (let i = 0; i < marks.length; i++) {
      const mm = marks[i];
      const on = clamp((k - (0.24 + i * 0.17)) / 0.14, 0, 1);
      if (on <= 0) continue;
      drawEventMark(px(mm.u), py(mm.v), mm.type, on, ink, dark);
    }

    // 因果：路的末端长出一盏灯，灯照回起点 —— 你出去，就成了它
    if (k > 0.72) {
      const a = clamp((k - 0.72) / 0.24, 0, 1);
      const last = tr[n - 1] || { u: 0.5, v: 0.5 };
      const first = tr[0] || { u: 0.1, v: 0.8 };
      const lx = px(last.u), ly = py(last.v) - 24;
      ctx.globalAlpha = a * 0.30;
      ctx.fillStyle = ink;
      ctx.beginPath();
      ctx.moveTo(lx, ly);
      ctx.lineTo(px(first.u) - 30, py(first.v) + 16);
      ctx.lineTo(px(first.u) + 30, py(first.v) + 16);
      ctx.closePath(); ctx.fill();
      ctx.globalAlpha = a;
      ctx.strokeStyle = ink;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(lx, ly, 13, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = invert ? '#101216' : '#ffffff';
      ctx.beginPath(); ctx.arc(lx + 3, ly + 4, 7, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  // 开场：上一盏灯闭上眼，你从砖里睁开眼。不写字，不解释。
  function drawWake(k) {
    const cx = VIEW_W / 2;
    // 醒来的"你"必须画在真实出生点，否则演出的位置与开局玩家位置不连续（原来在屏幕正中，开局在左下）
    const sp = (typeof LEVELS !== 'undefined' && LEVELS[0] && LEVELS[0].spawn) ? LEVELS[0].spawn : null;
    const bx = sp ? Math.round(sp[0] + 11) : cx;          // 玩家中心 x（w≈22）
    const byC = sp ? Math.round(sp[1] + 12) : VIEW_H * 0.70; // 玩家中心 y（h≈24）
    const a = (x, y) => clamp((k - x) / (y - x), 0, 1);
    ctx.save();
    // 灯与它的光锥（前半段）：灯必须在你正上方，否则"灯低头照着你"的因果会断成
    // "灯照着空地、旁边有个人在睁眼"。故灯与光锥都锚到出生点 x（bx），而非屏幕中心。
    const lampX = bx, lampY = Math.max(56, byC - 210);
    const lampOut = 1 - a(0.34, 0.58);
    if (lampOut > 0) {
      ctx.globalAlpha = lampOut;
      ctx.fillStyle = 'rgba(255,255,255,.10)';
      ctx.beginPath();
      ctx.moveTo(lampX, lampY);
      ctx.lineTo(lampX - 150, VIEW_H * 0.86);
      ctx.lineTo(lampX + 150, VIEW_H * 0.86);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(lampX, lampY, 20 - 6 * a(0.30, 0.52), 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(lampX + 5, lampY + 5, 9, 0, Math.PI * 2); ctx.fill();
    }
    // 砖里睁开的两只眼（后半段）
    const wakeIn = a(0.58, 0.78);
    if (wakeIn > 0) {
      ctx.globalAlpha = wakeIn;
      // 用真实出生点坐标 bx/byC，演出结束时"你"就留在那里，切进游戏不再跳位
      ctx.fillStyle = '#0a0a0c';
      roundRect(bx - 11, byC - 12, 22, 24, 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.30)';
      ctx.fillRect(bx - 9, byC - 12, 18, 2);
      ctx.strokeStyle = 'rgba(255,255,255,.24)';
      ctx.lineWidth = 1;
      roundRect(bx - 10.5, byC - 11.5, 21, 23, 2); ctx.stroke();
      ctx.fillStyle = '#ffffff';
      const eh = 7 * a(0.66, 0.84);
      ctx.fillRect(bx - 7, byC - eh / 2, 3, eh);
      ctx.fillRect(bx + 4, byC - eh / 2, 3, eh);
    }
    ctx.globalAlpha = 1 - a(0.90, 1.0) * 0.999;
    ctx.restore();
  }

  function render() {
    if (state === 'wake') {
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      ctx.fillStyle = '#08090b';
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
      drawWake(clamp(1 - wakeT / 2.4, 0, 1));
      return;
    }
    const t = gameTime;
    const shx = shakeT > 0 ? rnd(-1, 1) * shakeMag * (shakeT / 0.35) : 0;
    const shy = shakeT > 0 ? rnd(-1, 1) * shakeMag * (shakeT / 0.35) : 0;
    const camX = Math.round(cam);

    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    if (!bgGrad) {
      bgGrad = ctx.createLinearGradient(0, 0, 0, VIEW_H);
      bgGrad.addColorStop(0, PAL.bgTop);
      bgGrad.addColorStop(1, PAL.bgBottom);
    }
    // 背景：图像纹理优先，纯色渐变作为加载前/加载失败的回退
    if (ART.wallPat) {
      ctx.save();
      ctx.fillStyle = ART.wallPat;
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
      // 用原渐变叠一层淡色，保持原有明暗层次又不盖掉纹理
      ctx.globalAlpha = 0.42;
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
      ctx.restore();
    } else {
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    }

    if (!level) { drawTitleBackdrop(); return; }

    // 远景视差：以 0.4 倍速度平移（越远越慢），制造纵深
    if (level.parallax) {
      ctx.setTransform(DPR, 0, 0, DPR, (shx - camX * 0.4) * DPR, shy * 0.4 * DPR);
      for (let i = 0; i < level.parallax.length; i++) {
        const b = level.parallax[i];
        ctx.fillStyle = 'rgba(0,0,0,' + b.a + ')';
        ctx.fillRect(b.x, b.y, b.w, b.h);
      }
    }

    ctx.setTransform(DPR, 0, 0, DPR, (shx - camX) * DPR, shy * DPR);
    drawTiles(camX);
    drawLegacy();
    if (FX.burn) drawMarks();
    if (FX.pressure) drawWaves();
    drawSpikes();
    drawExit(t);
    drawKeys(t);
    drawEyeGlow(t);
    drawPlayer(t);
    drawParticles(false);

    ctx.setTransform(DPR, 0, 0, DPR, shx * DPR, shy * DPR);
    drawLightLayer(t, camX);
    ctx.globalCompositeOperation = 'screen';
    ctx.drawImage(lcan, 0, 0, VIEW_W, VIEW_H);
    ctx.globalCompositeOperation = 'source-over';

    // 前景粒子用的是世界坐标：这里必须补回相机偏移，否则宽关卡里会整体右偏 camX
    ctx.setTransform(DPR, 0, 0, DPR, (shx - camX) * DPR, shy * DPR);
    drawParticles(true);

    // 以下是贴屏幕的后期层，回到屏幕坐标，避免跟着抖动一起晃
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    drawExposureVignette();
    drawFrameEdges();

    // 门在这一侧看不见时，屏幕边缘给一道微光：不用文字也知道该往哪走
    if (level && level.exit) {
      const exS = level.exit.x + level.exit.w / 2 - camX;
      const ep = 0.09 + 0.05 * Math.sin(gameTime * 2.2);
      if (exS > VIEW_W + 8) {
        const g = ctx.createLinearGradient(VIEW_W - 110, 0, VIEW_W, 0);
        g.addColorStop(0, 'rgba(255,255,255,0)');
        g.addColorStop(1, 'rgba(255,255,255,' + ep + ')');
        ctx.fillStyle = g; ctx.fillRect(VIEW_W - 110, 0, 110, VIEW_H);
      } else if (exS < -8) {
        const g = ctx.createLinearGradient(110, 0, 0, 0);
        g.addColorStop(0, 'rgba(255,255,255,0)');
        g.addColorStop(1, 'rgba(255,255,255,' + ep + ')');
        ctx.fillStyle = g; ctx.fillRect(0, 0, 110, VIEW_H);
      }
    }

    const np = ensureNoise();
    if (np) {
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = np;
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
      ctx.globalCompositeOperation = 'source-over';
    }

    // 收集碎片后，朝出口那一侧亮一下：不用文字指明方向
    if (dirFlash > 0) {
      const g = ctx.createLinearGradient(VIEW_W - 170, 0, VIEW_W, 0);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(1, 'rgba(255,255,255,' + (Math.min(1, dirFlash / 0.45) * 0.3) + ')');
      ctx.fillStyle = g;
      ctx.fillRect(VIEW_W - 170, 0, 170, VIEW_H);
    }

    // 世界呼吸：24 s 周期 ±7%，对抗静态画面的习惯化
    if (FX.tide) {
      const b = Math.sin(gameTime * (Math.PI * 2 / 24));
      ctx.fillStyle = b > 0
        ? 'rgba(255,255,255,' + (b * 0.05) + ')'
        : 'rgba(0,0,0,' + (-b * 0.07) + ')';
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    }

    // 结局：三种「对剧本的态度」，各自不同的收场
    if (state === 'ending') {
      const kk = clamp((3.4 - endT) / 1.9, 0, 1);
      if (endingKind === 'light') {
        // 成为灯：先翻转（同一空间，换一个身份重看一遍），再白屏
        if (endT > 1.5) {
          ctx.fillStyle = '#0a0b0d';
          ctx.fillRect(0, 0, VIEW_W, VIEW_H);
          drawMemoryStage(kk, true);
        } else {
          ctx.fillStyle = 'rgba(255,255,255,' + Math.min(1, 1 - endT / 1.5) + ')';
          ctx.fillRect(0, 0, VIEW_W, VIEW_H);
        }
      } else if (endingKind === 'brick') {
        // 成为砖：不走进门，融回墙里——画面被砖色吞掉，只剩两道闭眼刻痕
        ctx.fillStyle = 'rgba(6,6,6,' + kk + ')';
        ctx.fillRect(0, 0, VIEW_W, VIEW_H);
        if (kk > 0.4) {
          const a = (kk - 0.4) / 0.6;
          ctx.fillStyle = 'rgba(255,255,255,' + (0.10 * a) + ')';
          ctx.fillRect(VIEW_W / 2 - 7, VIEW_H / 2 - 14, 14, 1);
          ctx.fillStyle = 'rgba(255,255,255,' + (0.22 * a) + ')';
          ctx.fillRect(VIEW_W / 2 - 6, VIEW_H / 2, 5, 1);
          ctx.fillRect(VIEW_W / 2 + 1, VIEW_H / 2, 5, 1);
        }
      } else {
        // 无痕：一路没被看见——你连痕迹都没留下，白点缩到无
        const a = clamp((3.4 - endT) / 2.6, 0, 1);
        ctx.fillStyle = 'rgba(0,0,0,' + (a * 0.98) + ')';
        ctx.fillRect(0, 0, VIEW_W, VIEW_H);
        if (a < 0.82) {
          const r = 3 * (1 - a / 0.82) + 0.5;
          ctx.fillStyle = 'rgba(255,255,255,' + (0.8 * (1 - a / 0.82)) + ')';
          ctx.beginPath(); ctx.arc(VIEW_W / 2, VIEW_H / 2, r, 0, Math.PI * 2); ctx.fill();
        }
      }
    }

    // 记忆演出：覆盖在游戏画面之上，不打断判定
    if (state === 'memory') {
      ctx.fillStyle = 'rgba(8,9,11,' + (0.97 * Math.min(1, (1 - memT / 2.4) * 5)) + ')';
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
      drawMemoryStage(1 - memT / 2.4, false);
    }

    // 曝光负片：被抓住的那 0.12 s，整个世界反过来
    if (negT > 0) {
      ctx.globalCompositeOperation = 'difference';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
      ctx.globalCompositeOperation = 'source-over';
    }
    if (fx > 0) { ctx.fillStyle = 'rgba(230,245,255,' + (fx * 0.35) + ')'; ctx.fillRect(0, 0, VIEW_W, VIEW_H); }
    // 完美融合余韵：一圈从中心散开的极淡白光，随连击变亮——"当着它的面消失"的瞬间被看见
    if (perfectFlash > 0 && player) {
      const k = perfectFlash / 0.42;
      const r = (1 - k) * Math.max(VIEW_W, VIEW_H) * 0.7;
      const a = 0.10 * k + Math.min(0.06, combo * 0.012);
      const g = ctx.createRadialGradient(VIEW_W / 2, VIEW_H / 2, Math.max(0, r - 90), VIEW_W / 2, VIEW_H / 2, r + 10);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(0.8, 'rgba(255,255,255,' + a + ')');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    }
  }

  function drawTiles(camX) {
    const x0 = Math.max(0, Math.floor(camX / TILE) - 1);
    const x1 = Math.min(level.cols - 1, Math.floor((camX + VIEW_W) / TILE) + 1);
    for (let y = 0; y < level.rows; y++) {
      for (let x = x0; x <= x1; x++) {
        const v = level.grid[y][x];
        if (v === EMPTY) continue;
        const px = x * TILE, py = y * TILE;
        const above = level.grid[y - 1] ? level.grid[y - 1][x] : 0;
        const below = level.grid[y + 1] ? level.grid[y + 1][x] : 0;

        if (v === HARD) {
          if (ART.wallPat) {
            ctx.fillStyle = ART.wallPat;
            ctx.fillRect(px, py, TILE, TILE);
            ctx.fillStyle = 'rgba(255,255,255,.06)'; ctx.fillRect(px, py, TILE, TILE); // 比背景略亮
          } else {
            ctx.fillStyle = PAL.hard;
            ctx.fillRect(px, py, TILE, TILE);
          }
          // 砖块本体的体积感：顶面高光 + 左侧受光 + 右侧/底面阴影，让方块读成混凝土 slab
          ctx.fillStyle = 'rgba(255,255,255,.10)'; ctx.fillRect(px, py, TILE, 2);
          ctx.fillStyle = 'rgba(255,255,255,.05)'; ctx.fillRect(px, py + 2, 2, TILE - 4);
          ctx.fillStyle = 'rgba(0,0,0,.16)'; ctx.fillRect(px + TILE - 2, py + 2, 2, TILE - 4);
          ctx.fillStyle = 'rgba(0,0,0,.20)'; ctx.fillRect(px, py + TILE - 2, TILE, 2);
          if (!above) {                       // 只有暴露的顶面才有亮边与细节
            ctx.fillStyle = PAL.hardTop;
            ctx.fillRect(px, py, TILE, 3);
            ctx.fillStyle = PAL.hardLine;
            ctx.fillRect(px + 6, py + 12, TILE - 12, 1);
          }
        } else {
          if (ART.brickPat) {
            ctx.fillStyle = ART.brickPat;
            ctx.fillRect(px, py, TILE, TILE);
          } else {
            ctx.fillStyle = PAL.soft;
            ctx.fillRect(px, py, TILE, TILE);
          }
          // 黑砖体积感：顶面/左缘微亮，右缘/底面压暗，仍保持"能融进去"的深黑
          ctx.fillStyle = 'rgba(255,255,255,.055)'; ctx.fillRect(px, py, TILE, 1.5);
          ctx.fillStyle = 'rgba(255,255,255,.035)'; ctx.fillRect(px, py + 1.5, 1.5, TILE - 3);
          ctx.fillStyle = 'rgba(0,0,0,.28)'; ctx.fillRect(px + TILE - 1.5, py + 1.5, 1.5, TILE - 3);
          ctx.fillStyle = 'rgba(0,0,0,.30)'; ctx.fillRect(px, py + TILE - 1.5, TILE, 1.5);
          // 砌块缝：顶边两端留断口 + 一条极淡竖缝，让连续黑带变成"一块块砖"
          ctx.fillStyle = 'rgba(255,255,255,.05)';
          ctx.fillRect(px, py, 1, TILE);
          if (!above) {
            ctx.fillStyle = PAL.softTop;
            ctx.fillRect(px + 2, py, TILE - 4, 2);
            ctx.fillStyle = PAL.softLine;
            ctx.fillRect(px + 3, py + 2, TILE - 6, 1);
          }
        }
        // 接地阴影：底面无砖时向下压一层，避免平台像浮空的条
        if (!below) {
          ctx.fillStyle = 'rgba(0,0,0,.10)';
          ctx.fillRect(px, py + TILE, TILE, 3);
          ctx.fillStyle = 'rgba(0,0,0,.05)';
          ctx.fillRect(px, py + TILE + 3, TILE, 4);
        }
      }
    }
  }

  // 遗迹：嵌在墙里的轮廓 = 前人成功过；地上的漂白印 = 前人失败过
  // 所有「墙里有人」的痕迹共用一套画法：不画方框，只让这一格砖的表面
  // 多出一道顶边断口和两道闭眼刻痕。看起来像建材，不像贴上去的图标。
  function closedEyesOnBrick(cx, cy, a) {
    if (a <= 0) return;
    if (ART.ghost && ART.ghost.complete && ART.ghost.naturalWidth) {
      // 用真正的美术图像：闭眼人形从砖面里"浮"出来，只露出上半身
      const h = 26, w = h * ART.ghost.naturalWidth / ART.ghost.naturalHeight;
      ctx.save();
      ctx.globalAlpha = 0.42 * a;
      ctx.drawImage(ART.ghost, cx - w / 2, cy - h * 0.62, w, h);
      ctx.restore();
      return;
    }
    // 图像未加载时的回退：原来的两道白线
    ctx.fillStyle = 'rgba(255,255,255,' + (0.12 * a) + ')';
    ctx.fillRect(cx - 7, cy - 14, 14, 1);
    ctx.fillStyle = 'rgba(255,255,255,' + (0.26 * a) + ')';
    ctx.fillRect(cx - 6, cy, 5, 1);
    ctx.fillRect(cx + 1, cy, 5, 1);
    ctx.fillStyle = 'rgba(0,0,0,' + (0.24 * a) + ')';
    ctx.fillRect(cx - 6, cy + 1, 5, 1);
    ctx.fillRect(cx + 1, cy + 1, 5, 1);
  }

  function drawLegacy() {
    const gs = level.def.ghosts || [];
    for (let i = 0; i < gs.length; i++) {
      closedEyesOnBrick(gs[i][0] * TILE + TILE / 2, gs[i][1] * TILE + TILE / 2, 1);
    }
    // 线索：第一次被照到后，灯下那格砖慢慢显出闭眼的刻痕
    if (level.def.clue && level.clueT >= 0) {
      const gx = level.def.clue[0] * TILE + TILE / 2;
      const gy = level.def.clue[1] * TILE + TILE / 2;
      closedEyesOnBrick(gx, gy, Math.min(1, level.clueT));
    }
    // 上一局的三个瞬间：贴在砖面上的风化痕迹
    if (level.wallTraces && save.depth > 0) {
      for (let i = 0; i < level.wallTraces.length; i++) {
        const q = level.wallTraces[i];
        if (!q.onSolid) continue;
        ctx.save();
        if (q.type === 'death') {
          const g = ctx.createRadialGradient(q.x + 16, q.y + 3, 1, q.x + 16, q.y + 3, 15);
          g.addColorStop(0, 'rgba(255,255,255,.13)');
          g.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = g;
          ctx.fillRect(q.x + 1, q.y, 30, 13);
        } else if (q.type === 'hold') {
          closedEyesOnBrick(q.x + 16, q.y + 14, 0.55);
        } else {
          ctx.strokeStyle = 'rgba(255,255,255,.10)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(q.x + 6, q.y + 7); ctx.lineTo(q.x + 15, q.y + 3);
          ctx.moveTo(q.x + 12, q.y + 10); ctx.lineTo(q.x + 22, q.y + 5);
          ctx.stroke();
        }
        ctx.restore();
      }
    }
    // 记忆片段：通关越多，越多格砖上出现同样的闭眼刻痕
    const sites = level.def.ms || [];
    const shown = Math.min(sites.length, save.depth);
    const fade = Math.min(1, level.time / 0.9);
    for (let i = 0; i < shown; i++) {
      const st = sites[i];
      const mx = st[0] * TILE + TILE / 2, my = st[1] * TILE + TILE / 2;
      if (st[2] === 'g') closedEyesOnBrick(mx, my, fade);
      else {
        const g = ctx.createRadialGradient(mx, my, 1, mx, my, 24);
        g.addColorStop(0, 'rgba(255,255,255,.13)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(mx, my, 24, 0, Math.PI * 2); ctx.fill();
      }
    }
    const sc = level.def.scars || [];
    for (let i = 0; i < sc.length; i++) {
      const sx = sc[i][0] * TILE + TILE / 2, sy = sc[i][1] * TILE + TILE / 2;
      const g = ctx.createRadialGradient(sx, sy, 1, sx, sy, 26);
      g.addColorStop(0, 'rgba(255,255,255,.16)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(sx, sy, 26, 0, Math.PI * 2); ctx.fill();
    }
  }

  // 被光烧穿后留在砖面上的轮廓：你的失误会留在关卡里
  function drawMarks() {
    for (let i = 0; i < level.marks.length; i++) {
      const m = level.marks[i];
      const a = Math.min(1, m.t / m.max);
      const g = ctx.createRadialGradient(m.x + m.w / 2, m.y + m.h / 2, 2, m.x + m.w / 2, m.y + m.h / 2, m.w * 1.15);
      g.addColorStop(0, 'rgba(255,255,255,' + (0.17 * a) + ')');
      g.addColorStop(0.7, 'rgba(255,255,255,' + (0.07 * a) + ')');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      roundRect(m.x - 3, m.y - 3, m.w + 6, m.h + 6, 4);
      ctx.fill();
    }
  }

  // 影压：压平自己是"向下压"，不画向外扩散的圆。
  // 只在脚下留一道水平压痕，收束 / 展开，避免大圆抢走画面。
  function drawWaves() {
    for (let i = 0; i < waves.length; i++) {
      const w = waves[i];
      const k = 1 - w.t / w.dur;
      const half = (w.from + (w.to - w.from) * k) * 0.5;
      const a = 0.20 * (1 - k);
      ctx.strokeStyle = 'rgba(255,255,255,' + a + ')';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(w.x - half, w.y + 12);
      ctx.lineTo(w.x + half, w.y + 12);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(0,0,0,' + (a * 0.4) + ')';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(w.x - half, w.y + 13.5);
      ctx.lineTo(w.x + half, w.y + 13.5);
      ctx.stroke();
    }
  }

  function drawSpikes() {
    ctx.fillStyle = '#000000';
    for (let i = 0; i < level.spikes.length; i++) {
      const s = level.spikes[i];
      const n = Math.max(1, Math.round((s.w + 10) / 16));
      const step = (s.w + 10) / n;
      for (let j = 0; j < n; j++) {
        const bx = s.x - 5 + j * step;
        ctx.beginPath();
        ctx.moveTo(bx, s.y + s.h + 14);
        ctx.lineTo(bx + step / 2, s.y - 2);
        ctx.lineTo(bx + step, s.y + s.h + 14);
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  function drawKeys(t) {
    for (let i = 0; i < level.keys.length; i++) {
      const k = level.keys[i];
      if (k.got) continue;
      let vis = 1;
      if (k.inWall) {
        vis = (player && player.merged && nearPlayer(k, 74)) ? 1 : 0.18;
      }
      const hide = k.live ? k.liveIn : 0;
      if (k.live) vis = 1 - hide * 0.82;
      const kx = k.x;
      const ky = k.y + Math.sin(t * 2.2 + i) * (k.inWall ? 1.2 : 3) * (1 - hide);
      const y = ky + (k.hy - k.y) * hide;
      const lead = (i === 0 && !k.inWall && !k.live) ? 1 + 0.22 * (0.5 + 0.5 * Math.sin(t * 2.5)) : 1;
      const s = (k.inWall ? 3 : 3.5) * lead;
      ctx.save();
      ctx.globalAlpha = vis;
      ctx.translate(kx, y);
      if (ART.key && ART.key.complete && ART.key.naturalWidth) {
        // 真实碎片图像：黑底在 screen 混合下发黑，用 lighter 让碎片发光、黑底透明
        ctx.globalCompositeOperation = 'lighter';
        const kh = s * 3.4, kw = kh * ART.key.naturalWidth / ART.key.naturalHeight;
        ctx.drawImage(ART.key, -kw / 2, -kh / 2, kw, kh);
        ctx.globalCompositeOperation = 'source-over';
      } else {
      ctx.fillStyle = 'rgba(244,246,248,.94)';
      ctx.fillRect(-s, -s, s * 2, s * 2);
      ctx.fillStyle = 'rgba(255,255,255,.65)';
      ctx.fillRect(-s, -s, s * 2, 1);
      ctx.fillStyle = 'rgba(10,11,13,.78)';
      ctx.fillRect(-s + 1.2, -0.4, s - 1, 1);
      ctx.fillRect(1, -0.4, s - 1, 1);
      ctx.strokeStyle = 'rgba(0,0,0,.45)';
      ctx.lineWidth = 1;
      ctx.strokeRect(-s - 0.5, -s - 0.5, s * 2 + 1, s * 2 + 1);
      }
      ctx.restore();
    }
  }

  function nearPlayer(o, r) {
    if (!player) return false;
    const dx = player.x + player.w / 2 - o.x, dy = player.y + player.h / 2 - o.y;
    return dx * dx + dy * dy < r * r;
  }

  // 结局预告：最后一关集齐碎片后，门中央给一个可见的"眼"标记，
  // 让玩家在走进去之前就知道会是哪个结局——不再由隐藏布尔偷偷决定。
  // 睁眼（亮）= 被看见过 → 成为灯；闭眼（一道缝）= 全程无痕 → 无痕。
  // 返回 null 表示当前不显示（非最后一关 / 碎片没集齐 / 已选成为砖）
  function exitSignal() {
    if (levelIndex !== LEVELS.length - 1) return null;
    if (keysLeft() !== 0) return null;
    return runClean ? 'unseen' : 'seen';
  }

  function drawExit(t) {
    const e = level.exit;
    const open = keysLeft() === 0;
    const pulse = 0.5 + 0.5 * Math.sin(t * 3);
    ctx.save();
    ctx.translate(e.x + e.w / 2, e.y + e.h / 2);
    const w = e.w, h = e.h;
    const g = ctx.createLinearGradient(0, -h / 2, 0, h / 2);
    if (open) {
      g.addColorStop(0, 'rgba(255,255,255,' + (0.55 + pulse * 0.35) + ')');
      g.addColorStop(1, 'rgba(255,255,255,.08)');
    } else {
      g.addColorStop(0, 'rgba(0,0,0,.22)');
      g.addColorStop(1, 'rgba(0,0,0,.06)');
    }
    ctx.fillStyle = g;
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.strokeStyle = open ? 'rgba(255,255,255,' + (0.7 + pulse * 0.3) + ')' : 'rgba(0,0,0,.25)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(-w / 2 + 0.5, -h / 2 + 0.5, w - 1, h - 1);
    if (open) {
      for (let i = 0; i < 4; i++) {
        const yy = -h / 2 + ((t * 60 + i * 17) % h);
        ctx.fillStyle = 'rgba(255,255,255,.35)';
        ctx.fillRect(-w / 2 + 4, yy, w - 8, 1.5);
      }
    }
    ctx.restore();

    // 三个插座：收集进度直接长在门上，不需要文字
    const got = level.keys.length - keysLeft();
    const flash = level.lockFlash > 0 ? (0.5 + 0.5 * Math.sin(gameTime * 34)) : 1;
    for (let i = 0; i < level.keys.length; i++) {
      const sx = e.x + e.w / 2 + (i - (level.keys.length - 1) / 2) * 13;
      const sy = e.y - 9;
      ctx.save();
      ctx.translate(sx, sy);
      if (i < got) {
        ctx.fillStyle = 'rgba(255,255,255,.95)';
        ctx.fillRect(-3, -3, 6, 6);
      } else {
        ctx.strokeStyle = 'rgba(255,255,255,' + (0.35 + flash * 0.45) + ')';
        ctx.lineWidth = 1;
        ctx.strokeRect(-3, -3, 6, 6);
      }
      ctx.restore();
    }

    // 结局预告标记：门中央的"眼"。seen=睁眼(实心亮点)，unseen=闭眼(一道缝)。
    // 这是结局的可见读数——玩家走进门前就知道会成为灯还是无痕。
    // L3 可读性：curious 期间让"上一个在这里消失的人"的闭眼刻痕亮起，
    // 把"灯愣住"钉成"它找不到你了"，而不是一个系统故障。L3 用 ghosts（无 clue 字段）。
    // 只在 L3 生效——L4/L5 的光保持致命读数，避免玩家学到错误规则。
    if (curious && levelIndex === 2 && level.def.ghosts && level.def.ghosts.length) {
      const gh = level.def.ghosts[0];
      const bx = gh[0] * TILE + TILE / 2;
      const by = gh[1] * TILE + TILE / 2;
      const a = Math.min(1, curious.hold / 0.6) * 0.55;
      ctx.save();
      ctx.fillStyle = 'rgba(255,255,255,' + a + ')';
      ctx.fillRect(bx - 11, by - 1, 22, 2);
      ctx.restore();
    }

    const sig = exitSignal();
    if (sig) {
      ctx.save();
      ctx.translate(e.x + e.w / 2, e.y + e.h / 2 + 2);
      const bright = 0.55 + 0.35 * pulse;
      if (sig === 'seen') {
        // 睁眼：朱红亮瞳 + 外圈——"成为灯"= 成为注视者，与看守红眼同源
        ctx.fillStyle = RED_SOFT + bright + ')';
        ctx.beginPath(); ctx.arc(0, 0, 4.2, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = RED_SOFT + (bright * 0.8) + ')';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(0, 0, 7, 0, Math.PI * 2); ctx.stroke();
      } else {
        // 闭眼：一道横缝，呼应"无痕 / 从未来过"
        ctx.strokeStyle = 'rgba(10,10,12,' + (0.5 + 0.3 * pulse) + ')';
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(-7, 0); ctx.lineTo(7, 0); ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,' + (bright * 0.5) + ')';
        ctx.fillRect(-7, 1.6, 14, 1);
      }
      ctx.restore();
    }
  }

  // 眼睛的辉光画在世界层、方块之前：光晕在体外，方块本体保持纯黑
  function drawEyeGlow(t) {
    const p = player;
    if (!p || !p.alive || p.eye < 0.08) return;
    const cx = p.x + p.w / 2, cy = p.y + p.h / 2;
    const r = 20 + p.eye * 12;
    ctx.globalCompositeOperation = 'screen';
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, 'rgba(255,255,255,' + (0.30 * p.eye) + ')');
    g.addColorStop(0.45, 'rgba(255,255,255,' + (0.09 * p.eye) + ')');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
  }

  function drawPlayer(t) {
    const p = player;
    if (!p.alive) {
      const k = 1 - p.deadT / 0.7;
      ctx.globalAlpha = Math.max(0, 0.5 - k * 0.5);
      ctx.fillStyle = '#0a0d14';
      ctx.fillRect(p.x - 2, p.y - 2, p.w + 4, p.h + 4);
      ctx.globalAlpha = 1;
      return;
    }
    const cx = p.x + p.w / 2, cy = p.y + p.h / 2;
    const open = p.eye;
    const pr = p.press || 0;

    // 伪装 = 摊成脚下那一格砖：位置、尺寸、圆角、表面细节全部对齐网格
    const footY = Math.floor((p.y + p.h + 2) / TILE);
    const tx = Math.floor(cx / TILE);
    const k = pr;
    const X = lerp(p.x, tx * TILE + 1, k);
    const Y = lerp(p.y, footY * TILE + 1, k);
    const W = lerp(p.w, TILE - 2, k);
    const H = lerp(p.h, TILE - 2, k);
    const rad = 3 - 3 * k;

    ctx.save();
    ctx.fillStyle = p.merged ? PAL.soft : PAL.player;
    roundRect(X, Y, W, H, rad);
    ctx.fill();

    if (k > 0.02) {
      // 抄走砖块的表面：顶边（同样留断口）+ 竖缝 + 内衬线
      ctx.fillStyle = PAL.softTop;
      ctx.fillRect(X + 2, Y, W - 4, 2 * k);
      ctx.fillStyle = 'rgba(255,255,255,' + (0.05 * k) + ')';
      ctx.fillRect(X, Y, 1, H);
      ctx.fillRect(X + 2, Y + 2, W - 4, 1);
    }

    if (p.exposure > 0.02) {
      ctx.strokeStyle = RED_SOFT + (0.25 + p.exposure * 0.75) + ')';   // 危险 = 唯一朱红
      ctx.lineWidth = 1.4;
      roundRect(X + 0.5, Y + 0.5, W - 1, H - 1, rad);
      ctx.stroke();
    } else if (k < 0.55) {
      ctx.strokeStyle = 'rgba(255,255,255,' + (0.10 * open) + ')';
      ctx.lineWidth = 1.4;
      roundRect(X + 0.5, Y + 0.5, W - 1, H - 1, rad);
      ctx.stroke();
    } else {
      // 伪装的破绽只有一条极淡的缝，够自己找到自己
      ctx.strokeStyle = 'rgba(255,255,255,' + (0.09 + 0.02 * Math.sin(t * 2.2)) + ')';
      ctx.lineWidth = 1;
      roundRect(X + 0.5, Y + 0.5, W - 1, H - 1, rad);
      ctx.stroke();
    }

    const ecx = X + W / 2, ecy = Y + H / 2;
    if (open > 0.06) {
      const eh = 4.4 * open;
      const ex = ecx + (p.face > 0 ? -3 : 0);
      ctx.fillStyle = p.exposure > 0.5 ? '#ffffff' : 'rgba(255,255,255,' + (0.75 + 0.25 * open) + ')';
      ctx.fillRect(ex, ecy - eh / 2, 3, eh);
      ctx.fillRect(ex + 6, ecy - eh / 2, 3, eh);
    } else {
      // 伪装时的"破绽缝"：开局 2 秒内提亮，让玩家能认出自己在哪一块砖（之后恢复极淡）
      const intro = (levelIndex === 0 && level && level.time < 2.2) ? (1 - level.time / 2.2) : 0;
      const seamA = 0.16 + 0.30 * intro;
      const seamH = 0.8 + 0.9 * intro;
      ctx.fillStyle = 'rgba(255,255,255,' + seamA + ')';
      ctx.fillRect(ecx - 3, ecy, 3, seamH);
      ctx.fillRect(ecx + 3, ecy, 3, seamH);
    }
    // 开局定位标记：L1 前 1.2 秒在你头顶画一个下箭头，"这里就是你"——无论站定还是移动都可见，
    // 弥补"破绽缝只在融合后才出现、一动就看不到"的缺口。零文字。
    if (levelIndex === 0 && level && level.time < 1.2) {
      const k = 1 - level.time / 1.2;
      const ay = Y - 12 - 4 * Math.sin(t * 4);
      ctx.fillStyle = 'rgba(255,255,255,' + (0.55 * k) + ')';
      ctx.beginPath();
      ctx.moveTo(X + W / 2, ay + 6);
      ctx.lineTo(X + W / 2 - 5, ay);
      ctx.lineTo(X + W / 2 + 5, ay);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,' + (0.35 * k) + ')';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();

    // 暴露环：贴着你画一圈，别只靠屏幕底那条 3px 的条
    if (p.exposure > 0.02 && !p.merged) {
      ctx.beginPath();
      ctx.arc(cx, cy, 24, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p.exposure);
      ctx.strokeStyle = RED_SOFT + (0.35 + 0.55 * p.exposure) + ')';   // 暴露环 = 唯一朱红
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // 伪装瞬间的收敛环
    if (p.mergePop > 0) {
      const k = 1 - p.mergePop / 0.22;
      ctx.beginPath();
      ctx.arc(cx, cy, 8 + k * 26, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,255,255,' + (0.55 * (1 - k)) + ')';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    if (p.dashCd > 0) {
      ctx.beginPath();
      ctx.arc(cx, cy, 15, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - p.dashCd / DASH_CD));
      ctx.strokeStyle = 'rgba(255,255,255,.28)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawParticles(front) {
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < particles.length; i++) {
      const q = particles[i];
      const a = clamp(q.life / q.max, 0, 1);
      ctx.globalAlpha = a * (front ? 0.9 : 0.6);
      ctx.fillStyle = q.c;
      ctx.beginPath();
      ctx.arc(q.x, q.y, q.r * (front ? 1 : 0.8), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  function drawLightLayer(t, camX) {
    lctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    lctx.clearRect(0, 0, VIEW_W, VIEW_H);
    lctx.setTransform(DPR, 0, 0, DPR, -camX * DPR, 0);
    lctx.globalCompositeOperation = 'lighter';

    for (let i = 0; i < level.lights.length; i++) {
      const L = level.lights[i];
      if (L.type === 'cone') drawCone(L, t);
      else if (L.type === 'point') drawPoint(L, t);
      else if (L.type === 'laser') drawLaser(L, t);
    }

    // 玩家身边的微光：黑暗里勉强能看清落脚点，不构成"光源"
    if (player && player.alive) {
      const px = player.x + player.w / 2, py = player.y + player.h / 2;
      const g = lctx.createRadialGradient(px, py, 0, px, py, 210);
      g.addColorStop(0, 'rgba(255,255,255,.055)');
      g.addColorStop(0.55, 'rgba(255,255,255,.025)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      lctx.fillStyle = g;
      lctx.beginPath(); lctx.arc(px, py, 210, 0, Math.PI * 2); lctx.fill();
    }

    // 暴露时，眼睛是黑暗里唯一发亮的东西——它会把光引过来
    for (let i = 0; i < level.keys.length; i++) {
      const k = level.keys[i];
      if (k.got) continue;
      let ka = k.inWall ? ((player && player.merged && nearPlayer(k, 74)) ? 0.16 : 0.03) : 0.06;
      if (i === 0 && !k.inWall && !k.live) ka = 0.13 + 0.05 * Math.sin(gameTime * 2.5);
      const g = lctx.createRadialGradient(k.x, k.y, 0, k.x, k.y, 26);
      g.addColorStop(0, 'rgba(255,255,255,' + ka + ')');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      lctx.fillStyle = g;
      lctx.beginPath(); lctx.arc(k.x, k.y, 26, 0, Math.PI * 2); lctx.fill();
    }
    if (keysLeft() === 0) {
      const ex = level.exit.x + level.exit.w / 2, ey = level.exit.y + level.exit.h / 2;
      const g = lctx.createRadialGradient(ex, ey, 0, ex, ey, 90);
      g.addColorStop(0, 'rgba(255,255,255,.50)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      lctx.fillStyle = g;
      lctx.beginPath(); lctx.arc(ex, ey, 90, 0, Math.PI * 2); lctx.fill();
    }
    lctx.globalCompositeOperation = 'source-over';
  }

  function drawBulb(x, y) {
    const g = lctx.createRadialGradient(x, y, 0, x, y, 22);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.4, 'rgba(255,255,255,.35)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    lctx.fillStyle = g;
    lctx.beginPath(); lctx.arc(x, y, 22, 0, Math.PI * 2); lctx.fill();
    lctx.fillStyle = '#ffffff';
    lctx.beginPath(); lctx.arc(x, y, 3.2, 0, Math.PI * 2); lctx.fill();
  }

  /* 灯不是灯具，是一只看守这里的眼睛：白环是虹膜，黑瞳朝着视线方向。
     不画眼白、不画高光——一旦可爱化，冷酷感就没了。 */
  function drawWarden(x, y, ang, contract) {
    if (!FX.warden) { drawBulb(x, y); return; }
    if (ART.warden && ART.warden.complete && ART.warden.naturalWidth) {
      // 看守灯头：真实工业摄像头图像。黑底在 lighter 混合下透明，白瞳保留
      const d = contract ? 34 : 42;
      lctx.globalCompositeOperation = 'source-over';
      lctx.globalAlpha = 0.96;
      lctx.drawImage(ART.warden, x - d / 2, y - d / 2, d, d);
      lctx.globalAlpha = 1;
      // 唯一的朱红：注视者的瞳仁。图像自带白瞳，这里用红瞳覆盖在正中，读成"它在看你"。
      const pr = contract ? 3.4 : 4.6;
      const ex = x + Math.cos(ang) * (d * 0.09), ey = y + Math.sin(ang) * (d * 0.09);
      const rg = lctx.createRadialGradient(ex, ey, 0, ex, ey, pr * 2.4);
      rg.addColorStop(0, RED_SOFT + '1)'); rg.addColorStop(1, RED_SOFT + '0)');
      lctx.fillStyle = rg; lctx.beginPath(); lctx.arc(ex, ey, pr * 2.4, 0, Math.PI * 2); lctx.fill();
      lctx.fillStyle = RED;
      lctx.beginPath(); lctx.arc(ex, ey, pr * 0.6, 0, Math.PI * 2); lctx.fill();
      lctx.globalCompositeOperation = 'lighter';
      const gg = lctx.createRadialGradient(x, y, 0, x, y, 28);
      gg.addColorStop(0, 'rgba(255,255,255,.22)'); gg.addColorStop(1, 'rgba(255,255,255,0)');
      lctx.fillStyle = gg; lctx.beginPath(); lctx.arc(x, y, 28, 0, Math.PI * 2); lctx.fill();
      return;
    }
    const g = lctx.createRadialGradient(x, y, 0, x, y, 26);
    g.addColorStop(0, 'rgba(255,255,255,.95)');
    g.addColorStop(0.45, 'rgba(255,255,255,.30)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    lctx.fillStyle = g;
    lctx.beginPath(); lctx.arc(x, y, 26, 0, Math.PI * 2); lctx.fill();

    // 瞳孔必须用 source-over 画：光照层是加法混合，画黑色等于没画
    lctx.globalCompositeOperation = 'source-over';
    const r = contract ? 6.2 : 9;
    lctx.fillStyle = '#0a0a0c';
    lctx.beginPath(); lctx.arc(x, y, r - 0.6, 0, Math.PI * 2); lctx.fill();
    lctx.strokeStyle = 'rgba(255,255,255,.9)';
    lctx.lineWidth = 1.2;
    lctx.beginPath(); lctx.arc(x, y, r, 0, Math.PI * 2); lctx.stroke();

    // 瞳仁朝视线方向偏移一点点——唯一的朱红
    lctx.fillStyle = RED;
    lctx.beginPath();
    lctx.arc(x + Math.cos(ang) * (r * 0.34), y + Math.sin(ang) * (r * 0.34), r * 0.3, 0, Math.PI * 2);
    lctx.fill();
    lctx.globalCompositeOperation = 'lighter';
  }

  function drawCone(L, t) {
    const ang = coneAngle(L, t);
    const squint = (curious && curious.L === L) ? 0.82 : 1;
    const half = (L.spread / 2) * squint, range = L.range;
    // 体积雾：一层不参与遮挡的圆晕，让光束边缘有空气感
    hazeGlow(L.x, L.y, range * 0.92, 0.055);
    coneFan(L, ang, half, range, squint < 1 ? 1.12 : 1);
    drawWarden(L.x, L.y, ang, squint < 1);
  }

  function hazeGlow(x, y, r, a) {
    const g = lctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(255,255,255,' + a + ')');
    g.addColorStop(0.5, 'rgba(255,255,255,' + (a * 0.45) + ')');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    lctx.fillStyle = g;
    lctx.beginPath(); lctx.arc(x, y, r, 0, Math.PI * 2); lctx.fill();
  }

  function coneFan(L, ang, half, range, k) {
    lctx.beginPath();
    lctx.moveTo(L.x, L.y);
    for (let i = 0; i <= RAY_CONE; i++) {
      const a = ang - half + (half * 2 * i) / RAY_CONE;
      const d = castRay(L.x, L.y, a, range);
      lctx.lineTo(L.x + Math.cos(a) * d, L.y + Math.sin(a) * d);
    }
    lctx.closePath();
    // 光锥渐变只由 (x, y, range, k) 决定：同关内灯位置/射程固定，k 仅 1 与 1.12 两档。
    // 按灯缓存复用，避免每帧新建对象；resizeCanvas 重置 ctx 时会清空缓存。
    let cache = L._fanGrad;
    if (!cache) cache = L._fanGrad = Object.create(null);
    let g = cache[k];
    if (!g) {
      g = lctx.createRadialGradient(L.x, L.y, 0, L.x, L.y, range);
      g.addColorStop(0, 'rgba(255,255,255,' + (0.72 * k) + ')');
      g.addColorStop(0.28, 'rgba(255,255,255,' + (0.40 * k) + ')');
      g.addColorStop(0.66, 'rgba(255,255,255,' + (0.16 * k) + ')');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      cache[k] = g;
    }
    lctx.fillStyle = g;
    lctx.fill();
  }

  function drawPoint(L, t) {
    const r = pointRange(L, t);
    lctx.beginPath();
    for (let i = 0; i <= RAY_POINT; i++) {
      const a = (Math.PI * 2 * i) / RAY_POINT;
      const d = castRay(L.x, L.y, a, r);
      const px = L.x + Math.cos(a) * d, py = L.y + Math.sin(a) * d;
      if (i === 0) lctx.moveTo(px, py); else lctx.lineTo(px, py);
    }
    lctx.closePath();
    const g = lctx.createRadialGradient(L.x, L.y, 0, L.x, L.y, r);
    g.addColorStop(0, 'rgba(255,255,255,.62)');
    g.addColorStop(0.5, 'rgba(255,255,255,.26)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    lctx.fillStyle = g;
    lctx.fill();
    drawBulb(L.x, L.y);
  }

  function drawLaser(L, t) {
    const st = laserState(L, t);
    const s = laserSeg(L);
    lctx.lineCap = 'round';
    if (st.on) {
      lctx.strokeStyle = 'rgba(255,255,255,.20)'; lctx.lineWidth = 18;
      lctx.beginPath(); lctx.moveTo(s.x1, s.y1); lctx.lineTo(s.x2, s.y2); lctx.stroke();
      lctx.strokeStyle = 'rgba(255,255,255,.55)'; lctx.lineWidth = 7;
      lctx.beginPath(); lctx.moveTo(s.x1, s.y1); lctx.lineTo(s.x2, s.y2); lctx.stroke();
      lctx.strokeStyle = '#ffffff'; lctx.lineWidth = 2;
      lctx.beginPath(); lctx.moveTo(s.x1, s.y1); lctx.lineTo(s.x2, s.y2); lctx.stroke();
    } else if (st.warn) {
      const k = 0.25 + 0.55 * Math.abs(Math.sin(t * 26));
      lctx.strokeStyle = 'rgba(255,255,255,' + k + ')';
      lctx.lineWidth = 1.4;
      lctx.setLineDash([7, 9]);
      lctx.beginPath(); lctx.moveTo(s.x1, s.y1); lctx.lineTo(s.x2, s.y2); lctx.stroke();
      lctx.setLineDash([]);
    } else {
      lctx.strokeStyle = 'rgba(255,255,255,.12)'; lctx.lineWidth = 1;
      lctx.beginPath(); lctx.moveTo(s.x1, s.y1); lctx.lineTo(s.x2, s.y2); lctx.stroke();
    }
    drawBulb(s.x1, s.y1);
  }

  function drawExposureVignette() {
    const p = player;
    if (!p || p.exposure <= 0.01) return;
    const k = p.exposure;
    const g = ctx.createRadialGradient(VIEW_W / 2, VIEW_H / 2, VIEW_H * 0.55, VIEW_W / 2, VIEW_H / 2, VIEW_H * 1.02);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.5, 'rgba(255,255,255,' + (0.10 * k) + ')');
    g.addColorStop(1, 'rgba(255,255,255,' + (0.55 * k) + ')');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  }

  function drawFrameEdges() {
    const g = ctx.createRadialGradient(VIEW_W / 2, VIEW_H / 2, VIEW_H * 0.3, VIEW_W / 2, VIEW_H / 2, VIEW_H * 0.95);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,.22)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  }

  const bgBlocks = [];
  for (let i = 0; i < 16; i++) bgBlocks.push({ x: rnd(0, VIEW_W), y: rnd(0, VIEW_H), s: rnd(10, 54), v: rnd(4, 16), a: rnd(0.02, 0.07) });
  function drawTitleBackdrop() {
    // 标题背景：A 墨黑朱红（废墟 + 唯一红眼）优先；旧氛围隧道图回退
    const bgImg = (ART.title && ART.title.complete && ART.title.naturalWidth) ? ART.title
      : ((ART.bg && ART.bg.complete && ART.bg.naturalWidth) ? ART.bg : null);
    if (bgImg) {
      ctx.drawImage(bgImg, 0, 0, VIEW_W, VIEW_H);
      ctx.fillStyle = 'rgba(10,12,15,.28)';   // 压暗，让标题按钮可读
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    }
    for (let i = 0; i < bgBlocks.length; i++) {
      const b = bgBlocks[i];
      b.y -= b.v * 0.016;
      if (b.y < -80) { b.y = VIEW_H + 60; b.x = rnd(0, VIEW_W); }
      ctx.fillStyle = 'rgba(0,0,0,' + (b.a * 1.6) + ')';
      ctx.fillRect(b.x, b.y, b.s, b.s);
    }
    const g = ctx.createRadialGradient(VIEW_W * 0.72, VIEW_H * 0.42, 0, VIEW_W * 0.72, VIEW_H * 0.42, 360);
    g.addColorStop(0, 'rgba(255,255,255,.14)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  }

  /* ------------------------- HUD ------------------------- */
  function fmtTime(s) {
    const m = Math.floor(s / 60);
    const ss = s - m * 60;
    return m + ':' + (ss < 10 ? '0' : '') + ss.toFixed(1);
  }
  // 过关成绩：本关用时 + 历史最好（破纪录时高亮脉冲）+ 三档表现
  // 三档依次为：无痕（全程未被照亮）/ 无冲刺（没用过 dash）/ 新纪录
  function showClearStats(isRecord, usedDash, bestCombo) {
    if (el.csTime) el.csTime.textContent = fmtTime(level.time);
    if (el.csBest) {
      const b = save.best[levelIndex];
      el.csBest.textContent = 'BEST ' + fmtTime(b != null ? b : level.time);
      el.csBest.classList.toggle('new', !!isRecord);
    }
    if (el.clearMark) {
      const dots = el.clearMark.children;
      if (dots && dots.length >= 3) {
        dots[0].classList.toggle('on', runClean);
        dots[1].classList.toggle('on', !usedDash);
        dots[2].classList.toggle('on', !!isRecord);
      }
    }
    // 完美融合连击：结算页第三个点被新纪录占用，改为在 BEST 后用随连击增长的小块显示
    if (el.csBest && bestCombo > 0) {
      el.csBest.textContent += '  ' + '▮'.repeat(Math.min(8, bestCombo));
    }
  }
  // 连击点：8 格循环，满格后整体闪一下（hot）
  function buildComboPips() {
    if (!el.combo) return;
    el.combo.innerHTML = '';
    for (let i = 0; i < 8; i++) el.combo.appendChild(document.createElement('i'));
  }
  function syncCombo() {
    if (!el.combo) return;
    const lit = combo > 0 ? ((combo - 1) % 8) + 1 : 0;
    const dots = el.combo.children;
    for (let i = 0; i < dots.length; i++) dots[i].classList.toggle('on', i < lit);
    el.combo.classList.toggle('hot', combo >= 8);
  }

  function buildLvPips() {
    if (!el.lvPips) return;
    el.lvPips.innerHTML = '';
    const n = LEVELS.length;
    const cur = levelIndex;
    for (let i = 0; i < n; i++) {
      const b = document.createElement('i');
      if (i < cur) b.className = 'done';
      else if (i === cur) b.className = 'on';
      el.lvPips.appendChild(b);
    }
  }

  function syncKeys() {
    const spans = el.hudKeys.children;
    for (let i = 0; i < spans.length; i++) {
      spans[i].classList.toggle('got', i < level.keys.length && level.keys[i].got);
    }
  }

  let lastHud = 0, lastStatus = null;
  function updateHud(force) {
    if (!level || state !== 'play') return;
    const now = performance.now();
    if (!force && now - lastHud < 60) return;
    lastHud = now;
    const e = player ? player.exposure : 0;
    el.exposeFill.style.width = (e * 100).toFixed(0) + '%';
    el.expose.classList.toggle('on', e > 0.02);
    syncCombo();
    const merged = player && player.merged;
    if (merged !== lastStatus) {
      lastStatus = merged;
      el.status.classList.toggle('safe', !!merged);
    }
  }

  // 无文字版本：所有提示改为场景内的视觉反馈，保留空实现以免遗漏调用点
  function toast() {}

  /* ------------------------- 状态切换 ------------------------- */
  function toTitle() {
    state = 'title';
    level = null; player = null; lastStatus = null;
    clearInputEdges(); clearEffects(); curious = null;
    combo = 0; comboBest = 0; perfectFlash = 0;
    el.hud.classList.add('hide');
    el.touch.classList.add('hide');
    el.scrPause.classList.add('hide');
    el.scrClear.classList.add('hide');
    el.scrTitle.classList.remove('hide');
    buildLevelList();
    el.scrTitle.style.animation = 'none';
    void el.scrTitle.offsetWidth;
    el.scrTitle.style.animation = '';
  }

  function togglePause() {
    if (state === 'play') {
      state = 'pause';
      clearInputEdges();  // 暂停瞬间清空按键，避免暂停期间按键在恢复后被 step 消费
      el.scrPause.classList.remove('hide');
      Audio.setHeat(0);
    } else if (state === 'pause') {
      state = 'play';
      clearInputEdges();  // 恢复瞬间再清一次（暂停界面可能按过跳/冲键）
      el.scrPause.classList.add('hide');
      Audio.init();
    }
  }

  function toggleMute() {
    Audio.muted = !Audio.muted;
    if (Audio.master) Audio.master.gain.value = Audio.muted ? 0 : 0.5;
  }

  function buildLevelList() {
    el.lvList.innerHTML = '';
    LEVELS.forEach((L, i) => {
      const b = document.createElement('button');
      b.className = 'lvbtn';
      const dots = document.createElement('span');
      dots.className = 'dots';
      for (let d = 0; d <= i; d++) dots.appendChild(document.createElement('i'));
      b.appendChild(dots);
      b.disabled = i >= save.unlocked;
      b.addEventListener('click', () => { Audio.init(); Audio.ui(); startLevel(i); });
      el.lvList.appendChild(b);
    });
  }

  /* ------------------------- 主循环 ------------------------- */
  const FIXED = 1 / 120;
  let acc = 0, last = performance.now(), fpsT = 0, fpsN = 0;

  function frame(now) {
    // 单层帧：把实际逻辑放进 frameBody，外层保证 requestAnimationFrame 必然再挂载。
    // 任何一帧的异常都不应让整个循环永久停止（曾导致损坏存档时永久黑屏）。
    try {
      frameBody(now);
    } catch (e) {
      if (typeof console !== 'undefined' && console.error) console.error('[NO SUCH PERSON] 帧异常，已恢复到标题：', e);
      try { toTitle(); } catch (_) {}
    }
    requestAnimationFrame(frame);
  }

  function frameBody(now) {
    const raw = Math.min(0.05, (now - last) / 1000);
    last = now;

    if (state === 'play') {
      acc += raw;
      let guard = 0;
      while (acc >= FIXED && guard++ < 8) { step(FIXED); acc -= FIXED; }
    } else if (state === 'wake') {
      acc = 0;
      wakeT -= raw;
      if (wakeT <= 0) startLevel(0);
    } else if (state === 'memory') {
      acc = 0;
      if (!memFreeze) memT -= raw;
      if (memT <= 0) { state = 'clear'; el.scrClear.classList.remove('hide'); }
    } else if (state === 'ending') {
      acc = 0;
      endT -= raw;
      if (endT <= 0) { toTitle(); }
    } else {
      acc = 0;
      if (state === 'title') gameTime += raw;
    }
    updateHud(false);
    render();

    fpsT += raw; fpsN++;
    if (fpsT >= 0.5) {
      el.fps.textContent = Math.round(fpsN / fpsT) + ' FPS';
      fpsT = 0; fpsN = 0;
    }
  }

  /* ------------------------- 绑定 ------------------------- */
  function startIntro() {
    Audio.init(); Audio.ui();
    state = 'wake';
    wakeT = 2.4;
    el.scrTitle.classList.add('hide');
  }
  $('#btnStart').addEventListener('click', startIntro);   // 主入口回到手工设计的 5 关战役
  $('#btnLevels').addEventListener('click', () => {
    Audio.init(); Audio.ui();
    el.lvList.classList.toggle('hide');
    if (!el.lvList.classList.contains('hide')) buildLevelList();
  });
  $('#btnResume').addEventListener('click', () => { Audio.ui(); togglePause(); });
  $('#btnRestart').addEventListener('click', () => { Audio.ui(); el.scrPause.classList.add('hide'); state = 'play'; restartLevel(); });
  $('#btnQuit').addEventListener('click', () => { Audio.ui(); toTitle(); });
  $('#btnNext').addEventListener('click', () => nextOrMenu());
  $('#btnReplay').addEventListener('click', () => { Audio.ui(); restartLevel(); });
  $('#btnMenu').addEventListener('click', () => { Audio.ui(); toTitle(); });

  window.addEventListener('resize', resizeCanvas);
  window.addEventListener('blur', () => { if (state === 'play') togglePause(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'play') togglePause(); });

  resizeCanvas();
  loadArt();
  buildLevelList();
  buildComboPips(); syncCombo();
  showTouch();
  requestAnimationFrame(frame);

  // 调试接口 DEV 开关：测试沙箱（无 location）与显式 ?dev=1 / window.__NSP_DEV__（兼容 __UMBRA_DEV__）时暴露完整接口；
  // 生产浏览器默认只暴露极简只读信息，避免控制台直接跳关/改存档/伪造成就。
  const DEV = (typeof location === 'undefined') || window.__NSP_DEV__ === true || window.__UMBRA_DEV__ === true ||
    (typeof location !== 'undefined' && /[?&]dev=1\b/i.test(location.search || ''));
  if (!DEV) {
    window.UMBRA = Object.freeze({ name: 'NO SUCH PERSON', build: '2.0.0' });
    return;
  }
  window.UMBRA = {
    LEVELS, startLevel, input,
    get dprCap() { return dprCap(); },   // DEV 用：验证触屏/横屏的 DPR 上限判定
    get cam() { return cam; },           // DEV 用：验证相机收敛速度
    get state() { return state; },
    get player() { return player; },
    get level() { return level; },
    get curious() { return curious; },
    get waveCount() { return waveCount; },
    get waveLive() { return waves.length; },
    get markLive() { return level ? level.marks.length : 0; },
    get clueT() { return level ? level.clueT : -1; },
    get depth() { return save.depth; },
    get wakeT() { return wakeT; },
    get memRate() { return player ? (player.memRate || 0.0003) : 0.0003; },
    startIntro: startIntro,
    previewMemory: (k) => { state = 'memory'; memT = 2.4 * (1 - clamp(k, 0, 1)); memFreeze = true; },
    get memoryShown() { return level ? Math.min((level.def.ms || []).length, save.depth) : 0; },
    get negT() { return negT; },
    get endingKind() { return endingKind; },
    get runClean() { return runClean; },
    get combo() { return combo; },
    get comboBest() { return comboBest; },
    get perfectFlash() { return perfectFlash; },
    get exitSignal() { return exitSignal(); },
    setRunClean: (v) => { runClean = !!v; },   // 仅供 DEV 测试：构造无痕/有痕两种路径
    saturateWaves: (n) => { for (let i = 0; i < n; i++) pushWave({ x: 0, y: 0, t: 9, dur: 9, from: 10, to: 10 }); return waves.length; },
    get ach() { return save.ach || {}; },
    get exposureSec() { return exposureSec(); }
  };
})();
