import { config } from '../config.js';
import type { DB } from '../db/sqlite.js';
import { getRules } from '../db/sqlite.js';
import { SelectionRepo } from '../repositories/selection-repo.js';
import { evaluateWithDeepseek } from './deepseek-client.js';
import { defaultAiConfigPath } from './ai-config.js';
import { defaultDifyConfigPath } from './dify-config.js';

export async function evaluateItem(db: DB, id: string, depth: 'FLASH' | 'PRO', imageDir = config.imageDir, aiConfigPath = defaultAiConfigPath(), difyConfigPath = defaultDifyConfigPath()) {
  const repo = new SelectionRepo(db); const item = repo.get(id); if (!item) throw Error('NOT_FOUND');
  const result = await evaluateWithDeepseek(item, depth, db, imageDir, aiConfigPath, difyConfigPath); const l1 = item.l1Result; let score = result.report?.overallScore ?? l1.l1Score; let tier = l1.l1Tier; const ipRisk = result.report?.menswearTags?.ipRiskDetected === true;
  if (l1.hardBlocked || ipRisk) { tier = 'NO_GO'; score = Math.min(score, 35); } else if (result.report && item.pricing.pricingStatus === 'NEEDS_SUPPLY_PRICE') { tier = score >= 75 ? 'GO' : score >= 55 ? 'WATCH' : 'NO_GO'; } else if (item.pricing.pricingStatus === 'NEEDS_SUPPLY_PRICE') { tier = l1.l1Tier; } else { tier = score >= 75 && (item.pricing.breakEvenRoi ?? Infinity) <= getRules(db).maxAcceptableBreakEvenRoi ? 'GO' : score >= 55 ? 'WATCH' : 'NO_GO'; }
  db.prepare(`UPDATE selection_items SET ai_report_json=?, ai_status=?, ai_error=?, overall_score=?, recommendation_tier=?, menswear_tags_json=COALESCE(?, menswear_tags_json), status=CASE WHEN status='NEW' THEN 'SCORED' ELSE status END, updated_at=? WHERE id=?`).run(result.report ? JSON.stringify(result.report) : null, result.status, result.error, score, tier, result.report?.menswearTags ? JSON.stringify(result.report.menswearTags) : null, new Date().toISOString(), id);
  return { item: repo.get(id), report: result.report };
}
