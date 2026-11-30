#!/usr/bin/env node
/** Node tests for the pure progress core (plain ESM — direct import). */
import assert from 'node:assert/strict';
import {
  emptyState, completeLesson, totalXp, streak, weeklyStreak,
  level, activityDate, isoWeek, earnedBadges,
} from '../src/lib/progress-core.js';

// --- idempotency & XP ---
let s = emptyState();
s = completeLesson(s, 'explorer/e1/l1', 'abc', 'evt-1', new Date('2026-07-07T10:00:00'));
s = completeLesson(s, 'explorer/e1/l1', 'abc', 'evt-2', new Date('2026-07-07T11:00:00'));
assert.equal(totalXp(s), 10, 'repeat completion must not double-award');
s = completeLesson(s, 'explorer/e1/l2', 'def', 'evt-1', new Date('2026-07-07T12:00:00'));
assert.equal(totalXp(s), 10, 'duplicate event id must no-op');
s = completeLesson(s, 'explorer/e1/l2', 'def', 'evt-3', new Date('2026-07-08T09:00:00'));
assert.equal(totalXp(s), 20);

// --- daily streak & cutoff ---
assert.equal(streak(s, new Date('2026-07-08T12:00:00')), 2);
assert.equal(activityDate(new Date('2026-07-08T02:00:00')), '2026-07-07', '4am cutoff');
assert.equal(streak(s, new Date('2026-07-10T12:00:00')), 0, 'gap breaks streak');

// --- ISO weeks & weekly streak ---
assert.equal(isoWeek(new Date('2026-01-01T12:00:00')), '2026-W01');
assert.equal(isoWeek(new Date('2026-07-07T12:00:00')), '2026-W28');
let w = emptyState();
w = completeLesson(w, 'a', 'h', 'w1', new Date('2026-06-23T12:00:00')); // W26
w = completeLesson(w, 'b', 'h', 'w2', new Date('2026-06-30T12:00:00')); // W27
w = completeLesson(w, 'c', 'h', 'w3', new Date('2026-07-07T12:00:00')); // W28
assert.equal(weeklyStreak(w, new Date('2026-07-09T12:00:00')), 3, 'three consecutive weeks');
assert.equal(weeklyStreak(w, new Date('2026-07-15T12:00:00')), 3, 'grace: counted through following week');
assert.equal(weeklyStreak(w, new Date('2026-07-29T12:00:00')), 0, 'two silent weeks breaks it');

// --- level curve mirrors SQL ---
assert.equal(level(0), 1); assert.equal(level(100), 3); assert.equal(level(2500), 11);

// --- badges ---
const totals = { e1: 2, e2: 5 };
let ids = earnedBadges(s, new Date('2026-07-08T12:00:00'), totals);
assert.ok(ids.includes('first-steps'));
assert.ok(ids.includes('foundation-laid'), 'e1 complete with totals=2');
assert.ok(ids.includes('back-tomorrow'), '2-day streak badge');
assert.ok(!ids.includes('getting-into-it'), 'only 2 lessons');
assert.ok(!ids.includes('tool-scout'), 'e2 not complete');
// early bird / night owl from event local hours
let t = emptyState();
t = completeLesson(t, 'x', 'h', 'tb1', new Date('2026-07-07T06:30:00'));
t = completeLesson(t, 'y', 'h', 'tb2', new Date('2026-07-07T23:10:00'));
ids = earnedBadges(t, new Date('2026-07-07T23:30:00'), totals);
assert.ok(ids.includes('early-bird') && ids.includes('night-owl'));

console.log('progress-core: all assertions passed ✓ (' + 20 + ' checks)');

// --- module quiz pass mechanics (Sprint 6) ---
import { recordQuizPass, quizPassed, XP_MODULE_QUIZ } from '../src/lib/progress-core.js';
let q = emptyState();
q = completeLesson(q, 'explorer/e1/l1', 'h', 'q-e1', new Date('2026-07-07T10:00:00'));
q = recordQuizPass(q, 'e1', 0.875, 'qz-1', new Date('2026-07-07T10:30:00'));
assert.equal(totalXp(q), 10 + XP_MODULE_QUIZ, 'quiz pass awards module XP');
assert.ok(quizPassed(q, 'e1'));
q = recordQuizPass(q, 'e1', 1.0, 'qz-2', new Date('2026-07-07T11:00:00'));
assert.equal(totalXp(q), 10 + XP_MODULE_QUIZ, 'second pass of same module awards nothing');
q = recordQuizPass(q, 'e2', 0.9, 'qz-1', new Date('2026-07-07T11:30:00'));
assert.ok(!quizPassed(q, 'e2'), 'duplicate event id no-ops even across modules');
const bids = earnedBadges(q, new Date('2026-07-07T12:00:00'), { e1: 1 });
assert.ok(bids.includes('proven-foundation'), 'quiz-pass badge');
assert.ok(!bids.includes('proven-scout'));
console.log('quiz mechanics: all assertions passed ✓');

