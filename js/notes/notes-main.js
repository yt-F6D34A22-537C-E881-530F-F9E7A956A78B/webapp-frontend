// ============================================================
// 相場ノート：エントリーポイント（type="module"。2026-11 追加）
// 2026-12：学びの棚（復習ページ）を併合。data/notes.json（ノート）・data/notes_user.json（しおり・メモ）を
// GitHub Raw から読み、追加・編集・削除・しおり・メモは Render の /notes/* へ書き込む。
// 画面の状態（一覧・選択中・しおり・メモ）はここに集約し、描画は notes-render.js、通信は notes-api.js、
// 編集モーダルは notes-editor.js に任せる。
// ============================================================
import {
  loadNotesData, saveEntry, deleteEntry, saveOrder, setBookmark, setMemo, uploadImage,
} from "./notes-api.js";
import { prepareImageForUpload, IMAGE_MAX_BYTES } from "./notes-image.js";
import { groupEntries, flattenGroups, upsertEntry, moveInOrder, majorOf, minorOf } from "./notes-store.js";
import { renderNav, renderReader, clearReader, renderEntryList } from "./notes-render.js";
import { initEditor } from "./notes-editor.js";

const ELEMENT_IDS = [
  "notesTabRead", "notesTabBookmarks", "notesTabMemos",
  "notesViewRead", "notesViewBookmarks", "notesViewMemos",
  "notesUpdatedEl", "notesNavEl", "notesAddBtn",
  "notesReorderBtn", "notesReorderBar", "notesReorderSaveBtn", "notesReorderCancelBtn",
  "notesReaderSection", "notesLoadingOverlay", "notesEmptyEl",
  "notesBreadcrumbEl", "notesTitleEl", "notesEditBtn", "notesBookmarkBtn", "notesMetaEl", "notesBodyEl",
  "notesPrevBtn", "notesNextBtn",
  "notesMemoEl", "notesMemoSaveBtn", "notesMemoStatusEl",
  "notesBookmarkListEl", "notesBookmarkEmptyEl", "notesMemoListEl", "notesMemoListEmptyEl",
];

const HASH_PREFIX = "note-";
const MEMO_PREVIEW_LENGTH = 60;
const MEMO_STATUS_CLEAR_MS = 2500;

const minorKey = (major, minor) => `${major}::${minor}`;

// #note-xxx（共有・他ページからのリンク用）。学びの棚時代の #xxx（接頭辞なし）も受け付ける
function entryIdFromHash() {
  try {
    return decodeURIComponent(location.hash.slice(1)).replace(new RegExp(`^${HASH_PREFIX}`), "");
  } catch {
    return "";
  }
}

