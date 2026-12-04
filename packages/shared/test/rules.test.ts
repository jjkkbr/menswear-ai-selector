import {expect,test} from 'vitest';
import {calculatePricing,defaultRules,evaluateL1} from '../src/index.js';
const input=(overrides:any={})=>({platform:'taobao' as const,title:'男士外套商务修身',category:'外套',sevenDaySales:40,thirtyDaySales:150,totalSales:500,reviewCount:30,reviewFreshness:'RECENT' as const,reviewSnippets:[],pricing:calculatePricing({supplyPriceYuan:30,rules:defaultRules}),rules:defaultRules,...overrides});
test('blacklist hard-blocks at NO_GO and caps score',()=>{const r=evaluateL1(input({title:'Nike 外套'}));expect(r.hardBlocked).toBe(true);expect(r.l1Tier).toBe('NO_GO');expect(r.l1Score).toBeLessThanOrEqual(35);});
test('Taobao verifies sales, reviews, then review freshness',()=>{const r=evaluateL1(input());expect(r.verificationOrder).toEqual(['SALES','REVIEWS','REVIEW_FRESHNESS']);expect(r.antiBrushingStatus).toBe('PASSED');});
test('summer item mismatch is penalized in autumn/winter',()=>{const r=evaluateL1(input({title:'男士短袖清凉T恤'}));expect(r.seasonMatch).toBe('MISMATCH');expect(r.warnings.length).toBeGreaterThan(0);});
test('missing supply price caps tier at NEEDS_DATA',()=>{const pricing=calculatePricing({rules:defaultRules});const r=evaluateL1(input({pricing}));expect(r.l1Tier).toBe('NEEDS_DATA');expect(r.maxAllowedTier).toBe('NEEDS_DATA');});
test('negative margin hard-blocks',()=>{const pricing=calculatePricing({supplyPriceYuan:100,targetPddPriceYuan:20,rules:defaultRules});const r=evaluateL1(input({pricing}));expect(r.hardBlocked).toBe(true);expect(r.l1Tier).toBe('NO_GO');});
test('休闲百搭 and 商务男装 style keywords match',()=>{const casual=evaluateL1(input({title:'休闲百搭男士基础款'}));const business=evaluateL1(input({title:'商务男装修身外套'}));expect(casual.matchedStyles).toContain('休闲百搭');expect(business.matchedStyles).toContain('商务男装');});
