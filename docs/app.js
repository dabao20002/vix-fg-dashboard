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

// --- 書籤式分頁切換（情緒座標圖 / 情緒趨勢圖 / 台股籌碼） ---
function switchPage(page) {
  activePage = page;
  const pages = [
    { key: "scatter", btnId: "tabBtnScatter", panelId: "pageScatter" },
    { key: "trend", btnId: "tabBtnTrend", panelId: "pageTrend" },
    { key: "tw", btnId: "tabBtnTw", panelId: "pageTw" },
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

    if (activePage === "scatter") {
      renderScatterChart();
    } else if (activePage === "trend") {
      renderTrendChart();
    } else if (activePage === "tw") {
      renderTwChart();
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
  bindEvents();
  loadData(false);
});