function init() {
  const els = Object.fromEntries(ELEMENT_IDS.map((id) => [id, document.getElementById(id)]));
  // html だけ古いままデプロイされた場合も例外で止めず、警告のみで終える
  if (Object.values(els).some((el) => !el)) {
    console.warn("[notes] 必要な要素が見つかりません。pages/notes.html が最新か確認してください。");
    return;
  }

  // ---- 状態 ----
  let entries = [];
  let updatedAt = "";
  let bookmarks = [];
  let memos = {};
  let currentId = null;
  let majors = new Map();   // groupEntries() の結果
  let order = [];           // 目次の表示順に並べたノート（前へ／次へ用）
  // 目次のアコーディオン開閉状態。再描画しても保持する（ノートを切り替えるたびに他が閉じ直されないように）。
  // 中分類は大分類をまたいで重複しうるため "大分類::中分類" を複合キーにする。
  const openMajors = new Set();
  const openMinors = new Set();
  // 並び替えモード中の下書き（並べ替え後の entries）。null なら通常表示。
  // 「順番を保存」を押すまで、画面上だけで入れ替える（1回の操作ごとにコミットしないため。dataFlow.notes.commitFrequency を参照）。
  let reorderDraft = null;

  const findEntry = (id) => entries.find((e) => e.id === id);

  // ---- 通信：通信関数の呼び出しごとにオーバーレイを表示し、try/finally で必ず非表示に戻す
  //      （loadingOverlaySspec。呼び出し元はオーバーレイを操作しない） ----
  const withLoading = (fn) => async (...args) => {
    els.notesLoadingOverlay.classList.remove("hidden");
    try {
      return await fn(...args);
    } finally {
      els.notesLoadingOverlay.classList.add("hidden");
    }
  };
  const api = {
    load: withLoading(loadNotesData),
    saveEntry: withLoading(saveEntry),
    deleteEntry: withLoading(deleteEntry),
    saveOrder: withLoading(saveOrder),
    setBookmark: withLoading(setBookmark),
    setMemo: withLoading(setMemo),
    uploadImage: withLoading(uploadImage),
  };

  // ---- 描画 ----
  const readerEls = {
    breadcrumbEl: els.notesBreadcrumbEl, titleEl: els.notesTitleEl,
    metaEl: els.notesMetaEl, bodyEl: els.notesBodyEl,
  };

  // reveal=true のときだけ、表示中のノートが属する大分類・中分類を開く（ノートを選んだ・保存した直後）。
  // 初期表示と、見出しの開閉操作による再描画では開かない（初期表示はすべて閉じた状態にする。
  // 開閉操作で開き直すと、表示中のノートの分類を閉じられなくなるため）。
  function renderNavigation({ reveal = false } = {}) {
    const current = findEntry(currentId);
    if (reveal && current) {
      openMajors.add(current.major);
      openMinors.add(minorKey(current.major, current.minor));
    }
    renderNav(els.notesNavEl, reorderDraft ? groupEntries(reorderDraft) : majors, {
      openMajors, openMinors, currentId, bookmarks, minorKey,
      reorder: reorderDraft ? { onMove: moveInDraft } : null,
      onToggleMajor: (major) => {
        if (!openMajors.delete(major)) openMajors.add(major);
        renderNavigation();
      },
      onToggleMinor: (major, minor) => {
        const key = minorKey(major, minor);
        if (!openMinors.delete(key)) openMinors.add(key);
        renderNavigation();
      },
      onSelect: (id) => showEntry(id),
    });
  }

  function renderBookmarkButton() {
    els.notesBookmarkBtn.toggleAttribute("data-bookmarked", bookmarks.includes(currentId));
  }

  function renderBookmarkList() {
    const items = bookmarks.map(findEntry).filter(Boolean).map((entry) => ({ entry }));
    els.notesBookmarkEmptyEl.classList.toggle("hidden", items.length > 0);
    renderEntryList(els.notesBookmarkListEl, items, openFromList);
  }

  function renderMemoList() {
    const items = entries
      .filter((entry) => (memos[entry.id] || "").trim() !== "")
      .map((entry) => {
        const memo = memos[entry.id];
        const previewText = memo.length > MEMO_PREVIEW_LENGTH ? `${memo.slice(0, MEMO_PREVIEW_LENGTH)}…` : memo;
        return { entry, previewText };
      });
    els.notesMemoListEmptyEl.classList.toggle("hidden", items.length > 0);
    renderEntryList(els.notesMemoListEl, items, openFromList);
  }

  // しおり一覧・メモ一覧から開く。先にタブを切り替えて本文エリアを可視化してから showEntry() する
  // （逆順だと hidden のままで座標が取れず、スクロール位置がずれる）
  function openFromList(id) {
    switchTab("read");
    showEntry(id);
  }

  function showEntry(id, { scroll = true, reveal = true } = {}) {
    // 並び替え中は表示するノートを切り替えない（目次の行クリック・前後移動・ハッシュ遷移を無視する）
    if (reorderDraft) return;
    const entry = findEntry(id);
    if (!entry) return;
    currentId = id;
    if (location.hash !== `#${HASH_PREFIX}${id}`) location.hash = `${HASH_PREFIX}${id}`;

    els.notesEmptyEl.classList.add("hidden");
    renderReader(readerEls, entry);
    els.notesMemoEl.value = memos[id] || "";
    els.notesMemoStatusEl.textContent = "";

    const index = order.indexOf(entry);
    els.notesPrevBtn.disabled = index <= 0;
    els.notesNextBtn.disabled = index >= order.length - 1;
    els.notesEditBtn.disabled = false;
    els.notesBookmarkBtn.disabled = false;
    els.notesMemoSaveBtn.disabled = false;

    renderNavigation({ reveal });
    renderBookmarkButton();

    // 目次クリック・前後移動時は、screening.js の showResults() 後のスクロールと同じ UX にする。
    // 初回読み込み時は scroll:false を渡し、ページを開いた瞬間に勝手にスクロールしないようにする。
    if (scroll) {
      const offset = -10;
      window.scrollTo({
        top: els.notesReaderSection.getBoundingClientRect().top + window.pageYOffset + offset,
        behavior: "smooth",
      });
    }
  }

  // ノート一覧が変わったとき（読み込み・追加・編集・削除）の再構成
  // reveal：保存後など、表示中のノートの分類を目次で開きたいときだけ true にする（初期表示は false）
  function refreshAll({ reveal = false } = {}) {
    majors = groupEntries(entries);
    order = flattenGroups(majors);
    els.notesUpdatedEl.textContent = updatedAt ? `最終更新 ${updatedAt}` : "";
    renderBookmarkList();
    renderMemoList();

    if (!findEntry(currentId)) currentId = order[0]?.id ?? null;
    if (currentId) {
      showEntry(currentId, { scroll: false, reveal });
      return;
    }
    // ノートが1件も無い
    renderNavigation();
    clearReader(readerEls);
    els.notesEmptyEl.classList.remove("hidden");
    els.notesPrevBtn.disabled = true;
    els.notesNextBtn.disabled = true;
    els.notesEditBtn.disabled = true;
    els.notesBookmarkBtn.disabled = true;
    els.notesMemoSaveBtn.disabled = true;
    els.notesMemoEl.value = "";
    renderBookmarkButton();
  }

  // ---- 並び替え（大分類・中分類・ノート。同じ階層の中で ↑ ↓ により入れ替える） ----
  function moveInDraft(target, direction) {
    reorderDraft = moveInOrder(reorderDraft, target, direction);
    renderNavigation();
  }

  function setReorderMode(on) {
    els.notesReorderBar.classList.toggle("hidden", !on);
    els.notesReorderBtn.classList.toggle("hidden", on);
    els.notesAddBtn.classList.toggle("hidden", on);
  }

  function startReorder() {
    if (entries.length === 0) return;
    reorderDraft = [...entries];
    setReorderMode(true);
    els.notesEditBtn.disabled = true;
    renderNavigation();
  }

  function stopReorder() {
    reorderDraft = null;
    setReorderMode(false);
    refreshAll();   // 目次と表示中のノートを通常の状態へ戻す（編集ボタンの有効化もここで行われる）
  }

  async function saveReorder() {
    const ids = reorderDraft.map((e) => e.id);
    const changed = ids.some((id, i) => id !== entries[i].id);
    if (changed) {
      const result = await api.saveOrder(ids);
      if (result.error) {
        alert("並び順の保存に失敗しました：" + result.error);
        return;   // 並び替えモードのまま残し、やり直せるようにする
      }
      entries = reorderDraft;
      updatedAt = result.updatedAt ?? updatedAt;
    }
    stopReorder();
  }

  function switchTab(tab) {
    const views = {
      read: [els.notesTabRead, els.notesViewRead],
      bookmarks: [els.notesTabBookmarks, els.notesViewBookmarks],
      memos: [els.notesTabMemos, els.notesViewMemos],
    };
    for (const [name, [tabBtn, viewEl]] of Object.entries(views)) {
      tabBtn.toggleAttribute("data-current", name === tab);
      viewEl.classList.toggle("hidden", name !== tab);
    }
    if (tab === "bookmarks") renderBookmarkList();
    if (tab === "memos") renderMemoList();
  }

  // ---- しおり・メモ ----
  async function toggleBookmark() {
    if (!currentId) return;
    const bookmarked = !bookmarks.includes(currentId);
    const result = await api.setBookmark(currentId, bookmarked);
    if (result.error) {
      alert("しおりの更新に失敗しました：" + result.error);
      return;
    }
    bookmarks = result.bookmarks;
    renderNavigation();
    renderBookmarkButton();
    renderBookmarkList();
  }

  async function saveMemo() {
    if (!currentId) return;
    els.notesMemoStatusEl.textContent = "保存中…";
    const result = await api.setMemo(currentId, els.notesMemoEl.value);
    if (result.error) {
      els.notesMemoStatusEl.textContent = "";
      alert("メモの保存に失敗しました：" + result.error);
      return;
    }
    memos = result.memos;
    renderMemoList();
    els.notesMemoStatusEl.textContent = "保存しました";
    setTimeout(() => {
      if (els.notesMemoStatusEl.textContent === "保存しました") els.notesMemoStatusEl.textContent = "";
    }, MEMO_STATUS_CLEAR_MS);
  }

  // ---- 追加・編集・削除・画像（編集モーダルから呼ばれる） ----
  const editor = initEditor({
    getEntries: () => entries,

    onSave: async (entry) => {
      const result = await api.saveEntry(entry);
      if (result.error) {
        alert("ノートの保存に失敗しました：" + result.error);
        return false;
      }
      entries = upsertEntry(entries, result.entry);
      updatedAt = result.updatedAt ?? updatedAt;
      currentId = result.entry.id;   // 保存したノートをそのまま開く（新規でも編集でも同じ場所に留まる）
      refreshAll({ reveal: true });
      return true;
    },

    onDelete: async (entry) => {
      const result = await api.deleteEntry(entry.id);
      if (result.error) {
        alert("ノートの削除に失敗しました：" + result.error);
        return false;
      }
      entries = entries.filter((e) => e.id !== entry.id);
      updatedAt = result.updatedAt ?? updatedAt;
      // バックエンドの自動クリーンアップ結果に合わせ、ローカルのしおり・メモからも取り除く
      bookmarks = bookmarks.filter((id) => id !== entry.id);
      const { [entry.id]: _removed, ...restMemos } = memos;
      memos = restMemos;
      refreshAll();
      return true;
    },

    onImage: async (file) => {
      try {
        const prepared = await prepareImageForUpload(file);
        if (prepared.bytes > IMAGE_MAX_BYTES) {
          return { error: `画像が大きすぎます（約${Math.round(prepared.bytes / 1024)}KB。上限 ${IMAGE_MAX_BYTES / 1024 / 1024}MB）。` };
        }
        const result = await api.uploadImage(prepared);
        return result.error ? { error: result.error } : { path: result.path };
      } catch (e) {
        console.error("[notes] 画像の変換に失敗しました:", e);
        return { error: "画像を変換できませんでした。別の画像でお試しください。" };
      }
    },
  });
  if (!editor) {
    console.warn("[notes] 編集モーダルの要素が見つかりません。pages/notes.html が最新か確認してください。");
  }

  // ---- イベント登録 ----
  els.notesTabRead.addEventListener("click", () => switchTab("read"));
  els.notesTabBookmarks.addEventListener("click", () => switchTab("bookmarks"));
  els.notesTabMemos.addEventListener("click", () => switchTab("memos"));
  els.notesBookmarkBtn.addEventListener("click", toggleBookmark);
  els.notesMemoSaveBtn.addEventListener("click", saveMemo);
  els.notesPrevBtn.addEventListener("click", () => {
    const index = order.indexOf(findEntry(currentId));
    if (index > 0) showEntry(order[index - 1].id);
  });
  els.notesNextBtn.addEventListener("click", () => {
    const index = order.indexOf(findEntry(currentId));
    if (index >= 0 && index < order.length - 1) showEntry(order[index + 1].id);
  });
  els.notesReorderBtn.addEventListener("click", startReorder);
  els.notesReorderSaveBtn.addEventListener("click", saveReorder);
  els.notesReorderCancelBtn.addEventListener("click", stopReorder);
  els.notesAddBtn.addEventListener("click", () => {
    const current = findEntry(currentId);
    editor?.open(null, { major: current?.major, minor: current?.minor });
  });
  els.notesEditBtn.addEventListener("click", () => editor?.open(findEntry(currentId)));
  window.addEventListener("hashchange", () => {
    const id = entryIdFromHash();
    if (id !== currentId && findEntry(id)) {
      switchTab("read");
      showEntry(id);
    }
  });

  // ---- 初期化：ノート本体としおり・メモは別ファイルのため、並行取得してから初期表示する ----
  (async () => {
    try {
      const data = await api.load();
      entries = data.entries.map((e) => ({ ...e, major: majorOf(e), minor: minorOf(e) }));
      updatedAt = data.updatedAt;
      bookmarks = data.bookmarks;
      memos = data.memos;
    } catch (e) {
      console.error("[notes] ノートの読み込みに失敗しました:", e);
      alert("ノートの読み込みに失敗しました。しばらくしてから再読み込みしてください。");
    }
    const hashId = entryIdFromHash();
    if (findEntry(hashId)) currentId = hashId;
    refreshAll();
  })();
}

init();
