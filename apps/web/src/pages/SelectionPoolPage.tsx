import PddDraftModal from '../components/PddDraftModal';
import HutuoDraftModal from '../components/HutuoDraftModal';
import { HutuoDraftBadge, HutuoDraftButton, PddDraftBadge, PddDraftButton } from '../components/PddDraftStatus';
import { useEffect, useState } from 'react';
import { api, exportItemsUrl } from '../api/client';
import type { AuthUser, ItemQuery, SelectionItem } from '../api/client';
import { build1688ImageSearchPageUrl, build1688SearchUrl } from '../utils/sourcingLinks';
import { start1688ImageSearch } from '../api/extension-bridge';
import { formatPlatform, formatStatus, formatTier } from '../utils/labels';
import AddItemModal from '../components/AddItemModal';
import ItemDetailDrawer from '../components/ItemDetailDrawer';
import RejectReasonModal from '../components/RejectReasonModal';
import {
  Brain,
  Camera,
  Check,
  Download,
  ExternalLink,
  Eye,
  FileUp,
  LayoutGrid,
  List,
  Plus,
  Search,
  Settings2,
} from 'lucide-react';

type SelectionPoolPageProps = {
  currentUser?:AuthUser;
  onOpenAutoSourcing?: () => void;
  refreshKey: number;
  approvedOnly?: boolean;
  onOpenExtensionGuide?: () => void;
  onOpenDeepSeekConfig?: () => void;
  externalSelectedId?: string | null;
  onClearExternalSelected?: () => void;
};

type AddItemTab = 'single' | 'csv' | 'json';

const conflictMessage=(item:SelectionItem)=>{
  const conflict=item.teamApprovedConflict;
  if(!conflict||conflict.count<=0)return null;
  return conflict.operators.length>0
    ? `撞款提醒：团队内已有同事（${conflict.operators.join('、')}）采纳过同款`
    : `撞款提醒：团队内已有 ${conflict.count} 位同事采纳过同款，上架前请核对避免重复铺货`;
};

