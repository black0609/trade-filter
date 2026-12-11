import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { FUND_MODES, STRATEGY_META } from '../utils/screenerEngine';

export default function FilterControlDeck({
  filters,
  onChange,
  onReset,
  strategyCounts,
  matchedCount,
  totalCount,
}) {
  const [collapsed, setCollapsed] = useState(false);

  const toggleStrategy = (id) => {
    const exists = filters.strategies.includes(id);
    const next = exists
      ? filters.strategies.filter((x) => x !== id)
      : [...filters.strategies, id];
    onChange({ strategies: next });
  };

  return (
    <section className="filter-deck" aria-label="三維度起漲篩選控制面板">
      <div className="filter-deck-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <h2 className="section-heading">
            <SlidersHorizontal size={15} className="text-teal" />
            <span>三維度起漲篩選設定</span>
          </h2>
          <span className="result-counter">
            符合條件 <strong className="mono">{matchedCount}</strong> /{' '}
            <span className="mono">{totalCount}</span> 檔
          </span>
        </div>

        <div className="filter-summary-right">
          <button
            id="btn-reset-filters"
            type="button"
            className="nav-btn"
            onClick={onReset}
          >
            <RotateCcw size={13} />
            <span>重設預設</span>
          </button>

          <button
            id="btn-toggle-filter-deck"
            type="button"
            className="nav-btn"
            onClick={() => setCollapsed((v) => !v)}
          >
            {collapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
            <span>{collapsed ? '展開篩選條件' : '收合條件'}</span>
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="filter-grid">
          {/* Zone 1: Technical Breakout Strategies & Anti-Chase Sliders */}
          <div className="filter-zone">
            <div className="zone-title-row">
              <span className="zone-title">1. 起漲型態戰法（可複選）</span>
              <div className="segmented-mini" role="group" aria-label="戰法組合邏輯">
                <button
                  id="btn-logic-or"
                  type="button"
                  className={filters.strategyLogic === 'OR' ? 'active' : ''}
                  onClick={() => onChange({ strategyLogic: 'OR' })}
                >
                  符合任一 (OR)
                </button>
                <button
                  id="btn-logic-and"
                  type="button"
                  className={filters.strategyLogic === 'AND' ? 'active' : ''}
                  onClick={() => onChange({ strategyLogic: 'AND' })}
                >
                  全部符合 (AND)
                </button>
              </div>
            </div>

            <div className="strategy-cards-grid">
              {Object.values(STRATEGY_META).map((s) => {
                const active = filters.strategies.includes(s.id);
                return (
                  <button
                    key={s.id}
                    id={`strategy-card-${s.id}`}
                    type="button"
                    className={`strategy-card ${active ? 'active' : ''}`}
                    onClick={() => toggleStrategy(s.id)}
                  >
                    <div className="strategy-card-top">
                      <span className="strategy-card-title">{s.label}</span>
                      <span className="strategy-count mono">
                        {strategyCounts?.[s.id] ?? 0}
                      </span>
                    </div>
                    <div className="strategy-card-desc">{s.desc}</div>
                  </button>
                );
              })}
            </div>

            <div className="sliders-row">
              <label className="slider-item" htmlFor="slider-squeeze-max">
                <div className="slider-label-row">
                  <span>均線糾結度上限</span>
                  <span className="slider-val mono">≤ {filters.squeezeMax.toFixed(1)}%</span>
                </div>
                <input
                  id="slider-squeeze-max"
                  type="range"
                  min="1.5"
                  max="8.0"
                  step="0.3"
                  value={filters.squeezeMax}
                  onChange={(e) => onChange({ squeezeMax: parseFloat(e.target.value) })}
                />
              </label>

              <label className="slider-item" htmlFor="slider-vol-min">
                <div className="slider-label-row">
                  <span>起漲量能倍數</span>
                  <span className="slider-val mono">≥ {filters.volMin.toFixed(1)}x</span>
                </div>
                <input
                  id="slider-vol-min"
                  type="range"
                  min="0.8"
                  max="3.0"
                  step="0.1"
                  value={filters.volMin}
                  onChange={(e) => onChange({ volMin: parseFloat(e.target.value) })}
                />
              </label>

              <label className="slider-item" htmlFor="slider-max-bias20">
                <div className="slider-label-row">
                  <span>20MA 防追高上限</span>
                  <span className="slider-val mono">≤ {filters.maxBias20.toFixed(1)}%</span>
                </div>
                <input
                  id="slider-max-bias20"
                  type="range"
                  min="3.0"
                  max="20.0"
                  step="0.5"
                  value={filters.maxBias20}
                  onChange={(e) => onChange({ maxBias20: parseFloat(e.target.value) })}
                />
              </label>
            </div>
          </div>

          {/* Zone 2: Fundamental Health */}
          <div className="filter-zone">
            <div className="zone-title-row">
              <span className="zone-title">2. 基本面健康度把關</span>
            </div>

            <div className="fund-pills">
              {FUND_MODES.map((m) => (
                <button
                  key={m.id}
                  id={`fund-mode-${m.id}`}
                  type="button"
                  className={`fund-pill ${filters.fundMode === m.id ? 'active' : ''}`}
                  onClick={() => onChange({ fundMode: m.id })}
                  title={m.desc}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="checkbox-list">
              <label className="check-item" htmlFor="chk-rev-yoy">
                <input
                  id="chk-rev-yoy"
                  type="checkbox"
                  checked={filters.reqRevGrowth}
                  onChange={(e) => onChange({ reqRevGrowth: e.target.checked })}
                />
                <span>營收年增 YoY &gt; 0%</span>
              </label>

              <label className="check-item" htmlFor="chk-eps-pos">
                <input
                  id="chk-eps-pos"
                  type="checkbox"
                  checked={filters.reqPositiveEps}
                  onChange={(e) => onChange({ reqPositiveEps: e.target.checked })}
                />
                <span>EPS 獲利為正</span>
              </label>

              <label className="check-item" htmlFor="chk-roe-10">
                <input
                  id="chk-roe-10"
                  type="checkbox"
                  checked={filters.reqHighRoe}
                  onChange={(e) => onChange({ reqHighRoe: e.target.checked })}
                />
                <span>ROE ≥ 10%</span>
              </label>
            </div>

            <div className="text-muted" style={{ fontSize: '11.5px', lineHeight: 1.45 }}>
              台股依「月營收 YoY/MoM ＋ EPS/ROE ＋ PE/殖利率/負債」計分；美股依「季營收與 EPS 成長 ＋ 營益率/ROE ＋ 負債比與估值」計分。
            </div>
          </div>

          {/* Zone 3: Group Resonance & Instant Search */}
          <div className="filter-zone">
            <div className="zone-title-row">
              <span className="zone-title">3. 族群向上共振與搜尋</span>
            </div>

            <div className="resonance-box">
              <button
                id="btn-toggle-group-uptrend"
                type="button"
                className={`toggle-card ${filters.requireGroupUptrend ? 'active' : ''}`}
                onClick={() =>
                  onChange({ requireGroupUptrend: !filters.requireGroupUptrend })
                }
              >
                <div>
                  <div style={{ fontSize: '12.5px', fontWeight: 600 }}>
                    🔥 僅看強勢向上族群
                  </div>
                  <div className="text-muted" style={{ fontSize: '11px', marginTop: '2px' }}>
                    鎖定「題材動能 ≥ 58 分且過半成分股站上月線」之主流族群
                  </div>
                </div>
                <div className="toggle-switch" aria-hidden="true">
                  <div className="toggle-knob" />
                </div>
              </button>

              <div className="search-input-wrap">
                <Search size={14} className="search-icon" />
                <input
                  id="input-stock-search"
                  type="text"
                  className="search-input"
                  placeholder="搜尋代號、股名或題材（例：2330、散熱、NVDA）"
                  value={filters.searchQuery}
                  onChange={(e) => onChange({ searchQuery: e.target.value })}
                />
                {filters.searchQuery && (
                  <button
                    id="btn-clear-search"
                    type="button"
                    style={{ position: 'absolute', right: '8px', color: 'var(--text-muted)' }}
                    onClick={() => onChange({ searchQuery: '' })}
                    aria-label="清除搜尋"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