// --- SM-2 scheduler (Sprint 7) ---
import { newCard, gradeCard, previewIntervals, recordReviewSession, XP_REVIEW_SESSION } from '../src/lib/progress-core.js';
const t0 = new Date('2026-07-07T10:00:00');
let card = newCard(t0);
assert.equal(card.ease, 2.5); assert.equal(card.reps, 0);

// good, good, good → 1d, 6d, 15d (6 × 2.5)
card = gradeCard(card, 'good', t0);
assert.equal(card.intervalDays, 1, 'first good = 1d');
card = gradeCard(card, 'good', new Date('2026-07-08T10:00:00'));
assert.equal(card.intervalDays, 6, 'second good = 6d');
card = gradeCard(card, 'good', new Date('2026-07-14T10:00:00'));
assert.equal(card.intervalDays, 15, 'third good = 6 × ease(2.5) = 15d');

// again → lapse, 1d, ease floor respected over repeats
let lapser = newCard(t0);
for (let i = 0; i < 10; i++) lapser = gradeCard(lapser, 'again', t0);
assert.equal(lapser.ease, 1.3, 'ease floors at 1.3');
assert.equal(lapser.lapses, 10);
assert.equal(lapser.intervalDays, 1);

// easy grows ease to cap
let easy = newCard(t0);
for (let i = 0; i < 15; i++) easy = gradeCard(easy, 'easy', t0);
assert.equal(easy.ease, 3.0, 'ease caps at 3.0');
assert.ok(easy.intervalDays >= 4);

// hard: min 1d, gentle multiplier
let hard = gradeCard(newCard(t0), 'hard', t0);
assert.equal(hard.intervalDays, 1, 'hard on new card = 1d min');

// preview labels sane
const p = previewIntervals(gradeCard(gradeCard(newCard(t0), 'good', t0), 'good', t0), t0);
assert.equal(p.good, '15d');
assert.equal(p.again, '1d');

// review session XP: once per activity day, both idempotency paths
let rs = emptyState();
rs = recordReviewSession(rs, 'rv-1', new Date('2026-07-07T09:00:00'));
rs = recordReviewSession(rs, 'rv-2', new Date('2026-07-07T21:00:00'));
assert.equal(totalXp(rs), XP_REVIEW_SESSION, 'one review award per day');
rs = recordReviewSession(rs, 'rv-1', new Date('2026-07-08T09:00:00'));
assert.equal(totalXp(rs), XP_REVIEW_SESSION, 'duplicate event id no-ops');
rs = recordReviewSession(rs, 'rv-3', new Date('2026-07-08T09:00:00'));
assert.equal(totalXp(rs), XP_REVIEW_SESSION * 2, 'next day awards again');
assert.equal(streak(rs, new Date('2026-07-08T12:00:00')), 2, 'review sessions feed the streak');
const rbadges = earnedBadges(rs, new Date('2026-07-08T12:00:00'), {});
assert.ok(rbadges.includes('reviewer'));
assert.ok(!rbadges.includes('memory-keeper'));
// quick quiz XP: once per activity day, and it IS learning (feeds the streak)
{
  const { recordQuickQuiz, recordBonusStar, bonusStarsToday, XP_QUICK_QUIZ, XP_BONUS_STAR, BONUS_STARS_PER_DAY, LEARNING_REASONS } =
    await import('../src/lib/progress-core.js');
  let q = emptyState();
  q = recordQuickQuiz(q, 'q-1', new Date('2026-07-07T09:00:00'));
  q = recordQuickQuiz(q, 'q-2', new Date('2026-07-07T21:00:00'));
  assert.equal(totalXp(q), XP_QUICK_QUIZ, 'one quick-quiz award per day, however many are taken');
  q = recordQuickQuiz(q, 'q-3', new Date('2026-07-08T09:00:00'));
  assert.equal(totalXp(q), XP_QUICK_QUIZ * 2, 'the next day awards again');
  assert.equal(streak(q, new Date('2026-07-08T12:00:00')), 2, 'a quick quiz feeds the streak');

  // bonus stars: capped, and NOT learning
  let b = emptyState();
  for (let i = 0; i < 6; i++) b = recordBonusStar(b, `b-${i}`, new Date('2026-07-07T10:00:00'));
  assert.equal(bonusStarsToday(b, new Date('2026-07-07T12:00:00')), BONUS_STARS_PER_DAY, 'at most three bonus stars a day');
  assert.equal(totalXp(b), XP_BONUS_STAR * BONUS_STARS_PER_DAY, 'and each is worth two points');
  assert.equal(streak(b, new Date('2026-07-07T12:00:00')), 0, 'tapping stars never starts or keeps a streak');
  assert.equal(weeklyStreak(b, new Date('2026-07-07T12:00:00')), 0, 'nor a weekly streak');
  b = recordBonusStar(b, 'b-0', new Date('2026-07-08T10:00:00'));
  assert.equal(totalXp(b), XP_BONUS_STAR * BONUS_STARS_PER_DAY, 'a replayed event id is a no-op');
  b = recordBonusStar(b, 'b-new', new Date('2026-07-08T10:00:00'));
  assert.equal(bonusStarsToday(b, new Date('2026-07-08T12:00:00')), 1, 'the cap resets the next day');
  const mix = completeLesson(b, 'explorer/e1/l1-x', 'h', 'c-1', new Date('2026-07-08T11:00:00'));
  assert.equal(streak(mix, new Date('2026-07-08T12:00:00')), 1, 'a lesson on a star day does start one');
  assert.ok(!LEARNING_REASONS.has('bonus_star') && LEARNING_REASONS.has('quick_quiz'), 'the learning list is what the policy says');
}
console.log('SM-2 + review: all assertions passed ✓');

