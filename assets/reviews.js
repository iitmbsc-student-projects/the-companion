/* The Companion: written course reviews (the "Reviews" tab on every course page).
   Needs the optional server (assets/config.js). Without one only the forum summary (rendered into the page) shows.
   Anyone can read; writing needs a sign-in. One review per person per course,
   which the author can edit or delete. Moderators can hide a review.
   Everything from the server is inserted as text, never as HTML. */
(function () {
  'use strict';
  var CFG = window.COMPANION_CONFIG || {};
  var panel = document.getElementById('panel-x-reviews');
  var nav = document.getElementById('nav-x-reviews');
  var COURSE = window.COURSE && /^[A-Z]{2,3}[0-9]{4}P?$/.test(window.COURSE.code) ? window.COURSE.code : null;
  if (!panel || !COURSE) return;

  var body = document.getElementById('rv-body');
  var A = window.CompanionAuth;
  if (!CFG.supabaseUrl || !CFG.supabaseAnonKey || !A || !A.enabled) {
    body.parentNode.hidden = true;
    return;
  }

  var css = document.createElement('style');
  css.textContent = [
    '.nav-item[hidden]{display:none}',
    '.rv-sum{display:flex;flex-wrap:wrap;gap:10px 28px;align-items:center;padding:10px 0 12px;border-bottom:1px solid var(--rule)}',
    '.rv-count{font-family:"Spectral",serif;font-size:20px;font-weight:600}',
    '.rv-meter{display:flex;flex-direction:column;gap:3px;min-width:120px}',
    '.rv-meter .rv-l{font:500 11px/1 "IBM Plex Mono",monospace;letter-spacing:.1em;text-transform:uppercase;color:var(--ink-2)}',
    '.rv-meter .rv-v{font:500 13px/1 "IBM Plex Mono",monospace;color:var(--ink)}',
    '.rv-track{height:4px;border-radius:2px;background:var(--rule);overflow:hidden}',
    '.rv-track i{display:block;height:100%;background:var(--accent)}',
    '.rv-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px;margin:12px 0}',
    '.rv-btn{display:inline-flex;align-items:center;gap:6px;padding:7px 14px;border-radius:999px;border:1px solid var(--ink);background:var(--ink);color:var(--paper);',
    'font:500 12px/1 "IBM Plex Mono",monospace;letter-spacing:.08em;text-transform:uppercase;cursor:pointer;transition:background .15s,border-color .15s,color .15s}',
    '.rv-btn:hover{background:var(--accent-fill);border-color:var(--accent-fill);color:var(--on-fill)}',
    '.rv-btn.ghost{background:transparent;color:var(--ink)}',
    '.rv-btn.ghost:hover{background:var(--tint);border-color:var(--accent);color:var(--accent)}',
    '.rv-btn:focus-visible,.rv-opt:focus-visible{outline:2px solid var(--accent);outline-offset:2px}',
    '.rv-note{font-size:13.5px;color:var(--ink-2);margin:0}',
    '.rv-form{margin:4px 0 16px;padding:14px;border:1px solid var(--rule);border-radius:8px;background:var(--paper-2);display:grid;gap:14px}',
    '.rv-form[hidden]{display:none}',
    '.rv-f{display:grid;gap:6px;min-width:0}',
    '.rv-f>label,.rv-f>.rv-fl{font:500 11px/1.2 "IBM Plex Mono",monospace;letter-spacing:.1em;text-transform:uppercase;color:var(--ink-2)}',
    '.rv-f .rv-req{color:var(--accent)}',
    '.rv-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:14px}',
    '.rv-scale{display:flex;gap:4px}',
    '.rv-opt{flex:1 1 0;min-width:0;padding:7px 0;border:1px solid var(--rule);border-radius:6px;background:var(--paper);color:var(--ink);font:500 13px/1 "IBM Plex Mono",monospace;cursor:pointer}',
    '.rv-opt:hover{border-color:var(--accent)}',
    '.rv-opt[aria-pressed="true"]{background:var(--accent-fill);border-color:var(--accent-fill);color:var(--on-fill)}',
    '.rv-ends{display:flex;justify-content:space-between;font-size:11.5px;color:var(--ink-2)}',
    '.rv-form select,.rv-form textarea{width:100%;padding:8px 10px;border:1px solid var(--rule);border-radius:6px;background:var(--paper);color:var(--ink);font:15px/1.45 "IBM Plex Sans",sans-serif}',
    '.rv-form textarea{min-height:110px;resize:vertical}',
    '.rv-form select:focus-visible,.rv-form textarea:focus-visible{outline:2px solid var(--accent);outline-offset:1px}',
    '.rv-count-c{font:11px/1 "IBM Plex Mono",monospace;color:var(--ink-2);text-align:right}',
    '.rv-err{margin:0;font-size:13.5px;color:var(--accent)}',
    '.rv-acts{display:flex;flex-wrap:wrap;gap:8px}',
    '.rv-list{list-style:none;margin:0;padding:0;border-top:2px solid var(--ink)}',
    '.rv-item{padding:12px 2px;border-bottom:1px solid var(--rule)}',
    '.rv-item.hid{opacity:.6}',
    '.rv-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px;font:500 12px/1.3 "IBM Plex Mono",monospace;letter-spacing:.04em;color:var(--ink-2)}',
    '.rv-head b{color:var(--ink);font-weight:600}',
    '.rv-tag{padding:1px 7px;border:1px solid var(--accent-line);border-radius:999px;background:var(--tint);color:var(--accent);font-size:10.5px;letter-spacing:.06em;text-transform:uppercase}',
    '.rv-chips{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0 0}',
    '.rv-chip{padding:2px 8px;border:1px solid var(--rule);border-radius:4px;font:12px/1.4 "IBM Plex Mono",monospace;color:var(--ink)}',
    '.rv-chip span{color:var(--ink-2)}',
    '.rv-text{margin:8px 0 0;max-width:70ch;font-size:15px;line-height:1.55;white-space:pre-wrap;overflow-wrap:anywhere}',
    '.rv-foot{display:flex;flex-wrap:wrap;gap:6px 14px;margin-top:8px;font-size:12.5px}',
    '.rv-link{padding:0;border:none;background:none;color:var(--ink-2);font:inherit;text-decoration:underline;cursor:pointer}',
    '.rv-link:hover{color:var(--accent)}',
    '@media(max-width:640px){.rv-form{padding:12px}.rv-sum{gap:10px 14px}.rv-count{flex:0 0 100%}.rv-meter{flex:1 1 90px;min-width:90px}}'
  ].join('');
  document.head.appendChild(css);

  var $ = function (tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  var DIFF = ['Easy', 'Hard'], LOAD = ['Light', 'Heavy'], USE = ['Not much', 'Very useful'];
  var GRADES = ['S', 'A', 'B', 'C', 'D', 'E', 'U'];
  var MONTHS = { 1: 'Jan-Apr', 2: 'May-Aug', 3: 'Sep-Dec' };

  function termLabel(id) {
    var m = /^(20\d\d)f([123])$/.exec(id || '');
    return m ? MONTHS[+m[2]] + ' ' + m[1] : (id || '');
  }
  function termIds() {
    var now = new Date(), y = now.getFullYear(), m = now.getMonth() + 1;
    var cur = m <= 4 ? 1 : m <= 8 ? 2 : 3, out = [];
    for (var yr = y; yr >= 2021; yr--) {
      for (var f = 3; f >= 1; f--) {
        if (yr === y && f > cur) continue;
        out.push(yr + 'f' + f);
      }
    }
    return out;
  }
  function dateText(iso) {
    var d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  }

  var state = { client: null, data: null, mine: null, editing: false, busy: false };

  function meter(label, v) {
    var m = $('div', 'rv-meter');
    m.appendChild($('span', 'rv-l', label));
    m.appendChild($('span', 'rv-v', v == null ? 'no data' : v + ' / 5'));
    var t = $('div', 'rv-track');
    var i = document.createElement('i');
    i.style.width = v == null ? '0' : (v / 5 * 100) + '%';
    t.appendChild(i);
    m.appendChild(t);
    return m;
  }

  function scale(value, onPick, optional) {
    var wrap = $('div', 'rv-scale');
    wrap.setAttribute('role', 'group');
    var btns = [];
    for (var n = 1; n <= 5; n++) {
      (function (n) {
        var b = $('button', 'rv-opt', String(n));
        b.type = 'button';
        b.setAttribute('aria-pressed', value === n ? 'true' : 'false');
        b.addEventListener('click', function () {
          value = (optional && value === n) ? null : n;
          btns.forEach(function (x, i) { x.setAttribute('aria-pressed', value === i + 1 ? 'true' : 'false'); });
          onPick(value);
        });
        btns.push(b);
        wrap.appendChild(b);
      })(n);
    }
    return wrap;
  }

  function field(label, required, content, ends) {
    var f = $('div', 'rv-f');
    var l = $('div', 'rv-fl', label);
    if (required) { var r = $('span', 'rv-req', ' *'); l.appendChild(r); }
    f.appendChild(l);
    f.appendChild(content);
    if (ends) {
      var e = $('div', 'rv-ends');
      e.appendChild($('span', null, '1 ' + ends[0]));
      e.appendChild($('span', null, '5 ' + ends[1]));
      f.appendChild(e);
    }
    return f;
  }

  function buildForm() {
    var m = state.mine || {};
    var v = { term: m.term || '', difficulty: m.difficulty || null, workload: m.workload || null, usefulness: m.usefulness || null };
    var form = $('form', 'rv-form');
    form.noValidate = true;

    var sel = document.createElement('select');
    sel.id = 'rv-term';
    var o0 = $('option', null, 'Choose the term you took it');
    o0.value = '';
    sel.appendChild(o0);
    termIds().forEach(function (id) {
      var o = $('option', null, termLabel(id));
      o.value = id;
      sel.appendChild(o);
    });
    sel.value = v.term;
    var termF = field('Term you took it', true, sel);
    termF.querySelector('.rv-fl').setAttribute('for', 'rv-term');

    var gsel = document.createElement('select');
    var g0 = $('option', null, 'Prefer not to say');
    g0.value = '';
    gsel.appendChild(g0);
    GRADES.forEach(function (g) { var o = $('option', null, g); o.value = g; gsel.appendChild(o); });
    gsel.value = m.grade || '';

    var top = $('div', 'rv-row');
    top.appendChild(termF);
    top.appendChild(field('Your grade', false, gsel));
    form.appendChild(top);

    form.appendChild(field('Difficulty', true, scale(v.difficulty, function (x) { v.difficulty = x; }, false), DIFF));
    var two = $('div', 'rv-row');
    two.appendChild(field('Workload', false, scale(v.workload, function (x) { v.workload = x; }, true), LOAD));
    two.appendChild(field('How useful it was', false, scale(v.usefulness, function (x) { v.usefulness = x; }, true), USE));
    form.appendChild(two);

    var ta = document.createElement('textarea');
    ta.maxLength = 1500;
    ta.value = m.body || '';
    ta.placeholder = 'What helped, what to watch out for, how you prepared. No links, please.';
    var cnt = $('div', 'rv-count-c', ta.value.length + ' / 1500');
    ta.addEventListener('input', function () { cnt.textContent = ta.value.length + ' / 1500'; });
    var taWrap = $('div');
    taWrap.appendChild(ta);
    taWrap.appendChild(cnt);
    form.appendChild(field('Your review', false, taWrap));

    var err = $('p', 'rv-err');
    err.hidden = true;
    form.appendChild(err);

    var acts = $('div', 'rv-acts');
    var save = $('button', 'rv-btn', state.mine ? 'Save changes' : 'Post review');
    save.type = 'submit';
    var cancel = $('button', 'rv-btn ghost', 'Cancel');
    cancel.type = 'button';
    cancel.addEventListener('click', function () { state.editing = false; render(); });
    acts.appendChild(save);
    acts.appendChild(cancel);
    form.appendChild(acts);

    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      err.hidden = true;
      function fail(t) { err.textContent = t; err.hidden = false; }
      if (!sel.value) return fail('Choose the term you took this course.');
      if (!v.difficulty) return fail('Rate the difficulty from 1 to 5.');
      if (/(https?:\/\/|www\.)/i.test(ta.value)) return fail('Links are not allowed in reviews.');
      save.disabled = true;
      state.client.rpc('submit_course_review', {
        p_course: COURSE, p_term: sel.value, p_difficulty: v.difficulty,
        p_workload: v.workload, p_usefulness: v.usefulness,
        p_grade: gsel.value || null, p_body: ta.value
      }).then(function (r) {
        save.disabled = false;
        if (r.error) return fail(r.error.message || 'Could not save the review.');
        state.editing = false;
        load();
      });
    });
    return form;
  }

  function item(r) {
    var li = $('li', 'rv-item' + (r.hidden ? ' hid' : ''));
    var head = $('div', 'rv-head');
    head.appendChild($('b', null, termLabel(r.term)));
    if (r.grade) head.appendChild($('span', null, 'Grade ' + r.grade));
    if (r.iitm) head.appendChild($('span', 'rv-tag', 'IITM student'));
    if (r.mine) head.appendChild($('span', 'rv-tag', 'You'));
    if (r.hidden) head.appendChild($('span', 'rv-tag', 'Hidden'));
    li.appendChild(head);

    var chips = $('div', 'rv-chips');
    [['Difficulty', r.difficulty], ['Workload', r.workload], ['Useful', r.usefulness]].forEach(function (p) {
      if (!p[1]) return;
      var c = $('span', 'rv-chip');
      c.appendChild($('span', null, p[0] + ' '));
      c.appendChild(document.createTextNode(p[1] + '/5'));
      chips.appendChild(c);
    });
    li.appendChild(chips);
    if (r.body) li.appendChild($('p', 'rv-text', r.body));

    var foot = $('div', 'rv-foot');
    foot.appendChild($('span', 'rv-note', dateText(r.updated_at)));
    if (r.mine) {
      var e = $('button', 'rv-link', 'Edit');
      e.type = 'button';
      e.addEventListener('click', function () { state.editing = true; render(); });
      var d = $('button', 'rv-link', 'Delete');
      d.type = 'button';
      d.addEventListener('click', function () {
        if (!window.confirm('Delete your review of ' + COURSE + '?')) return;
        state.client.rpc('delete_course_review', { p_course: COURSE }).then(function () { load(); });
      });
      foot.appendChild(e);
      foot.appendChild(d);
    }
    if (A.profile && (A.profile.role === 'moderator' || A.profile.role === 'admin') && !r.mine) {
      var h = $('button', 'rv-link', r.hidden ? 'Unhide' : 'Hide');
      h.type = 'button';
      h.addEventListener('click', function () {
        state.client.rpc('moderate_course_review', { p_id: r.id, p_hidden: !r.hidden }).then(function () { load(); });
      });
      foot.appendChild(h);
    }
    li.appendChild(foot);
    return li;
  }

  function render() {
    body.textContent = '';
    var d = state.data || { summary: null, reviews: [] };
    var s = d.summary;
    var sum = $('div', 'rv-sum');
    if (s && s.count) {
      sum.appendChild($('span', 'rv-count', s.count + (s.count === 1 ? ' review' : ' reviews')));
      sum.appendChild(meter('Difficulty', s.difficulty));
      sum.appendChild(meter('Workload', s.workload));
      sum.appendChild(meter('Useful', s.usefulness));
    } else {
      sum.appendChild($('span', 'rv-count', 'No reviews yet'));
    }
    body.appendChild(sum);

    var bar = $('div', 'rv-bar');
    if (!A.user) {
      var si = $('button', 'rv-btn', 'Sign in to write a review');
      si.type = 'button';
      si.addEventListener('click', function () { A.signIn(); });
      bar.appendChild(si);
      bar.appendChild($('p', 'rv-note', 'Reading is open to everyone. Your name is never shown.'));
    } else if (!state.editing) {
      var w = $('button', 'rv-btn', state.mine ? 'Edit your review' : 'Write a review');
      w.type = 'button';
      w.addEventListener('click', function () { state.editing = true; render(); });
      bar.appendChild(w);
      bar.appendChild($('p', 'rv-note', 'Your name is never shown. Only the term, ratings and text.'));
    }
    body.appendChild(bar);
    if (A.user && state.editing) body.appendChild(buildForm());

    if (d.reviews.length) {
      var ul = $('ul', 'rv-list');
      d.reviews.forEach(function (r) { ul.appendChild(item(r)); });
      body.appendChild(ul);
    } else {
      body.appendChild($('p', 'rv-note', 'Be the first to tell others what this course was like.'));
    }
  }

  function load() {
    state.client.rpc('course_reviews_list', { p_course: COURSE }).then(function (r) {
      if (r.error) { body.textContent = 'Could not load reviews right now.'; return; }
      state.data = r.data || { summary: null, reviews: [] };
      state.mine = null;
      state.data.reviews.forEach(function (x) { if (x.mine) state.mine = x; });
      render();
    });
  }

  A.ready.then(function (client) {
    if (!client) { body.textContent = 'Reviews could not reach the server right now.'; return; }
    state.client = client;
    if (nav) nav.hidden = false;
    A.onChange(function () { state.editing = false; load(); });
  });
})();
