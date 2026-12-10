import type { HutuoPoolProductDetail, PddDraftAssetRole } from "@menswear/shared";
import { computePddDraftPrices, trimPddTitle } from "./pddDraftPack";

export interface HutuoPddStageAsset {
  role: PddDraftAssetRole;
  label?: string;
  url: string;
  sortOrder?: number;
}

export interface HutuoPddAssetCounts {
  carousel: number;
  longImg: number;
  whiteBg: number;
  sku: number;
  detail: number;
  packLabel: number;
  fallback: number;
}

const defaultAttributes: Record<string, string> = {
  风格: "休闲",
  厚薄: "常规",
  是否加绒: "否",
  版型: "宽松",
  领型: "圆领",
  衣长: "常规",
  上市时节: "秋季",
  适用场景: "日常",
};

export function sanitizeHutuoArticleNo(raw: string): string {
  return raw.replace(/[^A-Za-z0-9/]/g, "").toUpperCase().slice(0, 40);
}

export function buildHutuoPddStageAssets(detail: HutuoPoolProductDetail): {
  assets: HutuoPddStageAsset[];
  counts: HutuoPddAssetCounts;
} {
  const source = detail.images;
  const carousel = source.carousel.slice(0, 10);
  const usedFallback = carousel.length === 0 && Boolean(source.fallbackMainPic);
  const ordered: HutuoPddStageAsset[] = [];
  const add = (role: PddDraftAssetRole, urls: string[], labels?: string[]) => {
    urls.forEach((url, index) => {
      if (url) ordered.push({ role, url, ...(labels?.[index] ? { label: labels[index] } : {}), sortOrder: index });
    });
  };
  add("carousel", usedFallback ? [source.fallbackMainPic!] : carousel);
  add("longImg", source.longImg.slice(0, 10));
  add("whiteBg", source.whiteBg ? [source.whiteBg] : []);
  add("sku", source.sku.map(item => item.url), source.sku.map(item => item.colorName));
  add("packLabel", source.packLabel.slice(0, 5));
  add("detail", source.detail.slice(0, 40));

  const assets = ordered.slice(0, 80);
  const count = (role: PddDraftAssetRole) => assets.filter(asset => asset.role === role).length;
  return {
    assets,
    counts: {
      carousel: count("carousel"),
      longImg: count("longImg"),
      whiteBg: count("whiteBg"),
      sku: count("sku"),
      detail: count("detail"),
      packLabel: count("packLabel"),
      fallback: usedFallback && count("carousel") ? 1 : 0,
    },
  };
}

function valueText(value: unknown): string {
  if (Array.isArray(value)) return value.map(valueText).filter(Boolean).join("、");
  return value == null ? "" : String(value).trim();
}

function extendedValue(attributes: Record<string, unknown>, aliases: string[]): string {
  const exact = aliases.map(key => attributes[key]).find(value => value != null && value !== "");
  if (exact != null) return valueText(exact);
  const keys = Object.keys(attributes);
  const key = keys.find(candidate => aliases.some(alias => candidate.includes(alias)));
  return key ? valueText(attributes[key]) : "";
}

export function mapHutuoPoolToPddForm(detail: HutuoPoolProductDetail) {
  const ext = detail.extendedAttributes ?? {};
  const explicitTitle = valueText(ext["标题"]);
  const composedTitle = [detail.productName, detail.productTypeName, detail.style]
    .map(value => value.trim()).filter((value, index, all) => value && all.indexOf(value) === index).join(" ");
  const title = trimPddTitle(explicitTitle || composedTitle || detail.productName || detail.productTypeName || detail.style || "男装商品");
  const productCode = detail.productNo || detail.articleNo;
  const costYuan = detail.talkCost ?? detail.payment ?? null;
  const prices = costYuan != null
    ? computePddDraftPrices(costYuan)
    : detail.platformPrice != null && detail.platformPrice > 0
      ? computePddDraftPrices(null, detail.platformPrice)
      : computePddDraftPrices(null);
  const colors = detail.colors.length
    ? detail.colors
    : detail.images.sku.map(item => item.colorName).filter(Boolean);
  const sizesFromList = detail.sizeList.map(item => {
    const size = item.size.trim();
    const weight = item.weight.trim().match(/^(\d+(?:\.\d+)?)\s*斤?$/)?.[1];
    return size && weight ? size + "(" + weight + "斤)" : size;
  }).filter(Boolean);
  const sizes = sizesFromList.length ? sizesFromList : detail.sizes.length ? detail.sizes : ["M", "L", "XL", "2XL", "3XL"];
  const attributes = { ...defaultAttributes };
  const candidates: Record<string, string[]> = {
    风格: ["风格", "style"], 厚薄: ["厚薄", "厚度"], 是否加绒: ["是否加绒", "加绒"],
    版型: ["版型"], 领型: ["领型"], 衣长: ["衣长"], 上市时节: ["上市时节", "season", "季节"], 适用场景: ["适用场景", "场景"],
  };
  for (const [name, aliases] of Object.entries(candidates)) {
    const value = name === "风格" ? detail.style || extendedValue(ext, aliases)
      : name === "上市时节" ? detail.season || extendedValue(ext, aliases)
        : extendedValue(ext, aliases);
    if (value) attributes[name] = value;
  }
  const staged = buildHutuoPddStageAssets(detail);
  return { title, productCode, costYuan, prices, colors: colors.length ? colors : ["常规色"], sizes, attributes,
    assets: staged.assets, counts: staged.counts };
}