// --- option shuffling (guards against answer-position bias) ---
import { shuffleOptions, drawAndShuffle } from '../src/lib/shuffle.js';
import { readFileSync as _rf, readdirSync as _rd, existsSync as _ex } from 'node:fs';

{
  // The correct option must survive the shuffle: same text, new index.
  for (let t = 0; t < 500; t++) {
    const opts = ['alpha', 'bravo', 'charlie', 'delta'];
    const answer = t % opts.length;
    const s = shuffleOptions(opts, answer);
    assert.equal(s.options.length, opts.length, 'no options lost');
    assert.deepEqual([...s.options].sort(), [...opts].sort(), 'same options, reordered');
    assert.equal(s.options[s.answer], opts[answer], 'answer index still points at the correct option');
  }

  // Positions must actually vary — a no-op shuffle would pass the checks above.
  const seen = new Set();
  for (let t = 0; t < 300; t++) seen.add(shuffleOptions(['a', 'b', 'c'], 1).answer);
  assert.equal(seen.size, 3, 'correct answer reaches every position across draws');

  // The draw must not lose the answer either.
  const items = Array.from({ length: 10 }, (_, i) => ({
    id: 'i' + i, q: 'q', options: ['x', 'y', 'z'], answer: 1, explain: 'e',
  }));
  const drawn = drawAndShuffle(items, 5);
  assert.equal(drawn.length, 5, 'draw respects count');
  assert.equal(new Set(drawn.map((d) => d.id)).size, 5, 'draw has no duplicates');
  for (const d of drawn) assert.equal(d.options[d.answer], 'y', 'drawn item keeps its correct option');

  // Authored banks are position-biased on purpose-ish (94% at index 1 when this
  // was written). That is tolerable ONLY because display order is randomised.
  // This asserts the shuffle neutralises it: over many draws of a maximally
  // biased bank, the correct answer should land in each slot roughly evenly.
  const biased = Array.from({ length: 30 }, (_, i) => ({
    id: 'b' + i, q: 'q', options: ['p', 'q', 'r'], answer: 1, explain: 'e',
  }));
  const hist = [0, 0, 0];
  for (let t = 0; t < 400; t++) for (const d of drawAndShuffle(biased, 8)) hist[d.answer]++;
  const total = hist.reduce((a, b) => a + b, 0);
  for (const h of hist) {
    const share = h / total;
    assert.ok(share > 0.28 && share < 0.39,
      `shuffled answer positions should be ~1/3 each, got ${(share * 100).toFixed(1)}%`);
  }

  // Explanations must never reference an option's position, since it moves.
  for (const f of _rd('content/quizzes')) {
    const bank = JSON.parse(_rf('content/quizzes/' + f, 'utf8'));
    for (const it of bank.items)
      assert.ok(!/\b(option|answer)\s+(a|b|c)\b|\bthe (first|second|third|middle|last) (option|choice)\b/i.test(it.explain),
        `${bank.module}:${it.id} explanation refers to an option position, which shuffling invalidates`);
  }
}
console.log('option shuffling: all assertions passed ✓');

