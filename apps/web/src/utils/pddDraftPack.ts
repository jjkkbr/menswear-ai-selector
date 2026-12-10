import type { PddDraftAssetRole } from '@menswear/shared';

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function countPddTitleUnits(title: string): number {
  return Array.from(title, character => character.codePointAt(0)! <= 0x7f ? 1 : 2).reduce((total, units) => total + units, 0);
}

export function trimPddTitle(title: string, maxUnits = 60): string {
  let result = '';
  for (const character of title) {
    maxUnits -= character.codePointAt(0)! <= 0x7f ? 1 : 2;
    if (maxUnits < 0) break;
    result += character;
  }
  return result;
}

export function computePddDraftPrices(supplyPriceYuan: number | null | undefined, overrideGroupPriceYuan?: number | null) {
  const groupPriceYuan = overrideGroupPriceYuan != null && Number.isFinite(overrideGroupPriceYuan) && overrideGroupPriceYuan > 0
    ? round2(overrideGroupPriceYuan)
    : supplyPriceYuan != null && Number.isFinite(supplyPriceYuan) && supplyPriceYuan >= 0
      ? round2((supplyPriceYuan + 7) * 3.2) : null;
  const singlePriceYuan = groupPriceYuan === null ? null : round2(groupPriceYuan * 1.5);
  const marketPriceYuan = singlePriceYuan === null ? null : round2(Math.max(singlePriceYuan * 1.5, singlePriceYuan + 1));
  return { groupPriceYuan, singlePriceYuan, marketPriceYuan };
}

const sizeSequence = ['M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL'];
const weightRange = /^[（(]?\s*\d+(?:\.\d+)?\s*斤?\s*[-－—~～至]\s*\d+(?:\.\d+)?\s*斤\s*[）)]?$/;

export function parseSizeTxtLines(text: string): string[] {
  return text.split(/\r\n|\n|\r/).map(line => line.trim()).filter(Boolean).slice(0, 15).map((line, index) => {
    const value = weightRange.test(line) && sizeSequence[index] ? sizeSequence[index] + line : line;
    return Array.from(value).slice(0, 20).join('');
  });
}

const byFilename = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

export function naturalSortAssetFiles<T extends { name: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => byFilename.compare(a.name, b.name));
}

export interface LocalAssetEntry {
  name: string;
  webkitRelativePath?: string;
  type?: string;
  size?: number;
  file?: File;
}

export const pddAssetRoles = ['carousel', 'whiteBg', 'longImg', 'sku', 'detail', 'packLabel'] as const satisfies readonly PddDraftAssetRole[];

const imageExtension = /\.(?:jpe?g|png|webp)$/i;
const sizeImage = /^尺码\.(?:jpe?g|png|webp)$/i;

export function parseLocalAssetFolder<T extends LocalAssetEntry>(entries: T[], sizeTxtContent?: string) {
  const assets = { carousel: [], whiteBg: [], longImg: [], sku: [], detail: [], packLabel: [] } as Record<PddDraftAssetRole, T[]>;
  let sizeTxtEntry: T | undefined;
  for (const entry of entries) {
    const segments = (entry.webkitRelativePath || entry.name).replace(/\\/g, '/').split('/').filter(Boolean);
    const name = segments.pop() ?? entry.name;
    if (/^尺码\.txt$/i.test(name)) { sizeTxtEntry ??= entry; continue; }
    if (!imageExtension.test(name) && !entry.type?.startsWith('image/')) continue;
    const inFolder = (pattern: RegExp) => segments.some(segment => pattern.test(segment));
    if (/^白底图\./.test(name)) assets.whiteBg.push(entry);
    else if (/^洗水唛\./.test(name)) assets.packLabel.push(entry);
    else if (sizeImage.test(name)) assets.detail.push(entry);
    else if (inFolder(/SKU图|^sku$/i)) assets.sku.push(entry);
    else if (inFolder(/方图/)) assets.carousel.push(entry);
    else if (inFolder(/长图/)) assets.longImg.push(entry);
    else if (inFolder(/详情页/)) assets.detail.push(entry);
  }
  for (const role of pddAssetRoles) assets[role] = naturalSortAssetFiles(assets[role]);
  assets.detail.sort((a, b) => Number(sizeImage.test(a.name)) - Number(sizeImage.test(b.name)));
  const colors = assets.sku.map(({ name }, fileIndex) => ({ name: name.replace(/\.[^.]+$/, ''), fileIndex }));
  const sizes = sizeTxtContent === undefined ? [] : parseSizeTxtLines(sizeTxtContent);
  const { carousel, whiteBg, longImg, sku, detail, packLabel } = assets;
  return {
    ...assets, colors, sizes, sizeTxtEntry,
    counts: { carousel: carousel.length, whiteBg: whiteBg.length, longImg: longImg.length,
      sku: sku.length, detail: detail.length, packLabel: packLabel.length, sizes: sizes.length },
  };
}
