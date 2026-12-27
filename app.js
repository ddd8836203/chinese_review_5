// ============================================================================
// 五上國語特訓 2.0 (app.js) — 翰林五上期末版（含半開放自評 open 模式與 g5_chinese_* 隔離）
// ============================================================================

const STORAGE_PREFIX = 'g5_chinese_';
const ACTIVE_USER_KEY = 'g5_chinese_active_user';
const CLOUD_SYNC_URL_KEY = 'g5_chinese_firebase_db_url';
const FONT_SCALE_KEY = 'g5_chinese_font_scale';
const WARM_PAPER_KEY = 'g5_chinese_warm_paper';
const DEFAULT_FIREBASE_DB_URL = 'https://math-review-6-default-rtdb.asia-southeast1.firebasedatabase.app';
let fontCtrl = null;

function normalizeLegacyFontScaleState(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'lg' || s === 'large' || s === 'xl') return 'lg';
  const n = parseFloat(s);
  if (Number.isFinite(n) && n >= 1.25) return 'lg';
  return 'normal';
}

const USERS = [
  { id: 'hugo',  name: 'HUGO',   role: '正式學員', icon: '🦁', color: '#5b4bdb', bg: '#ede9fe', isTest: false },
  { id: 'test1', name: 'Test 1', role: '測試帳號', icon: '🧪', color: '#0d9488', bg: '#ccfbf1', isTest: true },
  { id: 'test2', name: 'Test 2', role: '測試帳號', icon: '🔬', color: '#d97706', bg: '#fef3c7', isTest: true },
  { id: 'test3', name: 'Test 3', role: '測試帳號', icon: '🛠️', color: '#e11d48', bg: '#ffe4e6', isTest: true }
];

const ALL_BATCH_TYPES = ['寫國字', '寫注音', '原本題庫', '新題庫擴充', '段考真題'];

const DIFFICULTY_TIERS = [
  { id: 'easy', label: '🟢 基礎容易 (★1-2)', short: '🟢 基礎', match: q => (q.difficulty || 2) <= 2 },
  { id: 'mid',  label: '🟡 中等轉彎 (★3)',   short: '🟡 中等', match: q => (q.difficulty || 2) === 3 },
  { id: 'hard', label: '🔴 進階挑戰 (★4-5)', short: '🔴 進階', match: q => (q.difficulty || 2) >= 4 }
];
const ALL_DIFF_IDS = DIFFICULTY_TIERS.map(d => d.id);

const PRINT_BATCH_DEFS = [
  { id: 'ALL', label: '全部題型' },
  { id: 'hw_char', label: '✍️ 國字注音', match: q => q.type === 'handwriting' && q.handwritingMode !== 'open' },
  { id: 'hw_open', label: '📝 短語造句簡答', match: q => q.type === 'handwriting' && q.handwritingMode === 'open' },
  { id: 'mcq', label: '⭕ 選擇題', match: q => q.type !== 'handwriting' }
];

const PRINT_BAND_DEFS = [
  { id: 'ALL', label: '全部難度' },
  ...DIFFICULTY_TIERS.map(d => ({ id: d.id, label: d.label, short: d.short, match: d.match }))
];

const PRINT_SECTION_DEFS = [
  { id: 'handwriting', title: '國字與注音', match: q => !q.passageId && q.type === 'handwriting' },
  { id: 'mcq', title: '綜合選擇題', match: q => !q.passageId && (!q.type || q.type === 'mcq') },
  { id: 'passage', title: '閱讀測驗與題組', match: q => !!q.passageId }
];

const state = {
  currentUser: localStorage.getItem(ACTIVE_USER_KEY) || 'hugo',
  view: 'dashboard', // 'dashboard' | 'quiz' | 'result' | 'error_book' | 'print' | 'export'
  selectedBatches: [...ALL_BATCH_TYPES],
  selectedDifficulties: [...ALL_DIFF_IDS],
  examSchools: { EXAM_FINAL: 'ALL' },
  idiomSubFilter: 'ALL', // 'ALL' | 'CTX' | 'MEAN_CLS'

  // Quiz session
  quizTitle: '',
  quizMode: 'unit', // 'unit' | 'topic' | 'topic_errors' | 'unit_errors' | 'error_book' | 'qr_sheet'
  currentUnitId: null,
  currentTopicId: null,
  quizQuestions: [],
  quizIndex: 0,
  drawerOpen: false,
  boardSortMode: (typeof window !== 'undefined' && window.BoardSortCore ? window.BoardSortCore.loadMode('g5_chinese_board_sort', 'id') : 'id'),
  quizPreserveOrder: false,
  resumeTargetIdx: null,
  answers: {},          // qId -> { result: 'ok'|'slow'|'bad', selectedOptionText, pendingOptIdx, revealed, wrongBlanks: [] }
  groupRevealed: {},    // passageId -> boolean
  passageCollapsed: false,
  fontScale: normalizeLegacyFontScaleState(localStorage.getItem(FONT_SCALE_KEY)), // 'normal' | 'lg'
  optionOrders: {},     // qId -> options array
  imgModeQuestions: {}, // qId -> boolean
  sessionHistory: [],
  lastFinishedSession: null,

  // Error book filter
  errorFilterUnit: null,
  errorFilterTopic: null,

  // Print setup config
  printConfig: {
    unitIds: ['EXAM_FINAL'],
    topicId: null,
    batch: 'ALL',
    band: 'ALL',
    batches: [...ALL_BATCH_TYPES],
    difficulties: [...ALL_DIFF_IDS],
    count: 10,
    printMode: 'student' // 'student' | 'parent'
  },
  printSelectionIds: null,

  // Cloud sync
  cloudDbUrl: localStorage.getItem(CLOUD_SYNC_URL_KEY) || DEFAULT_FIREBASE_DB_URL
};

// ============================================================================
// 1. 本地儲存、舊資料無痛遷移與 Firebase 雲端同步
// ============================================================================
function getUserKey(key, userId = state.currentUser) {
  return `${STORAGE_PREFIX}u_${userId}_${key}`;
}

function getCurrentUserObj() {
  return USERS.find(u => u.id === state.currentUser) || USERS[0];
}



function hasMistakeSyncCore() {
  return typeof MistakeSyncCore !== 'undefined' && MistakeSyncCore;
}

function getErrorBook(uid = state.currentUser) {
  try { return JSON.parse(localStorage.getItem(getUserKey('errorBook', uid)) || '[]'); }
  catch { return []; }
}
function saveErrorBook(list, uid = state.currentUser) {
  localStorage.setItem(getUserKey('errorBook', uid), JSON.stringify([...new Set(list || [])]));
  updateNavBadge();
}

function getMistakeState(uid = state.currentUser) {
  try {
    const parsed = JSON.parse(localStorage.getItem(getUserKey('mistakeState', uid)) || '{}');
    return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
  } catch { return {}; }
}
function saveMistakeState(map, uid = state.currentUser) {
  const safeMap = (map && typeof map === 'object' && !Array.isArray(map)) ? map : {};
  localStorage.setItem(getUserKey('mistakeState', uid), JSON.stringify(safeMap));
}

function getLocalUpdatedAt(uid = state.currentUser) {
  const raw = localStorage.getItem(getUserKey('updatedAt', uid));
  if (hasMistakeSyncCore() && typeof MistakeSyncCore.normalizeTimestamp === 'function') {
    return MistakeSyncCore.normalizeTimestamp(raw);
  }
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}
function saveLocalUpdatedAt(ts, uid = state.currentUser) {
  const norm = (hasMistakeSyncCore() && typeof MistakeSyncCore.normalizeTimestamp === 'function')
    ? MistakeSyncCore.normalizeTimestamp(ts)
    : (Number(ts) > 0 ? Math.round(Number(ts)) : 0);
  if (norm > 0) {
    localStorage.setItem(getUserKey('updatedAt', uid), String(norm));
  } else {
    localStorage.removeItem(getUserKey('updatedAt', uid));
  }
}

function getOrBootstrapMistakeState(uid = state.currentUser) {
  let mState = getMistakeState(uid);
  if (hasMistakeSyncCore() && Object.keys(mState).length === 0) {
    const eb = getErrorBook(uid);
    if (eb.length > 0) {
      mState = MistakeSyncCore.bootstrapMistakeState(
        { errorBook: eb, updatedAt: getLocalUpdatedAt(uid) },
        null,
        { errorBookKey: 'errorBook', stateKey: 'mistakeState' }
      );
    }
  }
  return mState;
}

function getErrorCounts(uid = state.currentUser) {
  try { return JSON.parse(localStorage.getItem(getUserKey('errorCounts', uid)) || '{}'); }
  catch { return {}; }
}
function saveErrorCounts(map, uid = state.currentUser) {
  localStorage.setItem(getUserKey('errorCounts', uid), JSON.stringify(map));
}

function getCorrectCounts(uid = state.currentUser) {
  try { return JSON.parse(localStorage.getItem(getUserKey('correctCounts', uid)) || '{}'); }
  catch { return {}; }
}
function saveCorrectCounts(map, uid = state.currentUser) {
  localStorage.setItem(getUserKey('correctCounts', uid), JSON.stringify(map));
}

function mergeCounts(localMap = {}, remoteMap = {}) {
  if (hasMistakeSyncCore() && typeof MistakeSyncCore.mergeCountsMax === 'function') {
    return MistakeSyncCore.mergeCountsMax(localMap, remoteMap);
  }
  const res = { ...localMap };
  for (const [k, v] of Object.entries(remoteMap || {})) {
    res[k] = Math.max(res[k] || 0, v || 0);
  }
  return res;
}

function getMasteredIds(uid = state.currentUser) {
  try { return JSON.parse(localStorage.getItem(getUserKey('masteredIds', uid)) || '[]'); }
  catch { return []; }
}
function saveMasteredIds(list, uid = state.currentUser) {
  localStorage.setItem(getUserKey('masteredIds', uid), JSON.stringify([...new Set(list || [])]));
}

function getSlowIds(uid = state.currentUser) {
  try { return JSON.parse(localStorage.getItem(getUserKey('uncertainIds', uid)) || '[]'); }
  catch { return []; }
}
function saveSlowIds(list, uid = state.currentUser) {
  localStorage.setItem(getUserKey('uncertainIds', uid), JSON.stringify([...new Set(list || [])]));
}

function getFullHistory(uid = state.currentUser) {
  try { return JSON.parse(localStorage.getItem(getUserKey('full_history', uid)) || '[]'); }
  catch { return []; }
}
function saveFullHistory(list, uid = state.currentUser) {
  localStorage.setItem(getUserKey('full_history', uid), JSON.stringify(Array.isArray(list) ? list : []));
}

function getUnitProgressMap(uid = state.currentUser) {
  try { return JSON.parse(localStorage.getItem(getUserKey('unitProgress', uid)) || '{}'); }
  catch { return {}; }
}
function saveUnitProgress(unitId, index) {
  if (!unitId) return;
  const map = getUnitProgressMap();
  map[unitId] = { index, updatedAt: new Date().toISOString() };
  localStorage.setItem(getUserKey('unitProgress'), JSON.stringify(map));
}

function mergeFullHistory(localHistory, remoteHistory) {
  const loc = Array.isArray(localHistory) ? localHistory : [];
  const rem = Array.isArray(remoteHistory) ? remoteHistory : [];
  if (rem.length === 0) return loc.slice(0, 50);
  if (loc.length === 0) return rem.slice(0, 50);
  const seen = new Set();
  const combined = [];
  for (const item of [...loc, ...rem]) {
    if (!item || typeof item !== 'object') continue;
    const key = `${item.date || ''}_${item.title || ''}_${item.total || 0}_${item.score || 0}`;
    if (!seen.has(key)) {
      seen.add(key);
      combined.push(item);
    }
  }
  return combined.slice(0, 50);
}

function mergeUnitProgress(localMap, remoteMap) {
  const loc = (localMap && typeof localMap === 'object' && !Array.isArray(localMap)) ? localMap : {};
  const rem = (remoteMap && typeof remoteMap === 'object' && !Array.isArray(remoteMap)) ? remoteMap : {};
  const out = { ...rem };
  for (const [unitId, entry] of Object.entries(loc)) {
    if (!entry || typeof entry !== 'object') continue;
    const remEntry = out[unitId];
    if (!remEntry || typeof remEntry !== 'object') {
      out[unitId] = entry;
      continue;
    }
    const locTs = hasMistakeSyncCore() ? MistakeSyncCore.normalizeTimestamp(entry.updatedAt) : (Date.parse(entry.updatedAt) || 0);
    const remTs = hasMistakeSyncCore() ? MistakeSyncCore.normalizeTimestamp(remEntry.updatedAt) : (Date.parse(remEntry.updatedAt) || 0);
    if (locTs >= remTs) {
      out[unitId] = entry;
    }
  }
  return out;
}

function loadUserStatsSummary(uid) {
  const bank = getCleanBank();
  const eb = getErrorBook(uid);
  const ms = getMasteredIds(uid);
  const fh = getFullHistory(uid);
  const mastered = bank.filter(q => ms.includes(q.id) && !eb.includes(q.id)).length;
  const pct = bank.length > 0 ? Math.round((mastered / bank.length) * 100) : 0;
  return { errCount: eb.length, mastered, pct, sessions: fh.length };
}

const hasSyncedOnceMap = {};
let cloudTimer = null;
function scheduleCloudPush() {
  if (!state.cloudDbUrl) return;
  if (cloudTimer) clearTimeout(cloudTimer);
  cloudTimer = setTimeout(() => pushToCloud(state.currentUser), 1000);
}

function buildLocalSnapshot(uid = state.currentUser) {
  return {
    updatedAt: getLocalUpdatedAt(uid),
    mistakeState: getMistakeState(uid),
    errorBook: getErrorBook(uid),
    errorCounts: getErrorCounts(uid),
    correctCounts: getCorrectCounts(uid),
    masteredIds: getMasteredIds(uid),
    uncertainIds: getSlowIds(uid),
    full_history: getFullHistory(uid),
    unitProgress: getUnitProgressMap(uid)
  };
}

function hasLocalLearningData(uid = state.currentUser) {
  const snap = buildLocalSnapshot(uid);
  if (hasMistakeSyncCore() && typeof MistakeSyncCore.isSnapshotEmpty === 'function') {
    return !MistakeSyncCore.isSnapshotEmpty(snap, { errorBookKey: 'errorBook', stateKey: 'mistakeState' });
  }
  return (
    snap.errorBook.length > 0 ||
    Object.keys(snap.mistakeState).length > 0 ||
    Object.keys(snap.errorCounts).length > 0 ||
    Object.keys(snap.correctCounts).length > 0 ||
    snap.masteredIds.length > 0 ||
    snap.uncertainIds.length > 0 ||
    snap.full_history.length > 0 ||
    Object.keys(snap.unitProgress).length > 0
  );
}

function applySyncResultToLocal(uid, res, localSnap, remoteData) {
  const isRemoteReset = res.reason === 'remote_reset';
  const nextState = res.mistakeState || {};
  const nextEB = Array.isArray(res.errorBook) ? res.errorBook : [];
  const ebSet = new Set(nextEB);

  saveMistakeState(nextState, uid);
  saveErrorBook(nextEB, uid);

  if (isRemoteReset) {
    saveErrorCounts((res.data && res.data.errorCounts) || {}, uid);
    saveCorrectCounts((res.data && res.data.correctCounts) || {}, uid);
    const resetMS = (Array.isArray(res.data && res.data.masteredIds) ? res.data.masteredIds : []).filter(id => !ebSet.has(id));
    saveMasteredIds(resetMS, uid);
    saveSlowIds(Array.isArray(res.data && res.data.uncertainIds) ? res.data.uncertainIds : [], uid);
    saveFullHistory(Array.isArray(res.data && res.data.full_history) ? res.data.full_history : [], uid);
    localStorage.setItem(getUserKey('unitProgress', uid), JSON.stringify((res.data && res.data.unitProgress) || {}));
  } else {
    saveErrorCounts((res.data && res.data.errorCounts) || localSnap.errorCounts || {}, uid);
    saveCorrectCounts((res.data && res.data.correctCounts) || localSnap.correctCounts || {}, uid);

    const locMS = Array.isArray(localSnap.masteredIds) ? localSnap.masteredIds : [];
    const remMS = Array.isArray(remoteData && remoteData.masteredIds) ? remoteData.masteredIds : [];
    const mergedMS = [...new Set([...locMS, ...remMS])].filter(id => !ebSet.has(id));
    saveMasteredIds(mergedMS, uid);

    const msSet = new Set(mergedMS);
    const locSL = Array.isArray(localSnap.uncertainIds) ? localSnap.uncertainIds : [];
    const remSL = Array.isArray(remoteData && remoteData.uncertainIds) ? remoteData.uncertainIds : [];
    const mergedSL = [...new Set([...locSL, ...remSL])].filter(id => !msSet.has(id) && !(nextState[id] && nextState[id].in === 0));
    saveSlowIds(mergedSL, uid);

    const mergedHistory = mergeFullHistory(localSnap.full_history, remoteData && remoteData.full_history);
    saveFullHistory(mergedHistory, uid);

    const mergedProgress = mergeUnitProgress(localSnap.unitProgress, remoteData && remoteData.unitProgress);
    localStorage.setItem(getUserKey('unitProgress', uid), JSON.stringify(mergedProgress));
  }

  saveLocalUpdatedAt(res.updatedAt, uid);
}

async function pushToCloud(uid = state.currentUser) {
  if (!state.cloudDbUrl) return;
  const localSnap = buildLocalSnapshot(uid);

  // 空本機防覆蓋守衛：絕不主動將空資料 PUT 蓋掉雲端
  const isEmpty = hasMistakeSyncCore()
    ? MistakeSyncCore.isSnapshotEmpty(localSnap, { errorBookKey: 'errorBook', stateKey: 'mistakeState' })
    : !hasLocalLearningData(uid);
  if (isEmpty) return;

  const base = state.cloudDbUrl.replace(/\/+$/, '');
  const url = `${base}/g5_chinese_users/${uid}.json`;
  try {
    // 守衛 2：syncBeforePush — 先 GET 雲端資料進行 CRDT 合併再決定是否 PUT
    const getRes = await fetch(url);
    if (!getRes.ok) return;
    const fetched = await getRes.json();
    const remoteData = (fetched && typeof fetched === 'object') ? fetched : null;

    let payload;
    if (hasMistakeSyncCore()) {
      const res = MistakeSyncCore.syncMistakePayload(localSnap, remoteData, {
        errorBookKey: 'errorBook',
        stateKey: 'mistakeState',
        countKeys: ['errorCounts', 'correctCounts']
      });
      applySyncResultToLocal(uid, res, localSnap, remoteData);
      hasSyncedOnceMap[uid] = true;
      updateNavBadge();

      if (res.action === 'pull') {
        return;
      }

      const nextHist = getFullHistory(uid);
      const remoteHist = remoteData && Array.isArray(remoteData.full_history) ? remoteData.full_history : [];
      const remoteTopKey = remoteHist[0] ? `${remoteHist[0].date || ''}_${remoteHist[0].title || ''}` : '';
      const nextTopKey = nextHist[0] ? `${nextHist[0].date || ''}_${nextHist[0].title || ''}` : '';
      const needsHistoryPush = res.reason !== 'remote_reset' &&
        (nextHist.length > remoteHist.length || (nextHist.length > 0 && nextTopKey !== remoteTopKey));

      if (res.action === 'noop' && remoteData && !needsHistoryPush) {
        return;
      }

      const finalUpdatedAt = res.updatedAt || getLocalUpdatedAt(uid) || Date.now();
      if (!res.updatedAt && finalUpdatedAt) {
        saveLocalUpdatedAt(finalUpdatedAt, uid);
      }

      payload = {
        updatedAt: finalUpdatedAt,
        mistakeState: res.mistakeState || {},
        errorBook: res.errorBook || [],
        errorCounts: (res.data && res.data.errorCounts) || getErrorCounts(uid),
        correctCounts: (res.data && res.data.correctCounts) || getCorrectCounts(uid),
        masteredIds: getMasteredIds(uid),
        uncertainIds: getSlowIds(uid),
        full_history: nextHist,
        unitProgress: getUnitProgressMap(uid)
      };
      if (res.data && res.data.resetAt) {
        payload.resetAt = res.data.resetAt;
      }
    } else {
      payload = {
        updatedAt: localSnap.updatedAt || Date.now(),
        mistakeState: localSnap.mistakeState || {},
        errorBook: localSnap.errorBook || [],
        errorCounts: localSnap.errorCounts || {},
        correctCounts: localSnap.correctCounts || {},
        masteredIds: localSnap.masteredIds || [],
        uncertainIds: localSnap.uncertainIds || [],
        full_history: localSnap.full_history || [],
        unitProgress: localSnap.unitProgress || {}
      };
    }

    await fetch(url, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
  } catch (e) {}
}

async function syncFromCloud(uid = state.currentUser, notify = false) {
  if (!state.cloudDbUrl) return;
  const base = state.cloudDbUrl.replace(/\/+$/, '');
  try {
    const resFetch = await fetch(`${base}/g5_chinese_users/${uid}.json`);
    if (!resFetch.ok) throw new Error('HTTP ' + resFetch.status);
    const data = await resFetch.json();
    const localSnap = buildLocalSnapshot(uid);

    if (data && typeof data === 'object') {
      if (hasMistakeSyncCore()) {
        const res = MistakeSyncCore.syncMistakePayload(localSnap, data, {
          errorBookKey: 'errorBook',
          stateKey: 'mistakeState',
          countKeys: ['errorCounts', 'correctCounts']
        });
        applySyncResultToLocal(uid, res, localSnap, data);
        hasSyncedOnceMap[uid] = true;
        if (res.action === 'merge_push' || res.action === 'push') {
          await pushToCloud(uid);
        }
      } else {
        hasSyncedOnceMap[uid] = true;
      }

      updateNavBadge();
      if (state.view === 'dashboard') renderDashboardView();
      if (state.view === 'quiz') renderQuizQuestion();
      if (state.view === 'error_book') renderErrorBookView(state.errorFilterUnit, state.errorFilterTopic);
      if (notify) showToast('✅ 已從雲端同步最新累積學習次數！');
    } else {
      hasSyncedOnceMap[uid] = true;
      const isEmpty = hasMistakeSyncCore()
        ? MistakeSyncCore.isSnapshotEmpty(localSnap, { errorBookKey: 'errorBook', stateKey: 'mistakeState' })
        : !hasLocalLearningData(uid);
      if (!isEmpty) {
        await pushToCloud(uid);
        if (notify) showToast('☁️ 已將本機進度備份至雲端！');
      } else {
        if (notify) showToast('☁️ 雲端與本機皆尚無紀錄');
      }
    }
  } catch (e) {
    if (notify) showToast('⚠️ 雲端連線失敗，目前使用本機儲存');
  }
}

// ============================================================================
// 做法 B：自給自足日誌（給 AI 診斷分析，不依賴本機 data.js）
// ============================================================================
function buildSlimLogEntry(q, resultState, chosenOpt, userText, durationSec) {
  let optsStr = '';
  if (q.type === 'mcq' && Array.isArray(q.options)) {
    optsStr = q.options.map(o => {
      const lbl = o.label ? `[${o.label}] ` : '';
      const star = o.isCorrect ? '*' : '';
      return `${lbl}${o.text}${star}`;
    }).join(' | ');
  } else {
    optsStr = `手寫正解: ${q.correctAnswer || ''}`;
  }

  let studentAns = '';
  if (chosenOpt) {
    studentAns = (chosenOpt.label ? `[${chosenOpt.label}] ` : '') + (chosenOpt.text || '');
  } else {
    studentAns = userText || (resultState === 'ok' ? '全對秒殺' : resultState === 'slow' ? '寫對想很久' : '寫錯');
  }

  const nowMs = Date.now();
  const nowStr = (window.AIExportCore && window.AIExportCore.formatTaipeiTime)
    ? window.AIExportCore.formatTaipeiTime(nowMs)
    : new Date(nowMs).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false });
  const pObj = getPassageObj(q);
  const correctAns = q.type === 'mcq' && Array.isArray(q.options)
    ? (q.options.find(o => o.isCorrect)?.text || '')
    : (q.correctAnswer || '');

  const extra = {
    code: q.code || '',
    dom: q.domain || '',
    tags: Array.isArray(q.tags) ? q.tags : [],
    tgts: Array.isArray(q.targets) ? q.targets : []
  };
  if (pObj && pObj.text) {
    extra.pId = q.passageId;
    extra.pTitle = pObj.title || '';
    extra.pTxt = pObj.text.length > 420 ? pObj.text.slice(0, 420) + '…' : pObj.text;
  }

  if (window.AIExportCore && typeof window.AIExportCore.createSlimLogEntry === 'function') {
    return window.AIExportCore.createSlimLogEntry({
      ts: nowMs,
      t: nowStr,
      subj: 'g5_chinese',
      id: q.id,
      unit: q.lessonId || '',
      cat: q.category || q.batch || '',
      sch: q.school || '單元特訓',
      q: formatPlainStem(q.question),
      opts: optsStr,
      correct: correctAns,
      ans: studentAns,
      res: resultState,
      sec: durationSec || 1,
      trap: q.trap || '',
      concept: (q.detail4D && q.detail4D.examPurpose) || '',
      extra
    });
  }

  const logEntry = {
    v: 2,
    ts: nowMs,
    t: nowStr,
    subj: 'g5_chinese',
    id: q.id,
    unit: q.lessonId || '',
    code: extra.code,
    dom: extra.dom,
    tags: extra.tags,
    tgts: extra.tgts,
    sch: q.school || '單元特訓',
    cat: q.category || q.batch || '',
    q: formatPlainStem(q.question),
    opts: optsStr,
    correct: correctAns,
    ans: studentAns,
    res: resultState, // 'ok' | 'slow' | 'bad'
    sec: durationSec || 1,
    trap: q.trap || '',
    concept: (q.detail4D && q.detail4D.examPurpose) || ''
  };
  if (extra.pId) {
    logEntry.pId = extra.pId;
    logEntry.pTitle = extra.pTitle;
    logEntry.pTxt = extra.pTxt;
  }
  return logEntry;
}

