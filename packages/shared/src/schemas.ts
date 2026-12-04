import {z} from 'zod';
export const platformSchema=z.enum(['taobao','pdd','douyin']);
export const tierSchema=z.enum(['GO','WATCH','NEEDS_DATA','NO_GO']);
export const statusSchema=z.enum(['NEW','SCORED','APPROVED','WATCHLIST','REJECTED']);
const money=z.number().finite().nonnegative().nullable().optional(),count=z.number().int().nonnegative().default(0);
export const httpUrl=z.string().refine((s)=>{
  try {
    const u=new URL(s);
    return u.protocol==='http:'||u.protocol==='https:';
  } catch {
    return false;
  }
},'Expected HTTP(S) URL');
export const rulesSchema=z.object({targetSeason:z.enum(['AUTUMN_WINTER','SPRING_SUMMER','ALL']),targetStyles:z.array(z.string().min(1)).max(20),pricingFixedCostYuan:z.number().finite().nonnegative(),pricingMultiplier:z.number().finite().positive(),platformFeeRate:z.number().min(0).max(1),estimatedReturnRate:z.number().min(0).max(1),returnLossPerOrderYuan:z.number().finite().nonnegative(),maxAcceptableBreakEvenRoi:z.number().finite().positive(),minSevenDaySales:count,minThirtyDaySales:count,blacklistKeywords:z.array(z.string().trim().min(1)).max(200)}).strict();
export const defaultRules:z.infer<typeof rulesSchema>={targetSeason:'AUTUMN_WINTER',targetStyles:['休闲百搭','商务男装'],pricingFixedCostYuan:7,pricingMultiplier:3.2,platformFeeRate:0.05,estimatedReturnRate:0.18,returnLossPerOrderYuan:6,maxAcceptableBreakEvenRoi:2.5,minSevenDaySales:30,minThirtyDaySales:100,blacklistKeywords:['耐克','nike','阿迪达斯','adidas','北面','the north face','始祖鸟','拉夫劳伦','ralph lauren','gucci','lv','高仿','复刻','原单','尾单','假一赔十']};
export const itemCreateSchema=z.object({platform:platformSchema,productUrl:httpUrl,title:z.string().trim().min(1).max(1000),shopName:z.string().max(500).default(''),shopUrl:z.union([httpUrl,z.literal('')]).default(''),category:z.string().max(200).default('男装'),sourcePriceYuan:money,supplyPriceYuan:money,supplyUrl1688:httpUrl.nullable().optional(),pddCompetitorPriceYuan:money,targetPddPriceYuan:money,imageUrl:httpUrl.nullable().optional(),sevenDaySales:count,thirtyDaySales:count,totalSales:count,reviewCount:count,reviewFreshness:z.enum(['RECENT','STALE','UNKNOWN']).default('UNKNOWN'),reviewSnippets:z.array(z.string().max(2000)).max(100).default([]),notes:z.string().max(10000).default(''),autoEvaluate:z.boolean().default(false)}).strict();
export const itemPatchSchema=itemCreateSchema.pick({title:true,category:true,sourcePriceYuan:true,supplyPriceYuan:true,supplyUrl1688:true,pddCompetitorPriceYuan:true,targetPddPriceYuan:true,reviewCount:true,reviewFreshness:true,reviewSnippets:true,notes:true}).partial().extend({status:statusSchema.optional()}).strict();
export const decisionSchema=z.object({action:z.enum(['APPROVED','WATCHLIST','REJECTED']),reasonTags:z.array(z.string().trim().min(1).max(100)).max(30),note:z.string().max(10000).default('')}).strict().refine(v=>v.action!=='REJECTED'||v.reasonTags.length>0,'拒绝时至少选择一个原因');
export const sourceSchema=z.object({platform:z.enum(['taobao','pdd','douyin','1688']),url:httpUrl,title:z.string().default(''),priceYuan:money,shopName:z.string().default(''),note:z.string().default('')}).strict();
export const shopSchema=z.object({platform:platformSchema,shopName:z.string().trim().min(1),shopUrl:httpUrl,styleTags:z.array(z.string()).default([]),enabled:z.boolean().default(true),notes:z.string().default('')}).strict();
export const listQuerySchema=z.object({platform:platformSchema.optional(),status:statusSchema.optional(),tier:tierSchema.optional(),q:z.string().max(500).optional(),sort:z.enum(['score','sales','roi','newest']).default('score'),page:z.coerce.number().int().min(1).default(1),pageSize:z.coerce.number().int().min(1).max(100).default(24),format:z.enum(['csv','json']).optional()}).strict();
const dim=(key:string)=>z.object({key:z.literal(key),label:z.string(),score:z.number().min(0).max(100),reason:z.string()}).strict();
export const aiReportSchema=z.object({summary:z.string(),visionUsed:z.boolean(),menswearTags:z.object({subCategory:z.string(),style:z.string(),seasonFit:z.string(),fabricOrCraft:z.string(),targetAudience:z.string(),visualAppealScore:z.number().min(0).max(100),ipRiskDetected:z.boolean(),ipRiskReason:z.string().optional()}).strict(),dimensions:z.tuple([dim('demand'),dim('competition'),dim('profitAndRoi'),dim('visualAndStyle'),dim('afterSalesRisk'),dim('seasonFit')]),painPoints:z.array(z.string()).max(6),pddListingAngles:z.array(z.string()).min(1).max(5),overallScore:z.number().int().min(0).max(100),recommendationNote:z.string()}).strict();



