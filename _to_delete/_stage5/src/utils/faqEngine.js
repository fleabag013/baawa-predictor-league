/**
 * Answers for the assistant. Rewritten for the Premier League season — the
 * World Cup version answered about bonus picks, group stages and a Wooden
 * Spoon, none of which exist now.
 *
 * Every number here must match the database. If you change scoring, change it
 * in recalculate_scores() and here, and nowhere else.
 */

const FAQS = [
  {
    id: 'scoring',
    chip: 'How does scoring work?',
    keys: ['scor', 'point', 'how many', 'worth'],
    answer:
      'Correct outcome — win, draw or loss — is 3 points. Getting the exact scoreline is 5. ' +
      'Anything else is 0.\n\nSo predicting 2–1 when it finishes 3–1 gets you 3. Predicting ' +
      '2–1 when it finishes 2–1 gets you 5.',
    next: ['What is a Joker?', 'What is a Wildcard?'],
  },
  {
    id: 'joker',
    chip: 'What is a Joker?',
    keys: ['joker', 'double', '⚡'],
    answer:
      'One joker per gameweek. It doubles that match: 6 points for a correct outcome, 10 for ' +
      'an exact score.\n\nA wrong pick is still 0 — doubling nothing is nothing. Put it on the ' +
      'match you are most sure about.',
    next: ['What is a Wildcard?', 'When do picks lock?'],
  },
  {
    id: 'wildcard',
    chip: 'What is a Wildcard?',
    keys: ['wildcard', 'shield', 'insur', '🛡'],
    answer:
      'One wildcard per gameweek, and it is insurance. If the pick you put it on turns out ' +
      'WRONG, it scores 2 instead of 0.\n\nIf you get that match right, the wildcard does ' +
      'nothing at all — so playing it on a banker is wasted. Put it on your least confident pick.\n\n' +
      'It cannot go on the same match as your joker.',
    next: ['How does scoring work?', 'What are the prizes?'],
  },
  {
    id: 'lock',
    chip: 'When do picks lock?',
    keys: ['lock', 'deadline', 'late', 'kick', 'time', 'when do'],
    answer:
      'Everything about a match freezes 60 minutes before kick-off — your score prediction and ' +
      'your chips.\n\nAt that same moment everyone’s picks for that match become public and get ' +
      'posted to the Sideline. Nothing can be changed after that, which is what makes showing ' +
      'them fair.',
    next: ['What is a Joker?', 'How do the leagues work?'],
  },
  {
    id: 'leagues',
    chip: 'How do the leagues work?',
    keys: ['league', 'season', 'gameweek', 'break', 'join'],
    answer:
      'The season is split into six short leagues, each running from one break in the calendar ' +
      'to the next. Each has its own pot and its own winner.\n\nThat means there is a fresh start ' +
      'roughly every month, so joining late never locks you out — you just come in at the next one.',
    next: ['What are the prizes?', 'What if we tie?'],
  },
  {
    id: 'prizes',
    chip: 'What are the prizes?',
    keys: ['prize', 'money', 'pot', 'pay out', 'payout', 'win'],
    answer:
      'Out of the total pot: 1st takes 50%, 2nd 25%, 3rd 10%, and 15% is the admin fee.\n\n' +
      'All four are percentages of the whole pot, not of what is left after the admin cut — one ' +
      'number, no confusion.',
    next: ['What if we tie?', 'How do I pay?'],
  },
  {
    id: 'tie',
    chip: 'What if we tie?',
    keys: ['tie', 'tiebreak', 'level', 'same point', 'draw with'],
    answer:
      'Points first. Then most exact scorelines, then most correct outcomes, then most points ' +
      'earned from jokers.\n\nIf two people are still level on all four, they genuinely share the ' +
      'place — and the prizes for the places they occupy get pooled and split evenly.\n\n' +
      'Note a wildcard save scores 2 but the pick was wrong, so it does not count as a correct outcome.',
    next: ['What are the prizes?', 'How does scoring work?'],
  },
  {
    id: 'pay',
    chip: 'How do I pay?',
    keys: ['pay', 'money to', 'upi', 'entry fee', 'paid'],
    answer:
      'Pay the admin directly, then they mark you as paid. Your dashboard shows a ✓ PAID badge ' +
      'once that is done.\n\nOnly paid entries count towards the pot and are eligible for prizes, ' +
      'so sort it before the league starts.',
    next: ['What are the prizes?', 'How do the leagues work?'],
  },
]

const GREETING =
  'Ask me anything about how the league works — scoring, chips, locking, prizes.'

export const STARTER_CHIPS = [
  'How does scoring work?', 'What is a Joker?', 'What is a Wildcard?',
  'When do picks lock?', 'What are the prizes?',
]

export function greeting() {
  return { text: GREETING, chips: STARTER_CHIPS }
}

/** Cheap keyword match — eight topics does not need anything cleverer. */
export function answer(question) {
  const q = (question ?? '').toLowerCase()
  let best = null, bestScore = 0
  for (const f of FAQS) {
    const score = f.keys.reduce((s, k) => s + (q.includes(k) ? k.length : 0), 0)
    if (score > bestScore) { best = f; bestScore = score }
  }
  if (!best) {
    return {
      text: "I'm not sure about that one — try the Rules page, or ask the admin.\n\nHere are the things I do know:",
      chips: STARTER_CHIPS,
    }
  }
  return { text: best.answer, chips: best.next }
}
