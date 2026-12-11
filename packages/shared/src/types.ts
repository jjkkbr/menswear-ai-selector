import type {z} from 'zod'; import type {rulesSchema,itemCreateSchema,itemPatchSchema,aiReportSchema,listQuerySchema} from './schemas.js';
export type SelectionRulesConfig=z.infer<typeof rulesSchema>; export type ItemInput=z.infer<typeof itemCreateSchema>; export type ItemPatch=z.infer<typeof itemPatchSchema>; export type AiReport=z.infer<typeof aiReportSchema>; export type ListQuery=z.infer<typeof listQuerySchema>; export type Tier='GO'|'WATCH'|'NEEDS_DATA'|'NO_GO';
export interface PricingResult {pricingStatus:'NEEDS_SUPPLY_PRICE'|'CALCULATED';suggestedPddPriceYuan:number|null;effectiveSalePriceYuan:number|null;netRevenueYuan:number|null;netCogsYuan:number|null;platformFeeYuan:number|null;expectedReturnLossYuan:number|null;netProfitBeforeAdsYuan:number|null;maxCpaYuan:number|null;netMarginRate:number|null;breakEvenRoi:number|null;priceCompetitivenessRatio:number|null;warnings:string[]}
export interface L1Result {hardBlocked:boolean;blacklistHits:string[];riskTags:string[];warnings:string[];verificationOrder:('SALES'|'REVIEWS'|'REVIEW_FRESHNESS')[];antiBrushingStatus:'PASSED'|'SUSPICIOUS'|'INSUFFICIENT_EVIDENCE'|'NOT_APPLICABLE';seasonMatch:'MATCH'|'MISMATCH'|'NEUTRAL';matchedStyles:string[];l1Score:number;l1Tier:Tier;maxAllowedTier:Tier}
export interface SelectionItem extends Omit<ItemInput,'autoEvaluate'> {id:string;canonicalId:string;platformItemId:string|null;cachedImageFilename:string|null;menswearTags:AiReport['menswearTags']|Record<string,never>;pricing:PricingResult;l1Result:L1Result;aiReport:AiReport|null;aiStatus:'PENDING'|'FLASH_DONE'|'PRO_DONE'|'UNCONFIGURED'|'FAILED';aiError:string|null;overallScore:number;recommendationTier:Tier;status:'NEW'|'SCORED'|'APPROVED'|'WATCHLIST'|'REJECTED';discoveredAt:string;createdAt:string;updatedAt:string;
  pddDraftStatus?: Exclude<PddDraftStatus, 'CANCELLED'>;
  pddDraftUrl?: string | null;
  pddDraftSavedAt?: string | null;
  hutuoDraftId?: string | null;
  hutuoExternalId?: string | null;
  hutuoProductId?: string | null;
  hutuoProductNo?: string | null;
  hutuoPushedAt?: string | null;
}

export type HutuoConfigSource = 'saved' | 'env' | 'none';
export interface HutuoConfigPublic {
  enabled: boolean; configured: boolean; gatewayConfigured: boolean; source: HutuoConfigSource; apiBaseUrl: string; tenantId: string; clientId: string;
  clientSecretHint: string | null; username: string | null; passwordSet: boolean; defaultCompany: string; defaultStoreHouse: string;
  defaultPallet: string; defaultIndustry: string; lastTestAt: string | null; lastTestStatus: 'ok' | 'error' | null;
  lastTestMessage: string | null; updatedAt?: string;
}
export interface HutuoUserBindingPublic {
  gatewayConfigured: boolean;
  enabled: boolean;
  bound: boolean;
  usingSharedFallback: boolean;
  username: string | null;
  passwordSet: boolean;
  nickname: string | null;
  lastTestAt: string | null;
  lastTestStatus: 'ok' | 'error' | null;
  lastTestMessage: string | null;
  updatedAt: string | null;
}
export interface HutuoTestResult {
  ok: boolean; status: number | null; message: string; nickname?: string | null; poolTotal?: number | null; draftTotal?: number | null;
  permissions?: { draftCreate: boolean; poolQuery: boolean; crawlerQuery: boolean };
  draftBoxSupported?: boolean;
}
export interface HutuoPoolProductSummary {
  id: string; productNo: string; productName: string; articleNo: string; productType: string; productTypeName: string; supplierName: string;
  storeHouse: string; productState: number; talkCost: number | null; payment: number | null; platformPrice: number | null;
  colors: string[]; sizes: string[]; mainPic: string | null; publicPic: number; brand: string;
}
export interface HutuoPoolImageSet {
  carousel: string[]; longImg: string[]; whiteBg: string | null; detail: string[]; sku: Array<{ colorName: string; url: string }>;
  packLabel: string[]; fallbackMainPic: string | null;
}
export interface HutuoPoolProductDetail extends HutuoPoolProductSummary {
  industry: string; season: string; style: string; technology: string; sizeType: string; sizePic: string | null;
  sizeList: Array<{ size: string; height: string; weight: string; remark: string }>;
  extendedAttributes: Record<string, unknown>; colorRemarks: string[]; suitPicLinks: string[]; images: HutuoPoolImageSet;
}

export type PddDraftStatus = 'NONE' | 'IN_PROGRESS' | 'SAVED_DRAFT' | 'FAILED' | 'CANCELLED';
export type PddDraftAssetRole = 'carousel' | 'whiteBg' | 'longImg' | 'detail' | 'sku' | 'packLabel';

export interface PddDraftColor {
  name: string;
  note?: string;
  assetId?: string | null;
}

export interface PddDraftAssetMeta {
  id: string;
  draftId: string;
  role: PddDraftAssetRole;
  label: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sortOrder: number;
  createdAt: string;
}

export interface PddDraftRecord {
  id: string;
  itemId: string;
  ownerUserId: string;
  title: string;
  productCode: string;
  groupPriceYuan: number;
  singlePriceYuan: number;
  marketPriceYuan: number;
  stock: number;
  colors: PddDraftColor[];
  sizes: string[];
  attributes: Record<string, string>;
  autoSaveDraft: boolean;
  status: Exclude<PddDraftStatus, 'NONE'>;
  pddDraftUrl: string | null;
  error: string | null;
  fallbackImageUrl: string | null;
  assets: PddDraftAssetMeta[];
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}