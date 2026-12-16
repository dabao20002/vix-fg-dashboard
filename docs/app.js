/* VIX × CNN Fear & Greed Dashboard (2-Page Bookmark Tabs: Scatter + Multi-Line Trend) */

const CONFIG = {
  publicDataBaseUrl: "https://dabao20002.github.io/vix-fg-dashboard/data",
  fallbackRawBaseUrl: "https://raw.githubusercontent.com/dabao20002/vix-fg-dashboard/main/docs/data",
  defaultRangeDays: 90,
};

let allRecords = [];
let latestMeta = null;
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

// --- 書籤式分頁切換 ---
function switchPage(page) {
  activePage = page;
  const isScatter = page === "scatter";

  const btnScatter = document.getElementById("tabBtnScatter");
  const btnTrend = document.getElementById("tabBtnTrend");
  const panelScatter = document.getElementById("pageScatter");
  const panelTrend = document.getElementById("pageTrend");

  btnScatter.classList.toggle("active", isScatter);
  btnScatter.setAttribute("aria-selected", String(isScatter));
  btnTrend.classList.toggle("active", !isScatter);
  btnTrend.setAttribute("aria-selected", String(!isScatter));

  panelScatter.hidden = !isScatter;
  panelTrend.hidden = isScatter;

  // 切換至顯示中的頁籤後重繪並調整圖表尺寸
  requestAnimationFrame(() => {
    if (isScatter) {
      if (scatterChart) scatterChart.resize();
      renderScatterChart();
    } else {
      renderTrendChart();
      if (trendChart) trendChart.resize();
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

    if (activePage === "scatter") {
      renderScatterChart();
    } else {
      renderTrendChart();
    }
  } catch (err) {
    console.error(err);
    syncStatus.textContent = "載入失敗，請按右上角重新整理";
    showToast("無法讀取資料，請檢查網路或重新抓取");
  }
}

function filterRecordsByDays(days) {
  if (!days || days <= 0 || !allRecords.length) {
    return allRecords;
  }
  const lastDate = new Date(allRecords[allRecords.length - 1].date + "T00:00:00Z");
  const cutoff = new Date(lastDate.getTime() - days * 86400000);
  return allRecords.filter((r) => new Date(r.date + "T00:00:00Z") >= cutoff);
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
      document.getElementById("trendSubSp500").textContent = `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}% · ${trendVisible.sp500 ? "顯示中" : "已隱藏"}`;
    } else {
      document.getElementById("trendSubSp500").textContent = trendVisible.sp500 ? "顯示中" : "已隱藏";
    }
  } else {
    document.getElementById("trendValSp500").textContent = "--";
    document.getElementById("trendSubSp500").textContent = "尚無資料";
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

  document.getElementById("sumVix").textContent = vixList.length
    ? `${Math.min(...vixList).toFixed(2)} ~ ${Math.max(...vixList).toFixed(2)}`
    : "--";
  document.getElementById("sumFg").textContent = fgList.length
    ? `${Math.round(Math.min(...fgList))} ~ ${Math.round(Math.max(...fgList))}`
    : "--";
  document.getElementById("sumSp500").textContent = spList.length
    ? `${formatNumber(Math.min(...spList), 0)} ~ ${formatNumber(Math.max(...spList), 0)}`
    : "--";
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

  // 動態計算邊距：依目前開啟的 Y 軸數量與橫/直螢幕寬度自動調整，確保零重疊
  const showFg = trendVisible.fg;
  const showVix = trendVisible.vix;
  const showSp = trendVisible.sp500;
  const isWide = container.clientWidth >= 430;

  const gridLeft = showFg ? (isWide ? 38 : 34) : 12;
  let gridRight = 14;
  let spAxisOffset = 0;
  if (showVix && showSp) {
    gridRight = isWide ? 86 : 74;
    spAxisOffset = isWide ? 40 : 34;
  } else if (showSp) {
    gridRight = isWide ? 48 : 44;
    spAxisOffset = 0;
  } else if (showVix) {
    gridRight = isWide ? 38 : 34;
  }

  // VIX 與 S&P 500 合理範圍
  const vixMin = Math.max(8, Math.floor(Math.min(...vixData) - 2));
  const vixMax = Math.ceil(Math.max(...vixData) + 2);

  const validSp = spData.filter((v) => v !== null);
  const spMin = validSp.length ? Math.floor((Math.min(...validSp) * 0.985) / 50) * 50 : 5000;
  const spMax = validSp.length ? Math.ceil((Math.max(...validSp) * 1.015) / 50) * 50 : 7000;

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
          { offset: 0, color: "rgba(56, 189, 248, 0.16)" },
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
      lineStyle: { color: "#facc15", width: 2.2 },
      itemStyle: { color: "#facc15" },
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
            return `<div><span style="color:#facc15">●</span> S&amp;P 500：<b>${formatNumber(p.value, 2)}</b></div>`;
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
          // 顯示 MM/DD，跨年 1Y 顯示 YY/MM
          if (selectedTrendDays >= 365) {
            return `${val.slice(2, 4)}/${val.slice(5, 7)}`;
          }
          return `${val.slice(5, 7)}/${val.slice(8, 10)}`;
        },
      },
    },
    yAxis: [
      {
        // Index 0: CNN F&G (Left)
        type: "value",
        name: showFg ? "F&G" : "",
        nameGap: 10,
        nameTextStyle: { color: "#38bdf8", fontSize: 9.5, fontWeight: 700, align: "left" },
        position: "left",
        min: 0,
        max: 100,
        interval: 25,
        show: showFg,
        axisLine: { show: showFg, lineStyle: { color: "rgba(56, 189, 248, 0.45)" } },
        axisLabel: { color: "#7dd3fc", fontSize: 9.5, margin: 5 },
        splitLine: {
          show: true,
          lineStyle: { color: "rgba(148, 163, 184, 0.12)", type: "dashed" },
        },
      },
      {
        // Index 1: VIX (Right inner)
        type: "value",
        name: showVix ? "VIX" : "",
        nameGap: 10,
        nameTextStyle: { color: "#f87171", fontSize: 9.5, fontWeight: 700, align: "center" },
        position: "right",
        offset: 0,
        min: vixMin,
        max: vixMax,
        show: showVix,
        axisLine: { show: showVix, lineStyle: { color: "rgba(248, 113, 113, 0.45)" } },
        axisLabel: { color: "#fca5a5", fontSize: 9.5, margin: 5 },
        splitLine: {
          show: !showFg,
          lineStyle: { color: "rgba(148, 163, 184, 0.12)", type: "dashed" },
        },
      },
      {
        // Index 2: S&P 500 (Right outer)
        type: "value",
        name: showSp ? "SP500" : "",
        nameGap: 10,
        nameTextStyle: { color: "#facc15", fontSize: 9.5, fontWeight: 700, align: "left" },
        position: "right",
        offset: spAxisOffset,
        min: spMin,
        max: spMax,
        splitNumber: 4,
        show: showSp,
        axisLine: { show: showSp, lineStyle: { color: "rgba(250, 204, 21, 0.45)" } },
        axisLabel: {
          color: "#fde047",
          fontSize: 9,
          margin: 5,
          formatter: (val) => `${Math.round(val)}`,
        },
        splitLine: {
          show: !showFg && !showVix,
          lineStyle: { color: "rgba(148, 163, 184, 0.12)", type: "dashed" },
        },
      },
    ],
    series,
  };

  trendChart.setOption(option, true);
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
  document.querySelectorAll(".series-toggle").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.series;
      trendVisible[key] = !trendVisible[key];
      btn.classList.toggle("active", trendVisible[key]);
      btn.setAttribute("aria-pressed", String(trendVisible[key]));
      renderTrendChart();
    });
  });

  const handleViewportChange = () => {
    clearTimeout(handleViewportChange._timer);
    handleViewportChange._timer = setTimeout(() => {
      if (activePage === "scatter") {
        if (scatterChart) scatterChart.resize();
        renderScatterChart();
      } else {
        if (trendChart) trendChart.resize();
        renderTrendChart();
      }
    }, 120);
  };

  window.addEventListener("resize", handleViewportChange);
  window.addEventListener("orientationchange", () => {
    setTimeout(handleViewportChange, 180);
  });

  if (window.matchMedia) {
    const landscapeQuery = window.matchMedia("(orientation: landscape) and (max-height: 560px)");
    if (landscapeQuery.addEventListener) {
      landscapeQuery.addEventListener("change", handleViewportChange);
    } else if (landscapeQuery.addListener) {
      landscapeQuery.addListener(handleViewportChange);
    }
  }
}

document.addEventListener("DOMContentLoaded", () => {
  bindEvents();
  loadData(false);
});
