/* VIX × CNN Fear & Greed Dashboard (2-Page Bookmark Tabs: Scatter + Multi-Line Trend) */

const CONFIG = {
  publicDataBaseUrl: "https://dabao20002.github.io/vix-fg-dashboard/data",
  fallbackRawBaseUrl: "https://raw.githubusercontent.com/dabao20002/vix-fg-dashboard/main/docs/data",
  defaultRangeDays: 90,
};

let allRecords = [];
let latestMeta = null;
let twRecords = [];
let activePage = "scatter";

// Page 1 (Scatter) state
let selectedScatterDays = CONFIG.defaultRangeDays;
let showTrail = true;
let scatterChart = null;

// Page 2 (Trend) state
let selectedTrendDays = CONFIG.defaultRangeDays;
let trendChart = null;
const trendVisible = {
  vix: true,
  fg: true,
  sp500: true,
  taiex: true,
};

// Page 3 (Taiwan Chips) state
let selectedTwDays = CONFIG.defaultRangeDays;
let twChart = null;
const twVisible = {
  taiex: true,
  margin: true,
  foreign: true,
  futures: true,
};

// Page 4 (TAIEX Buy/Sell Signal) state
const SIGNAL_PRESETS = {
  balanced: { vix: 15, fg: 15, margin: 20, foreign: 25, futures: 25 },
  contrarian: { vix: 25, fg: 25, margin: 25, foreign: 10, futures: 15 },
  momentum: { vix: 10, fg: 10, margin: 15, foreign: 35, futures: 30 },
};
const SIGNAL_STORAGE_KEY = "taiex_signal_weights_v2";
let signalPresetMode = "balanced";
let signalCustomWeights = { ...SIGNAL_PRESETS.balanced };
let signalWeightsRaw = { ...SIGNAL_PRESETS.balanced };
let selectedSignalDays = CONFIG.defaultRangeDays;
let signalTopMode = "buy";
let signalChart = null;
let computedSignalSeries = [];

// Page 5 (Backtest) state
let backtestRaw = null;
let backtestChart = null;
let selectedBtYears = 1;
let selectedBtEtf = "0050";
let lastBtResult = null;

// --- 標準分級判定（對齊 CNN 5級 & VIX 4級市場標準） ---
function classifyFG(score) {
  if (score < 25) return { key: "extreme_fear", zh: "極度恐慌", en: "Extreme Fear" };
  if (score < 45) return { key: "fear", zh: "恐慌", en: "Fear" };
  if (score <= 55) return { key: "neutral", zh: "中性", en: "Neutral" };
  if (score <= 75) return { key: "greed", zh: "貪婪", en: "Greed" };
  return { key: "extreme_greed", zh: "極度貪婪", en: "Extreme Greed" };
}

function classifyVIX(vix) {
  if (vix < 15) return { key: "low", zh: "低波動・平靜", en: "Low / Calm" };
  if (vix < 20) return { key: "normal", zh: "正常區間", en: "Normal" };
  if (vix < 30) return { key: "elevated", zh: "偏高・警戒", en: "Elevated" };
  return { key: "high_fear", zh: "高度恐慌", en: "High Fear" };
}

function formatNumber(n, digits = 0) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return "--";
  return Number(n).toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function showToast(msg, durationMs = 2600) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.add("hidden"), durationMs);
}

// --- 書籤式分頁切換（情緒座標 / 情緒趨勢 / 台股籌碼 / 買賣指標 / 獲利回測） ---
function switchPage(page) {
  activePage = page;
  const pages = [
    { key: "scatter", btnId: "tabBtnScatter", panelId: "pageScatter" },
    { key: "trend", btnId: "tabBtnTrend", panelId: "pageTrend" },
    { key: "tw", btnId: "tabBtnTw", panelId: "pageTw" },
    { key: "signal", btnId: "tabBtnSignal", panelId: "pageSignal" },
    { key: "backtest", btnId: "tabBtnBacktest", panelId: "pageBacktest" },
  ];

  pages.forEach(({ key, btnId, panelId }) => {
    const isActive = page === key;
    const btn = document.getElementById(btnId);
    const panel = document.getElementById(panelId);
    if (btn) {
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-selected", String(isActive));
    }
    if (panel) {
      panel.hidden = !isActive;
    }
  });

  // 切換至顯示中的頁籤後重繪並調整圖表尺寸
  requestAnimationFrame(() => {
    if (page === "scatter") {
      if (scatterChart) scatterChart.resize();
      renderScatterChart();
    } else if (page === "trend") {
      renderTrendChart();
      if (trendChart) trendChart.resize();
    } else if (page === "tw") {
      renderTwChart();
      if (twChart) twChart.resize();
    } else if (page === "signal") {
      renderSignalPage();
      if (signalChart) signalChart.resize();
    } else if (page === "backtest") {
      initBacktestPage();
    }
  });
}