async function pushSlimLogToCloud(q, resultState, chosenOpt, userText, durationSec) {
  const entry = buildSlimLogEntry(q, resultState, chosenOpt, userText, durationSec);

  // 1. 本地輕量快取最近 200 筆流水日誌（供匯出與離線分析）
  try {
    const raw = localStorage.getItem(getUserKey('recent_answer_logs')) || '[]';
    const arr = JSON.parse(raw);
    arr.unshift(entry);
    if (arr.length > 200) arr.length = 200;
    localStorage.setItem(getUserKey('recent_answer_logs'), JSON.stringify(arr));
  } catch (e) {}

  // 2. 獨立日誌節點直推雲端（只寫不讀，避免消耗同步頻寬）
  if (!state.cloudDbUrl) return;
  const base = state.cloudDbUrl.replace(/\/+$/, '');
  const uid = state.currentUser;
  const logKey = `${entry.ts || Date.now()}_${q.id}`;
  try {
    await fetch(`${base}/g5_chinese_logs/${uid}/${logKey}.json`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry)
    });
  } catch (e) {}
}

function switchUser(uid) {
  if (!USERS.some(u => u.id === uid)) return;
  state.currentUser = uid;
  localStorage.setItem(ACTIVE_USER_KEY, uid);
  updateNavUserUI();
  updateNavBadge();
  syncFromCloud(uid, false);
  state.view = 'dashboard';
  renderDashboardView();
  showToast(`已切換為：${getCurrentUserObj().icon} ${getCurrentUserObj().name}`);
}

function resetTestUser(uid) {
  const uObj = USERS.find(x => x.id === uid);
  if (!uObj || !uObj.isTest) {
    showToast('🔒 正式學員 HUGO 資料受保護，禁止清空！');
    return;
  }
  ['errorBook', 'mistakeState', 'updatedAt', 'errorCounts', 'correctCounts', 'masteredIds', 'uncertainIds', 'full_history', 'unitProgress', 'recent_answer_logs'].forEach(k => {
    localStorage.removeItem(getUserKey(k, uid));
  });
  delete hasSyncedOnceMap[uid];
  if (state.cloudDbUrl) {
    const base = state.cloudDbUrl.replace(/\/+$/, '');
    fetch(`${base}/g5_chinese_users/${uid}.json`, { method: 'DELETE' }).catch(() => {});
    fetch(`${base}/g5_chinese_logs/${uid}.json`, { method: 'DELETE' }).catch(() => {});
  }
  updateNavBadge();
  if (state.view === 'dashboard') renderDashboardView();
  showToast(`🧹 已清空測試帳號【${uObj.name}】的所有紀錄`);
}

// ============================================================================
// 2. 介面共用輔助 (Toast、Topbar、Lightbox、帳號設定彈窗、QR Code)
// ============================================================================
let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

function updateNavBadge() {
  const badge = document.getElementById('nav-error-count');
  if (!badge) return;
  const cnt = getErrorBook().length;
  badge.textContent = cnt;
  if (cnt === 0) badge.classList.add('zero');
  else badge.classList.remove('zero');
}

function updateNavUserUI() {
  const curUser = getCurrentUserObj();
  const btn = document.getElementById('nav-user');
  const iconEl = document.getElementById('nav-user-icon');
  const nameEl = document.getElementById('nav-user-name');
  if (iconEl) iconEl.textContent = curUser.icon;
  if (nameEl) nameEl.textContent = curUser.name;
  if (btn) {
    btn.style.borderColor = curUser.color;
    btn.style.background = curUser.bg;
    btn.style.color = curUser.color;
  }
}

function getCleanBank() {
  return (typeof QUESTION_BANK !== 'undefined' ? QUESTION_BANK : []).filter(Boolean);
}

function getCleanPassages() {
  return (typeof PASSAGES !== 'undefined' && PASSAGES && typeof PASSAGES === 'object') ? PASSAGES : {};
}

function getPassageObj(q) {
  if (!q || !q.passageId) return null;
  return getCleanPassages()[q.passageId] || null;
}

function syncFontToggleButton() {
  if (typeof document === 'undefined') return;
  const fontBtn = document.getElementById('btn-toggle-font-scale');
  if (fontBtn) {
    const pct = Math.round((fontCtrl ? fontCtrl.getScale() : (state.fontScale === 'lg' ? 1.3 : 1)) * 100);
    fontBtn.textContent = `🔤 字級 ${pct}%`;
  }
}

function applyFontScale() {
  if (fontCtrl && typeof fontCtrl.getScale === 'function') {
    state.fontScale = fontCtrl.getScale() >= 1.25 ? 'lg' : 'normal';
    fontCtrl.apply();
  } else if (typeof document !== 'undefined' && document.body && document.body.classList) {
    document.body.classList.toggle('font-scale-lg', state.fontScale === 'lg');
  }
  syncFontToggleButton();
}

function toggleFontScale() {
  if (fontCtrl && typeof fontCtrl.setScale === 'function') {
    const nextVal = fontCtrl.getScale() >= 1.25 ? 1 : 1.3;
    fontCtrl.setScale(nextVal, true);
    state.fontScale = fontCtrl.getScale() >= 1.25 ? 'lg' : 'normal';
    syncFontToggleButton();
    return;
  }
  state.fontScale = state.fontScale === 'lg' ? 'normal' : 'lg';
  try { localStorage.setItem(FONT_SCALE_KEY, state.fontScale); } catch (e) {}
  applyFontScale();
  if (state.view === 'quiz') {
    renderQuizQuestion();
  }
  showToast(state.fontScale === 'lg' ? '🔤 已切換為放大閱讀字體' : '🔤 已恢復標準閱讀字體');
}

function orderPassageGroupsInPool(pool) {
  if (!Array.isArray(pool) || pool.length <= 1) return pool;
  const byPid = new Map();
  pool.forEach(q => {
    if (q && q.passageId) {
      if (!byPid.has(q.passageId)) byPid.set(q.passageId, []);
      byPid.get(q.passageId).push(q);
    }
  });
  const seen = new Set();
  const ordered = [];
  for (const q of pool) {
    if (!q || seen.has(q.id)) continue;
    if (q.passageId && byPid.get(q.passageId).length > 1) {
      const grp = [...byPid.get(q.passageId)].sort((a, b) => (a.passageOrder || 0) - (b.passageOrder || 0));
      for (const item of grp) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          ordered.push(item);
        }
      }
    } else {
      seen.add(q.id);
      ordered.push(q);
    }
  }
  return ordered;
}

function getActivePassageGroup(questions, idx) {
  const q = questions[idx];
  if (!q) return { startIdx: idx, endIdx: idx, items: [], isGroup: false, passage: null, passageKind: '' };
  const passage = getPassageObj(q);
  if (!q.passageId) {
    return { startIdx: idx, endIdx: idx, items: [q], isGroup: false, passage: null, passageKind: '' };
  }
  let startIdx = idx;
  while (startIdx > 0 && questions[startIdx - 1] && questions[startIdx - 1].passageId === q.passageId) startIdx--;
  let endIdx = idx;
  while (endIdx < questions.length - 1 && questions[endIdx + 1] && questions[endIdx + 1].passageId === q.passageId) endIdx++;
  const items = questions.slice(startIdx, endIdx + 1);
  return {
    startIdx,
    endIdx,
    passageId: q.passageId,
    passageKind: q.passageKind || (passage && passage.kind) || 'reading',
    passage,
    items,
    isGroup: items.length > 1
  };
}

function expandPassageGroupInSession(passageId) {
  if (!passageId) return;
  const bank = getCleanBank();
  const fullGroup = bank
    .filter(x => x.passageId === passageId)
    .sort((a, b) => (a.passageOrder || 0) - (b.passageOrder || 0));
  if (fullGroup.length <= 1) return;

  fullGroup.forEach(item => {
    if (item.type === 'mcq' && Array.isArray(item.options) && !state.optionOrders[item.id]) {
      state.optionOrders[item.id] = (isExamUnitId(item.lessonId) || item.options.length > 4)
        ? [...item.options]
        : [...item.options].sort(() => Math.random() - 0.5);
    }
  });

  const existingIds = new Set(fullGroup.map(x => x.id));
  const curIdx = state.quizQuestions.findIndex(x => x && x.passageId === passageId);
  const insertAt = curIdx >= 0 ? curIdx : state.quizIndex;
  const filtered = [];
  let inserted = false;
  state.quizQuestions.forEach((item, i) => {
    if (i === insertAt && !inserted) {
      filtered.push(...fullGroup);
      inserted = true;
    }
    if (!existingIds.has(item.id)) filtered.push(item);
  });
  if (!inserted) filtered.push(...fullGroup);

  state.quizQuestions = (typeof window !== 'undefined' && window.BoardSortCore)
    ? window.BoardSortCore.attachOrigNo(filtered)
    : filtered;
  state.quizIndex = state.quizQuestions.findIndex(x => x.passageId === passageId);
  state.groupRevealed[passageId] = false;
  state.passageCollapsed = false;
  renderQuizQuestion();
  showToast(`📖 已展開同組全部 ${fullGroup.length} 題`);
}

function isExamUnitId(unitId) {
  if (!unitId) return false;
  const u = typeof LESSONS !== 'undefined' ? LESSONS.find(x => x.id === unitId) : null;
  return !!(u && u.isExam) || String(unitId).startsWith('EXAM_');
}

function belongsToUnit(q, unitId) {
  if (!q || !unitId) return false;
  if (q.lessonId === unitId) return true;
  return Array.isArray(q.lessonRefs) && q.lessonRefs.includes(unitId);
}

function getSelectedSchool(unitId) {
  if (!unitId) return 'ALL';
  return (state.examSchools && state.examSchools[unitId]) || 'ALL';
}

function setSelectedSchool(unitId, schoolVal) {
  if (!unitId) return;
  if (!state.examSchools) state.examSchools = {};
  state.examSchools[unitId] = schoolVal || 'ALL';
}

function getExamSchoolsList(unitId = 'EXAM_FINAL') {
  const bank = filterQuestionsByDifficulty(getCleanBank().filter(q => q.lessonId === unitId));
  const map = {};
  bank.forEach(q => {
    if (q.school) map[q.school] = (map[q.school] || 0) + 1;
  });
  const schoolCount = Object.keys(map).length;
  const list = [{ id: 'ALL', shortName: `🏫 全部 ${schoolCount} 校合輯`, count: bank.length }];
  Object.keys(map).forEach(s => {
    list.push({ id: s, shortName: `🏫 ${s}`, count: map[s] });
  });
  return list;
}

function stripStemNumber(text) {
  if (typeof window !== 'undefined' && window.PrintQRCore && typeof window.PrintQRCore.stripLeadingQuestionNumber === 'function') {
    return window.PrintQRCore.stripLeadingQuestionNumber(text);
  }
  return String(text == null ? '' : text).replace(/^\s*\d+[.．]\s+/, '');
}

function formatPlainStem(questionText) {
  return stripStemNumber(questionText).replace(/\[\[(國字|注音):(.*?):(.*?)\]\]/g, '【$2 ➔ ？】');
}

function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const TRAP_CODE_LABELS = {
  CHN_RADICAL_CONFUSE: '部首形旁混淆',
  CHN_HOMOPHONE_TRAP: '同音錯別字',
  CHN_POLYPHONE_MIX: '多音審訂混讀',
  CHN_IDIOM_LITERAL: '成語望文生義',
  CHN_TONE_MISUSE: '褒貶語境誤用',
  CHN_SEMANTIC_DRIFT: '詞義語境滑動',
  CHN_RHETORIC_SWAP: '修辭手法錯配',
  CHN_PUNC_MISREAD: '標點作用誤判',
  CHN_STRUCTURE_BLIND: '結構段旨誤讀',
  CHN_CONTEXT_OVERINFER: '過度推論腦補'
};

function renderLevelBadge(q) {
  if (!q || !q.level) return '';
  const lv = Number(q.level);
  if (lv <= 3) return `<span class="tag level-badge basic">🟢 基礎 L${lv}</span>`;
  if (lv <= 6) return `<span class="tag level-badge turn">🟡 轉彎 L${lv}</span>`;
  return `<span class="tag level-badge deep">🔴 素養 L${lv}</span>`;
}

function renderVisualBlockHtml(visual) {
  if (!visual || !visual.kind) return '';
  const titleHtml = visual.title ? `<div class="vis-title">${escapeHtml(visual.title)}</div>` : '';

  if (visual.kind === 'radical_matrix' && Array.isArray(visual.items)) {
    const cards = visual.items.map(it => `
      <div class="radical-card ${it.highlight ? 'is-target' : ''}">
        <div class="rad-char font-kai">${escapeHtml(it.char)}</div>
        <div class="rad-part">${escapeHtml(it.radical || '')}</div>
        <div class="rad-mean">${escapeHtml(it.meaning || '')}</div>
      </div>
    `).join('');
    return `<div class="vis-block">${titleHtml}<div class="radical-grid">${cards}</div></div>`;
  }

  if (visual.kind === 'idiom_traffic' && Array.isArray(visual.items)) {
    const rows = visual.items.map(it => {
      const st = it.status === 'ok' ? 'ok' : it.status === 'bad' ? 'bad' : 'warn';
      const dot = st === 'ok' ? '🟢' : st === 'bad' ? '🔴' : '🟡';
      return `
        <div class="traffic-row ${st}">
          <span class="traffic-lbl">${dot} ${escapeHtml(it.label || '')}</span>
          <span class="traffic-ex">${escapeHtml(it.example || '')}</span>
        </div>
      `;
    }).join('');
    return `<div class="vis-block">${titleHtml}<div class="traffic-list">${rows}</div></div>`;
  }

  if (visual.kind === 'structure_flow' && Array.isArray(visual.nodes)) {
    const nodesHtml = visual.nodes.map((nd, idx) => `
      ${idx > 0 ? '<span class="flow-arrow" aria-hidden="true">➔</span>' : ''}
      <div class="flow-node">
        <span class="flow-lbl">${escapeHtml(nd.label || '')}</span>
        <span class="flow-txt">${escapeHtml(nd.text || '')}</span>
      </div>
    `).join('');
    return `<div class="vis-block">${titleHtml}<div class="flow-strip">${nodesHtml}</div></div>`;
  }

  return '';
}

function render4DExplanationHtml(q, orderedOptions = []) {
  const d4 = q && q.detail4D;
  if (!d4) return '';
  const ext = q.extensionStudy || null;
  const letters = ['A', 'B', 'C', 'D'];

  const stepsHtml = Array.isArray(d4.steps)
    ? d4.steps.map(s => `<li>${escapeHtml(s)}</li>`).join('')
    : '';
  const visualHtml = renderVisualBlockHtml(d4.visual);

  let d3Html = '';
  if (q.type === 'mcq' && Array.isArray(orderedOptions) && orderedOptions.length > 0) {
    const dMap = d4.distractorAnalysis || {};
    const items = orderedOptions.map((opt, idx) => {
      const badge = opt.label || letters[idx] || (idx + 1);
      if (opt.isCorrect) {
        return `<li class="d3-ok"><b>(${escapeHtml(badge)}) ${escapeHtml(opt.text)}</b>：✅ ${escapeHtml(opt.explanation || '正解！')}</li>`;
      }
      const codeLabel = opt.trapCode ? (TRAP_CODE_LABELS[opt.trapCode] || opt.trapCode) : '';
      const reason = dMap[opt.text] || opt.explanation || '';
      return `
        <li class="d3-bad">
          <b>(${escapeHtml(badge)}) ${escapeHtml(opt.text)}</b>
          ${codeLabel ? `<span class="trap-code-chip">${escapeHtml(codeLabel)}</span>` : ''}
          ：❌ ${escapeHtml(reason)}
        </li>
      `;
    }).join('');
    d3Html = `<ol class="d3-list">${items}</ol>`;
  } else if (Array.isArray(d4.commonTraps) && d4.commonTraps.length > 0) {
    d3Html = `<ul class="d3-list">${d4.commonTraps.map(t => `<li class="d3-bad">⚠️ ${escapeHtml(t)}</li>`).join('')}</ul>`;
  }

  const extHtml = ext ? `
    <details class="ext-3e-box">
      <summary>🚀 延伸自修重點（考前記憶法則・易混對照・變形預測） ▾</summary>
      <div class="ext-3e-body">
        ${Array.isArray(ext.coreRules) && ext.coreRules.length > 0 ? `
          <div class="ext-sec">
            <h5>🔑 核心法則</h5>
            <ul>${ext.coreRules.map(r => `<li>${escapeHtml(r)}</li>`).join('')}</ul>
          </div>
        ` : ''}
        ${ext.conceptCompare ? `
          <div class="ext-sec">
            <h5>⚖️ 易混雙胞胎對照</h5>
            <p>${escapeHtml(ext.conceptCompare)}</p>
          </div>
        ` : ''}
        ${ext.examVariations ? `
          <div class="ext-sec">
            <h5>🔮 段考變形預測</h5>
            <p>${escapeHtml(ext.examVariations)}</p>
          </div>
        ` : ''}
      </div>
    </details>
  ` : '';

  return `
    <div class="exp-4d-grid">
      <div class="exp-row exp-purpose">
        <h4>🎯 D1 命題核心雷達</h4>
        <div>${escapeHtml(d4.examPurpose || '')}</div>
      </div>

      ${(stepsHtml || d4.insight) ? `
        <div class="exp-row exp-steps">
          <h4>📐 D2 破題思考步驟</h4>
          ${stepsHtml ? `<ol class="d2-steps">${stepsHtml}</ol>` : ''}
          ${d4.insight ? `<div class="d2-insight">💡 <b>秒殺口訣：</b>${escapeHtml(d4.insight)}</div>` : ''}
        </div>
      ` : ''}

      ${visualHtml ? `
        <div class="exp-row exp-visual">
          <h4>🧩 D4 視覺化拆解積木</h4>
          ${visualHtml}
        </div>
      ` : ''}

      ${d3Html ? `
        <div class="exp-row exp-distractors">
          <h4>🕵️ D3 迷思抓包與逐項排除</h4>
          ${d3Html}
        </div>
      ` : ''}

      ${extHtml}
    </div>
  `;
}

function parseHandwritingBlanks(questionText) {
  const regex = /\[\[(國字|注音):(.*?):(.*?)\]\]/g;
  const blanks = [];
  let match;
  let idx = 0;
  while ((match = regex.exec(questionText)) !== null) {
    blanks.push({ index: idx++, mode: match[1], prompt: match[2], answer: match[3] });
  }
  return blanks;
}

function makeQRCode(url) {
  if (typeof qrcode === 'undefined') return '';
  try {
    const qr = qrcode(0, 'L');
    qr.addData(url);
    qr.make();
    return qr.createSvgTag({ cellSize: 2, margin: 1 });
  } catch (e) {
    return '';
  }
}

function openLightbox(imgSrc, title = '考卷原圖檢視') {
  let modal = document.getElementById('lightbox-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'lightbox-modal';
    modal.className = 'lightbox-modal';
    document.body.appendChild(modal);
  }
  modal.innerHTML = `
    <div class="lightbox-header">
      <span class="lightbox-title">📷 ${title}</span>
      <button type="button" class="lightbox-close-btn" id="lightbox-close" title="關閉">✕</button>
    </div>
    <div class="lightbox-body" id="lightbox-body">
      <img src="${imgSrc}" alt="${title}">
    </div>
  `;
  modal.style.display = 'flex';
  const closeModal = () => { modal.style.display = 'none'; };
  document.getElementById('lightbox-close').onclick = closeModal;
  modal.onclick = (e) => {
    if (e.target === modal || e.target.id === 'lightbox-body') closeModal();
  };
}

function openUserModal() {
  let modal = document.getElementById('user-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'user-modal';
    modal.className = 'user-modal-backdrop';
    document.body.appendChild(modal);
  }

  const renderModalContent = () => {
    const userCardsHtml = USERS.map(u => {
      const isCurrent = u.id === state.currentUser;
      const st = loadUserStatsSummary(u.id);
      return `
        <div class="user-profile-card ${isCurrent ? 'active' : ''}" style="--u-color: ${u.color}; --u-bg: ${u.bg};">
          <div class="u-card-left" data-pick-user="${u.id}">
            <span class="u-avatar">${u.icon}</span>
            <div class="u-info">
              <div class="u-name-row">
                <b>${u.name}</b>
                <span class="u-role-tag" style="background:${u.bg}; color:${u.color};">${u.role}</span>
                ${isCurrent ? `<span class="u-cur-badge">✔ 使用中</span>` : ''}
              </div>
              <div class="u-stats-row">
                <span>掌握度 <b>${st.pct}%</b> (${st.mastered}題)</span>
                <span>·</span>
                <span class="${st.errCount > 0 ? 'err-txt' : ''}">錯題 <b>${st.errCount}</b></span>
                <span>·</span>
                <span>練習 <b>${st.sessions}</b> 場</span>
              </div>
            </div>
          </div>
          <div class="u-card-actions">
            ${!isCurrent ? `<button type="button" class="btn btn-sm btn-primary" data-pick-user="${u.id}">切換</button>` : ''}
            ${u.isTest ? `
              <button type="button" class="btn btn-sm btn-ghost btn-reset-test" data-reset-user="${u.id}">🧹 清空</button>
            ` : `
              <span class="u-protect-tag">🔒 保護中</span>
            `}
          </div>
        </div>
      `;
    }).join('');

    modal.innerHTML = `
      <div class="user-modal-panel glass" role="dialog" aria-label="切換學習帳號與雲端設定">
        <div class="user-modal-head">
          <div>
            <h3>👥 切換使用人員（錯題本與進度獨立隔離）</h3>
            <p class="muted" style="font-size: 13px; margin: 4px 0 0;">點擊人員即可立即切換，測試帳號可隨時一鍵清空重置，絕不影響 HUGO 的紀錄。</p>
          </div>
          <button type="button" class="btn-close-drawer" id="user-modal-close">✕</button>
        </div>

        <div class="user-cards-list">${userCardsHtml}</div>

        <div class="cloud-sync-box">
          <div class="cloud-sync-head">
            <span>☁️ 跨裝置雲端同步（Firebase Realtime DB）</span>
            <span class="cloud-badge ${state.cloudDbUrl ? 'on' : ''}">${state.cloudDbUrl ? '🟢 已掛載 /g5_chinese_users' : '⚪ 本機獨立儲存'}</span>
          </div>
          <div class="cloud-input-row">
            <input type="url" id="input-cloud-url" placeholder="貼上 https://你的專案.firebasedatabase.app" value="${state.cloudDbUrl || ''}">
            <button type="button" class="btn btn-primary btn-sm" id="btn-save-cloud">儲存並同步</button>
          </div>
          <div class="cloud-sync-hint">
            與數學網頁共用同一組 Firebase 資料庫，國語進度獨立儲存在 <code>/g5_chinese_users/${state.currentUser}.json</code>。
          </div>
        </div>
      </div>
    `;

    document.getElementById('user-modal-close').onclick = () => { modal.style.display = 'none'; };
    modal.querySelectorAll('[data-pick-user]').forEach(el => {
      el.onclick = () => {
        switchUser(el.getAttribute('data-pick-user'));
        modal.style.display = 'none';
      };
    });
    modal.querySelectorAll('[data-reset-user]').forEach(btn => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const uid = btn.getAttribute('data-reset-user');
        const uObj = USERS.find(x => x.id === uid);
        if (uObj && confirm(`確定要清空測試帳號【${uObj.name}】的所有錯題本與練習進度嗎？`)) {
          resetTestUser(uid);
          renderModalContent();
        }
      };
    });

    const saveCloudBtn = document.getElementById('btn-save-cloud');
    if (saveCloudBtn) {
      saveCloudBtn.onclick = async () => {
        const val = (document.getElementById('input-cloud-url')?.value || '').trim();
        state.cloudDbUrl = val;
        localStorage.setItem(CLOUD_SYNC_URL_KEY, val);
        if (val) {
          saveCloudBtn.disabled = true;
          saveCloudBtn.textContent = '同步中...';
          await syncFromCloud(state.currentUser, true);
        }
        renderModalContent();
      };
    }
  };

  modal.onclick = (e) => { if (e.target === modal) modal.style.display = 'none'; };
  renderModalContent();
  modal.style.display = 'flex';
}

