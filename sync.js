const CLOUD_API_URL = "https://script.google.com/macros/s/AKfycbwWNc2liK5JhST_ifjeyRSuwFvdmHPbSCRIvukNodulBhVYszOJOlKV-gAJVWudCDqKqw/exec";

const SYNC_KEY_STORAGE = "bill_quiz_sync_key_v1";
const SYNC_TIME_STORAGE = "bill_quiz_updated_at_v1";

let isApplyingCloud = false;
let cloudPushTimer = null;
let lastAutoPullAt = 0;

function getSyncKey() {
  try { return window.localStorage.getItem(SYNC_KEY_STORAGE) || ""; } catch (e) { return ""; }
}

function setSyncKey(val) {
  try {
    if (val) window.localStorage.setItem(SYNC_KEY_STORAGE, val);
    else window.localStorage.removeItem(SYNC_KEY_STORAGE);
  } catch (e) {}
}

function getLocalUpdatedAt() {
  try { return Number(window.localStorage.getItem(SYNC_TIME_STORAGE) || "0"); } catch (e) { return 0; }
}

function setLocalUpdatedAt(ts) {
  try { window.localStorage.setItem(SYNC_TIME_STORAGE, String(ts)); } catch (e) {}
}

function isCloudConfigured() {
  return CLOUD_API_URL && CLOUD_API_URL.startsWith("https://script.google.com/");
}

function setCloudBadge(status, label) {
  const dot = document.getElementById("cloudSyncDot");
  const text = document.getElementById("cloudSyncText");
  const modalStatus = document.getElementById("cloudModalStatus");
  if (modalStatus) modalStatus.textContent = label;
  if (!dot || !text) return;
  text.textContent = label;
  const colors = {
    synced: "bg-emerald-500",
    syncing: "bg-indigo-500 animate-pulse",
    idle: "bg-amber-400",
    error: "bg-rose-500",
  };
  dot.className = "w-2 h-2 rounded-full transition-colors " + (colors[status] || "bg-emerald-500");
}

function injectCloudSyncUI() {
  const modalCard = document.querySelector("#backupModal > div");
  if (!modalCard || document.getElementById("cloudSyncSection")) return;

  const section = document.createElement("div");
  section.id = "cloudSyncSection";
  section.className = "p-3.5 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 space-y-2.5";
  section.innerHTML = `
    <div class="flex items-center justify-between gap-2">
      <span class="text-xs font-bold text-indigo-700 dark:text-indigo-300">☁️ 雲端跨裝置自動同步</span>
      <span id="cloudModalStatus" class="text-[11px] font-semibold text-slate-500 dark:text-slate-400">未連線</span>
    </div>
    <p class="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
      在 iPad、手機、電腦輸入同一組「自訂同步代號」（例如 <code>law2026</code>），作答進度就會自動同步到你的 Google 試算表。
    </p>
    <div class="flex gap-2">
      <input id="cloudSyncKeyInput" type="text" placeholder="輸入同步代號（建議英數 6 碼以上）"
        class="flex-1 rounded-xl border border-indigo-200 dark:border-indigo-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500" />
    </div>
    <div class="flex gap-2">
      <button onclick="connectCloudSync()" class="flex-1 py-2 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition">
        連線並立即同步
      </button>
      <button onclick="disconnectCloudSync()" class="py-2 px-3 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-semibold transition">
        中斷
      </button>
    </div>
  `;

  modalCard.insertBefore(section, modalCard.children[1]);
  const keyInput = document.getElementById("cloudSyncKeyInput");
  if (keyInput) keyInput.value = getSyncKey();
}

function buildCloudSnapshot() {
  return {
    userAnswers: appState.userAnswers || {},
    wrongIds: appState.wrongIds || [],
    bookmarks: appState.bookmarks || [],
    darkMode: appState.darkMode ?? null,
    lastView: currentView || "dashboard",
    lastQuizFilter: appState.lastQuizFilter || { year: "ALL", topic: "ALL", status: "ALL", index: 0 },
  };
}

function applyCloudSnapshot(data, cloudUpdatedAt) {
  isApplyingCloud = true;
  try {
    appState.userAnswers = data.userAnswers && typeof data.userAnswers === "object" ? data.userAnswers : {};
    appState.wrongIds = Array.isArray(data.wrongIds) ? data.wrongIds : [];
    appState.bookmarks = Array.isArray(data.bookmarks) ? data.bookmarks : [];
    if (typeof data.darkMode === "boolean" || data.darkMode === null) appState.darkMode = data.darkMode;
    if (data.lastQuizFilter && typeof data.lastQuizFilter === "object") {
      appState.lastQuizFilter = data.lastQuizFilter;
      const yEl = document.getElementById("quizYearFilter");
      const tEl = document.getElementById("quizTopicFilter");
      const sEl = document.getElementById("quizStatusFilter");
      if (yEl && tEl && sEl) {
        yEl.value = data.lastQuizFilter.year || "ALL";
        tEl.value = data.lastQuizFilter.topic || "ALL";
        sEl.value = data.lastQuizFilter.status || "ALL";
        currentQuizIndex = Number(data.lastQuizFilter.index || 0);
        applyQuizFilters(true);
      }
    }
    setLocalUpdatedAt(cloudUpdatedAt);
    applyTheme();
    saveLocalState(false);
    updateHeaderBadges();
    if (currentView === "dashboard") renderDashboard();
    else if (currentView === "quiz") renderCurrentQuizQuestion();
    else if (currentView === "browse") renderBrowseList();
  } finally {
    isApplyingCloud = false;
  }
}

