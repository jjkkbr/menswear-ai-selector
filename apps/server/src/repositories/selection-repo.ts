import { randomUUID, randomBytes } from 'node:crypto';
import type { DB } from '../db/sqlite.js';
import { getRules } from '../db/sqlite.js';
import { calculatePricing, evaluateL1, itemCreateSchema, type ItemInput } from '@menswear/shared';
import { parsePlatformItemId } from '../services/importer.js';

const now = () => new Date().toISOString();
const decode = (value: string, fallback: any) => { try { return JSON.parse(value); } catch { return fallback; } };
export function itemView(row: any) {
  if (!row) return null;
  return {
    id: row.id, canonicalId: row.canonical_id, platform: row.platform, platformItemId: row.platform_item_id,
    productUrl: row.product_url, title: row.title, shopName: row.shop_name, shopUrl: row.shop_url, category: row.category,
    sourcePriceYuan: row.source_price_yuan, supplyPriceYuan: row.supply_price_yuan, supplyUrl1688: row.supply_url_1688,
    pddCompetitorPriceYuan: row.pdd_competitor_price_yuan, targetPddPriceYuan: row.target_pdd_price_yuan,
    imageUrl: row.image_url, cachedImageFilename: row.cached_image_filename, sevenDaySales: row.seven_day_sales,
    thirtyDaySales: row.thirty_day_sales, totalSales: row.total_sales, reviewCount: row.review_count,
    reviewFreshness: row.review_freshness, reviewSnippets: decode(row.review_snippets_json, []),
    menswearTags: decode(row.menswear_tags_json, {}), pricing: decode(row.pricing_json, {}),
    l1Result: decode(row.l1_result_json, {}), aiReport: decode(row.ai_report_json, null), aiStatus: row.ai_status,
    aiError: row.ai_error, overallScore: row.overall_score, recommendationTier: row.recommendation_tier,
    status: row.status, notes: row.notes, discoveredAt: row.discovered_at, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}
const snapshotView = (r: any) => ({ id:r.id, itemId:r.item_id, sourcePriceYuan:r.source_price_yuan, sevenDaySales:r.seven_day_sales, thirtyDaySales:r.thirty_day_sales, totalSales:r.total_sales, reviewCount:r.review_count, capturedAt:r.captured_at });
const sourceView = (r: any) => ({ id:r.id, itemId:r.item_id, platform:r.platform, url:r.url, title:r.title, priceYuan:r.price_yuan, shopName:r.shop_name, note:r.note, createdAt:r.created_at });
const decisionView = (r: any) => ({ id:r.id, itemId:r.item_id, action:r.action, reasonTags:decode(r.reason_tags_json, []), note:r.note, createdAt:r.created_at });
export class SelectionRepo {
  constructor(private db: DB) {}
  get(id: string) { return itemView(this.db.prepare('SELECT * FROM selection_items WHERE id=?').get(id)); }
  all() { return (this.db.prepare('SELECT * FROM selection_items ORDER BY discovered_at DESC').all() as any[]).map(itemView); }
  create(input: ItemInput, cached: string | null) {
    const i=itemCreateSchema.parse(input), rules=getRules(this.db);
    const pricing=calculatePricing({supplyPriceYuan:i.supplyPriceYuan,targetPddPriceYuan:i.targetPddPriceYuan,pddCompetitorPriceYuan:i.pddCompetitorPriceYuan,rules});
    const l1=evaluateL1({...i,pricing,rules}), pid=parsePlatformItemId(i.productUrl);
    const old=pid?this.db.prepare('SELECT * FROM selection_items WHERE platform=? AND platform_item_id=?').get(i.platform,pid) as any:undefined;
    const id=old?.id??randomUUID(), at=now(), canonical=old?.canonical_id??'MSW-'+at.slice(0,10).replaceAll('-','')+'-'+randomBytes(3).toString('hex').toUpperCase();
    const values=[i.platform,pid,i.productUrl,i.title,i.shopName,i.shopUrl,i.category,i.sourcePriceYuan??null,i.supplyPriceYuan??null,i.supplyUrl1688??null,i.pddCompetitorPriceYuan??null,i.targetPddPriceYuan??null,i.imageUrl??null,cached??old?.cached_image_filename??null,i.sevenDaySales,i.thirtyDaySales,i.totalSales,i.reviewCount,i.reviewFreshness,JSON.stringify(i.reviewSnippets),JSON.stringify(pricing),JSON.stringify(l1),l1.l1Score,l1.l1Tier,i.notes,at,id];
    if(old) this.db.prepare('UPDATE selection_items SET platform=?,platform_item_id=?,product_url=?,title=?,shop_name=?,shop_url=?,category=?,source_price_yuan=?,supply_price_yuan=?,supply_url_1688=?,pdd_competitor_price_yuan=?,target_pdd_price_yuan=?,image_url=?,cached_image_filename=?,seven_day_sales=?,thirty_day_sales=?,total_sales=?,review_count=?,review_freshness=?,review_snippets_json=?,pricing_json=?,l1_result_json=?,overall_score=?,recommendation_tier=?,notes=?,updated_at=? WHERE id=?').run(...values);
    else this.db.prepare('INSERT INTO selection_items(id,platform,platform_item_id,product_url,title,shop_name,shop_url,category,source_price_yuan,supply_price_yuan,supply_url_1688,pdd_competitor_price_yuan,target_pdd_price_yuan,image_url,cached_image_filename,seven_day_sales,thirty_day_sales,total_sales,review_count,review_freshness,review_snippets_json,pricing_json,l1_result_json,overall_score,recommendation_tier,notes,updated_at,canonical_id,discovered_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,...values.slice(0,25),at,canonical,at,at);
    this.db.prepare('INSERT INTO item_snapshots(id,item_id,source_price_yuan,seven_day_sales,thirty_day_sales,total_sales,review_count,captured_at) VALUES(?,?,?,?,?,?,?,?)').run(randomUUID(),id,i.sourcePriceYuan??null,i.sevenDaySales,i.thirtyDaySales,i.totalSales,i.reviewCount,at);
    return {item:this.get(id),updated:!!old};
  }
  patch(id:string,p:any) {
    const o=this.get(id); if(!o)return null; const n={...o,...p},rules=getRules(this.db);
    const pricing=calculatePricing({supplyPriceYuan:n.supplyPriceYuan,targetPddPriceYuan:n.targetPddPriceYuan,pddCompetitorPriceYuan:n.pddCompetitorPriceYuan,rules});
    const l1=evaluateL1({...n,pricing,rules});
    this.db.prepare('UPDATE selection_items SET title=?,category=?,source_price_yuan=?,supply_price_yuan=?,supply_url_1688=?,pdd_competitor_price_yuan=?,target_pdd_price_yuan=?,review_count=?,review_freshness=?,review_snippets_json=?,notes=?,pricing_json=?,l1_result_json=?,overall_score=?,recommendation_tier=?,status=COALESCE(?,status),updated_at=? WHERE id=?').run(n.title,n.category,n.sourcePriceYuan??null,n.supplyPriceYuan??null,n.supplyUrl1688??null,n.pddCompetitorPriceYuan??null,n.targetPddPriceYuan??null,n.reviewCount,n.reviewFreshness,JSON.stringify(n.reviewSnippets),n.notes,JSON.stringify(pricing),JSON.stringify(l1),l1.l1Score,l1.l1Tier,p.status??null,now(),id);
    return this.get(id);
  }
  remove(id:string){return this.db.prepare('DELETE FROM selection_items WHERE id=?').run(id).changes>0;}
  snapshots(id:string){return (this.db.prepare('SELECT * FROM item_snapshots WHERE item_id=? ORDER BY captured_at').all(id) as any[]).map(snapshotView);}
  sources(id:string){return (this.db.prepare('SELECT * FROM item_sources WHERE item_id=? ORDER BY created_at').all(id) as any[]).map(sourceView);}
  decisions(id:string){return (this.db.prepare('SELECT * FROM operator_decisions WHERE item_id=? ORDER BY created_at DESC').all(id) as any[]).map(decisionView);}
}
