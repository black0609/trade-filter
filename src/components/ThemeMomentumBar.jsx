import React from 'react';
import { Flame, Layers, X } from 'lucide-react';

export default function ThemeMomentumBar({
  themes = [],
  sectors = [],
  groupType,
  onGroupTypeChange,
  selectedGroup,
  onSelectGroup,
}) {
  const items = groupType === 'sector' ? sectors : themes;

  return (
    <section className="theme-strip-card" aria-label="強勢趨勢題材與族群動能榜">
      <div className="theme-strip-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <h2 className="section-heading">
            <Flame size={15} className="text-amber" />
            <span>強勢趨勢族群動能榜</span>
          </h2>
          <div className="segmented-mini" role="tablist">
            <button
              id="btn-group-type-theme"
              type="button"
              className={groupType === 'theme' ? 'active' : ''}
              onClick={() => onGroupTypeChange('theme')}
            >
              熱門概念題材 ({themes.length})
            </button>
            <button
              id="btn-group-type-sector"
              type="button"
              className={groupType === 'sector' ? 'active' : ''}
              onClick={() => onGroupTypeChange('sector')}
            >
              官方產業分類 ({sectors.length})
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span className="text-muted" style={{ fontSize: '12px' }}>
            點擊題材膠囊可直接鎖定該族群起漲股
          </span>
          {selectedGroup && (
            <button
              id="btn-clear-selected-group"
              type="button"
              className="nav-btn active"
              onClick={() => onSelectGroup(null)}
            >
              <Layers size={13} />
              <span>已選：{selectedGroup}</span>
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      <div className="theme-scroll">
        {items.map((item) => {
          const isSelected = selectedGroup === item.name;
          const up5d = (item.avg_return_5d ?? 0) >= 0;
          return (
            <button
              key={item.name}
              id={`theme-pill-${item.name}`}
              type="button"
              className={`theme-pill-card ${isSelected ? 'active' : ''}`}
              onClick={() => onSelectGroup(isSelected ? null : item.name)}
              title={`成分股 ${item.stock_count} 檔｜站上月線 ${item.pct_above_ma20}%｜領頭羊: ${(item.leaders || [])
                .map((l) => `${l.code} ${l.name}`)
                .join('、')}`}
            >
              <div className="theme-pill-top">
                <span className="theme-pill-name">
                  {item.is_uptrend ? '🔥 ' : ''}
                  {item.name}
                </span>
                <span className={`theme-score-badge mono ${item.is_uptrend ? 'hot' : ''}`}>
                  {item.group_score}
                </span>
              </div>
              <div className="theme-pill-metrics mono">
                <span>站月線 {item.pct_above_ma20}%</span>
                <span className={up5d ? 'text-up' : 'text-down'}>
                  5D {up5d ? '+' : ''}
                  {item.avg_return_5d?.toFixed(1)}%
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
