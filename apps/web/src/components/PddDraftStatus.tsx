import { ExternalLink, Package, Send } from 'lucide-react';
import type { SelectionItem } from '../api/client';

export function PddDraftButton({ onClick }: { onClick: () => void }) {
  return <button type="button" className="button primary pdd-start-button" onClick={event => {
    event.stopPropagation();
    onClick();
  }}><Package size={14} />一键铺拼多多草稿</button>;
}

export function PddDraftBadge({ item }: { item: SelectionItem }) {
  const status = item.pddDraftStatus;
  if (status === 'SAVED_DRAFT') {
    if (item.pddDraftUrl) {
      return <a className="pdd-status saved" href={item.pddDraftUrl} target="_blank" rel="noreferrer"
        onClick={event => event.stopPropagation()}>已存拼多多草稿 <ExternalLink size={12} /></a>;
    }
    return <span className="pdd-status saved">已存拼多多草稿</span>;
  }
  if (status === 'IN_PROGRESS') return <span className="pdd-status pending">草稿进行中</span>;
  if (status === 'FAILED') return <span className="pdd-status failed">草稿异常</span>;
  return null;
}


export function HutuoDraftButton({ onClick }: { onClick: () => void }) {
  return <button type="button" className="button secondary hutuo-start-button" onClick={event => {
    event.stopPropagation();
    onClick();
  }}><Send size={14} />推送互拓 ERP</button>;
}

export function HutuoDraftBadge({ item }: { item: SelectionItem }) {
  if (item.hutuoProductId) return <span className="hutuo-draft-badge">{item.hutuoProductId === 'SUBMITTED' ? '互拓产品池（待审核）' : '互拓产品池 #' + item.hutuoProductId}</span>;
  if (item.hutuoDraftId) return <span className="hutuo-draft-badge">互拓草稿 #{item.hutuoDraftId}</span>;
  return null;
}
