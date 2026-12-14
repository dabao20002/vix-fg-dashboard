/* VIX × CNN Fear & Greed Dashboard (Portrait Mobile & Desktop Shared UI) */

const CONFIG = {
  // 公共網址（供 GitHub Pages / 手機 PWA / 跨裝置共享）
  publicDataBaseUrl: "https://dabao20002.github.io/vix-fg-dashboard/data",
  fallbackRawBaseUrl: "https://raw.githubusercontent.com/dabao20002/vix-fg-dashboard/main/docs/data",
  defaultRangeDays: 90,
};

let allRecords = [];
let latestMeta = null;
let selectedRangeDays = CONFIG.defaultRangeDays;
let showTrail = true;
let chartInstance = null;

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

function showToast(msg, durationMs = 2600) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.add("hidden"), durationMs);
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
    // 若在桌面端且主動要求同步雲端，優先試讀雲端最新資料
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
    renderChart();
    renderHistoryList();
  } catch (err) {
    console.error(err);
    syncStatus.textContent = "載入失敗，請按右上角重新整理";
    showToast("無法讀取資料，請檢查網路或重新抓取");
  }
}

// --- 渲染左上 VIX 與右上 CNN F&G 卡片 ---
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
  // VIX 刻度條映射: 10 ~ 45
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

function getFilteredRecords() {
  if (!selectedRangeDays || selectedRangeDays <= 0 || !allRecords.length) {
    return allRecords;
  }
  const lastDate = new Date(allRecords[allRecords.length - 1].date + "T00:00:00Z");
  const cutoff = new Date(lastDate.getTime() - selectedRangeDays * 86400000);
  return allRecords.filter((r) => new Date(r.date + "T00:00:00Z") >= cutoff);
}

// --- 渲染中央標準多區間情緒座標圖 (ECharts) ---
function renderChart() {
  const container = document.getElementById("scatterChart");
  if (!chartInstance) {
    chartInstance = echarts.init(container, null, { renderer: "canvas" });
    window.addEventListener("resize", () => chartInstance && chartInstance.resize());
  }

  const records = getFilteredRecords();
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
    },
  ];

  // 近 14 日軌跡座標
  const trailData = showTrail
    ? records.slice(-14).map((r) => [Number(r.fg_score), Number(r.vix)])
    : [];

  // 標準多區間背景色塊 (CNN 5級 × VIX 4級)
  const zoneAreas = [
    // 左上核心：極度恐慌 (F&G 0-25, VIX >= 30)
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
    // 左上外圈恐慌/警戒區 (F&G 0-45, VIX 20-30)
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
    // 左上外圈 (F&G 25-45, VIX >= 30)
    [
      {
        xAxis: 25,
        yAxis: 30,
        itemStyle: { color: "rgba(249, 115, 22, 0.14)" },
      },
      { xAxis: 45, yAxis: yMax },
    ],
    // 中央常態中性區 (F&G 45-55, VIX 15-20)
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
    // 右下外圈貪婪/低波動 (F&G 55-100, VIX 15-20)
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
    // 右下外圈 (F&G 55-75, VIX <= 15)
    [
      {
        xAxis: 55,
        yAxis: yMin,
        itemStyle: { color: "rgba(34, 197, 94, 0.11)" },
      },
      { xAxis: 75, yAxis: 15 },
    ],
    // 右下核心：極度樂觀 (F&G 75-100, VIX <= 15)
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
    grid: {
      top: 20,
      right: 16,
      bottom: 36,
      left: 38,
    },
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
        return `
          <div style="font-weight:700;margin-bottom:4px;color:${isToday ? "#facc15" : "#38bdf8"}">
            ${params.data.date}${isToday ? "（最新）" : ""}
          </div>
          <div>VIX：<b>${vix.toFixed(2)}</b> <span style="color:#94a3b8">(${vixZ.zh})</span></div>
          <div>F&amp;G：<b>${fg.toFixed(1)}</b> <span style="color:#94a3b8">(${fgZ.zh})</span></div>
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
      // 背景區域與標準分界虛線
      {
        name: "歷史每日",
        type: "scatter",
        data: historicalPoints,
        z: 3,
        markArea: {
          silent: true,
          data: zoneAreas,
        },
        markLine: {
          silent: true,
          symbol: ["none", "none"],
          lineStyle: {
            color: "rgba(148, 163, 184, 0.28)",
            type: "dashed",
            width: 1,
          },
          label: {
            show: true,
            color: "rgba(148, 163, 184, 0.65)",
            fontSize: 9,
            formatter: "{c}",
          },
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
      // 近 14 日移動軌跡線
      {
        name: "14日軌跡",
        type: "line",
        data: trailData,
        showSymbol: false,
        smooth: 0.15,
        silent: true,
        z: 4,
        lineStyle: {
          color: "rgba(250, 204, 21, 0.58)",
          width: 1.6,
          type: "solid",
        },
      },
      // 最新一日高亮定位點
      {
        name: "今日位置",
        type: "effectScatter",
        data: latestPoint,
        z: 6,
        symbolSize: 12,
        rippleEffect: {
          scale: 3.0,
          brushType: "stroke",
        },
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

  chartInstance.setOption(option, true);
}

// --- 渲染底部近期每日紀錄清單 ---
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
      showToast("正在抓取最新 VIX 與 CNN F&G...");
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

  document.querySelectorAll(".pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".pill").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      selectedRangeDays = Number(btn.dataset.days);
      renderChart();
    });
  });

  document.getElementById("trailToggle").addEventListener("change", (e) => {
    showTrail = e.target.checked;
    renderChart();
  });
}

document.addEventListener("DOMContentLoaded", () => {
  bindEvents();
  loadData(false);
});