// --- 資料載入：依序嘗試 本機/同源 -> GitHub Pages -> GitHub Raw ---
async function fetchJsonWithFallback(filename) {
  const bust = `?t=${Date.now()}`;
  const isDesktopWebview = Boolean(window.pywebview && window.pywebview.api);
  const candidates = isDesktopWebview
    ? [
        { url: `./data/${filename}${bust}`, label: "本機資料" },
        { url: `${CONFIG.publicDataBaseUrl}/${filename}${bust}`, label: "雲端公共網址" },
        { url: `${CONFIG.fallbackRawBaseUrl}/${filename}${bust}`, label: "GitHub Raw" },
      ]
    : [
        { url: `./data/${filename}${bust}`, label: "公共網址" },
        { url: `${CONFIG.publicDataBaseUrl}/${filename}${bust}`, label: "GitHub Pages" },
        { url: `${CONFIG.fallbackRawBaseUrl}/${filename}${bust}`, label: "GitHub Raw" },
      ];

  let lastError = null;
  for (const item of candidates) {
    try {
      const resp = await fetch(item.url, { cache: "no-store" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      return { data: json, sourceLabel: item.label };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error("無法載入資料");
}

async function loadData(preferCloudFirst = false) {
  const syncStatus = document.getElementById("syncStatus");
  try {
    let historyRes;
    if (preferCloudFirst) {
      try {
        const resp = await fetch(`${CONFIG.publicDataBaseUrl}/history.json?t=${Date.now()}`, { cache: "no-store" });
        if (resp.ok) {
          historyRes = { data: await resp.json(), sourceLabel: "雲端公共網址" };
        }
      } catch (_) {
        // fallback below
      }
    }
    if (!historyRes) {
      historyRes = await fetchJsonWithFallback("history.json");
    }

    const payload = historyRes.data;
    allRecords = (payload.records || []).slice().sort((a, b) => a.date.localeCompare(b.date));
    latestMeta = payload;

    if (!allRecords.length) {
      syncStatus.textContent = "尚無歷史資料，請點擊右上角更新";
      return;
    }

    const last = allRecords[allRecords.length - 1];
    syncStatus.textContent = `最新交易日 ${last.date} · ${historyRes.sourceLabel}`;
    document.getElementById("sourceTag").textContent = `${historyRes.sourceLabel} (${allRecords.length} 筆)`;

    renderKPIs();
    renderHistoryList();
    renderTrendSwitchValues();

    // 同步載入台股籌碼資料（TWSE + TAIFEX）
    await loadTwData(preferCloudFirst);

    // 同步計算分頁 4 買賣指標數據
    recomputeSignalSeries();

    if (activePage === "scatter") {
      renderScatterChart();
    } else if (activePage === "trend") {
      renderTrendChart();
    } else if (activePage === "tw") {
      renderTwChart();
    } else if (activePage === "signal") {
      renderSignalPage();
    } else if (activePage === "backtest") {
      initBacktestPage();
    }
  } catch (err) {
    console.error(err);
    syncStatus.textContent = "載入失敗，請按右上角重新整理";
    showToast("無法讀取資料，請檢查網路或重新抓取");
  }
}

async function loadTwData(preferCloudFirst = false) {
  try {
    let twRes = null;
    if (preferCloudFirst) {
      try {
        const resp = await fetch(`${CONFIG.publicDataBaseUrl}/tw_history.json?t=${Date.now()}`, { cache: "no-store" });
        if (resp.ok) {
          twRes = { data: await resp.json(), sourceLabel: "雲端公共網址" };
        }
      } catch (_) {
        // fallback below
      }
    }
    if (!twRes) {
      twRes = await fetchJsonWithFallback("tw_history.json");
    }
    twRecords = (twRes.data.records || []).slice().sort((a, b) => a.date.localeCompare(b.date));
    const tag = document.getElementById("twSourceTag");
    if (tag && twRecords.length) {
      const last = twRecords[twRecords.length - 1];
      tag.textContent = `TWSE·TAIFEX (${last.date})`;
    }
    renderTwKPIs();
    renderTwHistoryList();
    if (activePage === "tw") {
      renderTwChart();
    }
  } catch (err) {
    console.warn("Taiwan market data not loaded yet:", err);
  }
}

function filterListByDays(list, days) {
  if (!days || days <= 0 || !list.length) {
    return list;
  }
  const lastDate = new Date(list[list.length - 1].date + "T00:00:00Z");
  const cutoff = new Date(lastDate.getTime() - days * 86400000);
  return list.filter((r) => new Date(r.date + "T00:00:00Z") >= cutoff);
}

function filterRecordsByDays(days) {
  return filterListByDays(allRecords, days);
}

// --- 渲染分頁 1：左上 VIX 與右上 CNN F&G 卡片 ---
function renderKPIs() {
  if (!allRecords.length) return;
  const curr = allRecords[allRecords.length - 1];
  const prev = allRecords.length >= 2 ? allRecords[allRecords.length - 2] : null;

  // VIX (左上)
  const vix = Number(curr.vix);
  const vixZone = classifyVIX(vix);
  document.getElementById("vixValue").textContent = vix.toFixed(2);
  const vixDeltaEl = document.getElementById("vixDelta");
  if (prev) {
    const diff = vix - Number(prev.vix);
    const pct = prev.vix ? (diff / Number(prev.vix)) * 100 : 0;
    const arrow = diff > 0 ? "▲" : diff < 0 ? "▼" : "—";
    vixDeltaEl.textContent = `${arrow} ${diff >= 0 ? "+" : ""}${diff.toFixed(2)} (${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%)`;
    vixDeltaEl.className = `kpi-delta ${diff > 0 ? "up" : diff < 0 ? "down" : ""}`;
  } else {
    vixDeltaEl.textContent = "首日基準";
  }
  const vixPos = Math.max(0, Math.min(100, ((vix - 10) / 35) * 100));
  document.getElementById("vixThumb").style.left = `${vixPos}%`;
  const vixBadge = document.getElementById("vixBadge");
  vixBadge.textContent = vixZone.zh;
  vixBadge.className = `zone-badge zone-${vixZone.key}`;

  // CNN F&G (右上)
  const fg = Number(curr.fg_score);
  const fgZone = classifyFG(fg);
  document.getElementById("fgValue").textContent = Math.round(fg);
  const fgDeltaEl = document.getElementById("fgDelta");
  if (prev) {
    const diff = fg - Number(prev.fg_score);
    const arrow = diff > 0 ? "▲" : diff < 0 ? "▼" : "—";
    fgDeltaEl.textContent = `${arrow} ${diff >= 0 ? "+" : ""}${diff.toFixed(1)} 較前日`;
    fgDeltaEl.className = `kpi-delta ${diff > 0 ? "fg-up" : diff < 0 ? "fg-down" : ""}`;
  } else {
    fgDeltaEl.textContent = "首日基準";
  }
  const fgPos = Math.max(0, Math.min(100, fg));
  document.getElementById("fgThumb").style.left = `${fgPos}%`;
  const fgBadge = document.getElementById("fgBadge");
  fgBadge.textContent = `${fgZone.zh} (${fgZone.en})`;
  fgBadge.className = `zone-badge zone-${fgZone.key}`;
}

// --- 渲染分頁 1：中央標準多區間情緒座標圖 ---
function renderScatterChart() {
  const container = document.getElementById("scatterChart");
  if (!container) return;
  if (!scatterChart) {
    scatterChart = echarts.init(container, null, { renderer: "canvas" });
  }

  const records = filterRecordsByDays(selectedScatterDays);
  document.getElementById("pointCount").textContent = `${records.length} 個交易日`;
  if (!records.length) return;

  const vixValues = records.map((r) => Number(r.vix));
  const maxVixObserved = Math.max(...vixValues);
  const minVixObserved = Math.min(...vixValues);
  const yMin = Math.max(8, Math.floor(Math.min(10, minVixObserved - 2)));
  const yMax = Math.max(40, Math.ceil((maxVixObserved + 4) / 5) * 5);

  const historicalPoints = records.slice(0, -1).map((r, idx, arr) => {
    const ratio = arr.length > 1 ? idx / (arr.length - 1) : 1;
    const alpha = 0.24 + ratio * 0.68;
    const size = 5.5 + ratio * 3.5;
    return {
      value: [Number(r.fg_score), Number(r.vix)],
      date: r.date,
      fg_rating: r.fg_rating,
      sp500: r.sp500,
      symbolSize: size,
      itemStyle: {
        color: `rgba(56, 189, 248, ${alpha.toFixed(2)})`,
        borderColor: `rgba(224, 242, 254, ${(alpha * 0.5).toFixed(2)})`,
        borderWidth: 0.8,
      },
    };
  });

  const latest = records[records.length - 1];
  const latestPoint = [
    {
      value: [Number(latest.fg_score), Number(latest.vix)],
      date: latest.date,
      fg_rating: latest.fg_rating,
      sp500: latest.sp500,
    },
  ];

  const trailData = showTrail
    ? records.slice(-14).map((r) => [Number(r.fg_score), Number(r.vix)])
    : [];

  const zoneAreas = [
    [
      {
        name: "極度恐慌",
        xAxis: 0,
        yAxis: 30,
        itemStyle: { color: "rgba(239, 68, 68, 0.24)" },
        label: {
          show: true,
          position: "insideTopLeft",
          color: "#fca5a5",
          fontSize: 11,
          fontWeight: 700,
          distance: 6,
        },
      },
      { xAxis: 25, yAxis: yMax },
    ],
    [
      {
        name: "恐慌・高波動",
        xAxis: 0,
        yAxis: 20,
        itemStyle: { color: "rgba(249, 115, 22, 0.11)" },
        label: {
          show: true,
          position: "insideBottomLeft",
          color: "rgba(253, 186, 116, 0.78)",
          fontSize: 9.5,
          distance: 5,
        },
      },
      { xAxis: 45, yAxis: 30 },
    ],
    [
      {
        xAxis: 25,
        yAxis: 30,
        itemStyle: { color: "rgba(249, 115, 22, 0.14)" },
      },
      { xAxis: 45, yAxis: yMax },
    ],
    [
      {
        name: "中性",
        xAxis: 45,
        yAxis: 15,
        itemStyle: {
          color: "rgba(148, 163, 184, 0.14)",
          borderColor: "rgba(148, 163, 184, 0.35)",
          borderWidth: 1,
          borderType: "dashed",
        },
        label: {
          show: true,
          position: "inside",
          color: "rgba(203, 213, 225, 0.72)",
          fontSize: 9,
        },
      },
      { xAxis: 55, yAxis: 20 },
    ],
    [
      {
        name: "貪婪・平靜",
        xAxis: 55,
        yAxis: 15,
        itemStyle: { color: "rgba(34, 197, 94, 0.09)" },
        label: {
          show: true,
          position: "insideTopRight",
          color: "rgba(134, 239, 172, 0.72)",
          fontSize: 9.5,
          distance: 5,
        },
      },
      { xAxis: 100, yAxis: 20 },
    ],
    [
      {
        xAxis: 55,
        yAxis: yMin,
        itemStyle: { color: "rgba(34, 197, 94, 0.11)" },
      },
      { xAxis: 75, yAxis: 15 },
    ],
    [
      {
        name: "極度樂觀",
        xAxis: 75,
        yAxis: yMin,
        itemStyle: { color: "rgba(16, 185, 129, 0.25)" },
        label: {
          show: true,
          position: "insideBottomRight",
          color: "#6ee7b7",
          fontSize: 11,
          fontWeight: 700,
          distance: 6,
        },
      },
      { xAxis: 100, yAxis: 15 },
    ],
  ];

  const option = {
    animationDuration: 420,
    grid: { top: 20, right: 16, bottom: 36, left: 38 },
    tooltip: {
      trigger: "item",
      backgroundColor: "rgba(15, 23, 42, 0.96)",
      borderColor: "rgba(56, 189, 248, 0.45)",
      borderWidth: 1,
      textStyle: { color: "#f1f5f9", fontSize: 12 },
      formatter: (params) => {
        if (!params.data || !params.data.date) return "";
        const [fg, vix] = params.data.value;
        const fgZ = classifyFG(fg);
        const vixZ = classifyVIX(vix);
        const isToday = params.seriesName === "今日位置";
        const spLine =
          params.data.sp500 !== null && params.data.sp500 !== undefined
            ? `<div>S&amp;P 500：<b>${formatNumber(params.data.sp500, 2)}</b></div>`
            : "";
        return `
          <div style="font-weight:700;margin-bottom:4px;color:${isToday ? "#facc15" : "#38bdf8"}">
            ${params.data.date}${isToday ? "（最新）" : ""}
          </div>
          <div>VIX：<b>${vix.toFixed(2)}</b> <span style="color:#94a3b8">(${vixZ.zh})</span></div>
          <div>F&amp;G：<b>${fg.toFixed(1)}</b> <span style="color:#94a3b8">(${fgZ.zh})</span></div>
          ${spLine}
        `;
      },
    },
    xAxis: {
      type: "value",
      name: "CNN F&G",
      nameLocation: "middle",
      nameGap: 22,
      nameTextStyle: { color: "#94a3b8", fontSize: 10.5, fontWeight: 600 },
      min: 0,
      max: 100,
      interval: 25,
      axisLine: { lineStyle: { color: "rgba(148,163,184,0.35)" } },
      axisTick: { show: false },
      axisLabel: { color: "#94a3b8", fontSize: 10 },
      splitLine: { show: false },
    },
    yAxis: {
      type: "value",
      name: "VIX",
      nameLocation: "end",
      nameGap: 8,
      nameTextStyle: { color: "#94a3b8", fontSize: 10.5, fontWeight: 600 },
      min: yMin,
      max: yMax,
      axisLine: { lineStyle: { color: "rgba(148,163,184,0.35)" } },
      axisTick: { show: false },
      axisLabel: { color: "#94a3b8", fontSize: 10 },
      splitLine: { show: false },
    },
    series: [
      {
        name: "歷史每日",
        type: "scatter",
        data: historicalPoints,
        z: 3,
        markArea: { silent: true, data: zoneAreas },
        markLine: {
          silent: true,
          symbol: ["none", "none"],
          lineStyle: { color: "rgba(148, 163, 184, 0.28)", type: "dashed", width: 1 },
          label: { show: true, color: "rgba(148, 163, 184, 0.65)", fontSize: 9, formatter: "{c}" },
          data: [
            { xAxis: 25, label: { position: "insideEndTop" } },
            { xAxis: 45, label: { show: false } },
            { xAxis: 55, label: { show: false } },
            { xAxis: 75, label: { position: "insideEndTop" } },
            { yAxis: 15, label: { position: "insideEndTop" } },
            { yAxis: 20, label: { position: "insideEndTop" } },
            { yAxis: 30, label: { position: "insideEndTop" } },
          ],
        },
      },
      {
        name: "14日軌跡",
        type: "line",
        data: trailData,
        showSymbol: false,
        smooth: 0.15,
        silent: true,
        z: 4,
        lineStyle: { color: "rgba(250, 204, 21, 0.58)", width: 1.6, type: "solid" },
      },
      {
        name: "今日位置",
        type: "effectScatter",
        data: latestPoint,
        z: 6,
        symbolSize: 12,
        rippleEffect: { scale: 3.0, brushType: "stroke" },
        itemStyle: {
          color: "#facc15",
          borderColor: "#ffffff",
          borderWidth: 1.8,
          shadowBlur: 10,
          shadowColor: "rgba(250, 204, 21, 0.8)",
        },
        label: {
          show: true,
          position: "top",
          distance: 7,
          formatter: () => "最新",
          color: "#fef08a",
          fontSize: 10,
          fontWeight: 700,
          backgroundColor: "rgba(15, 23, 42, 0.78)",
          padding: [2, 5],
          borderRadius: 4,
        },
      },
    ],
  };

  scatterChart.setOption(option, true);
}

// --- 渲染分頁 2：三條線開關數值與趨勢圖 ---
function renderTrendSwitchValues() {
  if (!allRecords.length) return;
  const curr = allRecords[allRecords.length - 1];
  const prev = allRecords.length >= 2 ? allRecords[allRecords.length - 2] : null;

  // VIX
  const vix = Number(curr.vix);
  document.getElementById("trendValVix").textContent = vix.toFixed(2);
  if (prev && prev.vix) {
    const pct = ((vix - Number(prev.vix)) / Number(prev.vix)) * 100;
    document.getElementById("trendSubVix").textContent = `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}% · ${trendVisible.vix ? "顯示中" : "已隱藏"}`;
  } else {
    document.getElementById("trendSubVix").textContent = trendVisible.vix ? "顯示中" : "已隱藏";
  }

  // F&G
  const fg = Number(curr.fg_score);
  document.getElementById("trendValFg").textContent = Math.round(fg);
  const fgZone = classifyFG(fg);
  document.getElementById("trendSubFg").textContent = `${fgZone.zh} · ${trendVisible.fg ? "顯示中" : "已隱藏"}`;

  // S&P 500 (找最近一筆非 null 數值，避免美股開盤前顯示空白)
  const spRecords = allRecords.filter((r) => r.sp500 !== null && r.sp500 !== undefined);
  if (spRecords.length) {
    const lastSp = spRecords[spRecords.length - 1];
    const prevSp = spRecords.length >= 2 ? spRecords[spRecords.length - 2] : null;
    document.getElementById("trendValSp500").textContent = formatNumber(lastSp.sp500, 0);
    if (prevSp && prevSp.sp500) {
      const pct = ((Number(lastSp.sp500) - Number(prevSp.sp500)) / Number(prevSp.sp500)) * 100;
      document.getElementById("trendSubSp500").textContent = `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}% · ${trendVisible.sp500 ? "ON" : "OFF"}`;
    } else {
      document.getElementById("trendSubSp500").textContent = trendVisible.sp500 ? "ON" : "OFF";
    }
  } else {
    document.getElementById("trendValSp500").textContent = "--";
    document.getElementById("trendSubSp500").textContent = "尚無資料";
  }

  // TAIEX 台灣加權指數 (優先由 history.json 找最新非 null，若無則補查 twRecords)
  const txRecords = allRecords.filter((r) => r.taiex !== null && r.taiex !== undefined);
  const txSource = txRecords.length ? txRecords : twRecords.filter((r) => r.taiex !== null && r.taiex !== undefined);
  if (txSource.length) {
    const lastTx = txSource[txSource.length - 1];
    const prevTx = txSource.length >= 2 ? txSource[txSource.length - 2] : null;
    document.getElementById("trendValTaiex").textContent = formatNumber(lastTx.taiex, 0);
    if (prevTx && prevTx.taiex) {
      const pct = ((Number(lastTx.taiex) - Number(prevTx.taiex)) / Number(prevTx.taiex)) * 100;
      document.getElementById("trendSubTaiex").textContent = `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}% · ${trendVisible.taiex ? "ON" : "OFF"}`;
    } else {
      document.getElementById("trendSubTaiex").textContent = trendVisible.taiex ? "ON" : "OFF";
    }
  } else {
    document.getElementById("trendValTaiex").textContent = "--";
    document.getElementById("trendSubTaiex").textContent = "尚無資料";
  }
}

function renderTrendSummary(records) {
  if (!records.length) return;
  document.getElementById("trendDateRange").textContent =
    `${records[0].date} ~ ${records[records.length - 1].date}`;

  const vixList = records.map((r) => Number(r.vix)).filter((v) => !Number.isNaN(v));
  const fgList = records.map((r) => Number(r.fg_score)).filter((v) => !Number.isNaN(v));
  const spList = records
    .map((r) => (r.sp500 !== null && r.sp500 !== undefined ? Number(r.sp500) : NaN))
    .filter((v) => !Number.isNaN(v));
  const txList = records
    .map((r) => (r.taiex !== null && r.taiex !== undefined ? Number(r.taiex) : NaN))
    .filter((v) => !Number.isNaN(v));

  document.getElementById("sumVix").textContent = vixList.length
    ? `${Math.min(...vixList).toFixed(2)} ~ ${Math.max(...vixList).toFixed(2)}`
    : "--";
  document.getElementById("sumFg").textContent = fgList.length
    ? `${Math.round(Math.min(...fgList))} ~ ${Math.round(Math.max(...fgList))}`
    : "--";
  document.getElementById("sumSp500").textContent = spList.length
    ? `${formatNumber(Math.min(...spList), 0)} ~ ${formatNumber(Math.max(...spList), 0)}`
    : "--";
  const sumTxEl = document.getElementById("sumTaiex");
  if (sumTxEl) {
    sumTxEl.textContent = txList.length
      ? `${formatNumber(Math.min(...txList), 0)} ~ ${formatNumber(Math.max(...txList), 0)}`
      : "--";
  }
}

function renderTrendChart() {
  const container = document.getElementById("trendChart");
  if (!container || document.getElementById("pageTrend").hidden) return;
  if (!trendChart) {
    trendChart = echarts.init(container, null, { renderer: "canvas" });
  }

  const records = filterRecordsByDays(selectedTrendDays);
  document.getElementById("trendPointCount").textContent = `${records.length} 個交易日`;
  renderTrendSummary(records);
  renderTrendSwitchValues();

  if (!records.length) return;

  const dates = records.map((r) => r.date);
  const vixData = records.map((r) => Number(r.vix));
  const fgData = records.map((r) => Number(r.fg_score));
  const spData = records.map((r) =>
    r.sp500 !== null && r.sp500 !== undefined ? Number(r.sp500) : null
  );
  const taiexData = records.map((r) =>
    r.taiex !== null && r.taiex !== undefined ? Number(r.taiex) : null
  );

  // 動態計算邊距：2 左軸 (F&G + VIX) × 2 右軸 (S&P 500 + TAIEX)
  const showFg = trendVisible.fg;
  const showVix = trendVisible.vix;
  const showSp = trendVisible.sp500;
  const showTaiex = trendVisible.taiex;
  const isWide = container.clientWidth >= 430;

  let gridLeft = 12;
  let vixOffset = 0;
  if (showFg && showVix) {
    gridLeft = isWide ? 66 : 58;
    vixOffset = isWide ? 32 : 28;
  } else if (showFg || showVix) {
    gridLeft = isWide ? 36 : 32;
  }

  let gridRight = 14;
  let taiexOffset = 0;
  if (showSp && showTaiex) {
    gridRight = isWide ? 86 : 74;
    taiexOffset = isWide ? 42 : 36;
  } else if (showSp || showTaiex) {
    gridRight = isWide ? 46 : 40;
  }

  const vixMin = Math.max(8, Math.floor(Math.min(...vixData) - 2));
  const vixMax = Math.ceil(Math.max(...vixData) + 2);

  const validSp = spData.filter((v) => v !== null);
  const spMin = validSp.length ? Math.floor((Math.min(...validSp) * 0.985) / 50) * 50 : 5000;
  const spMax = validSp.length ? Math.ceil((Math.max(...validSp) * 1.015) / 50) * 50 : 7500;

  const validTx = taiexData.filter((v) => v !== null);
  const txMin = validTx.length ? Math.floor((Math.min(...validTx) * 0.98) / 500) * 500 : 20000;
  const txMax = validTx.length ? Math.ceil((Math.max(...validTx) * 1.02) / 500) * 500 : 40000;

  const series = [];
  if (showFg) {
    series.push({
      name: "F&G",
      type: "line",
      yAxisIndex: 0,
      data: fgData,
      showSymbol: false,
      symbolSize: 5,
      smooth: 0.15,
      lineStyle: { color: "#38bdf8", width: 2 },
      itemStyle: { color: "#38bdf8" },
      areaStyle: {
        color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
          { offset: 0, color: "rgba(56, 189, 248, 0.14)" },
          { offset: 1, color: "rgba(56, 189, 248, 0.0)" },
        ]),
      },
    });
  }
  if (showVix) {
    series.push({
      name: "VIX",
      type: "line",
      yAxisIndex: 1,
      data: vixData,
      showSymbol: false,
      symbolSize: 5,
      smooth: 0.15,
      lineStyle: { color: "#f87171", width: 2 },
      itemStyle: { color: "#f87171" },
    });
  }
  if (showSp) {
    series.push({
      name: "S&P 500",
      type: "line",
      yAxisIndex: 2,
      data: spData,
      connectNulls: true,
      showSymbol: false,
      symbolSize: 5,
      smooth: 0.1,
      lineStyle: { color: "#facc15", width: 2.1 },
      itemStyle: { color: "#facc15" },
    });
  }
  if (showTaiex) {
    series.push({
      name: "TAIEX",
      type: "line",
      yAxisIndex: 3,
      data: taiexData,
      connectNulls: true,
      showSymbol: false,
      symbolSize: 5,
      smooth: 0.1,
      lineStyle: { color: "#2dd4bf", width: 2.1 },
      itemStyle: { color: "#2dd4bf" },
    });
  }

  const anyVisible = series.length > 0;

  const option = {
    animationDuration: 360,
    grid: {
      top: 28,
      left: gridLeft,
      right: gridRight,
      bottom: 30,
    },
    graphic: anyVisible
      ? []
      : [
          {
            type: "text",
            left: "center",
            top: "middle",
            style: {
              text: "請點擊上方開關開啟至少一項指標",
              fill: "#94a3b8",
              fontSize: 13,
              fontWeight: 600,
            },
          },
        ],
    tooltip: {
      trigger: "axis",
      axisPointer: {
        type: "line",
        lineStyle: { color: "rgba(148, 163, 184, 0.45)", type: "dashed" },
      },
      backgroundColor: "rgba(15, 23, 42, 0.96)",
      borderColor: "rgba(56, 189, 248, 0.45)",
      borderWidth: 1,
      textStyle: { color: "#f1f5f9", fontSize: 12 },
      formatter: (params) => {
        if (!params || !params.length) return "";
        const dateStr = params[0].axisValue;
        const rows = params
          .map((p) => {
            if (p.value === null || p.value === undefined) return "";
            if (p.seriesName === "VIX") {
              const z = classifyVIX(Number(p.value));
              return `<div><span style="color:#f87171">●</span> VIX：<b>${Number(p.value).toFixed(2)}</b> <span style="color:#94a3b8">(${z.zh.split("・")[0]})</span></div>`;
            }
            if (p.seriesName === "F&G") {
              const z = classifyFG(Number(p.value));
              return `<div><span style="color:#38bdf8">●</span> F&amp;G：<b>${Number(p.value).toFixed(1)}</b> <span style="color:#94a3b8">(${z.zh})</span></div>`;
            }
            if (p.seriesName === "S&P 500") {
              return `<div><span style="color:#facc15">●</span> S&amp;P 500：<b>${formatNumber(p.value, 2)}</b></div>`;
            }
            return `<div><span style="color:#2dd4bf">●</span> 加權 TAIEX：<b>${formatNumber(p.value, 2)}</b></div>`;
          })
          .filter(Boolean)
          .join("");
        return `<div style="font-weight:700;margin-bottom:4px;color:#e2e8f0">${dateStr}</div>${rows}`;
      },
    },
    xAxis: {
      type: "category",
      data: dates,
      boundaryGap: false,
      axisLine: { lineStyle: { color: "rgba(148,163,184,0.35)" } },
      axisTick: { show: false },
      axisLabel: {
        color: "#94a3b8",
        fontSize: 9.5,
        formatter: (val) => {
          if (selectedTrendDays >= 365) {
            return `${val.slice(2, 4)}/${val.slice(5, 7)}`;
          }
          return `${val.slice(5, 7)}/${val.slice(8, 10)}`;
        },
      },
    },
    yAxis: [
      {
        // Index 0: CNN F&G (Left inner)
        type: "value",
        name: showFg ? "F&G" : "",
        nameGap: 10,
        nameTextStyle: { color: "#38bdf8", fontSize: 9, fontWeight: 700, align: "center" },
        position: "left",
        offset: 0,
        min: 0,
        max: 100,
        interval: 25,
        show: showFg,
        axisLine: { show: showFg, lineStyle: { color: "rgba(56, 189, 248, 0.45)" } },
        axisLabel: { color: "#7dd3fc", fontSize: 9, margin: 4 },
        splitLine: {
          show: true,
          lineStyle: { color: "rgba(148, 163, 184, 0.12)", type: "dashed" },
        },
      },
      {
        // Index 1: VIX (Left outer)
        type: "value",
        name: showVix ? "VIX" : "",
        nameGap: 10,
        nameTextStyle: { color: "#f87171", fontSize: 9, fontWeight: 700, align: "right" },
        position: "left",
        offset: vixOffset,
        min: vixMin,
        max: vixMax,
        splitNumber: 4,
        show: showVix,
        axisLine: { show: showVix, lineStyle: { color: "rgba(248, 113, 113, 0.45)" } },
        axisLabel: { color: "#fca5a5", fontSize: 9, margin: 4 },
        splitLine: {
          show: !showFg,
          lineStyle: { color: "rgba(148, 163, 184, 0.12)", type: "dashed" },
        },
      },
      {
        // Index 2: S&P 500 (Right inner)
        type: "value",
        name: showSp ? "SP500" : "",
        nameGap: 10,
        nameTextStyle: { color: "#facc15", fontSize: 9, fontWeight: 700, align: "center" },
        position: "right",
        offset: 0,
        min: spMin,
        max: spMax,
        splitNumber: 4,
        show: showSp,
        axisLine: { show: showSp, lineStyle: { color: "rgba(250, 204, 21, 0.45)" } },
        axisLabel: {
          color: "#fde047",
          fontSize: 8.5,
          margin: 4,
          formatter: (val) => `${Math.round(val)}`,
        },
        splitLine: {
          show: !showFg && !showVix,
          lineStyle: { color: "rgba(148, 163, 184, 0.12)", type: "dashed" },
        },
      },
      {
        // Index 3: TAIEX 台灣加權指數 (Right outer)
        type: "value",
        name: showTaiex ? "TAIEX" : "",
        nameGap: 10,
        nameTextStyle: { color: "#2dd4bf", fontSize: 9, fontWeight: 700, align: "left" },
        position: "right",
        offset: taiexOffset,
        min: txMin,
        max: txMax,
        splitNumber: 4,
        show: showTaiex,
        axisLine: { show: showTaiex, lineStyle: { color: "rgba(45, 212, 191, 0.48)" } },
        axisLabel: {
          color: "#5eead4",
          fontSize: 8.5,
          margin: 4,
          formatter: (val) => `${(val / 1000).toFixed(1)}k`,
        },
        splitLine: {
          show: !showFg && !showVix && !showSp,
          lineStyle: { color: "rgba(148, 163, 184, 0.12)", type: "dashed" },
        },
      },
    ],
    series,
  };

  trendChart.setOption(option, true);
}

// --- 渲染分頁 3：台股籌碼（加權 TAIEX / 融資餘額 / 外資買賣超 / 外資台指期未平倉） ---
function renderTwKPIs() {
  if (!twRecords.length) return;
  const latest = twRecords[twRecords.length - 1];

  // 0. 台灣加權指數 TAIEX
  const txValEl = document.getElementById("twValTaiex");
  const txSubEl = document.getElementById("twSubTaiex");
  const latestTxRec = [...twRecords]
    .reverse()
    .find((r) => r.taiex !== null && r.taiex !== undefined);
  if (txValEl && txSubEl) {
    if (latestTxRec) {
      const txVal = Number(latestTxRec.taiex);
      const txPct = Number(latestTxRec.taiex_change_pct || 0);
      txValEl.textContent = formatNumber(txVal, 0);
      txValEl.className = `switch-val ${txPct > 0 ? "tw-pos" : txPct < 0 ? "tw-neg" : ""}`;
      txSubEl.textContent = `${txPct >= 0 ? "+" : ""}${txPct.toFixed(2)}% · ${twVisible.taiex ? "ON" : "OFF"}`;
      txSubEl.className = `switch-sub ${txPct > 0 ? "tw-pos" : txPct < 0 ? "tw-neg" : ""}`;
    } else {
      txValEl.textContent = "--";
      txSubEl.textContent = "尚無資料";
    }
  }

  // 1. 每日融資餘額 (億元) — 若當日尚未公布（16:30~21:00），改顯示最近一筆並標註日期
  const marginValEl = document.getElementById("twValMargin");
  const marginSubEl = document.getElementById("twSubMargin");
  const latestMarginRec = [...twRecords]
    .reverse()
    .find((r) => r.margin_balance_billion !== null && r.margin_balance_billion !== undefined);
  if (latestMarginRec) {
    const bal = Number(latestMarginRec.margin_balance_billion);
    const chg = Number(latestMarginRec.margin_change_billion || 0);
    const isLagging = latestMarginRec.date !== latest.date;
    marginValEl.textContent = `${formatNumber(bal, 1)}億`;
    const dateNote = isLagging ? ` (${latestMarginRec.date.slice(5)})` : "";
    marginSubEl.textContent = `${chg >= 0 ? "+" : ""}${chg.toFixed(1)}億${dateNote} · ${twVisible.margin ? "ON" : "OFF"}`;
    marginSubEl.className = `switch-sub ${chg > 0 ? "tw-pos" : chg < 0 ? "tw-neg" : ""}`;
  } else {
    marginValEl.textContent = "--";
    marginSubEl.textContent = "尚無資料";
  }

  // 2. 外資台股上市買賣超 (億元)
  const fgValEl = document.getElementById("twValForeign");
  const fgSubEl = document.getElementById("twSubForeign");
  if (latest.foreign_net_billion !== null && latest.foreign_net_billion !== undefined) {
    const net = Number(latest.foreign_net_billion);
    fgValEl.textContent = `${net >= 0 ? "+" : ""}${net.toFixed(2)}億`;
    fgValEl.className = `switch-val ${net > 0 ? "tw-pos" : net < 0 ? "tw-neg" : ""}`;
    const label = net > 0 ? "買超" : net < 0 ? "賣超" : "平盤";
    fgSubEl.textContent = `${label} · ${twVisible.foreign ? "ON" : "OFF"}`;
  } else {
    fgValEl.textContent = "--";
    fgSubEl.textContent = "尚無資料";
  }

  // 3. 外資台指期貨未平倉 (淨口數)
  const futValEl = document.getElementById("twValFutures");
  const futSubEl = document.getElementById("twSubFutures");
  if (latest.futures_net_oi !== null && latest.futures_net_oi !== undefined) {
    const oi = Number(latest.futures_net_oi);
    const chg = Number(latest.futures_oi_change || 0);
    futValEl.textContent = `${oi >= 0 ? "+" : ""}${formatNumber(oi, 0)}`;
    futValEl.className = `switch-val ${oi > 0 ? "tw-pos" : oi < 0 ? "tw-neg" : ""}`;
    futSubEl.textContent = `${chg >= 0 ? "+" : ""}${formatNumber(chg, 0)}口 · ${twVisible.futures ? "ON" : "OFF"}`;
  } else {
    futValEl.textContent = "--";
    futSubEl.textContent = "尚無資料";
  }
}

function renderTwChart() {
  const container = document.getElementById("twChart");
  if (!container || document.getElementById("pageTw").hidden) return;
  if (!twChart) {
    twChart = echarts.init(container, null, { renderer: "canvas" });
  }

  const records = filterListByDays(twRecords, selectedTwDays);
  document.getElementById("twPointCount").textContent = `${records.length} 個交易日`;
  renderTwKPIs();

  if (!records.length) return;

  const dates = records.map((r) => r.date);
  const taiexData = records.map((r) =>
    r.taiex !== null && r.taiex !== undefined ? Number(r.taiex) : null
  );
  const marginData = records.map((r) =>
    r.margin_balance_billion !== null && r.margin_balance_billion !== undefined
      ? Number(r.margin_balance_billion)
      : null
  );
  const foreignData = records.map((r) => {
    if (r.foreign_net_billion === null || r.foreign_net_billion === undefined) return null;
    const val = Number(r.foreign_net_billion);
    return {
      value: val,
      itemStyle: {
        color: val >= 0 ? "rgba(239, 68, 68, 0.78)" : "rgba(16, 185, 129, 0.78)",
        borderRadius: val >= 0 ? [2, 2, 0, 0] : [0, 0, 2, 2],
      },
    };
  });
  const futuresData = records.map((r) =>
    r.futures_net_oi !== null && r.futures_net_oi !== undefined
      ? Number(r.futures_net_oi)
      : null
  );

  // 2 左軸 (融資餘額 + TAIEX) × 2 右軸 (外資買賣超 + 台指期未平倉)
  const showMargin = twVisible.margin;
  const showTaiex = twVisible.taiex;
  const showForeign = twVisible.foreign;
  const showFutures = twVisible.futures;
  const isWide = container.clientWidth >= 430;

  let gridLeft = 14;
  let taiexOffset = 0;
  if (showMargin && showTaiex) {
    gridLeft = isWide ? 82 : 70;
    taiexOffset = isWide ? 40 : 34;
  } else if (showMargin || showTaiex) {
    gridLeft = isWide ? 44 : 38;
  }

  let gridRight = 14;
  let futuresOffset = 0;
  if (showForeign && showFutures) {
    gridRight = isWide ? 84 : 72;
    futuresOffset = isWide ? 40 : 34;
  } else if (showFutures) {
    gridRight = isWide ? 48 : 42;
  } else if (showForeign) {
    gridRight = isWide ? 42 : 36;
  }

  const validMargin = marginData.filter((v) => v !== null);
  const marginMin = validMargin.length ? Math.floor((Math.min(...validMargin) - 20) / 20) * 20 : 3000;
  const marginMax = validMargin.length ? Math.ceil((Math.max(...validMargin) + 20) / 20) * 20 : 4500;

  const validTx = taiexData.filter((v) => v !== null);
  const txMin = validTx.length ? Math.floor((Math.min(...validTx) * 0.98) / 500) * 500 : 20000;
  const txMax = validTx.length ? Math.ceil((Math.max(...validTx) * 1.02) / 500) * 500 : 40000;

  const validFutures = futuresData.filter((v) => v !== null);
  const futMin = validFutures.length ? Math.floor((Math.min(...validFutures) - 3000) / 5000) * 5000 : -120000;
  const futMax = validFutures.length ? Math.ceil((Math.max(...validFutures) + 3000) / 5000) * 5000 : 10000;

  const series = [];
  if (showForeign) {
    series.push({
      name: "外資買賣超",
      type: "bar",
      yAxisIndex: 2,
      data: foreignData,
      barMaxWidth: selectedTwDays >= 180 ? 4 : 10,
      z: 2,
    });
  }
  if (showMargin) {
    series.push({
      name: "融資餘額",
      type: "line",
      yAxisIndex: 0,
      data: marginData,
      connectNulls: true,
      showSymbol: false,
      symbolSize: 5,
      smooth: 0.15,
      lineStyle: { color: "#f59e0b", width: 2.1 },
      itemStyle: { color: "#f59e0b" },
      z: 4,
    });
  }
  if (showTaiex) {
    series.push({
      name: "TAIEX",
      type: "line",
      yAxisIndex: 1,
      data: taiexData,
      connectNulls: true,
      showSymbol: false,
      symbolSize: 5,
      smooth: 0.1,
      lineStyle: { color: "#2dd4bf", width: 2.2 },
      itemStyle: { color: "#2dd4bf" },
      z: 5,
    });
  }
  if (showFutures) {
    series.push({
      name: "台指期未平倉",
      type: "line",
      yAxisIndex: 3,
      data: futuresData,
      connectNulls: true,
      showSymbol: false,
      symbolSize: 5,
      smooth: 0.15,
      lineStyle: { color: "#a78bfa", width: 2.1 },
      itemStyle: { color: "#a78bfa" },
      z: 6,
    });
  }

  const option = {
    animationDuration: 360,
    grid: { top: 28, left: gridLeft, right: gridRight, bottom: 30 },
    graphic: series.length
      ? []
      : [
          {
            type: "text",
            left: "center",
            top: "middle",
            style: {
              text: "請點擊上方開關開啟至少一項指標",
              fill: "#94a3b8",
              fontSize: 13,
              fontWeight: 600,
            },
          },
        ],
    tooltip: {
      trigger: "axis",
      axisPointer: {
        type: "shadow",
        shadowStyle: { color: "rgba(148, 163, 184, 0.08)" },
      },
      backgroundColor: "rgba(15, 23, 42, 0.96)",
      borderColor: "rgba(45, 212, 191, 0.45)",
      borderWidth: 1,
      textStyle: { color: "#f1f5f9", fontSize: 12 },
      formatter: (params) => {
        if (!params || !params.length) return "";
        const dateStr = params[0].axisValue;
        const rec = records.find((r) => r.date === dateStr);
        const rows = params
          .map((p) => {
            const rawVal = typeof p.value === "object" && p.value !== null ? p.value.value : p.value;
            if (rawVal === null || rawVal === undefined) return "";
            if (p.seriesName === "TAIEX") {
              const pct = rec && rec.taiex_change_pct !== undefined ? Number(rec.taiex_change_pct) : null;
              const pctStr = pct !== null ? ` (${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%)` : "";
              return `<div><span style="color:#2dd4bf">●</span> 加權 TAIEX：<b>${formatNumber(rawVal, 2)}</b><span style="color:#94a3b8">${pctStr}</span></div>`;
            }
            if (p.seriesName === "融資餘額") {
              const chg = rec && rec.margin_change_billion !== null ? Number(rec.margin_change_billion) : null;
              const chgStr = chg !== null ? ` (${chg >= 0 ? "+" : ""}${chg.toFixed(1)}億)` : "";
              return `<div><span style="color:#f59e0b">●</span> 融資餘額：<b>${formatNumber(rawVal, 2)} 億</b><span style="color:#94a3b8">${chgStr}</span></div>`;
            }
            if (p.seriesName === "外資買賣超") {
              const c = Number(rawVal) >= 0 ? "#f87171" : "#34d399";
              return `<div><span style="color:${c}">■</span> 外資買賣超：<b style="color:${c}">${Number(rawVal) >= 0 ? "+" : ""}${Number(rawVal).toFixed(2)} 億</b></div>`;
            }
            const c = Number(rawVal) >= 0 ? "#f87171" : "#34d399";
            return `<div><span style="color:#a78bfa">●</span> 台指期未平倉：<b style="color:${c}">${Number(rawVal) >= 0 ? "+" : ""}${formatNumber(rawVal, 0)} 口</b></div>`;
          })
          .filter(Boolean)
          .join("");
        return `<div style="font-weight:700;margin-bottom:4px;color:#e2e8f0">${dateStr}</div>${rows}`;
      },
    },
    xAxis: {
      type: "category",
      data: dates,
      axisLine: { lineStyle: { color: "rgba(148,163,184,0.35)" } },
      axisTick: { show: false },
      axisLabel: {
        color: "#94a3b8",
        fontSize: 9.5,
        formatter: (val) => {
          if (selectedTwDays >= 365) {
            return `${val.slice(2, 4)}/${val.slice(5, 7)}`;
          }
          return `${val.slice(5, 7)}/${val.slice(8, 10)}`;
        },
      },
    },
    yAxis: [
      {
        // 0: 融資餘額 (億元, Left inner)
        type: "value",
        name: showMargin ? "融資" : "",
        nameGap: 10,
        nameTextStyle: { color: "#f59e0b", fontSize: 9, fontWeight: 700, align: "center" },
        position: "left",
        offset: 0,
        min: marginMin,
        max: marginMax,
        splitNumber: 4,
        show: showMargin,
        axisLine: { show: showMargin, lineStyle: { color: "rgba(245, 158, 11, 0.45)" } },
        axisLabel: { color: "#fcd34d", fontSize: 8.5, margin: 4, formatter: (v) => `${Math.round(v)}` },
        splitLine: { show: true, lineStyle: { color: "rgba(148, 163, 184, 0.12)", type: "dashed" } },
      },
      {
        // 1: TAIEX 台灣加權指數 (Left outer)
        type: "value",
        name: showTaiex ? "TAIEX" : "",
        nameGap: 10,
        nameTextStyle: { color: "#2dd4bf", fontSize: 9, fontWeight: 700, align: "right" },
        position: "left",
        offset: taiexOffset,
        min: txMin,
        max: txMax,
        splitNumber: 4,
        show: showTaiex,
        axisLine: { show: showTaiex, lineStyle: { color: "rgba(45, 212, 191, 0.48)" } },
        axisLabel: { color: "#5eead4", fontSize: 8.5, margin: 4, formatter: (v) => `${(v / 1000).toFixed(1)}k` },
        splitLine: { show: !showMargin, lineStyle: { color: "rgba(148, 163, 184, 0.12)", type: "dashed" } },
      },
      {
        // 2: 外資買賣超 (億元, Right inner)
        type: "value",
        name: showForeign ? "外資" : "",
        nameGap: 10,
        nameTextStyle: { color: "#f87171", fontSize: 9, fontWeight: 700, align: "center" },
        position: "right",
        offset: 0,
        splitNumber: 4,
        show: showForeign,
        axisLine: { show: showForeign, lineStyle: { color: "rgba(248, 113, 113, 0.45)" } },
        axisLabel: { color: "#fca5a5", fontSize: 8.5, margin: 4, formatter: (v) => `${Math.round(v)}` },
        splitLine: { show: !showMargin && !showTaiex, lineStyle: { color: "rgba(148, 163, 184, 0.12)", type: "dashed" } },
      },
      {
        // 3: 外資台指期未平倉 (口, Right outer)
        type: "value",
        name: showFutures ? "期貨" : "",
        nameGap: 10,
        nameTextStyle: { color: "#a78bfa", fontSize: 9, fontWeight: 700, align: "left" },
        position: "right",
        offset: futuresOffset,
        min: futMin,
        max: futMax,
        splitNumber: 4,
        show: showFutures,
        axisLine: { show: showFutures, lineStyle: { color: "rgba(167, 139, 250, 0.48)" } },
        axisLabel: {
          color: "#c4b5fd",
          fontSize: 8.5,
          margin: 4,
          formatter: (v) => `${(v / 1000).toFixed(0)}k`,
        },
        splitLine: { show: !showMargin && !showTaiex && !showForeign, lineStyle: { color: "rgba(148, 163, 184, 0.12)", type: "dashed" } },
      },
    ],
    series,
  };

  twChart.setOption(option, true);
}

function renderTwHistoryList() {
  const listEl = document.getElementById("twHistoryList");
  if (!listEl) return;
  const recent = twRecords.slice(-20).reverse();
  if (!recent.length) {
    listEl.innerHTML = `<div class="empty-state">尚無台股資料</div>`;
    return;
  }

  listEl.innerHTML = recent
    .map((r) => {
      const mBal =
        r.margin_balance_billion !== null && r.margin_balance_billion !== undefined
          ? `${formatNumber(r.margin_balance_billion, 1)}`
          : "--";
      const fgNet =
        r.foreign_net_billion !== null && r.foreign_net_billion !== undefined
          ? Number(r.foreign_net_billion)
          : null;
      const fgStr = fgNet !== null ? `${fgNet >= 0 ? "+" : ""}${fgNet.toFixed(1)}` : "--";
      const fgCls = fgNet !== null ? (fgNet > 0 ? "tw-pos" : fgNet < 0 ? "tw-neg" : "") : "";

      const futOi =
        r.futures_net_oi !== null && r.futures_net_oi !== undefined
          ? Number(r.futures_net_oi)
          : null;
      const futStr = futOi !== null ? `${futOi >= 0 ? "+" : ""}${formatNumber(futOi, 0)}` : "--";
      const futCls = futOi !== null ? (futOi > 0 ? "tw-pos" : futOi < 0 ? "tw-neg" : "") : "";

      return `
        <div class="tw-history-row">
          <span class="history-date">${r.date.slice(5)}</span>
          <span>${mBal}</span>
          <span class="${fgCls}"><b>${fgStr}</b></span>
          <span class="${futCls}"><b>${futStr}</b></span>
        </div>
      `;
    })
    .join("");
}

// --- 分頁 4：台股大盤綜合買賣指標計算與視覺化 (TAIEX Signal Plan) ---
function loadSavedSignalWeights() {
  try {
    const raw = localStorage.getItem(SIGNAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const keys = ["vix", "fg", "margin", "foreign", "futures"];
      if (parsed.custom && keys.every((k) => typeof parsed.custom[k] === "number" && parsed.custom[k] >= 0)) {
        signalCustomWeights = { ...parsed.custom };
      }
      if (parsed.mode === "custom" || SIGNAL_PRESETS[parsed.mode]) {
        signalPresetMode = parsed.mode;
      }
      signalWeightsRaw =
        signalPresetMode === "custom"
          ? { ...signalCustomWeights }
          : { ...SIGNAL_PRESETS[signalPresetMode] };
    }
  } catch (_) {
    // Ignore storage errors
  }
}

function saveSignalWeights() {
  try {
    localStorage.setItem(
      SIGNAL_STORAGE_KEY,
      JSON.stringify({ mode: signalPresetMode, custom: signalCustomWeights })
    );
  } catch (_) {
    // Ignore storage errors
  }
}

function getNormalizedWeights() {
  const keys = ["vix", "fg", "margin", "foreign", "futures"];
  const sum = keys.reduce((acc, k) => acc + Math.max(0, Number(signalWeightsRaw[k] || 0)), 0);
  if (sum <= 0) {
    return { vix: 0.2, fg: 0.2, margin: 0.2, foreign: 0.2, futures: 0.2 };
  }
  const norm = {};
  keys.forEach((k) => {
    norm[k] = Math.max(0, Number(signalWeightsRaw[k] || 0)) / sum;
  });
  return norm;
}

function syncWeightSlidersUI() {
  const isCustom = signalPresetMode === "custom";
  const norm = getNormalizedWeights();

  document.querySelectorAll(".preset-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.preset === signalPresetMode);
  });

  const slidersBox = document.getElementById("weightSlidersBox");
  if (slidersBox) {
    slidersBox.classList.toggle("locked", !isCustom);
  }

  const map = [
    ["vix", "sliderVix", "wValVix"],
    ["fg", "sliderFg", "wValFg"],
    ["margin", "sliderMargin", "wValMargin"],
    ["foreign", "sliderForeign", "wValForeign"],
    ["futures", "sliderFutures", "wValFutures"],
  ];
  map.forEach(([k, sliderId, valId]) => {
    const sl = document.getElementById(sliderId);
    const vl = document.getElementById(valId);
    if (sl) {
      sl.value = String(signalWeightsRaw[k]);
      sl.disabled = !isCustom;
    }
    if (vl) vl.textContent = `${norm[k].toFixed(2)} (${Math.round(norm[k] * 100)}%)`;
  });
  const sumEl = document.getElementById("weightSumTag");
  if (sumEl) {
    const total = Object.values(norm).reduce((a, b) => a + b, 0);
    sumEl.textContent = isCustom
      ? `自訂可調 · Σ w̃ = ${total.toFixed(2)}`
      : `預設鎖定 · 點「自訂」調整`;
  }
}

function classifySignalScore(score) {
  if (score >= 30) return { key: "strong_buy", cls: "sig-strong-buy", label: "強力買進區" };
  if (score >= 15) return { key: "buy", cls: "sig-buy", label: "偏多・分批買進" };
  if (score > -15) return { key: "neutral", cls: "sig-neutral", label: "中性觀望區" };
  if (score > -35) return { key: "caution", cls: "sig-caution", label: "偏空・減碼警戒" };
  return { key: "sell", cls: "sig-sell", label: "過熱・偏空賣出區" };
}

function rollingMeanStd(arr, idx, window = 60) {
  const start = Math.max(0, idx - window + 1);
  const vals = [];
  for (let j = start; j <= idx; j++) {
    if (arr[j] !== null && arr[j] !== undefined && !Number.isNaN(arr[j])) {
      vals.push(arr[j]);
    }
  }
  if (vals.length < 5) return { mean: null, std: null };
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const variance = vals.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / (vals.length - 1);
  const std = Math.sqrt(variance);
  return { mean, std: std > 1e-9 ? std : null };
}

function safeTanh(x) {
  return Math.tanh(Math.max(-10, Math.min(10, x)));
}

function recomputeSignalSeries() {
  if (!twRecords.length || !allRecords.length) {
    computedSignalSeries = [];
    return;
  }

  const usSorted = allRecords.slice().sort((a, b) => a.date.localeCompare(b.date));
  const findUsOnOrBefore = (dateStr) => {
    let best = null;
    for (let i = 0; i < usSorted.length; i++) {
      if (usSorted[i].date <= dateStr) {
        best = usSorted[i];
      } else {
        break;
      }
    }
    return best;
  };

  const n = twRecords.length;
  const taiex = twRecords.map((r) => (r.taiex !== null && r.taiex !== undefined ? Number(r.taiex) : null));
  const margin = twRecords.map((r) =>
    r.margin_balance_billion !== null && r.margin_balance_billion !== undefined
      ? Number(r.margin_balance_billion)
      : null
  );
  const foreign = twRecords.map((r) =>
    r.foreign_net_billion !== null && r.foreign_net_billion !== undefined
      ? Number(r.foreign_net_billion)
      : null
  );
  const futOi = twRecords.map((r) =>
    r.futures_net_oi !== null && r.futures_net_oi !== undefined ? Number(r.futures_net_oi) : null
  );

  const marginChg5 = margin.map((v, i) =>
    i >= 5 && v !== null && margin[i - 5] !== null ? v - margin[i - 5] : null
  );
  const futChg5 = futOi.map((v, i) =>
    i >= 5 && v !== null && futOi[i - 5] !== null ? v - futOi[i - 5] : null
  );
  const foreignMa5 = foreign.map((v, i) => {
    if (v === null) return null;
    const slice = [];
    for (let j = Math.max(0, i - 4); j <= i; j++) {
      if (foreign[j] !== null) slice.push(foreign[j]);
    }
    return slice.length ? slice.reduce((a, b) => a + b, 0) / slice.length : null;
  });

  const w = getNormalizedWeights();
  const out = [];

  for (let i = 0; i < n; i++) {
    if (i < 20) continue;
    const d = twRecords[i].date;
    const u = findUsOnOrBefore(d);
    if (!u) continue;

    const vix = Number(u.vix);
    const fg = Number(u.fg_score);
    if (margin[i] === null || foreign[i] === null || futOi[i] === null) continue;

    const sVix = 100 * safeTanh((vix - 18) / 7);
    const sFg = Math.max(-100, Math.min(100, 2 * (50 - fg)));

    const mStat = rollingMeanStd(margin, i, 60);
    const mcStat = rollingMeanStd(marginChg5, i, 60);
    if (!mStat.std) continue;
    const zMLvl = (margin[i] - mStat.mean) / mStat.std;
    const zMChg = marginChg5[i] !== null && mcStat.std ? marginChg5[i] / mcStat.std : 0;
    const sMargin = -100 * safeTanh((0.5 * zMLvl + 0.5 * zMChg) / 1.8);

    const fStat = rollingMeanStd(foreign, i, 60);
    if (!fStat.std) continue;
    const fBlend = 0.7 * foreign[i] + 0.3 * (foreignMa5[i] ?? foreign[i]);
    const sForeign = 100 * safeTanh(fBlend / (1.5 * fStat.std));

    const oStat = rollingMeanStd(futOi, i, 60);
    const ocStat = rollingMeanStd(futChg5, i, 60);
    if (!oStat.std) continue;
    const zOLvl = (futOi[i] - oStat.mean) / oStat.std;
    const zOChg = futChg5[i] !== null && ocStat.std ? futChg5[i] / ocStat.std : 0;
    const sFut = 100 * safeTanh((0.7 * zOLvl + 0.3 * zOChg) / 1.6);

    const signal =
      w.vix * sVix +
      w.fg * sFg +
      w.margin * sMargin +
      w.foreign * sForeign +
      w.futures * sFut;

    const fwd10 =
      i + 10 < n && taiex[i] && taiex[i + 10]
        ? ((taiex[i + 10] - taiex[i]) / taiex[i]) * 100
        : null;
    const fwd20 =
      i + 20 < n && taiex[i] && taiex[i + 20]
        ? ((taiex[i + 20] - taiex[i]) / taiex[i]) * 100
        : null;

    out.push({
      date: d,
      taiex: taiex[i],
      vix,
      fg,
      margin: margin[i],
      foreign: foreign[i],
      futOi: futOi[i],
      sVix,
      sFg,
      sMargin,
      sForeign,
      sFut,
      signal,
      fwd10,
      fwd20,
    });
  }

  computedSignalSeries = out;
}

function renderSignalHero() {
  if (!computedSignalSeries.length) return;
  const latest = computedSignalSeries[computedSignalSeries.length - 1];
  const zone = classifySignalScore(latest.signal);
  const w = getNormalizedWeights();

  const metaEl = document.getElementById("signalDateMeta");
  if (metaEl) {
    const txStr = latest.taiex ? `TAIEX ${formatNumber(latest.taiex, 2)}` : "";
    metaEl.textContent = `${latest.date} · ${txStr}`;
  }

  const badgeEl = document.getElementById("signalZoneBadge");
  if (badgeEl) {
    badgeEl.textContent = zone.label;
    badgeEl.className = `zone-badge signal-badge ${zone.cls}`;
  }

  const scoreEl = document.getElementById("signalScoreNum");
  if (scoreEl) {
    scoreEl.textContent = `${latest.signal >= 0 ? "+" : ""}${latest.signal.toFixed(1)}`;
    scoreEl.className = `signal-score-num ${latest.signal >= 15 ? "tw-pos" : latest.signal <= -15 ? "tw-neg" : ""}`;
  }

  const thumbEl = document.getElementById("signalThumb");
  if (thumbEl) {
    const pct = Math.max(0, Math.min(100, ((latest.signal + 100) / 200) * 100));
    thumbEl.style.left = `${pct}%`;
  }

  const items = [
    {
      label: "① VIX",
      swatch: "swatch-vix",
      raw: latest.vix.toFixed(2),
      sub: latest.sVix,
      contrib: w.vix * latest.sVix,
    },
    {
      label: "② F&G",
      swatch: "swatch-fg",
      raw: latest.fg.toFixed(1),
      sub: latest.sFg,
      contrib: w.fg * latest.sFg,
    },
    {
      label: "③ 融資",
      swatch: "swatch-margin",
      raw: `${formatNumber(latest.margin, 0)}億`,
      sub: latest.sMargin,
      contrib: w.margin * latest.sMargin,
    },
    {
      label: "④ 外資現貨",
      swatch: "swatch-foreign",
      raw: `${latest.foreign >= 0 ? "+" : ""}${latest.foreign.toFixed(0)}億`,
      sub: latest.sForeign,
      contrib: w.foreign * latest.sForeign,
    },
    {
      label: "⑤ 外資期貨",
      swatch: "swatch-futures",
      raw: `${formatNumber(latest.futOi, 0)}口`,
      sub: latest.sFut,
      contrib: w.futures * latest.sFut,
    },
  ];

  const listEl = document.getElementById("signalSubscoreList");
  if (listEl) {
    listEl.innerHTML = items
      .map((it) => {
        const isPos = it.sub >= 0;
        const widthPct = Math.min(50, Math.abs(it.sub) / 2);
        const leftPct = isPos ? 50 : 50 - widthPct;
        const fillColor = isPos ? "#f87171" : "#34d399";
        const cls = isPos ? "tw-pos" : "tw-neg";
        return `
          <div class="subscore-item">
            <div class="subscore-head">
              <span class="subscore-name">
                <i class="line-swatch ${it.swatch}"></i>${it.label}
                <span class="subscore-raw">(${it.raw})</span>
              </span>
              <span class="subscore-nums">
                <span class="${cls}">${it.sub >= 0 ? "+" : ""}${it.sub.toFixed(1)}</span>
                <span style="color:#64748b;font-weight:500"> → ${it.contrib >= 0 ? "+" : ""}${it.contrib.toFixed(1)}</span>
              </span>
            </div>
            <div class="subscore-bar-track">
              <div class="subscore-bar-mid"></div>
              <div class="subscore-bar-fill" style="left:${leftPct}%;width:${widthPct}%;background:${fillColor}"></div>
            </div>
          </div>
        `;
      })
      .join("");
  }
}

function renderSignalChart() {
  const container = document.getElementById("signalChart");
  if (!container || document.getElementById("pageSignal").hidden) return;
  if (!signalChart) {
    signalChart = echarts.init(container, null, { renderer: "canvas" });
  }

  const records = filterListByDays(computedSignalSeries, selectedSignalDays);
  const countEl = document.getElementById("signalPointCount");
  if (countEl) countEl.textContent = `${records.length} 個交易日`;
  if (!records.length) return;

  const dates = records.map((r) => r.date);
  const sigData = records.map((r) => Number(r.signal.toFixed(1)));
  const txData = records.map((r) => (r.taiex !== null ? Number(r.taiex) : null));

  const validTx = txData.filter((v) => v !== null);
  const txMin = validTx.length ? Math.floor((Math.min(...validTx) * 0.98) / 500) * 500 : 25000;
  const txMax = validTx.length ? Math.ceil((Math.max(...validTx) * 1.02) / 500) * 500 : 45000;

  const isWide = container.clientWidth >= 430;

  const option = {
    animationDuration: 320,
    grid: {
      top: 28,
      left: isWide ? 40 : 34,
      right: isWide ? 48 : 42,
      bottom: 30,
    },
    tooltip: {
      trigger: "axis",
      axisPointer: {
        type: "line",
        lineStyle: { color: "rgba(148, 163, 184, 0.45)", type: "dashed" },
      },
      backgroundColor: "rgba(15, 23, 42, 0.96)",
      borderColor: "rgba(56, 189, 248, 0.45)",
      borderWidth: 1,
      textStyle: { color: "#f1f5f9", fontSize: 11.5 },
      formatter: (params) => {
        if (!params || !params.length) return "";
        const d = params[0].axisValue;
        const rec = records.find((r) => r.date === d);
        if (!rec) return "";
        const z = classifySignalScore(rec.signal);
        const sColor = rec.signal >= 15 ? "#f87171" : rec.signal <= -15 ? "#34d399" : "#e2e8f0";
        return `
          <div style="font-weight:700;margin-bottom:4px;color:#e2e8f0">${d}</div>
          <div>綜合分數：<b style="color:${sColor}">${rec.signal >= 0 ? "+" : ""}${rec.signal.toFixed(1)}</b> <span style="color:#94a3b8">(${z.label})</span></div>
          <div>加權 TAIEX：<b style="color:#2dd4bf">${formatNumber(rec.taiex, 2)}</b></div>
          <div style="margin-top:4px;font-size:10.5px;color:#94a3b8">
            S1(VIX): ${rec.sVix >= 0 ? "+" : ""}${rec.sVix.toFixed(0)} ·
            S2(F&G): ${rec.sFg >= 0 ? "+" : ""}${rec.sFg.toFixed(0)} ·
            S3(融資): ${rec.sMargin >= 0 ? "+" : ""}${rec.sMargin.toFixed(0)}<br/>
            S4(外資): ${rec.sForeign >= 0 ? "+" : ""}${rec.sForeign.toFixed(0)} ·
            S5(期貨): ${rec.sFut >= 0 ? "+" : ""}${rec.sFut.toFixed(0)}
          </div>
        `;
      },
    },
    xAxis: {
      type: "category",
      data: dates,
      boundaryGap: false,
      axisLine: { lineStyle: { color: "rgba(148,163,184,0.35)" } },
      axisTick: { show: false },
      axisLabel: {
        color: "#94a3b8",
        fontSize: 9.5,
        formatter: (val) =>
          selectedSignalDays >= 365 ? `${val.slice(2, 4)}/${val.slice(5, 7)}` : `${val.slice(5, 7)}/${val.slice(8, 10)}`,
      },
    },
    yAxis: [
      {
        type: "value",
        name: "分數",
        nameGap: 10,
        nameTextStyle: { color: "#f87171", fontSize: 9, fontWeight: 700, align: "left" },
        position: "left",
        min: -100,
        max: 100,
        interval: 50,
        axisLine: { show: true, lineStyle: { color: "rgba(148, 163, 184, 0.4)" } },
        axisLabel: { color: "#cbd5e1", fontSize: 9, margin: 4 },
        splitLine: { show: true, lineStyle: { color: "rgba(148, 163, 184, 0.12)", type: "dashed" } },
      },
      {
        type: "value",
        name: "TAIEX",
        nameGap: 10,
        nameTextStyle: { color: "#2dd4bf", fontSize: 9, fontWeight: 700, align: "right" },
        position: "right",
        min: txMin,
        max: txMax,
        splitNumber: 4,
        axisLine: { show: true, lineStyle: { color: "rgba(45, 212, 191, 0.48)" } },
        axisLabel: {
          color: "#5eead4",
          fontSize: 8.5,
          margin: 4,
          formatter: (v) => `${(v / 1000).toFixed(1)}k`,
        },
        splitLine: { show: false },
      },
    ],
    series: [
      {
        name: "買賣分數",
        type: "line",
        yAxisIndex: 0,
        data: sigData,
        showSymbol: false,
        smooth: 0.15,
        lineStyle: { width: 2.2, color: "#f97316" },
        itemStyle: { color: "#f97316" },
        areaStyle: {
          color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: "rgba(239, 68, 68, 0.25)" },
            { offset: 0.5, color: "rgba(148, 163, 184, 0.03)" },
            { offset: 1, color: "rgba(16, 185, 129, 0.25)" },
          ]),
        },
        markArea: {
          silent: true,
          data: [
            [{ yAxis: 30, itemStyle: { color: "rgba(239, 68, 68, 0.14)" } }, { yAxis: 100 }],
            [{ yAxis: -100, itemStyle: { color: "rgba(16, 185, 129, 0.14)" } }, { yAxis: -35 }],
          ],
        },
        markLine: {
          silent: true,
          symbol: ["none", "none"],
          lineStyle: { color: "rgba(148, 163, 184, 0.32)", type: "dashed", width: 1 },
          label: { show: true, fontSize: 8.5, color: "#94a3b8", position: "insideEndTop" },
          data: [
            { yAxis: 30, lineStyle: { color: "rgba(239, 68, 68, 0.55)" }, label: { formatter: "+30 強買" } },
            { yAxis: 15, lineStyle: { color: "rgba(249, 115, 22, 0.35)" }, label: { show: false } },
            { yAxis: 0, lineStyle: { color: "rgba(148, 163, 184, 0.35)", type: "solid" }, label: { show: false } },
            { yAxis: -15, lineStyle: { color: "rgba(34, 197, 94, 0.35)" }, label: { show: false } },
            { yAxis: -35, lineStyle: { color: "rgba(16, 185, 129, 0.55)" }, label: { formatter: "-35 賣出" } },
          ],
        },
        z: 3,
      },
      {
        name: "TAIEX",
        type: "line",
        yAxisIndex: 1,
        data: txData,
        connectNulls: true,
        showSymbol: false,
        smooth: 0.1,
        lineStyle: { color: "#2dd4bf", width: 2 },
        itemStyle: { color: "#2dd4bf" },
        z: 5,
      },
    ],
  };

  signalChart.setOption(option, true);
}

