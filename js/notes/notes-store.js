// ============================================================
// 相場ノート：データの整形（2026-12 追加。DOM・通信なしの純粋関数）
// ============================================================

// major / minor が未設定の旧データへの後方互換用ラベル（学びの棚の groupChaptersForNav と同じ扱い）
const FALLBACK_MAJOR = "分類未設定";
const FALLBACK_MINOR = "（中分類なし）";

export const majorOf = (entry) => entry.major || FALLBACK_MAJOR;
export const minorOf = (entry) => entry.minor || FALLBACK_MINOR;

/**
 * ノート配列を「大分類 → 中分類 → ノート[]」のネストした Map に組み替える。
 * 配列内の位置に関わらず正しくグルーピングされるよう、「初めて登場した順」を保持する。
 */
export function groupEntries(entries) {
  const majors = new Map();
  for (const entry of entries) {
    const major = majorOf(entry);
    const minor = minorOf(entry);
    if (!majors.has(major)) majors.set(major, new Map());
    const minors = majors.get(major);
    if (!minors.has(minor)) minors.set(minor, []);
    minors.get(minor).push(entry);
  }
  return majors;
}

/** 目次に表示される順（大→中→小）に並べた一次元配列。前へ／次へ の移動順に使う。 */
export function flattenGroups(majors) {
  return [...majors.values()].flatMap((minors) => [...minors.values()].flat());
}

/** 同じ id があれば置き換え、無ければ末尾に追加した新しい配列を返す（元の配列は変更しない）。 */
export function upsertEntry(entries, entry) {
  const index = entries.findIndex((e) => e.id === entry.id);
  if (index === -1) return [...entries, entry];
  return entries.map((e, i) => (i === index ? entry : e));
}
