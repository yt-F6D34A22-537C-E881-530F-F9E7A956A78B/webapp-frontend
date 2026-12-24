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

// 配列の i 番目を d（-1＝前へ、+1＝後ろへ）だけ動かした新しい配列を返す。範囲外なら元の配列をそのまま返す。
function shifted(items, index, d) {
  const to = index + d;
  if (index < 0 || to < 0 || to >= items.length) return items;
  const copy = [...items];
  [copy[index], copy[to]] = [copy[to], copy[index]];
  return copy;
}

/**
 * 並び替え：大分類・中分類・ノートのいずれか1つを、同じ階層の中で1つ前／後ろへ動かす。
 * 分類は「配列内で初めて登場した順」で決まるため、並び替えは配列の並べ直しで表す
 * （結果は同じ中分類のノートが連続した配列になる）。元の配列は変更しない。
 * @param {object[]} entries
 * @param {{level: "major", major: string} | {level: "minor", major: string, minor: string} | {level: "entry", id: string}} target
 * @param {"up" | "down"} direction
 * @returns {object[]} 並べ替えた新しい配列
 */
export function moveInOrder(entries, target, direction) {
  const d = direction === "up" ? -1 : 1;
  let tree = [...groupEntries(entries)].map(([major, minors]) => ({
    major,
    minors: [...minors].map(([minor, list]) => ({ minor, list })),
  }));

  if (target.level === "major") {
    tree = shifted(tree, tree.findIndex((g) => g.major === target.major), d);
  } else if (target.level === "minor") {
    const group = tree.find((g) => g.major === target.major);
    if (group) group.minors = shifted(group.minors, group.minors.findIndex((m) => m.minor === target.minor), d);
  } else if (target.level === "entry") {
    for (const group of tree) {
      const minor = group.minors.find((m) => m.list.some((e) => e.id === target.id));
      if (minor) minor.list = shifted(minor.list, minor.list.findIndex((e) => e.id === target.id), d);
    }
  }
  return tree.flatMap((g) => g.minors.flatMap((m) => m.list));
}