function renderSignalBacktestTables() {
  const zoneEl = document.getElementById("signalZoneStats");
  const topEl = document.getElementById("signalTop5List");
  const recentEl = document.getElementById("signalRecentList");
  const rangeEl = document.getElementById("signalEvalRange");
  if (!computedSignalSeries.length) return;

  if (rangeEl) {
    rangeEl.textContent = `${computedSignalSeries[0].date} ~ ${computedSignalSeries[computedSignalSeries.length - 1].date} (${computedSignalSeries.length}日)`;
  }

  // 1. 5 級燈號回測統計
  const buckets = [
    { label: "≥ +30 強力買進", cls: "sig-strong-buy", fn: (s) => s >= 30 },
    { label: "+15 ~ +30 偏多買進", cls: "sig-buy", fn: (s) => s >= 15 && s < 30 },
    { label: "-15 ~ +15 中性觀望", cls: "sig-neutral", fn: (s) => s > -15 && s < 15 },
    { label: "-35 ~ -15 減碼警戒", cls: "sig-caution", fn: (s) => s > -35 && s <= -15 },
    { label: "≤ -35 過熱賣出", cls: "sig-sell", fn: (s) => s <= -35 },
  ];

  const avgFmt = (vals) => {
    if (!vals.length) return "--";
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    const cls = avg > 0 ? "tw-pos" : avg < 0 ? "tw-neg" : "";
    return `<b class="${cls}">${avg >= 0 ? "+" : ""}${avg.toFixed(2)}%</b>`;
  };

  if (zoneEl) {
    zoneEl.innerHTML = buckets
      .map((b) => {
        const sub = computedSignalSeries.filter((r) => b.fn(r.signal));
        const f10 = sub.map((r) => r.fwd10).filter((v) => v !== null);
        const f20 = sub.map((r) => r.fwd20).filter((v) => v !== null);
        return `
          <div class="sig-zone-row">
            <span><span class="mini-tag ${b.cls}">${b.label}</span></span>
            <span>${sub.length} 天</span>
            <span>${avgFmt(f10)}</span>
            <span>${avgFmt(f20)}</span>
          </div>
        `;
      })
      .join("");
  }

  // 2. 歷史極端觸發點 Top 5 (最高買訊 / 最低賣訊)
  if (topEl) {
    const sorted = computedSignalSeries
      .slice()
      .sort((a, b) => (signalTopMode === "buy" ? b.signal - a.signal : a.signal - b.signal))
      .slice(0, 5);

    topEl.innerHTML = sorted
      .map((r) => {
        const z = classifySignalScore(r.signal);
        const fwdStr =
          r.fwd20 !== null
            ? `後20日 <b class="${r.fwd20 > 0 ? "tw-pos" : "tw-neg"}">${r.fwd20 >= 0 ? "+" : ""}${r.fwd20.toFixed(2)}%</b>`
            : `<span style="color:#64748b">近期觀察中</span>`;
        return `
          <div class="sig-top-row">
            <div class="sig-top-main">
              <span><b>${r.date}</b> · TAIEX ${formatNumber(r.taiex, 0)}</span>
              <span>
                <span class="mini-tag ${z.cls}">${r.signal >= 0 ? "+" : ""}${r.signal.toFixed(1)}</span>
                &nbsp;${fwdStr}
              </span>
            </div>
            <div class="sig-subs-inline">
              <span>VIX ${r.sVix >= 0 ? "+" : ""}${r.sVix.toFixed(0)}</span>
              <span>F&amp;G ${r.sFg >= 0 ? "+" : ""}${r.sFg.toFixed(0)}</span>
              <span>融資 ${r.sMargin >= 0 ? "+" : ""}${r.sMargin.toFixed(0)}</span>
              <span>外資 ${r.sForeign >= 0 ? "+" : ""}${r.sForeign.toFixed(0)}</span>
              <span>期貨 ${r.sFut >= 0 ? "+" : ""}${r.sFut.toFixed(0)}</span>
            </div>
          </div>
        `;
      })
      .join("");
  }

  // 3. 近期 10 個交易日逐日拆解
  if (recentEl) {
    const recent = computedSignalSeries.slice(-10).reverse();
    recentEl.innerHTML = recent
      .map((r) => {
        const z = classifySignalScore(r.signal);
        return `
          <div class="sig-recent-row">
            <div class="sig-recent-main">
              <span><b>${r.date}</b> · TAIEX ${formatNumber(r.taiex, 0)}</span>
              <span class="mini-tag ${z.cls}">${r.signal >= 0 ? "+" : ""}${r.signal.toFixed(1)} (${z.label.split("・")[0]})</span>
            </div>
            <div class="sig-subs-inline">
              <span>S1:${r.sVix >= 0 ? "+" : ""}${r.sVix.toFixed(0)}</span>
              <span>S2:${r.sFg >= 0 ? "+" : ""}${r.sFg.toFixed(0)}</span>
              <span>S3:${r.sMargin >= 0 ? "+" : ""}${r.sMargin.toFixed(0)}</span>
              <span>S4:${r.sForeign >= 0 ? "+" : ""}${r.sForeign.toFixed(0)}</span>
              <span>S5:${r.sFut >= 0 ? "+" : ""}${r.sFut.toFixed(0)}</span>
            </div>
          </div>
        `;
      })
      .join("");
  }
}

