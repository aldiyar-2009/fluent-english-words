/* Fluent — движок: уроки, карточки, письменные задания с разбором ошибок, интервальные повторения. */
(function () {
  'use strict';

  var LS = 'fluent_progress_v1';
  var DAY = 864e5;
  var INTERVALS = [0, 1, 3, 7, 16, 35, 90];
  var NEW_PER_SESSION = 5;
  var app, session = null, timer = null, auto = null, voices = [];

  var EW = window.EW = {
    index: [], lessons: {}, lex: {},
    register: function (id, rows) {
      var lex = this.lex;
      this.lessons[id] = rows.map(function (r) {
        lex[r[0].toLowerCase()] = r[2];
        return {
          id: id + ':' + r[0], w: r[0], ipa: r[1], ru: r[2],
          ex: [r[3], r[4]].map(function (s) { var p = s.split('|'); return { en: p[0], ru: p[1], alts: p.slice(2) }; }),
          cols: r[5].split('; ').map(function (s) { var p = s.split(' — '); return { en: p[0], ru: p[1] || '' }; }),
          senses: (r[6] || []).map(function (s) { var p = s.split('|'); return { ru: p[0], en: p[1], exru: p[2] }; }),
          weak: r[7] || ''
        };
      });
    }
  };

  /* ---------- хранение ---------- */
  var state = { words: {}, streak: { last: '', n: 0 }, rate: 0.9 };
  try { var saved = JSON.parse(localStorage.getItem(LS) || 'null'); if (saved && saved.words) state = saved; } catch (e) {}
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
  function loadLesson(id) {
    return new Promise(function (ok, fail) {
      if (EW.lessons[id]) return ok(EW.lessons[id]);
      var meta = EW.index.filter(function (l) { return l.id === id; })[0];
      if (!meta) return fail();
      var s = document.createElement('script');
      s.src = 'data/' + meta.file;
      s.onload = function () { EW.lessons[id] ? ok(EW.lessons[id]) : fail(); };
      s.onerror = fail;
      document.head.appendChild(s);
    });
  }
  function findWord(id) { var l = EW.lessons[id.split(':')[0]] || []; return l.filter(function (w) { return w.id === id; })[0]; }
  function startedIn(l) { return Object.keys(state.words).filter(function (id) { return id.indexOf(l.id + ':') === 0; }).length; }

  /* ---------- экраны ---------- */
  function home() {
    var ids = Object.keys(state.words);
    var learned = ids.filter(function (id) { return state.words[id].b >= 4; }).length;
    var due = dueIds().length;
    var nextL = EW.index.filter(function (l) { return startedIn(l) < l.n; })[0];
    var main = due ? '<button class="btn" data-act="review">Повторить слова: ' + Math.min(due, 20) + '</button>'
      : nextL ? '<button class="btn" data-act="learn" data-id="' + nextL.id + '">Продолжить: ' + h(nextL.title) + '</button>'
      : '<button class="btn" disabled>На сегодня всё</button>';
    var second = due && nextL ? '<button class="btn ghost" data-act="learn" data-id="' + nextL.id + '">Новые слова: ' + h(nextL.title) + '</button>' : '';
    var html = '<h1>Английский до автоматизма</h1>' +
      '<div class="stats"><div class="stat"><b>' + ids.length + '</b><span>слов в работе</span></div>' +
      '<div class="stat"><b>' + learned + '</b><span>закреплено</span></div>' +
      '<div class="stat"><b>' + (state.streak.n || 0) + '</b><span>дней подряд</span></div></div>' + main + second;
    var level = '';
    EW.index.forEach(function (l) {
      if (l.level !== level) { level = l.level; html += '<h2>' + h(level) + '</h2>'; }
      var started = startedIn(l);
      html += '<a class="lesson" href="#lesson-' + l.id + '"><b>' + h(l.title) + '</b><small>' + h(l.desc) + ' · ' + started + ' из ' + l.n + '</small>' +
        '<div class="bar"><i style="width:' + Math.round(100 * started / l.n) + '%"></i></div></a>';
    });
    app.innerHTML = html;
  }

  function lessonView(id) {
    app.innerHTML = '<p class="muted">Загрузка…</p>';
    loadLesson(id).then(function (words) {
      var meta = EW.index.filter(function (l) { return l.id === id; })[0];
      var fresh = words.filter(function (w) { return !box(w.id); }).length;
      var html = '<p class="small"><a href="#home">← Все уроки</a></p><h1>' + h(meta.title) + '</h1><p class="muted">' + h(meta.desc) + '</p>' +
        (fresh ? '<button class="btn" data-act="learn" data-id="' + id + '">Учить новые слова (' + Math.min(fresh, NEW_PER_SESSION) + ')</button>' : '<p class="fb ok">Все слова урока в работе. Они придут на повторение по графику.</p>') +
        '<button class="btn ghost" data-act="practice" data-id="' + id + '">Свободная тренировка</button><h2>Слова урока</h2>';
      words.forEach(function (w) {
        var b = box(w.id);
        html += '<details class="word"><summary><span><i class="dot' + (b >= 4 ? ' done' : b ? ' on' : '') + '"></i><b>' + h(w.w) + '</b> <span class="ipa">/' + h(w.ipa) + '/</span></span><span class="muted">' + h(w.ru) + '</span></summary>' + wordBody(w) + '</details>';
      });
      app.innerHTML = html;
    }, function () { app.innerHTML = '<p>Не удалось загрузить урок.</p><a class="btn ghost" href="#home">Назад</a>'; });
  }

  function exHtml(en, ru) { return '<div class="flex">' + sayBtn(en) + '<div><p>' + h(en) + '</p><p class="ru">' + h(ru) + '</p></div></div>'; }
  function wordBody(w) {
    var more = w.senses.length ? '<div class="cols"><span class="muted">Другие значения:</span>' + w.senses.map(function (s) {
      return '<div class="sense"><b>' + h(s.ru) + '</b>' + exHtml(s.en, s.exru) + '</div>';
    }).join('') + '</div>' : '';
    var weak = w.weak ? '<div class="cols"><span class="muted">В быстрой речи без ударения:</span> <span class="ipa">/' + h(w.weak) + '/</span></div>' : '';
    return w.ex.map(function (e) { return '<div class="ex">' + exHtml(e.en, e.ru) + '</div>'; }).join('') + more + weak +
      '<div class="cols"><span class="muted">Часто вместе:</span><br>' + w.cols.map(function (c) { return '<span><b>' + h(c.en) + '</b>' + (c.ru ? ' — ' + h(c.ru) : '') + '</span>'; }).join('') + '</div>';
  }

  function prefs() {
    app.innerHTML = '<h1>Настройки</h1><label>Скорость озвучки: <span id="rv">' + state.rate + '</span></label>' +
      '<input type="range" id="rate" min="0.5" max="1.2" step="0.1" value="' + state.rate + '">' +
      '<button class="btn ghost" data-say="How are you today?">Проверить голос</button>' +
      '<h2>Перенос прогресса</h2><p class="muted small">Прогресс хранится в этом браузере. Скопируй текст ниже, чтобы перенести его на другое устройство, или вставь сюда сохранённый.</p>' +
      '<textarea id="dump" rows="5">' + h(JSON.stringify(state)) + '</textarea>' +
      '<button class="btn ghost" data-act="import">Загрузить из поля</button>' +
      '<button class="btn bad" data-act="reset">Сбросить весь прогресс</button><p id="msg" class="muted small"></p>';
  }

  /* ---------- сессия ---------- */
  // типы заданий: intro, card, gap (вписать слово), build (собрать), col (сочетание), listen (диктант), type (перевод на скорость)
  function item(t, w, n) {
    var it = { t: t, w: w, ex: w.ex[n], tries: 0 };
    if (t === 'gap') {
      var m = new RegExp('(^|[^A-Za-z\'])(' + w.w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:es|s)?)(?![A-Za-z\'])', 'i').exec(it.ex.en);
      if (m) { it.gap = m[2]; it.gapped = it.ex.en.slice(0, m.index + m[1].length) + '_____' + it.ex.en.slice(m.index + m[0].length); } else it.t = 'type';
    }
    if (t === 'col') { var c = w.cols.filter(function (x) { return x.ru; }); if (c.length) it.col = pick(c); else it.t = 'type'; }
    if (it.t === 'listen' && !canSpeak) it.t = 'type';
    return it;
  }
  function start(kind, words, queue, back) {
    session = { kind: kind, words: words, queue: queue, total: queue.length, done: 0, errs: {}, slow: {}, back: back };
    step();
  }
  function startLearn(id) {
    loadLesson(id).then(function (all) {
      var words = all.filter(function (w) { return !box(w.id); }).slice(0, NEW_PER_SESSION);
      if (!words.length) return lessonView(id);
      var q = words.map(function (w) { return item('intro', w, 0); });
      [['gap', 0], ['build', 1], ['col', 0], ['listen', 0], ['type', 1]].forEach(function (r) {
        q = q.concat(shuffle(words).map(function (w) { return item(r[0], w, r[1]); }));
      });
      start('learn', words, q, 'home');
    });
  }
  function startPractice(id) {
    loadLesson(id).then(function (all) {
      var types = ['type', 'gap', 'col', 'listen', 'build', 'card'];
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
        var b = box(w.id), t = b <= 1 ? pick(['build', 'gap']) : b === 2 ? pick(['col', 'listen', 'type']) : 'type';
        var it = item(t, w, Math.random() < 0.5 ? 0 : 1);
        if (b >= 3 && w.senses.length && Math.random() < 0.35) { var s = pick(w.senses); it.t = 'type'; it.ex = { en: s.en, ru: s.exru, alts: [] }; it.sense = s.ru; }
        return it;
      });
      start('review', words, q, 'home');
    });
  }

  function stage(kind, body, extra) {
    var pct = Math.round(100 * session.done / session.total);
    app.innerHTML = '<div class="bar"><i style="width:' + pct + '%"></i></div><div class="stage"><div class="kind"><span>' + kind + '</span><span id="clock">' + (extra || '') + '</span></div>' + body + '<div id="fb"></div></div>' +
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
      stage('Новое слово', '<div class="flex"><div class="big">' + h(w.w) + '</div>' + sayBtn(w.w) + '</div><p class="ipa">/' + h(w.ipa) + '/</p><p class="prompt">' + h(w.ru) + '</p>' + wordBody(w) + '<button class="btn" data-act="next">Дальше</button>');
      speak(w.w);
    } else if (it.t === 'card') {
      stage('Карточка', '<div class="flex"><div class="big">' + h(w.w) + '</div>' + sayBtn(w.w) + '</div><p class="ipa">/' + h(w.ipa) + '/</p><p class="muted">Вспомни перевод и пример.</p><div id="back"><button class="btn" data-act="flip">Показать</button></div>');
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
    if (ok) {
      if (slow) session.slow[it.w.id] = 1;
      var head = res.typo ? 'Верно, но с опечаткой' : slow ? (session.hinted ? 'Верно, с подсказкой' : 'Верно, но медленно — ' + (ms / 1000).toFixed(1) + ' c') : it.t === 'type' ? '⚡ Быстро и верно — ' + (ms / 1000).toFixed(1) + ' c' : 'Верно';
      html = '<div class="fb ' + (slow || res.typo ? 'slow' : 'ok') + '">' + head + '<small>' + h(right) + '</small></div>' + why;
    } else {
      html = '<div class="fb bad">Не совсем' + (res.marked ? '<small>Твой ответ: ' + res.marked + '</small>' : '') + '<small>Правильно: <b>' + h(right) + '</b></small></div>' +
        (why ? '<p class="muted small whyh">Почему:</p>' + why : '') +
        (it.t === 'type' || it.t === 'col' ? '<button class="link" data-act="override">Мой вариант тоже верный</button>' : '');
    }
    it.ok = ok;
    fb.innerHTML = html + '<button class="btn" data-act="next">Дальше</button>';
    speak(it.t === 'col' ? it.col.en : it.ex.en);
    if (ok && !res.typo && !slow) { var s = session; auto = setTimeout(function () { if (session === s && s.queue[0] === it) next(); }, 1500); }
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
    var today = dayKey(Date.now());
    if (state.streak.last !== today) {
      state.streak.n = state.streak.last === dayKey(Date.now() - DAY) ? state.streak.n + 1 : 1;
      state.streak.last = today;
    }
    save();
    var back = s.back; session = null;
    app.innerHTML = '<div class="stage"><div class="big">Готово</div><p>Слов в сессии: <b>' + s.words.length + '</b>. С ошибками: <b>' + errs + '</b>.</p>' +
      (s.kind === 'learn' ? '<p class="muted">Эти слова вернутся завтра, потом через 3, 7, 16, 35 и 90 дней.</p>' : '') +
      (s.kind === 'review' ? '<p class="muted">Быстрые верные ответы отодвигают слово дальше, ошибки возвращают его на завтра.</p>' : '') +
      '</div><a class="btn" href="#' + back + '" data-act="leave">Продолжить</a>';
  }

  /* ---------- события ---------- */
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-say],[data-act],[data-pick],[data-unpick]'); if (!t) return;
    if (t.dataset.say) { e.preventDefault(); return speak(t.dataset.say); }
    var it = session && session.queue[0];
    if (t.dataset.pick && it && !session.answered) { it.pick.push(+t.dataset.pick); return drawBuild(); }
    if (t.dataset.unpick && it && !session.answered) { it.pick.splice(+t.dataset.unpick, 1); return drawBuild(); }
    var v;
    switch (t.dataset.act) {
      case 'learn': return startLearn(t.dataset.id);
      case 'practice': return startPractice(t.dataset.id);
      case 'review': return startReview();
      case 'next': return next();
      case 'quit': session = null; clearInterval(timer); clearTimeout(auto); return route();
      case 'leave': session = null; return route();
      case 'flip':
        document.getElementById('back').innerHTML = '<p class="prompt">' + h(it.w.ru) + '</p><div class="ex">' + exHtml(it.ex.en, it.ex.ru) + '</div>' +
          '<div class="row"><button class="btn ghost" data-act="forgot">Не помню</button><button class="btn" data-act="knew">Помню</button></div>';
        return speak(it.w.w);
      case 'forgot': it.ok = false; return next();
      case 'knew': it.ok = true; return next();
      case 'hint':
        session.hinted = true;
        document.getElementById('hint').textContent = it.ex.en.split(' ').map(function (w) { return w.charAt(0) + w.slice(1).replace(/[A-Za-z]/g, '·'); }).join(' ');
        return focusInput();
      case 'check':
        v = document.getElementById('ans').value; if (!v.trim()) return;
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
        try { var d = JSON.parse(document.getElementById('dump').value); if (!d.words) throw 0; state = d; save(); document.getElementById('msg').textContent = 'Прогресс загружен.'; }
        catch (x) { document.getElementById('msg').textContent = 'Не получилось прочитать текст.'; }
        return;
      case 'reset':
        if (t.dataset.sure) { state = { words: {}, streak: { last: '', n: 0 }, rate: state.rate }; save(); return prefs(); }
        t.dataset.sure = 1; t.textContent = 'Нажми ещё раз, чтобы стереть всё'; return;
    }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' || !session) return;
    var b = app.querySelector('[data-act="next"]') || app.querySelector('[data-act="check"]') || app.querySelector('[data-act="checkbuild"]') || app.querySelector('[data-act="flip"]');
    if (b && !b.disabled) { e.preventDefault(); b.click(); }
  });
  document.addEventListener('input', function (e) {
    if (e.target.id === 'rate') { state.rate = +e.target.value; document.getElementById('rv').textContent = state.rate; save(); }
  });

  function route() {
    if (session) return;
    var p = location.hash.slice(1);
    if (p.indexOf('lesson-') === 0) lessonView(p.slice(7));
    else if (p === 'prefs') prefs();
    else home();
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', function () { session = null; clearInterval(timer); clearTimeout(auto); route(); });
  window.addEventListener('DOMContentLoaded', function () {
    app = document.getElementById('app'); route();
    // словарь для объяснений: тихо подгружаем уроки по одному
    EW.index.reduce(function (p, l) { return p.then(function () { return loadLesson(l.id).catch(function () {}); }); }, Promise.resolve());
  });
})();