async function pushToCloud(forceNow = false) {
  const key = getSyncKey();
  if (!isCloudConfigured() || !key || isApplyingCloud) return;

  const updatedAt = getLocalUpdatedAt() || Date.now();
  setLocalUpdatedAt(updatedAt);
  setCloudBadge("syncing", "☁️ 同步中...");

  try {
    const res = await fetch(CLOUD_API_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ key, updatedAt, data: buildCloudSnapshot() }),
    });
    const json = await res.json();
    if (json && json.ok) {
      setCloudBadge("synced", "☁️ 雲端已同步");
      if (forceNow) showToast("已上傳目前進度至雲端");
    } else {
      throw new Error((json && json.error) || "unknown error");
    }
  } catch (err) {
    console.error("雲端上傳失敗:", err);
    setCloudBadge("error", "☁️ 同步失敗");
  }
}

function scheduleCloudPush() {
  if (!isCloudConfigured() || !getSyncKey() || isApplyingCloud) return;
  setLocalUpdatedAt(Date.now());
  setCloudBadge("syncing", "☁️ 等待同步...");
  clearTimeout(cloudPushTimer);
  cloudPushTimer = setTimeout(() => pushToCloud(false), 1200);
}

async function pullFromCloud(showMessage = false) {
  const key = getSyncKey();
  if (!isCloudConfigured() || !key) return;

  lastAutoPullAt = Date.now();
  setCloudBadge("syncing", "☁️ 檢查雲端...");

  try {
    const res = await fetch(`${CLOUD_API_URL}?key=${encodeURIComponent(key)}&_t=${Date.now()}`);
    const json = await res.json();
    if (!json || !json.ok) throw new Error((json && json.error) || "load error");

    const localTs = getLocalUpdatedAt();
    const localCount = Object.keys(appState.userAnswers || {}).length;

    if (!json.found) {
      // 雲端尚無紀錄：把這台裝置現有進度直接上傳建立雲端檔案
      setLocalUpdatedAt(Date.now());
      await pushToCloud(false);
      if (showMessage) showToast("已建立雲端存檔並上傳目前進度！");
      return;
    }

    const cloudTs = Number(json.updatedAt || 0);
    const cloudCount = Object.keys((json.data && json.data.userAnswers) || {}).length;

    if (cloudTs > localTs || (localCount === 0 && cloudCount > 0)) {
      applyCloudSnapshot(json.data, cloudTs);
      setCloudBadge("synced", "☁️ 雲端已同步");
      if (showMessage) showToast(`同步完成！已載入 ${cloudCount} 題作答紀錄`);
    } else if (localTs > cloudTs) {
      await pushToCloud(false);
      if (showMessage) showToast("已將本機最新進度同步至雲端");
    } else {
      setCloudBadge("synced", "☁️ 雲端已同步");
      if (showMessage) showToast("目前已經是最新進度");
    }
  } catch (err) {
    console.error("雲端讀取失敗:", err);
    setCloudBadge("error", "☁️ 連線失敗");
    if (showMessage) showToast("雲端連線失敗，請確認 Apps Script 網址與權限");
  }
}

window.connectCloudSync = async function () {
  if (!isCloudConfigured()) {
    showToast("尚未在 sync.js 填入 Google Apps Script 網址");
    return;
  }
  const input = document.getElementById("cloudSyncKeyInput");
  const key = input ? input.value.trim() : "";
  if (key.length < 3) {
    showToast("請輸入至少 3 個字的同步代號");
    return;
  }
  setSyncKey(key);
  await pullFromCloud(true);
};

window.disconnectCloudSync = function () {
  setSyncKey("");
  const input = document.getElementById("cloudSyncKeyInput");
  if (input) input.value = "";
  setCloudBadge("idle", "本機存檔（未連雲端）");
  showToast("已中斷雲端同步，改為僅存本機");
};

// 攔截原本的 saveState，每次作答／收藏／交卷／重置都會自動觸發雲端同步
const _originalSaveState = window.saveState;
window.saveState = function () {
  if (typeof _originalSaveState === "function") _originalSaveState();
  if (!isApplyingCloud) {
    setLocalUpdatedAt(Date.now());
    scheduleCloudPush();
  }
};

// 切換回分頁時自動檢查另一台裝置有沒有更新進度（間隔至少 15 秒）
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && getSyncKey() && Date.now() - lastAutoPullAt > 15000) {
    pullFromCloud(false);
  }
});

window.addEventListener("DOMContentLoaded", () => {
  injectCloudSyncUI();
  if (isCloudConfigured() && getSyncKey()) {
    pullFromCloud(false);
  } else if (isCloudConfigured()) {
    setCloudBadge("idle", "本機存檔（點此開雲端）");
  }
});
