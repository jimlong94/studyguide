/* Simplified SM-2 scheduling for missed questions and flashcards. */
(function (root) {
  function startOfDay(ts) {
    const d = new Date(ts);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }

  function freshCard() {
    return {
      ease: 2.5,
      interval: 0,
      reps: 0,
      due: Date.now(),
      lapses: 0,
      correct: 0,
      incorrect: 0,
      lastResult: null,
      lastAt: null
    };
  }

  /**
   * quality: 0 again, 3 hard, 4 good, 5 easy
   * Mutates and returns the card record.
   */
  function schedule(card, quality) {
    const now = Date.now();
    card.lastAt = now;
    if (quality < 3) {
      card.reps = 0;
      card.interval = 0;
      card.ease = Math.max(1.3, (card.ease || 2.5) - 0.2);
      card.lapses = (card.lapses || 0) + 1;
      card.due = now + 10 * 60 * 1000;
      card.lastResult = "wrong";
      card.incorrect = (card.incorrect || 0) + 1;
      return card;
    }
    card.correct = (card.correct || 0) + 1;
    card.lastResult = "right";
    let interval;
    if (!card.reps) interval = 1;
    else if (card.reps === 1) interval = 3;
    else interval = Math.round((card.interval || 1) * (card.ease || 2.5));
    if (quality === 3) interval = Math.max(1, Math.round(interval * 0.75));
    if (quality === 5) interval = Math.round(interval * 1.3);
    const q = quality;
    card.ease = Math.max(
      1.3,
      (card.ease || 2.5) + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))
    );
    card.reps = (card.reps || 0) + 1;
    card.interval = interval;
    const due = startOfDay(now) + interval * 86400000;
    card.due = due;
    return card;
  }

  function isDue(card, now) {
    if (!card) return false;
    return (card.due || 0) <= (now || Date.now());
  }

  root.SRS = { freshCard, schedule, isDue, startOfDay };
})(window);