function renderSignalPage() {
  syncWeightSlidersUI();
  recomputeSignalSeries();
  renderSignalHero();
  renderSignalChart();
  renderSignalBacktestTables();
}

// --- 分頁 5：指標獲利回測引擎 (0050 / 006208, 1Y/3Y/5Y/10Y, XIRR + 真實除息) ---
function formatTwdWan(amount) {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? "-" : "";
  if (abs >= 10000) {
    return `${sign}${(abs / 10000).toFixed(2)} 萬`;
  }
  return `${sign}${formatNumber(Math.round(abs), 0)} 元`;
}

function updateBtWeightHint() {
  const hint = document.getElementById("btWeightHint");
  if (!hint) return;
  const w = getNormalizedWeights();
  hint.textContent = `權重 ${Math.round(w.vix * 100)}/${Math.round(w.fg * 100)}/${Math.round(w.margin * 100)}/${Math.round(w.foreign * 100)}/${Math.round(w.futures * 100)}%`;
}

async function ensureBacktestDataLoaded() {
  if (backtestRaw) return backtestRaw;
  const res = await fetchJsonWithFallback("backtest_10y.json");
  backtestRaw = res.data;
  return backtestRaw;
}

function computeBacktestSignals10Y(rows) {
  // rows format: [date, c0050, c006208, vix, fg, margin, foreign, fut_oi]
  const n = rows.length;
  const margin = rows.map((r) => (r[5] !== null && r[5] !== undefined ? Number(r[5]) : null));
  const foreign = rows.map((r) => (r[6] !== null && r[6] !== undefined ? Number(r[6]) : null));
  const futOi = rows.map((r) => (r[7] !== null && r[7] !== undefined ? Number(r[7]) : null));

  const marginChg5 = margin.map((v, i) =>
    i >= 5 && v !== null && margin[i - 5] !== null ? v - margin[i - 5] : null
  );
  const futChg5 = futOi.map((v, i) =>
    i >= 5 && v !== null && futOi[i - 5] !== null ? v - futOi[i - 5] : null
  );
  const foreignMa5 = foreign.map((v, i) => {
    if (v === null) return null;
    let sum = 0;
    let cnt = 0;
    for (let j = Math.max(0, i - 4); j <= i; j++) {
      if (foreign[j] !== null) {
        sum += foreign[j];
        cnt += 1;
      }
    }
    return cnt ? sum / cnt : null;
  });

  const w = getNormalizedWeights();
  const signals = new Array(n).fill(null);

  for (let i = 0; i < n; i++) {
    const vix = rows[i][3] !== null && rows[i][3] !== undefined ? Number(rows[i][3]) : null;
    const fg = rows[i][4] !== null && rows[i][4] !== undefined ? Number(rows[i][4]) : null;

    const subs = {};
    if (vix !== null) {
      subs.vix = 100 * safeTanh((vix - 18) / 7);
    }
    if (fg !== null) {
      subs.fg = Math.max(-100, Math.min(100, 2 * (50 - fg)));
    }
    if (margin[i] !== null) {
      const mStat = rollingMeanStd(margin, i, 60);
      const mcStat = rollingMeanStd(marginChg5, i, 60);
      if (mStat.std) {
        const zLvl = (margin[i] - mStat.mean) / mStat.std;
        const zChg = marginChg5[i] !== null && mcStat.std ? marginChg5[i] / mcStat.std : 0;
        subs.margin = -100 * safeTanh((0.5 * zLvl + 0.5 * zChg) / 1.8);
      }
    }
    if (foreign[i] !== null) {
      const fStat = rollingMeanStd(foreign, i, 60);
      if (fStat.std) {
        const fBlend = 0.7 * foreign[i] + 0.3 * (foreignMa5[i] ?? foreign[i]);
        subs.foreign = 100 * safeTanh(fBlend / (1.5 * fStat.std));
      }
    }
    if (futOi[i] !== null) {
      const oStat = rollingMeanStd(futOi, i, 60);
      const ocStat = rollingMeanStd(futChg5, i, 60);
      if (oStat.std) {
        const zLvl = (futOi[i] - oStat.mean) / oStat.std;
        const zChg = futChg5[i] !== null && ocStat.std ? futChg5[i] / ocStat.std : 0;
        subs.futures = 100 * safeTanh((0.7 * zLvl + 0.3 * zChg) / 1.6);
      }
    }

    let wSum = 0;
    let scoreSum = 0;
    Object.keys(subs).forEach((k) => {
      if (w[k] > 0) {
        wSum += w[k];
        scoreSum += w[k] * subs[k];
      }
    });
    signals[i] = wSum > 0 ? scoreSum / wSum : null;
  }

  return signals;
}