// ============================================================================
// 3. 首頁 (Dashboard View) — 完全比照數學網頁精簡開頭與標準尺寸卡片
// ============================================================================
function filterQuestionsByBatches(list) {
  if (!state.selectedBatches || state.selectedBatches.length === 0) return list;
  return list.filter(q => state.selectedBatches.includes(q.batch));
}

function filterQuestionsByDifficulty(list, selectedDiffs = state.selectedDifficulties) {
  const activeDiffs = Array.isArray(selectedDiffs) && selectedDiffs.length > 0 ? selectedDiffs : ALL_DIFF_IDS;
  if (activeDiffs.length === ALL_DIFF_IDS.length) return list;
  const matchers = DIFFICULTY_TIERS.filter(d => activeDiffs.includes(d.id)).map(d => d.match);
  return list.filter(q => matchers.some(fn => fn(q)));
}

function getDifficultyFilterLabel(selectedDiffs = state.selectedDifficulties) {
  const activeDiffs = Array.isArray(selectedDiffs) && selectedDiffs.length > 0 ? selectedDiffs : ALL_DIFF_IDS;
  if (activeDiffs.length >= ALL_DIFF_IDS.length) return '';
  return DIFFICULTY_TIERS.filter(d => activeDiffs.includes(d.id)).map(d => d.short).join(' + ');
}

function syncPrintDiffFromDashboard() {
  const active = (state.selectedDifficulties && state.selectedDifficulties.length > 0)
    ? [...state.selectedDifficulties]
    : [...ALL_DIFF_IDS];
  state.printConfig.difficulties = active;
  if (ALL_DIFF_IDS.every(id => active.includes(id))) {
    state.printConfig.band = 'ALL';
  } else if (active.length === 1 && DIFFICULTY_TIERS.some(d => d.id === active[0])) {
    state.printConfig.band = active[0];
  } else {
    state.printConfig.band = [...active];
  }
  state.printSelectionIds = null;
}

function getUnitStats(unitId) {
  const bank = getCleanBank();
  let all = bank.filter(q => belongsToUnit(q, unitId));
  if (isExamUnitId(unitId)) {
    const selSch = getSelectedSchool(unitId);
    if (selSch !== 'ALL') {
      all = all.filter(q => q.school === selSch);
    }
  }
  const activeBatch = filterQuestionsByBatches(all);
  const batchBase = activeBatch.length > 0 ? activeBatch : all;
  const pool = filterQuestionsByDifficulty(batchBase);
  const eb = getErrorBook();
  const ms = getMasteredIds();
  const errCount = pool.filter(q => eb.includes(q.id)).length;
  const mastered = pool.filter(q => ms.includes(q.id) && !eb.includes(q.id)).length;
  const pct = pool.length > 0 ? Math.round((mastered / pool.length) * 100) : 0;
  const hwCount = pool.filter(q => q.type === 'handwriting').length;
  const examCount = !isExamUnitId(unitId) ? pool.filter(q => q.lessonId === 'EXAM_FINAL').length : 0;
  const baseCount = pool.length - examCount;
  return { total: pool.length, errCount, mastered, pct, hwCount, examCount, baseCount, rawTotal: all.length };
}

function getCleanTopics() {
  return typeof TOPICS !== 'undefined' && Array.isArray(TOPICS) ? TOPICS : [];
}

function getTopicPool(topicId, subFilter = 'ALL') {
  const bank = getCleanBank();
  let list = bank.filter(q => q.domain === topicId || (Array.isArray(q.tags) && q.tags.includes(topicId)));
  if (topicId === 'IDM' && subFilter && subFilter !== 'ALL') {
    if (subFilter === 'CTX') {
      list = list.filter(q => q.subType === 'CTX');
    } else if (subFilter === 'MEAN_CLS') {
      list = list.filter(q => q.subType !== 'CTX');
    }
  }
  return list;
}

function getTopicStats(topicId) {
  const subF = topicId === 'IDM' ? (state.idiomSubFilter || 'ALL') : 'ALL';
  const all = getTopicPool(topicId, subF);
  const activeBatch = filterQuestionsByBatches(all);
  const batchBase = activeBatch.length > 0 ? activeBatch : all;
  const pool = filterQuestionsByDifficulty(batchBase);
  const eb = getErrorBook();
  const ms = getMasteredIds();
  const errCount = pool.filter(q => eb.includes(q.id)).length;
  const mastered = pool.filter(q => ms.includes(q.id) && !eb.includes(q.id)).length;
  const pct = pool.length > 0 ? Math.round((mastered / pool.length) * 100) : 0;
  const hwCount = pool.filter(q => q.type === 'handwriting').length;
  const idmAll = topicId === 'IDM' ? filterQuestionsByDifficulty(getTopicPool('IDM', 'ALL')) : [];
  const idmCtx = topicId === 'IDM' ? filterQuestionsByDifficulty(getTopicPool('IDM', 'CTX')) : [];
  const idmMean = topicId === 'IDM' ? filterQuestionsByDifficulty(getTopicPool('IDM', 'MEAN_CLS')) : [];
  return {
    total: pool.length,
    errCount,
    mastered,
    pct,
    hwCount,
    rawTotal: idmAll.length,
    ctxCount: idmCtx.length,
    meanClsCount: idmMean.length
  };
}

function getGlobalStats() {
  const bank = getCleanBank();
  const activeBatch = filterQuestionsByBatches(bank);
  const active = filterQuestionsByDifficulty(activeBatch.length > 0 ? activeBatch : bank);
  const eb = getErrorBook();
  const ms = getMasteredIds();
  const mastered = active.filter(q => ms.includes(q.id) && !eb.includes(q.id)).length;
  const pct = active.length > 0 ? Math.round((mastered / active.length) * 100) : 0;
  return { total: active.length, mastered, pct, errors: eb.length };
}

function renderDashboardView() {
  state.view = 'dashboard';
  const g = getGlobalStats();
  const curUser = getCurrentUserObj();
  const lessonCount = LESSONS.filter(u => !u.isExam).length;

  const iconMap = {
    '寫國字': '✍️ ',
    '寫注音': '🗣️ ',
    '原本題庫': '📖 ',
    '新題庫擴充': '🚀 ',
    '段考真題': '🏆 '
  };

  const bankForBatches = getCleanBank();
  const availableBatches = ALL_BATCH_TYPES.filter(b => bankForBatches.some(q => q.batch === b));
  const chipsToShow = availableBatches.length > 0 ? availableBatches : ['段考真題'];
  const activeValidBatches = state.selectedBatches.filter(b => chipsToShow.includes(b));
  if (activeValidBatches.length === 0) state.selectedBatches = [...chipsToShow];
  const chipsHtml = chipsToShow.map(b => {
    const on = state.selectedBatches.includes(b);
    return `<button type="button" class="chip ${on ? 'on' : ''}" data-batch="${b}"><span class="dot"></span>${iconMap[b] || ''}${b}</button>`;
  }).join('');

  const batchBaseForDiff = filterQuestionsByBatches(bankForBatches);
  const diffPoolBase = batchBaseForDiff.length > 0 ? batchBaseForDiff : bankForBatches;
  const diffChipsHtml = DIFFICULTY_TIERS.map(d => {
    const on = state.selectedDifficulties.includes(d.id);
    const cnt = diffPoolBase.filter(d.match).length;
    return `<button type="button" class="chip diff-${d.id} ${on ? 'on' : ''}" data-diff-tier="${d.id}">${d.label} <span class="chip-cnt">${cnt}</span></button>`;
  }).join('');

  const unitCardsHtml = LESSONS.map(u => {
    const st = getUnitStats(u.id);
    const isLocked = st.total === 0;
    const isExamUnit = !!u.isExam;
    const unitExamSchools = isExamUnit ? getExamSchoolsList(u.id) : [];
    const schCount = Math.max(0, unitExamSchools.length - 1);
    const curSch = isExamUnit ? getSelectedSchool(u.id) : 'ALL';

    return `
      <article class="unit-card ${isExamUnit ? 'exam-card' : ''} ${isLocked ? 'locked' : ''}" style="--hue: ${u.hue || 250}">
        <span class="u-no">${isExamUnit ? '🏆 段考特訓' : `LESSON ${String(u.no).padStart(2, '0')}`} · ${u.pages || ''}</span>
        <h3>${isExamUnit ? u.title : u.title}</h3>
        <div class="progress" title="掌握度 ${st.pct}%"><i style="width: ${st.pct}%"></i></div>
        <div class="u-meta">
          <span class="tag ${st.pct === 100 ? 'ok' : ''}">掌握 ${st.pct}%</span>
          ${st.errCount > 0 ? `<span class="tag bad">🔥 ${st.errCount} 題待消滅</span>` : ''}
          ${isExamUnit ? `<span class="tag exam-badge">🏆 ${schCount}校全真考卷</span>` : `<span class="tag lv">✍️ 手寫 ${st.hwCount} 題</span>`}
          ${!isExamUnit && st.examCount > 0 ? `<span class="tag exam-badge" title="已併入期末考真題 ${st.examCount} 題（可由頂部『🏆 段考真題』篩選開關）">🏆 段考 ${st.examCount} 題</span>` : ''}
          <span class="tag">${st.total} 題</span>
        </div>

        ${isExamUnit ? `
          <div class="exam-card-quick-select" style="margin-top: 6px;">
            <select class="exam-school-select" data-exam-select="${u.id}" style="width: 100%; padding: 8px 10px; border-radius: 10px; border: 1.5px solid #fcd34d; font-size: 13px; font-weight: 700; color: #78350f; background: #fffdf5; outline: none; cursor: pointer;">
              ${unitExamSchools.map(sch => `<option value="${sch.id}" ${curSch === sch.id ? 'selected' : ''}>${sch.shortName} (${sch.count}題)</option>`).join('')}
            </select>
          </div>
        ` : ''}

        ${st.errCount > 0 ? `
          <div class="u-actions has-errors" style="margin-top: ${isExamUnit ? '10px' : 'auto'};">
            <div class="u-actions-top-row">
              <button class="btn btn-primary" data-start-unit="${u.id}" ${isLocked ? 'disabled' : ''}>
                ${isExamUnit ? '🏆 開始段考' : '開始特訓'}
              </button>
              <button class="btn btn-kill-err" data-kill-unit-errors="${u.id}">
                🔥 消滅錯題 (${st.errCount})
              </button>
            </div>
            <button class="btn btn-ghost btn-block" data-print-unit="${u.id}" ${isLocked ? 'disabled' : ''}>
              🖨️ A4 出卷
            </button>
          </div>
        ` : `
          <div class="u-actions" style="margin-top: ${isExamUnit ? '10px' : 'auto'};">
            <button class="btn btn-primary" data-start-unit="${u.id}" ${isLocked ? 'disabled' : ''}>
              ${isExamUnit ? '🏆 開始段考' : '開始特訓'}
            </button>
            <button class="btn btn-ghost" data-print-unit="${u.id}" ${isLocked ? 'disabled' : ''}>
              🖨️ A4 出卷
            </button>
          </div>
        `}
      </article>
    `;
  }).join('');

  const userSwitcherHtml = `
    <section class="user-switcher-bar glass" style="--active-user-color: ${curUser.color}; --active-user-bg: ${curUser.bg};">
      <div class="user-bar-left">
        <span class="user-bar-label">👤 目前使用人員：</span>
        <div class="user-pills-row">
          ${USERS.map(u => {
            const active = u.id === state.currentUser;
            const st = loadUserStatsSummary(u.id);
            return `
              <button type="button" class="user-pill-btn ${active ? 'active' : ''}" data-quick-user="${u.id}" style="--u-color: ${u.color}; --u-bg: ${u.bg};">
                <span>${u.icon} ${u.name}</span>
                ${st.errCount > 0 ? `<b class="u-err-dot" title="${st.errCount} 題待消滅">${st.errCount}</b>` : ''}
              </button>
            `;
          }).join('')}
        </div>
      </div>
      <div class="user-bar-right">
        ${curUser.isTest ? `
          <span class="test-mode-tag">🧪 測試隔離模式（不影響 HUGO 紀錄）</span>
          <button type="button" class="btn btn-sm btn-ghost btn-clear-cur-test" id="btn-dash-reset-test">🧹 清空 ${curUser.name} 紀錄</button>
        ` : `
          <span class="hugo-mode-tag">🦁 HUGO 正式學習模式（進度保護中）</span>
        `}
        <button type="button" class="btn btn-sm btn-ghost" id="btn-open-user-modal">⚙️ 帳號與雲端</button>
      </div>
    </section>
  `;

  const pDiffs = Array.isArray(state.printConfig.difficulties) && state.printConfig.difficulties.length > 0
    ? state.printConfig.difficulties
    : [...ALL_DIFF_IDS];
  const printDiffChipsHtml = DIFFICULTY_TIERS.map(d => {
    const on = pDiffs.includes(d.id);
    return `<button type="button" class="chip diff-${d.id} ${on ? 'on' : ''}" data-print-diff-tier="${d.id}">${d.label}</button>`;
  }).join('');

  const topicsList = getCleanTopics();
  const topicCardsHtml = topicsList.map(t => {
    const st = getTopicStats(t.id);
    const isLocked = st.total === 0;
    const isHighlight = !!t.isHighlight;

    return `
      <article class="unit-card topic-card ${isHighlight ? 'idiom-highlight-card' : ''} ${isLocked ? 'locked' : ''}" style="--hue: ${t.hue || 250}">
        <span class="u-no">🏷️ 代碼 ${t.id} · ${t.pages || ''}</span>
        <h3>${t.title}</h3>
        <div class="progress" title="掌握度 ${st.pct}%"><i style="width: ${st.pct}%"></i></div>
        <div class="u-meta">
          <span class="tag ${st.pct === 100 ? 'ok' : ''}">掌握 ${st.pct}%</span>
          ${st.errCount > 0 ? `<span class="tag bad">🔥 ${st.errCount} 題待消滅</span>` : ''}
          <span class="tag ${isHighlight ? 'exam-badge' : 'lv'}">${t.badge || ''}</span>
          <span class="tag">${st.total} 題</span>
        </div>

        ${t.id === 'IDM' ? `
          <div class="exam-card-quick-select" style="margin-top: 6px;">
            <select class="exam-school-select idiom-sub-select" data-idiom-sub-select style="width: 100%; padding: 8px 10px; border-radius: 10px; border: 1.5px solid #fcd34d; font-size: 13px; font-weight: 700; color: #78350f; background: #fffdf5; outline: none; cursor: pointer;">
              <option value="ALL" ${state.idiomSubFilter === 'ALL' ? 'selected' : ''}>全部成語特訓 (${st.rawTotal}題)</option>
              <option value="CTX" ${state.idiomSubFilter === 'CTX' ? 'selected' : ''}>段考多選一情境填空 (${st.ctxCount}題)</option>
              <option value="MEAN_CLS" ${state.idiomSubFilter === 'MEAN_CLS' ? 'selected' : ''}>成語釋義・分類・典故 (${st.meanClsCount}題)</option>
            </select>
          </div>
        ` : ''}

        ${st.errCount > 0 ? `
          <div class="u-actions has-errors" style="margin-top: ${t.id === 'IDM' ? '10px' : 'auto'};">
            <div class="u-actions-top-row">
              <button class="btn btn-primary" data-start-topic="${t.id}" ${isLocked ? 'disabled' : ''}>
                ${t.id === 'IDM' ? '🐉 開始挑戰' : '🎯 開始特訓'}
              </button>
              <button class="btn btn-kill-err" data-kill-topic-errors="${t.id}">
                🔥 消滅錯題 (${st.errCount})
              </button>
            </div>
            <button class="btn btn-ghost btn-block" data-print-topic="${t.id}" ${isLocked ? 'disabled' : ''}>
              🖨️ A4 出卷
            </button>
          </div>
        ` : `
          <div class="u-actions" style="margin-top: ${t.id === 'IDM' ? '10px' : 'auto'};">
            <button class="btn btn-primary" data-start-topic="${t.id}" ${isLocked ? 'disabled' : ''}>
              ${t.id === 'IDM' ? '🐉 開始挑戰' : '🎯 開始特訓'}
            </button>
            <button class="btn btn-ghost" data-print-topic="${t.id}" ${isLocked ? 'disabled' : ''}>
              🖨️ A4 出卷
            </button>
          </div>
        `}
      </article>
    `;
  }).join('');

  const app = document.getElementById('app');
  app.innerHTML = `
    <div class="view dashboard">
      ${userSwitcherHtml}
      <section class="glass hero">
        <div>
          <h2>${curUser.icon} ${curUser.name} 的五上國語特訓 <span class="grad">段考滿分天梯</span></h2>
          <div class="filters" style="margin-top: 14px;">
            <span class="label">題庫範圍：</span>
            ${chipsHtml}
          </div>
          <div class="filters difficulty-filters" style="margin-top: 10px;">
            <span class="label">⭐ 星星難度：</span>
            ${diffChipsHtml}
          </div>
        </div>
        <div class="stats">
          <div class="stat pri"><b>${g.pct}%</b><span>全冊掌握度</span></div>
          <div class="stat bad"><b>${g.errors}</b><span>待消滅錯題</span></div>
          <div class="stat ok"><b>${g.total}</b><span>上線題數</span></div>
        </div>
      </section>

      ${g.errors > 0 ? `
        <aside class="banner-error">
          <div>
            <h3>🔥 跨課錯題消滅戰</h3>
            <p>目前累積 ${g.errors} 個弱點題，答對即可徹底移出錯題本！</p>
          </div>
          <button class="btn btn-lg" id="btn-kill-errors">立即消滅錯題</button>
        </aside>
      ` : ''}

      ${topicsList.length > 0 ? `
        <div class="section-title">
          <h2>🎯 國語八大弱點專項挑戰</h2>
          <span class="muted">依考點代碼分類 · 跨課次與段考真題重點突擊（先攻克成語！）</span>
        </div>
        <section class="unit-grid topic-grid">
          ${topicCardsHtml}
        </section>
      ` : ''}

      <div class="section-title">
        <h2>📚 課次進度地圖</h2>
        <span class="muted">翰林版五上 · 第 7～12 課歸屬 + 10 校段考全真題庫</span>
      </div>
      <section class="unit-grid">
        ${unitCardsHtml}
      </section>
    </div>
  `;

  // 綁定批次晶片篩選
  app.querySelectorAll('.chip[data-batch]').forEach(btn => {
    btn.addEventListener('click', () => {
      const b = btn.getAttribute('data-batch');
      const bankNow = getCleanBank();
      const validNow = ALL_BATCH_TYPES.filter(t => bankNow.some(q => q.batch === t));
      const activeNow = state.selectedBatches.filter(t => validNow.includes(t));
      if (state.selectedBatches.includes(b)) {
        if (activeNow.length > 1) {
          state.selectedBatches = state.selectedBatches.filter(x => x !== b);
        } else {
          showToast('至少保留一個有效題庫範圍喔！');
          return;
        }
      } else {
        state.selectedBatches.push(b);
      }
      renderDashboardView();
    });
  });

  // 綁定星星難度晶片篩選
  app.querySelectorAll('.chip[data-diff-tier]').forEach(btn => {
    btn.addEventListener('click', () => {
      const tid = btn.getAttribute('data-diff-tier');
      if (state.selectedDifficulties.includes(tid)) {
        if (state.selectedDifficulties.length > 1) {
          state.selectedDifficulties = state.selectedDifficulties.filter(x => x !== tid);
        } else {
          showToast('至少保留一個難度等級喔！');
          return;
        }
      } else {
        state.selectedDifficulties.push(tid);
      }
      renderDashboardView();
    });
  });

  // 綁定人員快速切換
  app.querySelectorAll('[data-quick-user]').forEach(btn => {
    btn.addEventListener('click', () => switchUser(btn.getAttribute('data-quick-user')));
  });
  const resetTestBtn = document.getElementById('btn-dash-reset-test');
  if (resetTestBtn) {
    resetTestBtn.addEventListener('click', () => {
      if (confirm(`確定要清空測試帳號【${curUser.name}】的所有紀錄嗎？`)) {
        resetTestUser(curUser.id);
      }
    });
  }
  const openModalBtn = document.getElementById('btn-open-user-modal');
  if (openModalBtn) openModalBtn.addEventListener('click', openUserModal);

  // 綁定段考學校下拉選單與成語子題型下拉選單
  app.querySelectorAll('[data-exam-select]').forEach(sel => {
    sel.addEventListener('change', () => {
      const uId = sel.getAttribute('data-exam-select');
      setSelectedSchool(uId, sel.value);
      renderDashboardView();
    });
  });
  app.querySelectorAll('[data-idiom-sub-select]').forEach(sel => {
    sel.addEventListener('change', () => {
      state.idiomSubFilter = sel.value;
      renderDashboardView();
    });
  });

  // 綁定八大弱點專項卡片按鈕
  app.querySelectorAll('[data-start-topic]').forEach(btn => {
    btn.addEventListener('click', () => {
      const tId = btn.getAttribute('data-start-topic');
      startQuiz('topic', tId, tId === 'IDM' ? state.idiomSubFilter : 'ALL');
    });
  });
  app.querySelectorAll('[data-kill-topic-errors]').forEach(btn => {
    btn.addEventListener('click', () => {
      const tId = btn.getAttribute('data-kill-topic-errors');
      startQuiz('topic_errors', tId);
    });
  });
  app.querySelectorAll('[data-print-topic]').forEach(btn => {
    btn.addEventListener('click', () => {
      const tId = btn.getAttribute('data-print-topic');
      state.printConfig.topicId = tId;
      syncPrintDiffFromDashboard();
      renderPrintSetupView();
    });
  });

  // 綁定卡片開始測驗、錯題與列印按鈕
  app.querySelectorAll('[data-start-unit]').forEach(btn => {
    btn.addEventListener('click', () => {
      const uId = btn.getAttribute('data-start-unit');
      startQuiz('unit', uId, getSelectedSchool(uId));
    });
  });
  app.querySelectorAll('[data-kill-unit-errors]').forEach(btn => {
    btn.addEventListener('click', () => {
      const uId = btn.getAttribute('data-kill-unit-errors');
      startQuiz('unit_errors', uId);
    });
  });
  app.querySelectorAll('[data-print-unit]').forEach(btn => {
    btn.addEventListener('click', () => {
      const uId = btn.getAttribute('data-print-unit');
      state.printConfig.topicId = null;
      state.printConfig.unitIds = [uId];
      syncPrintDiffFromDashboard();
      renderPrintSetupView();
    });
  });

  const killAllBtn = document.getElementById('btn-kill-errors');
  if (killAllBtn) {
    killAllBtn.addEventListener('click', () => startQuiz('error_book'));
  }
}

function getBoardSortOpts() {
  const ccMap = getCorrectCounts();
  const ecMap = getErrorCounts();
  const slowSet = new Set(getSlowIds());
  return {
    getStats: q => ({
      ok: (q && ccMap[q.id]) || 0,
      err: (q && ecMap[q.id]) || 0,
      slow: (q && slowSet.has(q.id)) ? 1 : 0
    }),
    getId: q => (q ? q.id : null),
    getGroupKey: q => (q && q.passageId) || null
  };
}

function prepareSortedQuizQuestions(questions, opts) {
  const list = Array.isArray(questions) ? questions : [];
  const o = opts || {};
  if (typeof window !== 'undefined' && window.BoardSortCore) {
    const tagged = window.BoardSortCore.attachOrigNo(list, { force: true });
    if (o.preserveOrder) {
      return tagged;
    }
    return window.BoardSortCore.sortItems(tagged, state.boardSortMode, getBoardSortOpts());
  }
  return list;
}

