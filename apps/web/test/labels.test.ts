import { describe, expect, test } from 'vitest';
import {
  formatAiStatus,
  formatMenswearTag,
  formatPlatform,
  formatStatus,
  formatTier,
} from '../src/utils/labels';

describe('display labels', () => {
  test.each([
    ['GO', '推荐'],
    ['WATCH', '待观察'],
    ['NEEDS_DATA', '待评估'],
    ['NO_GO', '不推荐'],
  ])('formats tier %s', (value, expected) => {
    expect(formatTier(value)).toBe(expected);
  });

  test.each([
    ['NEW', '新入池'],
    ['SCORED', '已初筛'],
    ['APPROVED', '已采纳'],
    ['WATCHLIST', '观察中'],
    ['REJECTED', '已驳回'],
  ])('formats status %s', (value, expected) => {
    expect(formatStatus(value)).toBe(expected);
  });

  test.each([
    ['PENDING', '待评估'],
    ['FLASH_DONE', '已快评'],
    ['PRO_DONE', '已深评'],
    ['UNCONFIGURED', '未配置'],
    ['FAILED', '评估失败'],
  ])('formats AI status %s', (value, expected) => {
    expect(formatAiStatus(value)).toBe(expected);
  });

  test.each([
    ['taobao', '淘宝'],
    ['tmall', '天猫'],
    ['pdd', '拼多多'],
    ['douyin', '抖音'],
    ['1688', '1688'],
  ])('formats platform %s', (value, expected) => {
    expect(formatPlatform(value)).toBe(expected);
  });

  test.each([formatTier, formatStatus, formatAiStatus, formatPlatform])(
    'preserves unknown enum values and handles missing values with %s', (format) => {
      for (const value of ['FUTURE_VALUE', 'toString', '__proto__', 'constructor']) {
        expect(format(value)).toBe(value);
      }
      expect(format()).toBe('');
      expect(format(null)).toBe('');
      expect(format('')).toBe('');
    },
  );

  test.each([
    ['subCategory', '男士休闲裤', '细分品类', '男士休闲裤'],
    ['style', '休闲', '风格', '休闲'],
    ['seasonFit', '秋冬', '适用季节', '秋冬'],
    ['fabricOrCraft', '纯棉', '面料/工艺', '纯棉'],
    ['targetAudience', '通勤男士', '目标客群', '通勤男士'],
    ['visualAppealScore', 0, '视觉分', '0'],
    ['ipRiskDetected', true, '侵权风险', '是'],
    ['ipRiskDetected', false, '侵权风险', '否'],
    ['ipRiskReason', '疑似商标', '侵权说明', '疑似商标'],
    ['customKey', 42, 'customKey', '42'],
    ['toString', 'custom', 'toString', 'custom'],
  ])('formats menswear tag %s', (key, value, label, text) => {
    expect(formatMenswearTag(key as string, value)).toEqual({ label, text });
  });

  test.each(['', '   ', null, undefined])('marks empty IP reason %s as blank', (value) => {
    expect(formatMenswearTag('ipRiskReason', value)).toEqual({ label: '侵权说明', text: '' });
  });
});
