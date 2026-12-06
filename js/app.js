/* Fluent — движок: уроки, карточки, письменные задания с разбором ошибок, интервальные повторения. */
(function () {
  'use strict';

  var LS = 'fluent_progress_v1';
  var DAY = 864e5;
  var INTERVALS = [0, 1, 3, 7, 16, 35, 90];
  var NEW_PER_SESSION = 5;
  var app, session = null, game = null, timer = null, auto = null, voices = [];

  var EW = window.EW = {
    index: [], levels: [], lessons: {}, lex: {},
    register: function (id, rows) {
      var lex = this.lex;
      this.lessons[id] = rows.map(function (r) {
        lex[r[0].toLowerCase()] = r[2];
        return {
          id: id + ':' + r[0], w: r[0], ipa: r[1], ru: r[2],
          lite: !r[3],
          ex: [r[3], r[4]].filter(Boolean).map(function (s) { var p = s.split('|'); return { en: p[0], ru: p[1], alts: p.slice(2) }; }),
          cols: !r[5] ? [] : r[5].split('; ').map(function (s) { var p = s.split(' — '); return { en: p[0], ru: p[1] || '' }; }),
          senses: (r[6] || []).map(function (s) { var p = s.split('|'); return { ru: p[0], en: p[1], exru: p[2] }; }),
          weak: r[7] || ''
        };
      });
    }
  };

  /* ---------- хранение ---------- */
  // всё хранится в localStorage этого браузера; старый прогресс дополняется новыми полями
  function fix(s) {
    s = s && typeof s === 'object' ? s : {};
    s.words = s.words || {};
    s.streak = s.streak || { last: '', n: 0 };
    if (s.rate == null) s.rate = 0.9;
    s.xp = s.xp || 0;
    s.daily = s.daily || { day: '', xp: 0 };
    s.goal = s.goal || 50;
    s.best = s.best || {};
    s.ach = s.ach || {};
    s.stats = s.stats || {};
    s.stats.combo = s.stats.combo || 0; s.stats.games = s.stats.games || 0; s.stats.goals = s.stats.goals || 0;
    s.lvl = s.lvl || 'A1';
    if (s.sound == null) s.sound = true;
    return s;
  }
  var state = fix(null);
  try { var saved = JSON.parse(localStorage.getItem(LS) || 'null'); if (saved && saved.words) state = fix(saved); } catch (e) {}
  function save() { try { localStorage.setItem(LS, JSON.stringify(state)); } catch (e) {} }
  function box(id) { return (state.words[id] || {}).b || 0; }
  function dayStart(t) { var d = new Date(t || Date.now()); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function dayKey(t) { var d = new Date(t); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }
  function setBox(id, b) { b = Math.max(1, Math.min(6, b)); state.words[id] = { b: b, d: dayStart() + INTERVALS[b] * DAY }; }
  function dueIds() { var now = Date.now(); return Object.keys(state.words).filter(function (id) { return state.words[id].d <= now; }); }

  /* ---------- утилиты ---------- */
  function h(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function shuffle(a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  function pick(a) { return a[Math.floor(Math.random() * a.length)]; }
  function tokens(s) { return s.replace(/[.,!?]/g, '').split(' ').map(function (w, i) { return i === 0 && w !== 'I' && !/^I'/.test(w) && !EW.lex[w] ? w.charAt(0).toLowerCase() + w.slice(1) : w; }); }

  /* ---------- очки, цель дня, награды ---------- */
  function todayXP() { return state.daily.day === dayKey(Date.now()) ? state.daily.xp : 0; }
  function addXP(n) {
    if (!n) return;
    var d = dayKey(Date.now());
    if (state.daily.day !== d) state.daily = { day: d, xp: 0 };
    var before = state.daily.xp;
    state.xp += n; state.daily.xp += n;
    if (session) session.xp = (session.xp || 0) + n;
    if (before < state.goal && state.daily.xp >= state.goal) {
      state.stats.goals++;
      toast('🎯 <b>Цель дня выполнена!</b> ' + state.goal + ' XP за сегодня');
      confetti();
    }
    save(); checkAch();
  }
  function markActive() {
    var today = dayKey(Date.now());
    if (state.streak.last !== today) {
      state.streak.n = state.streak.last === dayKey(Date.now() - DAY) ? state.streak.n + 1 : 1;
      state.streak.last = today;
    }
  }
  function counts() { // сколько слов начато и закреплено в каждом уроке
    var m = {};
    Object.keys(state.words).forEach(function (id) {
      var p = id.split(':')[0]; m[p] = m[p] || { s: 0, l: 0 };
      m[p].s++; if (state.words[id].b >= 4) m[p].l++;
    });
    return m;
  }
  function levelInfo(lv, c) {
    var ls = EW.index.filter(function (l) { return l.level === lv; }), r = { total: 0, s: 0, l: 0, lessons: ls };
    ls.forEach(function (l) { r.total += l.n; if (c[l.id]) { r.s += c[l.id].s; r.l += c[l.id].l; } });
    return r;
  }
  function inLevel(lv) { var p = lv.toLowerCase() + '-'; return Object.keys(state.words).some(function (id) { return id.indexOf(p) === 0; }); }
  var ACH = [
    ['first', '🌱', 'Первые шаги', 'Начни учить первое слово', function () { return Object.keys(state.words).length >= 1; }],
    ['w50', '📚', 'Полсотни', '50 слов в работе', function () { return Object.keys(state.words).length >= 50; }],
    ['w150', '🧠', 'Большой словарь', '150 слов в работе', function () { return Object.keys(state.words).length >= 150; }],
    ['l25', '💎', 'Крепкая память', '25 слов закреплено надолго', function () { var n = 0, k; for (k in state.words) if (state.words[k].b >= 4) n++; return n >= 25; }],
    ['s3', '🔥', 'Разгон', '3 дня подряд', function () { return state.streak.n >= 3; }],
    ['s7', '🚀', 'Неделя', '7 дней подряд', function () { return state.streak.n >= 7; }],
    ['c10', '⚡', 'Комбо ×10', '10 верных ответов подряд', function () { return state.stats.combo >= 10; }],
    ['goal', '🎯', 'Цель дня', 'Выполни дневную цель', function () { return state.stats.goals >= 1; }],
    ['xp500', '⭐', '500 XP', 'Набери 500 очков', function () { return state.xp >= 500; }],
    ['xp2000', '🌟', '2000 XP', 'Набери 2000 очков', function () { return state.xp >= 2000; }],
    ['match', '🧩', 'Быстрые пары', 'Собери все пары быстрее 30 секунд', function () { return state.best.match > 0 && state.best.match < 30; }],
    ['blitz', '🏹', 'Снайпер', '15 очков в блице', function () { return (state.best.blitz || 0) >= 15; }],
    ['A2', '🎓', 'Уровень A2', 'Начни слова уровня A2', function () { return inLevel('A2'); }],
    ['B1', '🎓', 'Уровень B1', 'Начни слова уровня B1', function () { return inLevel('B1'); }],
    ['B2', '🎓', 'Уровень B2', 'Начни слова уровня B2', function () { return inLevel('B2'); }],
    ['C1', '🏅', 'Уровень C1', 'Начни слова уровня C1', function () { return inLevel('C1'); }],
    ['C2', '👑', 'Уровень C2', 'Начни слова уровня C2', function () { return inLevel('C2'); }]
  ];
  function checkAch() {
    ACH.forEach(function (a) {
      if (!state.ach[a[0]] && a[4]()) { state.ach[a[0]] = Date.now(); toast(a[1] + ' <b>Новая награда:</b> ' + h(a[2])); confetti(); }
    });
    save();
  }

  /* ---------- эффекты: всплывашки, конфетти, звук ---------- */
  var quiet = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  function toast(html) {
    var box = document.getElementById('toasts');
    if (!box) { box = document.createElement('div'); box.id = 'toasts'; box.className = 'toasts'; document.body.appendChild(box); }
    var t = document.createElement('div'); t.className = 'toast'; t.innerHTML = html; box.appendChild(t);
    setTimeout(function () { t.classList.add('out'); }, 3000);
    setTimeout(function () { t.remove(); }, 3500);
  }
  var confettiOn = false;
  function confetti() {
    if (quiet || confettiOn) return;
    confettiOn = true;
    var c = document.createElement('canvas'), x = c.getContext('2d'), W = c.width = innerWidth, H = c.height = innerHeight, t0 = performance.now();
    c.className = 'confetti'; document.body.appendChild(c);
    var colors = ['#1f5f4a', '#5fc79f', '#e6b45a', '#f08478', '#6c8cff', '#c77dff'];
    var ps = []; for (var i = 0; i < 140; i++) ps.push({ x: W / 2 + (Math.random() - .5) * W * .3, y: H * .35, vx: (Math.random() - .5) * 14, vy: -Math.random() * 14 - 4, r: Math.random() * 6 + 4, a: Math.random() * 6, va: (Math.random() - .5) * .3, c: pick(colors) });
    (function frame(now) {
      x.clearRect(0, 0, W, H);
      ps.forEach(function (p) { p.vy += .35; p.vx *= .99; p.x += p.vx; p.y += p.vy; p.a += p.va; x.save(); x.translate(p.x, p.y); x.rotate(p.a); x.fillStyle = p.c; x.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2); x.restore(); });
      if (now - t0 < 2200) requestAnimationFrame(frame); else { c.remove(); confettiOn = false; }
    })(t0);
  }
  var actx = null;
  function beep(kind) {
    if (!state.sound) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      var notes = kind === 'ok' ? [660, 880] : kind === 'meh' ? [520] : kind === 'win' ? [523, 659, 784, 1047] : [220, 160];
      notes.forEach(function (f, i) {
        var o = actx.createOscillator(), g = actx.createGain(), t = actx.currentTime + i * .09;
        o.type = kind === 'bad' ? 'square' : 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(kind === 'bad' ? .05 : .12, t + .01); g.gain.exponentialRampToValueAtTime(0.0001, t + .16);
        o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + .18);
      });
    } catch (e) {}
  }

  /* ---------- проверка ответов ---------- */
  var CONTR = { "i'm": 'i am', "you're": 'you are', "he's": 'he is', "she's": 'she is', "it's": 'it is', "we're": 'we are', "they're": 'they are', "that's": 'that is', "what's": 'what is', "where's": 'where is', "who's": 'who is', "there's": 'there is', "don't": 'do not', "doesn't": 'does not', "didn't": 'did not', "isn't": 'is not', "aren't": 'are not', "wasn't": 'was not', "weren't": 'were not', "can't": 'can not', 'cannot': 'can not', "couldn't": 'could not', "won't": 'will not', "i'll": 'i will', "you'll": 'you will', "we'll": 'we will', "he'll": 'he will', "she'll": 'she will', "let's": 'let us', "i've": 'i have', "i'd": 'i would',
    'ok': 'okay', 'hi': 'hello', 'mom': 'mother', 'mum': 'mother', 'dad': 'father', 'telephone': 'phone', 'somebody': 'someone', 'till': 'until',
    '1': 'one', '2': 'two', '3': 'three', '4': 'four', '5': 'five', '6': 'six', '7': 'seven', '8': 'eight', '9': 'nine', '10': 'ten' };
  function norm(s) {
    return s.toLowerCase().replace(/[’‘`]/g, "'").replace(/[.,!?;:"]/g, ' ').trim().split(/\s+/)
      .map(function (w) { return CONTR[w] || w; }).join(' ').replace(/\bthank you\b/g, 'thanks').replace(/\blots of\b/g, 'a lot of');
  }
  // слова, которые можно ставить и в начало, и в конец фразы без потери смысла
  var FLOAT = ['today', 'now', 'tomorrow', 'yesterday', 'sometimes', 'please'];
  function floatKey(t, itStart) {
    var a = t.slice(), f = [];
    while (a.length > 1 && FLOAT.indexOf(a[0]) >= 0) f.push(a.shift());
    while (a.length > 1 && FLOAT.indexOf(a[a.length - 1]) >= 0) f.push(a.pop());
    if (itStart && a[1] === 'is' && /^(it|this|that)$/.test(a[0])) a[0] = 'it';
    return a.join(' ') + '#' + f.sort().join(' ');
  }
  function lev(a, b) {
    var d = [], i, j;
    for (i = 0; i <= a.length; i++) { d[i] = [i]; }
    for (j = 0; j <= b.length; j++) d[0][j] = j;
    for (i = 1; i <= a.length; i++) for (j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d;
  }
  function align(u, e) { // пословное сравнение: что заменено, пропущено, лишнее
    var d = [], i, j, ops = [];
    function sc(i, j) { return u[i] === e[j] ? 0 : (e.indexOf(u[i]) >= 0 || u.indexOf(e[j]) >= 0) ? 2 : 1; }
    for (i = 0; i <= u.length; i++) d[i] = [i];
    for (j = 0; j <= e.length; j++) d[0][j] = j;
    for (i = 1; i <= u.length; i++) for (j = 1; j <= e.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + sc(i - 1, j - 1));
    i = u.length; j = e.length;
    while (i > 0 || j > 0) {
      if (i > 0 && j > 0 && u[i - 1] === e[j - 1]) { i--; j--; }
      else if (i > 0 && j > 0 && sc(i - 1, j - 1) === 1 && d[i][j] === d[i - 1][j - 1] + 1) { ops.unshift({ t: 'sub', u: u[i - 1], e: e[j - 1], ui: i - 1 }); i--; j--; }
      else if (i > 0 && d[i][j] === d[i - 1][j] + 1) { ops.unshift({ t: 'extra', u: u[i - 1], ui: i - 1 }); i--; }
      else { ops.unshift({ t: 'miss', e: e[j - 1] }); j--; }
    }
    // слово и «лишнее», и «пропущено» — значит, оно просто не на своём месте
    ops = ops.filter(function (o) {
      if (o.t !== 'extra') return true;
      var m = ops.filter(function (x) { return x.t === 'miss' && x.e === o.u && !x.moved; })[0];
      if (m) { m.moved = true; m.t = 'move'; m.ui = o.ui; return false; }
      return true;
    });
    return { dist: d[u.length][e.length], ops: ops };
  }
  var BE = ['am', 'is', 'are', 'was', 'were'], ART = ['a', 'an', 'the'], PREP = { 'in': 'в', 'on': 'на', 'at': 'в, у', 'with': 'с', 'for': 'для, за', 'of': 'из, принадлежность', 'from': 'из, от', 'about': 'о', 'to': 'к, в' };
  var PAST = { go: 'went', come: 'came', see: 'saw', say: 'said', get: 'got', make: 'made', take: 'took', give: 'gave', know: 'knew', think: 'thought', have: 'had', 'do': 'did', can: 'could', is: 'was', am: 'was', are: 'were' };
  var PAIRS = [
    [['in', 'on', 'at'], 'in — внутри, а ещё месяц, год, время суток (in the room, in the morning). on — на поверхности и дни (on the table, on Monday). at — точка и точное время (at home, at five).'],
    [['much', 'many'], 'many — с тем, что можно посчитать (many friends), much — с тем, что посчитать нельзя (much time).'],
    [['do', 'does'], 'С he, she, it используется does, с остальными — do.'],
    [['this', 'that', 'these', 'those'], 'this и these — то, что рядом (этот, эти). that и those — то, что дальше (тот, те). these и those — для нескольких предметов.'],
    [['i', 'me'], 'I — кто действует («я»), me — на кого направлено действие («меня, мне»).'],
    [['he', 'him', 'his'], 'he — он (действует), him — его, ему (на него направлено действие), his — его (принадлежит ему).'],
    [['she', 'her'], 'she — она (действует), her — её, ей.'],
    [['we', 'us', 'our'], 'we — мы (действуем), us — нас, нам, our — наш.'],
    [['they', 'them', 'their'], 'they — они (действуют), them — их, им, their — их (принадлежит им).'],
    [['say', 'tell', 'speak', 'talk'], 'say — сказать что-то. tell — сказать кому-то (tell me). speak — говорить на языке или официально. talk — разговаривать.'],
    [['home', 'house'], 'house — здание. home — место, где живёшь; «домой» и «дома» — go home, at home.'],
    [['some', 'any'], 'some — в утверждениях (I have some money). any — в вопросах и отрицаниях (Do you have any money?).'],
    [['look', 'see', 'watch'], 'see — видеть. look (at) — смотреть на что-то. watch — наблюдать, смотреть (фильм).'],
    [['listen', 'hear'], 'hear — слышать. listen (to) — слушать внимательно.'],
    [['can', 'could', 'must', 'should', 'will'], 'can — могу, could — мог или «не могли бы вы», must — должен, should — следует, will — будущее время.'],
    [['good', 'well'], 'good — какой? (хороший). well — как? (хорошо): a good cook, he cooks well.']
  ];
  function tr(w) { return EW.lex[w] ? ' («' + w + '» — ' + EW.lex[w] + ')' : ''; }
  function explain(op) {
    var u = op.u, e = op.e, i;
    if (op.t === 'move') return 'Слово «' + e + '» стоит не на своём месте.';
    if (op.t === 'miss') {
      if (ART.indexOf(e) >= 0) return 'Пропущен артикль «' + e + '». Перед существительным в единственном числе обычно стоит a/an (один из многих) или the (конкретный, уже известный).';
      if (BE.indexOf(e) >= 0) return 'Пропущен глагол «' + e + '». По-русски можно сказать «Я дома» без глагола, а в английском глагол обязателен: I am, he is, they are.';
      if (e === 'do' || e === 'does' || e === 'did') return 'Пропущено «' + e + '». Вопросы и отрицания с обычными глаголами строятся через do/does, в прошлом — через did: Do you know? I do not know.';
      if (e === 'to') return 'Пропущено «to». Оно нужно между двумя глаголами (want to go) и при движении куда-то (go to school).';
      if (e === 'it') return 'Пропущено «it». В английском предложении обязательно есть подлежащее, даже формальное: It is cold.';
      if (e === 'not') return 'Пропущено отрицание «not».';
      if (PREP[e]) return 'Пропущен предлог «' + e + '» (' + PREP[e] + ').';
      return 'Пропущено слово «' + e + '»' + tr(e) + '.';
    }
    if (op.t === 'extra') {
      if (ART.indexOf(u) >= 0) return 'Лишний артикль «' + u + '». Он не нужен перед my, your, this, перед именами и в выражениях вроде at home, at work, go home.';
      if (u === 'to') return 'Лишнее «to». После can, must, should, will и перед home оно не ставится: I can go, go home.';
      return 'Лишнее слово «' + u + '».';
    }
    if (BE.indexOf(u) >= 0 && BE.indexOf(e) >= 0) return 'Форма глагола be: с I — am, с he, she, it — is, с you, we, they — are. В прошлом: I, he, she, it — was; you, we, they — were.';
    if ((u === 'a' && e === 'an') || (u === 'an' && e === 'a')) return 'an ставится перед гласным звуком (an apple, an hour), a — перед согласным (a phone).';
    if (ART.indexOf(u) >= 0 && ART.indexOf(e) >= 0) return 'a/an — «один из многих, какой-то», the — «тот самый, уже известный».';
    if (e === u + 's' || e === u + 'es') return 'Нужно «' + e + '»: после he, she, it к глаголу в настоящем времени добавляется -s (he works), а у существительных -s означает «много» (two days).';
    if (u === e + 's' || u === e + 'es') return 'Нужно «' + e + '» без -s. Окончание -s ставится у глагола только после he, she, it и у существительных во множественном числе.';
    if (PAST[u] === e) return 'Здесь прошедшее время: ' + u + ' → ' + e + '.';
    if (PAST[e] === u) return 'Здесь не прошедшее время: нужно «' + e + '», а не «' + u + '». После did и to глагол стоит в начальной форме.';
    for (i = 0; i < PAIRS.length; i++) if (PAIRS[i][0].indexOf(u) >= 0 && PAIRS[i][0].indexOf(e) >= 0) return 'Вместо «' + u + '» нужно «' + e + '». ' + PAIRS[i][1];
    return 'Вместо «' + u + '» нужно «' + e + '»' + tr(e) + (EW.lex[u] ? '. А «' + u + '» — это ' + EW.lex[u] : '') + '.';
  }
  function isTypo(u, e) {
    if (e.length < 4 || EW.lex[u] || CONTR[u] || BE.indexOf(u) >= 0) return false;
    if (e === u + 's' || u === e + 's') return false;
    return lev(u, e)[u.length][e.length] <= (e.length >= 7 ? 2 : 1);
  }
  // возвращает {ok, typo, notes[], marked(html ответа), best(эталон)}
  function check(input, ex) {
    var u = norm(input).split(' ').filter(Boolean);
    var variants = [ex.en].concat(ex.alts || []);
    var itStart = /^Это /.test(ex.ru || '');
    var uk = floatKey(u, itStart), i, best = null, bestV = variants[0];
    for (i = 0; i < variants.length; i++) {
      var e = norm(variants[i]).split(' ');
      if (floatKey(e, itStart) === uk) return { ok: true, notes: [], best: variants[i] };
      var a = align(u, e);
      if (!best || a.dist < best.dist) { best = a; best.e = e; bestV = variants[i]; }
    }
    var ops = best.ops, notes = [], bad = {};
    ops.forEach(function (o) { if (o.ui !== undefined) bad[o.ui] = 1; });
    var marked = u.map(function (w, n) { return bad[n] ? '<mark>' + h(w) + '</mark>' : h(w); }).join(' ');
    if (ops.length && ops.every(function (o) { return o.t === 'sub' && isTypo(o.u, o.e); })) {
      return { ok: true, typo: true, best: bestV, marked: marked, notes: ops.map(function (o) { return 'Опечатка: «' + o.u + '» → «' + o.e + '».'; }) };
    }
    if (u.slice().sort().join(' ') === best.e.slice().sort().join(' ')) {
      notes.push('Слова верные, но порядок другой. В английском порядок жёсткий: кто → что делает → что именно → где → когда. В вопросе вспомогательное слово (do, is, can) выходит вперёд.');
    } else if (ops.length > Math.max(2, best.e.length / 2)) {
      notes.push('Ответ сильно отличается от нужной фразы. Разбор правильного варианта по словам:');
      best.e.filter(function (w, n) { return best.e.indexOf(w) === n && EW.lex[w]; }).forEach(function (w) { notes.push(w + ' — ' + EW.lex[w]); });
    } else {
      ops.slice(0, 3).forEach(function (o) { var t = o.t === 'sub' && isTypo(o.u, o.e) ? 'Опечатка: «' + o.u + '» → «' + o.e + '».' : explain(o); if (notes.indexOf(t) < 0) notes.push(t); });
      if (ops.length > 3) notes.push('Остальные отличия видны при сравнении с правильным вариантом.');
    }
    return { ok: false, notes: notes, best: bestV, marked: marked };
  }
  EW._check = check;

  /* ---------- озвучка ---------- */
  var canSpeak = 'speechSynthesis' in window;
  function loadVoices() { try { voices = speechSynthesis.getVoices(); } catch (e) {} }
  if (canSpeak) { loadVoices(); try { speechSynthesis.onvoiceschanged = loadVoices; } catch (e) {} }
  function speak(text) {
    if (!canSpeak) return;
    try {
      speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-US'; u.rate = state.rate;
      var v = voices.filter(function (x) { return /^en[-_]US/i.test(x.lang); })[0] || voices.filter(function (x) { return /^en/i.test(x.lang); })[0];
      if (v) u.voice = v;
      speechSynthesis.speak(u);
    } catch (e) {}
  }
  function sayBtn(text) { return canSpeak ? '<button class="say" data-say="' + h(text) + '" aria-label="Прослушать">🔊</button>' : ''; }

  /* ---------- загрузка уроков ---------- */
  var files = {}; // один файл может содержать много уроков — грузим его один раз
  function loadFile(f) {
    if (!files[f]) files[f] = new Promise(function (ok, fail) {
      var s = document.createElement('script');
      s.src = 'data/' + f; s.onload = ok;
      s.onerror = function () { delete files[f]; fail(); };
      document.head.appendChild(s);
    });
    return files[f];
  }
  function loadLesson(id) {
    if (EW.lessons[id]) return Promise.resolve(EW.lessons[id]);
    var meta = EW.index.filter(function (l) { return l.id === id; })[0];
    if (!meta) return Promise.reject();
    return loadFile(meta.file).then(function () { if (!EW.lessons[id]) throw 0; return EW.lessons[id]; });
  }
  function findByW(word) { for (var k in EW.lessons) { var f = EW.lessons[k].filter(function (x) { return x.w === word; })[0]; if (f) return f; } return null; }
  function findWord(id) { var l = EW.lessons[id.split(':')[0]] || []; return l.filter(function (w) { return w.id === id; })[0]; }

  /* ---------- экраны ---------- */
  function curLevel() { return EW.levels.filter(function (l) { return l.id === state.lvl; })[0] || EW.levels[0] || { id: 'A1', name: '', desc: '' }; }
  function streakAlive() { return state.streak.last === dayKey(Date.now()) || state.streak.last === dayKey(Date.now() - DAY); }
  function home() {
    var ids = Object.keys(state.words), c = counts(), lv = curLevel();
    var learned = ids.filter(function (id) { return state.words[id].b >= 4; }).length;
    var due = dueIds().length;
    var info = levelInfo(lv.id, c);
    var nextL = info.lessons.filter(function (l) { return (c[l.id] || { s: 0 }).s < l.n; })[0] ||
      EW.index.filter(function (l) { return (c[l.id] || { s: 0 }).s < l.n; })[0];
    var main = due ? '<button class="btn" data-act="review">🔁 Повторить слова: ' + Math.min(due, 20) + '</button>'
      : nextL ? '<button class="btn" data-act="learn" data-id="' + nextL.id + '">▶ Продолжить: ' + h(nextL.level + ' · ' + nextL.title) + '</button>'
      : '<button class="btn" disabled>На сегодня всё</button>';
    var second = due && nextL ? '<button class="btn ghost" data-act="learn" data-id="' + nextL.id + '">Новые слова: ' + h(nextL.level + ' · ' + nextL.title) + '</button>' : '';
    var tx = todayXP(), gp = Math.min(100, Math.round(100 * tx / state.goal));
    var html = '<h1>Английский до автоматизма</h1>' +
      '<div class="stats four"><div class="stat"><b>' + state.xp + '</b><span>⭐ всего XP</span></div>' +
      '<div class="stat"><b>' + (streakAlive() ? state.streak.n || 0 : 0) + '</b><span>🔥 дней подряд</span></div>' +
      '<div class="stat"><b>' + ids.length + '</b><span>слов в работе</span></div>' +
      '<div class="stat"><b>' + learned + '</b><span>закреплено</span></div></div>' +
      '<div class="goal"><div class="flex sb"><b>' + (gp >= 100 ? '✅ Цель дня выполнена' : '🎯 Цель дня') + '</b><span class="muted small">' + tx + ' / ' + state.goal + ' XP</span></div>' +
      '<div class="bar"><i style="width:' + gp + '%"></i></div></div>' + main + second;

    html += '<h2>Уровень</h2><div class="tabs">' + EW.levels.map(function (l) {
      var i = levelInfo(l.id, c), p = i.total ? Math.round(100 * i.s / i.total) : 0;
      return '<button class="tab' + (l.id === lv.id ? ' on' : '') + '" data-lvl="' + l.id + '"><b>' + l.id + '</b><small>' + p + '%</small></button>';
    }).join('') + '</div>';
    html += '<div class="lvlhead"><div><b>' + h(lv.id + ' — ' + lv.name) + '</b><p class="muted small">' + h(lv.desc) + '</p></div>' +
      '<span class="muted small">' + info.s + ' из ' + info.total + ' слов<br>' + info.l + ' закреплено</span></div>' +
      '<div class="bar"><i style="width:' + (info.total ? Math.round(100 * info.s / info.total) : 0) + '%"></i></div>';

    html += '<h2>Игры · ' + h(lv.id) + '</h2><div class="games">' +
      '<a class="game" href="#game-match"><span class="ico">🧩</span><b>Найди пару</b><small>Соедини слово и перевод на время' + (state.best.match ? ' · рекорд ' + state.best.match + ' c' : '') + '</small></a>' +
      '<a class="game" href="#game-blitz"><span class="ico">⚡</span><b>Блиц 60 секунд</b><small>Сколько переводов успеешь' + (state.best.blitz ? ' · рекорд ' + state.best.blitz : '') + '</small></a></div>';

    html += '<h2>Уроки · ' + h(lv.id) + '</h2>';
    if (!info.lessons.length) html += '<p class="muted">Уроков этого уровня пока нет.</p>';
    var firstOpen = 0; info.lessons.some(function (l, i) { firstOpen = i; return (c[l.id] || { s: 0 }).s < l.n; });
    var limit = showAll[lv.id] ? info.lessons.length : Math.max(10, firstOpen + 6);
    info.lessons.forEach(function (l, i) {
      if (i >= limit) return;
      var started = (c[l.id] || { s: 0 }).s, done = (c[l.id] || { l: 0 }).l;
      html += '<a class="lesson" href="#lesson-' + l.id + '"><b>' + (done === l.n ? '✅ ' : '') + h(l.title) + '</b><small>' + h(l.desc) + ' · ' + started + ' из ' + l.n + '</small>' +
        '<div class="bar"><i style="width:' + Math.round(100 * started / l.n) + '%"></i></div></a>';
    });
    if (limit < info.lessons.length) html += '<button class="btn ghost" data-act="all" data-lv="' + lv.id + '">Показать все уроки (' + info.lessons.length + ')</button>';
    app.innerHTML = html;
  }
  var showAll = {};

  function statsView() {
    var c = counts(), got = ACH.filter(function (a) { return state.ach[a[0]]; }).length;
    var html = '<h1>Прогресс и награды</h1>' +
      '<div class="stats four"><div class="stat"><b>' + state.xp + '</b><span>⭐ всего XP</span></div>' +
      '<div class="stat"><b>' + (streakAlive() ? state.streak.n || 0 : 0) + '</b><span>🔥 дней подряд</span></div>' +
      '<div class="stat"><b>' + state.stats.combo + '</b><span>⚡ лучшее комбо</span></div>' +
      '<div class="stat"><b>' + state.stats.games + '</b><span>🎮 игр сыграно</span></div></div><h2>По уровням</h2>';
    EW.levels.forEach(function (l) {
      var i = levelInfo(l.id, c);
      html += '<button class="lvlrow" data-lvl="' + l.id + '" data-go="1"><div class="flex sb"><b>' + h(l.id + ' — ' + l.name) + '</b><span class="muted small">' + i.s + ' / ' + i.total + ' · закреплено ' + i.l + '</span></div>' +
        '<div class="bar"><i style="width:' + (i.total ? Math.round(100 * i.s / i.total) : 0) + '%"></i></div></button>';
    });
    html += '<h2>Награды · ' + got + ' из ' + ACH.length + '</h2><div class="ach">' + ACH.map(function (a) {
      return '<div class="badge' + (state.ach[a[0]] ? '' : ' locked') + '"><span>' + a[1] + '</span><b>' + h(a[2]) + '</b><small>' + h(a[3]) + '</small></div>';
    }).join('') + '</div>' +
      '<h2>Рекорды</h2><p>🧩 Найди пару: <b>' + (state.best.match ? state.best.match + ' c' : '—') + '</b> &nbsp; ⚡ Блиц: <b>' + (state.best.blitz || '—') + '</b></p>';
    app.innerHTML = html;
  }

  function lessonView(id) {
    app.innerHTML = '<p class="muted">Загрузка…</p>';
    loadLesson(id).then(function (words) {
      var meta = EW.index.filter(function (l) { return l.id === id; })[0];
      var fresh = words.filter(function (w) { return !box(w.id); }).length;
      if (state.lvl !== meta.level) { state.lvl = meta.level; save(); }
      var html = '<p class="small"><a href="#home">← Все уроки</a></p><span class="pill">' + h(meta.level) + '</span><h1>' + h(meta.title) + '</h1><p class="muted">' + h(meta.desc) + '</p>' +
        (fresh ? '<button class="btn" data-act="learn" data-id="' + id + '">Учить новые слова (' + Math.min(fresh, NEW_PER_SESSION) + ')</button>' : '<p class="fb ok">Все слова урока в работе. Они придут на повторение по графику.</p>') +
        '<button class="btn ghost" data-act="practice" data-id="' + id + '">Свободная тренировка</button><h2>Слова урока</h2>';
      words.forEach(function (w) {
        var b = box(w.id);
        html += '<details class="word"><summary><span><i class="dot' + (b >= 4 ? ' done' : b ? ' on' : '') + '"></i><b>' + h(w.w) + '</b> ' + (w.ipa ? '<span class="ipa">/' + h(w.ipa) + '/</span>' : '') + '</span><span class="muted">' + h(w.ru) + '</span></summary>' + wordBody(w) + '</details>';
      });
      app.innerHTML = html;
    }, function () { app.innerHTML = '<p>Не удалось загрузить урок.</p><a class="btn ghost" href="#home">Назад</a>'; });
  }

  function ipaP(w) { return w.ipa ? '<p class="ipa">/' + h(w.ipa) + '/</p>' : ''; }
  function exHtml(en, ru) { return '<div class="flex">' + sayBtn(en) + '<div><p>' + h(en) + '</p><p class="ru">' + h(ru) + '</p></div></div>'; }
  function wordBody(w) {
    var more = w.senses.length ? '<div class="cols"><span class="muted">Другие значения:</span>' + w.senses.map(function (s) {
      return '<div class="sense"><b>' + h(s.ru) + '</b>' + exHtml(s.en, s.exru) + '</div>';
    }).join('') + '</div>' : '';
    var weak = w.weak ? '<div class="cols"><span class="muted">В быстрой речи без ударения:</span> <span class="ipa">/' + h(w.weak) + '/</span></div>' : '';
    return w.ex.map(function (e) { return '<div class="ex">' + exHtml(e.en, e.ru) + '</div>'; }).join('') + more + weak +
      (w.cols.length ? '<div class="cols"><span class="muted">Часто вместе:</span><br>' + w.cols.map(function (c) { return '<span><b>' + h(c.en) + '</b>' + (c.ru ? ' — ' + h(c.ru) : '') + '</span>'; }).join('') + '</div>' : '');
  }

  function prefs() {
    app.innerHTML = '<h1>Настройки</h1><label>Скорость озвучки: <span id="rv">' + state.rate + '</span></label>' +
      '<input type="range" id="rate" min="0.5" max="1.2" step="0.1" value="' + state.rate + '">' +
      '<button class="btn ghost" data-say="How are you today?">Проверить голос</button>' +
      '<label>Цель дня</label><select id="goal" class="ans">' + [20, 50, 100, 200].map(function (g) {
        return '<option value="' + g + '"' + (state.goal === g ? ' selected' : '') + '>' + g + ' XP — ' + { 20: 'спокойно', 50: 'обычно', 100: 'серьёзно', 200: 'интенсив' }[g] + '</option>';
      }).join('') + '</select>' +
      '<label class="check"><input type="checkbox" id="sound"' + (state.sound ? ' checked' : '') + '> Звуки верных и неверных ответов</label>' +
      '<h2>Перенос прогресса</h2><p class="muted small">Прогресс хранится в этом браузере. Скопируй текст ниже, чтобы перенести его на другое устройство, или вставь сюда сохранённый.</p>' +
      '<textarea id="dump" rows="5">' + h(JSON.stringify(state)) + '</textarea>' +
      '<button class="btn ghost" data-act="import">Загрузить из поля</button>' +
      '<button class="btn bad" data-act="reset">Сбросить весь прогресс</button><p id="msg" class="muted small"></p>';
  }

  /* ---------- сессия ---------- */
  // типы заданий: intro, card, gap (вписать слово), build (собрать), col (сочетание), listen (диктант), type (перевод на скорость)
  // у облегчённых слов нет примеров: задания с фразами заменяются заданиями на само слово
  var LITE = { gap: 'rchoice', build: 'wtype', col: 'choice', listen: 'wlisten', type: 'wtype' };
  function item(t, w, n) {
    if (!w.ex.length && LITE[t]) t = LITE[t];
    var it = { t: t, w: w, ex: w.ex[n] || w.ex[0], tries: 0 };
    if (t === 'gap') {
      var m = new RegExp('(^|[^A-Za-z\'])(' + w.w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:es|s)?)(?![A-Za-z\'])', 'i').exec(it.ex.en);
      if (m) { it.gap = m[2]; it.gapped = it.ex.en.slice(0, m.index + m[1].length) + '_____' + it.ex.en.slice(m.index + m[0].length); } else it.t = 'type';
    }
    if (t === 'col') { var c = w.cols.filter(function (x) { return x.ru; }); if (c.length) it.col = pick(c); else it.t = 'type'; }
    var pool = EW.lessons[w.id.split(':')[0]] || [];
    if (t === 'choice') { it.opts = choiceOpts(w, pool); it.ans = w.ru; if (it.opts.length < 3) it.t = w.lite ? 'wtype' : 'type'; }
    if (t === 'rchoice') {
      var seen = {}; seen[w.w] = 1;
      it.opts = shuffle(shuffle(pool).filter(function (x) { if (seen[x.w]) return false; seen[x.w] = 1; return true; }).slice(0, 3).map(function (x) { return x.w; }).concat([w.w]));
      it.ans = w.w; if (it.opts.length < 3) it.t = 'wtype';
    }
    if (it.t === 'listen' && !canSpeak) it.t = 'type';
    if (it.t === 'wlisten' && !canSpeak) it.t = 'wtype';
    return it;
  }
  function uniqRu(list) { var seen = {}; return list.filter(function (x) { if (seen[x.ru]) return false; seen[x.ru] = 1; return true; }); }
  function choiceOpts(w, pool) {
    var others = shuffle(uniqRu(pool.filter(function (x) { return x.ru !== w.ru; }))).slice(0, 3).map(function (x) { return x.ru; });
    return shuffle(others.concat([w.ru]));
  }
  function start(kind, words, queue, back) {
    session = { kind: kind, words: words, queue: queue, total: queue.length, done: 0, errs: {}, slow: {}, back: back, combo: 0, xp: 0 };
    step();
  }
  function startLearn(id) {
    loadLesson(id).then(function (all) {
      var words = all.filter(function (w) { return !box(w.id); }).slice(0, NEW_PER_SESSION);
      if (!words.length) return lessonView(id);
      var q = words.map(function (w) { return item('intro', w, 0); });
      var rounds = words.every(function (w) { return w.lite; }) ? [['choice', 0], ['rchoice', 0], ['wlisten', 0], ['wtype', 0]]
        : [['choice', 0], ['gap', 0], ['build', 1], ['col', 0], ['listen', 0], ['type', 1]];
      rounds.forEach(function (r) {
        q = q.concat(shuffle(words).map(function (w) { return item(r[0], w, r[1]); }));
      });
      start('learn', words, q, 'home');
    });
  }
  function startPractice(id) {
    loadLesson(id).then(function (all) {
      var types = ['choice', 'type', 'gap', 'col', 'listen', 'build', 'card'];
      var words = shuffle(all).slice(0, 12);
      start('practice', words, words.map(function (w, i) { return item(types[i % types.length], w, i % 2); }), 'lesson-' + id);
    });
  }
  function startReview() {
    var ids = dueIds().slice(0, 20);
    var lessons = {}; ids.forEach(function (id) { lessons[id.split(':')[0]] = 1; });
    Promise.all(Object.keys(lessons).map(function (l) { return loadLesson(l).catch(function () {}); })).then(function () {
      var words = ids.map(findWord).filter(Boolean);
      if (!words.length) return home();
      var q = shuffle(words).map(function (w) {
        var b = box(w.id), t = b <= 1 ? pick(['build', 'gap', 'choice']) : b === 2 ? pick(['col', 'listen', 'type']) : 'type';
        var it = item(t, w, Math.random() < 0.5 ? 0 : 1);
        if (b >= 3 && w.senses.length && Math.random() < 0.35) { var s = pick(w.senses); it.t = 'type'; it.ex = { en: s.en, ru: s.exru, alts: [] }; it.sense = s.ru; }
        return it;
      });
      start('review', words, q, 'home');
    });
  }

  function stage(kind, body, extra) {
    var pct = Math.round(100 * session.done / session.total);
    app.innerHTML = '<div class="sbar"><div class="bar"><i style="width:' + pct + '%"></i></div><span class="combo' + (session.combo >= 2 ? '' : ' hide') + '" id="combo">🔥 ×' + session.combo + '</span></div><div class="stage"><div class="kind"><span>' + kind + '</span><span id="clock">' + (extra || '') + '</span></div>' + body + '<div id="fb"></div></div>' +
      '<button class="link" data-act="quit">Закончить</button>';
    window.scrollTo(0, 0);
  }
  function inputHtml(ph, hint) {
    return '<input class="ans" id="ans" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="' + (ph || 'In English…') + '">' +
      '<button class="btn" data-act="check">Проверить</button>' + (hint ? '<button class="link" data-act="hint">Подсказка</button><p id="hint" class="ipa"></p>' : '');
  }
  function focusInput() { var i = document.getElementById('ans'); if (i) try { i.focus(); } catch (e) {} }

  function step() {
    clearInterval(timer); clearTimeout(auto);
    var it = session.queue[0];
    if (!it) return finish();
    session.t0 = Date.now(); session.answered = false; session.hinted = false;
    var w = it.w;
    if (it.t === 'intro') {
      stage('Новое слово', '<div class="flex"><div class="big">' + h(w.w) + '</div>' + sayBtn(w.w) + '</div>' + ipaP(w) + '<p class="prompt">' + h(w.ru) + '</p>' + wordBody(w) + '<button class="btn" data-act="next">Дальше</button>');
      speak(w.w);
    } else if (it.t === 'choice') {
      stage('Выбери перевод', '<div class="flex"><div class="big">' + h(w.w) + '</div>' + sayBtn(w.w) + '</div>' + ipaP(w) + '<div class="opts">' +
        it.opts.map(function (o, i) { return '<button class="opt" data-opt="' + i + '"><kbd>' + (i + 1) + '</kbd>' + h(o) + '</button>'; }).join('') + '</div>');
      speak(w.w);
    } else if (it.t === 'rchoice') {
      stage('Выбери слово', '<p class="muted">Как по-английски:</p><p class="prompt">' + h(w.ru) + '</p><div class="opts">' +
        it.opts.map(function (o, i) { return '<button class="opt" data-opt="' + i + '"><kbd>' + (i + 1) + '</kbd>' + h(o) + '</button>'; }).join('') + '</div>');
    } else if (it.t === 'wtype') {
      stage('Напиши слово', '<p class="muted">Как по-английски:</p><p class="prompt">' + h(w.ru) + '</p><p class="ipa">' + h(w.w.charAt(0) + w.w.slice(1).replace(/[A-Za-z]/g, '·')) + '</p>' + inputHtml('Слово…'));
      focusInput();
    } else if (it.t === 'wlisten') {
      stage('Услышь слово', '<div class="flex">' + sayBtn(w.w) + '<p class="muted">Послушай и напиши слово.</p></div>' + inputHtml('Слово…'));
      speak(w.w); focusInput();
    } else if (it.t === 'card') {
      stage('Карточка', '<div class="flex"><div class="big">' + h(w.w) + '</div>' + sayBtn(w.w) + '</div>' + ipaP(w) + '<p class="muted">Вспомни перевод и пример.</p><div id="back"><button class="btn" data-act="flip">Показать</button></div>');
    } else if (it.t === 'build') {
      it.toks = shuffle(tokens(it.ex.en)); it.pick = [];
      stage('Собери фразу', '<p class="prompt">' + h(it.ex.ru) + '</p><div id="bz"></div><button class="btn" data-act="checkbuild">Проверить</button>');
      drawBuild();
    } else if (it.t === 'gap') {
      stage('Впиши слово', '<p class="prompt">' + h(it.gapped) + '</p><p class="muted">' + h(it.ex.ru) + '</p>' + inputHtml('Слово…'));
      focusInput();
    } else if (it.t === 'col') {
      stage('Сочетание', '<p class="muted">Напиши по-английски:</p><p class="prompt">' + h(it.col.ru) + '</p>' + inputHtml());
      focusInput();
    } else if (it.t === 'listen') {
      stage('Диктант', '<div class="flex">' + sayBtn(it.ex.en) + '<p class="muted">Послушай и напечатай по-английски.</p></div>' + inputHtml());
      speak(it.ex.en); focusInput();
    } else {
      stage('Перевод на скорость', (it.sense ? '<p class="muted">Значение: ' + h(it.sense) + '</p>' : '') + '<p class="prompt">' + h(it.ex.ru) + '</p>' + inputHtml('', true), '0.0 c');
      timer = setInterval(function () { var c = document.getElementById('clock'); if (c) c.textContent = ((Date.now() - session.t0) / 1000).toFixed(1) + ' c'; }, 100);
      focusInput();
    }
  }

  function drawBuild() {
    var it = session.queue[0], z = document.getElementById('bz'); if (!z) return;
    z.innerHTML = '<div class="chips answer">' + it.pick.map(function (i, n) { return '<button class="chip" data-unpick="' + n + '">' + h(it.toks[i]) + '</button>'; }).join('') + '</div>' +
      '<div class="chips">' + it.toks.map(function (t, i) { return '<button class="chip' + (it.pick.indexOf(i) >= 0 ? ' used' : '') + '" data-pick="' + i + '">' + h(t) + '</button>'; }).join('') + '</div>';
  }

  // res: {ok, typo, notes, best, marked}; right — что показать как правильный вариант
  function answer(res, right) {
    if (session.answered) return;
    session.answered = true; clearInterval(timer);
    var it = session.queue[0], ms = Date.now() - session.t0, ok = res.ok;
    var slow = ok && it.t === 'type' && (session.hinted || ms > 5000 + 500 * right.length);
    var fb = document.getElementById('fb'), html;
    app.querySelectorAll('[data-act="check"],[data-act="checkbuild"],[data-act="hint"]').forEach(function (b) { b.disabled = true; });
    var why = res.notes && res.notes.length ? '<ul class="why">' + res.notes.map(function (n) { return '<li>' + h(n) + '</li>'; }).join('') + '</ul>' : '';
    var gain = 0;
    if (ok) {
      session.combo++;
      if (session.combo > state.stats.combo) state.stats.combo = session.combo;
      gain = (res.typo || slow ? 5 : it.t === 'type' ? 15 : 10) + Math.min(session.combo - 1, 5) * 2;
      beep(res.typo || slow ? 'meh' : 'ok');
    } else { session.combo = 0; beep('bad'); }
    var cb = document.getElementById('combo');
    if (cb) { cb.textContent = '🔥 ×' + session.combo; cb.classList.toggle('hide', session.combo < 2); }
    var badge = gain ? '<span class="xp">+' + gain + ' XP</span>' + (session.combo >= 3 ? '<span class="combo">🔥 ×' + session.combo + '</span>' : '') : '';
    if (ok) {
      if (slow) session.slow[it.w.id] = 1;
      var head = res.typo ? 'Верно, но с опечаткой' : slow ? (session.hinted ? 'Верно, с подсказкой' : 'Верно, но медленно — ' + (ms / 1000).toFixed(1) + ' c') : it.t === 'type' ? '⚡ Быстро и верно — ' + (ms / 1000).toFixed(1) + ' c' : 'Верно';
      html = '<div class="fb ' + (slow || res.typo ? 'slow' : 'ok') + '">' + head + badge + '<small>' + h(right) + '</small></div>' + why;
    } else {
      html = '<div class="fb bad">Не совсем' + (res.marked ? '<small>Твой ответ: ' + res.marked + '</small>' : '') + '<small>Правильно: <b>' + h(right) + '</b></small></div>' +
        (why ? '<p class="muted small whyh">Почему:</p>' + why : '') +
        (/^(type|col|wtype|wlisten)$/.test(it.t) ? '<button class="link" data-act="override">Мой вариант тоже верный</button>' : '');
    }
    it.ok = ok;
    fb.innerHTML = html + '<button class="btn" data-act="next">Дальше</button>';
    addXP(gain);
    speak(it.t === 'col' ? it.col.en : (/choice|^w/.test(it.t) || !it.ex) ? it.w.w : it.ex.en);
    if (ok && !res.typo && !slow) { var s = session; auto = setTimeout(function () { if (session === s && s.queue[0] === it) next(); }, /choice/.test(it.t) ? 900 : 1500); }
    else { try { fb.scrollIntoView({ block: 'nearest' }); } catch (e) {} }
  }

  function next() {
    clearTimeout(auto);
    var it = session.queue.shift();
    if (it.t !== 'intro' && it.ok === false) {
      session.errs[it.w.id] = 1;
      if (it.tries < 2) { it.tries++; it.ok = undefined; session.queue.push(it); session.total++; }
    }
    session.done++;
    step();
  }

  function finish() {
    var s = session, errs = Object.keys(s.errs).length;
    if (s.kind !== 'practice') {
      s.words.forEach(function (w) {
        var b = box(w.id);
        if (s.kind === 'learn') setBox(w.id, Math.max(1, b));
        else if (s.errs[w.id]) setBox(w.id, 1);
        else setBox(w.id, s.slow[w.id] ? b : b + 1);
      });
    }
    markActive();
    var bonus = errs ? 0 : 20; // бонус за сессию без ошибок
    session = null; addXP(bonus);
    save(); checkAch(); beep('win'); confetti();
    var back = s.back;
    app.innerHTML = '<div class="stage"><div class="big">' + (errs ? 'Готово 👏' : 'Идеально! 🎉') + '</div>' +
      '<div class="stats"><div class="stat"><b>+' + ((s.xp || 0) + bonus) + '</b><span>XP за сессию</span></div><div class="stat"><b>' + s.words.length + '</b><span>слов</span></div><div class="stat"><b>' + errs + '</b><span>с ошибками</span></div></div>' +
      (bonus ? '<p class="muted small">+' + bonus + ' XP бонус за сессию без единой ошибки.</p>' : '') +
      (s.kind === 'learn' ? '<p class="muted">Эти слова вернутся завтра, потом через 3, 7, 16, 35 и 90 дней.</p>' : '') +
      (s.kind === 'review' ? '<p class="muted">Быстрые верные ответы отодвигают слово дальше, ошибки возвращают его на завтра.</p>' : '') +
      '</div><a class="btn" href="#' + back + '" data-act="leave">Продолжить</a>';
  }

  /* ---------- игры ---------- */
  function levelWords(lv) {
    var ls = EW.index.filter(function (l) { return l.level === lv; });
    return Promise.all(ls.map(function (l) { return loadLesson(l.id).catch(function () { return []; }); }))
      .then(function (a) { return [].concat.apply([], a); });
  }
  function stopAll() { session = null; game = null; clearInterval(timer); clearTimeout(auto); }
  function gameOver(title, statsHtml, extra, again) {
    clearInterval(timer);
    state.stats.games++; markActive(); save(); checkAch(); beep('win'); confetti();
    app.innerHTML = '<div class="stage center"><div class="big">' + title + '</div><div class="stats">' + statsHtml + '</div>' + (extra || '') + '</div>' +
      '<button class="btn" data-act="game" data-g="' + again + '">Ещё раз</button><a class="btn ghost" href="#home">На главную</a>';
  }

  // Найди пару: 6 слов, соединить английское и перевод на время
  function startMatch() {
    stopAll(); app.innerHTML = '<p class="muted">Загрузка…</p>';
    var lv = state.lvl;
    levelWords(lv).then(function (all) {
      var known = all.filter(function (w) { return box(w.id); });
      var src = uniqRu(known.length >= 6 ? known : all);
      if (src.length < 4) { app.innerHTML = '<p>Для игры пока мало слов.</p><a class="btn ghost" href="#home">Назад</a>'; return; }
      var ws = shuffle(src).slice(0, 6), idx = ws.map(function (w, i) { return i; });
      game = { kind: 'match', ws: ws, n: 0, miss: 0, sel: null, lock: false, t0: Date.now() };
      var tile = function (side, i, text) { return '<button class="tile' + (side === 'en' ? ' en' : '') + '" data-m="' + side + ':' + i + '">' + h(text) + '</button>'; };
      app.innerHTML = '<div class="gamehead"><b>🧩 Найди пару · ' + h(lv) + '</b><span id="clock" class="muted">0.0 c</span></div>' +
        '<p class="muted small">Нажми на английское слово, потом на его перевод.' + (known.length >= 6 ? ' Слова — из тех, что ты уже учишь.' : '') + '</p>' +
        '<div class="match"><div class="col">' + shuffle(idx).map(function (i) { return tile('en', i, ws[i].w); }).join('') + '</div>' +
        '<div class="col">' + shuffle(idx).map(function (i) { return tile('ru', i, ws[i].ru); }).join('') + '</div></div>' +
        '<button class="link" data-act="quit">Закончить</button>';
      var g = game;
      timer = setInterval(function () { var c = document.getElementById('clock'); if (c && game === g) c.textContent = ((Date.now() - g.t0) / 1000).toFixed(1) + ' c'; }, 100);
    });
  }
  function matchClick(t) {
    var g = game, p = t.dataset.m.split(':'), side = p[0], i = +p[1];
    if (g.lock || t.classList.contains('gone')) return;
    if (side === 'en') speak(g.ws[i].w);
    if (!g.sel || g.sel.side === side) {
      if (g.sel) g.sel.el.classList.remove('sel');
      g.sel = { side: side, i: i, el: t }; t.classList.add('sel'); return;
    }
    var a = g.sel.el; g.sel = null; a.classList.remove('sel');
    if (+a.dataset.m.split(':')[1] === i) {
      a.classList.add('gone'); t.classList.add('gone'); beep('ok'); g.n++;
      if (g.n === g.ws.length) setTimeout(endMatch, 350);
    } else {
      g.miss++; g.lock = true; beep('bad');
      a.classList.add('shake'); t.classList.add('shake');
      setTimeout(function () { a.classList.remove('shake'); t.classList.remove('shake'); g.lock = false; }, 450);
    }
  }
  function endMatch() {
    var g = game; if (!g) return;
    var sec = +((Date.now() - g.t0) / 1000).toFixed(1), rec = !state.best.match || sec < state.best.match;
    if (rec) state.best.match = sec;
    var xp = Math.max(10, 40 - g.miss * 4 - Math.floor(sec / 10) * 2);
    game = null; addXP(xp);
    gameOver(rec ? 'Новый рекорд! 🏆' : 'Все пары найдены!',
      '<div class="stat"><b>' + sec + ' c</b><span>время</span></div><div class="stat"><b>' + g.miss + '</b><span>промахов</span></div><div class="stat"><b>+' + xp + '</b><span>XP</span></div>',
      '<p class="muted">Рекорд: ' + state.best.match + ' c</p>' + '<div class="review">' + g.ws.map(function (w) { return '<span><b>' + h(w.w) + '</b> — ' + h(w.ru) + '</span>'; }).join('') + '</div>', 'match');
  }

  // Блиц: 60 секунд, выбрать перевод; ошибка отнимает 3 секунды
  function startBlitz() {
    stopAll(); app.innerHTML = '<p class="muted">Загрузка…</p>';
    var lv = state.lvl;
    levelWords(lv).then(function (all) {
      var pool = uniqRu(all);
      if (pool.length < 4) { app.innerHTML = '<p>Для игры пока мало слов.</p><a class="btn ghost" href="#home">Назад</a>'; return; }
      game = { kind: 'blitz', lv: lv, pool: pool, score: 0, combo: 0, best: 0, end: Date.now() + 60000, wrong: [], lock: false, w: null };
      blitzQ();
      var g = game;
      timer = setInterval(function () {
        if (game !== g) return;
        var left = Math.max(0, g.end - Date.now()), b = document.getElementById('tbar'), c = document.getElementById('clock');
        if (b) { b.style.width = (left / 600) + '%'; b.parentNode.classList.toggle('low', left < 10000); }
        if (c) c.textContent = Math.ceil(left / 1000) + ' c';
        if (!left) endBlitz();
      }, 100);
    });
  }
  function blitzQ() {
    var g = game, w;
    do { w = pick(g.pool); } while (g.pool.length > 1 && w === g.w);
    g.w = w; g.opts = choiceOpts(w, g.pool); g.lock = false;
    var left = Math.max(0, g.end - Date.now());
    app.innerHTML = '<div class="gamehead"><b>⚡ Блиц · ' + h(g.lv) + '</b><span><span id="clock" class="muted">' + Math.ceil(left / 1000) + ' c</span> · очки <b>' + g.score + '</b></span></div>' +
      '<div class="bar timer"><i id="tbar" style="width:' + (left / 600) + '%"></i></div>' +
      '<div class="stage"><div class="flex center-row"><div class="big">' + h(w.w) + '</div>' + sayBtn(w.w) + '</div>' +
      '<div class="opts">' + g.opts.map(function (o, i) { return '<button class="opt" data-bo="' + i + '"><kbd>' + (i + 1) + '</kbd>' + h(o) + '</button>'; }).join('') + '</div>' +
      '<p class="center combo-line">' + (g.combo >= 3 ? '<span class="combo">🔥 ×' + g.combo + '</span>' : '&nbsp;') + '</p></div>' +
      '<button class="link" data-act="quit">Закончить</button>';
  }
  function blitzClick(t) {
    var g = game; if (g.lock) return;
    var i = +t.dataset.bo, ok = g.opts[i] === g.w.ru;
    g.lock = true;
    if (ok) {
      g.score++; g.combo++; if (g.combo > g.best) g.best = g.combo;
      t.classList.add('ok'); beep('ok');
      setTimeout(function () { if (game === g) blitzQ(); }, 220);
    } else {
      g.combo = 0; g.end -= 3000; g.wrong.push(g.w); beep('bad');
      t.classList.add('bad');
      app.querySelectorAll('[data-bo]').forEach(function (b) { if (g.opts[+b.dataset.bo] === g.w.ru) b.classList.add('ok'); });
      setTimeout(function () { if (game === g) blitzQ(); }, 900);
    }
  }
  function endBlitz() {
    var g = game; if (!g) return;
    var rec = g.score > (state.best.blitz || 0);
    if (rec) state.best.blitz = g.score;
    if (g.best > state.stats.combo) state.stats.combo = g.best;
    var xp = g.score * 3 + (rec && g.score ? 10 : 0);
    game = null; addXP(xp);
    var seen = {}, wrong = g.wrong.filter(function (w) { if (seen[w.id]) return false; seen[w.id] = 1; return true; });
    gameOver(rec && g.score ? 'Новый рекорд! 🏆' : 'Время вышло!',
      '<div class="stat"><b>' + g.score + '</b><span>верных</span></div><div class="stat"><b>' + g.best + '</b><span>лучшее комбо</span></div><div class="stat"><b>+' + xp + '</b><span>XP</span></div>',
      '<p class="muted">Рекорд: ' + (state.best.blitz || 0) + '</p>' +
      (wrong.length ? '<p class="small"><b>Ошибки — повтори:</b></p><div class="review">' + wrong.map(function (w) { return '<span><b>' + h(w.w) + '</b> — ' + h(w.ru) + '</span>'; }).join('') + '</div>' : '<p class="fb ok">Ни одной ошибки!</p>'), 'blitz');
  }

  /* ---------- события ---------- */
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-say],[data-act],[data-pick],[data-unpick],[data-opt],[data-m],[data-bo],[data-lvl]'); if (!t) return;
    if (t.dataset.say) { e.preventDefault(); return speak(t.dataset.say); }
    if (t.dataset.lvl) { state.lvl = t.dataset.lvl; save(); if (t.dataset.go) location.hash = '#home'; else home(); return; }
    if (t.dataset.m && game && game.kind === 'match') return matchClick(t);
    if (t.dataset.bo && game && game.kind === 'blitz') return blitzClick(t);
    var it = session && session.queue[0];
    if (t.dataset.pick && it && !session.answered) { it.pick.push(+t.dataset.pick); return drawBuild(); }
    if (t.dataset.unpick && it && !session.answered) { it.pick.splice(+t.dataset.unpick, 1); return drawBuild(); }
    if (t.dataset.opt && it && it.opts && !session.answered) {
      var oi = +t.dataset.opt, okc = it.opts[oi] === it.ans;
      app.querySelectorAll('[data-opt]').forEach(function (b) { var j = +b.dataset.opt; b.disabled = true; if (it.opts[j] === it.ans) b.classList.add('ok'); else if (j === oi) b.classList.add('bad'); });
      var wrongW = it.t === 'rchoice' ? (findByW(it.opts[oi]) || {}).ru : '';
      return answer({ ok: okc, notes: okc ? [] : [it.t === 'rchoice' ? '«' + it.w.ru + '» — это «' + it.w.w + '»' + (wrongW ? ', а «' + it.opts[oi] + '» — это «' + wrongW + '».' : '.') : '«' + it.w.w + '» — это «' + it.w.ru + '», а «' + it.opts[oi] + '» — другое слово.'] }, it.w.w + ' — ' + it.w.ru);
    }
    var v;
    switch (t.dataset.act) {
      case 'learn': return startLearn(t.dataset.id);
      case 'practice': return startPractice(t.dataset.id);
      case 'review': return startReview();
      case 'next': return next();
      case 'quit': stopAll(); return route();
      case 'game': return t.dataset.g === 'match' ? startMatch() : startBlitz();
      case 'leave': stopAll(); return route();
      case 'flip':
        document.getElementById('back').innerHTML = '<p class="prompt">' + h(it.w.ru) + '</p>' + (it.ex ? '<div class="ex">' + exHtml(it.ex.en, it.ex.ru) + '</div>' : '') +
          '<div class="row"><button class="btn ghost" data-act="forgot">Не помню</button><button class="btn" data-act="knew">Помню</button></div>';
        return speak(it.w.w);
      case 'forgot': it.ok = false; session.combo = 0; return next();
      case 'knew': it.ok = true; session.combo++; beep('ok'); addXP(5); return next();
      case 'hint':
        session.hinted = true;
        document.getElementById('hint').textContent = it.ex.en.split(' ').map(function (w) { return w.charAt(0) + w.slice(1).replace(/[A-Za-z]/g, '·'); }).join(' ');
        return focusInput();
      case 'all': showAll[t.dataset.lv] = 1; return home();
      case 'check':
        v = document.getElementById('ans').value; if (!v.trim()) return;
        if (it.t === 'wtype' || it.t === 'wlisten') {
          var u = norm(v), e2 = norm(it.w.w), okw = u === e2, typo = !okw && e2.length >= 4 && lev(u, e2)[u.length][e2.length] <= (e2.length >= 8 ? 2 : 1);
          return answer({ ok: okw || typo, typo: typo, notes: typo ? ['Опечатка: правильно «' + it.w.w + '».'] : okw ? [] : (EW.lex[u] ? ['«' + v.trim() + '» — это «' + EW.lex[u] + '».'] : []), marked: okw ? '' : h(v) }, it.w.w + ' — ' + it.w.ru);
        }
        if (it.t === 'gap') {
          var okg = norm(v) === norm(it.gap);
          return answer({ ok: okg, notes: okg ? [] : ['Здесь нужно «' + it.gap + '» — ' + it.w.ru + '.'], marked: okg ? '' : h(v) }, it.ex.en);
        }
        if (it.t === 'col') {
          var r = check(v, { en: it.col.en, ru: '', alts: [] });
          if (!r.ok) r.notes.push('Сочетания лучше запоминать целиком, как одно слово: ' + it.col.en + ' — ' + it.col.ru + '.');
          return answer(r, it.col.en);
        }
        v = check(v, it.ex); return answer(v, v.ok && !v.typo ? it.ex.en : v.best);
      case 'checkbuild': v = check(it.pick.map(function (i) { return it.toks[i]; }).join(' '), it.ex); return answer(v, it.ex.en);
      case 'override': it.ok = true; t.textContent = 'Засчитано'; t.disabled = true; return;
      case 'import':
        try { var d = JSON.parse(document.getElementById('dump').value); if (!d.words) throw 0; state = fix(d); save(); document.getElementById('msg').textContent = 'Прогресс загружен.'; }
        catch (x) { document.getElementById('msg').textContent = 'Не получилось прочитать текст.'; }
        return;
      case 'reset':
        if (t.dataset.sure) { state = fix({ rate: state.rate, sound: state.sound, goal: state.goal }); save(); return prefs(); }
        t.dataset.sure = 1; t.textContent = 'Нажми ещё раз, чтобы стереть всё'; return;
    }
  });
  document.addEventListener('keydown', function (e) {
    if (/^[1-4]$/.test(e.key) && !/INPUT|TEXTAREA|SELECT/.test((e.target.tagName || ''))) {
      var k = +e.key - 1, ob = game && game.kind === 'blitz' ? app.querySelector('[data-bo="' + k + '"]') : session ? app.querySelector('[data-opt="' + k + '"]') : null;
      if (ob && !ob.disabled) { e.preventDefault(); return ob.click(); }
    }
    if (e.key !== 'Enter' || !session) return;
    var b = app.querySelector('[data-act="next"]') || app.querySelector('[data-act="check"]') || app.querySelector('[data-act="checkbuild"]') || app.querySelector('[data-act="flip"]');
    if (b && !b.disabled) { e.preventDefault(); b.click(); }
  });
  document.addEventListener('input', function (e) {
    if (e.target.id === 'rate') { state.rate = +e.target.value; document.getElementById('rv').textContent = state.rate; save(); }
  });
  document.addEventListener('change', function (e) {
    if (e.target.id === 'goal') { state.goal = +e.target.value; save(); }
    if (e.target.id === 'sound') { state.sound = e.target.checked; save(); if (state.sound) beep('ok'); }
  });

  function route() {
    if (session || game) return;
    var p = location.hash.slice(1);
    if (p.indexOf('lesson-') === 0) lessonView(p.slice(7));
    else if (p === 'prefs') prefs();
    else if (p === 'stats') statsView();
    else if (p === 'game-match') startMatch();
    else if (p === 'game-blitz') startBlitz();
    else home();
    document.querySelectorAll('nav a').forEach(function (a) { a.classList.toggle('on', a.getAttribute('href') === '#' + (p || 'home')); });
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', function () { stopAll(); route(); });
  window.addEventListener('DOMContentLoaded', function () {
    app = document.getElementById('app'); route();
    setTimeout(checkAch, 600);
    // словарь для объяснений: тихо подгружаем уроки по одному
    var uniq = []; EW.index.forEach(function (l) { if (uniq.indexOf(l.file) < 0) uniq.push(l.file); });
    uniq.reduce(function (p, f) { return p.then(function () { return loadFile(f).catch(function () {}); }); }, Promise.resolve());
  });
})();
