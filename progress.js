// Compare recent windows rather than keeping a second copy of the session.
export function fingerprint(value) {
  const normalized = value.slice(-12000).normalize("NFKC").replace(/\s+/gu, " ").trim();
  if (normalized.length < 96) return normalized;
  const grams = new Set();
  for (let i = 0; i <= normalized.length - 16; i++) {
    grams.add(normalized.slice(i, i + 16));
  }
  return grams;
}

export function similar(left, right) {
  if (typeof left === "string" || typeof right === "string") return left === right;
  let common = 0;
  for (const gram of left) if (right.has(gram)) common++;
  return common / Math.max(left.size, right.size) >= 0.88;
}

export function limitFrom(value) {
  if (value == null || value === "") return Infinity;
  const number = Number(value);
  return /^\d+$/.test(value) && Number.isSafeInteger(number) ? number : 0;
}

export function createChain(limit) {
  const recent = [];
  let count = 0;
  let correcting = false;
  return function next(kind, value) {
    if (count >= limit) return "limit";
    const sample = fingerprint(value);
    const repeated = recent.some(item => item.kind === kind && similar(item.sample, sample));
    if (repeated && correcting) return "pause";
    correcting = repeated;
    recent.push({ kind, sample });
    if (recent.length > 3) recent.shift();
    count++;
    return repeated ? "correct" : kind;
  };
}
