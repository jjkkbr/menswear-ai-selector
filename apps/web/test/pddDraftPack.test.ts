import { expect, test, vi } from 'vitest';
import { startPddDraftFill, supportsPddDraftFill } from '../src/api/extension-bridge';
import { computePddDraftPrices, countPddTitleUnits, naturalSortAssetFiles, parseLocalAssetFolder, parseSizeTxtLines, trimPddTitle } from '../src/utils/pddDraftPack';

test('computes prices from supply or a valid override and preserves missing-price states', () => {
  expect(computePddDraftPrices(10)).toEqual({ groupPriceYuan: 54.4, singlePriceYuan: 81.6, marketPriceYuan: 122.4 });
  expect(computePddDraftPrices(1, 19.9)).toMatchObject({ groupPriceYuan: 19.9, singlePriceYuan: 29.85 });
  expect(computePddDraftPrices(null, 0.02)).toEqual({ groupPriceYuan: 0.02, singlePriceYuan: 0.03, marketPriceYuan: 1.03 });
  expect(computePddDraftPrices(0, NaN).groupPriceYuan).toBe(22.4);
  for (const price of [undefined, null, -1, Infinity, NaN]) {
    expect(computePddDraftPrices(price, 0)).toEqual({ groupPriceYuan: null, singlePriceYuan: null, marketPriceYuan: null });
  }
});

test('counts and trims title units without splitting a Unicode code point', () => {
  expect(countPddTitleUnits('A男1👕')).toBe(6);
  expect(trimPddTitle('A'.repeat(59) + '👕和')).toBe('A'.repeat(59));
  expect(trimPddTitle('男'.repeat(31))).toBe('男'.repeat(30));
});

test('classifies and naturally sorts a nested local asset pack', () => {
  const asset = (name: string, dir = '') => ({ name, webkitRelativePath: 'CS-卫衣套头-WJQJD-F99312BY/' + dir + name });
  const entries = [
    ...[5, 1, 4, 2, 3].flatMap(i => [asset(i + '.png', '方图/'), asset(i + '.png', 'nested/长图/')]),
    asset('白底图.jpg'), asset('灰色.png', 'SKU图/'), asset('蓝色.webp', 'nested\\sku\\'),
    ...Array.from({ length: 11 }, (_, i) => asset('详情图_' + String(12 - i).padStart(2, '0') + '.jpg', '详情页/')),
    asset('洗水唛.png'), asset('尺码.png'), asset('尺码.txt'), asset('说明.pdf', '方图/'),
  ];
  const text = ['(90斤-115斤)', '(115斤-130斤)', '(130斤-145斤)', '(145斤-160斤)', '(160斤-175斤)', '(175斤-190斤)'].join('\r\n');
  const pack = parseLocalAssetFolder(entries, text);
  expect(pack.counts).toEqual({ carousel: 5, longImg: 5, whiteBg: 1, sku: 2, detail: 12, packLabel: 1, sizes: 6 });
  expect(pack.carousel.map(file => file.name)).toEqual(['1.png', '2.png', '3.png', '4.png', '5.png']);
  expect(pack.detail.map(file => file.name)).toEqual([
    ...Array.from({ length: 11 }, (_, i) => '详情图_' + String(i + 2).padStart(2, '0') + '.jpg'), '尺码.png',
  ]);
  expect(pack.colors).toContainEqual({ name: '灰色', fileIndex: pack.sku.findIndex(file => file.name === '灰色.png') });
  expect(pack.sizeTxtEntry?.name).toBe('尺码.txt');
  expect(pack.sizes).toEqual(['M(90斤-115斤)', 'L(115斤-130斤)', 'XL(130斤-145斤)', '2XL(145斤-160斤)', '3XL(160斤-175斤)', '4XL(175斤-190斤)']);
  expect(naturalSortAssetFiles([{ name: '10.png' }, { name: '2.png' }]).map(file => file.name)).toEqual(['2.png', '10.png']);
});

test('keeps explicit sizes, skips blank lines and caps length and count', () => {
  expect(parseSizeTxtLines('\n S(80斤-90斤)\n\n XL (130斤-145斤) \n均码\n')).toEqual(['S(80斤-90斤)', 'XL (130斤-145斤)', '均码']);
  const sizes = parseSizeTxtLines(Array.from({ length: 20 }, () => 'L' + '尺'.repeat(25)).join('\n'));
  expect(sizes).toHaveLength(15);
  expect(sizes[0]).toHaveLength(20);
});

test('checks the extension version before requesting draft-only automation', async () => {
  expect(supportsPddDraftFill('0.6.0')).toBe(false);
  expect(supportsPddDraftFill('0.7.0')).toBe(true);
  expect(supportsPddDraftFill('1.0.0')).toBe(true);
  expect(supportsPddDraftFill('0.7')).toBe(false);
  const older = vi.fn().mockResolvedValue({ version: '0.6.0' });
  expect(await startPddDraftFill('draft-id', { bridge: older })).toEqual({ mode: 'needs-upgrade', version: '0.6.0' });
  expect(older.mock.calls).toEqual([['MWEXT_PING']]);
  const current = vi.fn().mockResolvedValueOnce({ version: '0.7.0' }).mockResolvedValueOnce({ ok: true });
  expect(await startPddDraftFill('draft-id', { bridge: current })).toEqual({ mode: 'extension', version: '0.7.0' });
  expect(current.mock.calls).toEqual([['MWEXT_PING'], ['MWEXT_START_PDD_DRAFT', { draftId: 'draft-id' }, 15000]]);
  const missing = vi.fn().mockRejectedValue(new Error('timeout'));
  expect(await startPddDraftFill('draft-id', { bridge: missing })).toEqual({ mode: 'not-installed', version: '' });
});
