import {expect,test} from 'vitest';
import {neutralizeCsvCell,parseCsv,parsePlatformItemId} from '../src/services/importer.js';
test.each([
 ['taobao','https://item.taobao.com/item.htm?id=123','123'],['tmall','https://detail.tmall.com/item.htm?id=234','234'],['pdd','https://mobile.pinduoduo.com/goods.html?goods_id=345','345'],['douyin','https://www.douyin.com/detail/678','678'],['1688','https://detail.1688.com/offer/789.html','789'],
])('extracts %s item id',(_name,url,id)=>expect(parsePlatformItemId(url as string)).toBe(id));
test('parses BOM UTF-8 CSV and quoted commas',()=>{const rows=parseCsv('\uFEFFplatform,productUrl,title,shopName\ntaobao,https://item.taobao.com/item.htm?id=1,"Jacket, warm",Store');expect(rows[0]?.title).toBe('Jacket, warm');expect(rows[0]?.shopName).toBe('Store');});
test.each(['=SUM(A1)','+1','-1','@cmd'])('neutralizes formula cell %s',s=>expect(neutralizeCsvCell(s)).toBe("'"+s));