function computeXIRR(cashflows) {
  // cashflows: [{ amount: number, dateMs: number }]
  if (!cashflows.length) return null;
  const hasPos = cashflows.some((c) => c.amount > 0);
  const hasNeg = cashflows.some((c) => c.amount < 0);
  if (!hasPos || !hasNeg) return null;

  const t0 = cashflows[0].dateMs;
  const spanDays = (cashflows[cashflows.length - 1].dateMs - t0) / 86400000;
  if (spanDays < 7) return null;

  const npv = (rate) => {
    let total = 0;
    for (let i = 0; i < cashflows.length; i++) {
      const years = (cashflows[i].dateMs - t0) / (365.0 * 86400000);
      total += cashflows[i].amount / Math.pow(1 + rate, years);
    }
    return total;
  };

  // Bracketed bisection over [-0.95, 5.0] for guaranteed convergence
  let lo = -0.95;
  let hi = 5.0;
  let fLo = npv(lo);
  let fHi = npv(hi);
  if (Number.isNaN(fLo) || Number.isNaN(fHi) || fLo * fHi > 0) {
    // Try expanding upper bound
    hi = 20.0;
    fHi = npv(hi);
    if (Number.isNaN(fHi) || fLo * fHi > 0) return null;
  }

  for (let iter = 0; iter < 90; iter++) {
    const mid = (lo + hi) / 2;
    const fMid = npv(mid);
    if (Math.abs(fMid) < 1e-6 || hi - lo < 1e-7) {
      return mid;
    }
    if (fLo * fMid <= 0) {
      hi = mid;
      fHi = fMid;
    } else {
      lo = mid;
      fLo = fMid;
    }
  }
  return (lo + hi) / 2;
}

