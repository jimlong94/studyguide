(function (root) {
  const KEY = "lcdc-study-v1";

  function blank() {
    return {
      version: 1,
      name: "Jim",
      theme: "system",
      textScale: 1,
      createdAt: new Date().toISOString(),
      streak: { count: 0, lastDay: null, best: 0 },
      lessons: {},
      questions: {},
      cards: {},
      exams: [],
      examDraft: null,
      practiceDraft: null,
      installHintDismissed: false
    };
  }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return blank();
      const data = JSON.parse(raw);
      return Object.assign(blank(), data, {
        streak: Object.assign(blank().streak, data.streak || {}),
        lessons: data.lessons || {},
        questions: data.questions || {},
        cards: data.cards || {},
        exams: data.exams || []
      });
    } catch (err) {
      console.warn("Could not read saved progress", err);
      return blank();
    }
  }

  function save(state) {
    localStorage.setItem(KEY, JSON.stringify(state));
  }

  function todayKey(ts) {
    const d = new Date(ts || Date.now());
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${d.getFullYear()}-${m}-${day}`;
  }

  function yesterdayKey() {
    return todayKey(Date.now() - 86400000);
  }

  function markActive(state) {
    const today = todayKey();
    const last = state.streak.lastDay;
    if (last === today) return;
    if (last === yesterdayKey()) state.streak.count += 1;
    else state.streak.count = 1;
    state.streak.lastDay = today;
    if (state.streak.count > (state.streak.best || 0)) {
      state.streak.best = state.streak.count;
    }
  }

  function exportPayload(state) {
    return {
      kind: "lcdc-study-backup",
      exportedAt: new Date().toISOString(),
      state: state
    };
  }

  function mergeState(current, incoming) {
    const next = Object.assign(blank(), current);
    next.name = incoming.name || next.name;
    next.theme = incoming.theme || next.theme;
    next.textScale = incoming.textScale || next.textScale;
    const lessons = Object.assign({}, next.lessons);
    Object.entries(incoming.lessons || {}).forEach(([id, rec]) => {
      const prev = lessons[id];
      if (!prev || (rec.attempts || 0) >= (prev.attempts || 0)) lessons[id] = rec;
    });
    next.lessons = lessons;
    const questions = Object.assign({}, next.questions);
    Object.entries(incoming.questions || {}).forEach(([id, rec]) => {
      const prev = questions[id];
      if (!prev || (rec.lastAt || 0) >= (prev.lastAt || 0)) questions[id] = rec;
    });
    next.questions = questions;
    const cards = Object.assign({}, next.cards);
    Object.entries(incoming.cards || {}).forEach(([id, rec]) => {
      const prev = cards[id];
      if (!prev || (rec.lastAt || 0) >= (prev.lastAt || 0)) cards[id] = rec;
    });
    next.cards = cards;
    const seen = new Set((next.exams || []).map((e) => e.id));
    (incoming.exams || []).forEach((exam) => {
      if (!seen.has(exam.id)) next.exams.push(exam);
    });
    if ((incoming.streak?.best || 0) > (next.streak.best || 0)) {
      next.streak.best = incoming.streak.best;
    }
    if ((incoming.streak?.count || 0) > (next.streak.count || 0)) {
      next.streak.count = incoming.streak.count;
      next.streak.lastDay = incoming.streak.lastDay;
    }
    return next;
  }

  root.Store = {
    KEY,
    blank,
    load,
    save,
    todayKey,
    markActive,
    exportPayload,
    mergeState
  };
})(window);
