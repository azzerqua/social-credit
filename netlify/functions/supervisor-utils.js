const MIN_SCORE = 500;
const MAX_SCORE = 1500;

function parseHistory(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function clampScore(score) {
  if (score < MIN_SCORE) return MIN_SCORE;
  if (score > MAX_SCORE) return MAX_SCORE;
  return score;
}

module.exports = {
  MIN_SCORE,
  MAX_SCORE,
  parseHistory,
  clampScore
};
