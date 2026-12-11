import React from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Layers,
  Star,
  X,
  XCircle,
} from 'lucide-react';
import CandlestickChart from './CandlestickChart';
import { STRATEGY_META } from '../utils/screenerEngine';

function fmtVal(val, suffix = '') {
  if (val === null || val === undefined || Number.isNaN(val)) return '--';
  return `${val}${suffix}`;
}

export default function StockDetailPanel({
  stock,
  bars,
  market,
  theme,
  colorScheme,
  themesBoard,
  isWatchlisted,
  onToggleWatchlist,
  onSelectStock,
  onCloseMobile,
  mobileOpen,
}) {
  if (!stock) {
    return (
      <aside className={`detail-panel ${mobileOpen ? '' : 'mobile-hidden'}`} aria-label="個股三維度診斷面板">
        <div className="empty-state">請從左側清單點選任一個股，檢視日 K 線均線圖與三維起漲診斷。</div>
      </aside>
    );
  }

  const isUp = (stock.change_pct ?? 0) >= 0;
  const tvSymbol =
    market === 'TW'
      ? `${stock.exchange === 'TPEx' ? 'TPEX' : 'TWSE'}:${stock.code}`
      : stock.code;
  const yahooUrl =
    market === 'TW'
      ? `https://tw.stock.yahoo.com/quote/${stock.code}.${stock.exchange === 'TPEx' ? 'TWO' : 'TW'}`
      : `https://finance.yahoo.com/quote/${stock.code}`;
  const thirdUrl =
    market === 'TW'
      ? `https://goodinfo.tw/tw/StockDetail.asp?STOCK_ID=${stock.code}`
      : `https://finviz.com/quote.ashx?t=${stock.code}`;

  const themeLookup = new Map((themesBoard || []).map((t) => [t.name, t]));
  const primaryThemeObj = (stock.themes || [])
    .map((t) => themeLookup.get(t))
    .filter(Boolean)
    .sort((a, b) => b.group_score - a.group_score)[0];

  const peerLeaders = (primaryThemeObj?.leaders || []).filter(
    (l) => l.code !== stock.code
  );

  return (
    <aside
      className={`detail-panel ${mobileOpen ? '' : 'mobile-hidden'}`}
      aria-label="個股三維度診斷面板"
    >
      <div className="detail-header">
        <div className="detail-title-wrap">
          <h2>
            <span className="mono">{stock.code}</span>
            <span>{stock.name}</span>
            <span className="exchange-badge">{stock.exchange}</span>
          </h2>
          <div className="stock-tags-line" style={{ marginTop: '6px' }}>
            <span className="theme-chip-mini">{stock.sector}</span>
            {(stock.themes || []).map((t) => {
              const info = themeLookup.get(t);
              return (
                <span
                  key={t}
                  className={`theme-chip-mini ${info?.is_uptrend ? 'uptrend' : ''}`}
                >
                  {info?.is_uptrend ? '🔥 ' : ''}
                  {t} {info ? `(${info.group_score})` : ''}
                </span>
              );
            })}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div className="detail-price-box">
            <div className="detail-price mono">
              {market === 'US' ? `$${stock.close?.toFixed(2)}` : stock.close?.toFixed(2)}
            </div>
            <div className={`detail-change mono ${isUp ? 'text-up' : 'text-down'}`}>
              {isUp ? '+' : ''}
              {stock.change_pct?.toFixed(2)}%
            </div>
          </div>

          <button
            id="btn-detail-star"
            type="button"
            className={`nav-btn ${isWatchlisted ? 'active' : ''}`}
            onClick={() => onToggleWatchlist(stock.code)}
          >
            <Star size={14} fill={isWatchlisted ? 'currentColor' : 'none'} />
          </button>

          <button
            id="btn-detail-close-mobile"
            type="button"
            className="mobile-close-btn"
            onClick={onCloseMobile}
          >
            <X size={14} />
            <span>關閉</span>
          </button>
        </div>
      </div>

      {/* Candlestick + 4 MAs */}
      <CandlestickChart bars={bars} theme={theme} colorScheme={colorScheme} />

      {/* 3-Pillar KPI Strip */}
      <div className="diag-grid">
        <div className="diag-kpi">
          <div className="diag-kpi-label">起漲技術評分</div>
          <div className="diag-kpi-val mono text-teal">{stock.tech_score} / 100</div>
        </div>
        <div className="diag-kpi">
          <div className="diag-kpi-label">基本面健康分</div>
          <div className="diag-kpi-val mono text-amber">{stock.fund_score} / 100</div>
        </div>
        <div className="diag-kpi">
          <div className="diag-kpi-label">所屬最強題材</div>
          <div className="diag-kpi-val mono">
            {stock.best_theme_score} / 100
          </div>
        </div>
      </div>

      {/* Technical Strategy Breakdown */}
      <div>
        <h3 className="diag-section-title">起漲型態檢核明細（RS 強弱 {stock.rs_rating}｜5日糾結 {stock.min_ma_spread_5d?.toFixed(2)}%｜20MA乖離 {stock.bias20 >= 0 ? '+' : ''}{stock.bias20?.toFixed(2)}%）</h3>
        <div className="check-breakdown">
          {Object.entries(stock.strategy_details || {}).map(([id, info]) => (
            <div key={id} className="strat-diag-box">
              <div className="strat-diag-head">
                <span>{STRATEGY_META[id]?.label || id}</span>
                <span
                  className={info.passed ? 'text-teal' : 'text-muted'}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                >
                  {info.passed ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
                  {info.passed ? '符合起漲' : '未達標'}
                </span>
              </div>
              {info.checks.map((chk) => (
                <div key={chk.label} className="check-row">
                  <span>{chk.label}</span>
                  <span className={`mono ${chk.ok ? 'text-teal' : 'text-muted'}`}>
                    {chk.ok ? '✓' : '✕'} {chk.value}
                  </span>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>

      {/* Fundamental Metrics Card */}
      <div>
        <h3 className="diag-section-title">基本面體質指標</h3>
        {market === 'TW' ? (
          <div className="fund-metrics-grid">
            <div className="metric-cell">
              <div className="metric-cell-label">月營收年增 (YoY)</div>
              <div className="metric-cell-val mono">{fmtVal(stock.rev_yoy, '%')}</div>
            </div>
            <div className="metric-cell">
              <div className="metric-cell-label">月營收月增 (MoM)</div>
              <div className="metric-cell-val mono">{fmtVal(stock.rev_mom, '%')}</div>
            </div>
            <div className="metric-cell">
              <div className="metric-cell-label">EPS (元)</div>
              <div className="metric-cell-val mono">{fmtVal(stock.eps)}</div>
            </div>
            <div className="metric-cell">
              <div className="metric-cell-label">ROE / 營益率</div>
              <div className="metric-cell-val mono">
                {fmtVal(stock.roe, '%')} / {fmtVal(stock.op_margin, '%')}
              </div>
            </div>
            <div className="metric-cell">
              <div className="metric-cell-label">本益比 / 股價淨值比</div>
              <div className="metric-cell-val mono">
                {fmtVal(stock.pe)} / {fmtVal(stock.pb)}
              </div>
            </div>
            <div className="metric-cell">
              <div className="metric-cell-label">殖利率 / 負債比</div>
              <div className="metric-cell-val mono">
                {fmtVal(stock.div_yield, '%')} / {fmtVal(stock.debt_ratio, '%')}
              </div>
            </div>
          </div>
        ) : (
          <div className="fund-metrics-grid">
            <div className="metric-cell">
              <div className="metric-cell-label">季營收年增 (YoY)</div>
              <div className="metric-cell-val mono">{fmtVal(stock.rev_yoy, '%')}</div>
            </div>
            <div className="metric-cell">
              <div className="metric-cell-label">獲利成長 (EPS YoY)</div>
              <div className="metric-cell-val mono">{fmtVal(stock.eps_yoy, '%')}</div>
            </div>
            <div className="metric-cell">
              <div className="metric-cell-label">Trailing EPS</div>
              <div className="metric-cell-val mono">{fmtVal(stock.eps, '')}</div>
            </div>
            <div className="metric-cell">
              <div className="metric-cell-label">營益率 / ROE</div>
              <div className="metric-cell-val mono">
                {fmtVal(stock.op_margin, '%')} / {fmtVal(stock.roe, '%')}
              </div>
            </div>
            <div className="metric-cell">
              <div className="metric-cell-label">本益比 (PE)</div>
              <div className="metric-cell-val mono">{fmtVal(stock.pe)}</div>
            </div>
            <div className="metric-cell">
              <div className="metric-cell-label">負債權益比 (D/E)</div>
              <div className="metric-cell-val mono">{fmtVal(stock.debt_to_equity, '%')}</div>
            </div>
          </div>
        )}
      </div>

      {/* Peer Leaders in Same Theme */}
      {primaryThemeObj && peerLeaders.length > 0 && (
        <div>
          <h3 className="diag-section-title" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Layers size={13} className="text-amber" />
            <span>同題材強勢領頭羊（{primaryThemeObj.name}）</span>
          </h3>
          <div className="peer-chips">
            {peerLeaders.map((peer) => (
              <button
                key={peer.code}
                type="button"
                className="peer-chip"
                onClick={() => onSelectStock(peer.code)}
              >
                <span className="mono" style={{ fontWeight: 600 }}>
                  {peer.code}
                </span>
                <span>{peer.name}</span>
                <span className="mono text-teal">RS {peer.rs_rating}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* External Quick Links */}
      <div className="ext-links">
        <a
          className="ext-link-btn"
          href={`https://www.tradingview.com/chart/?symbol=${encodeURIComponent(tvSymbol)}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          <ExternalLink size={12} />
          <span>TradingView 看盤</span>
        </a>
        <a
          className="ext-link-btn"
          href={yahooUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          <ExternalLink size={12} />
          <span>{market === 'TW' ? 'Yahoo 股市' : 'Yahoo Finance'}</span>
        </a>
        <a
          className="ext-link-btn"
          href={thirdUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          <ExternalLink size={12} />
          <span>{market === 'TW' ? 'Goodinfo! 財報' : 'Finviz 快覽'}</span>
        </a>
      </div>
    </aside>
  );
}
