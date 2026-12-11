(function () {
  const { escapeHtml, renderMarkdown } = MD;
  const { freshCard, schedule, isDue } = SRS;

  const DOMAINS = {
    "1": {
      name: "Scientific principles of substance use and co-occurring disorders",
      short: "Science",
      weight: "25%",
      scored: 31,
      pretest: 6
    },
    "2": {
      name: "Evidence-based screening and assessment",
      short: "Assessment",
      weight: "20%",
      scored: 25,
      pretest: 5
    },
    "3": {
      name: "Evidence-based treatment, counseling, and referral",
      short: "Treatment",
      weight: "30%",
      scored: 38,
      pretest: 8
    },
    "4": {
      name: "Professional, ethical, and legal responsibilities",
      short: "Ethics and law",
      weight: "25%",
      scored: 31,
      pretest: 6
    }
  };

  const LETTERS = ["A", "B", "C", "D"];
  const STUDY_TARGET = 0.75;

  let state = Store.load();
  let data = { lessons: [], questions: [], cards: [], resources: [], tasks: {} };
  let byId = { lessons: new Map(), questions: new Map(), cards: new Map() };
  let route = { name: "today" };
  let timerHandle = null;
  let loadError = "";

  function $(sel, root) { return (root || document).querySelector(sel); }

  function applyChrome() {
    const scale = Number(state.textScale) || 1;
    document.documentElement.style.setProperty("--scale", String(scale));
    const theme = state.theme || "system";
    const dark = theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = dark ? "#12161c" : "#0e6b68";
  }

  function save() { Store.save(state); }

  function lessonOrder() {
    return data.lessons.slice().sort((a, b) => a.order - b.order);
  }

  function nextLesson() {
    return lessonOrder().find((lesson) => !lessonDone(lesson.id)) || null;
  }

  function lessonDone(id) {
    const rec = state.lessons[id];
    return !!(rec && rec.attempts > 0);
  }

  function domainOf(id) { return DOMAINS[id]; }

  function questionsForLesson(id) {
    const tagged = data.questions.filter((q) => q.lesson === id);
    const quiz = tagged.filter((q) => q.quiz).sort((a, b) => (a.quizOrder || 0) - (b.quizOrder || 0));
    const rest = tagged.filter((q) => !q.quiz);
    const picked = quiz.slice(0, 10);
    for (const q of rest) {
      if (picked.length >= 10) break;
      picked.push(q);
    }
    return picked;
  }

  function shuffle(list) {
    const arr = list.slice();
    for (let i = arr.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function groupByDomain(questions) {
    const out = { "1": [], "2": [], "3": [], "4": [] };
    questions.forEach((q) => {
      if (out[q.domain]) out[q.domain].push(q);
    });
    return out;
  }

  function buildExamItems() {
    const pools = groupByDomain(data.questions);
    const items = [];
    Object.keys(DOMAINS).forEach((domain) => {
      const need = DOMAINS[domain].scored + DOMAINS[domain].pretest;
      const pool = shuffle(pools[domain]);
      if (pool.length < need) {
        throw new Error(`Need ${need} questions in domain ${domain}, found ${pool.length}.`);
      }
      pool.slice(0, need).forEach((q, index) => {
        items.push({
          qid: q.id,
          domain,
          pretest: index >= DOMAINS[domain].scored
        });
      });
    });
    return shuffle(items);
  }

  function buildPracticeItems(domain, count) {
    let pool = data.questions.slice();
    if (domain && domain !== "all") pool = pool.filter((q) => q.domain === domain);
    if (pool.length < count) count = pool.length;
    return shuffle(pool).slice(0, count).map((q) => ({ qid: q.id, domain: q.domain, pretest: false }));
  }

  function qRecord(id) {
    if (!state.questions[id]) state.questions[id] = freshCard();
    return state.questions[id];
  }

  function cardRecord(id) {
    if (!state.cards[id]) state.cards[id] = freshCard();
    return state.cards[id];
  }

  function recordGraded(map, id, quality) {
    const rec = map[id] || freshCard();
    schedule(rec, quality);
    map[id] = rec;
  }

  function masteryByDomain() {
    const stats = {};
    Object.keys(DOMAINS).forEach((domain) => {
      const qs = data.questions.filter((q) => q.domain === domain);
      let seen = 0;
      let right = 0;
      qs.forEach((q) => {
        const rec = state.questions[q.id];
        if (!rec || !rec.lastResult) return;
        seen += 1;
        if (rec.lastResult === "right") right += 1;
      });
      stats[domain] = { seen, right, total: qs.length, pct: seen ? right / seen : null };
    });
    return stats;
  }

  function weakTasks() {
    const buckets = {};
    data.questions.forEach((q) => {
      const rec = state.questions[q.id];
      if (!rec || !rec.lastResult) return;
      const key = q.task || q.domain;
      if (!buckets[key]) buckets[key] = { task: key, domain: q.domain, seen: 0, right: 0 };
      buckets[key].seen += 1;
      if (rec.lastResult === "right") buckets[key].right += 1;
    });
    return Object.values(buckets)
      .filter((b) => b.seen >= 3 && b.right / b.seen < STUDY_TARGET)
      .sort((a, b) => a.right / a.seen - b.right / b.seen);
  }

  function dueQuestions() {
    const now = Date.now();
    return data.questions.filter((q) => {
      const rec = state.questions[q.id];
      if (!rec) return false;
      const missed = rec.lastResult === "wrong" || (rec.lapses || 0) > 0;
      return missed && isDue(rec, now);
    });
  }

  function taskLabel(task) {
    return (data.tasks && data.tasks[task]) || task;
  }

  function parseHash() {
    const hash = (location.hash || "#/today").replace(/^#\/?/, "");
    const [path, query] = hash.split("?");
    const parts = path.split("/").filter(Boolean);
    const params = new URLSearchParams(query || "");
    const name = parts[0] || "today";
    return { name, parts, params };
  }

  function go(hash) {
    if (location.hash === hash) render();
    else location.hash = hash;
  }

  function stopTimer() {
    if (timerHandle) clearInterval(timerHandle);
    timerHandle = null;
  }

  function formatClock(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function greeting() {
    const hour = new Date().getHours();
    const hello = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
    return `${hello}, ${state.name || "Jim"}`;
  }

  function shell(title, body, current) {
    const isDark = document.documentElement.dataset.theme === "dark";
    const nav = [
      ["today", "Today", "☀"],
      ["learn", "Lessons", "☰"],
      ["practice", "Practice", "✎"],
      ["cards", "Cards", "▢"],
      ["progress", "Progress", "◉"]
    ];
    const side = nav.map(([id, label, icon]) =>
      `<button class="nav-btn side" data-action="go" data-href="#/${id}" aria-current="${current === id ? "page" : "false"}"><strong>${icon}</strong> ${label}</button>`
    ).join("");
    const bottom = nav.map(([id, label, icon]) =>
      `<button class="nav-btn" data-action="go" data-href="#/${id}" aria-current="${current === id ? "page" : "false"}"><strong>${icon}</strong>${label}</button>`
    ).join("");
    document.title = `${title} · LCDC Study`;
    return `
      <aside class="sidebar">
        <div class="side-brand"><strong>LCDC Study</strong><span class="muted small">Texas ADC exam</span></div>
        ${side}
        <button class="nav-btn side" data-action="go" data-href="#/resources"><strong>↗</strong> Resources</button>
        <button class="nav-btn side" data-action="go" data-href="#/settings"><strong>⚙</strong> Settings</button>
      </aside>
      <header class="topbar">
        <div class="brand">
          <strong>LCDC Study</strong>
          <span>${escapeHtml(title)}</span>
        </div>
        <div class="top-actions">
          <button class="icon-btn" data-action="cycle-scale" aria-label="Larger or smaller text" title="Text size">A+</button>
          <button class="icon-btn" data-action="cycle-theme" aria-label="${isDark ? "Switch to light colors" : "Switch to dark colors"}" aria-pressed="${isDark}" title="Color theme">${isDark ? "Light" : "Dark"}</button>
        </div>
      </header>
      <div class="layout">
        <main id="main" class="main" tabindex="-1">${body}</main>
      </div>
      <nav class="bottom-nav" aria-label="Primary">${bottom}</nav>`;
  }

  function domainKicker(domain, extra) {
    const info = DOMAINS[domain];
    if (!info) return `<div class="kicker">${escapeHtml(extra || "")}</div>`;
    return `<div class="kicker domain-${domain}">Domain ${domain} · ${escapeHtml(info.short)}${extra ? ` · ${escapeHtml(extra)}` : ""}</div>`;
  }

  function viewToday() {
    const lesson = nextLesson();
    const done = lessonOrder().filter((item) => lessonDone(item.id)).length;
    const due = dueQuestions().length;
    const mastery = masteryByDomain();
    const weak = Object.values(mastery)
      .map((stat, i) => ({ domain: String(i + 1), ...stat }))
      .filter((stat) => stat.seen >= 4 && stat.pct < STUDY_TARGET)
      .sort((a, b) => a.pct - b.pct)[0];
    const install = state.installHintDismissed ? "" : `
      <div class="banner">
        <strong>Keep this on your phone.</strong>
        <p class="small">On iPhone Safari, tap Share, then <strong>Add to Home Screen</strong>. The lessons and questions work offline after that. On a laptop, use the install icon in the address bar if you see one.</p>
        <button class="secondary" data-action="dismiss-install">Hide this tip</button>
      </div>`;
    const lessonCard = lesson ? `
      <article class="card">
        ${domainKicker(lesson.domain, `${lesson.minutes} min read`)}
        <h2 class="page-title" style="font-size:1.55rem">Day ${lesson.order}: ${escapeHtml(lesson.title)}</h2>
        <p>${escapeHtml(lesson.summary)}</p>
        <button class="primary" data-action="go" data-href="#/lesson/${lesson.id}">Start today's lesson</button>
      </article>` : `
      <article class="card">
        <h2>You have finished every lesson.</h2>
        <p>Keep the material fresh with a mixed practice set, the full exam, or review that is due.</p>
        <button class="primary" data-action="go" data-href="#/practice">Practice questions</button>
      </article>`;
    const weakCard = weak ? `
      <article class="card">
        <div class="kicker">Focus next</div>
        <p><strong>${escapeHtml(DOMAINS[weak.domain].short)}</strong> is your softest area so far (${Math.round(weak.pct * 100)}% of seen items last answered correctly).</p>
        <button class="secondary" data-action="go" data-href="#/practice?domain=${weak.domain}">Practice this domain</button>
      </article>` : "";
    return shell("Today", `
      <p class="kicker">Daily session</p>
      <h1 class="page-title">${escapeHtml(greeting())}</h1>
      <p class="lede">One short lesson, then a 10-question quiz. About 15–20 minutes of reading, plus the quiz.</p>
      <div class="stat-row">
        <div class="stat"><b>${state.streak.count}</b><span>day streak</span></div>
        <div class="stat"><b>${done}/${data.lessons.length}</b><span>lessons quizzed</span></div>
        <div class="stat"><b>${due}</b><span>reviews due</span></div>
      </div>
      ${lessonCard}
      ${due ? `<article class="card"><h2>Missed questions are due</h2><p>${due} item${due === 1 ? "" : "s"} ready for a short review. Spacing them out is what makes them stick.</p><button class="secondary" data-action="go" data-href="#/review">Start review</button></article>` : ""}
      ${weakCard}
      ${install}
      <p class="small muted">Original study notes for the IC&amp;RC Alcohol and Drug Counselor exam used for the Texas LCDC. Not an official HHSC, TCBAP, or IC&amp;RC product.</p>
    `, "today");
  }

  function viewLearn() {
    const groups = Object.keys(DOMAINS).map((domain) => {
      const items = lessonOrder().filter((lesson) => lesson.domain === domain).map((lesson) => {
        const rec = state.lessons[lesson.id];
        const score = rec && rec.attempts ? `Last quiz ${rec.lastScore}/${rec.lastTotal}` : "Not quizzed yet";
        return `<a class="lesson-link" href="#/lesson/${lesson.id}">
          <div class="row"><strong>Day ${lesson.order}. ${escapeHtml(lesson.title)}</strong><span class="done-dot ${lessonDone(lesson.id) ? "on" : ""}" aria-hidden="true"></span></div>
          <div class="muted small">${lesson.minutes} min · ${escapeHtml(score)}</div>
        </a>`;
      }).join("");
      return `<section><h2 class="domain-${domain}">${escapeHtml(DOMAINS[domain].short)} · ${DOMAINS[domain].weight}</h2><div class="lesson-list">${items}</div></section>`;
    }).join("");
    const orientation = lessonOrder().filter((lesson) => lesson.domain === "0").map((lesson) => `
      <a class="lesson-link" href="#/lesson/${lesson.id}">
        <div class="row"><strong>Day ${lesson.order}. ${escapeHtml(lesson.title)}</strong><span class="done-dot ${lessonDone(lesson.id) ? "on" : ""}"></span></div>
        <div class="muted small">${lesson.minutes} min</div>
      </a>`).join("");
    return shell("Lessons", `
      <h1 class="page-title">Lessons</h1>
      <p class="lede">Work in order the first time. You can reopen any day.</p>
      <div class="lesson-list">${orientation}</div>
      ${groups}
    `, "learn");
  }

  function viewLesson(id) {
    const lesson = byId.lessons.get(id);
    if (!lesson) return shell("Lesson", `<h1 class="page-title">That lesson is missing.</h1>`, "learn");
    if (!state.lessons[id]) state.lessons[id] = { startedAt: new Date().toISOString(), attempts: 0 };
    else if (!state.lessons[id].startedAt) state.lessons[id].startedAt = new Date().toISOString();
    save();
    const remember = (lesson.remember || []).map((item) => `<li>${escapeHtml(item)}</li>`).join("");
    const sources = (lesson.sources || []).map((src) => `<li><a href="${escapeHtml(src.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(src.label)}</a></li>`).join("");
    return shell(lesson.title, `
      <p><button class="text-btn" data-action="go" data-href="#/learn">← All lessons</button></p>
      ${domainKicker(lesson.domain, `Day ${lesson.order} · ${lesson.minutes} min`)}
      <h1 class="page-title">${escapeHtml(lesson.title)}</h1>
      <div class="prose">${renderMarkdown(lesson.body)}</div>
      <section class="remember">
        <h2>Lock this in</h2>
        <ul>${remember}</ul>
      </section>
      ${sources ? `<h2>Where this comes from</h2><ul class="sources">${sources}</ul>` : ""}
      <button class="primary" data-action="start-quiz" data-id="${lesson.id}">Start the 10-question quiz</button>
    `, "learn");
  }

  function activeSession() {
    if (route.name === "exam") return state.examDraft;
    if (route.name === "quiz" || route.name === "practice") return state.practiceDraft;
    return null;
  }

  function viewSession(kind) {
    const session = kind === "exam" ? state.examDraft : state.practiceDraft;
    if (!session || session.submitted) {
      if (kind === "exam" && session?.submitted) return viewExamResult(session);
      if (session?.submitted) return viewPracticeResult(session);
      return kind === "exam" ? viewExamIntro() : viewPracticeHome();
    }
    const item = session.items[session.index];
    const question = byId.questions.get(item.qid);
    if (!question) return shell("Question", `<p>This question is missing from the bank.</p>`, "practice");
    const total = session.items.length;
    const answered = session.answers[item.qid];
    const revealed = session.mode === "tutor" && session.locked;
    const choices = question.choices.map((choice, index) => {
      const classes = ["choice"];
      if (answered === index) classes.push("selected");
      if (revealed && index === question.answer) classes.push("correct");
      if (revealed && answered === index && index !== question.answer) classes.push("wrong");
      const disabled = revealed ? "disabled" : "";
      return `<button class="${classes.join(" ")}" data-action="choose" data-index="${index}" ${disabled}>
        <span class="letter">${LETTERS[index]}</span>${escapeHtml(choice)}
      </button>
      ${revealed ? `<p class="why"><strong>${index === question.answer ? "Why this is right. " : answered === index ? "Why this is wrong. " : ""}</strong>${escapeHtml(question.why[index])}</p>` : ""}`;
    }).join("");
    const pct = Math.round((session.index / total) * 100);
    let timer = "";
    if (kind === "exam") {
      const remain = session.paused ? session.pausedRemaining : session.endsAt - Date.now();
      timer = `<div class="timer ${remain < 15 * 60 * 1000 ? "warn" : ""}" id="exam-timer">${session.paused ? "Paused " : ""}${formatClock(remain)}</div>`;
    }
    const navButtons = kind === "exam" ? `
      <div class="action-row">
        <button class="secondary inline" data-action="exam-prev" ${session.index === 0 ? "disabled" : ""}>Back</button>
        <button class="secondary inline" data-action="exam-flag">${session.flagged[item.qid] ? "Unflag" : "Flag"}</button>
        <button class="secondary inline" data-action="exam-pause">${session.paused ? "Resume" : "Pause"}</button>
      </div>
      <button class="primary" data-action="${session.index === total - 1 ? "exam-submit-ask" : "exam-next"}">${session.index === total - 1 ? "Submit exam" : "Next question"}</button>
      <details><summary>Question list</summary><div class="qnav">${session.items.map((entry, i) => {
        const cls = [i === session.index ? "current" : "", session.answers[entry.qid] != null ? "answered" : "", session.flagged[entry.qid] ? "flagged" : ""].filter(Boolean).join(" ");
        return `<button class="${cls}" data-action="exam-goto" data-index="${i}">${i + 1}</button>`;
      }).join("")}</div></details>` : `
      <button class="primary" data-action="${revealed || session.mode === "test" ? "session-next" : "session-check"}" ${session.mode === "tutor" && answered == null ? "disabled" : ""}>
        ${session.mode === "tutor" && !revealed ? "Check answer" : session.index === total - 1 ? "See results" : "Next"}
      </button>`;
    return shell(kind === "exam" ? "Practice exam" : "Quiz", `
      <div class="spread"><div class="kicker">Question ${session.index + 1} of ${total}</div>${timer}</div>
      <div class="progress-track" aria-hidden="true"><div class="progress-fill" style="width:${pct}%"></div></div>
      ${domainKicker(question.domain, taskLabel(question.task))}
      ${question.vignette ? `<div class="card"><p>${escapeHtml(question.vignette)}</p></div>` : ""}
      <h1 class="page-title" style="font-size:1.45rem">${escapeHtml(question.stem)}</h1>
      <div role="group" aria-label="Answer choices">${choices}</div>
      ${navButtons}
    `, kind === "exam" ? "practice" : (session.lessonId ? "learn" : "practice"));
  }

  function ensureExamTimer() {
    stopTimer();
    const session = state.examDraft;
    if (!session || session.submitted || session.paused || route.name !== "exam") return;
    timerHandle = setInterval(() => {
      const el = document.getElementById("exam-timer");
      if (!el || !state.examDraft || state.examDraft.paused) return;
      const remain = state.examDraft.endsAt - Date.now();
      el.textContent = formatClock(remain);
      el.classList.toggle("warn", remain < 15 * 60 * 1000);
      if (remain <= 0) {
        submitExam(true);
      }
    }, 1000);
  }

  function viewExamIntro() {
    const draft = state.examDraft && !state.examDraft.submitted ? state.examDraft : null;
    return shell("Practice exam", `
      <h1 class="page-title">Full-length practice exam</h1>
      <p class="lede">Same shape as the IC&amp;RC ADC exam used for the Texas LCDC.</p>
      <article class="card">
        <ul>
          <li><strong>150</strong> multiple-choice items, one best answer.</li>
          <li><strong>3 hours.</strong> Time counts while the exam is open. Pause exists here as a study aid. The real test does not pause.</li>
          <li><strong>125 scored</strong> items follow the blueprint: Science 31, Assessment 25, Treatment 38, Ethics and law 31.</li>
          <li><strong>25 unscored</strong> tryout items are mixed in, as on the real form. Your score uses the 125 only.</li>
          <li>No penalty for a wrong answer. Answer every item.</li>
          <li>The real passing score is a <strong>scaled 500</strong> on a 200–800 scale. This app cannot reproduce that scale. It shows percent correct by domain, which is what the official score report gives you to study from.</li>
        </ul>
        ${draft ? `<button class="primary" data-action="go" data-href="#/exam">Resume exam in progress</button>` : `<button class="primary" data-action="start-exam">Start a 3-hour exam</button>`}
      </article>
      <p class="small muted">A personal study target of 75% on the scored items is a planning number only. It is not the official cut score.</p>
    `, "practice");
  }

  function scoreSession(session) {
    const by = {};
    Object.keys(DOMAINS).forEach((d) => { by[d] = { right: 0, scored: 0 }; });
    let right = 0;
    let scored = 0;
    const detail = session.items.map((item) => {
      const question = byId.questions.get(item.qid);
      const choice = session.answers[item.qid];
      const ok = choice === question.answer;
      if (!item.pretest) {
        scored += 1;
        if (ok) right += 1;
        if (by[item.domain]) {
          by[item.domain].scored += 1;
          if (ok) by[item.domain].right += 1;
        }
      }
      return { qid: item.qid, choice, ok, pretest: !!item.pretest, domain: item.domain };
    });
    return { right, scored, pct: scored ? right / scored : 0, by, detail };
  }

  function applySessionToMemory(session) {
    session.items.forEach((item) => {
      const question = byId.questions.get(item.qid);
      const choice = session.answers[item.qid];
      const ok = choice === question.answer;
      recordGraded(state.questions, item.qid, ok ? 4 : 0);
    });
    if (session.lessonId) {
      const result = scoreSession(session);
      const prev = state.lessons[session.lessonId] || {};
      state.lessons[session.lessonId] = Object.assign(prev, {
        attempts: (prev.attempts || 0) + 1,
        lastScore: result.right,
        lastTotal: result.scored,
        bestScore: Math.max(prev.bestScore || 0, result.right),
        lastQuizAt: new Date().toISOString(),
        readAt: prev.readAt || new Date().toISOString()
      });
    }
    Store.markActive(state);
  }

  function viewPracticeResult(session) {
    const result = scoreSession(session);
    const rows = session.items.map((item, index) => {
      const question = byId.questions.get(item.qid);
      const choice = session.answers[item.qid];
      const ok = choice === question.answer;
      return `<details class="card" ${ok ? "" : "open"}>
        <summary><strong>${ok ? "Correct" : "Review"} · ${index + 1}.</strong> ${escapeHtml(question.stem.slice(0, 110))}${question.stem.length > 110 ? "…" : ""}</summary>
        ${question.vignette ? `<p>${escapeHtml(question.vignette)}</p>` : ""}
        <p>${escapeHtml(question.stem)}</p>
        ${question.choices.map((text, i) => `<p><strong>${LETTERS[i]}.</strong> ${escapeHtml(text)} ${i === question.answer ? "← best answer" : choice === i ? "← your answer" : ""}<br><span class="muted">${escapeHtml(question.why[i])}</span></p>`).join("")}
      </details>`;
    }).join("");
    return shell("Quiz results", `
      <h1 class="page-title">${result.right} of ${result.scored}</h1>
      <p class="lede">${Math.round(result.pct * 100)}% correct. Explanations are open for anything you missed.</p>
      ${session.lessonId ? `<button class="secondary" data-action="go" data-href="#/lesson/${session.lessonId}">Reread the lesson</button>` : ""}
      <button class="primary" data-action="go" data-href="#/today">Back to today</button>
      ${rows}
    `, "learn");
  }

  function viewExamResult(session) {
    const result = session.result || scoreSession(session);
    const bars = Object.keys(DOMAINS).map((domain) => {
      const stat = result.by[domain];
      const pct = stat.scored ? Math.round((stat.right / stat.scored) * 100) : 0;
      return `<div class="bar-row"><div class="label"><span>${escapeHtml(DOMAINS[domain].short)}</span><span>${stat.right}/${stat.scored} · ${pct}%</span></div>
        <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div></div>`;
    }).join("");
    const note = result.pct >= STUDY_TARGET
      ? "This sitting is at or above a personal study target of 75% of scored items. The real exam reports a scaled score. 500 of 200–800 is passing. Keep drilling domains under 75%."
      : "This sitting is under a personal study target of 75% of scored items. That target is for planning only. Use the domain bars the way an official score report works: put time where the percent is lowest.";
    return shell("Exam results", `
      <h1 class="page-title">${result.right} / ${result.scored} scored</h1>
      <p class="lede">${Math.round(result.pct * 100)}% of scored items. Unscored tryout items are not in this number.</p>
      <article class="card">${bars}<p>${note}</p></article>
      <button class="secondary" data-action="go" data-href="#/review">Review missed items</button>
      <button class="primary" data-action="clear-exam">Done</button>
    `, "practice");
  }

  function viewPracticeHome() {
    const counts = groupByDomain(data.questions);
    const due = dueQuestions().length;
    const options = [`<option value="all">All questions (${data.questions.length})</option>`]
      .concat(Object.keys(DOMAINS).map((d) => `<option value="${d}">${escapeHtml(DOMAINS[d].short)} (${counts[d].length})</option>`))
      .join("");
    return shell("Practice", `
      <h1 class="page-title">Practice</h1>
      <p class="lede">The bank is original items in the ADC style: one best answer, often a short case.</p>
      <article class="card">
        <h2>Question set</h2>
        <label class="field">Domain<select id="practice-domain">${options}</select></label>
        <label class="field">How many<select id="practice-count">
          <option>10</option><option>20</option><option selected>25</option><option>50</option>
        </select></label>
        <div class="seg" role="group" aria-label="Mode">
          <button id="mode-tutor" data-action="set-mode" data-mode="tutor" aria-pressed="true">Tutor</button>
          <button id="mode-test" data-action="set-mode" data-mode="test" aria-pressed="false">Test</button>
        </div>
        <p class="small muted" id="mode-help">Tutor mode explains each item right away. Test mode waits until the end.</p>
        <button class="primary" data-action="start-practice">Start set</button>
      </article>
      <article class="card">
        <h2>Full exam</h2>
        <p>150 items, 3 hours, blueprint weights, 25 unscored tryout items.</p>
        <button class="secondary" data-action="go" data-href="#/exam/intro">Open exam mode</button>
      </article>
      <article class="card">
        <h2>Missed questions</h2>
        <p>${due ? `${due} due for spaced review.` : "Nothing is due. Miss a question and it will come back."}</p>
        <button class="secondary" data-action="go" data-href="#/review">Review</button>
      </article>
    `, "practice");
  }

  let practiceMode = "tutor";

  function viewReview() {
    const queue = dueQuestions();
    if (!state.review || state.review.done) {
      const item = queue[0];
      if (!item) {
        return shell("Review", `
          <h1 class="page-title">Nothing due</h1>
          <p class="lede">When you miss an item, it returns later: about 10 minutes, then a day, then longer if you keep getting it right.</p>
          <button class="primary" data-action="go" data-href="#/practice">Practice new items</button>
        `, "practice");
      }
      state.review = { qid: item.id, revealed: false, seen: 0 };
    }
    const question = byId.questions.get(state.review.qid);
    if (!question) {
      state.review = null;
      return viewReview();
    }
    const revealed = state.review.revealed;
    const choices = question.choices.map((choice, index) => `
      <button class="choice ${revealed && index === question.answer ? "correct" : ""}" data-action="review-choose" data-index="${index}" ${revealed ? "disabled" : ""}>
        <span class="letter">${LETTERS[index]}</span>${escapeHtml(choice)}
      </button>
      ${revealed ? `<p class="why">${escapeHtml(question.why[index])}</p>` : ""}`).join("");
    const grades = revealed ? `
      <p><strong>How well did you know it?</strong> Be honest. Again brings it back soon.</p>
      <div class="action-row">
        <button class="secondary inline" data-action="review-grade" data-quality="0">Again</button>
        <button class="secondary inline" data-action="review-grade" data-quality="3">Hard</button>
        <button class="secondary inline" data-action="review-grade" data-quality="4">Good</button>
        <button class="secondary inline" data-action="review-grade" data-quality="5">Easy</button>
      </div>` : "";
    return shell("Review", `
      <h1 class="page-title">Review</h1>
      <p class="lede">${queue.length} due, including this one.</p>
      ${domainKicker(question.domain, taskLabel(question.task))}
      ${question.vignette ? `<div class="card"><p>${escapeHtml(question.vignette)}</p></div>` : ""}
      <p style="font-size:1.3rem">${escapeHtml(question.stem)}</p>
      ${choices}
      ${grades}
    `, "practice");
  }

  function viewCards() {
    const deck = route.params.get("deck") || "";
    const decks = [];
    const seen = new Set();
    data.cards.forEach((card) => {
      if (!seen.has(card.deck)) {
        seen.add(card.deck);
        decks.push(card.deck);
      }
    });
    if (!deck) {
      const links = decks.map((name) => {
        const cards = data.cards.filter((card) => card.deck === name);
        const due = cards.filter((card) => !state.cards[card.id] || isDue(state.cards[card.id])).length;
        return `<button class="lesson-link" data-action="go" data-href="#/cards?deck=${encodeURIComponent(name)}"><strong>${escapeHtml(name)}</strong><div class="muted small">${cards.length} cards · ${due} new or due</div></button>`;
      }).join("");
      return shell("Flashcards", `
        <h1 class="page-title">Flashcards</h1>
        <p class="lede">Key terms, drug classes, and rules. Tap a deck. Say the answer before you flip.</p>
        <div class="lesson-list">${links}</div>
      `, "cards");
    }
    const pool = data.cards.filter((card) => card.deck === deck);
    if (!state.cardSession || state.cardSession.deck !== deck) {
      const due = pool.filter((card) => !state.cards[card.id] || isDue(state.cards[card.id]));
      const queue = (due.length ? due : pool).slice(0, 20).map((card) => card.id);
      state.cardSession = { deck, queue, index: 0, flipped: false };
    }
    const session = state.cardSession;
    if (session.index >= session.queue.length) {
      return shell("Flashcards", `
        <h1 class="page-title">${escapeHtml(deck)}</h1>
        <p>You finished this pass.</p>
        <button class="primary" data-action="restart-cards">Study this deck again</button>
        <button class="secondary" data-action="go" data-href="#/cards">All decks</button>
      `, "cards");
    }
    const card = byId.cards.get(session.queue[session.index]);
    return shell("Flashcards", `
      <p class="kicker">${escapeHtml(deck)} · ${session.index + 1} of ${session.queue.length}</p>
      <button class="card flash" data-action="flip-card" aria-label="Flip card">
        <span>${escapeHtml(session.flipped ? card.back : card.front)}</span>
      </button>
      <p class="small muted center-note">${session.flipped ? "Grade it, then the next card." : "Tap the card to flip."}</p>
      ${session.flipped ? `<div class="action-row">
        <button class="secondary inline" data-action="grade-card" data-quality="0">Again</button>
        <button class="secondary inline" data-action="grade-card" data-quality="4">Good</button>
        <button class="secondary inline" data-action="grade-card" data-quality="5">Easy</button>
      </div>` : ""}
    `, "cards");
  }

  function viewProgress() {
    const mastery = masteryByDomain();
    const bars = Object.keys(DOMAINS).map((domain) => {
      const stat = mastery[domain];
      const pct = stat.pct == null ? 0 : Math.round(stat.pct * 100);
      return `<div class="bar-row"><div class="label"><span>${escapeHtml(DOMAINS[domain].short)} · exam ${DOMAINS[domain].weight}</span><span>${stat.seen ? `${pct}% of ${stat.seen} seen` : "no items yet"}</span></div>
        <div class="progress-track"><div class="progress-fill" style="width:${stat.pct == null ? 0 : pct}%"></div></div></div>`;
    }).join("");
    const weak = weakTasks();
    const weakList = weak.length ? `<ul>${weak.slice(0, 6).map((item) => `<li><strong>${escapeHtml(taskLabel(item.task))}</strong> · ${Math.round((item.right / item.seen) * 100)}% on ${item.seen} items</li>`).join("")}</ul>` : `<p>Weak spots show up after you have tried at least a few items in a task. Keep going.</p>`;
    const exams = state.exams.slice().reverse().slice(0, 5).map((exam) => {
      const when = new Date(exam.finishedAt).toLocaleDateString();
      return `<li>${when}: ${exam.result.right}/${exam.result.scored} scored (${Math.round(exam.result.pct * 100)}%)</li>`;
    }).join("");
    const quizzed = lessonOrder().filter((lesson) => lessonDone(lesson.id)).length;
    return shell("Progress", `
      <h1 class="page-title">Progress</h1>
      <div class="stat-row">
        <div class="stat"><b>${state.streak.count}</b><span>day streak · best ${state.streak.best}</span></div>
        <div class="stat"><b>${quizzed}</b><span>lessons quizzed</span></div>
        <div class="stat"><b>${state.exams.length}</b><span>full exams</span></div>
      </div>
      <article class="card"><h2>Scores by domain</h2><p class="small muted">Based on the last answer for each item you have seen. The real score report uses percent correct in each domain. Do not average those four percents to guess a total. The domains have different weights.</p>${bars}</article>
      <article class="card"><h2>Put time here</h2>${weakList}</article>
      ${exams ? `<article class="card"><h2>Recent exams</h2><ul>${exams}</ul></article>` : ""}
      <article class="card">
        <h2>Move progress to another device</h2>
        <p>Progress stays in this browser. Export a file, then import it on your phone or laptop. There is no account.</p>
        <button class="secondary" data-action="export">Export progress</button>
        <label class="field">Import file<input id="import-file" type="file" accept="application/json"></label>
        <div class="action-row">
          <button class="secondary inline" data-action="import" data-mode="merge">Merge</button>
          <button class="secondary inline" data-action="import" data-mode="replace">Replace</button>
        </div>
      </article>
      <p><button class="text-btn" data-action="go" data-href="#/resources">Sources and links</button> · <button class="text-btn" data-action="go" data-href="#/settings">Settings</button></p>
    `, "progress");
  }

  function viewResources() {
    const blocks = data.resources.map((group) => `
      <section>
        <h2>${escapeHtml(group.group)}</h2>
        <div class="lesson-list">${group.items.map((item) => `
          <a class="resource-link" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">
            <strong>${escapeHtml(item.label)}</strong>
            <div class="muted small">${escapeHtml(item.note)}</div>
          </a>`).join("")}
        </div>
      </section>`).join("");
    return shell("Resources", `
      <h1 class="page-title">Resources</h1>
      <p class="lede">Free, public sources. Read these alongside the lessons. Do not rely on a paid prep company's questions.</p>
      ${blocks}
    `, "progress");
  }

  function viewSettings() {
    return shell("Settings", `
      <h1 class="page-title">Settings</h1>
      <label class="field">What should we call you?<input id="learner-name" value="${escapeHtml(state.name || "")}" maxlength="40"></label>
      <button class="secondary" data-action="save-name">Save name</button>
      <h2>Text size</h2>
      <div class="seg">
        ${[1, 1.15, 1.3].map((scale) => `<button data-action="set-scale" data-scale="${scale}" aria-pressed="${Number(state.textScale) === scale}">${scale === 1 ? "Large" : scale === 1.15 ? "Larger" : "Largest"}</button>`).join("")}
      </div>
      <h2>Color</h2>
      <div class="seg">
        ${["system", "light", "dark"].map((theme) => `<button data-action="set-theme" data-theme="${theme}" aria-pressed="${state.theme === theme}">${theme[0].toUpperCase() + theme.slice(1)}</button>`).join("")}
      </div>
      <article class="card">
        <h2>Start over</h2>
        <p>This deletes lessons, scores, reviews, and exams stored in this browser.</p>
        <label class="field">Type reset to confirm<input id="reset-confirm" autocomplete="off"></label>
        <button class="secondary" data-action="reset">Erase progress on this device</button>
      </article>
      <article class="card">
        <h2>About this app</h2>
        <p>Built for a registered LCDC intern preparing for the Texas licensing exam. That exam is the IC&amp;RC Alcohol and Drug Counselor (ADC) exam. Lessons are original writing. They are grounded in TAP 21 and in public exam and clinical sources linked under Resources.</p>
        <p>This is study help, not legal advice, not clinical supervision, and not an official practice form. Rules and fees change. Confirm current Texas rules and TCBAP instructions before you test.</p>
      </article>
    `, "progress");
  }

  function render() {
    applyChrome();
    route = parseHash();
    const scrollKey = [
      location.hash,
      state.examDraft?.index ?? "",
      state.practiceDraft?.index ?? "",
      state.review?.qid ?? "",
      state.cardSession?.index ?? ""
    ].join(":");
    const preserveScroll = scrollKey === window.__paintKey;
    const scrollY = preserveScroll ? window.scrollY : 0;
    if (route.params && route.name === "practice" && route.params.get("domain")) {
      /* filled after render */
    }
    let html = "";
    if (loadError) {
      html = shell("LCDC Study", `<h1 class="page-title">Study materials did not load</h1><p>${escapeHtml(loadError)}</p>`, "today");
    } else if (route.name === "learn") html = viewLearn();
    else if (route.name === "lesson") html = viewLesson(route.parts[1]);
    else if (route.name === "quiz") html = viewSession("quiz");
    else if (route.name === "practice") html = route.parts[1] === "run" ? viewSession("practice") : viewPracticeHome();
    else if (route.name === "exam") html = route.parts[1] === "intro" || !state.examDraft ? viewExamIntro() : viewSession("exam");
    else if (route.name === "review") html = viewReview();
    else if (route.name === "cards") html = viewCards();
    else if (route.name === "progress") html = viewProgress();
    else if (route.name === "resources") html = viewResources();
    else if (route.name === "settings") html = viewSettings();
    else html = viewToday();
    const app = document.getElementById("app");
    app.innerHTML = html;
    app.setAttribute("aria-busy", "false");
    window.scrollTo(0, scrollY);
    window.__paintKey = scrollKey;
    const preset = route.params.get("domain");
    const select = document.getElementById("practice-domain");
    if (select && preset) select.value = preset;
    const modeTutor = document.getElementById("mode-tutor");
    if (modeTutor) {
      modeTutor.setAttribute("aria-pressed", practiceMode === "tutor");
      document.getElementById("mode-test").setAttribute("aria-pressed", practiceMode === "test");
    }
    ensureExamTimer();
    const main = document.getElementById("main");
    if (main) main.focus({ preventScroll: true });
  }

  function startQuiz(lessonId) {
    const items = questionsForLesson(lessonId).map((q) => ({ qid: q.id, domain: q.domain, pretest: false }));
    if (!items.length) {
      alert("This lesson has no quiz yet.");
      return;
    }
    const rec = state.lessons[lessonId] || {};
    rec.readAt = rec.readAt || new Date().toISOString();
    state.lessons[lessonId] = rec;
    state.practiceDraft = {
      kind: "quiz",
      lessonId,
      mode: "tutor",
      items,
      index: 0,
      answers: {},
      locked: false,
      flagged: {},
      submitted: false,
      id: `quiz-${lessonId}-${Date.now()}`
    };
    save();
    go(`#/quiz/${lessonId}`);
  }

  function startPractice() {
    const domain = document.getElementById("practice-domain")?.value || "all";
    const count = Number(document.getElementById("practice-count")?.value || 25);
    const items = buildPracticeItems(domain, count);
    state.practiceDraft = {
      kind: "practice",
      lessonId: null,
      mode: practiceMode,
      items,
      index: 0,
      answers: {},
      locked: false,
      flagged: {},
      submitted: false,
      id: `practice-${Date.now()}`
    };
    save();
    go("#/practice/run");
  }

  function startExam() {
    const items = buildExamItems();
    const now = Date.now();
    state.examDraft = {
      kind: "exam",
      lessonId: null,
      mode: "test",
      items,
      index: 0,
      answers: {},
      locked: false,
      flagged: {},
      submitted: false,
      startedAt: now,
      endsAt: now + 3 * 60 * 60 * 1000,
      paused: false,
      pausedRemaining: null,
      id: `exam-${now}`
    };
    save();
    go("#/exam");
  }

  function currentDraft() {
    if (route.name === "exam") return state.examDraft;
    return state.practiceDraft;
  }

  function submitExam(auto) {
    const session = state.examDraft;
    if (!session || session.submitted) return;
    const unanswered = session.items.filter((item) => session.answers[item.qid] == null).length;
    if (!auto && unanswered && !confirm(`${unanswered} items have no answer. Submit anyway? Blank items are wrong. There is no penalty beyond that, so guessing is better on the real exam.`)) {
      return;
    }
    session.submitted = true;
    session.finishedAt = new Date().toISOString();
    session.result = scoreSession(session);
    applySessionToMemory(session);
    state.exams.push({
      id: session.id,
      finishedAt: session.finishedAt,
      result: session.result
    });
    save();
    stopTimer();
    render();
  }

  function finishPractice() {
    const session = state.practiceDraft;
    if (!session || session.submitted) return;
    session.submitted = true;
    session.finishedAt = new Date().toISOString();
    session.result = scoreSession(session);
    applySessionToMemory(session);
    save();
    render();
  }

  function onClick(event) {
    const el = event.target.closest("[data-action]");
    if (!el || !document.getElementById("app").contains(el)) return;
    const action = el.dataset.action;
    if (action === "go") {
      go(el.dataset.href);
      return;
    }
    if (action === "cycle-theme") {
      const darkNow = document.documentElement.dataset.theme === "dark";
      state.theme = darkNow ? "light" : "dark";
      save();
      render();
      return;
    }
    if (action === "cycle-scale") {
      const scales = [1, 1.15, 1.3];
      const idx = scales.indexOf(Number(state.textScale));
      state.textScale = scales[(idx + 1) % scales.length];
      save();
      render();
      return;
    }
    if (action === "set-theme") {
      state.theme = el.dataset.theme;
      save();
      render();
      return;
    }
    if (action === "set-scale") {
      state.textScale = Number(el.dataset.scale);
      save();
      render();
      return;
    }
    if (action === "dismiss-install") {
      state.installHintDismissed = true;
      save();
      render();
      return;
    }
    if (action === "start-quiz") {
      startQuiz(el.dataset.id);
      return;
    }
    if (action === "set-mode") {
      practiceMode = el.dataset.mode;
      render();
      return;
    }
    if (action === "start-practice") {
      startPractice();
      return;
    }
    if (action === "start-exam") {
      startExam();
      return;
    }
    if (action === "choose") {
      const session = currentDraft();
      if (!session || session.locked) return;
      const item = session.items[session.index];
      session.answers[item.qid] = Number(el.dataset.index);
      save();
      render();
      return;
    }
    if (action === "session-check") {
      const session = state.practiceDraft;
      if (!session) return;
      const item = session.items[session.index];
      if (session.answers[item.qid] == null) return;
      session.locked = true;
      save();
      render();
      return;
    }
    if (action === "session-next") {
      const session = state.practiceDraft;
      if (!session) return;
      if (session.mode === "test") {
        /* selection already stored */
      }
      if (session.index >= session.items.length - 1) {
        finishPractice();
        return;
      }
      session.index += 1;
      session.locked = false;
      save();
      render();
      return;
    }
    if (action === "exam-next" || action === "exam-prev" || action === "exam-goto") {
      const session = state.examDraft;
      if (!session) return;
      if (action === "exam-next") session.index = Math.min(session.items.length - 1, session.index + 1);
      if (action === "exam-prev") session.index = Math.max(0, session.index - 1);
      if (action === "exam-goto") session.index = Number(el.dataset.index);
      save();
      render();
      return;
    }
    if (action === "exam-flag") {
      const session = state.examDraft;
      const id = session.items[session.index].qid;
      session.flagged[id] = !session.flagged[id];
      save();
      render();
      return;
    }
    if (action === "exam-pause") {
      const session = state.examDraft;
      if (session.paused) {
        session.endsAt = Date.now() + session.pausedRemaining;
        session.paused = false;
      } else {
        session.pausedRemaining = Math.max(0, session.endsAt - Date.now());
        session.paused = true;
      }
      save();
      render();
      return;
    }
    if (action === "exam-submit-ask") {
      submitExam(false);
      return;
    }
    if (action === "clear-exam") {
      state.examDraft = null;
      save();
      go("#/today");
      return;
    }
    if (action === "review-choose") {
      if (!state.review) return;
      state.review.choice = Number(el.dataset.index);
      state.review.revealed = true;
      render();
      return;
    }
    if (action === "review-grade") {
      const review = state.review;
      if (!review) return;
      recordGraded(state.questions, review.qid, Number(el.dataset.quality));
      Store.markActive(state);
      const rest = dueQuestions().filter((q) => q.id !== review.qid);
      state.review = rest.length ? { qid: rest[0].id, revealed: false } : { done: true };
      save();
      render();
      return;
    }
    if (action === "flip-card") {
      if (state.cardSession) state.cardSession.flipped = !state.cardSession.flipped;
      render();
      return;
    }
    if (action === "grade-card") {
      const session = state.cardSession;
      const id = session.queue[session.index];
      recordGraded(state.cards, id, Number(el.dataset.quality));
      if ((state.cards[id].lapses || 0) && Number(el.dataset.quality) < 3) {
        /* keep going */
      }
      session.index += 1;
      session.flipped = false;
      Store.markActive(state);
      save();
      render();
      return;
    }
    if (action === "restart-cards") {
      state.cardSession = null;
      save();
      render();
      return;
    }
    if (action === "export") {
      const blob = new Blob([JSON.stringify(Store.exportPayload(state), null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const stamp = Store.todayKey();
      a.href = url;
      a.download = `lcdc-study-progress-${stamp}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      return;
    }
    if (action === "import") {
      const file = document.getElementById("import-file")?.files?.[0];
      if (!file) {
        alert("Choose a progress file first.");
        return;
      }
      const mode = el.dataset.mode;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const payload = JSON.parse(String(reader.result));
          if (!payload || payload.kind !== "lcdc-study-backup" || !payload.state) {
            alert("That file is not an LCDC Study progress export.");
            return;
          }
          state = mode === "replace" ? Object.assign(Store.blank(), payload.state) : Store.mergeState(state, payload.state);
          save();
          alert(mode === "replace" ? "Progress replaced on this device." : "Progress merged.");
          render();
        } catch (err) {
          alert("Could not read that file.");
        }
      };
      reader.readAsText(file);
      return;
    }
    if (action === "save-name") {
      state.name = document.getElementById("learner-name").value.trim() || "Jim";
      save();
      render();
      return;
    }
    if (action === "reset") {
      const typed = document.getElementById("reset-confirm")?.value.trim().toLowerCase();
      if (typed !== "reset") {
        alert('Type the word reset in the box first.');
        return;
      }
      state = Store.blank();
      save();
      go("#/today");
    }
  }

  async function loadData() {
    const files = ["catalog.json", "lessons.json", "questions.json", "flashcards.json", "resources.json"];
    const parts = await Promise.all(files.map(async (file) => {
      const response = await fetch(`data/${file}`);
      if (!response.ok) throw new Error(`${file} (${response.status})`);
      return response.json();
    }));
    const [catalog, lessons, questions, cards, resources] = parts;
    data = {
      lessons,
      questions,
      cards,
      resources,
      tasks: catalog.tasks || {}
    };
    lessons.forEach((lesson) => byId.lessons.set(lesson.id, lesson));
    questions.forEach((q) => byId.questions.set(q.id, q));
    cards.forEach((card) => byId.cards.set(card.id, card));
  }

  function registerSW() {
    if (!("serviceWorker" in navigator)) return;
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    });
  }

  document.getElementById("app").addEventListener("click", onClick);
  window.addEventListener("hashchange", render);
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (state.theme === "system") applyChrome();
  });

  window.addEventListener("keydown", (event) => {
    if (event.target && event.target.matches && event.target.matches("input, textarea, select")) return;
    const number = Number(event.key);
    if (number >= 1 && number <= 4) {
      const button = document.querySelector(`.choice[data-index="${number - 1}"]:not(:disabled)`);
      if (button) button.click();
    }
  });

  loadData().then(() => {
    if (!location.hash) location.hash = "#/today";
    render();
    registerSW();
  }).catch((err) => {
    loadError = `Could not load study data (${err.message}). Use a local web server or the GitHub Pages site. Opening the HTML file directly blocks the lessons.`;
    render();
  });
})();
