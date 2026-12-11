import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, FolderOpen, Package, Plus, Search, Sparkles, X } from 'lucide-react';
import { api, type HutuoPoolProductDetail, type HutuoPoolProductSummary, type SelectionItem } from '../api/client';
import HutuoAccountModal, { HutuoAccountStatus, useHutuoAccountStatus } from './HutuoAccountModal';
import { startPddDraftFill } from '../api/extension-bridge';
import { computePddDraftPrices, countPddTitleUnits, parseLocalAssetFolder, pddAssetRoles, round2, trimPddTitle } from '../utils/pddDraftPack';
import { buildHutuoPddStageAssets, mapHutuoPoolToPddForm } from '../utils/hutuoHelpers';

const defaultSizes = ['M', 'L', 'XL', '2XL', '3XL'];
const defaultColors = ['常规色'];
const defaultAttributes: Record<string, string> = {
  风格: '休闲', 厚薄: '常规', 是否加绒: '否', 版型: '宽松', 领型: '圆领', 衣长: '常规', 上市时节: '秋季', 适用场景: '日常',
};
const sizeOption = { webkitdirectory: '', directory: '' };
const sizeLimit = 12 * 1024 * 1024;
const typesByExtension: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const supportedTypes = new Set(Object.values(typesByExtension));
const messageFor = (error: unknown) => error instanceof Error ? error.message : '操作失败，请重试';

function readImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1] ?? '');
    reader.onerror = () => reject(new Error('无法读取素材 ' + file.name));
    reader.readAsDataURL(file);
  });
}

async function readSizeText(file: File) {
  const bytes = await file.arrayBuffer();
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return new TextDecoder('gb18030').decode(bytes); }
}

function mimeType(file: File) {
  const type = file.type.toLowerCase();
  return supportedTypes.has(type) ? type : typesByExtension[file.name.split('.').pop()?.toLowerCase() ?? ''];
}

function TagsField({ label, values, onChange, maxLength }: {
  label: string; values: string[]; onChange: (values: string[]) => void; maxLength: number;
}) {
  const [next, setNext] = useState('');
  const id = useId();
  const value = next.trim();
  function add() {
    if (!value || values.includes(value) || values.length >= 20) return;
    onChange([...values, value]);
    setNext('');
  }
  return <div className="pdd-tags-field">
    <label htmlFor={id}>{label}</label>
    <div className="pdd-tag-entry">
      <input id={id} className="input" value={next} maxLength={maxLength} onChange={event => setNext(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); add(); } }} />
      <button className="icon-button" type="button" aria-label={'添加' + label} title={'添加' + label}
        onClick={add} disabled={!value || values.includes(value) || values.length >= 20}><Plus size={16} /></button>
    </div>
    <div className="pdd-tag-list">
      {values.map(value => <span className="chip" key={value}>{value}
        <button className="icon-button" type="button" title={'移除 ' + value} aria-label={'移除 ' + value}
          onClick={() => onChange(values.filter(entry => entry !== value))}><X size={13} /></button>
      </span>)}
    </div>
  </div>;
}

type Props = {
  item: SelectionItem; open: boolean; onClose: () => void;
  onStarted?: () => void; onOpenExtensionGuide?: () => void;
};

export default function PddDraftModal({ open, ...props }: Props) {
  return open ? <PddDraftForm key={props.item.id} {...props} /> : null;
}

function readStagedDraft(key: string) {
  try { return sessionStorage.getItem(key); } catch { return null; }
}

function writeStagedDraft(key: string, draftId: string | null) {
  try {
    if (draftId) sessionStorage.setItem(key, draftId);
    else sessionStorage.removeItem(key);
  } catch { /* Draft creation also works without browser storage. */ }
}