function getBacktestStartDateStr(endDateStr, years) {
  const parts = endDateStr.split("-").map(Number);
  const y = parts[0] - years;
  const m = String(parts[1]).padStart(2, "0");
  const d = String(parts[2]).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function runBacktestSimulation() {
  if (!backtestRaw || !backtestRaw.rows || !backtestRaw.rows.length) return null;

  const rows = backtestRaw.rows;
  const priceCol = selectedBtEtf === "006208" ? 2 : 1;
  const buyCond = Number(document.getElementById("btBuyCond").value);
  const buyAmtWan = Math.max(0, Number(document.getElementById("btBuyAmt").value));
  const sellCond = Number(document.getElementById("btSellCond").value);
  const sellAmtWan = Math.max(0, Number(document.getElementById("btSellAmt").value));

  const signalsAll = computeBacktestSignals10Y(rows);

  const endDateStr = rows[rows.length - 1][0];
  const targetStartStr = getBacktestStartDateStr(endDateStr, selectedBtYears);

  // Filter indices within [targetStartStr, endDateStr] where chosen ETF has valid price
  const periodIndices = [];
  for (let i = 0; i < rows.length; i++) {
    if (rows[i][0] >= targetStartStr && rows[i][priceCol] !== null && rows[i][priceCol] !== undefined) {
      periodIndices.push(i);
    }
  }
  if (!periodIndices.length) return null;

  const actualStartStr = rows[periodIndices[0]][0];
  const actualEndStr = rows[periodIndices[periodIndices.length - 1]][0];

  const divList = ((backtestRaw.dividends || {})[selectedBtEtf] || [])
    .filter((ev) => ev.date >= actualStartStr && ev.date <= actualEndStr)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date));
  let divPtr = 0;

  let shares = 0;
  let totalBuyGross = 0;
  let totalSellGross = 0;
  let totalFees = 0;
  let totalDividends = 0;
  let buyCount = 0;
  let sellCount = 0;
  let divCount = 0;

  // 對照組：區間內每月 1 日（若休市取當月首交易日）收盤價固定買進 5 萬元，只買不賣
  let dcaShares = 0;
  let dcaCost = 0;
  let dcaDividends = 0;
  let dcaCount = 0;
  let lastDcaMonth = "";
  let dcaDivPtr = 0;

  const cashflows = [];
  const buyMarkers = [];
  const sellMarkers = [];
  const tradeLogs = [];
  const chartDates = [];
  const chartPrices = [];
  const chartSignals = [];

  for (let k = 0; k < periodIndices.length; k++) {
    const idx = periodIndices[k];
    const dateStr = rows[idx][0];
    const price = Number(rows[idx][priceCol]);
    const sig = signalsAll[idx];
    const dateMs = new Date(dateStr + "T00:00:00Z").getTime();

    chartDates.push(dateStr);
    chartPrices.push(price);
    chartSignals.push(sig !== null ? Number(sig.toFixed(1)) : null);

    // 1. 處理除息日配息（除息日當天開盤前已持有股數領息）
    while (divPtr < divList.length && divList[divPtr].date <= dateStr) {
      const ev = divList[divPtr];
      divPtr += 1;
      if (shares > 0 && ev.amount > 0) {
        const divCash = shares * Number(ev.amount);
        totalDividends += divCash;
        divCount += 1;
        cashflows.push({ amount: divCash, dateMs });
        tradeLogs.push({
          date: dateStr,
          type: "div",
          price,
          shares: Math.round(shares),
          amount: divCash,
          detail: `持股 ${formatNumber(Math.round(shares), 0)} 股 × ${ev.amount.toFixed(2)}元`,
        });
      }
    }

    // 對照組（每月定期定額）：先結算當日除息，再於每月 1 日（當月首交易日）收盤買進 5 萬元
    while (dcaDivPtr < divList.length && divList[dcaDivPtr].date <= dateStr) {
      const ev = divList[dcaDivPtr];
      dcaDivPtr += 1;
      if (dcaShares > 0 && ev.amount > 0) {
        dcaDividends += dcaShares * Number(ev.amount);
      }
    }
    const ym = dateStr.slice(0, 7);
    const monthFirstStr = `${ym}-01`;
    if (monthFirstStr >= actualStartStr && ym !== lastDcaMonth) {
      lastDcaMonth = ym;
      const dcaGross = 50000;
      const dcaFee = Math.max(20, Math.round(dcaGross * 0.001425));
      dcaShares += dcaGross / price;
      dcaCost += dcaGross + dcaFee;
      dcaCount += 1;
    }

    if (sig === null) continue;

    // 2. 買進條件：買賣指標 > a
    if (buyAmtWan > 0 && sig > buyCond) {
      const grossBuy = buyAmtWan * 10000;
      const fee = Math.max(20, Math.round(grossBuy * 0.001425));
      const boughtShares = grossBuy / price;
      shares += boughtShares;
      totalBuyGross += grossBuy;
      totalFees += fee;
      buyCount += 1;
      cashflows.push({ amount: -(grossBuy + fee), dateMs });
      buyMarkers.push({
        value: [dateStr, price],
        signal: Number(sig.toFixed(1)),
        amount: grossBuy,
        shares: Math.round(boughtShares),
        fee,
      });
      tradeLogs.push({
        date: dateStr,
        type: "buy",
        price,
        shares: Math.round(boughtShares),
        amount: grossBuy,
        fee,
        signal: sig,
        detail: `+${formatNumber(Math.round(boughtShares), 0)} 股 · 指標 ${sig >= 0 ? "+" : ""}${sig.toFixed(1)}`,
      });
    } else if (sellAmtWan > 0 && sig < sellCond && shares > 0) {
      // 3. 賣出條件：買賣指標 < c
      // 限制：當總投入成本 < 欲賣出金額時，最多只賣到總投入成本歸 0（總成本最小為 0，不得為負）
      const currentCost = totalBuyGross + totalFees - totalSellGross;
      if (currentCost <= 25) {
        continue;
      }

      const targetSell = sellAmtWan * 10000;
      const maxSellVal = shares * price;
      let grossSell = Math.min(targetSell, maxSellVal);
      let fee = Math.max(20, Math.round(grossSell * 0.001425));
      let tax = Math.round(grossSell * 0.001);

      // 若本次賣出淨回收 (grossSell - fee - tax) 會使總成本低於 0，則自動壓縮賣出金額至總成本剛好為 0
      if (grossSell - fee - tax > currentCost) {
        const cappedByCost = Math.round(currentCost / (1 - 0.002425));
        grossSell = Math.min(maxSellVal, cappedByCost);
        fee = Math.max(20, Math.round(grossSell * 0.001425));
        tax = Math.round(grossSell * 0.001);
        // 微調 1~2 元誤差確保總成本不為負
        while (grossSell - fee - tax > currentCost && grossSell > 0) {
          grossSell -= 1;
          fee = Math.max(20, Math.round(grossSell * 0.001425));
          tax = Math.round(grossSell * 0.001);
        }
      }

      if (grossSell <= fee + tax) {
        continue;
      }

      const soldShares = grossSell / price;
      shares = Math.max(0, shares - soldShares);
      totalSellGross += grossSell;
      totalFees += fee + tax;
      sellCount += 1;
      cashflows.push({ amount: grossSell - fee - tax, dateMs });
      sellMarkers.push({
        value: [dateStr, price],
        signal: Number(sig.toFixed(1)),
        amount: grossSell,
        shares: Math.round(soldShares),
        fee: fee + tax,
      });
      tradeLogs.push({
        date: dateStr,
        type: "sell",
        price,
        shares: Math.round(soldShares),
        amount: grossSell,
        fee: fee + tax,
        signal: sig,
        detail: `-${formatNumber(Math.round(soldShares), 0)} 股 · 指標 ${sig >= 0 ? "+" : ""}${sig.toFixed(1)}`,
      });
    }
  }

  const lastPrice = chartPrices[chartPrices.length - 1];
  const endingMarketValue = shares * lastPrice;

  // 1. 總投入成本（累計買進 + 買賣手續費與證交稅 − 賣出總額，最小為 0 不得為負）
  const netInvestedCost = Math.max(0, totalBuyGross + totalFees - totalSellGross);
  // 3. 最終資產（期末持股現值，不含已分列的股息，避免重複計算）
  const finalAssets = endingMarketValue;
  // 總淨損益 = 最終資產 + 股息 − 總投入成本
  const totalProfit = finalAssets + totalDividends - netInvestedCost;
  // 5. 總報酬率 = (最終資產 + 股息 − 總投入成本) / 總投入成本
  const totalReturnRate = netInvestedCost > 0 ? totalProfit / netInvestedCost : null;

  // 6. 每月定期定額對照組（固定每月 1 日收盤買進 5 萬元、只買不賣）
  const dcaFinalAssets = dcaShares * lastPrice;
  const dcaTotalProfit = dcaFinalAssets + dcaDividends - dcaCost;
  const dcaReturnRate = dcaCost > 0 ? dcaTotalProfit / dcaCost : null;

  return {
    etf: selectedBtEtf,
    years: selectedBtYears,
    actualStartStr,
    actualEndStr,
    buyCond,
    buyAmtWan,
    sellCond,
    sellAmtWan,
    chartDates,
    chartPrices,
    chartSignals,
    buyMarkers,
    sellMarkers,
    buyCount,
    sellCount,
    divCount,
    shares,
    lastPrice,
    totalBuyGross,
    totalSellGross,
    totalFees,
    netInvestedCost,
    totalDividends,
    endingMarketValue,
    finalAssets,
    totalProfit,
    totalReturnRate,
    dcaCount,
    dcaCost,
    dcaDividends,
    dcaFinalAssets,
    dcaReturnRate,
    tradeLogs,
  };
}

