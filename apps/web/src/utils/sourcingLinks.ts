export function extractClean1688Keyword(title: string): string {
  const clean = (value: string) => {
    let result = value.replace(/202[456]/g, '');
    const noise = [String.fromCodePoint(0x65b0,0x6b3e),String.fromCodePoint(0x5305,0x90ae),String.fromCodePoint(0x987a,0x4e30),String.fromCodePoint(0x5b98,0x65b9),String.fromCodePoint(0x65d7,0x8230,0x5e97),String.fromCodePoint(0x6b63,0x54c1),String.fromCodePoint(0x70ed,0x5356),String.fromCodePoint(0x540c,0x6b3e),String.fromCodePoint(0x79d2,0x6740),String.fromCodePoint(0x53cc,0x31,0x31),String.fromCodePoint(0x53cc,0x31,0x32),String.fromCodePoint(0x73ed,0x5c3c,0x8def)];
    for (const token of noise) result = result.split(token).join('');
    const chars = [0x3010,0x3011,0xFF5C,0x00B7,0xFF0C,0xFF01,0xFF1F,0xFF08,0xFF09,0x3001];
    result = result.replace(/\[[^\]]*\]/g, '').replace(/[|/]/g, '').split('').filter(ch=>!chars.includes(ch.charCodeAt(0))).join('').replace(/\s+/g, ' ').trim();
    return result;
  };
  const keyword = clean(title).slice(0, 24).trim();
  return keyword || clean(title.slice(0, 24)).slice(0, 24);
}
export function build1688SearchUrl(title: string): string {
  return `https://s.1688.com/selloffer/offer_search.htm?keywords=${encodeURIComponent(extractClean1688Keyword(title))}`;
}


export function build1688ImageSearchPageUrl():string {
  return 'https://s.1688.com/youyuan/index.htm';
}
