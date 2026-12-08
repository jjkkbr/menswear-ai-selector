export const TIER_LABELS = {
  GO: '推荐',
  WATCH: '待观察',
  NEEDS_DATA: '待评估',
  NO_GO: '不推荐',
} as const;

export const STATUS_LABELS = {
  NEW: '新入池',
  SCORED: '已初筛',
  APPROVED: '已采纳',
  WATCHLIST: '观察中',
  REJECTED: '已驳回',
} as const;

export const AI_STATUS_LABELS = {
  PENDING: '待评估',
  FLASH_DONE: '已快评',
  PRO_DONE: '已深评',
  UNCONFIGURED: '未配置',
  FAILED: '评估失败',
} as const;

export const PLATFORM_LABELS = {
  taobao: '淘宝',
  tmall: '天猫',
  pdd: '拼多多',
  douyin: '抖音',
  '1688': '1688',
} as const;

export const MENSWEAR_TAG_LABELS = {
  subCategory: '细分品类',
  style: '风格',
  seasonFit: '适用季节',
  fabricOrCraft: '面料/工艺',
  targetAudience: '目标客群',
  visualAppealScore: '视觉分',
  ipRiskDetected: '侵权风险',
  ipRiskReason: '侵权说明',
} as const;

function formatLabel(labels: Readonly<Record<string, string>>, value?: string | null): string {
  if (value == null) return '';
  return Object.hasOwn(labels, value) ? labels[value] : value;
}

export function formatTier(tier?: string | null): string {
  return formatLabel(TIER_LABELS, tier);
}

export function formatStatus(status?: string | null): string {
  return formatLabel(STATUS_LABELS, status);
}

export function formatAiStatus(status?: string | null): string {
  return formatLabel(AI_STATUS_LABELS, status);
}

export function formatPlatform(platform?: string | null): string {
  return formatLabel(PLATFORM_LABELS, platform);
}

export function formatMenswearTag(key: string, value: unknown): { label: string; text: string } {
  const text = typeof value === 'boolean' ? (value ? '是' : '否') : String(value);
  return {
    label: formatLabel(MENSWEAR_TAG_LABELS, key),
    text: key === 'ipRiskReason' && (value == null || text.trim() === '') ? '' : text,
  };
}
