import React from 'react';
import { ArrowDown, ArrowUp, Star } from 'lucide-react';
import { MASTER_STRATEGIES, STRATEGY_META } from '../utils/screenerEngine';

const STRAT_CLASS = {
  ma_squeeze: 'squeeze',
  pullback_turn: 'pullback',
  box_breakout: '',
  rs_leader: '',
};

function getPeTierInfo(pct, level) {
  if (pct === null || pct === undefined) {
    return { cls: 'tier-na', label: level || '--' };
  }
  if (pct <= 25) return { cls: 'tier-low', label: `低估 ${pct}%` };
  if (pct <= 50) return { cls: 'tier-fair-low', label: `偏低 ${pct}%` };
  if (pct <= 75) return { cls: 'tier-fair-high', label: `偏高 ${pct}%` };
  return { cls: 'tier-high', label: `高估 ${pct}%` };
}

export default function StockTable({
  stocks,
  selectedCode,
  onSelectStock,
  sortBy,
  sortDir,
  onSortChange,
  watchlistSet,
  onToggleWatchlist,
  market,
}) {
  const renderSortHeader = (field, label, align = 'left') => {
    const active = sortBy === field;
    return (
      <th className={align === 'right' ? 'right' : align === 'center' ? 'center' : ''}>
        <button
          id={`sort-${field}`}
          type="button"
          className={`sort-btn ${active ? 'active' : ''}`}
          onClick={() => onSortChange(field)}
        >
          <span>{label}</span>
          {active && (sortDir === 'desc' ? <ArrowDown size={11} /> : <ArrowUp size={11} />)}
        </button>
      </th>
    );
  };

  const scoreClass = (v) => (v >= 75 ? 'score-high' : v >= 58 ? 'score-mid' : 'score-low');

  return (
    <div className="table-card">
      <div className="table-scroll">
        <table className="stock-table" aria-label="符合起漲條件個股清單">
          <thead>
            <tr>
              {renderSortHeader('launchpad_score', '起漲分', 'center')}
              <th>代號 / 名稱與趨勢題材</th>
              {renderSortHeader('close', '現價 / 漲跌', 'right')}
              {renderSortHeader('vol_ratio', '量比 / 乖離', 'right')}
              <th>型態 / 大師命中</th>
              {renderSortHeader('pe_percentile', 'PE位階 / EPS比', 'right')}
              {renderSortHeader('fund_score', market === 'TW' ? '營收YoY / 基本分' : '季增YoY / 基本分', 'right')}
              <th className="center">追蹤</th>
            </tr>
          </thead>
          <tbody>
            {stocks.length === 0 ? (
              <tr>
                <td colSpan={8} className="empty-state">
                  目前條件下無符合個股。可放寬「20MA 防追高上限」、切換為「符合任一 (OR)」或點選「重設預設」。
                </td>
              </tr>
            ) : (
              stocks.map((s) => {
                const isSelected = s.code === selectedCode;
                const isUp = (s.change_pct ?? 0) >= 0;
                const isStarred = watchlistSet.has(s.code);
                const revYoy = s.rev_yoy;
                const peTier = getPeTierInfo(s.pe_percentile, s.pe_level);
                const ey = s.eps_to_price_pct;

                return (
                  <tr
                    key={s.code}
                    id={`stock-row-${s.code}`}
                    className={`stock-row ${isSelected ? 'selected' : ''}`}
                    onClick={() => onSelectStock(s.code)}
                  >
                    <td className="center">
                      <span className={`score-badge mono ${scoreClass(s.launchpad_score)}`}>
                        {s.launchpad_score}
                      </span>
                    </td>

                    <td>
                      <div className="stock-ident">
                        <div className="stock-name-line">
                          <span className="stock-code mono">{s.code}</span>
                          <span className="stock-name" title={s.name}>
                            {s.name}
                          </span>
                        </div>
                        <div className="stock-tags-line">
                          {(s.themes || []).slice(0, 2).map((t) => (
                            <span
                              key={t}
                              className={`theme-chip-mini ${s.has_uptrend_group ? 'uptrend' : ''}`}
                            >
                              {s.has_uptrend_group ? '🔥 ' : ''}
                              {t}
                            </span>
                          ))}
                        </div>
                      </div>
                    </td>

                    <td className="right">
                      <div className="mono" style={{ fontWeight: 600 }}>
                        {market === 'US' ? `$${s.close?.toFixed(2)}` : s.close?.toFixed(2)}
                      </div>
                      <div className={`mono ${isUp ? 'text-up' : 'text-down'}`} style={{ fontSize: '11.5px' }}>
                        {isUp ? '+' : ''}
                        {s.change_pct?.toFixed(2)}%
                      </div>
                    </td>

                    <td className="right">
                      <div className="mono">{s.vol_ratio?.toFixed(2)}x</div>
                      <div
                        className="mono text-muted"
                        style={{ fontSize: '11px' }}
                        title="20MA 乖離率"
                      >
                        乖離 {s.bias20 >= 0 ? '+' : ''}
                        {s.bias20?.toFixed(1)}%
                      </div>
                    </td>

                    <td>
                      <div className="strat-badges">
                        {(s.matched_strategies || []).map((id) => (
                          <span key={id} className={`strat-tag ${STRAT_CLASS[id] || ''}`}>
                            {STRATEGY_META[id]?.shortLabel || id}
                          </span>
                        ))}
                        {(s.matched_masters || []).slice(0, 3).map((mId) => (
                          <span key={mId} className="master-tag">
                            {MASTER_STRATEGIES[mId]?.shortLabel || mId}
                          </span>
                        ))}
                        {(!s.matched_strategies || s.matched_strategies.length === 0) &&
                          (!s.matched_masters || s.matched_masters.length === 0) && (
                            <span className="text-muted" style={{ fontSize: '11px' }}>
                              RS {s.rs_rating}
                            </span>
                          )}
                      </div>
                    </td>

                    <td className="right">
                      <div>
                        <span className={`pe-tier-badge mono ${peTier.cls}`}>
                          {peTier.label}
                        </span>
                      </div>
                      <div
                        className={`mono ${ey != null && ey >= 4 ? 'text-teal' : 'text-muted'}`}
                        style={{ fontSize: '11px', marginTop: '2px' }}
                        title="EPS / 股價比值（盈餘殖利率）"
                      >
                        EPS比 {ey !== null && ey !== undefined ? `${ey.toFixed(1)}%` : '--'}
                      </div>
                    </td>

                    <td className="right">
                      <div
                        className={`mono ${
                          revYoy === null || revYoy === undefined
                            ? 'text-muted'
                            : revYoy >= 0
                            ? 'text-up'
                            : 'text-down'
                        }`}
                      >
                        {revYoy !== null && revYoy !== undefined
                          ? `${revYoy >= 0 ? '+' : ''}${revYoy.toFixed(1)}%`
                          : '--'}
                      </div>
                      <div className="mono text-muted" style={{ fontSize: '11px' }}>
                        基本 {s.fund_score} 分
                      </div>
                    </td>

                    <td className="center" onClick={(e) => e.stopPropagation()}>
                      <button
                        id={`star-btn-${s.code}`}
                        type="button"
                        className={`star-btn ${isStarred ? 'starred' : ''}`}
                        onClick={() => onToggleWatchlist(s.code)}
                        aria-label={`將 ${s.code} 加入或移除自選`}
                      >
                        <Star size={15} fill={isStarred ? 'currentColor' : 'none'} />
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