function renderBacktestChart(res) {
  const container = document.getElementById("btChart");
  if (!container || document.getElementById("pageBacktest").hidden) return;
  if (!backtestChart) {
    backtestChart = echarts.init(container, null, { renderer: "canvas" });
  }

  document.getElementById("btChartTitle").textContent = `成交日圖（${res.etf} 每日收盤價）`;
  document.getElementById("btTradeCount").textContent = `買 ${res.buyCount} / 賣 ${res.sellCount}`;
  document.getElementById("btBuyCntLegend").textContent = String(res.buyCount);
  document.getElementById("btSellCntLegend").textContent = String(res.sellCount);

  const minP = Math.min(...res.chartPrices);
  const maxP = Math.max(...res.chartPrices);
  const pad = Math.max(1, (maxP - minP) * 0.08);
  const yMin = Math.max(0, Math.floor(minP - pad));
  const yMax = Math.ceil(maxP + pad);

  const buyByDate = {};
  res.buyMarkers.forEach((m) => {
    buyByDate[m.value[0]] = m;
  });
  const sellByDate = {};
  res.sellMarkers.forEach((m) => {
    sellByDate[m.value[0]] = m;
  });

  const isWide = container.clientWidth >= 430;
  const option = {
    animationDuration: 360,
    grid: {
      top: 24,
      left: isWide ? 44 : 38,
      right: 16,
      bottom: 30,
    },
    tooltip: {
      trigger: "axis",
      axisPointer: {
        type: "line",
        lineStyle: { color: "rgba(148, 163, 184, 0.45)", type: "dashed" },
      },
      backgroundColor: "rgba(15, 23, 42, 0.96)",
      borderColor: "rgba(56, 189, 248, 0.45)",
      borderWidth: 1,
      textStyle: { color: "#f1f5f9", fontSize: 11.5 },
      formatter: (params) => {
        if (!params || !params.length) return "";
        const d = params[0].axisValue;
        const idx = res.chartDates.indexOf(d);
        if (idx < 0) return "";
        const p = res.chartPrices[idx];
        const sig = res.chartSignals[idx];
        const sigText = sig !== null ? `${sig >= 0 ? "+" : ""}${sig.toFixed(1)}` : "--";
        let tradeHtml = "";
        if (buyByDate[d]) {
          tradeHtml = `<div style="color:#f87171;font-weight:700;margin-top:3px">○ 買進成交：${formatTwdWan(buyByDate[d].amount)} (+${formatNumber(buyByDate[d].shares, 0)} 股)</div>`;
        } else if (sellByDate[d]) {
          tradeHtml = `<div style="color:#38bdf8;font-weight:700;margin-top:3px">✕ 賣出成交：${formatTwdWan(sellByDate[d].amount)} (-${formatNumber(sellByDate[d].shares, 0)} 股)</div>`;
        }
        return `
          <div style="font-weight:700;margin-bottom:3px;color:#e2e8f0">${d}</div>
          <div>${res.etf} 收盤價：<b>${p.toFixed(2)} 元</b></div>
          <div>買賣指標：<b>${sigText}</b></div>
          ${tradeHtml}
        `;
      },
    },
    xAxis: {
      type: "category",
      data: res.chartDates,
      boundaryGap: false,
      axisLine: { lineStyle: { color: "rgba(148,163,184,0.35)" } },
      axisTick: { show: false },
      axisLabel: {
        color: "#94a3b8",
        fontSize: 9.5,
        formatter: (val) =>
          res.years >= 3 ? `${val.slice(2, 4)}/${val.slice(5, 7)}` : `${val.slice(5, 7)}/${val.slice(8, 10)}`,
      },
    },
    yAxis: {
      type: "value",
      name: "元",
      nameGap: 8,
      nameTextStyle: { color: "#94a3b8", fontSize: 9.5 },
      min: yMin,
      max: yMax,
      splitNumber: 4,
      axisLine: { show: true, lineStyle: { color: "rgba(148,163,184,0.3)" } },
      axisLabel: { color: "#cbd5e1", fontSize: 9.5, margin: 5 },
      splitLine: { show: true, lineStyle: { color: "rgba(148, 163, 184, 0.12)", type: "dashed" } },
    },
    series: [
      {
        name: `${res.etf} 收盤價`,
        type: "line",
        data: res.chartPrices,
        showSymbol: false,
        smooth: false,
        lineStyle: { color: "#38bdf8", width: 1.8 },
        areaStyle: {
          color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: "rgba(56, 189, 248, 0.16)" },
            { offset: 1, color: "rgba(56, 189, 248, 0.0)" },
          ]),
        },
        z: 2,
      },
      {
        name: "買進成交",
        type: "scatter",
        data: res.buyMarkers,
        symbol: "emptyCircle",
        symbolSize: res.years >= 5 ? 6.5 : 8.5,
        itemStyle: {
          color: "#ef4444",
          borderColor: "#ef4444",
          borderWidth: 2.2,
        },
        z: 5,
      },
      {
        name: "賣出成交",
        type: "scatter",
        data: res.sellMarkers,
        symbol: "path://M-5,-5 L5,5 M5,-5 L-5,5",
        symbolSize: res.years >= 5 ? 7 : 9,
        itemStyle: {
          color: "#38bdf8",
          borderColor: "#38bdf8",
          borderWidth: 2.2,
        },
        z: 6,
      },
    ],
  };

  backtestChart.setOption(option, true);
}

