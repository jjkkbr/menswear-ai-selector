import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { api, type AuthUser, type DecisionMemory, type SelectionItem } from '../api/client';
import PddDraftModal from '../components/PddDraftModal';
import HutuoDraftModal from '../components/HutuoDraftModal';
import { HutuoDraftBadge, HutuoDraftButton, PddDraftButton, PddDraftBadge } from '../components/PddDraftStatus';

type Props = { refreshKey: number; currentUser?: AuthUser; onOpenExtensionGuide?: () => void };

export default function ApprovedQueuePage({ refreshKey, currentUser, onOpenExtensionGuide }: Props) {
  const [items, setItems] = useState<SelectionItem[]>([]);
  const [memory, setMemory] = useState<DecisionMemory | null>(null);
  const [error, setError] = useState('');
  const [draftItem, setDraftItem] = useState<SelectionItem | null>(null);
  const [hutuoItem, setHutuoItem] = useState<SelectionItem | null>(null);

  const load = async () => {
    try {
      const [data, stats] = await Promise.all([api.items({ status: 'APPROVED', sort: 'newest', pageSize: 100 }), api.memory()]);
      setItems(data.items);
      setMemory(stats);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };
  useEffect(() => { void load(); }, [refreshKey]);

  async function removeFromQueue(itemId: string) {
    try {
      await api.decide(itemId, { action: 'WATCHLIST', reasonTags: [] });
      setItems(current => current.filter(item => item.id !== itemId));
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  }

  return <>
    <div className="page-head">
      <div><h1>已采纳 · 待上品队列</h1></div>
      <div className="row">
        <a className="button secondary" href="/api/items/export?format=csv&status=APPROVED">导出待上品 CSV</a>
        <a className="button primary" href="/api/items/export?format=json&status=APPROVED">导出 JSON</a>
      </div>
    </div>
    {error && <p className="error">{error}</p>}
    <div className="table-wrap">
      <table>
        <thead><tr><th>商品 / 编号</th><th>来源与货源</th><th>定价</th><th>投流空间</th><th>AI 上品要点 / 避坑</th><th>操作</th></tr></thead>
        <tbody>{items.map(item => <tr key={item.id}>
          <td><b>{item.title}</b><div className="muted">{item.canonicalId}</div><PddDraftBadge item={item} /> <HutuoDraftBadge item={item} /></td>
          <td><a href={item.productUrl} target="_blank" rel="noreferrer">原商品 <ExternalLink size={12} /></a><br />
            {item.supplyUrl1688 && <a href={item.supplyUrl1688} target="_blank" rel="noreferrer">1688货源</a>}</td>
          <td>供货 ¥{item.supplyPriceYuan ?? '—'}<br />目标 ¥{item.targetPddPriceYuan ?? item.pricing.suggestedPddPriceYuan ?? '—'}</td>
          <td>净利 ¥{item.pricing.netProfitBeforeAdsYuan ?? '—'}<br />ROI {item.pricing.breakEvenRoi ?? '—'} · CPA ¥{item.pricing.maxCpaYuan ?? '—'}</td>
          <td>{item.aiReport?.pddListingAngles.join('、') || '—'}<div className="muted">避坑：{item.aiReport?.painPoints.join('、') || '—'}</div></td>
          <td><div className="pdd-actions">
            <PddDraftButton onClick={() => setDraftItem(item)} />
            <HutuoDraftButton onClick={() => setHutuoItem(item)} />
            <button className="button secondary" onClick={() => void removeFromQueue(item.id)}>移出待上品</button>
          </div></td>
        </tr>)}</tbody>
      </table>
      {items.length === 0 && !error && <p className="loading">暂无已采纳待上品商品</p>}
    </div>
    <p className="muted">{currentUser?.role === 'ADMIN' ? '团队' : '个人'}偏好记忆：累计采纳 {memory?.approvedCount ?? 0} · 驳回 {memory?.rejectedCount ?? 0}。上品卖点与避坑建议由已完成的 AI 评估生成。</p>
    {draftItem && <PddDraftModal item={draftItem} open onClose={() => setDraftItem(null)}
      onStarted={() => void load()} onOpenExtensionGuide={onOpenExtensionGuide} />}
    {hutuoItem && <HutuoDraftModal item={hutuoItem} open onClose={() => setHutuoItem(null)} onPushed={() => void load()} />}
  </>;
}
