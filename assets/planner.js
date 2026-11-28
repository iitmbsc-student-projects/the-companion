/* The Companion: degree planner and CGPA.
   Rules live in data/degree.json (embedded). Grades stay in this browser and,
   when signed in, in public.degree_plans. A course's credits count once.
   Letter grades follow the grading document on this site (E and above pass). */
(function () {
  'use strict';

  var RULES = JSON.parse((document.getElementById('degree-rules') || { textContent: '{}' }).textContent);
  var CATALOG = JSON.parse((document.getElementById('degree-catalog') || { textContent: '[]' }).textContent);
  var BANDS = JSON.parse((document.getElementById('degree-bands') || { textContent: '{}' }).textContent);
  var S = window.CompanionSync;

  var CAT = {};
  CATALOG.forEach(function (c) { CAT[c.c] = c; });

  var GP = {};
  (BANDS.bands || []).forEach(function (b) { GP[b.grade] = b.gp; });
  if (BANDS.fail) GP[BANDS.fail.grade] = BANDS.fail.gp;
  var PASS = {};
  (BANDS.bands || []).forEach(function (b) { PASS[b.grade] = 1; });
  var GRADES = (BANDS.bands || []).map(function (b) { return b.grade; });
  if (BANDS.fail) GRADES.push(BANDS.fail.grade);
  var INC = 'I'; /* incomplete: no grade points, not a pass, not a fail; replaced by any later real grade */
  GRADES.push(INC);
  function rank(g) { return g === INC ? -1 : (GP[g] == null ? -2 : GP[g]); }
  function gradeLabel(g) { return g === INC ? 'I (incomplete)' : (BANDS.fail && g === BANDS.fail.grade ? g + ' (fail)' : g); }

  var KEY = 'companion-degree-plan';
  var plan = { grades: {}, track: 'ba', nptel: 0, apprenticeship: 0, start: '', terms: {} };

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function lsGet(k) {
    try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; }
  }
  function credits(code) { return (CAT[code] && CAT[code].cr) || 0; }
  function isPass(code) { return !!PASS[eff[code]]; }
  function prereqCodes(q) {
    return (String(q || '').match(/\b[A-Z]{2}\d{4}P?\b/g) || []);
  }
  function prereqsMet(code) {
    var missing = prereqCodes(CAT[code] && CAT[code].q).filter(function (p) { return !isPass(p); });
    return missing;
  }

  function trackOf(id) {
    var tracks = (RULES.diploma_ds && RULES.diploma_ds.tracks) || [];
    for (var i = 0; i < tracks.length; i++) if (tracks[i].id === id) return tracks[i];
    return tracks[0] || { id: 'ba', courses: [], label: '' };
  }

  function clampPlan(p) {
    p = p || {};
    var grades = {};
    var src = p.grades || {};
    Object.keys(src).forEach(function (code) {
      if (CAT[code] && GRADES.indexOf(src[code]) >= 0) grades[code] = src[code];
    });
    var track = p.track === 'dl' ? 'dl' : 'ba';
    var nptel = Math.max(0, Math.min(RULES.nptel_max || 8, parseInt(p.nptel, 10) || 0));
    var app = Math.max(0, Math.min(RULES.apprenticeship_max || 12, parseInt(p.apprenticeship, 10) || 0));
    var start = termIdx(p.start) >= 0 && termIdx(p.start) <= nowIdx() + 1 ? p.start : '';
    var terms = {};
    var tsrc = p.terms || {};
    Object.keys(tsrc).forEach(function (tid) {
      var i = termIdx(tid);
      if (i < 0 || i > nowIdx() + 12 || !tsrc[tid] || typeof tsrc[tid] !== 'object') return;
      var row = {};
      Object.keys(tsrc[tid]).forEach(function (code) {
        var g = tsrc[tid][code];
        if (code === '_status') { if (g === 'break' || g === 'rka' || g === 'study') row._status = g; return; }
        if (code === '_nptel') { var nv = Math.max(0, Math.min((RULES.nptel_max || 8), parseInt(g, 10) || 0)); if (nv) row._nptel = nv; return; }
        if (CAT[code] && (g === '' || GRADES.indexOf(g) >= 0)) row[code] = g;
      });
      if (Object.keys(row).length) terms[tid] = row;
    });
    return { grades: grades, track: track, nptel: nptel, apprenticeship: app, start: start, terms: terms };
  }

  /* Credits count once. Required stages claim their courses first; leftover
     passes fill BSc electives (8), then BS electives (28). NPTEL (max 8)
     tops up electives, BSc first. Apprenticeship (max 12) tops up BS only.
     PG credits are added only for passes not already counted in the 142. */
  /* Until the Jan 2022 term a diploma project was part of its course (CS2003 held the CS2003P work).
     Passing the course then covers the project, but the project's credits are not given;
     the student makes them up with extra degree-level electives. */
  function includedProject(code) {
    var cut = RULES.project_included_until;
    if (!cut || !CAT[code] || CAT[code].k !== 'project' || isPass(code)) return '';
    var parent = code.slice(0, -1);
    if (code.slice(-1) !== 'P' || !CAT[parent]) return '';
    if (!isPass(parent)) return '';
    /* covered if the course was passed by the cutoff term, or the student already reached the degree level */
    if (passIdx[parent] != null && passIdx[parent] <= termIdx(cut)) return parent;
    return hasDegreeCourse() ? parent : '';
  }
  function hasDegreeCourse() {
    return Object.keys(eff).some(function (c) { return CAT[c] && levelOf(c) >= 3 && CAT[c].k !== 'project'; });
  }
  function compute() {
    recompute();
    var used = {};
    var deficit = 0, included = [];
    function claim(codes) {
      var got = 0, missing = [], done = [];
      (codes || []).forEach(function (code) {
        if (!CAT[code]) { missing.push(code); return; }
        if (isPass(code)) {
          if (!used[code]) { used[code] = 1; got += credits(code); }
          done.push(code);
        } else if (includedProject(code)) {
          if (included.indexOf(code) < 0) { included.push(code); deficit += credits(code); }
          done.push(code);
        } else missing.push(code);
      });
      var need = (codes || []).reduce(function (s, code) { return s + credits(code); }, 0);
      return { got: got, need: need, missing: missing, done: done, complete: missing.length === 0 && (codes || []).length > 0 };
    }
    function takeUpTo(codes, cap) {
      var got = 0, picked = [];
      codes.forEach(function (code) {
        if (used[code] || !isPass(code) || !CAT[code]) return;
        var cr = credits(code);
        if (got + cr <= cap) { used[code] = 1; got += cr; picked.push(code); }
      });
      return { got: got, picked: picked };
    }

    var foundation = claim(RULES.foundation);
    var dipProg = claim(RULES.diploma_programming);
    var dsTrack = trackOf(plan.track);
    var dsMan = claim(RULES.diploma_ds.mandatory);
    var dsOpt = claim(dsTrack.courses);
    var dipDs = {
      got: dsMan.got + dsOpt.got,
      need: dsMan.need + dsOpt.need,
      missing: dsMan.missing.concat(dsOpt.missing),
      complete: dsMan.complete && dsOpt.complete
    };
    var cores = claim(RULES.degree_core);

    var electivePool = [];
    Object.keys(CAT).forEach(function (code) {
      if (CAT[code].program === 'BS elective') electivePool.push(code);
    });
    /* the courses of the track you did not pick still give credits, as degree electives */
    (RULES.diploma_ds.tracks || []).forEach(function (t) {
      if (t.id === plan.track) return;
      (t.courses || []).forEach(function (code) {
        if (CAT[code] && electivePool.indexOf(code) < 0) electivePool.push(code);
      });
    });
    electivePool.sort();
    var bscNeed = RULES.bsc_elective_credits + deficit;
    /* NPTEL first (up to 4 in each bucket), then passed electives. The BSc bucket may overshoot by
       part of a course; that overflow counts in the BS bucket, so no passed credit is lost. */
    var nptelLeft = nptelTotal();
    var nptelBsc = Math.min(nptelLeft, bscNeed, RULES.nptel_bsc_max == null ? 4 : RULES.nptel_bsc_max);
    nptelLeft -= nptelBsc;
    var nptelBs = Math.min(nptelLeft, RULES.bs_elective_credits, RULES.nptel_bs_max == null ? 4 : RULES.nptel_bs_max);
    var bscRoom = bscNeed - nptelBsc, bscRaw = 0, bscPicked = [];
    electivePool.forEach(function (code) {
      if (bscRaw >= bscRoom || used[code] || !isPass(code) || !CAT[code]) return;
      used[code] = 1; bscRaw += credits(code); bscPicked.push(code);
    });
    var over = Math.max(0, bscRaw - bscRoom);
    var bscEl = { got: bscRaw - over, picked: bscPicked };
    var bsRoom = Math.max(0, RULES.bs_elective_credits - nptelBs), bsRaw = over, bsPicked = [];
    electivePool.forEach(function (code) {
      if (bsRaw >= bsRoom || used[code] || !isPass(code) || !CAT[code]) return;
      used[code] = 1; bsRaw += credits(code); bsPicked.push(code);
    });
    var bsEl = { got: Math.min(bsRaw, bsRoom), picked: bsPicked };
    var bsOver = bsRaw - bsEl.got;
    /* electives past the BS requirement still add credits: the total can go above 142 */
    var extraEl = takeUpTo(electivePool, Infinity);
    /* BS rule (handbook 3.5): 4 credits of HM, plus 2 programming (BP) and 2 data science (BD) courses at level 4 or above.
       A course tagged with two streams fills one slot only; slots are matched so the best fit is found. */
    var BR = RULES.bs_rules || {}, TAGS = RULES.elective_tags || {};
    var slots = [];
    for (var h = 0; h < Math.ceil((BR.hm_credits || 0) / 4); h++) slots.push({ t: 'HM', l4: false });
    for (var bp = 0; bp < (BR.bp_l4 || 0); bp++) slots.push({ t: 'BP', l4: true });
    for (var bd = 0; bd < (BR.bd_l4 || 0); bd++) slots.push({ t: 'BD', l4: true });
    var cands = Object.keys(TAGS).filter(function (c) { return CAT[c] && isPass(c); });
    function fits(c, sl) { return TAGS[c].split('/').map(function (x) { return x.trim(); }).indexOf(sl.t) >= 0 && (!sl.l4 || levelOf(c) >= 4); }
    var owner = {};
    function aug(c, seen) {
      for (var i = 0; i < slots.length; i++) {
        if (seen[i] || !fits(c, slots[i])) continue;
        seen[i] = 1;
        if (owner[i] == null || aug(owner[i], seen)) { owner[i] = c; return true; }
      }
      return false;
    }
    cands.forEach(function (c) { aug(c, {}); });
    var streams = { HM: [], BP: [], BD: [] };
    slots.forEach(function (sl, i) { if (owner[i] != null) streams[sl.t].push(owner[i]); });
    streams.need = { HM: slots.filter(function (x) { return x.t === 'HM'; }).length, BP: BR.bp_l4 || 0, BD: BR.bd_l4 || 0 };
    streams.ok = streams.HM.length >= streams.need.HM && streams.BP.length >= streams.need.BP && streams.BD.length >= streams.need.BD;
    extraEl.got += bsOver;
    var bsGap = Math.max(0, RULES.bs_elective_credits - bsEl.got - nptelBs);
    var appBs = Math.min(plan.apprenticeship, bsGap);

    var pgCore = claim(RULES.pg_core);
    var pgEl = takeUpTo(RULES.pg_electives, RULES.pg_elective_credits);
    var pgPassedCredits = (RULES.pg_electives || []).reduce(function (s, code) {
      return s + (isPass(code) ? credits(code) : 0);
    }, 0);
    var mtech = claim(RULES.mtech);

    var courseCredits = 0;
    Object.keys(used).forEach(function (code) { courseCredits += credits(code); });
    var total = courseCredits + nptelBsc + nptelBs + appBs;

    var flags = {
      foundation: foundation.complete,
      one_diploma: foundation.complete && (dipProg.complete || dipDs.complete),
      both_diplomas: foundation.complete && dipProg.complete && dipDs.complete,
      bsc: false, bs: false, pg: false, mtech: false
    };
    flags.bsc = flags.both_diplomas && cores.complete && (bscEl.got + nptelBsc) >= bscNeed;
    flags.bs = flags.bsc && (bsEl.got + nptelBs + appBs) >= RULES.bs_elective_credits && streams.ok;
    flags.pg = flags.bs && pgCore.complete && pgPassedCredits >= RULES.pg_elective_credits;
    flags.mtech = flags.pg && mtech.complete;

    var num = 0, den = 0;
    Object.keys(eff).forEach(function (code) {
      if (!CAT[code] || GP[eff[code]] == null) return;
      num += GP[eff[code]] * credits(code);
      den += credits(code);
    });


    return {
      used: used, foundation: foundation, dipProg: dipProg, dipDs: dipDs, dsTrack: dsTrack,
      cores: cores, bscEl: bscEl, bsEl: bsEl, extraEl: extraEl, streams: streams, bscNeed: bscNeed, deficit: deficit,
      nptelBsc: nptelBsc, nptelBs: nptelBs, appBs: appBs,
      pgCore: pgCore, pgEl: pgEl, pgPassedCredits: pgPassedCredits, mtech: mtech,
      total: total, flags: flags, cgpa: den ? num / den : null, gradedCredits: den,
      electivePool: electivePool
    };
  }

  function nextUp(model) {
    function open(codes, gateOpen) {
      if (!gateOpen) return [];
      return (codes || []).filter(function (code) {
        return CAT[code] && !isPass(code) && prereqsMet(code).length === 0;
      });
    }
    if (!model.flags.foundation) return { label: 'Foundation', codes: open(RULES.foundation, true) };
    if (!model.dipProg.complete) return { label: 'Diploma in Programming', codes: open(RULES.diploma_programming, true) };
    if (!model.dipDs.complete) {
      return { label: 'Diploma in Data Science', codes: open(RULES.diploma_ds.mandatory.concat(model.dsTrack.courses), true) };
    }
    if (!model.cores.complete) return { label: 'Degree core', codes: open(RULES.degree_core, model.flags.both_diplomas) };
    if (!model.flags.bsc) return { label: 'BSc electives', codes: [] };
    if (!model.flags.bs) return { label: 'BS electives', codes: [] };
    if (!model.pgCore.complete) return { label: 'PG Diploma core', codes: open(RULES.pg_core, model.flags.bs) };
    if (model.pgPassedCredits < RULES.pg_elective_credits) return { label: 'PG Diploma electives', codes: open(RULES.pg_electives, model.flags.bs) };
    if (!model.mtech.complete) return { label: 'MTech project', codes: open(RULES.mtech, model.flags.pg) };
    return { label: 'Done', codes: [] };
  }

  /* ---- Terms: 2021f1, 2021f2, 2021f3, 2022f1 ... (f1 Jan-Apr, f2 May-Aug, f3 Sep-Dec) ---- */
  var TERM_M = { 1: 'Jan–Apr', 2: 'May–Aug', 3: 'Sep–Dec' };
  function termIdx(id) {
    var m = /^(20\d\d)f([123])$/.exec(String(id || ''));
    return m ? (+m[1] - 2021) * 3 + (+m[2] - 1) : -1;
  }
  function termId(i) { return (2021 + Math.floor(i / 3)) + 'f' + (i % 3 + 1); }
  function termMonths(id) {
    var m = /^(20\d\d)f([123])$/.exec(id);
    return m ? TERM_M[+m[2]] + ' ' + m[1] : id;
  }
  function nowIdx() {
    var d = new Date();
    return (d.getFullYear() - 2021) * 3 + (d.getMonth() < 4 ? 0 : d.getMonth() < 8 ? 1 : 2);
  }
  var MAX_TERMS = (RULES.eligibility && RULES.eligibility.max_terms) || 24;
  var CP = RULES.checkpoints || {};

  var eff = {};      /* best grade per course across attempts, plus grades not yet put in a term */
  var passIdx = {};  /* term index of the first pass */
  var firstIdx = {}; /* term index of the first attempt */
  var attempts = {}; /* every graded or planned attempt per course: [{ i: term index, g: grade }] */
  function recompute() {
    eff = {}; passIdx = {}; firstIdx = {}; attempts = {};
    Object.keys(plan.grades).forEach(function (code) { eff[code] = plan.grades[code]; });
    Object.keys(plan.terms).forEach(function (tid) {
      var i = termIdx(tid);
      Object.keys(plan.terms[tid]).forEach(function (code) {
        if (code.charAt(0) === '_') return;
        if (firstIdx[code] == null || i < firstIdx[code]) firstIdx[code] = i;
        var g = plan.terms[tid][code];
        (attempts[code] = attempts[code] || []).push({ i: i, g: g });
        if (!g) return;
        if (!eff[code] || rank(g) > rank(eff[code])) eff[code] = g;
        if (PASS[g] && (passIdx[code] == null || i < passIdx[code])) passIdx[code] = i;
      });
    });
  }
  function isProject(code) { return !!(CAT[code] && CAT[code].k === 'project'); }
  function startIdx() { return termIdx(plan.start); }
  function termsDone() {
    return plan.start ? Math.max(0, nowIdx() - startIdx() + 1) : elig.terms;
  }
  function levelOf(code) {
    var m = /^[A-Z]{2,3}(\d)/.exec(code);
    return m ? +m[1] : 0;
  }
  function foundationList() { return RULES.foundation || []; }
  function diplomaList() {
    return (RULES.diploma_programming || []).concat(RULES.diploma_ds.mandatory || [], trackOf(plan.track).courses || []);
  }
  function passedBy(codes, end, wantProject) {
    var n = 0;
    codes.forEach(function (code) {
      if (!CAT[code] || isProject(code) !== wantProject) return;
      if (passIdx[code] != null && passIdx[code] <= end) n++;
    });
    return n;
  }
  /* Checkpoints from the grading document, stated for entrants from May 2024. */
  function checkpoints() {
    var out = { applies: false, hasStart: !!plan.start, since: CP.since || '', foundation: [], diploma: [], dStart: null };
    if (!plan.start || !CP.since) return out;
    var s = startIdx();
    out.applies = s >= termIdx(CP.since);
    if (!out.applies) return out;
    var now = nowIdx();
    function state(end, met) { return met ? 'ok' : (end <= now ? 'missed' : 'ahead'); }
    (CP.foundation || []).forEach(function (c) {
      var end = s + c.term - 1;
      var have = passedBy(foundationList(), end, false);
      out.foundation.push({ term: c.term, id: termId(end), idx: end, need: c.courses, have: have, st: state(end, have >= c.courses) });
    });
    var dcodes = diplomaList();
    var ds = null;
    dcodes.forEach(function (code) { if (firstIdx[code] != null && (ds === null || firstIdx[code] < ds)) ds = firstIdx[code]; });
    out.dStart = ds;
    var D = CP.diploma || {};
    if (ds !== null && D.every) {
      for (var k = 1; k <= Math.floor((D.max_terms || 12) / D.every); k++) {
        var end2 = ds + D.every * k - 1;
        var nc = D.courses * k, np = D.projects * k;
        var hc = passedBy(dcodes, end2, false), hp = passedBy(dcodes, end2, true);
        out.diploma.push({ k: k, term: D.every * k, id: termId(end2), idx: end2, needC: nc, needP: np, haveC: hc, haveP: hp,
          warn: k === 1, st: state(end2, hc >= nc && hp >= np) });
      }
    }
    return out;
  }

  /* NPTEL credits are entered per term (terms[id]._nptel); plan.nptel keeps any older total that has no term */
  function nptelInTerms(skip) {
    return Object.keys(plan.terms).reduce(function (n, t) { return n + (t !== skip && plan.terms[t] ? (plan.terms[t]._nptel || 0) : 0); }, 0);
  }
  function nptelTotal() { return Math.min((RULES.nptel_max || 8), plan.nptel + nptelInTerms()); }
  function toStore(p) {
    recompute();
    return { grades: JSON.parse(JSON.stringify(eff)), track: p.track, nptel: nptelTotal(), apprenticeship: p.apprenticeship, start: p.start, terms: p.terms };
  }
  function fromStore(p) {
    p = p || {};
    var terms = p.terms || {};
    var inTerm = {};
    Object.keys(terms).forEach(function (tid) { Object.keys(terms[tid] || {}).forEach(function (c) { if (c.charAt(0) !== '_') inTerm[c] = 1; }); });
    var g = {};
    Object.keys(p.grades || {}).forEach(function (c) { if (!inTerm[c]) g[c] = p.grades[c]; });
    var inT = 0;
    Object.keys(terms).forEach(function (tid) { inT += (terms[tid] && parseInt(terms[tid]._nptel, 10)) || 0; });
    return clampPlan({ grades: g, track: p.track, nptel: Math.max(0, (parseInt(p.nptel, 10) || 0) - inT), apprenticeship: p.apprenticeship, start: p.start || p.start_term, terms: terms });
  }

  /* ---- Eligibility check: credits, required courses, CGPA line and term rules per exit ----
     Rules come from data/degree.json. The expected grade and open/closed state stay in this browser only. */
  var EKEY = 'companion-eligibility';
  var ELIG = RULES.eligibility || {};
  var elig = { terms: 0, goal: 'B', open: true };
  var eligOpenId = '';

  function clampElig(e) {
    e = e || {};
    var goal = PASS[e.goal] ? e.goal : (PASS.B ? 'B' : (GRADES[0] || 'B'));
    return {
      terms: Math.max(0, Math.min(36, parseInt(e.terms, 10) || 0)),
      goal: goal,
      open: e.open !== false
    };
  }
  function saveElig() {
    elig = clampElig(elig);
    try { localStorage.setItem(EKEY, JSON.stringify(elig)); } catch (e) {}
  }
  function fmt2(n) { return (Math.round(n * 100) / 100).toFixed(2); }
  function listCodes(codes) {
    return codes.length > 6 ? codes.slice(0, 6).join(', ') + ' and ' + (codes.length - 6) + ' more' : codes.join(', ');
  }
  function letterFor(gp) {
    var best = null;
    (BANDS.bands || []).forEach(function (b) {
      if (b.gp >= gp && (best === null || b.gp < best.gp)) best = b;
    });
    return best;
  }
  function milestoneCredits(id) {
    var m = (RULES.milestones || []).filter(function (x) { return x.id === id; })[0];
    return m ? m.credits : 0;
  }

  /* CGPA now (from the grades above) and where it lands at the end of the BS. */
  function projection(model) {
    var cut = RULES.pg_cgpa_min || 8;
    var num = (model.cgpa || 0) * model.gradedCredits;
    var den = model.gradedCredits;
    var transfers = model.nptelBsc + model.nptelBs + model.appBs;
    var rem = Math.max(0, milestoneCredits('bs') - den - transfers);
    var gp = GP[elig.goal] || 0;
    return {
      cut: cut, den: den, rem: rem,
      now: den ? num / den : null,
      end: (den + rem) ? (num + gp * rem) / (den + rem) : null,
      need: rem > 0 ? (cut * (den + rem) - num) / rem : null
    };
  }

  function eligChecks(id, model, pr) {
    function ok(text) { return { s: 'ok', t: text }; }
    function open(text) { return { s: 'open', t: text }; }
    function info(text) { return { s: 'info', t: text }; }
    function part(label, p) {
      return p.complete ? ok(label + ': all passed') : open(label + ': still to pass ' + listCodes(p.missing));
    }
    function creditsLine(m) {
      var need = milestoneCredits(m) - ((m === 'one_diploma' || m === 'both_diplomas') ? model.deficit : 0);
      return model.total >= need ? ok('Credits: ' + model.total + ' of ' + need) : open('Credits: ' + model.total + ' of ' + need + ' (' + (need - model.total) + ' to go)');
    }
    function termsMin(key, label) {
      var min = (ELIG.min_terms || {})[key];
      if (!min) return null;
      if (!termsDone()) return info('Handbook minimum: ' + min + ' terms (' + (min / 3) + ' years) for the ' + label + '. Pick your joining term below to check.');
      return termsDone() >= min ? ok('Terms: ' + termsDone() + ' of at least ' + min) : open('Terms: ' + termsDone() + ' of at least ' + min + ' (' + (min - termsDone()) + ' more)');
    }
    function cgpaLine() {
      if (pr.den === 0) return info('CGPA: add grades above. The line is ' + fmt2(pr.cut) + '.');
      var good = pr.end >= pr.cut;
      var t = 'CGPA: ' + fmt2(pr.now) + ' now';
      if (pr.rem > 0) t += ', ' + fmt2(pr.end) + ' if the remaining credits are ' + elig.goal;
      t += '. Line is ' + fmt2(pr.cut) + '.';
      return good ? ok(t) : open(t);
    }
    function cheapest(id2) {
      var m = (RULES.milestones || []).filter(function (x) { return x.id === id2; })[0];
      var left = Math.max(0, (m ? m.credits : 0) - model.total);
      if (!left) return null;
      var per = ELIG.courses_per_term || 4;
      var courses = Math.ceil(left / 4);
      var terms = Math.ceil(courses / per);
      var t = 'About ' + terms + ' more term' + (terms === 1 ? '' : 's') + ' at ' + per + ' courses a term (' + left + ' credits left).';
      if (termsDone() && ELIG.max_terms) {
        var fin = termsDone() + terms;
        t += fin <= ELIG.max_terms ? ' That would be around term ' + fin + ' of the ' + ELIG.max_terms + '-term limit.' : ' That passes the ' + ELIG.max_terms + '-term (8-year) limit.';
      }
      return info(t);
    }
    var L = [];
    function push(x) { if (x) L.push(x); }
    var lvMax = ELIG.level_max_terms || 9;
    function levelTime(label, parts) {
      if (parts.complete) return null;
      if (termsDone() > lvMax && label === 'Foundation') return open('Terms: ' + termsDone() + ' since you joined, past the ' + lvMax + '-term (3 years) limit on one level');
      if (label === 'Diploma') {
        var dMax = (CP.diploma && CP.diploma.max_terms) || 12;
        return info('Both diplomas must be finished within ' + dMax + ' terms (4 years).');
      }
      return info('Foundation must be finished within ' + lvMax + ' terms (3 years). RKA and skipped terms count.');
    }
    function cpLines(which) {
      var c = checkpoints();
      var res = [];
      if (!plan.start) return [info('Pick the term you joined (under Your terms) to check the Foundation and Diploma checkpoints.')];
      if (!c.applies) return [info('You joined before ' + c.since + ', when the older rules applied. The checkpoints are not checked here.')];
      if (which === 'foundation') {
        c.foundation.forEach(function (x) {
          var t = 'Foundation checkpoint, term ' + x.term + ' (' + x.id + '): ' + x.have + (x.have === 1 ? ' course' : ' courses') + ' passed, ' + x.need + ' needed';
          res.push(x.st === 'ok' ? ok(t) : x.st === 'missed' ? open(t + '. Missed: this can mean removal from the programme.') : info(t + '. Due by ' + x.id + '.'));
        });
      } else {
        var D = CP.diploma || {};
        if (!c.diploma.length) res.push(info('Diploma checkpoints count from your first Diploma term: every ' + (D.every || 3) + ' terms, ' + (D.courses || 3) + ' courses and ' + (D.projects || 1) + ' project.'));
        c.diploma.forEach(function (x) {
          var t = 'Diploma checkpoint, term ' + x.term + ' (' + x.id + '): ' + x.haveC + (x.haveC === 1 ? ' course' : ' courses') + ' and ' + x.haveP + ' ' + (x.haveP === 1 ? 'project' : 'projects') + ' passed, ' + x.needC + ' and ' + x.needP + ' needed';
          var cons = x.warn ? 'a miss is a warning' : 'a miss can mean removal from the programme';
          res.push(x.st === 'ok' ? ok(t) : x.st === 'missed' ? open(t + '. Missed: ' + cons + '.') : info(t + '. Due by ' + x.id + '; ' + cons + '.'));
        });
        if (D.max_terms) res.push(info('Both diplomas must be finished within ' + D.max_terms + ' terms.'));
      }
      return res;
    }
    function perTerm() {
      return info('Courses a term: 2 to 4 at the start, set by your qualifier marks and recent results (your CCC). The Diploma level and later start at 4.');
    }
    if (id === 'gate_dip') {
      push(model.foundation.complete ? ok('All ' + (RULES.foundation || []).length + ' Foundation courses passed') : open('All ' + (RULES.foundation || []).length + ' Foundation courses must be passed first: ' + listCodes(model.foundation.missing)));
      push(info('Courses from different levels cannot be taken together, so Foundation is finished before any Diploma course.'));
      push(levelTime('Foundation', model.foundation));
      cpLines('foundation').forEach(push);
      push(perTerm());
    } else if (id === 'gate_deg') {
      push(part('Foundation courses', model.foundation));
      push(part('Diploma in Programming (courses and projects)', model.dipProg));
      push(part('Diploma in Data Science (courses and projects)', model.dipDs));
      push(info('Both diplomas, with their projects, are finished before any Degree course.'));
      push(levelTime('Diploma', { complete: model.dipProg.complete && model.dipDs.complete }));
      var DE = ELIG.degree_entry || {};
      if (DE.diploma_cgpa) {
        /* worked out from the best grade of each diploma course; projects covered by older courses have no grade and are left out */
        var dCodes = (RULES.diploma_programming || []).concat(RULES.diploma_ds.mandatory || [], model.dsTrack.courses || []);
        function avg(list) {
          var n = 0, d = 0;
          list.forEach(function (c) { if (CAT[c] && GP[eff[c]] != null) { n += GP[eff[c]] * credits(c); d += credits(c); } });
          return d ? n / d : null;
        }
        var dAll = avg((RULES.foundation || []).concat(dCodes)), dProj = avg(dCodes.filter(isProject)); /* the diploma CGPA includes the Foundation courses */
        function cg(label, v, min) {
          if (v == null) return info(label + ': no grades yet. You need at least ' + fmt2(min) + '.');
          var t = label + ': ' + fmt2(v) + ', at least ' + fmt2(min) + ' needed';
          return v >= min ? ok(t) : open(t);
        }
        push(cg('Diploma CGPA (with Foundation)', dAll, DE.diploma_cgpa));
        push(cg('Diploma project CGPA', dProj, DE.project_cgpa));
      }
      if (DE.limit_terms) push(info('If you joined from May 2026, Foundation and both diplomas must be done within ' + DE.limit_terms + ' terms (5 years); skipped and RKA terms count. Otherwise you exit with the Diploma.'));
      push(info('A grade can be improved only within the same level. Once you move up, that level\'s CGPA is frozen. The planner does not block this.'));
      cpLines('diploma').forEach(push);
    } else if (id === 'foundation') {
      push(part('Foundation courses', model.foundation));
      push(creditsLine('foundation'));
      push(levelTime('Foundation', model.foundation));
    } else if (id === 'one_diploma') {
      push(part('Foundation courses', model.foundation));
      var either = model.dipProg.complete || model.dipDs.complete;
      push(either ? ok('One diploma complete') : open('One diploma: Programming has ' + model.dipProg.missing.length + ' left, Data Science ' + model.dipDs.missing.length));
      push(creditsLine('one_diploma'));
    } else if (id === 'both_diplomas') {
      push(part('Foundation courses', model.foundation));
      push(part('Diploma in Programming', model.dipProg));
      push(part('Diploma in Data Science', model.dipDs));
      push(creditsLine('both_diplomas'));
    } else if (id === 'bsc') {
      push(model.flags.both_diplomas ? ok('Foundation and both diplomas done') : open('Foundation and both diplomas must be done first'));
      push(part('Degree core', model.cores));
      var bscGot = model.bscEl.got + model.nptelBsc;
      var bscN = model.bscNeed, why = model.deficit ? ' (' + RULES.bsc_elective_credits + ' plus ' + model.deficit + ' for project credits included in older courses)' : '';
      push(bscGot >= bscN ? ok('BSc electives: ' + bscGot + ' of ' + bscN + why) : open('BSc electives: ' + bscGot + ' of ' + bscN + why));
      push(creditsLine('bsc'));
      push(termsMin('bsc', 'BSc'));
    } else if (id === 'bs') {
      push(model.flags.bsc ? ok('BSc requirements met') : open('BSc requirements come first'));
      var bsGot = model.bsEl.got + model.nptelBs + model.appBs;
      push(bsGot >= RULES.bs_elective_credits ? ok('BS electives: ' + bsGot + ' of ' + RULES.bs_elective_credits) : open('BS electives: ' + bsGot + ' of ' + RULES.bs_elective_credits));
      var S2 = model.streams;
      function sline(label, k, n) {
        var have = S2[k];
        var t = label + ': ' + Math.min(have.length, n) + ' of ' + n + (have.length ? ' (' + have.join(', ') + ')' : '');
        return have.length >= n ? ok(t) : open(t);
      }
      if (S2.need.HM) {
        var hmCr = S2.HM.reduce(function (n, c) { return n + credits(c); }, 0), hmNeed = (RULES.bs_rules || {}).hm_credits || 4;
        var hmT = 'Humanities / management (HM): ' + Math.min(hmCr, hmNeed) + ' of ' + hmNeed + ' credits' + (S2.HM.length ? ' (' + S2.HM.join(', ') + ')' : '');
        push(hmCr >= hmNeed ? ok(hmT) : open(hmT));
      }
      if (S2.need.HM && S2.HM.length < S2.need.HM) push(info('HM credits can also come from an NPTEL humanities or management course. The planner cannot tell an NPTEL course\'s stream, so check that one yourself.'));
      if (S2.need.BP) push(sline('Programming (BP) courses at level 4 or above', 'BP', S2.need.BP));
      if (S2.need.BD) push(sline('Data science (BD) courses at level 4 or above', 'BD', S2.need.BD));
      push(creditsLine('bs'));
      push(termsMin('bs', 'BS'));
    } else if (id === 'pg') {
      push(model.flags.bs ? ok('BS requirements met') : open('BS requirements come first'));
      push(part('PG core', model.pgCore));
      push(model.pgPassedCredits >= RULES.pg_elective_credits ? ok('PG electives: ' + model.pgPassedCredits + ' of ' + RULES.pg_elective_credits + ' credits') : open('PG electives: ' + model.pgPassedCredits + ' of ' + RULES.pg_elective_credits + ' credits'));
      push(cgpaLine());
    } else if (id === 'mtech') {
      push(model.flags.pg ? ok('PG Diploma requirements met') : open('PG Diploma requirements come first'));
      push(part('M.Tech project', model.mtech));
      push(cgpaLine());
    }
    var left = (RULES.milestones || []).some(function (m) { return m.id === id; }) ? cheapest(id) : null;
    push(left);
    return L;
  }

  function eligibilityPanel(model) {
    var pr = projection(model);
    var box = document.createElement('details');
    box.className = 'pl-elig';
    box.open = elig.open !== false;
    box.addEventListener('toggle', function () {
      if (elig.open !== box.open) { elig.open = box.open; saveElig(); }
    });
    var head = document.createElement('summary');
    head.className = 'pl-elig-h';
    head.appendChild(el('span', 'pl-elig-t', 'Eligibility check'));
    box.appendChild(head);
    box.appendChild(el('p', 'pl-detail', 'Worked out from the grades you set above. A planning aid; the handbook decides.'));

    var proj = el('div', 'pl-proj');
    function gradePick() {
      var gs = document.createElement('select');
      gs.className = 'pl-grade pl-mini pl-inl';
      gs.setAttribute('aria-label', 'Grade you expect on the rest of the degree');
      GRADES.filter(function (g) { return PASS[g]; }).forEach(function (g) {
        var o = document.createElement('option'); o.value = g; o.textContent = g; gs.appendChild(o);
      });
      gs.value = elig.goal;
      gs.addEventListener('change', function () { elig.goal = gs.value; saveElig(); render(); });
      return gs;
    }
    if (pr.den === 0) {
      proj.appendChild(el('p', 'pl-detail', 'Add grades in the courses above to see your CGPA and where it can end up.'));
    } else {
      proj.appendChild(el('p', 'pl-proj-l', 'Your CGPA now: ' + fmt2(pr.now)));
      if (pr.rem > 0) {
        var l2 = el('p', 'pl-detail');
        l2.appendChild(document.createTextNode('If the other ' + pr.rem + ' credits of the BS average '));
        l2.appendChild(gradePick());
        l2.appendChild(document.createTextNode(', you finish with ' + fmt2(pr.end) + '.'));
        proj.appendChild(l2);
      }
      var line2;
      if (pr.rem === 0) line2 = pr.now >= pr.cut ? 'That meets the ' + fmt2(pr.cut) + ' needed for the PG Diploma and M.Tech.' : 'That is under the ' + fmt2(pr.cut) + ' needed for the PG Diploma and M.Tech.';
      else if (pr.need <= 0) line2 = 'You already meet the ' + fmt2(pr.cut) + ' needed for the PG Diploma with any passing grade from here.';
      else if (pr.need > 10) line2 = 'The ' + fmt2(pr.cut) + ' needed for the PG Diploma is out of reach now, even with S in every remaining course.';
      else {
        var lt = letterFor(pr.need);
        line2 = 'To reach ' + fmt2(pr.cut) + ' (needed for the PG Diploma) you need to average ' + (lt ? 'about ' + lt.grade + ' or better' : fmt2(pr.need) + ' points') + ' from here.';
      }
      proj.appendChild(el('p', 'pl-detail', line2));
    }
    if (ELIG.max_terms) {
      var left = ELIG.max_terms - termsDone();
      proj.appendChild(el('p', 'pl-detail', termsDone() ? (left >= 0 ? left + ' of the ' + ELIG.max_terms + ' allowed terms (8 years) left.' : 'Past the ' + ELIG.max_terms + '-term (8-year) limit. Check the handbook on extensions.') : 'The whole programme is allowed ' + ELIG.max_terms + ' terms (8 years).'));
    }
    box.appendChild(proj);

    var firstOpen = '';
    var steps = [];
    (RULES.milestones || []).forEach(function (m) {
      steps.push(m);
      if (m.id === 'foundation') steps.push({ id: 'gate_dip', label: 'Enter the Diploma level', credits: 0 });
      if (m.id === 'both_diplomas') steps.push({ id: 'gate_deg', label: 'Enter the Degree level', credits: 0 });
    });
    var rowsData = steps.map(function (m) {
      var checks = eligChecks(m.id, model, pr);
      var openCount = checks.filter(function (c) { return c.s === 'open'; }).length;
      if (!firstOpen && openCount) firstOpen = m.id;
      return { m: m, checks: checks, openCount: openCount };
    });
    var list = el('div', 'pl-ex-list');
    rowsData.forEach(function (r) {
      var d = document.createElement('details');
      d.className = 'pl-ex' + (r.openCount ? '' : ' is-met');
      d.open = (eligOpenId || firstOpen) === r.m.id;
      d.addEventListener('toggle', function () { if (d.open) eligOpenId = r.m.id; else if (eligOpenId === r.m.id) eligOpenId = '-'; });
      var sm = document.createElement('summary');
      sm.appendChild(el('span', 'pl-ex-mark', r.openCount ? '○' : '✓'));
      sm.appendChild(el('span', 'pl-ex-name', r.m.label + (r.m.credits ? ' · ' + r.m.credits + ' cr' : '')));
      sm.appendChild(el('span', 'pl-ex-st', r.openCount ? r.openCount + ' open' : (r.m.credits ? 'Met' : 'Done')));
      d.appendChild(sm);
      var ul = el('ul', 'pl-ex-l');
      r.checks.forEach(function (c) {
        var li = el('li', 'is-' + c.s);
        li.appendChild(el('span', 'pl-ex-i', c.s === 'ok' ? '✓' : c.s === 'open' ? '○' : 'i'));
        li.appendChild(el('span', null, c.t));
        ul.appendChild(li);
      });
      d.appendChild(ul);
      list.appendChild(d);
    });
    box.appendChild(list);
    return box;
  }

  var saveTimer;
  var LKEY = 'companion-planner-level';
  var level = '';
  try { level = localStorage.getItem(LKEY) || ''; } catch (e) { level = ''; }
  var electiveQuery = '';
  var elOpen = {}; /* which elective subject sections are open */
  function persist() {
    plan = clampPlan(plan);
    var store = toStore(plan);
    try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) {}
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      if (S && S.setDegreePlan) S.setDegreePlan(store);
    }, 600);
  }

  /* A course can sit in a term (plan.terms) or, with no term, only carry a grade (plan.grades). */
  function courseTerm(code) {
    var ids = Object.keys(plan.terms).filter(function (t) { return plan.terms[t] && code in plan.terms[t] && code.charAt(0) !== '_'; });
    if (!ids.length) return '';
    ids.sort(function (x, y) { return termIdx(x) - termIdx(y); });
    var best = ids.filter(function (t) { return eff[code] && plan.terms[t][code] === eff[code]; })[0];
    return best || ids[0];
  }
  function courseGrade(code) {
    var t = courseTerm(code);
    if (t) return plan.terms[t][code] || '';
    return plan.grades[code] || '';
  }
  function setCourse(code, tid, grade) {
    var old = courseTerm(code);
    if (old && old !== tid) {
      delete plan.terms[old][code];
      if (!Object.keys(plan.terms[old]).filter(function (k) { return k.charAt(0) !== '_'; }).length && !plan.terms[old]._status && !plan.terms[old]._nptel) delete plan.terms[old];
    }
    if (tid) {
      plan.terms[tid] = plan.terms[tid] || {};
      plan.terms[tid][code] = grade || '';
      plan.terms[tid]._status = 'study';
      delete plan.grades[code];
    } else if (grade) {
      plan.grades[code] = grade;
    } else {
      delete plan.grades[code];
    }
  }

  /* The term picked in the top block decides where a grade is stored. */
  var TKEY = 'companion-planner-term';
  var selTerm = '';
  try { selTerm = localStorage.getItem(TKEY) || ''; } catch (e) { selTerm = ''; }
  function activeTerm() {
    if (!plan.start) return '';
    var i = termIdx(selTerm), s0 = startIdx(), hi = Math.min(s0 + MAX_TERMS - 1, nowIdx() + 1);
    return i >= s0 && i <= hi ? selTerm : plan.start;
  }
  function pickTerm(id) {
    selTerm = id;
    try { localStorage.setItem(TKEY, id); } catch (e) {}
    render();
  }
  function termCount(tid) {
    return Object.keys(plan.terms[tid] || {}).filter(function (k) { return k.charAt(0) !== '_'; }).length;
  }
  var LV_NAME = ['', 'Foundation', 'Diploma', 'Degree'];
  function termStatus(tid) {
    var e = plan.terms[tid];
    if (!e) return 'study';
    if (termCount(tid)) return 'study';
    return e._status === 'rka' || e._status === 'break' ? e._status : 'study';
  }
  function termTag(tid) {
    var st = termStatus(tid);
    if (st === 'rka') return 'RKA';
    if (st === 'break') return 'Break';
    var e = plan.terms[tid] || {}, mx = 0;
    Object.keys(e).forEach(function (c) { if (c.charAt(0) !== '_') mx = Math.max(mx, Math.min(3, levelOf(c))); });
    return LV_NAME[mx] || '';
  }
  function setTermStatus(tid, v) {
    var row = plan.terms[tid] || {};
    if (v !== 'study' && termCount(tid)) {
      if (!confirm('This term has courses. Marking it ' + (v === 'rka' ? 'RKA' : 'Break') + ' removes them from this term. Continue?')) return false;
      row = row._nptel ? { _nptel: row._nptel } : {};
    }
    if (v === 'study') { delete row._status; if (!Object.keys(row).length) { delete plan.terms[tid]; return true; } }
    else row._status = v;
    plan.terms[tid] = row;
    return true;
  }
  function transcriptPanel() {
    var ids = Object.keys(plan.terms).filter(function (t) { return termCount(t) || termStatus(t) !== 'study' || plan.terms[t]._nptel; })
      .sort(function (x, y) { return termIdx(x) - termIdx(y); });
    var loose = Object.keys(plan.grades).filter(function (c) { return CAT[c] && plan.grades[c] && !courseTerm(c); });
    if (!ids.length && !loose.length) return null;
    var box = document.createElement('details');
    box.className = 'pl-trans';
    box.open = true;
    box.appendChild(el('summary', null, 'Grade transcript'));
    function line(label, tag, items, onclick) {
      var r = el('div', 'pl-tr-row');
      var h = el('button', 'pl-tr-t', label);
      h.type = 'button';
      if (onclick) h.addEventListener('click', onclick);
      r.appendChild(h);
      if (tag) r.appendChild(el('span', 'pl-tr-tag', tag));
      var l = el('span', 'pl-tr-c');
      l.textContent = items.length ? items.join(' · ') : (tag === 'RKA' || tag === 'Break' ? 'no courses' : '');
      r.appendChild(l);
      box.appendChild(r);
    }
    ids.forEach(function (tid) {
      var e = plan.terms[tid];
      var items = Object.keys(e).filter(function (c) { return c.charAt(0) !== '_'; }).map(function (c) { return c + ' ' + (e[c] || 'taken'); });
      if (e._nptel) items.push('NPTEL ' + e._nptel + ' cr');
      var n = termIdx(tid) - startIdx() + 1;
      line((plan.start ? 'Term ' + n + ' · ' : '') + tid, termTag(tid), items, function () { pickTerm(tid); });
    });
    if (loose.length) line(plan.start ? 'Not in any term' : 'No start term set', '', loose.map(function (c) { return c + ' ' + plan.grades[c]; }));
    return box;
  }
  function termValue(code, t) {
    var e = plan.terms[t];
    if (e && code in e) return e[code] === '' ? '*' : e[code];
    return courseTerm(code) ? '' : (plan.grades[code] || '');
  }
  function setInTerm(code, t, v) {
    var row = plan.terms[t];
    if (v === '') {
      if (row && code in row) delete row[code];
      else delete plan.grades[code];
    } else {
      row = plan.terms[t] = row || {};
      row[code] = v === '*' ? '' : v;
      row._status = 'study';
      delete plan.grades[code];
    }
  }

  function gradeSelect(code) {
    var t = activeTerm();
    var sel = document.createElement('select');
    sel.className = 'pl-grade';
    sel.setAttribute('aria-label', 'Grade for ' + code + (t ? ' in ' + t : '') + ' (optional)');
    var blank = document.createElement('option');
    blank.value = ''; blank.textContent = '—';
    sel.appendChild(blank);
    if (t) {
      var tk = document.createElement('option');
      tk.value = '*'; tk.textContent = 'Taken';
      sel.appendChild(tk);
    }
    GRADES.forEach(function (g) {
      var o = document.createElement('option');
      o.value = g; o.textContent = gradeLabel(g);
      sel.appendChild(o);
    });
    sel.value = t ? termValue(code, t) : courseGrade(code);
    sel.addEventListener('change', function () {
      if (t) setInTerm(code, t, sel.value);
      else setCourse(code, courseTerm(code), sel.value);
      persist();
      render();
    });
    return sel;
  }

  var termCtl = null; /* the term picker; startRow builds it, the level panel shows it next to the courses */
  function startRow() {
    termCtl = null;
    var now = nowIdx();
        var cur = plan.start ? termIdx(plan.start) : -1;
    var box = el('div', 'pl-startrow');
    function mk(aria) {
      var sel = document.createElement('select');
      sel.className = 'pl-grade pl-mini';
      sel.setAttribute('aria-label', aria);
      return sel;
    }
    function opt(sel, v, t) { var o = document.createElement('option'); o.value = v; o.textContent = t; sel.appendChild(o); }
    var g1 = el('div', 'pl-sr-g');
    g1.appendChild(el('span', 'pl-k', 'Joined'));
    var lastY = 2021 + Math.floor((now + 1) / 3);
    var sy = mk('Year you joined'), st = mk('Term you joined');
    opt(sy, '', 'Year');
    for (var y = 2021; y <= lastY; y++) opt(sy, String(y), String(y));
    opt(st, '', 'Term');
    [1, 2, 3].forEach(function (k) { opt(st, String(k), TERM_M[k]); });
    sy.value = cur >= 0 ? String(2021 + Math.floor(cur / 3)) : '';
    st.value = cur >= 0 ? String(cur % 3 + 1) : '';
    function apply() {
      if (!sy.value || !st.value) return;
      var i = (+sy.value - 2021) * 3 + (+st.value - 1);
      if (i > now + 1) return;
      plan.start = termId(i);
      selTerm = plan.start;
      try { localStorage.setItem(TKEY, selTerm); } catch (e) {}
      persist(); render();
    }
    sy.addEventListener('change', apply);
    st.addEventListener('change', apply);
    g1.appendChild(sy);
    g1.appendChild(st);
    box.appendChild(g1);

    if (plan.start) {
      var s0 = startIdx(), hi = Math.min(s0 + MAX_TERMS - 1, now + 1);
      var at = termIdx(activeTerm());
      var g2 = el('div', 'pl-sr-g');
      g2.appendChild(el('span', 'pl-k', 'Term'));
      var prev = el('button', 'pl-tstep', '‹');
      prev.type = 'button'; prev.setAttribute('aria-label', 'Previous term'); prev.disabled = at <= s0;
      prev.addEventListener('click', function () { pickTerm(termId(at - 1)); });
      var ts = mk('Term for the grades you set below');
      for (var k = s0; k <= hi; k++) {
        var n = termCount(termId(k));
        opt(ts, termId(k), 'Term ' + (k - s0 + 1) + ' · ' + termMonths(termId(k)) + (k === s0 ? ' · start' : '') + (termTag(termId(k)) ? ' · ' + termTag(termId(k)) : '') + (n ? ' (' + n + ')' : ''));
      }
      ts.value = termId(at);
      ts.addEventListener('change', function () { pickTerm(ts.value); });
      var next = el('button', 'pl-tstep', '›');
      next.type = 'button'; next.setAttribute('aria-label', 'Next term'); next.disabled = at >= hi;
      next.addEventListener('click', function () { pickTerm(termId(at + 1)); });
      g2.appendChild(ts);
      termCtl = el('div', 'pl-termbar');
      termCtl.appendChild(g2);
      var g3 = el('div', 'pl-sr-g');
      var ss = mk('Studied, RKA (registered, no courses) or Break (not registered)');
      opt(ss, 'study', 'Studied'); opt(ss, 'rka', 'RKA'); opt(ss, 'break', 'Break');
      ss.value = termStatus(termId(at));
      ss.addEventListener('change', function () { if (setTermStatus(termId(at), ss.value)) { persist(); } render(); });
      g3.appendChild(ss);
      termCtl.appendChild(g3);
      box.appendChild(el('span', 'pl-detail', Math.min(termsDone(), MAX_TERMS) + ' of ' + MAX_TERMS + ' terms used'));
    } else {
      box.appendChild(el('span', 'pl-detail', 'Pick the term you joined to add grades term by term.'));
    }
    var rs = el('button', 'sb-link pl-reset', 'Reset');
    rs.type = 'button';
    rs.title = 'Clear start term, terms, grades, track and transferred credits';
    rs.addEventListener('click', function () {
      if (!confirm('Reset the planner? This clears the start term, every term, grade, the track and the transferred credits.')) return;
      plan = clampPlan({});
      selTerm = '';
      try { localStorage.removeItem(TKEY); } catch (e) {}
      persist();
      render();
    });
    box.appendChild(rs);
    return box;
  }

  function courseRow(code, note) {
    var c = CAT[code];
    var row = el('div', 'pl-course' + (isPass(code) ? ' is-done' : ''));
    var meta = el('div', 'pl-c-meta');
    var codeEl = el('span', 'pl-code', code);
    meta.appendChild(codeEl);
    if (c && c.u) {
      var a = document.createElement('a');
      a.href = c.u; a.textContent = c.t;
      meta.appendChild(a);
    } else meta.appendChild(el('span', null, (c && c.t) || code));
    var sub = (c ? c.cr + ' cr' : '') + ((RULES.elective_tags || {})[code] ? ' · ' + RULES.elective_tags[code] : '');
    if (note) sub += (sub ? ' · ' : '') + note;
    if (sub) meta.appendChild(el('span', 'pl-sub', sub));
    var inc = includedProject(code);
    if (inc) meta.appendChild(el('span', 'pl-bestn', 'Covered by ' + inc + ' (older course format). No separate credits; make up ' + (c ? c.cr : '') + ' cr with a degree elective.'));
    /* only a real retake (two or more attempts) gets a second line */
    var tries = Object.keys(plan.terms).filter(function (tid) { return plan.terms[tid] && code in plan.terms[tid]; })
      .sort(function (x, y) { return termIdx(x) - termIdx(y); });
    if (plan.start && tries.length > 1) {
      meta.appendChild(el('span', 'pl-bestn', 'Best counts: ' + (eff[code] || '—') + ' (' + tries.map(function (tid) { return tid + ' ' + (plan.terms[tid][code] || 'taken'); }).join(', ') + ')'));
    }
    row.appendChild(meta);
    row.appendChild(gradeSelect(code));
    return row;
  }

  function passedCount(codes) {
    var n = 0;
    (codes || []).forEach(function (code) { if (isPass(code)) n++; });
    return n;
  }

  function render() {
    var y = window.scrollY;
    var model = compute();
    var root = $('pl-root');
    root.textContent = '';

    var summary = el('div', 'pl-top');
    var MS = RULES.milestones || [];
    var MS_SHORT = { foundation: 'Foundation', one_diploma: 'Diploma', both_diplomas: '2 diplomas', bsc: 'BSc', bs: 'BS', pg: 'PG', mtech: 'MTech' };
    function msName(m) { return m.label.replace(' certificate', '').replace('Foundation + ', ''); }
    function needOf(m) { return m.credits - ((m.id === 'one_diploma' || m.id === 'both_diplomas') ? model.deficit : 0); }
    var nextMs = MS.filter(function (m) { return !model.flags[m.id] || model.total < needOf(m); })[0];
    var nextText = 'every listed exit is covered';
    if (nextMs) {
      var gap = needOf(nextMs) - model.total;
      if (!model.flags[nextMs.id] && gap <= 0) nextText = msName(nextMs) + ', credits are enough but a required course is still open';
      else if (gap > 0 && model.flags[nextMs.id]) nextText = msName(nextMs) + ', ' + gap + ' credits short (some were already counted earlier)';
      else nextText = msName(nextMs) + ', ' + Math.max(0, gap) + ' credits to go';
    }
    var head = el('div', 'pl-sum-h');
    var hc = el('div', 'pl-sum-i');
    hc.appendChild(el('span', 'pl-stat-k', 'CGPA'));
    if (model.cgpa == null) hc.appendChild(el('span', 'pl-sum-s', 'no grades yet'));
    else hc.appendChild(el('span', 'pl-sum-v', (Math.round(model.cgpa * 100) / 100).toFixed(2)));
    head.appendChild(hc);
    var bsMs = MS.filter(function (m) { return m.id === 'bs'; })[0];
    var goal = (bsMs && !model.flags.bs) ? bsMs : MS[MS.length - 1];
    var hr = el('div', 'pl-sum-i');
    hr.appendChild(el('span', 'pl-stat-k', 'Credits'));
    hr.appendChild(el('span', 'pl-sum-v', String(model.total)));
    if (goal) hr.appendChild(el('span', 'pl-sum-s', 'of ' + goal.credits + ' for the ' + MS_SHORT[goal.id]));
    head.appendChild(hr);
    var hn = el('div', 'pl-sum-i pl-sum-next');
    hn.appendChild(el('span', 'pl-sum-s', 'Next:'));
    hn.appendChild(el('span', 'pl-sum-n', nextText));
    head.appendChild(hn);
    summary.appendChild(head);
    var maxCr = MS.length ? MS[MS.length - 1].credits : 1;
    var pos = function (c) { return Math.min(100, c / maxCr * 100); };
    var track = el('div', 'pl-mbar');
    var fill = el('span', 'pl-mbar-f');
    fill.style.width = pos(model.total) + '%';
    track.appendChild(fill);
    var labels = el('div', 'pl-mbar-l');
    MS.forEach(function (m, i) {
      var st = model.flags[m.id] ? ' is-on' : (nextMs && m.id === nextMs.id ? ' is-next' : '');
      var tk = el('span', 'pl-mbar-t' + st);
      tk.style.left = pos(m.credits) + '%';
      track.appendChild(tk);
      var lb = el('span', 'pl-mbar-lb' + st + (i === MS.length - 1 ? ' is-end' : ''));
      lb.style.left = pos(m.credits) + '%';
      lb.title = m.label + ', ' + m.credits + ' credits';
      lb.appendChild(el('span', 'pl-mbar-n', MS_SHORT[m.id] || m.label));
      lb.appendChild(el('span', null, String(m.credits)));
      labels.appendChild(lb);
    });
    summary.appendChild(track);
    summary.appendChild(labels);
    var block = el('div', 'pl-block');
    block.appendChild(summary);
    var srBox = startRow();
    block.appendChild(srBox);
    root.appendChild(block);

    var nxt = nextUp(model);
    if (model.cgpa != null && model.flags.bs && RULES.pg_cgpa_min) {
      var okc = model.cgpa >= RULES.pg_cgpa_min;
      root.appendChild(el('p', 'pl-detail pl-cgpa-note', (okc ? 'CGPA is at or above ' : 'CGPA is under ') + RULES.pg_cgpa_min + ', the published line for applying to the PG Diploma.'));
    }

    function rows(codes, noteFor) {
      var box = el('div', 'pl-courses');
      (codes || []).forEach(function (code) { box.appendChild(courseRow(code, noteFor ? noteFor(code) : '')); });
      return box;
    }
    function group(label, node) {
      var g = el('div', 'pl-group');
      if (label) g.appendChild(el('span', 'pl-k', label));
      g.appendChild(node);
      return g;
    }
    function trackPicker() {
      var trackBox = el('div', 'pl-tracks');
      trackBox.appendChild(el('span', 'pl-k', 'Diploma in Data Science track'));
      (RULES.diploma_ds.tracks || []).forEach(function (t) {
        var lab = el('label', 'pl-track' + (plan.track === t.id ? ' is-on' : ''));
        var inp = document.createElement('input');
        inp.type = 'radio'; inp.name = 'ds-track'; inp.value = t.id; inp.checked = plan.track === t.id;
        inp.addEventListener('change', function () { plan.track = t.id; persist(); render(); });
        lab.appendChild(inp);
        var tx = el('span');
        tx.appendChild(el('b', null, t.label));
        tx.appendChild(el('span', 'pl-detail', t.detail || ''));
        lab.appendChild(tx);
        trackBox.appendChild(lab);
      });
      return trackBox;
    }
    function transferFields() {
      var transfers = el('div', 'pl-transfers');
      function numField(label, key, max) {
        var lab = el('label', 'pl-transfer');
        lab.appendChild(el('span', null, label));
        var inp = document.createElement('input');
        inp.type = 'number'; inp.min = '0'; inp.max = String(max); inp.step = '1';
        inp.value = String(plan[key]);
        inp.addEventListener('change', function () {
          plan[key] = Math.max(0, Math.min(max, parseInt(inp.value, 10) || 0));
          inp.value = String(plan[key]);
          persist(); render();
        });
        lab.appendChild(inp);
        lab.appendChild(el('span', 'pl-sub', '0–' + max + ', not in CGPA' + (key === 'nptel' ? ' · up to 4 in the BSc and 4 in the BS' : '')));
        return lab;
      }
      if (plan.start) {
        var at = activeTerm();
        var mine = (plan.terms[at] && plan.terms[at]._nptel) || 0;
        var room = Math.max(0, (RULES.nptel_max || 8) - plan.nptel - nptelInTerms(at));
        var nl = el('label', 'pl-transfer');
        nl.appendChild(el('span', null, 'NPTEL credits in ' + termMonths(at)));
        var ni = document.createElement('input');
        ni.type = 'number'; ni.min = '0'; ni.max = String(room); ni.step = '1';
        ni.value = String(mine);
        ni.addEventListener('change', function () {
          var v = Math.max(0, Math.min(room, parseInt(ni.value, 10) || 0));
          var row = plan.terms[at] = plan.terms[at] || {};
          if (v) row._nptel = v; else delete row._nptel;
          if (!Object.keys(row).length) delete plan.terms[at];
          persist(); render();
        });
        nl.appendChild(ni);
        nl.appendChild(el('span', 'pl-sub', nptelTotal() + ' of ' + (RULES.nptel_max || 8) + ' used in all terms · up to 4 in the BSc and 4 in the BS'));
        transfers.appendChild(nl);
        if (plan.nptel) { /* an older total saved before NPTEL went per term; it has no term and blocks the cap */
          var lg = el('span', 'pl-sub pl-np-old');
          lg.appendChild(document.createTextNode('Also ' + plan.nptel + ' NPTEL cr saved earlier without a term. '));
          var mv = el('button', 'sb-link pl-reset', 'Move to ' + termMonths(at));
          mv.type = 'button';
          mv.addEventListener('click', function () {
            var row = plan.terms[at] = plan.terms[at] || {};
            row._nptel = Math.min((RULES.nptel_max || 8), (row._nptel || 0) + plan.nptel);
            plan.nptel = 0; persist(); render();
          });
          var rm = el('button', 'sb-link pl-reset', 'Remove');
          rm.type = 'button';
          rm.addEventListener('click', function () { plan.nptel = 0; persist(); render(); });
          lg.appendChild(mv); lg.appendChild(rm);
          nl.appendChild(lg);
        }
      } else transfers.appendChild(numField('NPTEL credits', 'nptel', RULES.nptel_max || 8));
      transfers.appendChild(numField('Apprenticeship credits', 'apprenticeship', RULES.apprenticeship_max || 12));
      return transfers;
    }
    function electivesBody() {
      var elNote = 'The first ' + model.bscNeed + ' credits count toward the BSc (' + (model.bscEl.got + model.nptelBsc) + ' so far), the next ' +
        RULES.bs_elective_credits + ' toward the BS (' + (model.bsEl.got + model.nptelBs + model.appBs) + ' so far), NPTEL included.';
      var SUBJ = { DA: 'Data science and AI', CS: 'Computer science', MA: 'Mathematics and statistics', MS: 'Management', BT: 'Biotechnology', EE: 'Electrical engineering' };
      var byS = {}, order = [];
      model.electivePool.forEach(function (code) {
        var k = code.replace(/\d.*$/, '');
        if (!byS[k]) { byS[k] = []; order.push(k); }
        byS[k].push(code);
      });
      order.sort(function (x, y) { return byS[y].length - byS[x].length; });
      var wrap = el('div', 'pl-elgs');
      var secs = order.map(function (k) {
        var codes = byS[k];
        var taken = codes.filter(function (c) { return isPass(c) || termValue(c, activeTerm()) || attempts[c]; }).length;
        var d = document.createElement('details');
        d.className = 'pl-elg';
        d.open = k in elOpen ? elOpen[k] : taken > 0;
        d.addEventListener('toggle', function () { if (!filter.value) elOpen[k] = d.open; });
        var sm = document.createElement('summary');
        sm.appendChild(el('span', 'pl-elg-t', SUBJ[k] || k));
        sm.appendChild(el('span', 'pl-elg-n', codes.length + (codes.length === 1 ? ' course' : ' courses') + (taken ? ' · ' + taken + ' taken' : '')));
        d.appendChild(sm);
        var r = rows(codes);
        d.appendChild(r);
        wrap.appendChild(d);
        return { d: d, r: r };
      });
      var filter = document.createElement('input');
      filter.type = 'search'; filter.className = 'pl-filter'; filter.placeholder = 'Filter electives';
      filter.setAttribute('aria-label', 'Filter electives');
      filter.value = electiveQuery;
      filter.addEventListener('input', function () {
        electiveQuery = filter.value;
        var q = electiveQuery.trim().toLowerCase();
        secs.forEach(function (sec) {
          var shown = 0;
          [].forEach.call(sec.r.children, function (row) {
            row.hidden = !!q && row.textContent.toLowerCase().indexOf(q) < 0;
            if (!row.hidden) shown++;
          });
          sec.d.hidden = !!q && !shown;
          if (q) sec.d.open = shown > 0;
          else if (sec.d.dataset.k in elOpen) sec.d.open = elOpen[sec.d.dataset.k];
        });
      });
      secs.forEach(function (sec, i) { sec.d.dataset.k = order[i]; });
      if (electiveQuery) filter.dispatchEvent(new Event('input'));
      return [el('p', 'pl-detail', elNote), group('Transferred credits', transferFields()), filter, wrap];
    }


    /* ---- Levels: pick one from the dropdown, see only its courses ---- */
    var dsCodes = RULES.diploma_ds.mandatory.concat(model.dsTrack.courses);
    var pgCodes = (RULES.pg_core || []).concat(RULES.pg_electives || []);
    var LEVELS = [
      { id: 'foundation', label: 'Foundation', stage: ['Foundation'], codes: RULES.foundation,
        detail: 'opens both diplomas',
        body: function () { return [rows(RULES.foundation)]; } },
      { id: 'dip-prog', label: 'Diploma in Programming', stage: ['Diploma in Programming'], codes: RULES.diploma_programming,
        detail: '',
        body: function () { return [rows(RULES.diploma_programming)]; } },
      { id: 'dip-ds', label: 'Diploma in Data Science', stage: ['Diploma in Data Science'], codes: dsCodes,
        detail: 'includes the 6-credit track',
        body: function () {
          return [trackPicker(), group('Required', rows(RULES.diploma_ds.mandatory)), group('Your track', rows(model.dsTrack.courses))];
        } },
      { id: 'core', label: 'BSc degree core', stage: ['Degree core'], codes: RULES.degree_core,
        detail: 'needs both diplomas',
        body: function () { return [rows(RULES.degree_core), group('Transferred credits', transferFields())]; } },
      { id: 'electives', label: 'Degree electives (BSc and BS)', stage: ['BSc electives', 'BS electives'], codes: model.electivePool,
        detail: '', body: electivesBody },
      { id: 'pg', label: 'PG Diploma', stage: ['PG Diploma core', 'PG Diploma electives'], codes: pgCodes,
        detail: 'after the BS',
        body: function () { return [group('Core', rows(RULES.pg_core)), group('Electives', rows(RULES.pg_electives))]; } },
      { id: 'mtech', label: 'MTech', stage: ['MTech project'], codes: RULES.mtech,
        detail: 'after the PG Diploma',
        body: function () { return [rows(RULES.mtech)]; } }
    ];
    function levelById(id) {
      for (var i = 0; i < LEVELS.length; i++) if (LEVELS[i].id === id) return LEVELS[i];
      return null;
    }
    function levelForStage(label) {
      for (var i = 0; i < LEVELS.length; i++) if (LEVELS[i].stage.indexOf(label) >= 0) return LEVELS[i];
      return null;
    }
    function creditsOf(codes, passedOnly) {
      return (codes || []).reduce(function (n, code) { return n + (!passedOnly || isPass(code) ? credits(code) : 0); }, 0);
    }
    if (!levelById(level)) { var firstOpen = levelForStage(nxt.label); level = (firstOpen || LEVELS[0]).id; }
    var cur = levelById(level);
    var idx = LEVELS.indexOf(cur);

    var bar = el('div', 'pl-bar');
    var lv = el('label', 'pl-lv');
    lv.appendChild(el('span', 'pl-k', 'Level'));
    var sel = document.createElement('select');
    sel.className = 'pl-select';
    /* once a degree-level course is in the plan, a finished diploma reads 'complete' (older courses may have covered their projects) */
    var hasDegree = Object.keys(eff).some(function (c) { return CAT[c] && levelOf(c) >= 3; });
    LEVELS.forEach(function (L) {
      var o = document.createElement('option');
      o.value = L.id;
      var pc = passedCount(L.codes);
      var dipDone = (L.id === 'dip-prog' && model.dipProg.complete) || (L.id === 'dip-ds' && model.dipDs.complete);
      o.textContent = L.label + (L.id === 'electives' ? ' · ' + (model.bscEl.got + model.bsEl.got + model.extraEl.got) + ' cr placed' : (dipDone && hasDegree ? ' · complete' : ' · ' + pc + ' of ' + (L.codes || []).length + ' passed'));
      sel.appendChild(o);
    });
    sel.value = level;
    sel.addEventListener('change', function () { level = sel.value; try { localStorage.setItem(LKEY, level); } catch (e) {} render(); });
    lv.appendChild(sel);
    /* Level sits in the Joined row; the row below holds the term and Previous / Next, which move between terms */
    srBox.insertBefore(lv, srBox.children[1] || null);
    if (termCtl) {
      bar.className = 'pl-bar pl-bar-term';
      while (termCtl.firstChild) bar.appendChild(termCtl.firstChild);
      termCtl = null;
      var s0n = startIdx(), hin = Math.min(s0n + MAX_TERMS - 1, nowIdx() + 1), atn = termIdx(activeTerm());
      var steps = el('div', 'pl-steps');
      var pv = el('button', 'pl-step', '← Previous');
      pv.type = 'button'; pv.disabled = atn <= s0n; pv.setAttribute('aria-label', 'Previous term');
      pv.addEventListener('click', function () { pickTerm(termId(atn - 1)); });
      var nx = el('button', 'pl-step', 'Next →');
      nx.type = 'button'; nx.disabled = atn >= hin; nx.setAttribute('aria-label', 'Next term');
      nx.addEventListener('click', function () { pickTerm(termId(atn + 1)); });
      steps.appendChild(pv); steps.appendChild(nx);
      bar.appendChild(steps);
      block.appendChild(bar);
    }

    var panel = el('section', 'pl-panel');
    var ph = el('div', 'pl-panel-h');
    ph.appendChild(el('h2', 'pl-panel-t', cur.label));
    panel.appendChild(ph);
    var total = (cur.codes || []).length;
    var done = passedCount(cur.codes);
    if (cur.id === 'electives') {
      var cap = model.bscNeed + RULES.bs_elective_credits;
      var got = model.bscEl.got + model.bsEl.got + model.extraEl.got + model.nptelBsc + model.nptelBs + model.appBs;
      ph.appendChild(el('span', 'pl-prog-t', got + ' of ' + cap + ' elective credits placed'));
      var pb0 = el('div', 'pl-prog'); var pf0 = el('span');
      pf0.style.width = Math.min(100, Math.round(got / cap * 100)) + '%';
      pb0.appendChild(pf0); panel.appendChild(pb0);
    } else {
      ph.appendChild(el('span', 'pl-prog-t', creditsOf(cur.codes, true) + ' of ' + creditsOf(cur.codes, false) + ' credits' + (cur.detail ? ' · ' + cur.detail : '')));
      var pb = el('div', 'pl-prog'); var pf = el('span');
      pf.style.width = (total ? Math.round(done / total * 100) : 0) + '%';
      pb.appendChild(pf); panel.appendChild(pb);
    }
    if (termCtl) panel.appendChild(termCtl);
    cur.body().forEach(function (n) { panel.appendChild(n); });
    root.appendChild(panel);

    var tr = transcriptPanel();
    if (tr) root.appendChild(tr);
    root.appendChild(eligibilityPanel(model));


    window.scrollTo(0, y);
  }

  function boot(saved) {
    elig = clampElig(lsGet(EKEY) || elig);
    if (saved) plan = fromStore(saved);
    else {
      var local = lsGet(KEY);
      if (local) plan = fromStore(local);
    }
    render();
  }

  if (S && S.getDegreePlan) {
    Promise.resolve(S.ready).then(function () { return S.getDegreePlan(); }).then(boot).catch(function () { boot(null); });
  } else boot(null);
})();