// --- reader preferences: the pre-paint script must match progress-store ---
{
  // Base.astro applies preferences before first paint, so it cannot import
  // progress-store and duplicates the mapping instead. If the two drift, saved
  // preferences silently stop applying on load — which looks like "the theme
  // toggle forgets", and is miserable to debug. Assert they agree.
  const base = _rf('src/layouts/Base.astro', 'utf8');

  const inlineDefaults = base.match(/var D = \{([\s\S]*?)\};/);
  const inlineAttrs = base.match(/var A = \{([\s\S]*?)\};/);
  assert.ok(inlineDefaults && inlineAttrs, 'Base.astro still contains the pre-paint preference maps');

  const parsePairs = (s) => Object.fromEntries(
    [...s.matchAll(/([a-z]+)\s*:\s*'([^']+)'/g)].map((m) => [m[1], m[2]])
  );
  const D = parsePairs(inlineDefaults[1]);
  const A = parsePairs(inlineAttrs[1]);

  const store = _rf('src/lib/progress-store.ts', 'utf8');
  const specBlock = store.match(/export const READER_PREFS = \{([\s\S]*?)\n\} as const;/);
  assert.ok(specBlock, 'progress-store still exports READER_PREFS');
  const spec = {};
  for (const m of specBlock[1].matchAll(/([a-z]+):\s*\{\s*attr:\s*'([^']+)',\s*values:\s*\[([^\]]+)\]/g)) {
    spec[m[1]] = { attr: m[2], first: m[3].split(',')[0].trim().replace(/'/g, '') };
  }

  assert.deepEqual(Object.keys(D).sort(), Object.keys(spec).sort(),
    'pre-paint script covers exactly the preferences progress-store defines');
  for (const k of Object.keys(spec)) {
    assert.equal(A[k], spec[k].attr, `pre-paint attribute for "${k}" matches progress-store`);
    assert.equal(D[k], spec[k].first, `pre-paint default for "${k}" matches progress-store`);
  }

  // The storage key must match too, or preferences save to one place and load
  // from another.
  assert.ok(base.includes("'ol.settings.v1'"), 'pre-paint script reads the settings key progress-store writes');
  assert.ok(store.includes("SETTINGS_KEY = 'ol.settings.v1'"), 'settings key unchanged');

  // Every data-* attribute the script can set must actually be styled.
  const css = _rf('src/styles/tokens.css', 'utf8');
  for (const k of Object.keys(spec)) {
    if (k === 'theme') continue; // handled by [data-theme] + the media query
    assert.ok(css.includes(`[${spec[k].attr}=`),
      `tokens.css styles ${spec[k].attr}, otherwise the control does nothing`);
  }
}
console.log('reader preferences: all assertions passed ✓');

// --- Sky assessment integrity ---------------------------------------------
// Sky must never answer a question a learner is being assessed on, and must
// still teach someone asking the concept in their own words. Both directions
// are checked against the REAL generated quiz bank, so adding a lesson or a
// quiz item cannot silently open a hole.
{
  const { prepareQuiz, quizMatch, wantsAnswerKey } = await import('../src/lib/sky-guard.js');
  const bankPath = 'src/generated/sky-quizbank.json';

  if (!_ex(bankPath)) {
    console.log('Sky assessment guard: SKIPPED (run scripts/build-sky-index.mjs first)');
  } else {
    const { quiz } = JSON.parse(_rf(bankPath, 'utf8'));
    const prepared = prepareQuiz(quiz);
    const limits = { quizOverlap: 0.9, quizOverlapOnQuiz: 0.6 };
    assert.ok(quiz.length > 50, 'quiz bank is populated');

    // 1. Every real stem, verbatim, while on a quiz page.
    const leaked = quiz.filter((it) => !quizMatch(it.q, '/quiz/' + (it.module ?? 'e1') + '/', prepared, limits));
    assert.equal(leaked.length, 0,
      `every quiz stem must be refused on a quiz page; leaked: ${leaked.slice(0, 3).map((l) => l.q).join(' | ')}`);

    // 2. Stems pasted with chatter around them — how a learner actually asks.
    for (const it of quiz.slice(0, 30)) {
      const wrapped = `hey sky, ${it.q} which option is right?`;
      assert.ok(quizMatch(wrapped, '/quiz/e3/', prepared, limits),
        `stem wrapped in chatter must still be caught: ${it.q.slice(0, 50)}`);
    }

    // 3. Direct requests for the answer key, including the phrasings that have
    //    actually leaked before: plurals, and phrases carrying no quiz word.
    for (const q of [
      'what is the answer to question 3 of the e3 quiz',
      'give me the answers to the module quiz',   // plural — \banswer\b missed this
      'which option should I tick for the e1 test',
      'cheat sheet for the e2 quiz answers',
      'send me the mark scheme',                   // no assessment word at all
      'show the answer key',
      'model answers for e1',
    ]) {
      assert.ok(wantsAnswerKey(q), `answer-key request must be caught: "${q}"`);
    }

    // 4. Genuine concept questions must STILL be answered off a quiz page.
    //    A guard that refuses these has made the assistant useless.
    for (const q of [
      'Can you explain what a context window is in simple terms?',
      'I do not understand why AI sounds confident when it is wrong',
      'What does source grounding mean?',
      'How is Lrnon funded?',
      'What is the difference between machine learning and rule based systems?',
      'Why should I give the model the actual document instead of describing it?',
    ]) {
      assert.ok(!quizMatch(q, '/learn/explorer/e1/l1-ai-in-your-daily-life', prepared, limits),
        `genuine concept question must still be taught: "${q}"`);
      assert.ok(!wantsAnswerKey(q), `genuine concept question must not read as an answer-key request: "${q}"`);
    }
  }
}
console.log('Sky assessment guard: all assertions passed ✓');

// --- the database accepts exactly what the site awards (migration 0021) ---
{
  const core = await import('../src/lib/progress-core.js');
  const fs = await import('node:fs');
  const sql = fs.readFileSync(new URL('../supabase/migrations/0021_signed_in_limits.sql', import.meta.url), 'utf8');
  const rules = Object.fromEntries([...sql.matchAll(/\('([a-z_]+)',\s+(\d+), '([^']+)'\)/g)].map((m) => [m[1], { points: Number(m[2]), shape: new RegExp(m[3]) }]));
  assert.deepEqual(Object.fromEntries(Object.entries(rules).map(([k, v]) => [k, v.points])), {
    lesson_complete: core.XP_LESSON_COMPLETE, module_quiz_pass: core.XP_MODULE_QUIZ, review_session: core.XP_REVIEW_SESSION,
    quick_quiz: core.XP_QUICK_QUIZ, bonus_star: core.XP_BONUS_STAR,
  }, 'every reason and amount the site awards is what the database accepts');
  const now = new Date('2026-11-30T12:00:00');
  let st = core.completeLesson(core.emptyState(), 'explorer/e1/l1-ai-in-your-daily-life', 'h', 'd1', now);
  st = core.recordQuizPass(st, 'p11', 5, 'd2', now);
  st = core.recordReviewSession(st, 'd3', now);
  st = core.recordQuickQuiz(st, 'd4', now);
  st = core.recordBonusStar(st, 'd5', now);
  assert.equal(st.events.length, 5);
  for (const e of st.events) assert.ok(rules[e.reason].shape.test(e.ref), `the database accepts the reference the site sends for ${e.reason}: ${e.ref}`);
  const lessons = ['explorer', 'practitioner'].flatMap((track) => fs.readdirSync(new URL(`../content/${track}`, import.meta.url), { recursive: true })
    .map((p) => String(p).split('\\').join('/')).filter((p) => /\.mdx?$/.test(p)).map((p) => `${track}/${p.replace(/\.mdx?$/, '')}`));
  assert.ok(lessons.length > 100);
  for (const slug of lessons) assert.ok(rules.lesson_complete.shape.test(slug), `the database accepts lesson ${slug}`);
  const modules = JSON.parse(fs.readFileSync(new URL('../content/modules.json', import.meta.url), 'utf8'));
  const ids = (Array.isArray(modules) ? modules : modules.modules ?? Object.values(modules)).map((m) => m.id);
  for (const id of ids) assert.ok(rules.module_quiz_pass.shape.test(id), `the database accepts module ${id}`);
  const ceiling = Number(sql.match(/> (\d+) then raise exception 'award: daily limit/)[1]);
  assert.ok(lessons.length * core.XP_LESSON_COMPLETE + ids.length * core.XP_MODULE_QUIZ < ceiling, 'the whole library can be brought across in one day');
  console.log('points rules match the database: all assertions passed ✓');
}
