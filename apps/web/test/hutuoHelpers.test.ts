import { describe, expect, test } from "vitest";
import type { HutuoPoolProductDetail } from "@menswear/shared";
import { buildHutuoPddStageAssets, mapHutuoPoolToPddForm, sanitizeHutuoArticleNo } from "../src/utils/hutuoHelpers";

function detail(overrides: Partial<HutuoPoolProductDetail> = {}): HutuoPoolProductDetail {
  return {
    id: "1", productNo: "P-1", productName: "男士夹克", articleNo: "A/1", productType: "coat", productTypeName: "夹克",
    supplierName: "供应商", storeHouse: "GZ", productState: 1, talkCost: 30, payment: null, platformPrice: 0,
    colors: ["黑色"], sizes: ["M", "L"], mainPic: null, publicPic: 1, brand: "品牌", industry: "男装",
    season: "秋季", style: "休闲", technology: "", sizeType: "国际码", sizePic: null,
    sizeList: [{ size: "L", height: "", weight: "120", remark: "" }], extendedAttributes: { 厚薄: "加厚", 领型: "翻领" },
    colorRemarks: [], suitPicLinks: [], images: { carousel: [], longImg: [], whiteBg: null, detail: [], sku: [], packLabel: [], fallbackMainPic: null },
    ...overrides,
  };
}

describe("Hutuo helpers", () => {
  test("cleans article numbers and keeps ASCII letters, digits and slash", () => {
    expect(sanitizeHutuoArticleNo(" 春款 A-12 / 黑色! ")).toBe("A12/" );
    expect(sanitizeHutuoArticleNo("a/b-09")).toBe("A/B09");
    expect(sanitizeHutuoArticleNo("★中文 — !")).toBe("");
    expect(sanitizeHutuoArticleNo("A".repeat(60))).toHaveLength(40);
  });

  test("maps Hutuo cost to PDD prices, attributes, colors and weighted sizes", () => {
    const mapped = mapHutuoPoolToPddForm(detail());
    expect(mapped.prices).toEqual({ groupPriceYuan: 118.4, singlePriceYuan: 177.6, marketPriceYuan: 266.4 });
    expect(mapped.productCode).toBe("P-1");
    expect(mapped.colors).toEqual(["黑色"]);
    expect(mapped.sizes).toEqual(["L(120斤)"]);
    expect(mapped.attributes).toMatchObject({ 风格: "休闲", 上市时节: "秋季", 厚薄: "加厚", 领型: "翻领" });
  });

  test("maps public image roles, SKU labels, fallback cover and the 80 asset cap", () => {
    const mapped = buildHutuoPddStageAssets(detail({ images: {
      carousel: Array.from({ length: 12 }, (_, i) => "https://cdn.test/square-" + i + ".jpg"),
      longImg: Array.from({ length: 12 }, (_, i) => "https://cdn.test/long-" + i + ".jpg"),
      whiteBg: "https://cdn.test/white.jpg",
      sku: Array.from({ length: 50 }, (_, i) => ({ colorName: "颜色" + i, url: "https://cdn.test/sku-" + i + ".jpg" })),
      packLabel: Array.from({ length: 8 }, (_, i) => "https://cdn.test/label-" + i + ".jpg"),
      detail: Array.from({ length: 60 }, (_, i) => "https://cdn.test/detail-" + i + ".jpg"),
      fallbackMainPic: "https://cdn.test/fallback.jpg",
    } }));
    expect(mapped.assets).toHaveLength(80);
    expect(mapped.counts).toEqual({ carousel: 10, longImg: 10, whiteBg: 1, sku: 50, packLabel: 5, detail: 4, fallback: 0 });
    expect(mapped.assets.find(asset => asset.role === "sku")?.label).toBe("颜色0");

    const fallback = buildHutuoPddStageAssets(detail({ images: {
      carousel: [], longImg: [], whiteBg: null, sku: [], packLabel: [], detail: [], fallbackMainPic: "https://cdn.test/fallback.jpg",
    } }));
    expect(fallback.assets[0]).toMatchObject({ role: "carousel", url: "https://cdn.test/fallback.jpg" });
    expect(fallback.counts).toMatchObject({ carousel: 1, fallback: 1 });
  });

  test("prefers the explicit title, SKU colors, and platform price only when cost is absent", () => {
    const mapped = mapHutuoPoolToPddForm(detail({
      talkCost: null, payment: null, platformPrice: 50, colors: [], sizeList: [], sizes: [],
      extendedAttributes: { 标题: "  春季 男士夹克  ", 厚薄: "薄款" },
      images: { carousel: [], longImg: [], whiteBg: null, sku: [{ colorName: "藏青", url: "https://cdn.test/navy.jpg" }], packLabel: [], detail: [], fallbackMainPic: null },
    }));
    expect(mapped.title).toBe("春季 男士夹克");
    expect(mapped.prices.groupPriceYuan).toBe(50);
    expect(mapped.colors).toEqual(["藏青"]);
    expect(mapped.sizes).toEqual(["M", "L", "XL", "2XL", "3XL"]);
  });
});
