# VIX × CNN Fear & Greed 市場情緒儀表板

跨平台市場情緒追蹤儀表板：
- **桌面端**：Windows 直立手機比例視窗（`420 × 860`），雙擊 `run_dashboard.bat` 即可開啟。
- **雲端排程 + 公共網址**：透過 GitHub Actions 每日美股收盤後自動抓取並發布 JSON 至 GitHub Pages，供電腦與手機共享。
- **標準多區間座標圖**：採用 CNN 官方 5 級恐慌貪婪分法（`25 / 45 / 55 / 75`）與市場常用 VIX 4 級波動分法（`15 / 20 / 30`）。

---

## 本機快速啟動

```powershell
# 手動抓取最新資料（會自動回補近 1 年歷史資料）
python fetcher.py

# 開啟直立手機排版桌面視窗
python desktop_app.py
```
或直接雙擊資料夾內的 **`run_dashboard.bat`**。

---

## 上線公共網址與手機共享（GitHub 帳號：`dabao20002`）

完成以下 3 個步驟後，雲端會每日自動更新資料，並啟用公開資料網址與手機版網頁 App（PWA）：

### 步驟 1：建立 GitHub Repository
1. 登入 GitHub，前往 [建立新 Repository](https://github.com/new)
2. **Repository name** 填入：`vix-fg-dashboard`
3. 設為 **Public**，點擊 **Create repository**

### 步驟 2：上傳本專案檔案
您可以直接使用 GitHub 網頁版「uploading an existing file」上傳本資料夾內全部檔案（含 `.github/workflows/daily-fetch.yml` 與 `docs/`），或安裝 Git 後執行：
```powershell
git init
git branch -M main
git add .
git commit -m "Initial VIX & CNN F&G dashboard"
git remote add origin https://github.com/dabao20002/vix-fg-dashboard.git
git push -u origin main
```

### 步驟 3：啟用 GitHub Pages（公共網址）
1. 進入 `https://github.com/dabao20002/vix-fg-dashboard/settings/pages`
2. **Source** 選 **Deploy from a branch**
3. **Branch** 選 `main`，資料夾選 **`/docs`**，按 **Save**

約 1 分鐘後即可啟用以下公共網址：
- **手機直立版儀表板（支援「加入主畫面」成 App）**：`https://dabao20002.github.io/vix-fg-dashboard/`
- **最新一日公共 JSON**：`https://dabao20002.github.io/vix-fg-dashboard/data/latest.json`
- **完整歷史公共 JSON**：`https://dabao20002.github.io/vix-fg-dashboard/data/history.json`

> 提示：之後您也可至 GitHub Repository 的 **Actions** 分頁，點選 `Daily VIX & CNN F&G Fetch` → **Run workflow** 隨時手動測試雲端抓取。