export default function SelectionPoolPage({
  currentUser,
  onOpenAutoSourcing,
  refreshKey,
  approvedOnly = false,
  onOpenExtensionGuide,
  onOpenDeepSeekConfig,
  externalSelectedId,
  onClearExternalSelected,
}: SelectionPoolPageProps) {
  const [query, setQuery] = useState<ItemQuery>({
    sort: 'score',
    page: 1,
    pageSize: 24,
  });
  const [data, setData] = useState<Awaited<ReturnType<typeof api.items>> | null>(null);
  const [operators,setOperators]=useState<AuthUser[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState(false);
  const [initialTab, setInitialTab] = useState<AddItemTab>('single');
  const [draftItem, setDraftItem] = useState<SelectionItem | null>(null);
  const [hutuoItem, setHutuoItem] = useState<SelectionItem | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<'cards' | 'table'>('cards');
  const [rejectId, setRejectId] = useState<string | null>(null);
  const [selectedIds,setSelectedIds]=useState<string[]>([]);
  const [batchBusy,setBatchBusy]=useState(false);
  const [batchMessage,setBatchMessage]=useState('');
  const [batchRejectOpen,setBatchRejectOpen]=useState(false);
  const [imageSearchNotice,setImageSearchNotice]=useState('');
  const [imageSearchFallback,setImageSearchFallback]=useState(false);
  const [imageSearchTitle,setImageSearchTitle]=useState('');

  const load = async () => {
    setBusy(true);
    setError('');
    try {
      setData(await api.items({ ...query, status: approvedOnly ? 'APPROVED' : query.status }));
    } catch (e) {
      setError(e instanceof Error ? e.message : '候选加载失败');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => { if (externalSelectedId) setSelected(externalSelectedId); }, [externalSelectedId]);

  useEffect(()=>{if(currentUser?.role!=='ADMIN'){setOperators([]);setQuery(current=>current.ownerUserId?{...current,ownerUserId:undefined,page:1}:current);return}let live=true;void api.users().then(result=>{if(live)setOperators(result.users.filter(user=>user.role==='OPERATOR'))}).catch(cause=>{if(live)setError(cause instanceof Error?cause.message:'运营账号加载失败')});return()=>{live=false}},[currentUser?.role]);

  useEffect(() => {
    void load();
  }, [query, refreshKey, approvedOnly]);

  useEffect(()=>{const validSet=new Set((data?.items??[]).map(item=>item.id));setSelectedIds(prev=>prev.filter(id=>validSet.has(id)));},[data?.items]);
  const toggleSelect=(id:string)=>setSelectedIds(prev=>prev.includes(id)?prev.filter(x=>x!==id):[...prev,id]);
  const toggleSelectAll=()=>setSelectedIds(prev=>cards.length>0&&cards.every(item=>prev.includes(item.id))?prev.filter(id=>!cards.some(item=>item.id===id)):[...new Set([...prev,...cards.map(item=>item.id)])]);
  const runBatchDecision=async(action:'APPROVED'|'WATCHLIST')=>{setBatchBusy(true);try{const res=await api.batchDecide(selectedIds,{action,reasonTags:[]});setBatchMessage(`已批量更新 ${res.updatedCount} 款状态`);setSelectedIds([]);await load();}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBatchBusy(false);}};
  const runBatchEvaluate=async()=>{setBatchBusy(true);try{const res=await api.batchEvaluate(selectedIds,'FLASH');setBatchMessage(`批量快评完成：成功 ${res.succeeded} 款，失败 ${res.failed} 款`);await load();}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBatchBusy(false);}};

  const run1688ImageSearch=async(item:SelectionItem)=>{
    setImageSearchTitle(item.title);
    setImageSearchFallback(false);
    setImageSearchNotice('正在检测浏览器扩展…');
    try{
      const result=await start1688ImageSearch(item);
      setImageSearchFallback(result.mode==='fallback');
      setImageSearchNotice(result.mode==='extension'
        ? '已打开 1688 图搜页，请在扩展面板查看传图状态并选择货源。'
        : result.version
          ? `检测到扩展 v${result.version}，请升级到 v0.6.0 开启自动传图与一键回填。`
          : '未检测到扩展。升级到 v0.6.0 可启用自动传图与一键回填。');
    }catch(cause){setImageSearchFallback(true);setImageSearchNotice(cause instanceof Error?cause.message:'1688 图搜启动失败');}
  };

  const decide = async (id: string, action: 'APPROVED' | 'WATCHLIST') => {
    try {
      await api.decide(id, { action, reasonTags: [] });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '决策失败');
    }
  };

  const exportQuery = { ...query, status: approvedOnly ? 'APPROVED' : query.status };
  const cards = data?.items ?? [];
  const showOnboarding =
    !approvedOnly &&
    !busy &&
    data !== null &&
    data.total === 0 &&
    !query.q &&
    !query.platform &&
    !query.status &&
    !query.tier;

  const imageSearchBanner=imageSearchNotice&&<div className={'image-search-banner '+(imageSearchFallback?'needs-extension':'')} role="status"><span>{imageSearchNotice}</span><div className="image-search-banner-actions">{imageSearchFallback&&<button type="button" className="button secondary" onClick={()=>onOpenExtensionGuide?.()}>插件批量收品 · 升级 v0.6.0</button>}{imageSearchFallback&&<a className="button secondary" href={build1688ImageSearchPageUrl()} target="_blank" rel="noreferrer">手动打开图搜</a>}<a className="button secondary" href={build1688SearchUrl(imageSearchTitle)} target="_blank" rel="noreferrer">标题搜 1688</a><button type="button" className="icon-button" aria-label="关闭提示" onClick={()=>setImageSearchNotice('')}>×</button></div></div>;

  return (
    <>
      <div className="page-head">
        <div>
          <span className="eyebrow">男装商品情报 · Phase 1</span>
          <h1>{approvedOnly ? '已采纳 · 待上品队列' : '每日 AI 选品池'}</h1>
          <p className="muted">
            持续筛选秋冬、休闲与商务男装候选，人工复核后交接后续上品流程。
          </p>
        </div>
        <div className="row page-header-actions">{!approvedOnly&&<button className="button primary" onClick={onOpenAutoSourcing}>AI 自动找品</button>}
          {approvedOnly ? (
            <>
              <a
                className="button secondary"
                href={exportItemsUrl({ ...exportQuery, format: 'csv' })}
              >
                导出待上品 CSV
              </a>
              <a
                className="button secondary"
                href={exportItemsUrl({ ...exportQuery, format: 'json' })}
              >
                导出 JSON
              </a>
            </>
          ) : (
            <>
              <button
                className="button secondary"
                onClick={() => onOpenExtensionGuide?.()}
              >
                插件批量收品
              </button>
              <button
                className="button secondary"
                onClick={() => {
                  setInitialTab('csv');
                  setModal(true);
                }}
              >
                <FileUp size={16} />
                批量导入 CSV/JSON
              </button>
              <button
                className="button primary"
                onClick={() => {
                  setInitialTab('single');
                  setModal(true);
                }}
              >
                <Plus size={16} />
                单品录入
              </button>
            </>
          )}
          <a
            className="button secondary"
            href={exportItemsUrl({ ...exportQuery, format: 'csv' })}
          >
            <Download size={16} />
            导出 CSV
          </a>
        </div>
      </div>

      {!selected&&imageSearchBanner}

      {!approvedOnly && (
        <div className="kpi-strip">
          {[
            ['总候选', data?.summaryCounts.total ?? '—', 'total'],
            ['AI 推荐', data?.summaryCounts.GO ?? '—', 'GO'],
            ['待上品', data?.summaryCounts.APPROVED ?? '—', 'APPROVED'],
            ['缺供货价', data?.summaryCounts.NEEDS_DATA ?? '—', 'NEEDS_DATA'],
            ['已驳回', data?.summaryCounts.REJECTED ?? '—', 'REJECTED'],
          ].map(([label, value, key]) => (
            <button
              key={key}
              className="kpi"
              onClick={() =>
                setQuery((current) => ({
                  ...current,
                  status: key === 'APPROVED' || key === 'REJECTED' ? key : undefined,
                  tier: key === 'GO' || key === 'NEEDS_DATA' ? key : undefined,
                }))
              }
            >
              <span>{label}</span>
              <b>{value}</b>
            </button>
          ))}
        </div>
      )}

      <div className="toolbar">
        <div className="search">
          <Search size={17} />
          <input
            value={query.q ?? ''}
            placeholder="搜索标题、店铺或品类"
            onChange={(e) => setQuery((current) => ({ ...current, q: e.target.value, page: 1 }))}
          />
        </div>
        {currentUser?.role==='ADMIN'&&<select className="input" aria-label="按运营筛选" value={query.ownerUserId??''} onChange={event=>setQuery(current=>({...current,ownerUserId:event.target.value||undefined,page:1}))}><option value="">全部运营</option>{operators.map(operator=><option key={operator.id} value={operator.id}>{operator.displayName}</option>)}</select>}
        <select
          className="input"
          value={query.platform ?? ''}
          onChange={(e) =>
            setQuery((current) => ({ ...current, platform: e.target.value || undefined }))
          }
        >
          <option value="">全部平台</option>
          <option value="taobao">淘宝</option>
          <option value="pdd">拼多多</option>
          <option value="douyin">抖音</option>
        </select>
        <select
          className="input"
          value={query.status ?? (approvedOnly ? 'APPROVED' : '')}
          onChange={(e) =>
            setQuery((current) => ({ ...current, status: e.target.value || undefined }))
          }
        >
          <option value="">全部状态</option>
          {['NEW', 'SCORED', 'APPROVED', 'WATCHLIST', 'REJECTED'].map((status) => (
            <option key={status} value={status}>{formatStatus(status)}</option>
          ))}
        </select>
        <select
          className="input"
          value={query.tier ?? ''}
          onChange={(e) =>
            setQuery((current) => ({ ...current, tier: e.target.value || undefined }))
          }
        >
          <option value="">全部推荐层级</option>
          {['GO', 'WATCH', 'NEEDS_DATA', 'NO_GO'].map((tier) => (
            <option key={tier} value={tier}>{formatTier(tier)}</option>
          ))}
        </select>
        <select
          className="input"
          value={query.sort}
          onChange={(e) => setQuery((current) => ({ ...current, sort: e.target.value }))}
        >
          <option value="score">综合分</option>
          <option value="sales">销量</option>
          <option value="roi">盈亏平衡 ROI</option>
          <option value="newest">最新</option>
        </select>
        <div className="view-toggle">
          <button
            className={view === 'cards' ? 'active' : ''}
            onClick={() => setView('cards')}
          >
            <LayoutGrid size={17} />
          </button>
          <button
            className={view === 'table' ? 'active' : ''}
            onClick={() => setView('table')}
          >
            <List size={17} />
          </button>
        </div>
      </div>

      {error && (
        <div className="error-banner">
          {error}
          <button className="button secondary" onClick={() => void load()}>
            重试
          </button>
        </div>
      )}

      {showOnboarding && (
        <section className="onboarding">
          <h2>快速开始：把商品收进 AI 选品池</h2>
          <div className="onboarding-grid">
            <div className="onboarding-card">
              <b>1. 浏览器插件批量抓取淘宝 / 天猫 / 1688</b>
              <p>安装插件后，在淘宝/天猫搜索页、店铺页或 1688 详情页一键扫描并批量入池。</p>
              <button
                className="button secondary"
                onClick={() => onOpenExtensionGuide?.()}
              >
                查看插件安装与抓品教程
              </button>
            </div>
            <div className="onboarding-card">
              <b>2. 表格 / JSON 批量导入或单品录入</b>
              <p>支持下载 CSV 标准模板批量导入商品，或手动录入单品测试定价公式与选品。</p>
              <div className="row">
                <button
                  className="button primary"
                  onClick={() => {
                    setInitialTab('csv');
                    setModal(true);
                  }}
                >
                  批量导入 CSV/JSON
                </button>
                <button
                  className="button secondary"
                  onClick={() => {
                    setInitialTab('single');
                    setModal(true);
                  }}
                >
                  + 录入第一个商品
                </button>
              </div>
            </div>
            <div className="onboarding-card">
              <b>3. 配置 DeepSeek-V4.1 多模态选品大脑</b>
              <p>接入 API Key 或本机密钥文件，立即启用商品看图理解与多维选品评分。</p>
              <button
                className="button secondary"
                onClick={() => onOpenDeepSeekConfig?.()}
              >
                <Settings2 size={15} />
                配置 / 测试 DeepSeek
              </button>
            </div>
          </div>
        </section>
      )}

      {!approvedOnly&&cards.length>0&&<div className="batch-bar"><div className="batch-select-group"><label><input type="checkbox" checked={cards.length>0&&cards.every(item=>selectedIds.includes(item.id))} onChange={toggleSelectAll}/> 全选本页</label><span>已选 {selectedIds.length} / {cards.length} 款</span>{selectedIds.length>0&&<button className="button ghost" onClick={()=>setSelectedIds([])}>清空</button>}</div><div className="batch-actions"><button className="button primary" disabled={!selectedIds.length||batchBusy} onClick={()=>void runBatchEvaluate()}>{batchBusy?'批量快评中...':'批量 AI 快评 (' + selectedIds.length + ')'}</button><button className="button secondary" disabled={!selectedIds.length||batchBusy} onClick={()=>void runBatchDecision('APPROVED')}>批量采纳</button><button className="button secondary" disabled={!selectedIds.length||batchBusy} onClick={()=>void runBatchDecision('WATCHLIST')}>批量观察</button><button className="button danger" disabled={!selectedIds.length||batchBusy} onClick={()=>setBatchRejectOpen(true)}>批量驳回</button></div>{batchMessage&&<p className="success">{batchMessage}</p>}</div>}
      {busy && !data ? (
        <div className="loading">正在加载选品数据…</div>
      ) : cards.length === 0 ? (
        showOnboarding ? null : (
          <div className="panel loading">
            {approvedOnly ? '暂无已采纳待上品商品' : '当前筛选条件下暂无匹配商品'}
          </div>
        )
      ) : view === 'table' ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {!approvedOnly&&<th>选择</th>}
                <th>商品</th>
                <th>货源 / 建议价</th>
                <th>盈亏空间</th>
                <th>AI / L1</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {cards.map((item) => (
                <tr key={item.id}>
                  {!approvedOnly&&<td><input type="checkbox" checked={selectedIds.includes(item.id)} onChange={()=>toggleSelect(item.id)} aria-label="select item"/></td>}
                  <td>
                    <b>{item.title}</b>
                    <PddDraftBadge item={item} /> <HutuoDraftBadge item={item} />
                    {currentUser?.role==='ADMIN'&&<div className="owner-label">归属：{item.ownerName||'未知运营'}</div>}
                    {conflictMessage(item)&&<div className="conflict-banner">{conflictMessage(item)}</div>}
                    <div className="muted">
                      {item.canonicalId} · {formatPlatform(item.platform)} · {item.shopName}
                    </div>
                    <a href={item.productUrl} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                      原商品 <ExternalLink size={12} />
                    </a>
                  </td>
                  <td>
                    {item.supplyPriceYuan ?? '—'} → {item.pricing.suggestedPddPriceYuan ?? '—'} 元
                    {item.supplyUrl1688 && (
                      <div>
                        <a href={item.supplyUrl1688} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                          1688 链接
                        </a>
                      </div>
                    )}
                  </td>
                  <td>
                    ROI {item.pricing.breakEvenRoi ?? '—'} · Max CPA ¥
                    {item.pricing.maxCpaYuan ?? '—'}
                  </td>
                  <td>
                    {item.overallScore} 分{' '}
                    
        <span className={'badge tier-' + item.recommendationTier}>
                      {formatTier(item.recommendationTier)}
                    </span>
                    <div>{item.l1Result.warnings.slice(0, 1).join('')}</div>
                  </td>
                  <td>
                    <div className="table-image-search-actions">
                      {item.status === 'APPROVED' && <PddDraftButton onClick={() => setDraftItem(item)} />}
                      {item.status === 'APPROVED' && <HutuoDraftButton onClick={() => setHutuoItem(item)} />}
                      <button className="button secondary image-search-button" onClick={()=>void run1688ImageSearch(item)}><Camera size={14}/>1688 以图搜同款</button>
                      <a className="link-text-btn" href={build1688SearchUrl(item.title)} target="_blank" rel="noreferrer">标题搜 1688</a>
                      <button className="button secondary" onClick={() => setSelected(item.id)}>详情</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="item-grid">
          {cards.map((item) => (
            <ItemCard
              key={item.id}
              item={item}
              onOpenPddDraft={() => setDraftItem(item)}
              onOpenHutuoDraft={() => setHutuoItem(item)}
              checked={selectedIds.includes(item.id)}
              onToggleSelect={()=>toggleSelect(item.id)}
              onDetail={() => setSelected(item.id)}
              onImageSearch={()=>void run1688ImageSearch(item)}
              onDecide={(action) => void decide(item.id, action)}
              onReject={() => setRejectId(item.id)}
              showOwner={currentUser?.role==='ADMIN'}
              onEval={() =>
                void api
                  .evaluate(item.id, 'FLASH')
                  .then(load)
                  .catch((e) => setError(String(e)))
              }
            />
          ))}
        </div>
      )}

      {data && data.total > 0 && (
        <div className="pagination">
          <span>
            共 {data.total} 条 · 第 {data.page} 页
          </span>
          <button
            className="button secondary"
            disabled={data.page <= 1}
            onClick={() =>
              setQuery((current) => ({ ...current, page: (current.page ?? 1) - 1 }))
            }
          >
            上一页
          </button>
          <button
            className="button secondary"
            disabled={data.page * data.pageSize >= data.total}
            onClick={() =>
              setQuery((current) => ({ ...current, page: (current.page ?? 1) + 1 }))
            }
          >
            下一页
          </button>
        </div>
      )}

      {modal && (
        <AddItemModal
          initialTab={initialTab}
          onClose={() => setModal(false)}
          onSaved={() => void load()}
        />
      )}
      {selected && (
        <ItemDetailDrawer
          id={selected}
          onClose={() => { setSelected(null); onClearExternalSelected?.(); }}
          onChanged={() => void load()}
          onImageSearch={item=>void run1688ImageSearch(item)}
          imageSearchBanner={imageSearchBanner}
          onOpenExtensionGuide={onOpenExtensionGuide}
        />
      )}
      {draftItem && <PddDraftModal item={draftItem} open onClose={() => setDraftItem(null)}
        onStarted={() => void load()} onOpenExtensionGuide={onOpenExtensionGuide} />}
      {hutuoItem && <HutuoDraftModal item={hutuoItem} open onClose={() => setHutuoItem(null)} onPushed={() => void load()} />}
      {batchRejectOpen&&<RejectReasonModal itemIds={selectedIds} onClose={()=>setBatchRejectOpen(false)} onSaved={()=>{setBatchRejectOpen(false);setSelectedIds([]);void load();}}/>}
      {rejectId && (
        <RejectReasonModal
          itemId={rejectId}
          onClose={() => setRejectId(null)}
          onSaved={() => {
            setRejectId(null);
            void load();
          }}
        />
      )}
    </>
  );
}

function ItemCard({
  item,
  onDetail,
  onImageSearch,
  onOpenPddDraft,
  onOpenHutuoDraft,
  showOwner=false,
  checked,
  onToggleSelect,
  onDecide,
  onReject,
  onEval,
}: {
  item: SelectionItem;
  showOwner?:boolean;
  onDetail: () => void;
  onImageSearch:()=>void;
  onOpenPddDraft: () => void;
  onOpenHutuoDraft: () => void;
  checked?:boolean;
  onToggleSelect?:()=>void;
  onDecide: (action: 'APPROVED' | 'WATCHLIST') => void;
  onReject: () => void;
  onEval: () => void;
}) {
  const image = item.cachedImageFilename
    ? '/api/images/' + item.cachedImageFilename
    : item.imageUrl;
  const conflict=conflictMessage(item);

  return (
    <article className={`item-card ${checked?'selected-card':''}`}>
      <div className="card-image" onClick={onDetail} title="点击查看商品详情与 AI 报告">
        {onToggleSelect&&<label className="card-select-check" onClick={e=>e.stopPropagation()}><input type="checkbox" checked={Boolean(checked)} onChange={onToggleSelect} aria-label="选中商品"/></label>}
        {image ? (
          <img src={image} alt="" loading="lazy" />
        ) : (
          <div className="image-placeholder">暂无主图</div>
        )}
        <span className={'badge tier-' + item.recommendationTier}>
          {formatTier(item.recommendationTier)}
        </span>
      </div>
      <div className="card-body">
        <div className="card-meta">
          <span className="badge">{formatPlatform(item.platform)}</span>
          <span className="muted">{item.canonicalId}</span>
          <b>
            {item.overallScore}
            <small>分</small>
          </b>
        </div>
        <h3 onClick={onDetail}>{item.title}</h3>
        {showOwner&&<div className="owner-label">归属：{item.ownerName||'未知运营'}</div>}
        {conflict&&<div className="conflict-banner">{conflict}</div>}
        <p className="muted">
          {item.shopName} · {item.category}
        </p>
        <div className="price-line">
          <span>淘宝 ¥{item.sourcePriceYuan ?? '—'}</span>
          {item.supplyPriceYuan != null ? (
            <b>
              供货 ¥{item.supplyPriceYuan} → 建议 ¥{item.pricing.suggestedPddPriceYuan ?? '—'}
            </b>
          ) : (
            <span className="muted">上架定价：待填供货价</span>
          )}
        </div>
        <div className="metric-line">
          <span>ROI {item.pricing.breakEvenRoi ?? '—'}</span>
          <span>Max CPA ¥{item.pricing.maxCpaYuan ?? '—'}</span>
          <span>销量 {item.totalSales}</span>
        </div>
        <div className="link-line">
          <a href={item.productUrl} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
            打开淘宝原商品 <ExternalLink size={13} />
          </a>
          {item.supplyUrl1688 && (
            <a href={item.supplyUrl1688} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
              1688货源 <ExternalLink size={13} />
            </a>
          )}
          <button type="button" className="button secondary image-search-button" onClick={event=>{event.stopPropagation();onImageSearch()}}><Camera size={14}/>1688 以图搜同款</button>
          <a href={build1688SearchUrl(item.title)} target="_blank" rel="noreferrer" onClick={e=>e.stopPropagation()}>标题搜 1688 <ExternalLink size={13}/></a>
          <button type="button" className="link-text-btn" onClick={onDetail}>查看详情</button>
        </div>
        {item.l1Result.warnings.slice(0, 2).map((warning) => (
          <div className="risk-text" key={warning}>
            {warning}
          </div>
        ))}
        {item.aiReport && (
          <div className="muted line-clamp">{item.aiReport.pddListingAngles.join(' · ')}</div>
        )}
        <div className="pdd-actions">
          <PddDraftBadge item={item} /> <HutuoDraftBadge item={item} />
          {item.status === 'APPROVED' && <PddDraftButton onClick={onOpenPddDraft} />}
          {item.status === 'APPROVED' && <HutuoDraftButton onClick={onOpenHutuoDraft} />}
        </div>
        <div className="quick-actions">
          <button title="采纳" onClick={() => onDecide('APPROVED')}>
            <Check size={15} />
          </button>
          <button title="观察" onClick={() => onDecide('WATCHLIST')}>
            <Eye size={15} />
          </button>
          <button title="驳回" onClick={onReject}>
            驳回
          </button>
          <button title="快评" onClick={onEval}>
            <Brain size={15} />
            快评
          </button>
          <button onClick={onDetail}>详情</button>
        </div>
      </div>
    </article>
  );
}
