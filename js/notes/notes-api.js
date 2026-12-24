// ============================================================
// 相場ノート：通信（2026-12 追加。学びの棚の js/review.js から移設）
// ・読み取り：GitHub Raw（raw.githubusercontent.com）へ直接 fetch する。
//   Render（コールドスタートで数十秒待たされることがある）を経由しない。
//   キャッシュは GitHub 側 CDN の max-age=300（5分）。
// ・書き込み：REVIEW_GITHUB_TOKEN をサーバー側に秘匿するため Render の /notes/* を経由する。
// ・DOM には触れない（ローディング表示は呼び出し側 notes-main.js が行う）。
// ============================================================

const API_BASE_URL = "https://yfinance-api-fe86988c-d3b4-f1c6-640d.onrender.com";

// リポジトリ情報は main.py の REVIEW_NOTES_REPO_OWNER / REVIEW_NOTES_REPO_NAME /
// REVIEW_NOTES_REPO_BRANCH と同じ値を直接持つ（バックエンドとの二重管理。
// リポジトリ名やブランチを変更する場合は両方を修正すること）。
const REPO_OWNER = "yt-f6d34a22-537c-e881-530f-f9e7a956a78b";
const REPO_NAME = "webapp-frontend";
const REPO_BRANCH = "main";

const RAW_DATA_PREFIX =
  `https://raw.githubusercontent.com/${REPO_OWNER}/${REPO_NAME}/refs/heads/${REPO_BRANCH}/data/`;
const NOTES_RAW_URL = `${RAW_DATA_PREFIX}notes.json`;
const NOTES_USER_RAW_URL = `${RAW_DATA_PREFIX}notes_user.json`;

// ------------------------------------------------------------------
// 合言葉（書き込み系エンドポイントの簡易認可）
//
// 静的サイト（GitHub Pages）のため、合言葉はコードに埋め込まず、初回操作時に
// prompt() で入力させ、この端末の localStorage にのみ保持する。
// localStorage のキーは、お気に入り機能（screening.js）と共有している既存の
// "reviewApiSecret" のまま変えないこと（変えると合言葉の再入力が必要になる）。
// ------------------------------------------------------------------
const SECRET_STORAGE_KEY = "reviewApiSecret";

function getSecret() {
  let secret = localStorage.getItem(SECRET_STORAGE_KEY);
  if (!secret) {
    secret = window.prompt(
      "保存には合言葉が必要です。合言葉を入力してください（この端末に保存され、次回以降は不要です）。"
    );
    if (secret) {
      localStorage.setItem(SECRET_STORAGE_KEY, secret);
    }
  }
  return secret || null;
}

function clearSecret() {
  localStorage.removeItem(SECRET_STORAGE_KEY);
}

// ------------------------------------------------------------------
// 読み取り
// ------------------------------------------------------------------

/** 404（まだ一度も保存していない）は fallback を返す。それ以外の失敗は例外にする。 */
async function fetchJsonOrFallback(url, fallback) {
  const res = await fetch(url);
  if (res.status === 404) return fallback;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/**
 * ノート本体（notes.json）としおり・メモ（notes_user.json）を並行して取得する。
 * しおり・メモの取得に失敗しても、ノート本体は表示できるよう空で続行する。
 * ノート本体の取得に失敗した場合は例外を投げる（呼び出し側で扱う）。
 */
export async function loadNotesData() {
  const [content, user] = await Promise.all([
    fetchJsonOrFallback(NOTES_RAW_URL, { entries: [] }),
    fetchJsonOrFallback(NOTES_USER_RAW_URL, { bookmarks: [], memos: {} }).catch((e) => {
      console.error("[notes] しおり・メモの読み込みに失敗しました:", e);
      return { bookmarks: [], memos: {} };
    }),
  ]);
  return {
    entries: content.entries ?? [],
    updatedAt: content.updatedAt ?? "",
    bookmarks: user.bookmarks ?? [],
    memos: user.memos ?? {},
  };
}

// ------------------------------------------------------------------
// 書き込み（Render 経由）。失敗は例外ではなく { error } で返す（main.py の応答形式に合わせる）
// ------------------------------------------------------------------
async function requestWithSecret(method, path, body) {
  const secret = getSecret();
  if (!secret) {
    return { error: "合言葉が入力されなかったため、保存を中止しました。" };
  }
  try {
    const res = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        "X-Review-Secret": secret,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401) {
      // 合言葉が誤っている場合は保存し直したものを次回再入力させる
      clearSecret();
      return { error: "合言葉が違うようです。もう一度お試しください。" };
    }
    const data = await res.json();
    if (data.error) {
      return { error: data.detail || data.error };
    }
    return data;
  } catch (e) {
    return { error: String(e) };
  }
}

/** ノートの追加・更新（upsert）。成功時 { status, entry, updatedAt } */
export const saveEntry = (entry) => requestWithSecret("POST", "/notes/entry", entry);

/** ノートの削除。成功時 { status, updatedAt, cleanup } */
export const deleteEntry = (entryId) =>
  requestWithSecret("DELETE", `/notes/entry?entry_id=${encodeURIComponent(entryId)}`);

/** 並び順の保存。ids は新しい順に並べた全ノートの id。成功時 { status, updatedAt } */
export const saveOrder = (ids) => requestWithSecret("POST", "/notes/order", { ids });

/** しおりの追加／解除。成功時 { status, bookmarks } */
export const setBookmark = (entryId, bookmarked) =>
  requestWithSecret("POST", "/notes/bookmark", { entry_id: entryId, bookmarked });

/** メモの保存（空文字で削除）。成功時 { status, memos } */
export const setMemo = (entryId, memo) =>
  requestWithSecret("POST", "/notes/memo", { entry_id: entryId, memo });

/** 画像の保存（assets/notes/ へコミット）。成功時 { status, path }（path は "../assets/notes/…"） */
export const uploadImage = ({ mime, dataBase64 }) =>
  requestWithSecret("POST", "/notes/image", { mime, data_base64: dataBase64 });
