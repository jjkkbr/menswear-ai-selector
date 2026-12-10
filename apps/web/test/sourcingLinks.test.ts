import {describe,expect,it,vi} from 'vitest';
import {start1688ImageSearch,supports1688ImageSearch} from '../src/api/extension-bridge';
import {build1688ImageSearchPageUrl} from '../src/utils/sourcingLinks';

describe('1688 image search bridge',()=>{
  it('builds the image-search page URL and recognizes supported extension versions',()=>{
    expect(build1688ImageSearchPageUrl()).toBe('https://s.1688.com/youyuan/index.htm');
    expect(supports1688ImageSearch('0.5.9')).toBe(false);
    expect(supports1688ImageSearch('0.6.0')).toBe(true);
    expect(supports1688ImageSearch('0.6.1')).toBe(true);
    expect(supports1688ImageSearch('1.0.0')).toBe(true);
    expect(supports1688ImageSearch('dev')).toBe(false);
  });

  it('starts image search with cached workbench image and closes the reserved tab',async()=>{
    const bridge=vi.fn(async(type:string)=>type==='MWEXT_PING'?{version:'0.6.0'}:{ok:true});
    const close=vi.fn();
    const openWindow=vi.fn(()=>({location:{href:'about:blank'},close}));
    const result=await start1688ImageSearch({id:'item-1',title:'秋冬商务夹克',cachedImageFilename:'image-1.jpg',imageUrl:'https://img.alicdn.com/item.jpg',sourcePriceYuan:99},{bridge,openWindow:openWindow as unknown as typeof window.open});
    expect(result).toEqual({mode:'extension',version:'0.6.0'});
    expect(bridge).toHaveBeenNthCalledWith(1,'MWEXT_PING');
    expect(bridge).toHaveBeenNthCalledWith(2,'MWEXT_START_1688_IMAGE_SEARCH',{
      itemId:'item-1',title:'秋冬商务夹克',imageUrl:'/api/images/image-1.jpg',sourcePriceYuan:99,
      fallbackSearchUrl:'https://s.1688.com/selloffer/offer_search.htm?keywords=%E7%A7%8B%E5%86%AC%E5%95%86%E5%8A%A1%E5%A4%B9%E5%85%8B'
    },45000);
    expect(close).toHaveBeenCalledOnce();
  });

  it('opens the manual image-search page for a missing or old extension',async()=>{
    const bridge=vi.fn(async()=>({version:'0.5.0'}));
    const tab={location:{href:'about:blank'},close:vi.fn()};
    const openWindow=vi.fn(()=>tab);
    const result=await start1688ImageSearch({id:'item-2',title:'男装外套'},{bridge,openWindow:openWindow as unknown as typeof window.open});
    expect(result).toEqual({mode:'fallback',version:'0.5.0'});
    expect(openWindow).toHaveBeenCalledWith('about:blank','_blank');
    expect(tab.location.href).toBe(build1688ImageSearchPageUrl());
    expect(tab.close).not.toHaveBeenCalled();
  });
});
