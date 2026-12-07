import { readFile } from 'node:fs/promises';
import { aiReportSchema, type AiReport } from '@menswear/shared';
import type { DB } from '../db/sqlite.js';
import { config } from '../config.js';
import { readCachedImageAsDataUrl } from './image-cache.js';
import { defaultAiConfigPath, resolveDeepseekRuntimeConfig } from './ai-config.js';
import { defaultDifyConfigPath } from './dify-config.js';
import { retrieveDifyKnowledge } from './dify-client.js';

export async function evaluateWithDeepseek(item: any, depth: 'FLASH' | 'PRO', db: DB, imageDir = config.imageDir, aiConfigPath = defaultAiConfigPath(), difyConfigPath = defaultDifyConfigPath()): Promise<{ report: AiReport | null; status: string; error: string | null }> {
  const runtime = await resolveDeepseekRuntimeConfig(aiConfigPath);
  const secret = runtime.apiKey;
  if (!secret) return { report: null, status: 'UNCONFIGURED', error: null };
  const model = depth === 'FLASH' ? runtime.flashModel : runtime.proModel;
  const approved = db.prepare("SELECT d.reason_tags_json,i.title FROM operator_decisions d JOIN selection_items i ON i.id=d.item_id WHERE d.action='APPROVED' ORDER BY d.created_at DESC LIMIT 10").all();
  const rejected = db.prepare("SELECT d.reason_tags_json,i.title FROM operator_decisions d JOIN selection_items i ON i.id=d.item_id WHERE d.action='REJECTED' ORDER BY d.created_at DESC LIMIT 10").all();
  const difyKnowledge = await retrieveDifyKnowledge(`${item.category} ${item.title}`, difyConfigPath, 4);
  const prompt = JSON.stringify({ product: { platform: item.platform, title: item.title, category: item.category, price: item.sourcePriceYuan, supplyPrice: item.supplyPriceYuan, sevenDaySales: item.sevenDaySales, thirtyDaySales: item.thirtyDaySales, reviews: item.reviewSnippets }, pricing: item.pricing?.pricingStatus === 'NEEDS_SUPPLY_PRICE' || item.supplyPriceYuan == null ? { stage: 'SELECTION_ONLY', note: '\u9009\u54c1\u9636\u6bb5\u6682\u4e0d\u6838\u7b97\u62ff\u8d27\u6210\u672c\u4e0e(\u62ff\u8d27\u6210\u672c+7)\u00d73.2\u62fc\u591a\u591a\u4e0a\u67b6\u5b9a\u4ef7\uff0c\u8bf7\u52ff\u56e0\u7f3a\u4f9b\u8d27\u4ef7\u538b\u4f4e\u8bc4\u5206\uff1b\u8bf7\u91cd\u70b9\u8bc4\u4f30\u7537\u88c5\u6b3e\u5f0f\u7248\u578b\u3001\u89c6\u89c9\u5438\u5f15\u529b\u3001\u79cb\u51ac\u9700\u6c42\u70ed\u5ea6\u3001\u98ce\u683c\u5951\u5408\u5ea6\u3001\u552e\u540e\u53ca\u4fb5\u6743\u98ce\u9669' } : item.pricing, pricingFormulaNote: item.supplyPriceYuan != null ? '(\u62ff\u8d27\u6210\u672c + \u56fa\u5b9a\u8fd0\u8d39\u5305\u88c5\u8d39) \u00d7 \u500d\u7387' : undefined, l1: item.l1Result, preferenceMemory: { approved, rejected }, ...(difyKnowledge.length ? { difyKnowledge } : {}), outputSchema: { summary: 'string', visionUsed: 'boolean', menswearTags: { subCategory: 'string', style: 'string', seasonFit: 'string', fabricOrCraft: 'string', targetAudience: 'string', visualAppealScore: 'number 0-100', ipRiskDetected: 'boolean', ipRiskReason: 'optional string' }, dimensions: ['demand', 'competition', 'profitAndRoi', 'visualAndStyle', 'afterSalesRisk', 'seasonFit'], dimensionShape: { key: 'exact dimension key', label: 'string', score: 'number 0-100', reason: 'string' }, painPoints: 'string[] max 6', pddListingAngles: 'string[] 1-5', overallScore: 'integer 0-100', recommendationNote: 'string' } });
  const content: any[] = [{ type: 'text', text: prompt }];
  if (item.cachedImageFilename) try { content.push({ type: 'image_url', image_url: { url: await readCachedImageAsDataUrl(item.cachedImageFilename, imageDir) } }); } catch {}
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 45000);
  try {
    const response = await fetch('https://api.deepseek.com/chat/completions', { method: 'POST', headers: { authorization: 'Bearer ' + secret, 'content-type': 'application/json' }, signal: controller.signal, body: JSON.stringify({ model, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: '你是男装选品分析助手。严格输出匹配用户指定结构的JSON，不编造数据。' }, { role: 'user', content }] }) });
    if (!response.ok) throw Error('DeepSeek HTTP ' + response.status);
    const body: any = await response.json(), text = body.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || text.includes(secret)) throw Error('AI 返回内容无效');
    return { report: aiReportSchema.parse(JSON.parse(text)), status: depth === 'PRO' ? 'PRO_DONE' : 'FLASH_DONE', error: null };
  } catch (error) { return { report: null, status: 'FAILED', error: error instanceof Error && !error.message.includes(secret) ? error.message : 'AI调用失败' }; } finally { clearTimeout(timer); }
}
export async function deepseekConfigured(aiConfigPath = defaultAiConfigPath()) { return (await resolveDeepseekRuntimeConfig(aiConfigPath)).configured; }
