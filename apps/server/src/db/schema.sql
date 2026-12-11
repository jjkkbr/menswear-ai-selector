PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,username TEXT UNIQUE NOT NULL,display_name TEXT NOT NULL,role TEXT NOT NULL DEFAULT 'OPERATOR',password_hash TEXT NOT NULL,disabled INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS user_hutuo_bindings(
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  username TEXT NOT NULL,
  password_enc TEXT NOT NULL,
  nickname TEXT,
  last_test_at TEXT,
  last_test_status TEXT,
  last_test_message TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS user_sessions(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires_at TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id);
CREATE TABLE IF NOT EXISTS selection_items(id TEXT PRIMARY KEY,canonical_id TEXT UNIQUE NOT NULL,platform TEXT NOT NULL,platform_item_id TEXT,product_url TEXT NOT NULL,title TEXT NOT NULL,shop_name TEXT NOT NULL DEFAULT '',shop_url TEXT NOT NULL DEFAULT '',category TEXT NOT NULL DEFAULT '男装',source_price_yuan REAL,supply_price_yuan REAL,supply_url_1688 TEXT,pdd_competitor_price_yuan REAL,target_pdd_price_yuan REAL,image_url TEXT,cached_image_filename TEXT,seven_day_sales INTEGER NOT NULL DEFAULT 0,thirty_day_sales INTEGER NOT NULL DEFAULT 0,total_sales INTEGER NOT NULL DEFAULT 0,review_count INTEGER NOT NULL DEFAULT 0,review_freshness TEXT NOT NULL DEFAULT 'UNKNOWN',review_snippets_json TEXT NOT NULL DEFAULT '[]',menswear_tags_json TEXT NOT NULL DEFAULT '{}',pricing_json TEXT NOT NULL DEFAULT '{}',l1_result_json TEXT NOT NULL DEFAULT '{}',ai_report_json TEXT,ai_status TEXT NOT NULL DEFAULT 'PENDING',ai_error TEXT,overall_score INTEGER NOT NULL DEFAULT 0,recommendation_tier TEXT NOT NULL DEFAULT 'NEEDS_DATA',status TEXT NOT NULL DEFAULT 'NEW',notes TEXT NOT NULL DEFAULT '',discovered_at TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,owner_user_id TEXT NOT NULL DEFAULT 'admin-default',
  pdd_draft_status TEXT NOT NULL DEFAULT 'NONE',
  pdd_draft_url TEXT,
  pdd_draft_saved_at TEXT,
  hutuo_draft_id TEXT,
  hutuo_external_id TEXT,
  hutuo_product_id TEXT,
  hutuo_product_no TEXT,
  hutuo_pushed_at TEXT
);
DROP INDEX IF EXISTS idx_items_platform_item;
CREATE UNIQUE INDEX IF NOT EXISTS idx_items_owner_platform_item ON selection_items(owner_user_id,platform,platform_item_id) WHERE platform_item_id IS NOT NULL AND platform_item_id!='';
CREATE INDEX IF NOT EXISTS idx_items_owner_status ON selection_items(owner_user_id,status,discovered_at DESC);
CREATE INDEX IF NOT EXISTS idx_items_platform_item_status ON selection_items(platform,platform_item_id,status);
CREATE INDEX IF NOT EXISTS idx_items_status_score ON selection_items(status,overall_score DESC);CREATE INDEX IF NOT EXISTS idx_items_platform_discovered ON selection_items(platform,discovered_at DESC);
CREATE TABLE IF NOT EXISTS item_snapshots(id TEXT PRIMARY KEY,item_id TEXT NOT NULL REFERENCES selection_items(id) ON DELETE CASCADE,source_price_yuan REAL,seven_day_sales INTEGER NOT NULL,thirty_day_sales INTEGER NOT NULL,total_sales INTEGER NOT NULL,review_count INTEGER NOT NULL,captured_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS item_sources(id TEXT PRIMARY KEY,item_id TEXT NOT NULL REFERENCES selection_items(id) ON DELETE CASCADE,platform TEXT NOT NULL,url TEXT NOT NULL,title TEXT NOT NULL DEFAULT '',price_yuan REAL,shop_name TEXT NOT NULL DEFAULT '',note TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS monitored_shops(id TEXT PRIMARY KEY,platform TEXT NOT NULL,shop_name TEXT NOT NULL,shop_url TEXT NOT NULL,style_tags_json TEXT NOT NULL DEFAULT '[]',enabled INTEGER NOT NULL DEFAULT 1,notes TEXT NOT NULL DEFAULT '',last_patrolled_at TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS operator_decisions(id TEXT PRIMARY KEY,item_id TEXT NOT NULL REFERENCES selection_items(id) ON DELETE CASCADE,action TEXT NOT NULL,reason_tags_json TEXT NOT NULL DEFAULT '[]',note TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,operator_name TEXT NOT NULL DEFAULT '',owner_user_id TEXT NOT NULL DEFAULT 'admin-default');
CREATE TABLE IF NOT EXISTS selection_rules(id TEXT PRIMARY KEY,config_json TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sourcing_jobs(id TEXT PRIMARY KEY, brief TEXT NOT NULL, platform TEXT NOT NULL DEFAULT 'taobao', target_count INTEGER NOT NULL DEFAULT 30, auto_evaluate_limit INTEGER NOT NULL DEFAULT 12, auto_evaluate_depth TEXT NOT NULL DEFAULT 'FLASH', status TEXT NOT NULL DEFAULT 'QUEUED', planner_source TEXT NOT NULL DEFAULT 'fallback', planner_rationale TEXT NOT NULL DEFAULT '', keywords_json TEXT NOT NULL DEFAULT '[]', current_keyword_index INTEGER NOT NULL DEFAULT 0, captured_count INTEGER NOT NULL DEFAULT 0, imported_item_ids_json TEXT NOT NULL DEFAULT '[]', evaluated_count INTEGER NOT NULL DEFAULT 0, evaluation_failed_count INTEGER NOT NULL DEFAULT 0, recommended_count INTEGER NOT NULL DEFAULT 0, pause_reason TEXT, error TEXT, logs_json TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, completed_at TEXT, client_id TEXT, operator_name TEXT NOT NULL DEFAULT '', owner_user_id TEXT NOT NULL DEFAULT 'admin-default');
CREATE INDEX IF NOT EXISTS idx_sourcing_jobs_created ON sourcing_jobs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sourcing_jobs_owner_created ON sourcing_jobs(owner_user_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sourcing_jobs_client_status ON sourcing_jobs(client_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS pdd_drafts(
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES selection_items(id) ON DELETE CASCADE,
  owner_user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  product_code TEXT NOT NULL DEFAULT '',
  group_price_yuan REAL NOT NULL,
  single_price_yuan REAL NOT NULL,
  market_price_yuan REAL NOT NULL,
  stock INTEGER NOT NULL DEFAULT 500,
  colors_json TEXT NOT NULL DEFAULT '[]',
  sizes_json TEXT NOT NULL DEFAULT '[]',
  attributes_json TEXT NOT NULL DEFAULT '{}',
  auto_save_draft INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'IN_PROGRESS',
  pdd_draft_url TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_pdd_drafts_item ON pdd_drafts(item_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pdd_drafts_owner ON pdd_drafts(owner_user_id, created_at DESC);
CREATE TABLE IF NOT EXISTS pdd_draft_assets(
  id TEXT PRIMARY KEY,
  draft_id TEXT NOT NULL REFERENCES pdd_drafts(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  storage_name TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pdd_draft_assets_draft ON pdd_draft_assets(draft_id, role, sort_order ASC);
