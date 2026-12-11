import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FILTERS,
  evaluateStrategies,
  passesFundamentals,
  runScreener,
} from '../screenerEngine';

const makeStock = (overrides = {}) => ({
  code: '2330',
  name: '台積電',
  market: 'TW',
  exchange: 'TWSE',
  sector: '半導體業',
  themes: ['CoWoS / 先進封裝'],
  close: 100,
  change_pct: 2.5,
  return_5d: 4.0,
  return_20d: 8.0,
  ma5: 98,
  ma10: 97,
  ma20: 96,
  ma60: 90,
  ma5_slope: 0.6,
  ma20_slope: 0.3,
  ma60_slope: 0.2,
  min_ma_spread_5d: 2.1,
  bias20: 4.17,
  vol_ratio: 1.6,
  max_vol_ratio_2d: 1.7,
  touched_support_5d: true,
  had_vol_contraction_5d: true,
  bullish_turn_today: true,
  box_range_prev20: 11.5,
  box_high_prev20: 99,
  cleared_box_top: true,
  rs_rating: 85,
  rev_yoy: 28,
  rev_mom: 5,
  eps: 12.5,
  roe: 24,
  op_margin: 42,
  pe: 21,
  fund_score: 86,
  best_theme_score: 72,
  has_uptrend_group: true,
  ...overrides,
});

describe('screenerEngine', () => {
  it('matches all 4 early-breakout strategies when criteria are satisfied', () => {
    const stock = makeStock();
    const { matched, techScore } = evaluateStrategies(stock, DEFAULT_FILTERS);
    expect(matched).toEqual(['ma_squeeze', 'pullback_turn', 'box_breakout', 'rs_leader']);
    expect(techScore).toBeGreaterThanOrEqual(80);
  });

  it('filters out overextended stocks via maxBias20 anti-chase guardrail', () => {
    const overheated = makeStock({ bias20: 21.5 });
    const { matched } = evaluateStrategies(overheated, { ...DEFAULT_FILTERS, maxBias20: 8.5 });
    expect(matched).toEqual([]);
  });

  it('dynamically adjusts ma_squeeze match when squeezeMax slider changes', () => {
    const looserSqueeze = makeStock({ min_ma_spread_5d: 4.5, touched_support_5d: false, cleared_box_top: false, rs_rating: 50 });
    const strict = evaluateStrategies(looserSqueeze, { ...DEFAULT_FILTERS, squeezeMax: 3.5 });
    const relaxed = evaluateStrategies(looserSqueeze, { ...DEFAULT_FILTERS, squeezeMax: 5.0 });
    expect(strict.matched).not.toContain('ma_squeeze');
    expect(relaxed.matched).toContain('ma_squeeze');
  });

  it('supports OR vs AND strategy combinator logic in runScreener', () => {
    const onlySqueeze = makeStock({
      code: '1111',
      touched_support_5d: false,
      cleared_box_top: false,
      rs_rating: 50,
    });
    const bothSqueezeAndRs = makeStock({
      code: '2222',
      touched_support_5d: false,
      cleared_box_top: false,
      rs_rating: 90,
    });

    const orRes = runScreener([onlySqueeze, bothSqueezeAndRs], {
      ...DEFAULT_FILTERS,
      strategies: ['ma_squeeze', 'rs_leader'],
      strategyLogic: 'OR',
    });
    expect(orRes.results.map((s) => s.code)).toEqual(['2222', '1111']);

    const andRes = runScreener([onlySqueeze, bothSqueezeAndRs], {
      ...DEFAULT_FILTERS,
      strategies: ['ma_squeeze', 'rs_leader'],
      strategyLogic: 'AND',
    });
    expect(andRes.results.map((s) => s.code)).toEqual(['2222']);
  });

  it('evaluates fundamental modes and optional financial checkboxes accurately', () => {
    const healthy = makeStock({ fund_score: 68, rev_yoy: 18, eps: 2.1, roe: 14 });
    const weak = makeStock({ fund_score: 48, rev_yoy: -12, eps: -0.5, roe: -3 });

    expect(passesFundamentals(healthy, { ...DEFAULT_FILTERS, fundMode: 'standard' })).toBe(true);
    expect(passesFundamentals(weak, { ...DEFAULT_FILTERS, fundMode: 'standard' })).toBe(false);
    expect(passesFundamentals(healthy, { ...DEFAULT_FILTERS, fundMode: 'high_growth' })).toBe(true);
    expect(passesFundamentals(healthy, { ...DEFAULT_FILTERS, fundMode: 'quality' })).toBe(false);
    expect(
      passesFundamentals(healthy, {
        ...DEFAULT_FILTERS,
        fundMode: 'all',
        reqRevGrowth: true,
        reqPositiveEps: true,
        reqHighRoe: true,
      })
    ).toBe(true);
  });

  it('filters by group uptrend resonance and theme selection', () => {
    const upThemeStock = makeStock({ code: '3017', themes: ['散熱模組 / 液冷'], has_uptrend_group: true });
    const weakThemeStock = makeStock({ code: '9999', themes: ['航運物流'], has_uptrend_group: false });

    const res = runScreener([upThemeStock, weakThemeStock], {
      ...DEFAULT_FILTERS,
      requireGroupUptrend: true,
      selectedGroup: '散熱模組 / 液冷',
      selectedGroupType: 'theme',
    });
    expect(res.results.map((s) => s.code)).toEqual(['3017']);
  });
});
