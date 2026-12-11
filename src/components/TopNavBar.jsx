import React from 'react';
import {
  Activity,
  Download,
  Moon,
  Star,
  Sun,
  TrendingUp,
} from 'lucide-react';

export default function TopNavBar({
  market,
  onMarketChange,
  marketData,
  theme,
  onToggleTheme,
  colorScheme,
  onToggleColorScheme,
  onlyWatchlist,
  onToggleWatchlistOnly,
  watchlistCount,
  onExportCsv,
}) {
  const bench = marketData?.benchmark;
  const benchUp = (bench?.change_pct ?? 0) >= 0;
  const updatedTime = marketData?.latest_trade_date || '--';

  return (
    <header className="top-nav">
      <div className="top-nav-inner">
        <div className="brand-group">
          <div className="brand-logo">
            <div className="brand-mark" aria-hidden="true">
              <TrendingUp size={18} />
            </div>
            <div>
              <h1 className="brand-title">LaunchPad 3D 起漲選股器</h1>
              <span className="brand-sub">趨勢起漲 × 基本面健康 × 題材共振</span>
            </div>
          </div>

          <nav className="market-tabs" aria-label="市場切換">
            <button
              id="tab-market-tw"
              type="button"
              className={`market-tab ${market === 'TW' ? 'active' : ''}`}
              onClick={() => onMarketChange('TW')}
            >
              🇹🇼 台股核心池
            </button>
            <button
              id="tab-market-us"
              type="button"
              className={`market-tab ${market === 'US' ? 'active' : ''}`}
              onClick={() => onMarketChange('US')}
            >
              🇺🇸 美股核心池
            </button>
          </nav>
        </div>

        <div className="nav-meta-actions">
          {bench && (
            <div className="benchmark-pill" title={marketData?.universe_desc || ''}>
              <Activity size={13} className="text-teal" />
              <span className="benchmark-name">{bench.name}</span>
              <span className="mono">{bench.close?.toLocaleString()}</span>
              <span className={`mono ${benchUp ? 'text-up' : 'text-down'}`}>
                {benchUp ? '+' : ''}
                {bench.change_pct?.toFixed(2)}%
              </span>
              <span className="meta-timestamp mono">資料日 {updatedTime}</span>
            </div>
          )}

          <button
            id="btn-watchlist-filter"
            type="button"
            className={`nav-btn ${onlyWatchlist ? 'active' : ''}`}
            onClick={onToggleWatchlistOnly}
            title="僅顯示已加入自選追蹤的個股"
          >
            <Star size={14} fill={onlyWatchlist ? 'currentColor' : 'none'} />
            <span>自選追蹤</span>
            <span className="badge-count mono">{watchlistCount}</span>
          </button>

          <button
            id="btn-export-csv"
            type="button"
            className="nav-btn"
            onClick={onExportCsv}
            title="匯出目前篩選結果 CSV"
          >
            <Download size={14} />
            <span>匯出 CSV</span>
          </button>

          <button
            id="btn-toggle-color-scheme"
            type="button"
            className="nav-btn"
            onClick={onToggleColorScheme}
            title="切換台式（紅漲綠跌）與美式（綠漲紅跌）漲跌色"
          >
            <span>{colorScheme === 'tw' ? '紅漲綠跌' : '綠漲紅跌'}</span>
          </button>

          <button
            id="btn-toggle-theme"
            type="button"
            className="nav-btn"
            onClick={onToggleTheme}
            title="切換深色 / 淺色介面"
          >
            {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
            <span>{theme === 'dark' ? '淺色' : '深色'}</span>
          </button>
        </div>
      </div>
    </header>
  );
}