// ============================================================================
// 4. 作答頁 (Quiz View) — 支援三態回饋、逐字點擊批改、快速跳題、考卷原圖切換
// ============================================================================
function startQuiz(mode, unitId = null, schoolFilter = null) {
  const bank = getCleanBank();
  const eb = getErrorBook();
  let pool = [];
  let nextUnitId = null;
  let nextTopicId = null;

  if (mode === 'error_book') {
    pool = bank.filter(q => eb.includes(q.id));
    state.quizTitle = '🔥 跨課錯題消滅戰';
  } else if (mode === 'filtered_errors' && unitId && typeof unitId === 'object') {
    pool = bank.filter(q => {
      if (!eb.includes(q.id)) return false;
      if (unitId.unit && !belongsToUnit(q, unitId.unit)) return false;
      if (unitId.topic && !(q.domain === unitId.topic || (Array.isArray(q.tags) && q.tags.includes(unitId.topic)))) return false;
      return true;
    });
    const uObj = unitId.unit ? LESSONS.find(x => x.id === unitId.unit) : null;
    const tObj = unitId.topic ? getCleanTopics().find(x => x.id === unitId.topic) : null;
    const parts = [uObj ? uObj.shortTitle || uObj.title : null, tObj ? tObj.shortTitle || tObj.title : null].filter(Boolean);
    state.quizTitle = `🔥 篩選錯題消滅${parts.length ? ' · ' + parts.join(' / ') : ''}`;
    nextUnitId = unitId.unit || null;
    nextTopicId = unitId.topic || null;
  } else if (mode === 'unit_errors') {
    pool = bank.filter(q => belongsToUnit(q, unitId) && eb.includes(q.id));
    const u = LESSONS.find(x => x.id === unitId);
    state.quizTitle = `🔥 ${u ? u.title : unitId} · 錯題消滅`;
    nextUnitId = unitId;
  } else if (mode === 'topic_errors') {
    const allTopic = getTopicPool(unitId, 'ALL');
    pool = allTopic.filter(q => eb.includes(q.id));
    const tObj = getCleanTopics().find(x => x.id === unitId);
    state.quizTitle = `🔥 ${tObj ? tObj.title : unitId} · 錯題消滅`;
    nextTopicId = unitId;
  } else if (mode === 'topic') {
    nextTopicId = unitId;
    const subF = unitId === 'IDM' ? (schoolFilter || state.idiomSubFilter || 'ALL') : 'ALL';
    if (unitId === 'IDM') state.idiomSubFilter = subF;
    const allTopic = getTopicPool(unitId, subF);
    const batchTopic = filterQuestionsByBatches(allTopic);
    pool = filterQuestionsByDifficulty(batchTopic.length > 0 ? batchTopic : allTopic);
    const tObj = getCleanTopics().find(x => x.id === unitId);
    const subLabel = (unitId === 'IDM' && subF !== 'ALL')
      ? (subF === 'CTX' ? ' · 段考多選一填空' : ' · 成語釋義分類典故')
      : '';
    const diffLabel = getDifficultyFilterLabel();
    state.quizTitle = (tObj ? tObj.title : unitId) + subLabel + (diffLabel ? ` · ${diffLabel}` : '');
  } else {
    nextUnitId = unitId;
    const isExam = isExamUnitId(unitId);
    const targetSchool = isExam ? (schoolFilter || getSelectedSchool(unitId)) : 'ALL';
    if (isExam) setSelectedSchool(unitId, targetSchool);
    let allUnit = bank.filter(q => belongsToUnit(q, unitId));
    if (isExam && targetSchool !== 'ALL') {
      allUnit = allUnit.filter(q => q.school === targetSchool);
    }
    if (!isExam) {
      // 強制課本原題排在 1..29，期末段考真題排在 30..N，保障既有斷點續考與題號穩定
      allUnit.sort((a, b) => (a.lessonId === unitId ? 0 : 1) - (b.lessonId === unitId ? 0 : 1));
    }
    const batchUnit = filterQuestionsByBatches(allUnit);
    pool = filterQuestionsByDifficulty(batchUnit.length > 0 ? batchUnit : allUnit);
    const u = LESSONS.find(x => x.id === unitId);
    const diffLabel = getDifficultyFilterLabel();
    state.quizTitle = ((isExam && targetSchool !== 'ALL')
      ? `${u ? u.title : unitId} · ${targetSchool}`
      : (u ? u.title : '國語特訓')) + (diffLabel ? ` · ${diffLabel}` : '');
  }

  if (pool.length === 0) {
    showToast('目前篩選的星等難度內沒有題目，請勾選其他星等！');
    return;
  }

  state.quizPreserveOrder = false;
  pool = prepareSortedQuizQuestions(orderPassageGroupsInPool(pool));

  state.quizMode = mode;
  state.currentUnitId = nextUnitId;
  state.currentTopicId = nextTopicId;
  state.quizQuestions = pool;
  state.quizIndex = 0;
  state.drawerOpen = false;
  state.answers = {};
  state.groupRevealed = {};
  state.passageCollapsed = false;
  state.optionOrders = {};
  state.imgModeQuestions = {};
  state.sessionHistory = [];

  // 檢查斷點續考紀錄
  const progMap = getUnitProgressMap();
  const activeSch = (mode === 'unit' && isExamUnitId(unitId)) ? getSelectedSchool(unitId) : 'ALL';
  const diffSuffix = state.selectedDifficulties.length < ALL_DIFF_IDS.length
    ? `_D_${[...state.selectedDifficulties].sort().join('_')}`
    : '';
  const progKey = (mode === 'unit' && unitId)
    ? (activeSch !== 'ALL' ? `${unitId}_${activeSch}` : unitId) + diffSuffix
    : (mode === 'topic' && unitId)
      ? `TOPIC_${unitId}_${unitId === 'IDM' ? state.idiomSubFilter : 'ALL'}` + diffSuffix
      : null;
  const saved = progKey ? progMap[progKey] : null;
  state.resumeTargetIdx = (state.boardSortMode === 'id' && saved && saved.index > 0 && saved.index < pool.length) ? saved.index : null;

  pool.forEach(q => {
    if (q.type === 'mcq' && Array.isArray(q.options)) {
      state.optionOrders[q.id] = (isExamUnitId(q.lessonId) || q.options.length > 4)
        ? [...q.options]
        : [...q.options].sort(() => Math.random() - 0.5);
    }
  });

  state.view = 'quiz';
  renderQuizQuestion();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function recordQuizAnswer(q, resultState, userText = '', chosenOpt = null, durationSec = 1) {
  const uid = state.currentUser;
  const nowTs = Date.now();
  let eb = getErrorBook(uid);
  let mState = getOrBootstrapMistakeState(uid);
  let ec = getErrorCounts(uid);
  let cc = getCorrectCounts(uid);
  let ms = getMasteredIds(uid);
  let sl = getSlowIds(uid);

  if (resultState === 'ok') {
    cc[q.id] = (cc[q.id] || 0) + 1;
    if (!ms.includes(q.id)) ms.push(q.id);
    sl = sl.filter(id => id !== q.id);
    if (hasMistakeSyncCore()) {
      mState = MistakeSyncCore.removeMistake(mState, q.id, nowTs);
      eb = MistakeSyncCore.deriveErrorBook(mState);
    } else {
      eb = eb.filter(id => id !== q.id);
    }
  } else if (resultState === 'slow') {
    cc[q.id] = (cc[q.id] || 0) + 1;
    if (!sl.includes(q.id)) sl.push(q.id);
    ms = ms.filter(id => id !== q.id);
    if (hasMistakeSyncCore()) {
      mState = MistakeSyncCore.addMistake(mState, q.id, nowTs);
      eb = MistakeSyncCore.deriveErrorBook(mState);
    } else if (!eb.includes(q.id)) {
      eb.push(q.id);
    }
  } else if (resultState === 'bad') {
    ec[q.id] = (ec[q.id] || 0) + 1;
    ms = ms.filter(id => id !== q.id);
    if (hasMistakeSyncCore()) {
      mState = MistakeSyncCore.addMistake(mState, q.id, nowTs);
      eb = MistakeSyncCore.deriveErrorBook(mState);
    } else if (!eb.includes(q.id)) {
      eb.push(q.id);
    }
  }

  saveMistakeState(mState, uid);
  saveErrorBook(eb, uid);
  saveErrorCounts(ec, uid);
  saveCorrectCounts(cc, uid);
  saveMasteredIds(ms, uid);
  saveSlowIds(sl, uid);
  saveLocalUpdatedAt(nowTs, uid);
  scheduleCloudPush();

  // 做法 B：自給自足日誌背景傳輸 (只寫不讀)
  pushSlimLogToCloud(q, resultState, chosenOpt, userText, durationSec);

  const correctAns = q.type === 'handwriting'
    ? q.correctAnswer
    : (q.options.find(o => o.isCorrect)?.text || '');

  const rec = {
    qId: q.id,
    unitId: q.lessonId,
    category: q.category || q.batch,
    result: resultState,
    userText: userText || (resultState === 'ok' ? '👍 全對秒殺' : resultState === 'slow' ? '⏳ 寫對但想很久' : '❌ 我有寫錯'),
    correctAns,
    time: new Date().toISOString()
  };

  const existIdx = state.sessionHistory.findIndex(x => x.qId === q.id);
  if (existIdx >= 0) state.sessionHistory[existIdx] = rec;
  else state.sessionHistory.push(rec);
}

function renderPassagePaneHtml(passageObj, isClozeBank, isCollapsed) {
  if (!passageObj || !passageObj.text) return '';
  const kindLabel = isClozeBank ? '📚 共用選項庫' : '📖 閱讀原文';
  return `
    <aside class="passage-pane ${isCollapsed ? 'collapsed' : ''}" id="quiz-passage-pane">
      <div class="passage-pane-head">
        <div class="passage-pane-title-wrap">
          <span class="tag ${isClozeBank ? 'exam-badge' : 'lv'}">${kindLabel}</span>
          <strong class="passage-title-text">${escapeHtml(passageObj.title || '')}</strong>
        </div>
        <button type="button" class="btn btn-ghost btn-sm passage-mobile-toggle" id="btn-toggle-passage">
          ${isCollapsed ? '展開內容 ▾' : '收合內容 ▴'}
        </button>
      </div>
      <div class="passage-body">${escapeHtml(passageObj.text).replace(/\n/g, '<br>')}</div>
    </aside>
  `;
}

function renderPassageGroupQuizHtml(group, isGroupRevealed) {
  const letters = ['A', 'B', 'C', 'D'];
  const items = group.items || [];
  const pObj = group.passage;

  if (group.passageKind === 'handwriting_story') {
    const segsHtml = items.map((subQ, si) => {
      const globalNo = group.startIdx + si + 1;
      const subAns = state.answers[subQ.id] || {};
      const subRevealed = isGroupRevealed || !!subAns.revealed;
      const wrongBlanks = subAns.wrongBlanks || [];
      let blankCounter = 0;
      const stemBase = subQ.handwritingMode === 'open' ? String(subQ.question || '') : stripStemNumber(subQ.question || '');
      const stemHtml = stemBase.replace(/\[\[(國字|注音):(.*?):(.*?)\]\]/g, (_, mode, prompt, answer) => {
        const bIdx = blankCounter++;
        const isWrong = wrongBlanks.includes(bIdx);
        const statusIcon = subRevealed
          ? (isWrong ? '<span class="hw-blank-status" style="color:#e11d48;">❌</span>' : '<span class="hw-blank-status" style="color:#059669;">✅</span>')
          : '';
        return `
          <span class="hw-inline-blank ${subRevealed ? 'revealed' : ''} ${isWrong ? 'wrong-blank' : ''}"
                data-hw-blank="${bIdx}"
                data-hw-qid="${escapeHtml(subQ.id)}"
                title="${subRevealed ? '點擊可單獨標記此字寫錯或寫對' : '點擊揭曉答案'}">
            <span class="hw-tag">寫${mode}</span>
            <span class="hw-prompt">${prompt}</span>
            <span class="hw-ans font-kai">${subRevealed ? answer : '？'}</span>
            ${statusIcon}
          </span>
        `;
      });
      const stPill = subAns.result === 'ok'
        ? '<span class="tag ok">✅ 全對熟練</span>'
        : subAns.result === 'slow'
        ? '<span class="tag" style="background:#fef3c7;color:#92400e;">⏳ 待複習</span>'
        : subAns.result === 'bad'
        ? '<span class="tag bad">❌ 有錯字</span>'
        : '';

      return `
        <div class="hw-story-seg" data-sub-qid="${escapeHtml(subQ.id)}">
          <div class="hw-story-seg-head">
            <span class="sub-q-num">第 ${si + 1} 段（第 ${globalNo} 題）</span>
            <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
              ${subQ.code ? `<span class="tag code-badge">🏷️ ${escapeHtml(subQ.code)}</span>` : ''}
              ${stPill}
            </div>
          </div>
          <div class="hw-story-seg-body font-kai">${stemHtml}</div>
          ${subRevealed ? `
            <div class="hw-story-seg-fb">
              <div style="font-size:15px;font-weight:800;color:#065f46;margin-bottom:8px;">
                🎯 本段正解：<span class="font-kai" style="font-size:18px;">${escapeHtml(subQ.correctAnswer || '')}</span>
              </div>
              ${(subQ.detail4D || subQ.explanation || subQ.trap) ? `
                <details class="sub-q-details">
                  <summary>💡 查看第 ${si + 1} 段詳解與避坑</summary>
                  <div class="sub-q-details-body">
                    ${subQ.detail4D ? render4DExplanationHtml(subQ) : `
                      ${subQ.explanation ? `<div class="box insight"><h4>💡 字詞解析</h4><div>${subQ.explanation}</div></div>` : ''}
                      ${subQ.trap ? `<div class="box trap"><h4>⚠️ 避坑診斷</h4><div>${subQ.trap}</div></div>` : ''}
                    `}
                  </div>
                </details>
              ` : ''}
              <div class="fb-row">
                <button type="button" class="fb ok ${subAns.result === 'ok' ? 'picked' : subAns.result ? 'dim' : ''}" data-group-fb-qid="${escapeHtml(subQ.id)}" data-fb="ok">
                  <span class="emo">👍</span><span>本段全對</span>
                </button>
                <button type="button" class="fb slow ${subAns.result === 'slow' ? 'picked' : subAns.result ? 'dim' : ''}" data-group-fb-qid="${escapeHtml(subQ.id)}" data-fb="slow">
                  <span class="emo">⏳</span><span>寫對想很久</span>
                </button>
                <button type="button" class="fb bad ${subAns.result === 'bad' ? 'picked' : subAns.result ? 'dim' : ''}" data-group-fb-qid="${escapeHtml(subQ.id)}" data-fb="bad">
                  <span class="emo">❌</span><span>本段有錯字</span>
                </button>
              </div>
            </div>
          ` : ''}
        </div>
      `;
    }).join('');

    const unratedCount = items.filter(it => !(state.answers[it.id] && state.answers[it.id].result)).length;
    return `
      <div class="paper-hint">
        <span>✍️</span>
        <span>${escapeHtml((pObj && pObj.title) || '連貫短文手寫題組')}：請先在紙上寫出各段國字或注音，全部寫完後點下方「一併對答案」！</span>
      </div>
      <div class="hw-story-box">${segsHtml}</div>
      ${!isGroupRevealed ? `
        <div class="group-reveal-bar">
          <button type="button" class="btn btn-primary btn-lg btn-block" id="btn-reveal-group">
            👀 整篇寫好了，一併對答案！（共 ${items.length} 段）
          </button>
        </div>
      ` : `
        <div class="group-summary-banner">
          <span>🎯 整篇答案已揭曉！可點擊上方單字框標記錯字，或完成各段自評。</span>
          ${unratedCount > 0 ? `
            <button type="button" class="btn btn-primary btn-sm" id="btn-group-all-ok">
              ✨ 一鍵標記其餘 ${unratedCount} 段「全對熟練 👍」
            </button>
          ` : ''}
        </div>
      `}
    `;
  }

  // reading / cloze_bank 同頁雙欄題組
  const isClozeBank = group.passageKind === 'cloze_bank';
  let pickedCount = 0;
  let okCount = 0;
  let badCount = 0;

  const subCardsHtml = items.map((subQ, si) => {
    const globalNo = group.startIdx + si + 1;
    const subAns = state.answers[subQ.id] || {};
    const subAnswered = !!subAns.result;
    if (subAns.pendingOptIdx != null || subAnswered) pickedCount++;
    if (subAns.result === 'ok') okCount++;
    else if (subAns.result === 'bad') badCount++;

    const options = state.optionOrders[subQ.id] || subQ.options || [];
    const correctOpt = options.find(o => o.isCorrect);

    const statusBadge = !isGroupRevealed
      ? (subAns.pendingOptIdx != null ? '<span class="tag ok">✔ 已選答案</span>' : '<span class="tag">待作答</span>')
      : subAns.result === 'ok'
      ? '<span class="tag ok">✅ 答對</span>'
      : subAns.result === 'slow'
      ? '<span class="tag" style="background:#fef3c7;color:#92400e;">⏳ 想很久</span>'
      : subAns.result === 'bad'
      ? '<span class="tag bad">❌ 答錯</span>'
      : '<span class="tag">點擊補答</span>';

    const optsHtml = options.map((opt, oIdx) => {
      let stateCls = '';
      if (isGroupRevealed && subAnswered) {
        if (opt.isCorrect) stateCls = 'opt-correct';
        else if (subAns.selectedOptionText === opt.text && !opt.isCorrect) stateCls = 'opt-wrong';
        else stateCls = 'opt-dim';
      } else if (subAns.pendingOptIdx === oIdx) {
        stateCls = 'opt-selected-pending';
      }
      const badge = opt.label || letters[oIdx] || (oIdx + 1);
      return `
        <button type="button" class="opt-btn ${stateCls}" data-group-opt-qid="${escapeHtml(subQ.id)}" data-opt-idx="${oIdx}" ${(isGroupRevealed && subAnswered) ? 'disabled' : ''}>
          <span class="opt-letter">${badge}</span>
          <span class="opt-text">${opt.text}</span>
        </button>
      `;
    }).join('');

    const expSteps = options.map((opt, oIdx) => {
      if (!opt.explanation) return '';
      const mark = opt.isCorrect ? '✅' : '❌';
      const badge = opt.label || letters[oIdx] || (oIdx + 1);
      return `<li><b>(${badge}) ${opt.text}</b>：${mark} ${opt.explanation}</li>`;
    }).filter(Boolean).join('');

    return `
      <div class="sub-q-card ${isGroupRevealed && subAns.result === 'bad' ? 'sub-q-bad' : ''}" data-sub-qid="${escapeHtml(subQ.id)}">
        <div class="sub-q-head">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span class="sub-q-num">第 ${si + 1} 小題（第 ${globalNo} 題）</span>
            ${subQ.code ? `<span class="tag code-badge">🏷️ ${escapeHtml(subQ.code)}</span>` : ''}
          </div>
          ${statusBadge}
        </div>
        <div class="sub-q-stem">${stripStemNumber(subQ.question || '').replace(/\n/g, '<br>')}</div>
        ${subQ.questionImage ? `
          <div class="q-question-img-wrap" data-sub-img-src="${escapeHtml(subQ.questionImage)}">
            <img src="${subQ.questionImage}" alt="小題附圖" class="q-question-img">
          </div>
        ` : ''}
        <div class="options-grid ${options.length > 4 ? 'multi-opts cloze-compact-grid' : ''}">
          ${optsHtml}
        </div>
        ${isGroupRevealed && subAnswered ? `
          <div class="sub-q-feedback">
            <div class="sub-q-ans-row">
              <span>🎯 正解：<b>${escapeHtml(correctOpt ? correctOpt.text : '')}</b></span>
              ${subAns.result === 'ok' ? `
                <button type="button" class="btn btn-ghost btn-sm" data-group-mark-slow="${escapeHtml(subQ.id)}">
                  ⏳ 雖然對但想很久
                </button>
              ` : ''}
            </div>
            <details class="sub-q-details" ${subAns.result === 'bad' ? 'open' : ''}>
              <summary>💡 查看本題詳解與避坑</summary>
              <div class="sub-q-details-body">
                ${subQ.detail4D ? render4DExplanationHtml(subQ, options) : `
                  ${expSteps ? `<div class="box steps"><h4>📖 選項解析</h4><ol>${expSteps}</ol></div>` : ''}
                  ${subQ.trap ? `<div class="box trap"><h4>⚠️ 避坑診斷</h4><div>${subQ.trap}</div></div>` : ''}
                `}
              </div>
            </details>
          </div>
        ` : ''}
      </div>
    `;
  }).join('');

  return `
    <div class="quiz-split-layout">
      ${renderPassagePaneHtml(pObj, isClozeBank, state.passageCollapsed)}
      <div class="subq-pane">
        <div class="subq-list">${subCardsHtml}</div>
        ${!isGroupRevealed ? `
          <div class="group-reveal-bar">
            <button type="button" class="btn btn-primary btn-lg btn-block" id="btn-reveal-group">
              👀 全部選好了，一併對答案！（已選 ${pickedCount} / ${items.length} 題）
            </button>
          </div>
        ` : `
          <div class="group-summary-banner">
            <span>🏁 本組結算：<b>✅ 答對 ${okCount} 題</b> ｜ <b>❌ 答錯 ${badCount} 題</b>（已同步寫入題號盤與雲端）</span>
          </div>
        `}
      </div>
    </div>
  `;
}

function renderQuizQuestion() {
  const total = state.quizQuestions.length;
  const idx = state.quizIndex;
  const q = state.quizQuestions[idx];
  if (!q) return;

  const group = getActivePassageGroup(state.quizQuestions, idx);
  const pObj = group.passage || getPassageObj(q);

  if (state.quizMode === 'unit' && state.currentUnitId) {
    const curSch = isExamUnitId(state.currentUnitId) ? getSelectedSchool(state.currentUnitId) : 'ALL';
    const saveKey = curSch !== 'ALL' ? `${state.currentUnitId}_${curSch}` : state.currentUnitId;
    if (state.boardSortMode === 'id') saveUnitProgress(saveKey, group.startIdx);
  } else if (state.quizMode === 'topic' && state.currentTopicId) {
    if (state.boardSortMode === 'id') saveUnitProgress(`TOPIC_${state.currentTopicId}_${state.currentTopicId === 'IDM' ? state.idiomSubFilter : 'ALL'}`, group.startIdx);
  }

  // 記錄本題（或題組各子題）開始思考時間戳
  if (!state.questionStartTimes) state.questionStartTimes = {};
  (group.items || [q]).forEach(it => {
    if (!state.questionStartTimes[it.id]) {
      state.questionStartTimes[it.id] = Date.now();
    }
  });

  const cur = group.isGroup ? group.endIdx + 1 : idx + 1;
  const pct = Math.round((cur / total) * 100);
  const ans = state.answers[q.id] || {};
  const isAnswered = !!ans.result;
  const isGroupRevealed = group.isGroup
    ? (!!state.groupRevealed[group.passageId] || group.items.every(it => !!(state.answers[it.id] && state.answers[it.id].result)))
    : isAnswered;
  const groupExamImg = q.examPageImage || ((group.items.find(x => x.examPageImage) || {}).examPageImage) || '';
  const inImgMode = !!(groupExamImg && state.imgModeQuestions[group.isGroup ? group.passageId : q.id]);

  // Scheme C 學校切換 Tabs (通用於任何段考單元)
  let schoolTabsHtml = '';
  if (state.quizMode === 'unit' && isExamUnitId(state.currentUnitId)) {
    const schools = getExamSchoolsList(state.currentUnitId);
    const activeSch = getSelectedSchool(state.currentUnitId);
    schoolTabsHtml = `
      <div class="exam-school-tabs-wrap">
        <div class="exam-tabs-header">
          <span class="exam-tabs-title">🏫 切換段考學校試卷：</span>
        </div>
        <div class="exam-school-tabs">
          ${schools.map(s => `
            <button type="button" class="school-tab-btn ${activeSch === s.id ? 'active' : ''}" data-school-tab="${s.id}">
              <span>${s.shortName}</span>
              <span class="badge-cnt">${s.count}</span>
            </button>
          `).join('')}
        </div>
      </div>
    `;
  }

  // 成語大挑戰子題型切換 Tabs (當在 IDM 主題挑戰時)
  let idiomTabsHtml = '';
  if (state.quizMode === 'topic' && state.currentTopicId === 'IDM') {
    const subTabs = [
      { id: 'ALL', name: '🐉 全部成語', count: getTopicPool('IDM', 'ALL').length },
      { id: 'CTX', name: '📝 段考多選一情境填空', count: getTopicPool('IDM', 'CTX').length },
      { id: 'MEAN_CLS', name: '💡 成語釋義・分類・典故', count: getTopicPool('IDM', 'MEAN_CLS').length }
    ];
    idiomTabsHtml = `
      <div class="exam-school-tabs-wrap">
        <div class="exam-tabs-header">
          <span class="exam-tabs-title">🐉 切換成語挑戰類型：</span>
        </div>
        <div class="exam-school-tabs">
          ${subTabs.map(s => `
            <button type="button" class="school-tab-btn ${state.idiomSubFilter === s.id ? 'active' : ''}" data-idiom-tab="${s.id}">
              <span>${s.name}</span>
              <span class="badge-cnt">${s.count}</span>
            </button>
          `).join('')}
        </div>
      </div>
    `;
  }

  // 斷點續考提示條
  const resumeBarHtml = (state.boardSortMode === 'id' && state.resumeTargetIdx && idx === 0) ? `
    <div class="resume-hint-bar">
      <span>📌 上次練習記錄進行到 <b>第 ${state.resumeTargetIdx + 1} 題</b></span>
      <button type="button" class="btn-jump-resume" id="btn-resume-jump" data-resume-idx="${state.resumeTargetIdx}">
        👉 直接跳轉至第 ${state.resumeTargetIdx + 1} 題
      </button>
    </div>
  ` : '';

  // 題號速跳抽屜盤（3 數字 ＋ 淨錯誤深淺色階，固定尺寸不變大）
  const ecMap = getErrorCounts();
  const ccMap = getCorrectCounts();
  const boardSortToolbarHtml = state.quizPreserveOrder
    ? '<div class="bsc-locked-note">📌 掃碼對答案模式：已鎖定紙本原題號順序</div>'
    : ((typeof window !== 'undefined' && window.BoardSortCore)
      ? window.BoardSortCore.renderToolbarHtml(state.boardSortMode)
      : '');

  const drawerBtnsHtml = state.quizQuestions.map((item, i) => {
    const a = state.answers[item.id];
    const curCls = (i >= group.startIdx && i <= group.endIdx) ? 'current' : '';

    const errCnt = ecMap[item.id] || 0;
    const okCnt = ccMap[item.id] || 0;
    const netErr = errCnt - okCnt;

    // 計算熱力深淺色階（錯越多越紅）
    let heatCls = 'heat-none';
    if (errCnt > 0 || okCnt > 0) {
      if (netErr >= 3) heatCls = 'heat-bad-heavy';
      else if (netErr >= 2) heatCls = 'heat-bad-mid';
      else if (netErr >= 1) heatCls = 'heat-bad-light';
      else if (netErr === 0) heatCls = 'heat-tie';
      else if (netErr <= -3) heatCls = 'heat-ok-heavy';
      else if (netErr <= -1) heatCls = 'heat-ok-light';
    }

    const origNo = item._origNo || (i + 1);
    return `
      <button type="button" class="drawer-q-btn ${heatCls} ${curCls}" data-jump-idx="${i}" title="第 ${origNo} 題：答對 ${okCnt} 次 · 答錯 ${errCnt} 次 (淨錯 ${netErr})">
        ${okCnt > 0 ? `<span class="q-badge-ok">${okCnt}</span>` : ''}
        ${errCnt > 0 ? `<span class="q-badge-bad">${errCnt}</span>` : ''}
        <span class="q-num-center">${origNo}</span>
      </button>
    `;
  }).join('');

  // 題目局部附圖 (方案 A：僅針對純看圖題顯示局部裁圖)
  const qImgHtml = q.questionImage ? `
    <div class="q-question-img-wrap" id="q-question-img-wrap" title="點擊放大檢視題目附圖">
      <img src="${q.questionImage}" alt="題目附圖" class="q-question-img">
      <span class="crop-zoom-hint">🔍 點擊放大</span>
    </div>
  ` : '';

  // 題目主體 (多題同頁題組 vs 單題/錯題模式)
  let questionContentHtml = '';
  if (group.isGroup) {
    questionContentHtml = renderPassageGroupQuizHtml(group, isGroupRevealed);
  } else if (q.type === 'handwriting') {
    const isOpenHw = q.handwritingMode === 'open';
    let blankCounter = 0;
    const isRevealed = !!ans.revealed;
    const wrongBlanks = ans.wrongBlanks || [];

    const stemSrc = isOpenHw ? String(q.question || '') : stripStemNumber(q.question || '');
    const stemHtml = isOpenHw
      ? escapeHtml(stemSrc).replace(/\n/g, '<br>')
      : stemSrc.replace(/\[\[(國字|注音):(.*?):(.*?)\]\]/g, (_, mode, prompt, answer) => {
          const bIdx = blankCounter++;
          const isWrong = wrongBlanks.includes(bIdx);
          const statusIcon = isRevealed
            ? (isWrong ? '<span class="hw-blank-status" style="color:#e11d48;">❌</span>' : '<span class="hw-blank-status" style="color:#059669;">✅</span>')
            : '';
          return `
            <span class="hw-inline-blank ${isRevealed ? 'revealed' : ''} ${isWrong ? 'wrong-blank' : ''}"
                  data-hw-blank="${bIdx}"
                  title="${isRevealed ? '點擊可單獨標記此字寫錯或寫對' : '點擊揭曉答案'}">
              <span class="hw-tag">寫${mode}</span>
              <span class="hw-prompt">${prompt}</span>
              <span class="hw-ans font-kai">${isRevealed ? answer : '？'}</span>
              ${statusIcon}
            </span>
          `;
        });

    const openRubricHtml = (isOpenHw && Array.isArray(q.rubric) && q.rubric.length > 0) ? `
      <div class="open-hw-rubric">
        <h4>✅ 批改評分要點（逐條檢核自己的句子）</h4>
        <ul>${q.rubric.map(r => `<li>${escapeHtml(r)}</li>`).join('')}</ul>
      </div>
    ` : '';
    const openSamplesHtml = (isOpenHw && Array.isArray(q.sampleAnswers) && q.sampleAnswers.length > 0) ? `
      <div class="open-hw-samples">
        <h4>🌟 優良參考範本（共 ${q.sampleAnswers.length} 組）</h4>
        <div class="open-hw-sample-list">
          ${q.sampleAnswers.map((s, si) => `<div class="open-hw-sample-item font-kai"><b>範本 ${si + 1}：</b>${escapeHtml(s)}</div>`).join('')}
        </div>
      </div>
    ` : '';

    questionContentHtml = `
      <div class="paper-hint">
        <span>✍️</span>
        <span>${isOpenHw
          ? '請先在紙上完成短語／造句／簡答，再點擊下方「對照評分要點與範本」進行自我批改！'
          : '請先在紙上寫出國字或注音，再點擊下方「對答案」（揭曉後點擊單一字框可標記錯字）。'}</span>
      </div>

      <div class="${isOpenHw ? 'open-hw-stem-box' : 'hw-stem-box font-kai'}">
        ${stemHtml}
      </div>

      ${qImgHtml}

      ${!isRevealed ? `
        <div class="reveal">
          <button type="button" class="btn btn-primary btn-lg btn-block" id="btn-show-answer">
            ${isOpenHw ? '👀 我寫好了，對照評分要點！' : '👀 我寫好了，對答案！'}
          </button>
        </div>
      ` : ''}

      <div class="answer" id="answer-area" style="display: ${isRevealed ? 'grid' : 'none'};">
        ${isOpenHw ? `
          ${openRubricHtml}
          ${openSamplesHtml}
          <div class="box final">
            <h4>🎯 核心批改準則</h4>
            <div class="ans font-kai">${escapeHtml(q.correctAnswer || '')}</div>
          </div>
        ` : `
          <div class="box final">
            <h4>🎯 標準正解（點擊上方字框可切換 ✅/❌）</h4>
            <div class="ans font-kai">${q.correctAnswer}</div>
          </div>
        `}

        ${q.detail4D ? render4DExplanationHtml(q) : `
          ${q.explanation ? `
            <div class="box insight">
              <h4>💡 字詞解析與記憶重點</h4>
              <div>${q.explanation}</div>
            </div>
          ` : ''}

          ${q.trap ? `
            <div class="box trap">
              <h4>⚠️ 常犯錯誤防坑診斷</h4>
              <div>${q.trap}</div>
            </div>
          ` : ''}
        `}

        <div class="feedback">
          <p>這題你的作答狀況如何？（點擊後自動記錄）</p>
          <div class="fb-row">
            <button type="button" class="fb ok ${ans.result === 'ok' ? 'picked' : isAnswered ? 'dim' : ''}" data-fb="ok">
              <span class="emo">👍</span>
              <span>全對且熟練</span>
              <small>秒殺移出錯題</small>
            </button>
            <button type="button" class="fb slow ${ans.result === 'slow' ? 'picked' : isAnswered ? 'dim' : ''}" data-fb="slow">
              <span class="emo">⏳</span>
              <span>寫對但想很久</span>
              <small>標記待複習</small>
            </button>
            <button type="button" class="fb bad ${ans.result === 'bad' ? 'picked' : isAnswered ? 'dim' : ''}" data-fb="bad">
              <span class="emo">❌</span>
              <span>我有寫錯字</span>
              <small>加入錯題本</small>
            </button>
          </div>
        </div>
      </div>
    `;
  } else {
    // 選擇題 (MCQ)
    const options = state.optionOrders[q.id] || q.options || [];
    const letters = ['A', 'B', 'C', 'D'];
    const correctOpt = options.find(o => o.isCorrect);

    const optsGridHtml = options.map((opt, oIdx) => {
      let stateCls = '';
      if (isAnswered) {
        if (opt.isCorrect) stateCls = 'opt-correct';
        else if (ans.selectedOptionText === opt.text && !opt.isCorrect) stateCls = 'opt-wrong';
        else stateCls = 'opt-dim';
      }
      const badge = opt.label || letters[oIdx] || (oIdx + 1);
      return `
        <button type="button" class="opt-btn ${stateCls}" data-opt-idx="${oIdx}" ${isAnswered ? 'disabled' : ''}>
          <span class="opt-letter">${badge}</span>
          <span class="opt-text">${opt.text}</span>
        </button>
      `;
    }).join('');

    const expSteps = options.map((opt, oIdx) => {
      if (!opt.explanation) return '';
      const mark = opt.isCorrect ? '✅' : '❌';
      const badge = opt.label || letters[oIdx] || (oIdx + 1);
      return `<li><b>(${badge}) ${opt.text}</b>：${mark} ${opt.explanation}</li>`;
    }).filter(Boolean).join('');

    questionContentHtml = `
      <div class="q-text">${stripStemNumber(q.question || '').replace(/\n/g, '<br>')}</div>

      ${qImgHtml}

      <div class="options-grid ${options.length > 4 ? 'multi-opts' : ''}">
        ${optsGridHtml}
      </div>

      <div id="mental-feedback-alert" class="mental-feedback-alert ${ans.result === 'ok' ? 'ok' : 'bad'}" style="display: ${isAnswered ? 'block' : 'none'};">
        ${ans.result === 'ok'
          ? '🎯 <b>判斷精準！觀念非常清楚！</b>'
          : ans.result === 'slow'
          ? '⏳ <b>已標記為「想很久不熟」，考前會再幫你複習！</b>'
          : '💡 <b>掉進命題陷阱囉！快看下方的詳解分析：</b>'}
      </div>

      <div class="answer" id="answer-area" style="display: ${isAnswered ? 'grid' : 'none'};">
        <div class="box final" style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;">
          <div>
            <h4>🎯 標準正解</h4>
            <div class="ans">${correctOpt ? correctOpt.text : ''}</div>
          </div>
          ${ans.result === 'ok' ? `
            <button type="button" class="btn btn-ghost btn-sm" id="btn-mark-slow">
              ⏳ 雖然選對但想很久（點此標記）
            </button>
          ` : ''}
        </div>

        ${q.detail4D ? render4DExplanationHtml(q, options) : `
          ${expSteps ? `
            <div class="box steps">
              <h4>📖 選項逐一解析</h4>
              <ol>${expSteps}</ol>
            </div>
          ` : ''}

          ${q.trap ? `
            <div class="box trap">
              <h4>⚠️ 典型錯誤防坑診斷</h4>
              <div>${q.trap}</div>
            </div>
          ` : ''}
        `}
      </div>
    `;
  }

  // 方案 4：單題模式（錯題本／課次歸屬單題）若帶有 passageId，自動附掛原文／選項庫＋展開整組按鈕
  if (!group.isGroup && q.passageId) {
    const fullGroupCount = getCleanBank().filter(x => x.passageId === q.passageId).length;
    const expandBarHtml = fullGroupCount > 1 ? `
      <div class="single-passage-expand-bar">
        <span>🧩 此題原屬共 <b>${fullGroupCount} 題</b> 之題組${pObj && pObj.title ? `（${escapeHtml(pObj.title)}）` : ''}</span>
        <button type="button" class="btn btn-ghost btn-sm" data-expand-passage-group="${escapeHtml(q.passageId)}">
          📖 展開重練整組（共 ${fullGroupCount} 題）
        </button>
      </div>
    ` : '';
    if (pObj && pObj.text) {
      questionContentHtml = `
        <div class="quiz-split-layout single-with-passage">
          ${renderPassagePaneHtml(pObj, (q.passageKind || pObj.kind) === 'cloze_bank', state.passageCollapsed)}
          <div class="subq-pane">
            ${expandBarHtml}
            ${questionContentHtml}
          </div>
        </div>
      `;
    } else if (expandBarHtml) {
      questionContentHtml = expandBarHtml + questionContentHtml;
    }
  }

  const counterLabel = group.isGroup
    ? `🔢 第 ${group.startIdx + 1}～${group.endIdx + 1} / ${total} 題 ▾`
    : `🔢 第 ${cur} / ${total} 題 ▾`;
  const hasPrev = group.startIdx > 0;
  const hasNext = group.endIdx < total - 1;
  const isReadyNext = group.isGroup ? isGroupRevealed : isAnswered;

  const app = document.getElementById('app');
  app.innerHTML = `
    <div class="view quiz">
      ${schoolTabsHtml}
      ${idiomTabsHtml}
      ${resumeBarHtml}

      <div class="quiz-head">
        <div class="quiz-nav-left">
          <button type="button" class="btn btn-ghost btn-sm" id="btn-quit-quiz">← 返回</button>
          <span class="crumb">${state.quizTitle}</span>
        </div>
        <div class="progress"><i style="width: ${pct}%"></i></div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-ghost btn-sm" id="btn-prev-q-top" ${!hasPrev ? 'disabled' : ''}>← 上一題</button>
          <button type="button" class="count-badge-btn" id="btn-toggle-drawer" title="展開題號速跳盤">
            ${counterLabel}
          </button>
          <button type="button" class="btn btn-ghost btn-sm" id="btn-next-q-top">
            ${!hasNext ? '結算 🏁' : '下一題 →'}
          </button>
        </div>
      </div>

      <div id="quiz-grid-drawer" class="quiz-grid-drawer" style="display: ${state.drawerOpen ? 'block' : 'none'};">
        <div class="grid-drawer-head">
          <div class="drawer-legend-bar">
            <span class="leg-item"><b class="leg-dot ok"></b> 綠小字=答對次數</span>
            <span class="leg-item"><b class="leg-dot bad"></b> 紅小字=答錯次數</span>
            <span class="leg-item"><b class="leg-dot red-shade"></b> 底色越紅代表錯越多</span>
          </div>
          <button type="button" class="btn-close-drawer" id="btn-close-drawer">✕</button>
        </div>
        ${boardSortToolbarHtml}
        <div class="drawer-q-grid">${drawerBtnsHtml}</div>
      </div>

      <article class="glass q-card">
        <div class="q-top-action-bar">
          <div class="q-tags" style="margin-bottom:0;">
            <span class="tag">${LESSONS.find(x => x.id === q.lessonId)?.title || q.lessonId}</span>
            ${(q.lessonId === 'EXAM_FINAL' && Array.isArray(q.lessonRefs) && q.lessonRefs.length > 0) ? `<span class="tag">📖 ${LESSONS.find(x => x.id === q.lessonRefs[0])?.shortTitle || q.lessonRefs[0]}</span>` : ''}
            ${q.school ? `<span class="tag exam-badge">🏫 ${q.school}</span>` : ''}
            ${group.isGroup ? `<span class="tag lv">📚 題組共 ${group.items.length} 題</span>` : `<span class="tag lv">${q.category || q.batch}</span>`}
            ${(!group.isGroup && q.code) ? `<span class="tag code-badge" title="知識點分類代碼">🏷️ ${q.code}</span>` : ''}
            ${!group.isGroup ? renderLevelBadge(q) : ''}
            <span class="stars">${'★'.repeat(q.difficulty || 2)}</span>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-ghost btn-sm" id="btn-toggle-font-scale" title="切換閱讀字體大小">
              🔤 字級 ${Math.round((fontCtrl ? fontCtrl.getScale() : (state.fontScale === 'lg' ? 1.3 : 1)) * 100)}%
            </button>
            ${groupExamImg ? `
              <button type="button" class="btn-crop-toggle ${inImgMode ? 'active' : ''}" id="btn-crop-toggle">
                ${inImgMode ? '📝 返回文字題目' : '📷 查看考卷原圖'}
              </button>
            ` : ''}
          </div>
        </div>

        ${groupExamImg ? `
          <div id="crop-image-container" class="crop-image-container" style="display: ${inImgMode ? 'block' : 'none'};">
            <div class="crop-img-wrap" id="crop-img-wrap">
              <img src="${groupExamImg}" alt="考卷原圖" class="exam-crop-img">
              <span class="crop-zoom-hint">🔍 點擊全螢幕放大</span>
            </div>
          </div>
        ` : ''}

        <div id="q-content" style="display: ${inImgMode ? 'none' : 'block'}; margin-top: 14px;">
          ${questionContentHtml}
        </div>

        <div class="quiz-bottom-nav" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
          <div style="display:flex;gap:8px;">
            <button type="button" class="btn btn-ghost" id="btn-prev-q" ${!hasPrev ? 'disabled' : ''}>← 上一題</button>
            <button type="button" class="btn btn-ghost" id="btn-bottom-drawer">🔢 題號盤</button>
          </div>
          <button type="button" class="btn ${isReadyNext ? 'btn-primary btn-lg' : 'btn-ghost'}" id="btn-next-q">
            ${!hasNext ? '完成測驗並結算 🏁' : isReadyNext ? '進入下一題 →' : '跳過，看下一題 →'}
          </button>
        </div>
      </article>
    </div>
  `;

  // 綁定返回與上下題（整組跨步）導航
  document.getElementById('btn-quit-quiz').onclick = () => renderDashboardView();
  const handlePrev = () => {
    if (group.startIdx > 0) {
      const prevGrp = getActivePassageGroup(state.quizQuestions, group.startIdx - 1);
      state.quizIndex = prevGrp.startIdx;
      renderQuizQuestion();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };
  const handleNext = () => {
    if (group.endIdx < state.quizQuestions.length - 1) {
      state.quizIndex = group.endIdx + 1;
      renderQuizQuestion();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      finishQuiz();
    }
  };
  document.getElementById('btn-prev-q-top').onclick = handlePrev;
  document.getElementById('btn-prev-q').onclick = handlePrev;
  document.getElementById('btn-next-q-top').onclick = handleNext;
  document.getElementById('btn-next-q').onclick = handleNext;

  const fontBtn = document.getElementById('btn-toggle-font-scale');
  if (fontBtn) fontBtn.onclick = () => toggleFontScale();

  const togglePassageBtn = document.getElementById('btn-toggle-passage');
  if (togglePassageBtn) {
    togglePassageBtn.onclick = () => {
      state.passageCollapsed = !state.passageCollapsed;
      const pane = document.getElementById('quiz-passage-pane');
      if (pane) pane.classList.toggle('collapsed', state.passageCollapsed);
      togglePassageBtn.textContent = state.passageCollapsed ? '展開內容 ▾' : '收合內容 ▴';
    };
  }

  app.querySelectorAll('[data-expand-passage-group]').forEach(btn => {
    btn.onclick = () => expandPassageGroupInSession(btn.getAttribute('data-expand-passage-group'));
  });

  // 綁定題號抽屜
  const toggleDrawer = () => {
    state.drawerOpen = !state.drawerOpen;
    const d = document.getElementById('quiz-grid-drawer');
    if (d) d.style.display = state.drawerOpen ? 'block' : 'none';
  };
  document.getElementById('btn-toggle-drawer').onclick = toggleDrawer;
  document.getElementById('btn-bottom-drawer').onclick = toggleDrawer;
  document.getElementById('btn-close-drawer').onclick = () => {
    state.drawerOpen = false;
    const d = document.getElementById('quiz-grid-drawer');
    if (d) d.style.display = 'none';
  };

  const drawerEl = document.getElementById('quiz-grid-drawer');
  if (drawerEl && typeof window !== 'undefined' && window.BoardSortCore && !state.quizPreserveOrder) {
    window.BoardSortCore.bindToolbar(drawerEl, (mode) => {
      const curQ = state.quizQuestions[state.quizIndex];
      const curId = curQ ? curQ.id : null;
      state.boardSortMode = window.BoardSortCore.saveMode('g5_chinese_board_sort', mode);
      const tracked = window.BoardSortCore.reorderAndTrack(
        state.quizQuestions,
        state.boardSortMode,
        curId,
        getBoardSortOpts()
      );
      state.quizQuestions = tracked.list;
      state.quizIndex = tracked.newIndex;
      state.drawerOpen = true;
      renderQuizQuestion();
      showToast(window.BoardSortCore.getModeToast(state.boardSortMode));
    });
  }

  app.querySelectorAll('[data-jump-idx]').forEach(btn => {
    btn.onclick = () => {
      state.quizIndex = parseInt(btn.getAttribute('data-jump-idx'), 10);
      state.drawerOpen = false;
      renderQuizQuestion();
    };
  });

  // 綁定續考跳轉
  const resumeBtn = document.getElementById('btn-resume-jump');
  if (resumeBtn) {
    resumeBtn.onclick = () => {
      const target = parseInt(resumeBtn.getAttribute('data-resume-idx'), 10);
      state.resumeTargetIdx = null;
      state.quizIndex = target;
      renderQuizQuestion();
    };
  }

  // 綁定段考學校分頁切換
  app.querySelectorAll('[data-school-tab]').forEach(btn => {
    btn.onclick = () => {
      const targetSch = btn.getAttribute('data-school-tab');
      if (getSelectedSchool(state.currentUnitId) === targetSch) return;
      startQuiz('unit', state.currentUnitId, targetSch);
    };
  });

  // 綁定成語子題型分頁切換
  app.querySelectorAll('[data-idiom-tab]').forEach(btn => {
    btn.onclick = () => {
      const targetSub = btn.getAttribute('data-idiom-tab');
      if (state.idiomSubFilter === targetSub) return;
      startQuiz('topic', 'IDM', targetSub);
    };
  });

  // 綁定原圖切換與放大
  const imgStateKey = group.isGroup ? group.passageId : q.id;
  const cropToggle = document.getElementById('btn-crop-toggle');
  if (cropToggle) {
    cropToggle.onclick = () => {
      state.imgModeQuestions[imgStateKey] = !state.imgModeQuestions[imgStateKey];
      renderQuizQuestion();
    };
  }
  const cropWrap = document.getElementById('crop-img-wrap');
  if (cropWrap) {
    cropWrap.onclick = () => openLightbox(groupExamImg, `${q.school || '段考'} - 原始考卷檢視`);
  }
  const qImgWrap = document.getElementById('q-question-img-wrap');
  if (qImgWrap) {
    qImgWrap.onclick = () => openLightbox(q.questionImage, `${q.school || '題目'} - 題目附圖檢視`);
  }
  app.querySelectorAll('[data-sub-img-src]').forEach(el => {
    el.onclick = () => openLightbox(el.getAttribute('data-sub-img-src'), `${q.school || '題目'} - 題目附圖檢視`);
  });

  if (group.isGroup) {
    // 多題同頁題組互動
    const revealGroupBtn = document.getElementById('btn-reveal-group');
    if (revealGroupBtn) {
      revealGroupBtn.onclick = () => {
        if (group.passageKind === 'handwriting_story') {
          group.items.forEach(subQ => {
            state.answers[subQ.id] = { ...(state.answers[subQ.id] || {}), revealed: true, wrongBlanks: (state.answers[subQ.id] && state.answers[subQ.id].wrongBlanks) || [] };
          });
          state.groupRevealed[group.passageId] = true;
          renderQuizQuestion();
          return;
        }
        group.items.forEach(subQ => {
          const curA = state.answers[subQ.id];
          if (curA && curA.pendingOptIdx != null && !curA.result) {
            const opts = state.optionOrders[subQ.id] || subQ.options || [];
            const chosen = opts[curA.pendingOptIdx];
            if (chosen) {
              const resState = chosen.isCorrect ? 'ok' : 'bad';
              state.answers[subQ.id] = {
                result: resState,
                selectedOptionText: chosen.text,
                chosenOpt: chosen,
                revealed: true
              };
              const stTime = (state.questionStartTimes && state.questionStartTimes[subQ.id]) || Date.now();
              const durSec = Math.max(1, Math.round((Date.now() - stTime) / 1000));
              recordQuizAnswer(subQ, resState, chosen.text, chosen, durSec);
            }
          }
        });
        state.groupRevealed[group.passageId] = true;
        renderQuizQuestion();
      };
    }

    if (group.passageKind === 'handwriting_story') {
      app.querySelectorAll('[data-hw-qid][data-hw-blank]').forEach(el => {
        el.onclick = () => {
          const qid = el.getAttribute('data-hw-qid');
          const bIdx = parseInt(el.getAttribute('data-hw-blank'), 10);
          const curAns = state.answers[qid] || { revealed: false, wrongBlanks: [] };
          if (!curAns.revealed && !isGroupRevealed) {
            curAns.revealed = true;
            state.answers[qid] = curAns;
            renderQuizQuestion();
            return;
          }
          const arr = curAns.wrongBlanks || [];
          const p = arr.indexOf(bIdx);
          if (p >= 0) arr.splice(p, 1);
          else arr.push(bIdx);
          curAns.revealed = true;
          curAns.wrongBlanks = arr;
          state.answers[qid] = curAns;
          renderQuizQuestion();
        };
      });

      app.querySelectorAll('[data-group-fb-qid]').forEach(btn => {
        btn.onclick = () => {
          const qid = btn.getAttribute('data-group-fb-qid');
          const val = btn.getAttribute('data-fb');
          const subQ = group.items.find(x => x.id === qid);
          if (!subQ) return;
          const curAns = state.answers[qid] || { revealed: true, wrongBlanks: [] };
          curAns.revealed = true;
          curAns.result = val;
          state.answers[qid] = curAns;

          const blanks = parseHandwritingBlanks(subQ.question);
          let desc = val === 'ok' ? '👍 全寫對秒殺' : val === 'slow' ? '⏳ 寫對但想很久' : '❌ 我有寫錯字';
          if (val === 'bad' && curAns.wrongBlanks && curAns.wrongBlanks.length > 0) {
            const missed = curAns.wrongBlanks.map(i => blanks[i] ? `${blanks[i].prompt}➔${blanks[i].answer}` : '').filter(Boolean);
            desc = `❌ 寫錯：${missed.join('、')}`;
          }
          const stTime = (state.questionStartTimes && state.questionStartTimes[qid]) || Date.now();
          const durSec = Math.max(1, Math.round((Date.now() - stTime) / 1000));
          recordQuizAnswer(subQ, val, desc, null, durSec);
          renderQuizQuestion();
        };
      });

      const allOkBtn = document.getElementById('btn-group-all-ok');
      if (allOkBtn) {
        allOkBtn.onclick = () => {
          group.items.forEach(subQ => {
            const curAns = state.answers[subQ.id] || { revealed: true, wrongBlanks: [] };
            if (!curAns.result) {
              curAns.revealed = true;
              curAns.result = 'ok';
              state.answers[subQ.id] = curAns;
              const stTime = (state.questionStartTimes && state.questionStartTimes[subQ.id]) || Date.now();
              const durSec = Math.max(1, Math.round((Date.now() - stTime) / 1000));
              recordQuizAnswer(subQ, 'ok', '👍 全寫對秒殺', null, durSec);
            }
          });
          renderQuizQuestion();
        };
      }
    } else {
      app.querySelectorAll('[data-group-opt-qid]').forEach(btn => {
        btn.onclick = () => {
          const qid = btn.getAttribute('data-group-opt-qid');
          const oIdx = parseInt(btn.getAttribute('data-opt-idx'), 10);
          const subQ = group.items.find(x => x.id === qid);
          if (!subQ) return;
          const opts = state.optionOrders[qid] || subQ.options || [];
          const chosen = opts[oIdx];
          if (!chosen) return;
          if (!isGroupRevealed) {
            state.answers[qid] = { ...(state.answers[qid] || {}), pendingOptIdx: oIdx };
            renderQuizQuestion();
          } else {
            const resState = chosen.isCorrect ? 'ok' : 'bad';
            state.answers[qid] = {
              result: resState,
              selectedOptionText: chosen.text,
              chosenOpt: chosen,
              revealed: true
            };
            const stTime = (state.questionStartTimes && state.questionStartTimes[qid]) || Date.now();
            const durSec = Math.max(1, Math.round((Date.now() - stTime) / 1000));
            recordQuizAnswer(subQ, resState, chosen.text, chosen, durSec);
            renderQuizQuestion();
          }
        };
      });

      app.querySelectorAll('[data-group-mark-slow]').forEach(btn => {
        btn.onclick = () => {
          const qid = btn.getAttribute('data-group-mark-slow');
          const subQ = group.items.find(x => x.id === qid);
          if (!subQ || !state.answers[qid]) return;
          state.answers[qid].result = 'slow';
          const chosen = state.answers[qid].chosenOpt || null;
          const stTime = (state.questionStartTimes && state.questionStartTimes[qid]) || Date.now();
          const durSec = Math.max(1, Math.round((Date.now() - stTime) / 1000));
          recordQuizAnswer(subQ, 'slow', state.answers[qid].selectedOptionText + ' (想很久)', chosen, durSec);
          renderQuizQuestion();
        };
      });
    }
    return;
  }

  // 綁定單題手寫互動
  if (q.type === 'handwriting') {
    const showBtn = document.getElementById('btn-show-answer');
    if (showBtn) {
      showBtn.onclick = () => {
        state.answers[q.id] = { ...(state.answers[q.id] || {}), revealed: true, wrongBlanks: [] };
        renderQuizQuestion();
      };
    }

    app.querySelectorAll('[data-hw-blank]').forEach(el => {
      el.onclick = () => {
        const bIdx = parseInt(el.getAttribute('data-hw-blank'), 10);
        const curAns = state.answers[q.id] || { revealed: false, wrongBlanks: [] };
        if (!curAns.revealed) {
          curAns.revealed = true;
          state.answers[q.id] = curAns;
          renderQuizQuestion();
          return;
        }
        const arr = curAns.wrongBlanks || [];
        const p = arr.indexOf(bIdx);
        if (p >= 0) arr.splice(p, 1);
        else arr.push(bIdx);
        curAns.wrongBlanks = arr;
        state.answers[q.id] = curAns;
        renderQuizQuestion();
      };
    });

    app.querySelectorAll('[data-fb]').forEach(btn => {
      btn.onclick = () => {
        const val = btn.getAttribute('data-fb'); // 'ok' | 'slow' | 'bad'
        const curAns = state.answers[q.id] || { revealed: true, wrongBlanks: [] };
        curAns.revealed = true;
        curAns.result = val;
        state.answers[q.id] = curAns;

        let desc = '';
        if (q.handwritingMode === 'open') {
          desc = val === 'ok' ? '👍 達標且熟練' : val === 'slow' ? '⏳ 寫出但卡卡' : '❌ 未達標待加強';
        } else {
          const blanks = parseHandwritingBlanks(q.question);
          desc = val === 'ok' ? '👍 全寫對秒殺' : val === 'slow' ? '⏳ 寫對但想很久' : '❌ 我有寫錯字';
          if (val === 'bad' && curAns.wrongBlanks && curAns.wrongBlanks.length > 0) {
            const missed = curAns.wrongBlanks.map(i => blanks[i] ? `${blanks[i].prompt}➔${blanks[i].answer}` : '').filter(Boolean);
            desc = `❌ 寫錯：${missed.join('、')}`;
          }
        }
        const startTime = (state.questionStartTimes && state.questionStartTimes[q.id]) || Date.now();
        const durationSec = Math.max(1, Math.round((Date.now() - startTime) / 1000));
        recordQuizAnswer(q, val, desc, null, durationSec);
        renderQuizQuestion();
      };
    });
  } else {
    // 綁定選擇題互動
    const options = state.optionOrders[q.id] || q.options || [];
    app.querySelectorAll('.opt-btn').forEach(btn => {
      btn.onclick = () => {
        const oIdx = parseInt(btn.getAttribute('data-opt-idx'), 10);
        const chosen = options[oIdx];
        if (!chosen) return;
        const resState = chosen.isCorrect ? 'ok' : 'bad';
        state.answers[q.id] = {
          result: resState,
          selectedOptionText: chosen.text,
          chosenOpt: chosen,
          revealed: true
        };
        const startTime = (state.questionStartTimes && state.questionStartTimes[q.id]) || Date.now();
        const durationSec = Math.max(1, Math.round((Date.now() - startTime) / 1000));
        recordQuizAnswer(q, resState, chosen.text, chosen, durationSec);
        renderQuizQuestion();
      };
    });

    const slowBtn = document.getElementById('btn-mark-slow');
    if (slowBtn) {
      slowBtn.onclick = () => {
        if (!state.answers[q.id]) return;
        state.answers[q.id].result = 'slow';
        const chosen = state.answers[q.id].chosenOpt || null;
        const startTime = (state.questionStartTimes && state.questionStartTimes[q.id]) || Date.now();
        const durationSec = Math.max(1, Math.round((Date.now() - startTime) / 1000));
        recordQuizAnswer(q, 'slow', state.answers[q.id].selectedOptionText + ' (想很久)', chosen, durationSec);
        renderQuizQuestion();
      };
    }
  }
}

// ============================================================================
// 5. 場次結算 (Result View) — 百分制計分 + 答題明細回顧 + 單次報告下載
// ============================================================================
function finishQuiz() {
  const testTotal = state.quizQuestions.length;
  const answeredList = Object.values(state.answers).filter(a => a && a.result);
  const answeredTotal = answeredList.length;

  if (answeredTotal === 0) {
    showToast('本場次尚未作答任何題目，已返回首頁');
    renderDashboardView();
    return;
  }

  const okCnt = answeredList.filter(a => a.result === 'ok').length;
  const slowCnt = answeredList.filter(a => a.result === 'slow').length;
  const badCnt = answeredList.filter(a => a.result === 'bad').length;
  const skippedCnt = Math.max(0, testTotal - answeredTotal);
  const score = Math.round(((okCnt + slowCnt) / testTotal) * 100);

  const sessionSnapshot = {
    date: new Date().toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' }),
    title: state.quizTitle,
    mode: state.quizMode,
    unitId: state.currentUnitId,
    total: testTotal,
    answeredTotal,
    skippedCnt,
    okCnt,
    slowCnt,
    badCnt,
    score,
    questions: [...state.quizQuestions],
    answersMap: JSON.parse(JSON.stringify(state.answers))
  };
  state.lastFinishedSession = sessionSnapshot;

  const fh = getFullHistory();
  fh.unshift({
    date: sessionSnapshot.date,
    title: sessionSnapshot.title,
    score,
    total: testTotal,
    okCnt,
    slowCnt,
    badCnt,
    details: [...state.sessionHistory]
  });
  saveFullHistory(fh.slice(0, 50));
  saveLocalUpdatedAt(Date.now());
  scheduleCloudPush();

  const reviewItemsHtml = state.quizQuestions.map((q, idx) => {
    const a = state.answers[q.id];
    const u = LESSONS.find(x => x.id === q.lessonId) || { title: q.lessonId };
    const isAnswered = !!(a && a.result);
    const isOk = a && a.result === 'ok';
    const isSlow = a && a.result === 'slow';
    const correctAns = q.type === 'handwriting'
      ? q.correctAnswer
      : (q.options.find(o => o.isCorrect)?.text || '');
    const expText = q.type === 'handwriting'
      ? (q.explanation || '')
      : (q.options.find(o => o.isCorrect)?.explanation || '');

    const statusTag = !isAnswered
      ? '<span class="tag" style="background:#f1f5f9; color:#64748b; font-weight:700;">⚪ 未作答 (已跳過)</span>'
      : isOk
      ? '<span class="tag ok">✅ 答對秒殺</span>'
      : isSlow
      ? '<span class="tag" style="background:#eef2ff; color:#3730a3; font-weight:700;">⏳ 寫對想很久</span>'
      : '<span class="tag bad">❌ 答錯入庫</span>';

    let userChoiceLabel = '⚪ 本題跳過未作答';
    if (isAnswered) {
      if (q.type === 'handwriting') {
        userChoiceLabel = isOk ? '👍 全寫對且熟練' : isSlow ? '⏳ 寫對但想很久' : '❌ 我有寫錯字';
      } else {
        userChoiceLabel = a.selectedOptionText || '';
      }
    }

    return `
      <div class="review-item ${!isAnswered ? 'skipped' : a.result}">
        <div class="review-item-head">
          <div class="review-item-meta">
            <span class="review-q-num">第 ${idx + 1} 題</span>
            <span class="tag">${u.title}</span>
            <span class="tag lv">${q.category || q.batch}</span>
            ${q.code ? `<span class="tag code-badge">🏷️ ${q.code}</span>` : ''}
            ${statusTag}
          </div>
          <button type="button" class="btn btn-ghost btn-sm btn-toggle-detail" data-target="detail-${idx}">
            📖 看詳解 ▾
          </button>
        </div>

        <div class="review-q-text">${formatPlainStem(q.question).replace(/\n/g, '<br>')}</div>
        ${q.questionImage ? `<div style="margin:8px 0;"><img src="${q.questionImage}" alt="題目附圖" style="max-width:340px;max-height:180px;border-radius:8px;border:1px solid #e2e8f0;"></div>` : ''}

        <div class="review-choice-grid">
          <div class="review-choice-pill ${!isAnswered ? 'skipped' : isOk ? 'correct' : isSlow ? 'slow' : 'wrong'}">
            <span class="label">你的作答：</span>
            <b>${userChoiceLabel}</b>
          </div>
          <div class="review-choice-pill correct">
            <span class="label">標準正解：</span>
            <b class="font-kai">${correctAns}</b>
          </div>
        </div>

        <div class="review-sol-panel" id="detail-${idx}" style="display: ${a && a.result === 'bad' ? 'grid' : 'none'};">
          ${q.detail4D
            ? render4DExplanationHtml(q, q.type === 'mcq' ? (q.options || []) : [])
            : `
              ${expText ? `
                <div class="box insight">
                  <h4>💡 解析說明</h4>
                  <div>${expText}</div>
                </div>
              ` : ''}
              ${q.trap ? `
                <div class="box trap">
                  <h4>⚠️ 常犯錯誤診斷</h4>
                  <div>${q.trap}</div>
                </div>
              ` : ''}
            `}
        </div>
      </div>
    `;
  }).join('');

  const ebCount = getErrorBook().length;
  const app = document.getElementById('app');
  app.innerHTML = `
    <div class="view result">
      <div class="glass result-card wide" style="padding: 40px; margin: 0 auto;">
        <div style="font-size: 64px; line-height: 1">
          ${score >= 85 ? '🎉' : score >= 60 ? '💪' : '🌱'}
        </div>
        <div class="big" style="color: ${score >= 85 ? 'var(--ok)' : score >= 60 ? 'var(--slow)' : 'var(--bad)'}; margin: 12px 0;">
          ${score} 分
        </div>
        <p class="muted">
          ${state.quizTitle} · 已作答 ${answeredTotal} 題 ${skippedCnt > 0 ? `（另有 ${skippedCnt} 題跳過未作答）` : ''} · 總題數 ${testTotal} 題
        </p>

        <div class="result-bars">
          <div class="stat ok"><b>${okCnt}</b><span>秒殺熟練</span></div>
          <div class="stat pri"><b>${slowCnt}</b><span>想很久</span></div>
          <div class="stat bad"><b>${badCnt}</b><span>答錯進錯題</span></div>
        </div>

        <div class="result-actions">
          <button class="btn btn-primary btn-lg" id="btn-restart-unit">再練一次</button>
          ${ebCount > 0 ? `<button class="btn btn-ghost btn-lg" id="btn-goto-errors">查看錯題本 (${ebCount})</button>` : ''}
          <button class="btn btn-ghost btn-lg" id="btn-dl-session-md">📥 下載本次報告 (.md)</button>
          <button class="btn btn-ghost btn-lg" id="btn-res-home">返回首頁</button>
        </div>

        <div class="review-section">
          <div class="review-header-bar">
            <h3>📋 本次測驗答題明細回顧 (${testTotal} 題)</h3>
            <span style="font-size: 13px; color: var(--ink-2);">答錯題目已預設展開詳解</span>
          </div>
          <div class="review-list">${reviewItemsHtml}</div>
        </div>
      </div>
    </div>
  `;

  document.getElementById('btn-restart-unit').onclick = () => {
    if (state.quizMode === 'topic' || state.quizMode === 'topic_errors') {
      startQuiz(state.quizMode, state.currentTopicId, state.idiomSubFilter);
    } else if (state.quizMode === 'filtered_errors') {
      startQuiz('filtered_errors', { unit: state.currentUnitId, topic: state.currentTopicId });
    } else {
      startQuiz(state.quizMode, state.currentUnitId, getSelectedSchool(state.currentUnitId));
    }
  };
  const errBtn = document.getElementById('btn-goto-errors');
  if (errBtn) errBtn.onclick = () => renderErrorBookView(null, null);
  document.getElementById('btn-dl-session-md').onclick = () => downloadMarkdownReport(true);
  document.getElementById('btn-res-home').onclick = () => renderDashboardView();

  app.querySelectorAll('.btn-toggle-detail').forEach(btn => {
    btn.onclick = () => {
      const panel = document.getElementById(btn.getAttribute('data-target'));
      if (panel) {
        const hidden = panel.style.display === 'none';
        panel.style.display = hidden ? 'grid' : 'none';
        btn.textContent = hidden ? '收起詳解 ▴' : '📖 看詳解 ▾';
      }
    };
  });
}

// ============================================================================
// 6. 錯題本 (Error Book View)
// ============================================================================
function renderErrorBookView(filterUnit = null, filterTopic = null) {
  state.view = 'error_book';
  state.errorFilterUnit = filterUnit;
  state.errorFilterTopic = filterTopic;
  const eb = getErrorBook();
  const ecMap = getErrorCounts();
  const bank = getCleanBank();
  const errorQuestions = bank.filter(q => eb.includes(q.id));

  let displayed = errorQuestions;
  if (filterUnit) {
    displayed = displayed.filter(q => belongsToUnit(q, filterUnit));
  }
  if (filterTopic) {
    displayed = displayed.filter(q => q.domain === filterTopic || (Array.isArray(q.tags) && q.tags.includes(filterTopic)));
  }

  const unitTabsHtml = [
    `<button class="chip ${!filterUnit ? 'on' : ''}" data-filter-unit="all">全部課次 (${errorQuestions.length})</button>`,
    ...LESSONS.map(u => {
      const cnt = errorQuestions.filter(q => belongsToUnit(q, u.id)).length;
      if (cnt === 0) return '';
      const titleText = u.isExam ? `🏆 ${u.shortTitle || u.title} (${cnt})` : `${u.title} (${cnt})`;
      return `<button class="chip ${filterUnit === u.id ? 'on' : ''}" data-filter-unit="${u.id}">${titleText}</button>`;
    })
  ].join('');

  const pDiffs = Array.isArray(state.printConfig.difficulties) && state.printConfig.difficulties.length > 0
    ? state.printConfig.difficulties
    : [...ALL_DIFF_IDS];
  const printDiffChipsHtml = DIFFICULTY_TIERS.map(d => {
    const on = pDiffs.includes(d.id);
    return `<button type="button" class="chip diff-${d.id} ${on ? 'on' : ''}" data-print-diff-tier="${d.id}">${d.label}</button>`;
  }).join('');

  const topicsList = getCleanTopics();
  const topicTabsHtml = topicsList.length > 0 ? [
    `<button class="chip ${!filterTopic ? 'on' : ''}" data-filter-topic="all">全部弱點 (${errorQuestions.length})</button>`,
    ...topicsList.map(t => {
      const cnt = errorQuestions.filter(q => q.domain === t.id || (Array.isArray(q.tags) && q.tags.includes(t.id))).length;
      if (cnt === 0) return '';
      return `<button class="chip ${filterTopic === t.id ? 'on' : ''}" data-filter-topic="${t.id}">${t.icon} ${t.shortTitle} (${cnt})</button>`;
    })
  ].join('') : '';

  const listHtml = displayed.length > 0 ? displayed.map(q => {
    const u = LESSONS.find(x => x.id === q.lessonId) || {};
    const ec = ecMap[q.id] || 1;
    const correctAns = q.type === 'handwriting' ? q.correctAnswer : (q.options.find(o => o.isCorrect)?.text || '');
    return `
      <div class="err-item">
        <div>
          <div class="q-mini">${formatPlainStem(q.question).replace(/\n/g, '<br>')}</div>
          <div style="margin-top:6px;font-size:14.5px;color:#047857;font-weight:800;">
            ✅ 標準答案：<span class="font-kai">${correctAns}</span>
          </div>
          <div class="meta">
            <span class="tag">${u.title || q.lessonId}</span>
            ${q.school ? `<span class="tag" style="background:#e0e7ff; color:#3730a3; font-weight:700;">🏫 ${q.school}</span>` : ''}
            <span class="tag">${q.category || q.batch}</span>
            ${q.code ? `<span class="tag code-badge">🏷️ ${q.code}</span>` : ''}
            <span class="tag bad">🔥 累計錯 ${ec} 次</span>
            ${q.trap ? `<span class="tag" style="background: #fef2f2; color: #991b1b">盲點：${q.trap}</span>` : ''}
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;">
          <button class="btn btn-primary btn-sm" data-retry-q="${q.id}">重做此題</button>
          <button class="btn btn-ghost btn-sm" data-remove-err="${q.id}">✔ 已學會</button>
        </div>
      </div>
    `;
  }).join('') : `
    <div class="empty">
      <div class="emo">🌟</div>
      <h3>${errorQuestions.length === 0 ? '太棒了！目前沒有待消滅的錯題' : '這個篩選分類目前沒有錯題喔！'}</h3>
      <p class="muted">繼續保持，可以在首頁直接挑選課次或弱點專項挑戰！</p>
    </div>
  `;

  const isFiltered = !!(filterUnit || filterTopic);
  const curUser = getCurrentUserObj();
  const app = document.getElementById('app');
  app.innerHTML = `
    <div class="view error-book">
      <div class="section-title">
        <h2>🔥 ${curUser.icon} ${curUser.name} 的終身錯題本</h2>
        <div style="display: flex; gap: 8px; flex-wrap: wrap;">
          ${displayed.length > 0 && isFiltered ? `<button class="btn btn-primary" id="btn-drill-filtered-errors">🔥 消滅目前篩選錯題 (${displayed.length})</button>` : ''}
          ${errorQuestions.length > 0 && !isFiltered ? `<button class="btn btn-primary" id="btn-drill-all-errors">一鍵消滅全部錯題 (${errorQuestions.length})</button>` : ''}
          ${errorQuestions.length > 0 ? `<button class="btn btn-ghost" id="btn-print-errors">🖨️ 列印錯題卷</button>` : ''}
          <button class="btn btn-ghost" id="btn-err-back">← 回首頁</button>
        </div>
      </div>

      <div class="err-tabs">${unitTabsHtml}</div>
      ${topicTabsHtml ? `<div class="err-tabs" style="margin-top:-6px;">${topicTabsHtml}</div>` : ''}
      <div class="err-list">${listHtml}</div>
    </div>
  `;

  document.getElementById('btn-err-back').onclick = () => renderDashboardView();
  const printErrBtn = document.getElementById('btn-print-errors');
  if (printErrBtn) {
    printErrBtn.onclick = () => {
      state.printConfig.unitIds = ['ERROR_BOOK'];
      state.printConfig.topicId = null;
      state.printConfig.batch = 'ALL';
      state.printConfig.band = 'ALL';
      state.printConfig.difficulties = [...ALL_DIFF_IDS];
      state.printSelectionIds = null;
      renderPrintSetupView();
    };
  }
  const drillBtn = document.getElementById('btn-drill-all-errors');
  if (drillBtn) drillBtn.onclick = () => startQuiz('error_book');
  const drillFilteredBtn = document.getElementById('btn-drill-filtered-errors');
  if (drillFilteredBtn) {
    drillFilteredBtn.onclick = () => {
      if (filterTopic && !filterUnit) startQuiz('topic_errors', filterTopic);
      else if (filterUnit && !filterTopic) startQuiz('unit_errors', filterUnit);
      else startQuiz('filtered_errors', { unit: filterUnit, topic: filterTopic });
    };
  }

  app.querySelectorAll('[data-filter-unit]').forEach(btn => {
    btn.onclick = () => {
      const u = btn.getAttribute('data-filter-unit');
      renderErrorBookView(u === 'all' ? null : u, filterTopic);
    };
  });

  app.querySelectorAll('[data-filter-topic]').forEach(btn => {
    btn.onclick = () => {
      const t = btn.getAttribute('data-filter-topic');
      renderErrorBookView(filterUnit, t === 'all' ? null : t);
    };
  });

  app.querySelectorAll('[data-retry-q]').forEach(btn => {
    btn.onclick = () => {
      const qId = btn.getAttribute('data-retry-q');
      const q = bank.find(x => x.id === qId);
      if (q) {
        state.quizPreserveOrder = false;
        state.quizQuestions = prepareSortedQuizQuestions([q]);
        state.quizIndex = 0;
        state.drawerOpen = false;
        state.quizMode = 'error_book';
        state.currentUnitId = q.lessonId;
        state.currentTopicId = null;
        state.quizTitle = `🎯 單題重練 · ${q.category || ''}`;
        state.answers = {};
        state.sessionHistory = [];
        if (q.type === 'mcq') state.optionOrders[q.id] = [...q.options];
        state.view = 'quiz';
        renderQuizQuestion();
      }
    };
  });

  app.querySelectorAll('[data-remove-err]').forEach(btn => {
    btn.onclick = () => {
      const qId = btn.getAttribute('data-remove-err');
      const uid = state.currentUser;
      const nowTs = Date.now();
      let mState = getOrBootstrapMistakeState(uid);
      if (hasMistakeSyncCore()) {
        mState = MistakeSyncCore.removeMistake(mState, qId, nowTs);
        saveMistakeState(mState, uid);
        saveErrorBook(MistakeSyncCore.deriveErrorBook(mState), uid);
      } else {
        saveErrorBook(getErrorBook(uid).filter(id => id !== qId), uid);
      }
      const ms = getMasteredIds(uid);
      if (!ms.includes(qId)) saveMasteredIds([...ms, qId], uid);
      saveSlowIds(getSlowIds(uid).filter(id => id !== qId), uid);
      saveLocalUpdatedAt(nowTs, uid);
      scheduleCloudPush();
      renderErrorBookView(filterUnit, filterTopic);
      showToast('✔ 已從錯題本移出並標記為精熟！');
    };
  });
}

// ============================================================================
// 7. A4 考卷排版與預覽出卷 (Print Setup View — 對齊 3 層級聯篩選與 PrintQRCore)
// ============================================================================
function getPrintBasePool() {
  const bank = getCleanBank();
  const activeTopicId = state.printConfig.topicId;
  if (activeTopicId) {
    return getTopicPool(activeTopicId, 'ALL');
  }
  const unitIds = Array.isArray(state.printConfig.unitIds) ? state.printConfig.unitIds : [];
  const hasErrorBook = unitIds.includes('ERROR_BOOK');
  const normalUnitIds = unitIds.filter(id => id !== 'ERROR_BOOK');
  if (hasErrorBook) {
    const eb = getErrorBook();
    const errPool = bank.filter(q => eb.includes(q.id));
    return normalUnitIds.length > 0
      ? errPool.filter(q => normalUnitIds.some(uId => belongsToUnit(q, uId)))
      : errPool;
  }
  return bank.filter(q => normalUnitIds.some(uId => belongsToUnit(q, uId)));
}

function normalizePrintSelection(raw, defs, counts) {
  if (typeof window !== 'undefined' && window.PrintQRCore && typeof window.PrintQRCore.normalizeMultiSelection === 'function') {
    return window.PrintQRCore.normalizeMultiSelection(raw, defs, counts);
  }
  const validNonAll = (Array.isArray(defs) ? defs : [])
    .map(d => (typeof d === 'string' ? d : d && d.id))
    .filter(id => id && id !== 'ALL');
  const nonZeroIds = counts
    ? validNonAll.filter(id => (counts[id] || 0) > 0)
    : validNonAll;
  if (raw == null || raw === '' || raw === 'ALL') return ['ALL'];
  const rawArr = Array.isArray(raw) ? raw : [raw];
  if (rawArr.length === 0 || rawArr.includes('ALL')) return ['ALL'];
  const rawSet = new Set(rawArr.map(v => String(v)));
  const filtered = nonZeroIds.filter(id => rawSet.has(id));
  if (filtered.length === 0 || (nonZeroIds.length > 0 && filtered.length >= nonZeroIds.length)) {
    return ['ALL'];
  }
  return filtered;
}

function togglePrintSelection(current, clickedId, defs, counts) {
  if (typeof window !== 'undefined' && window.PrintQRCore && typeof window.PrintQRCore.toggleMultiSelection === 'function') {
    return window.PrintQRCore.toggleMultiSelection(current, clickedId, defs, counts);
  }
  if (!clickedId || clickedId === 'ALL') return ['ALL'];
  const cur = normalizePrintSelection(current, defs, counts);
  if (cur.includes('ALL')) return normalizePrintSelection([clickedId], defs, counts);
  const next = cur.includes(clickedId) ? cur.filter(id => id !== clickedId) : [...cur, clickedId];
  return normalizePrintSelection(next, defs, counts);
}

function isPrintSelectionActive(activeVal, id) {
  if (typeof window !== 'undefined' && window.PrintQRCore && typeof window.PrintQRCore.isSelectionActive === 'function') {
    return window.PrintQRCore.isSelectionActive(activeVal, id);
  }
  if (Array.isArray(activeVal)) {
    if (activeVal.length === 0 || activeVal.includes('ALL')) return id === 'ALL';
    return id !== 'ALL' && activeVal.includes(id);
  }
  if (!activeVal || activeVal === 'ALL') return id === 'ALL';
  return activeVal === id;
}

function getPrintCascadeData() {
  const basePool = getPrintBasePool();
  const reqBatch = state.printConfig.batch || 'ALL';
  let reqBand = state.printConfig.band || 'ALL';
  const pDiffs = state.printConfig.difficulties;
  if (reqBand === 'ALL' && Array.isArray(pDiffs) && pDiffs.length > 0 && pDiffs.length < ALL_DIFF_IDS.length) {
    reqBand = pDiffs.length === 1 ? pDiffs[0] : [...pDiffs];
  }

  let cascadeRes;
  if (typeof window !== 'undefined' && window.PrintQRCore && typeof window.PrintQRCore.computeCascadeCounts === 'function') {
    cascadeRes = window.PrintQRCore.computeCascadeCounts({
      basePool,
      batchDefs: PRINT_BATCH_DEFS,
      bandDefs: PRINT_BAND_DEFS,
      activeBatch: reqBatch,
      activeBand: reqBand
    });
  } else {
    const batchCounts = { ALL: basePool.length };
    PRINT_BATCH_DEFS.forEach(def => {
      if (def.id !== 'ALL') batchCounts[def.id] = basePool.filter(q => def.match(q)).length;
    });
    const activeBatches = normalizePrintSelection(reqBatch, PRINT_BATCH_DEFS, batchCounts);
    const activeBatchDefs = PRINT_BATCH_DEFS.filter(d => activeBatches.includes(d.id));
    const batchPool = activeBatches.includes('ALL')
      ? basePool
      : basePool.filter(q => activeBatchDefs.some(def => def.match(q)));

    const bandCounts = { ALL: batchPool.length };
    PRINT_BAND_DEFS.forEach(def => {
      if (def.id !== 'ALL') bandCounts[def.id] = batchPool.filter(q => def.match(q)).length;
    });
    const activeBands = normalizePrintSelection(reqBand, PRINT_BAND_DEFS, bandCounts);
    const activeBandDefs = PRINT_BAND_DEFS.filter(d => activeBands.includes(d.id));
    const pool = activeBands.includes('ALL')
      ? batchPool
      : batchPool.filter(q => activeBandDefs.some(def => def.match(q)));

    const activeBatch = activeBatches.length === 1 ? activeBatches[0] : activeBatches;
    const activeBand = activeBands.length === 1 ? activeBands[0] : activeBands;
    cascadeRes = { basePool, batchPool, pool, batchCounts, bandCounts, activeBatch, activeBand, activeBatches, activeBands };
  }

  state.printConfig.batch = cascadeRes.activeBatch;
  state.printConfig.band = cascadeRes.activeBand;
  state.printConfig.difficulties = cascadeRes.activeBands.includes('ALL')
    ? [...ALL_DIFF_IDS]
    : [...cascadeRes.activeBands];

  return cascadeRes;
}

function renderPrintSetupView() {
  state.view = 'print';
  if (!state.printConfig.unitIds.some(id => id === 'ERROR_BOOK' || LESSONS.some(l => l.id === id))) {
    const defUnit = LESSONS.find(l => l.id === 'EXAM_FINAL') || LESSONS[0];
    if (defUnit) state.printConfig.unitIds = [defUnit.id];
  }

  const eb = getErrorBook();
  const errCount = eb.length;
  const isErrChecked = state.printConfig.unitIds.includes('ERROR_BOOK');
  const errorBookCheckHtml = `
    <label class="unit-error-book ${errCount === 0 ? 'disabled' : ''}" title="${errCount === 0 ? '目前沒有任何待消滅錯題' : '從個人錯題本中篩選出題'}">
      <input type="checkbox" value="ERROR_BOOK" ${isErrChecked ? 'checked' : ''} ${errCount === 0 ? 'disabled' : ''} data-print-unit-toggle>
      <span>🔥 個人錯題本 (${errCount} 題)</span>
    </label>
  `;

  const unitChecksHtml = errorBookCheckHtml + LESSONS.map(u => {
    const chk = state.printConfig.unitIds.includes(u.id) ? 'checked' : '';
    const labelText = u.isExam ? `🏆 ${u.title}` : u.title;
    return `
      <label>
        <input type="checkbox" value="${u.id}" ${chk} data-print-unit-toggle>
        <span>${labelText}</span>
      </label>
    `;
  }).join('');

  const cascade = getPrintCascadeData();
  const totalAvail = cascade.pool.length;
  const sliderMax = Math.max(1, totalAvail);
  if (!state.printConfig.count || state.printConfig.count < 1) {
    state.printConfig.count = Math.min(10, sliderMax);
  } else if (state.printConfig.count > sliderMax) {
    state.printConfig.count = sliderMax;
  }

  const batchChipsHtml = PRINT_BATCH_DEFS.map(b => {
    const cnt = cascade.batchCounts[b.id] || 0;
    const isOn = isPrintSelectionActive(cascade.activeBatches, b.id);
    const disabled = b.id !== 'ALL' && cnt === 0 ? 'disabled' : '';
    return `<button type="button" class="chip ${isOn ? 'on' : ''}" data-print-batch="${b.id}" aria-pressed="${isOn ? 'true' : 'false'}" ${disabled}>${b.label} <small>(${cnt})</small></button>`;
  }).join('');

  const bandChipsHtml = PRINT_BAND_DEFS.map(bd => {
    const cnt = cascade.bandCounts[bd.id] || 0;
    const isOn = isPrintSelectionActive(cascade.activeBands, bd.id);
    const disabled = bd.id !== 'ALL' && cnt === 0 ? 'disabled' : '';
    const cls = bd.id !== 'ALL' ? `diff-${bd.id}` : '';
    return `<button type="button" class="chip ${cls} ${isOn ? 'on' : ''}" data-print-band="${bd.id}" aria-pressed="${isOn ? 'true' : 'false'}" ${disabled}>${bd.label} <small>(${cnt})</small></button>`;
  }).join('');

  const topicsList = getCleanTopics();
  const curPrintMode = state.printConfig.printMode || 'student';
  const app = document.getElementById('app');
  app.innerHTML = `
    <div class="view print-setup">
      <aside class="glass setup-panel no-print">
        <h3>🖨️ A4 國語考卷設定</h3>

        <div class="field">
          <label>輸出模式（同批題目即時切換）：</label>
          <div class="seg print-mode-seg" style="display: flex; gap: 6px; flex-wrap: wrap;">
            <button type="button" class="chip ${curPrintMode === 'student' ? 'on' : ''}" data-print-mode="student">📄 學生空白測驗卷</button>
            <button type="button" class="chip ${curPrintMode === 'parent' ? 'on' : ''}" data-print-mode="parent">🔑 家長詳解攻略卷</button>
          </div>
        </div>

        ${topicsList.length > 0 ? `
          <div class="field">
            <label>依八大弱點主題出卷（選填）：</label>
            <select id="print-topic-select" class="exam-school-select" style="width:100%;padding:8px 10px;border-radius:10px;border:1.5px solid var(--line);font-size:13.5px;font-weight:700;background:#fff;cursor:pointer;">
              <option value="">不限主題（依下方勾選課次）</option>
              ${topicsList.map(t => `<option value="${t.id}" ${state.printConfig.topicId === t.id ? 'selected' : ''}>${t.title}</option>`).join('')}
            </select>
          </div>
        ` : ''}

        <div class="field">
          <label>1. 選擇出題範圍：</label>
          <div class="check-list">${unitChecksHtml}</div>
        </div>

        <div class="field">
          <label>2. 考卷題型分類：</label>
          <div class="seg" id="print-batch-seg">${batchChipsHtml}</div>
        </div>

        <div class="field">
          <label>3. ⭐ 題目難度：</label>
          <div class="seg" id="print-band-seg">${bandChipsHtml}</div>
        </div>

        <div class="field">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
            <label style="margin-bottom: 0;">題目數量：</label>
            <button type="button" class="btn btn-sm btn-ghost" id="btn-print-pick-all" style="padding: 2px 10px; font-size: 12.5px; border-radius: 8px; font-weight: 700; color: var(--primary);" title="直接設為目前可用題池全部題數">
              ⚡ 出齊全部 (<span id="avail-pool-count">${totalAvail}</span> 題)
            </button>
          </div>
          <div class="range-row">
            <input type="range" id="print-q-count" min="1" max="${sliderMax}" value="${state.printConfig.count}">
            <b id="print-q-count-val">${state.printConfig.count}</b>
          </div>
        </div>

        <button class="btn btn-primary btn-lg btn-block" id="btn-do-print">
          🖨️ 立即列印此考卷 (A4)
        </button>
        <button class="btn btn-ghost btn-block" id="btn-shuffle-print" style="margin-top: 8px;">
          🎲 換一批題目
        </button>
        <button class="btn btn-ghost btn-block" id="btn-print-back" style="margin-top: 8px;">
          ← 取消回首頁
        </button>
      </aside>

      <section class="preview-wrap">
        <div id="paper-container"></div>
      </section>
    </div>
  `;

  const syncPrintCascadeUI = () => {
    const nextCascade = getPrintCascadeData();
    const batchSeg = document.getElementById('print-batch-seg');
    if (batchSeg) {
      batchSeg.querySelectorAll('[data-print-batch]').forEach(btn => {
        const bid = btn.getAttribute('data-print-batch');
        const cnt = nextCascade.batchCounts[bid] || 0;
        const isOn = isPrintSelectionActive(nextCascade.activeBatches, bid);
        btn.classList.toggle('on', isOn);
        btn.setAttribute('aria-pressed', isOn ? 'true' : 'false');
        btn.disabled = bid !== 'ALL' && cnt === 0;
        const sm = btn.querySelector('small');
        if (sm) sm.textContent = `(${cnt})`;
      });
    }
    const bandSeg = document.getElementById('print-band-seg');
    if (bandSeg) {
      bandSeg.querySelectorAll('[data-print-band]').forEach(btn => {
        const bdid = btn.getAttribute('data-print-band');
        const cnt = nextCascade.bandCounts[bdid] || 0;
        const isOn = isPrintSelectionActive(nextCascade.activeBands, bdid);
        btn.classList.toggle('on', isOn);
        btn.setAttribute('aria-pressed', isOn ? 'true' : 'false');
        btn.disabled = bdid !== 'ALL' && cnt === 0;
        const sm = btn.querySelector('small');
        if (sm) sm.textContent = `(${cnt})`;
      });
    }
    const avail = nextCascade.pool.length;
    const nextMax = Math.max(1, avail);
    if (!state.printConfig.count || state.printConfig.count < 1) {
      state.printConfig.count = Math.min(10, nextMax);
    } else if (state.printConfig.count > nextMax) {
      state.printConfig.count = nextMax;
    }
    const availEl = document.getElementById('avail-pool-count');
    if (availEl) availEl.textContent = String(avail);
    const rangeEl = document.getElementById('print-q-count');
    const valEl = document.getElementById('print-q-count-val');
    if (rangeEl) {
      rangeEl.max = String(nextMax);
      rangeEl.value = String(state.printConfig.count);
    }
    if (valEl) valEl.textContent = String(state.printConfig.count);
    renderPaperSheet();
  };

  renderPaperSheet();

  app.querySelectorAll('[data-print-mode]').forEach(btn => {
    btn.onclick = () => {
      state.printConfig.printMode = btn.getAttribute('data-print-mode') || 'student';
      app.querySelectorAll('[data-print-mode]').forEach(b => b.classList.remove('on'));
      btn.classList.add('on');
      renderPaperSheet();
    };
  });

  const printTopicSel = document.getElementById('print-topic-select');
  if (printTopicSel) {
    printTopicSel.onchange = () => {
      state.printConfig.topicId = printTopicSel.value || null;
      state.printSelectionIds = null;
      syncPrintCascadeUI();
    };
  }

  app.querySelectorAll('[data-print-unit-toggle]').forEach(chk => {
    chk.onchange = () => {
      const uId = chk.value;
      if (chk.checked) {
        if (!state.printConfig.unitIds.includes(uId)) state.printConfig.unitIds.push(uId);
      } else {
        state.printConfig.unitIds = state.printConfig.unitIds.filter(x => x !== uId);
      }
      if (state.printConfig.unitIds.length === 0) {
        chk.checked = true;
        state.printConfig.unitIds.push(uId);
        showToast('至少勾選一個出題範圍！');
        return;
      }
      state.printConfig.topicId = null;
      state.printSelectionIds = null;
      if (printTopicSel) printTopicSel.value = '';
      syncPrintCascadeUI();
    };
  });

  app.querySelectorAll('[data-print-batch]').forEach(btn => {
    btn.onclick = () => {
      if (btn.disabled) return;
      const clickedId = btn.getAttribute('data-print-batch') || 'ALL';
      const curCascade = getPrintCascadeData();
      const nextList = togglePrintSelection(
        curCascade.activeBatches,
        clickedId,
        PRINT_BATCH_DEFS,
        curCascade.batchCounts
      );
      state.printConfig.batch = nextList.length === 1 ? nextList[0] : nextList;
      state.printSelectionIds = null;
      syncPrintCascadeUI();
    };
  });

  app.querySelectorAll('[data-print-band]').forEach(btn => {
    btn.onclick = () => {
      if (btn.disabled) return;
      const clickedId = btn.getAttribute('data-print-band') || 'ALL';
      const curCascade = getPrintCascadeData();
      const nextList = togglePrintSelection(
        curCascade.activeBands,
        clickedId,
        PRINT_BAND_DEFS,
        curCascade.bandCounts
      );
      state.printConfig.band = nextList.length === 1 ? nextList[0] : nextList;
      state.printConfig.difficulties = nextList.includes('ALL') ? [...ALL_DIFF_IDS] : [...nextList];
      state.printSelectionIds = null;
      syncPrintCascadeUI();
    };
  });

  const rangeInput = document.getElementById('print-q-count');
  const rangeVal = document.getElementById('print-q-count-val');
  if (rangeInput) {
    rangeInput.oninput = () => {
      state.printConfig.count = parseInt(rangeInput.value, 10) || 1;
      if (rangeVal) rangeVal.textContent = String(state.printConfig.count);
      state.printSelectionIds = null;
      renderPaperSheet();
    };
  }

  const pickAllBtn = document.getElementById('btn-print-pick-all');
  if (pickAllBtn) {
    pickAllBtn.onclick = () => {
      const avail = getPrintCascadeData().pool.length;
      if (avail <= 0) {
        showToast('目前篩選條件下沒有可用題目喔！');
        return;
      }
      state.printConfig.count = avail;
      if (rangeInput) {
        rangeInput.max = String(avail);
        rangeInput.value = String(avail);
      }
      if (rangeVal) rangeVal.textContent = String(avail);
      state.printSelectionIds = null;
      renderPaperSheet();
      showToast(`⚡ 已設為出齊全部 ${avail} 題！`);
    };
  }

  const shuffleBtn = document.getElementById('btn-shuffle-print');
  if (shuffleBtn) {
    shuffleBtn.onclick = () => {
      state.printSelectionIds = null;
      renderPaperSheet();
      showToast('🎲 已隨機換一批考卷題目！');
    };
  }
  const doPrintBtn = document.getElementById('btn-do-print');
  if (doPrintBtn) doPrintBtn.onclick = () => window.print();
  const backBtn = document.getElementById('btn-print-back');
  if (backBtn) backBtn.onclick = () => renderDashboardView();
}

function renderPaperSheet() {
  const container = document.getElementById('paper-container');
  if (!container) return;

  const bank = getCleanBank();
  const activeTopicId = state.printConfig.topicId;
  const unitIds = Array.isArray(state.printConfig.unitIds) ? state.printConfig.unitIds : [];
  const hasErrorBook = unitIds.includes('ERROR_BOOK');
  const cascade = getPrintCascadeData();
  const pool = cascade.pool;

  if (pool.length === 0) {
    state.printSelectionIds = null;
    container.innerHTML = `
      <div class="paper">
        <div class="empty" style="padding: 48px 20px; text-align: center;">
          <div class="emo" style="font-size: 42px;">${hasErrorBook ? '🔥' : '⭐'}</div>
          <h3>${hasErrorBook ? '目前個人錯題本在這個條件下沒有待消滅題目' : '目前勾選的課次／主題在這個條件內沒有題目'}</h3>
          <p class="muted">請在左側調整出題範圍、題型分類或星星難度，即可立即產生試卷！</p>
        </div>
      </div>
    `;
    return;
  }

  let rawSelected = [];
  if (Array.isArray(state.printSelectionIds) && state.printSelectionIds.length > 0) {
    rawSelected = state.printSelectionIds.map(id => pool.find(q => q.id === id)).filter(Boolean);
  }
  if (rawSelected.length === 0) {
    // 方案 5：以 passageId 為原子單位打包抽題，確保閱讀／選項庫題組整組出現不拆散
    const groupMap = new Map();
    const buckets = [];
    for (const q of pool) {
      if (q.passageId) {
        if (!groupMap.has(q.passageId)) {
          const arr = [];
          groupMap.set(q.passageId, arr);
          buckets.push(arr);
        }
        groupMap.get(q.passageId).push(q);
      } else {
        buckets.push([q]);
      }
    }
    buckets.forEach(b => {
      if (b.length > 1) b.sort((a, b2) => (a.passageOrder || 0) - (b2.passageOrder || 0));
    });
    const shuffledBuckets = [...buckets].sort(() => Math.random() - 0.5);
    const pickedBuckets = [];
    let totalPicked = 0;
    const limit = state.printConfig.count;
    for (const b of shuffledBuckets) {
      if (totalPicked === 0 || (totalPicked < limit && totalPicked + b.length <= limit + 2)) {
        pickedBuckets.push(b);
        totalPicked += b.length;
        if (totalPicked >= limit) break;
      }
    }
    rawSelected = pickedBuckets.flat();
  }

  const passageOrdered = orderPassageGroupsInPool(rawSelected);
  const fallbackGroupAndOrder = (items, defs) => {
    const chineseNums = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
    const buckets = defs.map(def => ({ def, items: [] }));
    const other = { def: { id: 'other', title: '其他題目' }, items: [] };
    for (const item of (Array.isArray(items) ? items : [])) {
      const bucket = buckets.find(b => b.def.match(item)) || other;
      bucket.items.push(item);
    }
    const nonEmpty = [...buckets, other].filter(b => b.items.length > 0);
    const ordered = [];
    const sections = [];
    let nextNo = 1;
    nonEmpty.forEach((b, idx) => {
      const startNo = nextNo;
      const wrapped = b.items.map(item => {
        ordered.push(item);
        return { item, qNo: nextNo++ };
      });
      sections.push({
        id: b.def.id,
        title: b.def.title,
        chineseNo: chineseNums[idx] || String(idx + 1),
        items: wrapped,
        startNo,
        endNo: nextNo - 1,
        count: wrapped.length
      });
    });
    return { ordered, sections };
  };
  const grouped = (typeof window !== 'undefined' && window.PrintQRCore && typeof window.PrintQRCore.groupAndOrderForPrint === 'function')
    ? window.PrintQRCore.groupAndOrderForPrint(passageOrdered, PRINT_SECTION_DEFS)
    : fallbackGroupAndOrder(passageOrdered, PRINT_SECTION_DEFS);
  const selected = grouped.ordered;
  const sections = grouped.sections;
  state.printSelectionIds = selected.map(q => q.id);

  const isParentMode = (state.printConfig.printMode || 'student') === 'parent';
  const curUser = getCurrentUserObj();
  const DEFAULT_PUBLIC_APP_URL = 'https://ddd8836203.github.io/chinese_review_5/';
  let checkUrl = '';
  if (typeof window !== 'undefined' && window.PrintQRCore && typeof window.PrintQRCore.buildPrintQrUrl === 'function') {
    checkUrl = window.PrintQRCore.buildPrintQrUrl({
      defaultPublicUrl: DEFAULT_PUBLIC_APP_URL,
      user: state.currentUser,
      mode: hasErrorBook ? 'error_book' : '',
      selected,
      bank
    });
  } else {
    const proto = (typeof window !== 'undefined' && window.location && window.location.protocol) || '';
    const host = (typeof window !== 'undefined' && window.location && window.location.hostname) || '';
    const isLocalHost = proto === 'file:' || host === 'localhost' || host === '127.0.0.1' || host === '::1' || !host;
    const qrBaseUrl = isLocalHost ? DEFAULT_PUBLIC_APP_URL : `${window.location.origin}${window.location.pathname}`;
    const qIds = selected.map(q => encodeURIComponent(q.id)).join(',');
    const modeParam = hasErrorBook ? '&mode=error_book' : '';
    checkUrl = `${qrBaseUrl}?user=${encodeURIComponent(state.currentUser)}${modeParam}&quiz_ids=${qIds}`;
  }
  const qrSvg = makeQRCode(checkUrl);

  const topicObj = activeTopicId ? getCleanTopics().find(t => t.id === activeTopicId) : null;
  const titleUnits = topicObj
    ? `${topicObj.title}（弱點專項）`
    : unitIds.map(uId => {
        if (uId === 'ERROR_BOOK') return `🔥 ${curUser.name} 個人錯題本`;
        const u = LESSONS.find(x => x.id === uId);
        return u ? u.title : uId;
      }).join('、');

  const renderParentNote = q => {
    if (!isParentMode) return '';
    const letters = ['A', 'B', 'C', 'D'];
    const cIdx = q.type === 'mcq' ? (q.options || []).findIndex(o => o.isCorrect) : -1;
    const cOpt = cIdx >= 0 ? q.options[cIdx] : null;
    const cLbl = cOpt ? (cOpt.label || letters[cIdx] || (cIdx + 1)) : '';
    const ansText = q.type === 'handwriting' ? q.correctAnswer : (cOpt ? `(${cLbl}) ${cOpt.text}` : '');
    const insight = (q.detail4D && q.detail4D.insight) ? q.detail4D.insight : (q.explanation || '');
    const compare = (q.extensionStudy && q.extensionStudy.conceptCompare) ? q.extensionStudy.conceptCompare : '';
    const rubricHtml = (q.handwritingMode === 'open' && Array.isArray(q.rubric) && q.rubric.length > 0)
      ? `<div><b>📋 批改要點：</b><ul class="print-open-sol-list">${q.rubric.map(r => `<li>${escapeHtml(r)}</li>`).join('')}</ul></div>`
      : '';
    const samplesHtml = (q.handwritingMode === 'open' && Array.isArray(q.sampleAnswers) && q.sampleAnswers.length > 0)
      ? `<div><b>🌟 參考範本：</b><ul class="print-open-sol-list font-kai">${q.sampleAnswers.map(s => `<li>${escapeHtml(s)}</li>`).join('')}</ul></div>`
      : '';
    return `
      <div class="print-parent-sol">
        <div><b>✅ 正解：</b><span class="font-kai">${escapeHtml(ansText)}</span></div>
        ${rubricHtml}
        ${samplesHtml}
        ${insight ? `<div><b>💡 要點：</b>${escapeHtml(insight)}</div>` : ''}
        ${q.trap ? `<div><b>⚠️ 避坑：</b>${escapeHtml(q.trap)}</div>` : ''}
        ${compare ? `<div><b>⚖️ 對照：</b>${escapeHtml(compare)}</div>` : ''}
      </div>
    `;
  };

  const printedPassages = new Set();
  const renderPrintQuestion = (q, qNo) => {
    const pObj = getPassageObj(q);
    let passageHeaderHtml = '';
    if (q.passageId && !printedPassages.has(q.passageId)) {
      printedPassages.add(q.passageId);
      if (pObj && pObj.text) {
        const isClk = (q.passageKind || pObj.kind) === 'cloze_bank';
        passageHeaderHtml = `
          <div class="print-passage-box ${isClk ? 'print-cloze-bank' : ''}">
            <h4>${isClk ? '📚 共用選項庫' : '📖 閱讀題組文本'}：${escapeHtml(pObj.title || '')}</h4>
            <div class="print-passage-text">${escapeHtml(pObj.text).replace(/\n/g, '<br>')}</div>
          </div>
        `;
      }
    }

    if (q.type === 'handwriting') {
      if (q.handwritingMode === 'open') {
        const blankLinesHtml = !isParentMode
          ? '<div class="print-open-lines"><div class="print-open-line"></div><div class="print-open-line"></div><div class="print-open-line"></div></div>'
          : '';
        return `
          ${passageHeaderHtml}
          <div class="pq" data-print-qno="${qNo}">
            <div class="pq-title">
              <span class="pq-no">${qNo}.</span>
              <div style="flex:1;font-size:12.5pt;line-height:1.75;">
                <small style="font-family:var(--font);font-size:9.5pt;color:#555;">[${q.code || q.category || '手寫表達'}]</small>
                ${escapeHtml(q.question || '').replace(/\n/g, '<br>')}
                ${q.questionImage ? `<div><img src="${q.questionImage}" alt="附圖" class="print-q-img"></div>` : ''}
                ${blankLinesHtml}
                ${renderParentNote(q)}
              </div>
            </div>
          </div>
        `;
      }
      const stemWithBoxes = stripStemNumber(q.question || '').replace(/\[\[(國字|注音):(.*?):(.*?)\]\]/g, (_, mode, prompt, ans) => {
        return `<span class="print-hw-blank"><span>${prompt}</span><span class="print-hw-box font-kai">${isParentMode ? escapeHtml(ans) : ''}</span></span>`;
      });
      return `
        ${passageHeaderHtml}
        <div class="pq" data-print-qno="${qNo}">
          <div class="pq-title">
            <span class="pq-no">${qNo}.</span>
              <div class="font-kai" style="font-size:15.5pt;line-height:2.1;">
              <small style="font-family:var(--font);font-size:10pt;color:#555;">[${q.code || q.category || '國字注音'}]</small>
              ${stemWithBoxes}
              ${q.questionImage ? `<div><img src="${q.questionImage}" alt="附圖" class="print-q-img"></div>` : ''}
              ${renderParentNote(q)}
            </div>
          </div>
        </div>
      `;
    } else {
      const isClozeSub = !!(pObj && pObj.text && (q.passageKind || pObj.kind) === 'cloze_bank');
      const optsHtml = isClozeSub
        ? ''
        : (q.options || []).map((o, oi) => `<div>(${o.label || ['A','B','C','D'][oi] || (oi+1)}) ${o.text}</div>`).join('');
      const optCols = (typeof window !== 'undefined' && window.PrintQRCore && typeof window.PrintQRCore.computeOptionColumns === 'function')
        ? window.PrintQRCore.computeOptionColumns(q.options, { compact: false })
        : 2;
      return `
        ${passageHeaderHtml}
        <div class="pq" data-print-qno="${qNo}">
          <div class="pq-title">
            <span class="pq-no">${qNo}.</span>
            <div style="flex:1;">
              <div><b>(　　)</b> <small style="font-size:9.5pt;color:#555;">[${q.code || q.category || ''}]</small> ${stripStemNumber(q.question || '').replace(/\n/g, '<br>')}</div>
              ${q.questionImage ? `<div><img src="${q.questionImage}" alt="附圖" class="print-q-img"></div>` : ''}
              ${optsHtml ? `<div class="print-mcq-grid cols-${optCols}" style="margin-top:6px;font-size:12.5pt;">${optsHtml}</div>` : ''}
              ${renderParentNote(q)}
            </div>
          </div>
        </div>
      `;
    }
  };
  const questionsHtml = sections.map(sec => {
    const itemsHtml = sec.items.map(({ item, qNo }) => renderPrintQuestion(item, qNo)).join('');
    return `
      <section class="print-section print-section-${sec.id}">
        <h3 class="print-section-head">${sec.chineseNo}、${escapeHtml(sec.title)} <small>（第 ${sec.startNo}${sec.endNo > sec.startNo ? `～${sec.endNo}` : ''} 題，共 ${sec.count} 題）</small></h3>
        <div class="print-section-body">${itemsHtml}</div>
      </section>
    `;
  }).join('');

  const batchLabel = (Array.isArray(cascade.activeBatches) && !cascade.activeBatches.includes('ALL'))
    ? PRINT_BATCH_DEFS.filter(b => b.id !== 'ALL' && cascade.activeBatches.includes(b.id)).map(b => b.label).join('＋')
    : '';
  const printDiffLabel = (Array.isArray(cascade.activeBands) && !cascade.activeBands.includes('ALL'))
    ? PRINT_BAND_DEFS.filter(bd => bd.id !== 'ALL' && cascade.activeBands.includes(bd.id)).map(bd => bd.short || bd.label).join('＋')
    : '';
  container.innerHTML = `
    <div class="paper">
      <div class="paper-head">
        <div>
          <h2>五上國語特訓・${isParentMode ? '🔑 家長詳解攻略卷' : (hasErrorBook ? '🔥 個人錯題消滅卷' : '隨堂實戰測驗卷')}</h2>
          <div class="sub">範圍：${titleUnits}${batchLabel ? ` ｜ 題型：${batchLabel}` : ''}${printDiffLabel ? ` ｜ 難度：${printDiffLabel}` : ''}（共 ${selected.length} 題）</div>
          <div class="paper-fields">
            <span>姓名：<b>${curUser.name}</b></span>
            <span>日期：<i></i></span>
            <span>得分：<i></i> 分</span>
          </div>
        </div>
        <div class="paper-qr">
          ${qrSvg}
          <div>📱 掃描秒對答案</div>
        </div>
      </div>

      <div class="paper-body">
        ${questionsHtml}
      </div>

      <div class="paper-foot">
        作答完畢後，請用 iPad 或手機掃描右上角 QR Code，即可開啟本卷專屬題目對答案並自動建立錯題本。
      </div>
    </div>
  `;
}

// ============================================================================
// 8. 匯出給 AI (Export View)
// ============================================================================
function buildMarkdownReport(singleSession = false) {
  const curUser = getCurrentUserObj();
  const bank = getCleanBank();
  const eb = getErrorBook();
  const ec = getErrorCounts();
  const errQs = bank.filter(q => eb.includes(q.id));

  const lines = [
    `# 📊 五上國語特訓 學習診斷與錯題報告`,
    `- **學生**：${curUser.name} (${curUser.role})`,
    `- **匯出時間**：${new Date().toLocaleString('zh-TW')}`,
    ``
  ];

  if (singleSession && state.lastFinishedSession) {
    const s = state.lastFinishedSession;
    lines.push(`## 一、本次測驗成績摘要`);
    lines.push(`- **單元**：${s.title}`);
    lines.push(`- **百分制得分**：**${s.score} 分**（共 ${s.total} 題）`);
    lines.push(`- **三態統計**：✅ 秒殺 ${s.okCnt} 題 ｜ ⏳ 想很久 ${s.slowCnt} 題 ｜ ❌ 答錯 ${s.badCnt} 題`);
    lines.push(``);
    lines.push(`## 二、本次題目明細`);
    s.questions.forEach((q, i) => {
      const a = s.answersMap[q.id];
      const st = a && a.result ? a.result : 'skipped';
      const correctAns = q.type === 'handwriting' ? q.correctAnswer : (q.options.find(o => o.isCorrect)?.text || '');
      const pObj = getPassageObj(q);
      const pNote = (pObj && pObj.text) ? ` [題組：${pObj.title || q.passageId}]` : '';
      lines.push(`${i + 1}. **[${st.toUpperCase()}]**${pNote} ${formatPlainStem(q.question)} ｜ 正解：\`${correctAns}\``);
    });
  } else {
    lines.push(`## 一、目前錯題本弱點清單（共 ${errQs.length} 題）`);
    errQs.forEach((q, i) => {
      const correctAns = q.type === 'handwriting' ? q.correctAnswer : (q.options.find(o => o.isCorrect)?.text || '');
      const pObj = getPassageObj(q);
      lines.push(`${i + 1}. **[${q.code || q.lessonId} ${q.category || ''}]** (累計錯 ${ec[q.id] || 1} 次)`);
      if (pObj && pObj.text) {
        lines.push(`   - 題組文本（${pObj.title || q.passageId}）：${pObj.text.slice(0, 120).replace(/\n/g, ' ')}…`);
      }
      lines.push(`   - 題目：${formatPlainStem(q.question)}`);
      lines.push(`   - 正解：\`${correctAns}\``);
      if (q.trap) lines.push(`   - 盲點診斷：${q.trap}`);
    });
  }

  lines.push(``);
  lines.push(`---`);
  lines.push(`請 AI 家教根據以上錯題，幫學生整理形近字/多音字記憶口訣，並現場出 5 題同考點變形題進行抽考！`);
  return lines.join('\n');
}

function downloadMarkdownReport(singleSession = false) {
  const md = buildMarkdownReport(singleSession);
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `五上國語診斷報告_${state.currentUser}_${new Date().toISOString().slice(0,10)}.md`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function renderExportView() {
  state.view = 'export';
  const app = document.getElementById('app');
  if (window.AIExportCore && typeof window.AIExportCore.mountExportCenter === 'function') {
    const bank = getCleanBank();
    const lessonTitleMap = {};
    if (typeof LESSONS !== 'undefined') LESSONS.forEach(l => { lessonTitleMap[l.id] = l.title; });
    const allQuestionsMap = {};
    bank.forEach(q => {
      const correctAns = q.type === 'mcq' && Array.isArray(q.options)
        ? (q.options.find(o => o.isCorrect)?.text || '')
        : (q.correctAnswer || '');
      const optsStr = q.type === 'mcq' && Array.isArray(q.options)
        ? q.options.map(o => `${o.label ? `[${o.label}] ` : ''}${o.text}${o.isCorrect ? '*' : ''}`).join(' | ')
        : '';
      const pObj = getPassageObj(q);
      allQuestionsMap[q.id] = {
        code: q.code || '',
        unit: lessonTitleMap[q.lessonId] || q.lessonId || '綜合課次',
        cat: q.category || q.batch || '',
        sch: q.school || '翰林課本',
        q: formatPlainStem(q.question),
        opts: optsStr,
        correct: correctAns,
        trap: q.trap || '',
        concept: (q.detail4D && q.detail4D.examPurpose) || '',
        passage: pObj && pObj.text ? pObj.text : '',
        qType: q.type || ''
      };
    });
    let localLogs = [];
    try { localLogs = JSON.parse(localStorage.getItem(getUserKey('recent_answer_logs')) || '[]'); } catch (e) {}

    window.AIExportCore.mountExportCenter(app, {
      subjectKey: 'g5_chinese',
      dbUrl: state.cloudDbUrl,
      logsNode: 'g5_chinese_logs',
      uid: state.currentUser,
      user: getCurrentUserObj(),
      supportsSlow: true,
      allQuestionsMap,
      errorBookIds: getErrorBook(),
      errorCounts: getErrorCounts(),
      slowIds: getSlowIds(),
      localLogs,
      onBack: () => renderDashboardView(),
      onToast: showToast,
      downloadFilenamePrefix: '五上國語AI練習'
    });
    return;
  }

  const md = buildMarkdownReport(false);
  app.innerHTML = `
    <div class="view export">
      <div class="glass q-card">
        <div class="section-title" style="margin-top:0;">
          <h2>📤 匯出給 AI 家教進行弱點加強</h2>
          <button class="btn btn-ghost" id="btn-exp-back">← 回首頁</button>
        </div>
        <p class="muted">一鍵複製下方診斷報告貼給 ChatGPT / Claude / Gemini，即可獲得專屬字音字形口訣與 5 題變形抽考！</p>
        <div style="display:flex;gap:10px;margin:16px 0;flex-wrap:wrap;">
          <button class="btn btn-primary" id="btn-copy-ai">📋 一鍵複製 AI 診斷指令 (Markdown)</button>
          <button class="btn btn-ghost" id="btn-copy-slim-logs">🤖 複製做法 B 完整自給自足日誌 (JSON)</button>
          <button class="btn btn-ghost" id="btn-dl-ai">📥 下載 Markdown 報告 (.md)</button>
        </div>
        <textarea id="ai-prompt-box" readonly style="width:100%;min-height:360px;padding:16px;border-radius:16px;border:1.5px solid var(--line);font-family:monospace;font-size:14px;line-height:1.6;">${md}</textarea>
      </div>
    </div>
  `;

  document.getElementById('btn-exp-back').onclick = () => renderDashboardView();
  document.getElementById('btn-copy-ai').onclick = () => {
    navigator.clipboard.writeText(md).then(() => showToast('✅ 已複製到剪貼簿！可直接貼給 AI！'));
  };
  document.getElementById('btn-dl-ai').onclick = () => downloadMarkdownReport(false);
  const copySlimBtn = document.getElementById('btn-copy-slim-logs');
  if (copySlimBtn) {
    copySlimBtn.onclick = () => {
      const logs = JSON.parse(localStorage.getItem(getUserKey('recent_answer_logs')) || '[]');
      if (logs.length === 0) {
        showToast('目前尚無最新自給自足日誌，請先至測驗作答題目！');
        return;
      }
      const jsonStr = JSON.stringify(logs, null, 2);
      navigator.clipboard.writeText(jsonStr).then(() => {
        showToast(`📋 已複製 ${logs.length} 筆自給自足 AI 日誌 (JSON) 到剪貼簿！`);
      });
    };
  }
}

// ============================================================================
// 9. 初始化與 QR 深層連結解析
// ============================================================================
function checkDeepLinkOnLoad() {
  const bank = getCleanBank();
  let resolved = null;
  if (typeof window !== 'undefined' && window.PrintQRCore && typeof window.PrintQRCore.resolveOrderedItemsFromParams === 'function') {
    resolved = window.PrintQRCore.resolveOrderedItemsFromParams(window.location.search, bank);
  } else {
    const params = new URLSearchParams(window.location.search);
    const uParam = (params.get('user') || '').trim();
    const modeParam = (params.get('mode') || '').trim();
    const qIdsParam = (params.get('quiz_ids') || '').trim();
    const byId = new Map(bank.map(q => [q.id, q]));
    const items = [];
    const seen = new Set();
    if (qIdsParam) {
      qIdsParam.split(',').map(s => s.trim()).filter(Boolean).forEach(id => {
        if (!seen.has(id) && byId.has(id)) {
          seen.add(id);
          items.push(byId.get(id));
        }
      });
    }
    resolved = { items, userParam: uParam, modeParam };
  }

  const uParam = resolved.userParam;
  if (uParam && USERS.some(u => u.id === uParam)) {
    state.currentUser = uParam;
    localStorage.setItem(ACTIVE_USER_KEY, uParam);
    updateNavUserUI();
    updateNavBadge();
  }

  if (resolved.items && resolved.items.length > 0) {
    const matched = prepareSortedQuizQuestions(orderPassageGroupsInPool(resolved.items), { preserveOrder: true });
    if (matched.length > 0) {
      window.history.replaceState({}, document.title, window.location.pathname);
      const isErrSheet = resolved.modeParam === 'error_book';
      state.quizTitle = isErrSheet
        ? `🔥 A4 錯題消滅卷掃碼對答案 (${matched.length}題)`
        : `🖨️ A4 考卷掃碼對答案 (${matched.length}題)`;
      state.quizMode = isErrSheet ? 'error_book' : 'qr_sheet';
      state.quizPreserveOrder = true;
      state.currentUnitId = null;
      state.quizQuestions = matched;
      state.quizIndex = 0;
      state.drawerOpen = false;
      state.answers = {};
      state.groupRevealed = {};
      state.passageCollapsed = false;
      state.optionOrders = {};
      matched.forEach(q => {
        if (q.type === 'mcq' && Array.isArray(q.options)) state.optionOrders[q.id] = [...q.options];
      });
      state.view = 'quiz';
      renderQuizQuestion();
      showToast(isErrSheet ? '🔥 已載入 A4 錯題消滅卷專屬題目，答對自動消滅錯題！' : '📱 已載入 A4 考卷專屬題目，開始對答案！');
      return true;
    }
  }
  return false;
}

window.addEventListener('DOMContentLoaded', () => {
  let rawLegacyScale = null;
  try { rawLegacyScale = localStorage.getItem(FONT_SCALE_KEY); } catch (e) {}
  if (window.FontScaleCore && typeof window.FontScaleCore.init === 'function') {
    fontCtrl = window.FontScaleCore.init({
      triggerId: 'nav-font',
      labelId: 'nav-font-label',
      storageKey: 'g5_chinese_font_scale',
      warmKey: 'g5_chinese_warm_paper',
      tabletDefault: 1.15,
      desktopDefault: 1,
      legacyLgClass: 'font-scale-lg',
      showToast,
      onChange: ({ scale }) => {
        state.fontScale = scale >= 1.25 ? 'lg' : 'normal';
        syncFontToggleButton();
      }
    });
    if (rawLegacyScale === 'lg' || rawLegacyScale === 'normal') {
      fontCtrl.setScale(fontCtrl.getScale(), false);
    }
    state.fontScale = fontCtrl.getScale() >= 1.25 ? 'lg' : 'normal';
  }
  applyFontScale();
  updateNavUserUI();
  updateNavBadge();

  document.getElementById('nav-home').onclick = () => renderDashboardView();
  document.getElementById('nav-user').onclick = () => openUserModal();
  document.getElementById('nav-errors').onclick = () => renderErrorBookView(null, null);
  document.getElementById('nav-print').onclick = () => {
    syncPrintDiffFromDashboard();
    renderPrintSetupView();
  };
  document.getElementById('nav-export').onclick = () => renderExportView();

  if (!checkDeepLinkOnLoad()) {
    renderDashboardView();
  }
  syncFromCloud(state.currentUser, false);
});

window.addEventListener('keydown', e => {
  if (state.view !== 'quiz' || e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  const userModal = document.getElementById('user-modal');
  const lbModal = document.getElementById('lightbox-modal');
  if ((userModal && userModal.classList.contains('open')) || (lbModal && lbModal.classList.contains('open'))) return;

  if (e.key === 'ArrowLeft') {
    const prevBtn = document.getElementById('btn-prev-q');
    if (prevBtn && !prevBtn.disabled) {
      e.preventDefault();
      prevBtn.click();
    }
    return;
  }
  if (e.key === 'ArrowRight') {
    const nextBtn = document.getElementById('btn-next-q');
    if (nextBtn) {
      e.preventDefault();
      nextBtn.click();
    }
    return;
  }
  if (e.key === 'Enter') {
    const revealGroupBtn = document.getElementById('btn-reveal-group');
    if (revealGroupBtn && !revealGroupBtn.disabled) {
      e.preventDefault();
      revealGroupBtn.click();
      return;
    }
    const q = state.quizQuestions[state.quizIndex];
    const group = getActivePassageGroup(state.quizQuestions, state.quizIndex);
    const ready = group.isGroup
      ? !!state.groupRevealed[group.passageId]
      : !!(q && state.answers[q.id] && state.answers[q.id].result);
    if (ready) {
      const nextBtn = document.getElementById('btn-next-q');
      if (nextBtn) {
        e.preventDefault();
        nextBtn.click();
      }
    }
    return;
  }

  const keyLower = String(e.key || '').toLowerCase();
  const keyMap = { '1': 0, '2': 1, '3': 2, '4': 3, a: 0, b: 1, c: 2, d: 3 };
  if (keyLower in keyMap) {
    const group = getActivePassageGroup(state.quizQuestions, state.quizIndex);
    if (group.isGroup) return;
    const q = state.quizQuestions[state.quizIndex];
    if (!q || q.type !== 'mcq' || (q.options && q.options.length > 4)) return;
    if (state.answers[q.id] && state.answers[q.id].result) return;
    const optBtn = document.querySelector(`#q-content .opt-btn[data-opt-idx="${keyMap[keyLower]}"]`);
    if (optBtn && !optBtn.disabled) {
      e.preventDefault();
      optBtn.click();
    }
  }
});
