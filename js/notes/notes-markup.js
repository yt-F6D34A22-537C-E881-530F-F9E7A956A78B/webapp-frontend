// ============================================================
// 相場ノート：編集用の簡易記法 ⇔ 構造化ブロック（純粋関数。DOM・通信なし）
// ・エディタの本文欄（textarea）は本記法で書き、保存時に blocks[] へ変換する。
// ・保存形式は blocks[]（notes-render.js の BLOCK_RENDERERS と同じ type）。
// 記法：
//   通常の行        … 1行＝1段落（空行は無視）
//   - 項目          … 箇条書き（連続する行をまとめる）
//   1. 項目         … 番号付き手順（連続する行をまとめる）
//   | 見出し | 見出し |  … 表（連続する行。1行目が見出し。|---| の区切り行は無視）
//   ![代替文](../assets/notes/x.png "キャプション")  … 画像（キャプションは省略可）
//   [補足] 文       … 補足（info）
//   [注意] 文       … 未検証・注意（caution）
//   行頭に \ を付けると、上記の記号をそのまま文字として扱う
// ============================================================

const RE_LIST = /^- (.*)$/;
const RE_STEP = /^\d+\. (.*)$/;
const RE_CALLOUT = /^\[(補足|注意)\] ?(.*)$/;
const RE_IMAGE = /^!\[(.*?)\]\((\S+?)(?: "(.*)")?\)$/;
const RE_TABLE_LINE = /^\|/;
const RE_TABLE_RULE = /^:?-{2,}:?$/;
const RE_MARKER = /^(?:- |\d+\. |\[(?:補足|注意)\]|\||!\[|\\)/;

const TONE_BY_LABEL = { 補足: "info", 注意: "caution" };
const LABEL_BY_TONE = { info: "補足", caution: "注意" };

const splitCells = (line) =>
  line.replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());

/** 簡易記法 → blocks[] */
export function parseMarkup(text) {
  const lines = String(text ?? "").replace(/\r\n?/g, "\n").split("\n").map((l) => l.trim());
  const blocks = [];
  let i = 0;

  // 連続する行（空行で途切れる）を、regex に合致する間だけ集める
  const collect = (test) => {
    const items = [];
    while (i < lines.length && lines[i] !== "" && test(lines[i])) items.push(lines[i++]);
    return items;
  };

  while (i < lines.length) {
    const line = lines[i];
    if (line === "") { i += 1; continue; }

    if (RE_LIST.test(line)) {
      blocks.push({ type: "list", items: collect((l) => RE_LIST.test(l)).map((l) => l.match(RE_LIST)[1].trim()) });
    } else if (RE_STEP.test(line)) {
      blocks.push({ type: "steps", items: collect((l) => RE_STEP.test(l)).map((l) => l.match(RE_STEP)[1].trim()) });
    } else if (RE_TABLE_LINE.test(line)) {
      const rows = collect((l) => RE_TABLE_LINE.test(l))
        .map(splitCells)
        .filter((cells) => !cells.every((c) => RE_TABLE_RULE.test(c)));
      const [head, ...body] = rows;
      const width = head.length;
      blocks.push({ type: "table", head, rows: body.map((r) => Array.from({ length: width }, (_, k) => r[k] ?? "")) });
    } else if (RE_IMAGE.test(line)) {
      const [, alt, src, caption] = line.match(RE_IMAGE);
      blocks.push({ type: "image", src, alt, ...(caption ? { caption } : {}) });
      i += 1;
    } else if (RE_CALLOUT.test(line)) {
      const [, label, body] = line.match(RE_CALLOUT);
      blocks.push({ type: "callout", tone: TONE_BY_LABEL[label], text: body.trim() });
      i += 1;
    } else {
      blocks.push({ type: "p", text: line.startsWith("\\") ? line.slice(1) : line });
      i += 1;
    }
  }
  return blocks;
}

const oneLine = (s) => String(s ?? "").replace(/\s*\n\s*/g, " ").trim();
const cell = (s) => oneLine(s).replace(/\|/g, "｜");

/** blocks[] → 簡易記法（編集画面を開くとき用） */
export function serializeMarkup(blocks) {
  return (blocks ?? []).map((b) => {
    switch (b.type) {
      case "p": { const t = oneLine(b.text); return RE_MARKER.test(t) ? `\\${t}` : t; }
      case "list": return b.items.map((t) => `- ${oneLine(t)}`).join("\n");
      case "steps": return b.items.map((t, n) => `${n + 1}. ${oneLine(t)}`).join("\n");
      case "table": return [b.head, ...b.rows].map((r) => `| ${r.map(cell).join(" | ")} |`).join("\n");
      case "image": return `![${oneLine(b.alt).replace(/[\]]/g, "")}](${b.src}${b.caption ? ` "${oneLine(b.caption).replace(/"/g, "”")}"` : ""})`;
      case "callout": return `[${LABEL_BY_TONE[b.tone] ?? "補足"}] ${oneLine(b.text)}`;
      default: return "";
    }
  }).filter(Boolean).join("\n\n");
}