function renderBacktestResults(res) {
  document.getElementById("btDateRangeLabel").textContent =
    `${res.actualStartStr.replace(/-/g, "/")} ~ ${res.actualEndStr.replace(/-/g, "/")}`;

  const costEl = document.getElementById("btResCost");
  const costSubEl = document.getElementById("btResCostSub");
  const sharesEl = document.getElementById("btResShares");
  const sharesSubEl = document.getElementById("btResSharesSub");
  const divEl = document.getElementById("btResDiv");
  const divSubEl = document.getElementById("btResDivSub");
  const finalEl = document.getElementById("btResFinal");
  const finalSubEl = document.getElementById("btResFinalSub");
  const irrEl = document.getElementById("btResIrr");
  const irrSubEl = document.getElementById("btResIrrSub");
  const dcaEl = document.getElementById("btResDca");
  const dcaSubEl = document.getElementById("btResDcaSub");
  const noteEl = document.getElementById("btFootnote");
  const logEl = document.getElementById("btLogList");

  // 6. 每月定期定額總報酬率（不論策略有無成交皆可顯示基準對照）
  if (dcaEl && dcaSubEl) {
    if (res.dcaReturnRate !== null) {
      const dcaPct = res.dcaReturnRate * 100;
      dcaEl.textContent = `${dcaPct >= 0 ? "+" : ""}${dcaPct.toFixed(2)}%`;
      dcaEl.className = `bt-metric-val ${dcaPct >= 0 ? "tw-pos" : "tw-neg"}`;
      dcaSubEl.textContent = `每月1日買5萬(${res.dcaCount}次) · 成本${formatTwdWan(res.dcaCost)} · 資產+息${formatTwdWan(res.dcaFinalAssets + res.dcaDividends)}`;
    } else {
      dcaEl.textContent = "--";
      dcaEl.className = "bt-metric-val";
      dcaSubEl.textContent = "區間內無定期定額買進日";
    }
  }

  if (res.buyCount === 0) {
    costEl.textContent = "0 元";
    costSubEl.textContent = "此條件在區間內無觸發買進";
    if (sharesEl) sharesEl.textContent = "0 股";
    if (sharesSubEl) sharesSubEl.textContent = "無持有部位";
    divEl.textContent = "0 元";
    divSubEl.textContent = "領息 0 次";
    finalEl.textContent = "0 元";
    finalSubEl.textContent = "請試著調降買進門檻 a";
    irrEl.textContent = "--";
    irrEl.className = "bt-metric-val";
    irrSubEl.textContent = "無成交紀錄";
    noteEl.textContent = "提醒：您設定的「買進條件 > a」在所選投資區間內未曾觸發，請調低門檻 a 後再按「計算回測結果」。";
    logEl.innerHTML = `<div class="empty-state">區間內無成交紀錄</div>`;
    return;
  }

  // 1. 總投入成本（加買賣手續費和扣掉賣出總額，最低為 0）
  costEl.textContent = formatTwdWan(res.netInvestedCost);
  costSubEl.textContent = `買 ${formatTwdWan(res.totalBuyGross)} − 賣 ${formatTwdWan(res.totalSellGross)} + 費稅 ${formatNumber(Math.round(res.totalFees), 0)}元`;

  // 2. 總持股數
  const roundedShares = Math.round(res.shares);
  if (sharesEl) sharesEl.textContent = `${formatNumber(roundedShares, 0)} 股`;
  if (sharesSubEl) sharesSubEl.textContent = `約 ${(res.shares / 1000).toFixed(2)} 張 · 期末價 ${res.lastPrice.toFixed(2)}元`;

  // 3. 股息試算
  divEl.textContent = formatTwdWan(res.totalDividends);
  divSubEl.textContent = `真實除息累計 ${res.divCount} 次配息`;

  // 4. 最終資產（期末持股現值）
  finalEl.textContent = formatTwdWan(res.finalAssets);
  finalEl.className = `bt-metric-val ${res.totalProfit >= 0 ? "tw-pos" : "tw-neg"}`;
  finalSubEl.textContent = `期末持股 ${formatNumber(roundedShares, 0)} 股 × ${res.lastPrice.toFixed(2)} 元`;

  // 5. 總報酬率 = (最終資產 + 股息 − 總投入成本) / 總投入成本
  if (res.totalReturnRate !== null) {
    const roiPct = res.totalReturnRate * 100;
    irrEl.textContent = `${roiPct >= 0 ? "+" : ""}${roiPct.toFixed(2)}%`;
    irrEl.className = `bt-metric-val ${roiPct >= 0 ? "tw-pos" : "tw-neg"}`;
  } else {
    irrEl.textContent = res.totalProfit >= 0 ? "已回本 (零成本)" : "--";
    irrEl.className = `bt-metric-val ${res.totalProfit >= 0 ? "tw-pos" : ""}`;
  }
  const profitSign = res.totalProfit >= 0 ? "+" : "";
  irrSubEl.textContent = `淨損益 ${profitSign}${formatTwdWan(res.totalProfit)} · 買 ${res.buyCount} / 賣 ${res.sellCount} 次`;

  // 說明附註（特別針對 10Y 誠實說明早期指標覆蓋）
  const cov = (backtestRaw && backtestRaw.coverage) || {};
  const extraCovNote =
    res.years >= 10
      ? `註：CNN F&G 資料自 ${cov.fg_start || "2020-09"} 起、外資期貨未平倉自 ${cov.futures_start || "2018-06"} 起，更早期自動將其餘有效指標權重歸一化為 1。`
      : `註：0050 已含 2025/06 一拆四還原分割價與對應配息；手續費採 0.1425%（最低 20 元）、ETF 賣出證交稅 0.1%。`;
  noteEl.textContent = extraCovNote;

  // 最近 40 筆成交與配息紀錄
  const recentLogs = res.tradeLogs.slice(-40).reverse();
  logEl.innerHTML = recentLogs
    .map((item) => {
      const tagCls =
        item.type === "buy" ? "bt-tag-buy" : item.type === "sell" ? "bt-tag-sell" : "bt-tag-div";
      const tagTxt = item.type === "buy" ? "買進 ○" : item.type === "sell" ? "賣出 ✕" : "股息 ★";
      return `
        <div class="bt-log-row">
          <span>
            <span class="mini-tag ${tagCls}">${tagTxt}</span>
            &nbsp;<b>${item.date}</b> · ${item.price.toFixed(2)}元
          </span>
          <span style="text-align:right">
            <b>${formatTwdWan(item.amount)}</b>
            <span style="color:#64748b;font-size:10px"> (${item.detail})</span>
          </span>
        </div>
      `;
    })
    .join("");
}

async function initBacktestPage(showDoneToast = false) {
  updateBtWeightHint();
  try {
    if (!backtestRaw) {
      document.getElementById("btDateRangeLabel").textContent = "載入 10 年歷史資料中...";
      await ensureBacktestDataLoaded();
    }
    const res = runBacktestSimulation();
    if (res) {
      lastBtResult = res;
      renderBacktestChart(res);
      renderBacktestResults(res);
      if (backtestChart) backtestChart.resize();
      if (showDoneToast) {
        showToast(`回測完成 (${res.etf} ${res.years}Y)：買 ${res.buyCount} 次 / 賣 ${res.sellCount} 次`);
      }
    }
  } catch (err) {
    console.error(err);
    showToast("無法載入回測歷史資料，請稍後再試");
  }
}

// --- 渲染分頁 1：底部近期每日紀錄清單 ---
function renderHistoryList() {
  const listEl = document.getElementById("historyList");
  const recent = allRecords.slice(-20).reverse();
  if (!recent.length) {
    listEl.innerHTML = `<div class="empty-state">尚無資料</div>`;
    return;
  }

  listEl.innerHTML = recent
    .map((r) => {
      const vixZ = classifyVIX(Number(r.vix));
      const fgZ = classifyFG(Number(r.fg_score));
      return `
        <div class="history-row">
          <span class="history-date">${r.date}</span>
          <span class="history-metric">
            VIX <b>${Number(r.vix).toFixed(2)}</b>
            <span class="mini-tag zone-${vixZ.key}">${vixZ.zh.split("・")[0]}</span>
          </span>
          <span class="history-metric">
            F&amp;G <b>${Math.round(Number(r.fg_score))}</b>
            <span class="mini-tag zone-${fgZ.key}">${fgZ.zh}</span>
          </span>
        </div>
      `;
    })
    .join("");
}

// --- 綁定按鈕與互動事件 ---
async function handleRefresh() {
  const btn = document.getElementById("refreshBtn");
  btn.classList.add("spinning");
  btn.disabled = true;
  try {
    if (window.pywebview && window.pywebview.api && window.pywebview.api.refresh_now) {
      showToast("正在抓取最新 VIX、F&G 與 S&P 500...");
      const res = await window.pywebview.api.refresh_now();
      if (res && res.ok) {
        await loadData(false);
        showToast(`更新完成 (${res.date})：VIX ${res.vix} / F&G ${Math.round(res.fg_score)}`);
      } else {
        showToast(`抓取失敗：${(res && res.error) || "未知錯誤"}`);
      }
    } else {
      await loadData(true);
      showToast("已重新同步最新資料");
    }
  } catch (err) {
    console.error(err);
    showToast("更新失敗，請稍後再試");
  } finally {
    btn.classList.remove("spinning");
    btn.disabled = false;
  }
}

function bindEvents() {
  document.getElementById("refreshBtn").addEventListener("click", handleRefresh);

  // 書籤分頁切換
  document.querySelectorAll(".bookmark-tab").forEach((tabBtn) => {
    tabBtn.addEventListener("click", () => {
      switchPage(tabBtn.dataset.page);
    });
  });

  // Page 1: 座標圖時間區間
  document.querySelectorAll(".scatter-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".scatter-pill").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      selectedScatterDays = Number(btn.dataset.days);
      renderScatterChart();
    });
  });

  document.getElementById("trailToggle").addEventListener("change", (e) => {
    showTrail = e.target.checked;
    renderScatterChart();
  });

  // Page 2: 趨勢圖時間區間 (30D / 90D / 6M / 1Y)
  document.querySelectorAll(".trend-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".trend-pill").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      selectedTrendDays = Number(btn.dataset.days);
      renderTrendChart();
    });
  });

  // Page 2: VIX / F&G / S&P 500 各自 ON/OFF 開關
  document.querySelectorAll(".series-toggle[data-series]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.series;
      trendVisible[key] = !trendVisible[key];
      btn.classList.toggle("active", trendVisible[key]);
      btn.setAttribute("aria-pressed", String(trendVisible[key]));
      renderTrendChart();
    });
  });

  // Page 3: 台股籌碼時間區間 (30D / 90D / 6M / 1Y)
  document.querySelectorAll(".tw-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tw-pill").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      selectedTwDays = Number(btn.dataset.days);
      renderTwChart();
    });
  });

  // Page 3: 台股籌碼三項指標 ON/OFF 開關
  document.querySelectorAll(".tw-toggle[data-tw-series]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.twSeries;
      twVisible[key] = !twVisible[key];
      btn.classList.toggle("active", twVisible[key]);
      btn.setAttribute("aria-pressed", String(twVisible[key]));
      renderTwChart();
    });
  });

  // Page 4: 買賣指標時間區間 (30D / 90D / 6M / 1Y)
  document.querySelectorAll(".signal-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".signal-pill").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      selectedSignalDays = Number(btn.dataset.days);
      renderSignalChart();
    });
  });

  // Page 4: 權重預設與自訂切換（僅「自訂」可調整滑桿）
  document.querySelectorAll(".preset-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const presetKey = btn.dataset.preset;
      if (presetKey === "custom") {
        signalPresetMode = "custom";
        signalWeightsRaw = { ...signalCustomWeights };
      } else if (SIGNAL_PRESETS[presetKey]) {
        signalPresetMode = presetKey;
        signalWeightsRaw = { ...SIGNAL_PRESETS[presetKey] };
      } else {
        return;
      }
      saveSignalWeights();
      renderSignalPage();
      updateBtWeightHint();
    });
  });

  // Page 4: 5 條權重滑桿即時連動（僅自訂模式有效）
  document.querySelectorAll(".weight-range").forEach((slider) => {
    slider.addEventListener("input", () => {
      if (signalPresetMode !== "custom") return;
      const key = slider.dataset.w;
      const val = Number(slider.value);
      signalCustomWeights[key] = val;
      signalWeightsRaw[key] = val;
      saveSignalWeights();
      renderSignalPage();
      updateBtWeightHint();
    });
  });

  // Page 4: 歷史極端 Top 5 切換（最高買訊 / 最低賣訊）
  document.querySelectorAll(".mini-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".mini-tab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      signalTopMode = btn.dataset.top;
      renderSignalBacktestTables();
    });
  });

  // Page 5: 指標獲利回測控制項
  document.querySelectorAll(".bt-year-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".bt-year-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      selectedBtYears = Number(btn.dataset.years);
      if (backtestRaw) {
        const endD = backtestRaw.rows[backtestRaw.rows.length - 1][0];
        const startD = getBacktestStartDateStr(endD, selectedBtYears);
        document.getElementById("btDateRangeLabel").textContent =
          `${startD.replace(/-/g, "/")} ~ ${endD.replace(/-/g, "/")}`;
      }
    });
  });

  document.querySelectorAll(".bt-etf-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".bt-etf-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      selectedBtEtf = btn.dataset.etf;
    });
  });

  const btRunBtn = document.getElementById("btRunBtn");
  if (btRunBtn) {
    btRunBtn.addEventListener("click", () => {
      initBacktestPage(true);
    });
  }

  const handleViewportChange = () => {
    clearTimeout(handleViewportChange._timer);
    handleViewportChange._timer = setTimeout(() => {
      if (activePage === "scatter") {
        if (scatterChart) scatterChart.resize();
        renderScatterChart();
      } else if (activePage === "trend") {
        if (trendChart) trendChart.resize();
        renderTrendChart();
      } else if (activePage === "tw") {
        if (twChart) twChart.resize();
        renderTwChart();
      } else if (activePage === "signal") {
        if (signalChart) signalChart.resize();
        renderSignalChart();
      } else if (activePage === "backtest") {
        if (backtestChart) backtestChart.resize();
        if (lastBtResult) renderBacktestChart(lastBtResult);
      }
    }, 120);
  };

  window.addEventListener("resize", handleViewportChange);
  window.addEventListener("orientationchange", () => {
    setTimeout(handleViewportChange, 180);
  });

  if (window.matchMedia) {
    const landscapeQuery = window.matchMedia(
      "(orientation: landscape) and (max-height: 560px), (orientation: landscape) and (pointer: coarse), (orientation: landscape) and (hover: none), (orientation: landscape) and (max-width: 1024px) and (max-height: 860px)"
    );
    if (landscapeQuery.addEventListener) {
      landscapeQuery.addEventListener("change", handleViewportChange);
    } else if (landscapeQuery.addListener) {
      landscapeQuery.addListener(handleViewportChange);
    }
  }

  // 針對三星摺疊機展開/收合或任意容器寬高變化即時重繪圖表
  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(() => handleViewportChange());
    const shell = document.querySelector(".app-shell");
    if (shell) ro.observe(shell);
  }
}

document.addEventListener("DOMContentLoaded", () => {
  loadSavedSignalWeights();
  syncWeightSlidersUI();
  bindEvents();
  loadData(false);
});
