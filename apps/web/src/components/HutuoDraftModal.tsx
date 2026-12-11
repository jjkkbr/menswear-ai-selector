import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ExternalLink, Plus, RefreshCw, Search, X } from "lucide-react";
import { api, type HutuoCategoryControls, type HutuoCrawlerDetail, type HutuoDictionaryEntry, type HutuoMetadata, type HutuoSupplier, type SelectionItem } from "../api/client";
import HutuoAccountModal, { HutuoAccountStatus, useHutuoAccountStatus } from "./HutuoAccountModal";
import { sanitizeHutuoArticleNo } from "../utils/hutuoHelpers";

type Props = { item: SelectionItem; open: boolean; onClose: () => void; onPushed?: () => void };
type ColorRow = { name: string; colorNo: string; colorPic: string; remark: string };
type MaterialRow = { name: string; rate: string };
const defaultSizes = ["M", "L", "XL", "2XL", "3XL"];
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const text = (value: unknown) => value == null ? "" : String(value).trim();
function formatCrawlerError(cause: unknown): string {
  const raw = cause instanceof Error ? cause.message.replace(/^请求失败：/, '').trim() : '';
  return raw || '互拓抓取未就绪';
}
function dictionaryOptions(rows: HutuoDictionaryEntry[] = []) {
  return rows.map(row => ({ value: text(row.value ?? row.label ?? row.name), label: text(row.label ?? row.name ?? row.value) })).filter(item => item.value);
}
function listOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(entry => typeof entry === "object" && entry ? text((entry as Record<string, unknown>).name ?? (entry as Record<string, unknown>).colorName ?? (entry as Record<string, unknown>).size ?? (entry as Record<string, unknown>).value) : text(entry)).filter(Boolean);
  return typeof value === "string" ? value.split(/[,，;；\n]/).map(entry => entry.trim()).filter(Boolean) : [];
}
function imageUrls(...values: unknown[]): string[] {
  const found: string[] = [];
  const visit = (value: unknown) => {
    if (typeof value === "string") {
      for (const match of value.match(/https?:\/\/[^\s,，;；"'<>]+/gi) ?? []) found.push(match.replace(/[)\]}，。]+$/g, ""));
    } else if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === "object") Object.values(value).forEach(visit);
  };
  values.forEach(visit);
  return [...new Set(found)];
}
function optionsFromControl(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(item => typeof item === "object" && item ? text((item as Record<string, unknown>).value ?? (item as Record<string, unknown>).label ?? (item as Record<string, unknown>).name) : text(item)).filter(Boolean);
  return typeof value === "string" ? value.split(/[,，]/).map(item => item.trim()).filter(Boolean) : [];
}

export default function HutuoDraftModal({ open, ...props }: Props) {
  return open ? <HutuoDraftForm key={props.item.id} {...props} /> : null;
}

function HutuoDraftForm({ item, onClose, onPushed }: Omit<Props, "open">) {
  const { binding, setBinding, unavailable } = useHutuoAccountStatus();
  const [accountOpen, setAccountOpen] = useState(false);
  const [accountRevision, setAccountRevision] = useState(0);
  const [metadata, setMetadata] = useState<HutuoMetadata | null>(null);
  const [category, setCategory] = useState("");
  const [controls, setControls] = useState<HutuoCategoryControls | null>(null);
  const [controlError, setControlError] = useState("");
  const [company, setCompany] = useState("厦门");
  const [warehouse, setWarehouse] = useState("");
  const [pallets, setPallets] = useState<string[]>([]);
  const [industry, setIndustry] = useState("男装");
  const [season, setSeason] = useState("");
  const [style, setStyle] = useState("");
  const [technology, setTechnology] = useState("");
  const [ageState, setAgeState] = useState("");
  const [fork, setFork] = useState("0");
  const [articleNo, setArticleNo] = useState(() => sanitizeHutuoArticleNo(item.canonicalId));
  const [productName, setProductName] = useState(item.title);
  const [supplierQuery, setSupplierQuery] = useState("");
  const [supplierOptions, setSupplierOptions] = useState<HutuoSupplier[]>([]);
  const [supplierName, setSupplierName] = useState("");
  const [supplierAb, setSupplierAb] = useState("");
  const [talkCost, setTalkCost] = useState(String(item.supplyPriceYuan ?? item.sourcePriceYuan ?? 50));
  const [supplyCycle, setSupplyCycle] = useState("7");
  const [colorRows, setColorRows] = useState<ColorRow[]>([{ name: "常规色", colorNo: "", colorPic: "", remark: "" }]);
  const [colorStatus, setColorStatus] = useState<Record<number, string>>({});
  const [sizeType, setSizeType] = useState("国际码");
  const [sizeCategories, setSizeCategories] = useState<string[]>([...defaultSizes]);
  const [sizeEntry, setSizeEntry] = useState("");
  const [materials, setMaterials] = useState<MaterialRow[]>([{ name: "棉", rate: "100" }]);
  const [mainImages, setMainImages] = useState<string[]>([]);
  const [detailImages, setDetailImages] = useState<string[]>([]);
  const [notes, setNotes] = useState(item.notes ?? "");
  const [dynamicValues, setDynamicValues] = useState<Record<string, string>>({});
  const [crawlerId, setCrawlerId] = useState(item.hutuoExternalId ?? "");
  const [crawlerMessage, setCrawlerMessage] = useState("");
  const [crawlerWarning, setCrawlerWarning] = useState(false);
  const [polling, setPolling] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState("");
  const [supplierBusy, setSupplierBusy] = useState(false);
  const stopPoll = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const totalMaterialRate = materials.reduce((sum, row) => sum + (Number(row.rate) || 0), 0);
  const sizesDictionaryKey = sizeType === "国际码" ? "international_code" : sizeType === "数值码" ? "numerical_code" : "universal_code";
  const sizeOptions = dictionaryOptions(metadata?.dictionaries[sizesDictionaryKey]);
  const warehouseOptions = dictionaryOptions(metadata?.dictionaries.warehouse_infos);
  const palletOptions = dictionaryOptions(metadata?.dictionaries.pallet_infos);
  const categoryRows = metadata?.categories ?? [];

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { stopPoll.current = true; element?.close(); };
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setMetadata(null);
    setError("");
    void api.hutuoMetadata().then(value => {
      if (!active) return;
      setMetadata(value);
      setCompany(value.defaults.company || "厦门");
      setWarehouse(value.defaults.storeHouse || "");
      setPallets(value.defaults.pallet ? [value.defaults.pallet] : []);
      setIndustry(value.defaults.industry || "男装");
      const matching = value.categories.find(row => (row.categoryName ?? row.name) === item.category);
      setCategory(current => value.categories.some(row => row.name === current) ? current : matching?.name ?? "");
    }).catch(cause => { if (active) setError(cause instanceof Error ? cause.message : "互拓字典加载失败"); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [item.category, accountRevision]);

  useEffect(() => {
    if (!category) { setControls(null); return; }
    let active = true;
    setControlError("");
    setControls(null);
    void api.hutuoCategoryControls(category).then(value => { if (active) setControls(value); })
      .catch(cause => { if (active) { setControls(null); setControlError(cause instanceof Error ? cause.message : "类别属性加载失败"); } });
    return () => { active = false; };
  }, [category, accountRevision]);

  useEffect(() => {
    const query = supplierQuery.trim();
    setSupplierBusy(false);
    if (!query || supplierName === query) { setSupplierOptions([]); return; }
    let active = true;
    const timer = setTimeout(() => {
      setSupplierBusy(true);
      void api.hutuoSuppliers(query).then(rows => { if (active) setSupplierOptions(rows); })
        .catch(() => { if (active) setSupplierOptions([]); }).finally(() => { if (active) setSupplierBusy(false); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [supplierQuery, supplierName]);

  function updateColor(index: number, key: keyof ColorRow, value: string) {
    setColorRows(rows => rows.map((row, rowIndex) => rowIndex === index ? { ...row, [key]: value, ...(key === "name" ? { colorNo: "" } : {}) } : row));
  }

  async function matchColor(index: number) {
    const row = colorRows[index];
    if (!row?.name.trim()) return;
    setColorStatus(status => ({ ...status, [index]: "正在查询颜色库" }));
    try {
      const candidates = await api.hutuoColors(row.name.trim());
      const exact = candidates.find(candidate => candidate.colorName.trim() === row.name.trim());
      const colorNo = exact?.colorId ?? exact?.colorNo;
      if (colorNo == null || colorNo === "") {
        updateColor(index, "colorNo", "");
        setColorStatus(status => ({ ...status, [index]: "未找到名称完全一致的颜色" }));
      } else {
        updateColor(index, "colorNo", String(colorNo));
        setColorStatus(status => ({ ...status, [index]: "已绑定颜色编号 " + colorNo }));
      }
    } catch (cause) { setColorStatus(status => ({ ...status, [index]: cause instanceof Error ? cause.message : "颜色查询失败" })); }
  }

  function prefillCrawler(detail: HutuoCrawlerDetail) {
    const parsed = detail.parsedProductData ?? {};
    const get = (...keys: string[]) => keys.map(key => parsed[key]).find(value => value !== undefined && value !== null && value !== "");
    const title = text(get("title", "product_name", "productName")) || text(detail.title);
    if (title) setProductName(title);
    const foundCategory = text(get("product_type_name", "productTypeName", "categoryTypeName"));
    if (foundCategory && categoryRows.some(row => (row.categoryName ?? row.name) === foundCategory)) setCategory(foundCategory);
    const foundSeason = text(get("season")); if (foundSeason) setSeason(foundSeason);
    const foundStyle = text(get("style")); if (foundStyle) setStyle(foundStyle);
    const foundIndustry = text(get("industry")); if (foundIndustry) setIndustry(foundIndustry);
    const foundTechnology = text(get("technology")); if (foundTechnology) setTechnology(foundTechnology);
    const foundMaterial = listOf(get("material"));
    const foundRates = listOf(get("material_rate", "materialRate"));
    if (foundMaterial.length) setMaterials(foundMaterial.map((name, index) => ({ name, rate: foundRates[index] ?? (foundMaterial.length === 1 ? "100" : "") })));
    const collectionColors = get("collection_colors", "collectionColors", "colors");
    if (Array.isArray(collectionColors) && collectionColors.length) setColorRows(collectionColors.map(row => ({
      name: typeof row === "object" && row ? text((row as Record<string, unknown>).colorName ?? (row as Record<string, unknown>).name ?? (row as Record<string, unknown>).color) : text(row),
      colorNo: "", colorPic: typeof row === "object" && row ? imageUrls((row as Record<string, unknown>).colorPic, (row as Record<string, unknown>).color_pic, (row as Record<string, unknown>).image, (row as Record<string, unknown>).url)[0] ?? "" : "", remark: typeof row === "object" && row ? text((row as Record<string, unknown>).remark) : "",
    })).filter(row => row.name));
    else { const names = listOf(collectionColors); if (names.length) setColorRows(names.map(name => ({ name, colorNo: "", colorPic: "", remark: "" }))); }
    const foundSizes = listOf(get("collection_sizes", "collectionSizes", "size_category", "sizeCategory"));
    if (foundSizes.length) setSizeCategories(foundSizes);
    const foundSizeType = text(get("size_type", "sizeType")); if (["国际码", "通用码", "数值码"].includes(foundSizeType)) setSizeType(foundSizeType);
    const originals = detail.originalImages;
    const mains = imageUrls(get("main_pic11", "mainPic11", "main_pic", "mainPic", "public_pic", "publicPicInfo", "suit_pic_info", "suitPicInfo"), originals);
    const details = imageUrls(get("detail_pic", "detailPic", "main_pic34", "mainPic34", "public_pic", "publicPicInfo", "suit_pic_info", "suitPicInfo"), originals);
    if (mains.length) setMainImages(mains);
    if (details.length) setDetailImages(details.filter(url => !mains.includes(url)));
    const foundArticle = text(get("article_no", "articleNo")); if (foundArticle) setArticleNo(sanitizeHutuoArticleNo(foundArticle));
    const foundNotes = text(get("remark", "notes", "note")); if (foundNotes) setNotes(foundNotes);
    setCrawlerWarning(false);
    setCrawlerMessage("抓取资料已填入表单，请核对类别、供应商与颜色编号后提交");
  }

  async function pollCrawler(externalId: string, repeated: boolean) {
    stopPoll.current = false;
    setPolling(repeated);
    setCrawlerWarning(false);
    setCrawlerMessage(repeated ? "正在等待互拓抓取结果" : "正在刷新抓取结果");
    try {
      const attempts = repeated ? 10 : 1;
      for (let attempt = 0; attempt < attempts; attempt++) {
        if (stopPoll.current) { setCrawlerMessage("已停止等待，可稍后刷新抓取结果"); return; }
        const detail = await api.getHutuoCrawlerDetail(externalId);
        if (detail.status === "READY") { prefillCrawler(detail); return; }
        if (detail.status === "FAILED" || detail.status === "NOT_FOUND") {
          setCrawlerWarning(true);
          setCrawlerMessage("互拓抓取失败或暂未找到结果，你仍可直接补齐资料并提交互拓 ERP");
          return;
        }
        if (attempt + 1 < attempts) await pause(2500);
      }
      setCrawlerWarning(true);
      setCrawlerMessage("互拓抓取暂未就绪，你仍可直接补齐资料并提交互拓 ERP");
    } catch (cause) {
      setCrawlerWarning(true);
      setCrawlerMessage(formatCrawlerError(cause) + '，你仍可直接下方补齐资料并提交互拓 ERP');
    } finally { setPolling(false); }
  }

  async function startCrawler() {
    if (!item.productUrl) return;
    setError(""); setReceipt(""); setCrawlerWarning(false); setCrawlerMessage("正在发起互拓抓取");
    try {
      const result = await api.submitHutuoCrawler({ url: item.productUrl, articleNo, supplierName, itemId: item.id });
      setCrawlerId(result.externalId);
      await pollCrawler(result.externalId, true);
    } catch (cause) {
      setCrawlerWarning(true);
      setCrawlerMessage(formatCrawlerError(cause) + '，你仍可直接下方补齐资料并提交互拓 ERP');
    }
  }

  function addSize() {
    const next = sizeEntry.trim();
    if (next && !sizeCategories.includes(next)) setSizeCategories(current => [...current, next]);
    setSizeEntry("");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(""); setReceipt("");
    if (!articleNo) return setError("货号清理后为空，请输入英文或数字货号");
    if (!category) return setError("请选择互拓类别");
    const selectedCategory = categoryRows.find(row => (row.categoryName ?? row.name) === category);
    if (!selectedCategory?.categoryAb && !selectedCategory?.categoryCode) return setError("当前类别缺少互拓类别缩写，请重新加载类别列表");
    if (!supplierName || !supplierAb) return setError("请从内部供应商搜索结果中选定供应商");
    if (!warehouse || !pallets.length) return setError("请填写仓库和货盘");
    if (!colorRows.length || colorRows.some(row => !row.name || !row.colorNo)) return setError("请为每个颜色完成颜色库匹配");
    if (!sizeCategories.length || !sizeType) return setError("请填写尺码类型和尺码明细");
    if (!materials.length || materials.some(row => !row.name || !Number.isFinite(Number(row.rate))) || Math.abs(totalMaterialRate - 100) > 0.001) return setError("材质成分比例合计必须为 100%");
    if (!mainImages.length && !item.cachedImageFilename) return setError("请提供至少一张主图，或使用工作台缓存主图");
    const missingControl = (controls?.dynamicControls ?? []).find(control => control.required && !text(dynamicValues[control.field]));
    if (missingControl) return setError("请填写类别必填属性：" + missingControl.field);
    setBusy(true);
    try {
      const suitPicInfo = mainImages.length ? mainImages.map((url, index) => ({ mainPic: url, suitPic: detailImages[index] ?? url })) : [{ mainPic: "", suitPic: "" }];
      const payload: Record<string, unknown> = {
        itemId: item.id, articleNo, productName, productType: text(selectedCategory?.categoryAb ?? selectedCategory?.categoryCode),
        productTypeName: category, categoryAb: selectedCategory?.categoryAb ?? selectedCategory?.categoryCode ?? "",
        storeHouse: warehouse, supplierName, supplierAb, pallet: pallets.join(","), company,
        talkCost: Number(talkCost), supplyCycle: Number(supplyCycle), fork: Number(fork), industry, season, style, technology, ageState,
        colors: colorRows.map(row => row.name), colorNo: colorRows.map(row => row.colorNo), colorPic: colorRows.map(row => row.colorPic), colorRemark: colorRows.map(row => row.remark),
        sizeType, sizeCategory: sizeCategories, material: materials.map(row => row.name), materialRate: materials.map(row => row.rate),
        mainPic: mainImages[0] ?? "", mainPic11: mainImages.join(","), detailPic: detailImages.join(","), suitPic: detailImages.join(","), suitPicInfo,
        notes, extendedAttributes: dynamicValues,
        ...(mainImages.length === 0 && item.cachedImageFilename ? { localCachedCoverFilename: item.cachedImageFilename } : {}),
        idempotencyKey: crypto.randomUUID(),
      };
      const result = await api.createHutuoDraft(payload);
      setReceipt(result.target === "pool"
        ? "已直接提交至互拓产品池（待审核" + (result.productId ? "，产品 ID：" + result.productId : "") + "），请通知内部人员在互拓「待审核产品」中审核"
        : "已提交至互拓草稿箱（草稿 ID：" + result.draftId + "），请通知内部人员在互拓草稿箱核对并转换到产品池");
      onPushed?.();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "提交互拓 ERP 失败"); }
    finally { setBusy(false); }
  }

  function dictionaryField(label: string, dictType: string, value: string, onChange: (value: string) => void) {
    const options = dictionaryOptions(metadata?.dictionaries[dictType]);
    return <label key={dictType}>{label}{options.length ? <select className="input" value={value} onChange={event => onChange(event.target.value)}><option value="">请选择</option>{options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select> : <input className="input" value={value} onChange={event => onChange(event.target.value)} />}</label>;
  }

  return <><dialog ref={dialog} className="hutuo-draft-dialog" aria-labelledby={headingId} onCancel={event => { event.preventDefault(); if (!busy && !polling) onClose(); }}>
    <form className="hutuo-draft-form" onSubmit={submit}>
      <header className="hutuo-draft-header"><div><span className="eyebrow">互拓 ERP</span><h2 id={headingId}>推送到互拓 ERP（草稿箱 / 产品池）</h2></div><button className="icon-button" type="button" aria-label="关闭" disabled={busy || polling} onClick={onClose}><X size={20} /></button></header>
      <div className="hutuo-draft-content">
        <HutuoAccountStatus binding={binding} unavailable={unavailable} disabled={busy || polling} onOpen={() => setAccountOpen(true)} />
        <p className="muted">若当前互拓环境未部署草稿箱，系统将自动提交至产品池（待审核状态）</p>
        {item.hutuoProductId && <div className="inline-banner">已推互拓产品池（待审核{item.hutuoProductId !== "SUBMITTED" ? "，ID：" + item.hutuoProductId : ""}），可修改资料重新推送</div>}
        {item.hutuoDraftId && <div className="inline-banner">已推互拓草稿箱（草稿 ID：{item.hutuoDraftId}），可修改资料重新推送</div>}
        <section className="hutuo-crawler-block"><div className="pdd-title-row"><strong>调用互拓爬商品</strong><div className="pdd-actions"><button className="button secondary" type="button" disabled={busy || polling || !item.productUrl} onClick={() => void startCrawler()}><Search size={15} />发起互拓抓取</button>{crawlerId && <button className="button secondary" type="button" disabled={busy || polling} onClick={() => void pollCrawler(crawlerId, true)}><RefreshCw size={15} />刷新抓取结果</button>}{polling && <button className="button ghost" type="button" onClick={() => { stopPoll.current = true; }}>停止</button>}</div></div><a className="hutuo-product-link" href={item.productUrl} target="_blank" rel="noreferrer">{item.productUrl}<ExternalLink size={13} /></a>{crawlerId && <span className="muted">抓取编号：{crawlerId}</span>}{crawlerMessage && <p className={crawlerWarning ? "warning hutuo-crawler-warning" : "success"} role="status">{crawlerMessage}</p>}</section>
        {loading ? <p className="loading">正在加载互拓类别与字典…</p> : <fieldset disabled={busy}>
          <div className="hutuo-form-grid">
            <label>商品名称<input className="input" value={productName} onChange={event => setProductName(event.target.value)} /></label>
            <label>货号<input className="input" value={articleNo} maxLength={40} onChange={event => setArticleNo(sanitizeHutuoArticleNo(event.target.value))} /><small>只保留英文、数字和 /，最多 40 位</small></label>
            <label>互拓类别<select className="input" value={category} onChange={event => { setCategory(event.target.value); setDynamicValues({}); }}><option value="">请选择互拓类别</option>{categoryRows.map(row => <option key={String(row.id ?? row.name)} value={row.name ?? ""}>{row.categoryName ?? row.name}</option>)}</select></label>
            <label>默认公司<select className="input" value={company} onChange={event => setCompany(event.target.value)}>{["厦门", "杭州", "杭州厦门", "广州", "广州厦门"].map(value => <option key={value}>{value}</option>)}</select></label>
            <label>仓库<select className="input" value={warehouse} onChange={event => setWarehouse(event.target.value)}><option value="">请选择仓库</option>{warehouseOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
            <label>货盘（可多选）<select className="input hutuo-multi-select" multiple value={pallets} onChange={event => setPallets(Array.from(event.target.selectedOptions, option => option.value))}>{palletOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
            <label className="hutuo-supplier-field">内部供应商搜索<input className="input" value={supplierName || supplierQuery} placeholder="输入名称搜索内部供应商" onChange={event => { setSupplierName(""); setSupplierAb(""); setSupplierQuery(event.target.value); }} />{supplierBusy && <small>正在搜索供应商…</small>}{supplierOptions.length > 0 && <div className="hutuo-supplier-options">{supplierOptions.map((supplier, index) => <button type="button" key={String(supplier.id ?? index)} onClick={() => { const name = text(supplier.name ?? supplier.supplierName); const abbreviation = text(supplier.supplierAb ?? supplier.supplierAbbr ?? supplier.abbreviation); setSupplierName(name); setSupplierAb(abbreviation); setSupplierQuery(name); setSupplierOptions([]); }}>{text(supplier.name ?? supplier.supplierName)} · {text(supplier.supplierAb ?? supplier.supplierAbbr ?? supplier.abbreviation)}</button>)}</div>}<small>{supplierName ? "已选供应商缩写：" + supplierAb : "必须从互拓供应商查询结果中选择"}</small></label>
            <label>买手成本<input className="input" type="number" min="0" step="0.01" value={talkCost} onChange={event => setTalkCost(event.target.value)} /></label>
            <label>供货周期（天）<input className="input" type="number" min="0" step="1" value={supplyCycle} onChange={event => setSupplyCycle(event.target.value)} /></label>
            <label>商品类型<select className="input" value={fork} onChange={event => setFork(event.target.value)}><option value="0">公版</option><option value="1">专版</option><option value="2">二开</option></select></label>
            {dictionaryField("行业", "industry", industry, setIndustry)}
            {dictionaryField("季节", "season", season, setSeason)}
            {dictionaryField("风格", "product_style", style, setStyle)}
            {dictionaryField("工艺", "technology_infos", technology, setTechnology)}
            {dictionaryField("推荐年龄", "ages", ageState, setAgeState)}
          </div>
          {category && <section className="hutuo-dynamic-fields"><h3>类别必填与扩展属性</h3>{controlError && <p className="warning">{controlError}</p>}{controls?.dynamicControls.length ? <div className="hutuo-form-grid">{controls.dynamicControls.map(control => {
            const options = optionsFromControl(control.option);
            return <label key={control.field}>{control.field}{control.required && <b className="required-mark"> *</b>}{options.length ? <select className="input" value={dynamicValues[control.field] ?? ""} onChange={event => setDynamicValues(current => ({ ...current, [control.field]: event.target.value }))}><option value="">请选择</option>{options.map(value => <option key={value}>{value}</option>)}</select> : <input className="input" value={dynamicValues[control.field] ?? ""} onChange={event => setDynamicValues(current => ({ ...current, [control.field]: event.target.value }))} />}</label>;
          })}</div> : !controlError && <p className="muted">当前类别没有额外属性要求</p>}</section>}
          <section className="hutuo-form-section"><div className="pdd-title-row"><h3>颜色与互拓颜色库</h3><button className="button secondary" type="button" onClick={() => setColorRows(rows => [...rows, { name: "", colorNo: "", colorPic: "", remark: "" }])}><Plus size={14} />增加颜色</button></div>{colorRows.map((row, index) => <div className="hutuo-color-row" key={index}><input className="input" aria-label="颜色名称" value={row.name} placeholder="颜色名称" onChange={event => updateColor(index, "name", event.target.value)} /><input className="input" aria-label="颜色编号" value={row.colorNo} readOnly placeholder="颜色编号" /><input className="input" aria-label="颜色图片 URL" value={row.colorPic} placeholder="颜色图 URL（可空）" onChange={event => updateColor(index, "colorPic", event.target.value)} /><input className="input" aria-label="颜色备注" value={row.remark} placeholder="备注" onChange={event => updateColor(index, "remark", event.target.value)} /><button className="button secondary" type="button" onClick={() => void matchColor(index)}>一键匹配</button>{colorRows.length > 1 && <button className="icon-button" type="button" aria-label="移除颜色" onClick={() => setColorRows(rows => rows.filter((_, rowIndex) => rowIndex !== index))}><X size={15} /></button>}<small className={row.colorNo ? "success-text" : "warning-text"}>{colorStatus[index] || (row.colorNo ? "已匹配" : "尚未匹配，不能提交")}</small></div>)}</section>
          <section className="hutuo-form-section"><h3>尺码与材质</h3><div className="hutuo-form-grid"><label>尺码类型<select className="input" value={sizeType} onChange={event => setSizeType(event.target.value)}><option>国际码</option><option>通用码</option><option>数值码</option></select></label><label>添加尺码<span className="hutuo-inline-entry"><input className="input" value={sizeEntry} onChange={event => setSizeEntry(event.target.value)} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); addSize(); } }} /><button className="button secondary" type="button" onClick={addSize}>添加</button></span></label></div>{sizeOptions.length > 0 && <div className="hutuo-check-list">{sizeOptions.map(option => <label key={option.value}><input type="checkbox" checked={sizeCategories.includes(option.value)} onChange={event => setSizeCategories(current => event.target.checked ? [...current, option.value] : current.filter(value => value !== option.value))} />{option.label}</label>)}</div>}<div className="pdd-tag-list">{sizeCategories.map(value => <span className="chip" key={value}>{value}<button className="icon-button" type="button" aria-label={"移除尺码 " + value} onClick={() => setSizeCategories(current => current.filter(size => size !== value))}><X size={12} /></button></span>)}</div><div className="hutuo-materials">{materials.map((row, index) => <div className="hutuo-material-row" key={index}><input className="input" aria-label="材料成分" value={row.name} placeholder="材料成分" onChange={event => setMaterials(current => current.map((entry, i) => i === index ? { ...entry, name: event.target.value } : entry))} /><input className="input" aria-label="材料占比" type="number" min="0" max="100" step="0.01" value={row.rate} onChange={event => setMaterials(current => current.map((entry, i) => i === index ? { ...entry, rate: event.target.value } : entry))} /><span>%</span>{materials.length > 1 && <button className="icon-button" type="button" aria-label="移除材料" onClick={() => setMaterials(current => current.filter((_, i) => i !== index))}><X size={14} /></button>}</div>)}<div className={Math.abs(totalMaterialRate - 100) < 0.001 ? "success-text" : "warning-text"}>成分占比合计：{totalMaterialRate}%（需为 100%）<button className="button ghost" type="button" onClick={() => setMaterials(current => [...current, { name: "", rate: "" }])}><Plus size={13} />增加成分</button></div></div></section>
          <section className="hutuo-form-section"><h3>主图与详情图</h3><label>主图 URL（每行一条）<textarea className="input" rows={3} value={mainImages.join("\n")} onChange={event => setMainImages(imageUrls(event.target.value))} placeholder="抓取结果会自动带入，也可粘贴图片 URL" /></label><label>详情图 URL（每行一条）<textarea className="input" rows={3} value={detailImages.join("\n")} onChange={event => setDetailImages(imageUrls(event.target.value))} placeholder="可粘贴详情图 URL" /></label>{!mainImages.length && item.cachedImageFilename && <div className="muted">将使用工作台缓存主图：{item.cachedImageFilename}</div>}<div className="hutuo-image-preview">{[...mainImages, ...detailImages].slice(0, 12).map(url => <img key={url} src={url} alt="互拓商品素材预览" loading="lazy" />)}</div></section>
          <label className="hutuo-notes">备注<textarea className="input" rows={2} value={notes} onChange={event => setNotes(event.target.value)} /></label>
        </fieldset>}
        {item.hutuoProductId ? <span className="hutuo-draft-badge">{item.hutuoProductId === "SUBMITTED" ? "互拓产品池（待审核）" : "互拓产品池 #" + item.hutuoProductId}</span> : item.hutuoDraftId && <span className="hutuo-draft-badge">互拓草稿 #{item.hutuoDraftId}</span>}
        {error && <p className="error" role="alert">{error}</p>}
        {receipt && <p className="success hutuo-receipt" role="status">{receipt}</p>}
      </div>
      <footer className="hutuo-draft-footer"><span className="muted">成分占比 {totalMaterialRate}% · 已匹配颜色 {colorRows.filter(row => row.colorNo).length}/{colorRows.length}</span><div className="pdd-actions"><button className="button ghost" type="button" disabled={busy || polling} onClick={onClose}>关闭</button><button className="button primary" type="submit" disabled={busy || loading || polling}>{busy ? "正在提交…" : "提交到互拓 ERP"}</button></div></footer>
    </form>
  </dialog>
  {accountOpen && <HutuoAccountModal initialBinding={binding ?? undefined} onClose={changed => {
    setAccountOpen(false);
    if (!changed) return;
    setBinding(changed);
    setSupplierOptions([]);
    setSupplierBusy(false);
    setSupplierName('');
    setSupplierAb('');
    setCrawlerMessage('');
    setReceipt('');
    setAccountRevision(value => value + 1);
  }} />}</>;
}