function PddDraftForm({ item, onClose, onStarted, onOpenExtensionGuide }: Omit<Props, 'open'>) {
  const [initialPrices] = useState(() => computePddDraftPrices(item.supplyPriceYuan, item.targetPddPriceYuan ?? item.pricing.suggestedPddPriceYuan));
  const [title, setTitle] = useState(() => trimPddTitle(item.title));
  const [code, setCode] = useState(item.canonicalId);
  const [group, setGroup] = useState(String(initialPrices.groupPriceYuan ?? ''));
  const [singleOverride, setSingleOverride] = useState<string | null>(null);
  const [marketOverride, setMarketOverride] = useState<string | null>(null);
  const [stock, setStock] = useState('500');
  const [colors, setColors] = useState(defaultColors);
  const [sizes, setSizes] = useState(defaultSizes);
  const [attributes, setAttributes] = useState(defaultAttributes);
  const [autoSaveDraft, setAutoSaveDraft] = useState(true);
  const [folder, setFolder] = useState('');
  const [pack, setPack] = useState(() => parseLocalAssetFolder<File>([]));
  const [sourceTab, setSourceTab] = useState<'local' | 'hutuo'>('local');
  const { binding, setBinding, unavailable } = useHutuoAccountStatus(sourceTab === 'hutuo');
  const [accountOpen, setAccountOpen] = useState(false);
  const [hutuoQuery, setHutuoQuery] = useState(item.hutuoProductNo ?? '');
  const [hutuoResults, setHutuoResults] = useState<HutuoPoolProductSummary[]>([]);
  const [hutuoDetail, setHutuoDetail] = useState<HutuoPoolProductDetail | null>(null);
  const [hutuoSearchBusy, setHutuoSearchBusy] = useState(false);
  const [busy, setBusy] = useState<'copy' | 'folder' | 'hutuo' | 'start' | null>(null);
  const storageKey = 'menswear:pdd-draft:' + item.id;
  const [stagedId, setStagedId] = useState(() => item.pddDraftStatus === 'IN_PROGRESS' ? readStagedDraft(storageKey) : null);
  const [notice, setNotice] = useState(stagedId ? '草稿和素材已暂存' : '');
  const [error, setError] = useState('');
  const [needsExtension, setNeedsExtension] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const headingId = useId();
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  const single = singleOverride ?? String(computePddDraftPrices(null, Number(group)).singlePriceYuan ?? '');
  const market = marketOverride ?? (Number(single) > 0 ? String(round2(Math.max(Number(single) * 1.5, Number(single) + 1))) : '');
  const prices = [Number(group), Number(single), Number(market)];
  const [groupPriceYuan, singlePriceYuan, marketPriceYuan] = prices;
  const pricesValid = prices.every(Number.isFinite) && marketPriceYuan > singlePriceYuan && singlePriceYuan >= groupPriceYuan && groupPriceYuan > 0;
  const stockValid = Number.isInteger(Number(stock)) && Number(stock) >= 1 && Number(stock) <= 999999;
  const localTotal = pddAssetRoles.reduce((count, role) => count + pack.counts[role], 0);
  const hutuoMapping = hutuoDetail ? mapHutuoPoolToPddForm(hutuoDetail) : null;
  const hutuoStageAssets = hutuoDetail ? buildHutuoPddStageAssets(hutuoDetail).assets : [];
  const remoteMode = sourceTab === 'hutuo';
  const total = remoteMode ? hutuoStageAssets.length : localTotal;
  const hasFallback = Boolean(item.cachedImageFilename || item.imageUrl);

  async function chooseFolder(files: File[]) {
    if (!files.length) return;
    setBusy('folder');
    setError('');
    setNotice('');
    try {
      const parsed = parseLocalAssetFolder(files);
      const sizeText = parsed.sizeTxtEntry ? await readSizeText(parsed.sizeTxtEntry) : undefined;
      const nextPack = sizeText === undefined ? parsed : parseLocalAssetFolder(files, sizeText);
      setFolder(files[0].webkitRelativePath.split('/')[0] || '本地素材包');
      setPack(nextPack);
      setColors(nextPack.colors.length ? [...new Set(nextPack.colors.map(color => color.name))].slice(0, 20) : defaultColors);
      setSizes(nextPack.sizes.length ? [...new Set(nextPack.sizes)] : defaultSizes);
    } catch (cause) {
      if (folderInput.current) folderInput.current.value = '';
      setError(messageFor(cause));
    } finally { setBusy(null); }
  }

  function clearFolder() {
    if (folderInput.current) folderInput.current.value = '';
    setFolder('');
    setPack(parseLocalAssetFolder<File>([]));
    setColors(defaultColors);
    setSizes(defaultSizes);
    setError('');
  }

  async function searchHutuo() {
    const query = hutuoQuery.trim(); if (!query) return;
    setHutuoSearchBusy(true); setError('');
    try {
      const results = await Promise.all([
        api.searchHutuoPoolProducts({ productNo: query, pageSize: 10 }),
        api.searchHutuoPoolProducts({ articleNo: query, pageSize: 10 }),
        api.searchHutuoPoolProducts({ productName: query, pageSize: 10 }),
      ]);
      const unique = new Map<string, HutuoPoolProductSummary>();
      results.forEach(result => result.list.forEach(product => unique.set(product.id, product)));
      setHutuoResults([...unique.values()]);
    } catch (cause) { setError(messageFor(cause)); } finally { setHutuoSearchBusy(false); }
  }

  async function chooseHutuoProduct(product: HutuoPoolProductSummary) {
    setBusy('hutuo'); setError(''); setNotice('正在读取互拓商品详情');
    try {
      const detail = await api.getHutuoPoolProductDetail(product.id);
      const mapped = mapHutuoPoolToPddForm(detail);
      setHutuoDetail(detail); setTitle(mapped.title); setCode(mapped.productCode);
      setGroup(String(mapped.prices.groupPriceYuan ?? ''));
      setSingleOverride(mapped.prices.singlePriceYuan == null ? null : String(mapped.prices.singlePriceYuan));
      setMarketOverride(mapped.prices.marketPriceYuan == null ? null : String(mapped.prices.marketPriceYuan));
      setColors(mapped.colors.slice(0, 20)); setSizes(mapped.sizes.slice(0, 20)); setAttributes(mapped.attributes);
      setNotice('已从互拓产品池填入商品资料与远程素材');
    } catch (cause) { setError(messageFor(cause)); setNotice(''); } finally { setBusy(null); }
  }

  async function optimizeCopy() {
    setBusy('copy');
    setError('');
    setNotice('');
    try {
      const copy = await api.generatePddDraftCopy(item.id);
      setTitle(copy.title);
      setAttributes(copy.attributes);
      setNotice(copy.source === 'deepseek' ? '已应用 DeepSeek 文案建议' : '已应用规则生成的文案建议');
    } catch (cause) { setError(messageFor(cause)); }
    finally { setBusy(null); }
  }

  async function start(event: FormEvent) {
    event.preventDefault();
    if (busy || (!stagedId && (!title.trim() || !pricesValid || !stockValid || (remoteMode && !hutuoDetail)))) return;
    if (remoteMode && hutuoStageAssets.length === 0 && !hasFallback) { setError('所选互拓产品没有可用素材，且工作台没有主图'); return; }
    setBusy('start');
    setError('');
    setNotice('');
    setNeedsExtension(false);
    let draftId = stagedId;
    let uploaded = Boolean(stagedId);
    let stagedMessage = '';
    try {
      if (draftId) {
        const saved = await api.pddDraft(draftId);
        if (saved.status !== 'IN_PROGRESS' || saved.itemId !== item.id) {
          setStagedId(null);
          writeStagedDraft(storageKey, null);
          onStarted?.();
          uploaded = false;
          draftId = null;
          throw new Error('暂存草稿已结束，请重新创建');
        }
      }
      if (!draftId) {
        if (total > 80) throw new Error('单个草稿最多 80 个素材，请调整文件夹后重新选择');
        const uploads = remoteMode ? [] : pddAssetRoles.flatMap(role => pack[role].map((file, sortOrder) => ({
          role, file, sortOrder, mimeType: mimeType(file), label: role === 'sku' ? pack.colors[sortOrder].name : '',
        })));
        const invalid = uploads.find(({ file, mimeType }) => !mimeType || file.size <= 0 || file.size > sizeLimit);
        if (invalid) throw new Error('素材需为 12 MB 以内的 JPEG、PNG 或 WebP 图片：' + invalid.file.name);
        const draft = await api.createPddDraft({ itemId: item.id, title, productCode: code, groupPriceYuan, singlePriceYuan,
          marketPriceYuan, stock: Number(stock), colors: colors.map(name => ({ name })), sizes, attributes, autoSaveDraft });
        draftId = draft.id;
        if (remoteMode) {
          setNotice('正在从互拓拉取并暂存素材 ' + hutuoStageAssets.length + ' 张…');
          const staged = await api.stagePddDraftAssetsFromUrls(draft.id, hutuoStageAssets);
          const hasCarousel = staged.assets.some(asset => asset.role === 'carousel');
          if (!hasCarousel && !draft.fallbackImageUrl && !hasFallback) throw new Error('互拓素材未能暂存主图，草稿已标记失败');
          stagedMessage = '已暂存 ' + staged.uploadedCount + ' / ' + hutuoStageAssets.length + ' 张互拓素材' + (staged.failed.length ? '，' + staged.failed.length + ' 张下载失败' : '');
          setNotice(stagedMessage);
        } else {
          for (const [index, { file, ...asset }] of uploads.entries()) {
            setNotice('正在上传素材 ' + (index + 1) + ' / ' + total);
            await api.uploadPddDraftAsset(draft.id, { ...asset, filename: file.name, base64: await readImage(file) });
          }
        }
        uploaded = true;
        setStagedId(draftId);
        writeStagedDraft(storageKey, draftId);
        onStarted?.();
      }
      setNotice((stagedMessage ? stagedMessage + '；' : '') + '正在连接扩展');
      const result = await startPddDraftFill(draftId);
      if (result.mode === 'extension') {
        writeStagedDraft(storageKey, null);
        onStarted?.();
        onClose();
        return;
      }
      setNeedsExtension(true);
      setNotice('草稿已暂存，请安装或升级到 v0.7.0 扩展后自动铺货');
    } catch (cause) {
      let message = messageFor(cause);
      if (draftId && !uploaded) {
        try { await api.completePddDraft(draftId, { status: 'FAILED', error: message.slice(0, 1500) }); }
        catch { message += '。草稿状态未能更新'; }
        onStarted?.();
      } else if (uploaded) {
        message = '草稿已暂存，扩展未确认启动：' + message;
      }
      setNotice('');
      setError(message);
    } finally { setBusy(null); }
  }

  const counts = pack.counts;
  return <><dialog ref={dialog} className="pdd-draft-dialog" aria-labelledby={headingId}
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <form onSubmit={start} className="pdd-draft-form">
      <header className="pdd-draft-header">
        <h2 id={headingId}>拼多多商品草稿</h2>
        <button type="button" className="icon-button" disabled={Boolean(busy)} onClick={onClose} aria-label="关闭"><X size={20} /></button>
      </header>
      <div className="pdd-draft-content">
        {!stagedId && <fieldset disabled={Boolean(busy)}>
          <div className="pdd-title-row">
            <label htmlFor={headingId + '-title'}>商品标题 <small>{countPddTitleUnits(title) / 2} / 30 汉字</small></label>
            <button className="button secondary" type="button" onClick={() => void optimizeCopy()}><Sparkles size={15} />{busy === 'copy' ? '正在优化' : 'DeepSeek 优化标题与属性'}</button>
          </div>
          <input id={headingId + '-title'} className="input" value={title} onChange={event => setTitle(trimPddTitle(event.target.value))} required />
          <div className="pdd-draft-grid">
            <label>*拼单价（元）<input className="input" type="number" min="0.01" step="0.01" placeholder="请输入拼单价" value={group} onChange={event => setGroup(event.target.value)} required /></label>
            <label>*单买价（元）<input className="input" type="number" min="0.01" step="0.01" value={single} onChange={event => setSingleOverride(event.target.value || null)} required /></label>
            <label>*商品参考价（元）<input className="input" type="number" min="0.01" step="0.01" value={market} onChange={event => setMarketOverride(event.target.value || null)} required /></label>
            <label>*库存<input className="input" type="number" min="1" max="999999" step="1" value={stock} onChange={event => setStock(event.target.value)} required /></label>
            <label>商品货号<input className="input" maxLength={120} value={code} onChange={event => setCode(event.target.value)} /></label>
          </div>
          <div className="pdd-source-tabs" role="tablist" aria-label="商品资料来源">
            <button type="button" role="tab" aria-selected={sourceTab === 'local'} className={sourceTab === 'local' ? 'selected' : ''} onClick={() => setSourceTab('local')}>本地素材包 / 商品主图</button>
            <button type="button" role="tab" aria-selected={sourceTab === 'hutuo'} className={sourceTab === 'hutuo' ? 'selected' : ''} onClick={() => setSourceTab('hutuo')}>从互拓产品池导入</button>
          </div>
          {sourceTab === 'local' && <section className="pdd-assets">
            <div className="pdd-title-row">
              <strong>本地素材包</strong>
              <div className="pdd-actions">
                <input ref={folderInput} type="file" {...sizeOption} multiple hidden onChange={event => void chooseFolder(Array.from(event.target.files ?? []))} />
                <button className="button secondary" type="button" onClick={() => folderInput.current?.click()}><FolderOpen size={16} />选择文件夹</button>
                {folder && <button className="button ghost" type="button" onClick={clearFolder}>清空</button>}
              </div>
            </div>
            <div className="muted">{busy === 'folder' ? '正在读取素材' : folder || (hasFallback ? '使用工作台商品主图' : '暂无商品主图')}</div>
            {folder && <div className="pdd-tag-list">
              {['方图 ' + counts.carousel + ' 张', '长图 ' + counts.longImg + ' 张', '白底图 ' + counts.whiteBg + ' 张',
                'SKU ' + counts.sku + ' 色', '详情图 ' + counts.detail + ' 张', '尺码 ' + counts.sizes + ' 档',
                '洗水唛 ' + counts.packLabel + ' 张'].map(text => <span className="chip" key={text}>{text}</span>)}
            </div>}
          </section>}
          {sourceTab === 'hutuo' && <section className="pdd-assets hutuo-pool-panel">
            <HutuoAccountStatus binding={binding} unavailable={unavailable} disabled={Boolean(busy) || hutuoSearchBusy} onOpen={() => setAccountOpen(true)} />
            <div className="pdd-title-row"><strong>互拓产品池</strong><div className="pdd-actions"><input className="input hutuo-pool-search" value={hutuoQuery} onChange={event => setHutuoQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void searchHutuo(); } }} placeholder="款式编码、货号或款式名" /><button className="button secondary" type="button" disabled={hutuoSearchBusy || !hutuoQuery.trim()} onClick={() => void searchHutuo()}><Search size={15} />{hutuoSearchBusy ? '搜索中…' : '搜索互拓产品池'}</button></div></div>
            {hutuoResults.length > 0 && <div className="hutuo-pool-results">{hutuoResults.map(product => <div className="hutuo-pool-result" key={product.id}>{product.mainPic && <img src={product.mainPic} alt="" loading="lazy" />}<div><b>{product.productNo || product.articleNo}</b><div>{product.productName}</div><small>{product.productTypeName} · 成本 ¥{product.talkCost ?? product.payment ?? '—'} · {product.publicPic ? '有公版图' : '无公版图'}</small></div><button className="button secondary" type="button" disabled={busy === 'hutuo'} onClick={() => void chooseHutuoProduct(product)}>{busy === 'hutuo' ? '读取中…' : '选用此款'}</button></div>)}</div>}
            {hutuoDetail && hutuoMapping && <div className="hutuo-pool-selected"><div className="pdd-title-row"><strong>已选：{hutuoDetail.productNo} · {hutuoDetail.productName}</strong><span className="badge">{hutuoDetail.publicPic ? '公版图已关联' : '暂无公版图'}</span></div><div className="pdd-tag-list">{['方图 ' + hutuoMapping.counts.carousel + ' 张', '长图 ' + hutuoMapping.counts.longImg + ' 张', '白底图 ' + hutuoMapping.counts.whiteBg + ' 张', 'SKU ' + hutuoMapping.counts.sku + ' 色', '详情图 ' + hutuoMapping.counts.detail + ' 张', '尺码图/洗水唛 ' + hutuoMapping.counts.packLabel + ' 张', ...(hutuoMapping.counts.fallback ? ['主图兜底 ' + hutuoMapping.counts.fallback + ' 张'] : [])].map(text => <span className="chip" key={text}>{text}</span>)}</div><div className="hutuo-image-preview">{hutuoStageAssets.slice(0, 10).map(asset => <img key={asset.role + asset.url} src={asset.url} alt={asset.label || asset.role} loading="lazy" />)}</div></div>}
            {hutuoResults.length === 0 && !hutuoSearchBusy && <p className="muted">输入款式编码、货号或款式名后搜索</p>}
          </section>}
          <div className="pdd-specs">
            <TagsField label="颜色" values={colors} onChange={setColors} maxLength={80} />
            <TagsField label="尺码" values={sizes} onChange={setSizes} maxLength={20} />
          </div>
          <details className="pdd-attributes">
            <summary>商品属性建议</summary>
            <div className="pdd-draft-grid">
              {Object.keys(defaultAttributes).map(key => <label key={key}>{key}<input className="input" maxLength={80}
                value={attributes[key] ?? ''} onChange={event => setAttributes({ ...attributes, [key]: event.target.value })} /></label>)}
            </div>
          </details>
          <label className="pdd-auto-save"><input type="checkbox" checked={autoSaveDraft} onChange={event => setAutoSaveDraft(event.target.checked)} />自动点击保存草稿</label>
        </fieldset>}
        <div className="pdd-safety"><AlertTriangle size={17} /><strong>仅自动填表并保存草稿，绝不会点击提交并上架</strong></div>
        {notice && <div role="status" className="pdd-draft-notice">{notice}</div>}
        {error && <div role="alert" className="error">{error}</div>}
      </div>
      <footer className="pdd-draft-footer">
        {!stagedId && <span className={pricesValid ? 'muted' : 'pdd-price-invalid'}>{group.trim() ? '参考价 > 单买价 ≥ 拼单价 > 0' : '请填写拼单价'}</span>}
        <div className="pdd-actions">
          {needsExtension && onOpenExtensionGuide && <button className="button secondary" type="button" onClick={() => { onClose(); onOpenExtensionGuide(); }}>打开扩展安装指南</button>}
          <button className="button primary" type="submit" disabled={Boolean(busy) || (!stagedId && (!title.trim() || !pricesValid || !stockValid || (remoteMode && !hutuoDetail)))}>
            <Package size={16} />{busy === 'start' ? '处理中…' : stagedId ? '重试启动扩展' : '开始自动铺拼多多草稿'}
          </button>
        </div>
      </footer>
    </form>
  </dialog>
  {accountOpen && <HutuoAccountModal initialBinding={binding ?? undefined} onClose={changed => {
    setAccountOpen(false);
    if (!changed) return;
    setBinding(changed);
    setHutuoResults([]);
    setHutuoDetail(null);
    setNotice('');
    setError('');
    if (changed.enabled && (changed.bound || changed.usingSharedFallback)) void searchHutuo();
  }} />}</>;
}
