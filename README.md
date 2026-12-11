# LaunchPad 3D｜台美股「起漲三維共振」股票篩選器

線上體驗網址：https://black0609.github.io/trade-filter/

專注於捕捉 **「趨勢向上 × 基本面健康 × 題材符合趨勢」** 之起漲階段個股（搭配 20MA 防追高上限），支援台灣股市（上市＋上櫃核心池）與美國股市（S&P 500 ＋ Nasdaq 100）。

## 核心選股邏輯

1. **趨勢起漲型態（可複選與 OR/AND 組合）**
   - **均線交疊糾結向上**：近 5 日 `MA5 / MA10 / MA20` 糾結度收斂至門檻內，最新站上三線、均線翻揚並搭配量能放大，同時以 `20MA 乖離率上限` 過濾已過度追高標的。
   - **多頭縮量回測轉強**：`MA20 > MA60` 多頭架構下縮量回測 `MA10 / MA20` 支撐不破，最新交易日收紅轉強。
   - **箱型盤整帶量突破**：季線上方橫盤壓縮收斂後帶量突破箱頂。
   - **RS 強於大盤領先**：20 日與 60 日相對大盤超額報酬位居股池前 25%。
2. **基本面健康評分（0～100 分）**
   - **台股**：串接 TWSE 證交所與 TPEx 櫃買中心 OpenAPI，依「月營收 YoY/MoM 動能 (35%) ＋ EPS/ROE/營益率 (35%) ＋ 本益比/殖利率/負債比 (30%)」計分。
   - **美股**：依「季營收與 EPS 成長率 (35%) ＋ 營益率/ROE/獲利為正 (35%) ＋ 負債比與估值健康度 (30%)」計分。
3. **雙軌題材庫與族群向上共振（0～100 分）**
   - 同時追蹤「官方產業分類」與「熱門趨勢概念題材」（如 CoWoS、矽光子 CPO、散熱模組、AI Chips、Nuclear & AI Power 等），依成分股站上月線家數占比與超額漲幅排出當日強勢族群榜。

## 本機開發與手動更新數據

```bash
# 1. 安裝前端相依套件並啟動開發伺服器
npm install
npm run dev

# 2. 更新真實台美股市場數據 (輸出至 public/data/*.json)
pip install -r requirements.txt
python scripts/build_market_data.py --market all

# 3. 執行篩選引擎單元測試與打包
npm test
npm run build
```

## 自訂與擴充題材庫

編輯 [themes_catalog.json](scripts/config/themes_catalog.json) 即可隨時新增或調整台美股概念題材與對應代號，重新執行 `python scripts/build_market_data.py` 即可生效。

## GitHub Actions 每日自動更新與 GitHub Pages 自動部署

已內建 `.github/workflows/daily-market-update.yml`，將於每個交易日台股收盤後（16:40 UTC+8）與美股收盤後（05:45 UTC+8）自動抓取最新數據並寫回 `public/data/`，並在同一工作流程中建置並重新發布至 GitHub Pages。您也可至 GitHub Actions 頁面手動觸發 `Run workflow` 立即更新。
