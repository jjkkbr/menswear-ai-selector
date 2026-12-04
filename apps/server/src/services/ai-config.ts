import path from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { config } from '../config.js';

export interface StoredAiConfig { apiKey?: string | null; apiKeyFile?: string | null; flashModel?: string | null; proModel?: string | null; updatedAt?: string; }
export type AiConfigSource = 'runtime_key' | 'runtime_file' | 'env_key' | 'env_file' | 'none';
export function defaultAiConfigPath(dbPath = config.dbPath) { return path.join(path.dirname(dbPath), 'ai-config.json'); }
export function extractKeyFromText(raw: string): string | null {
  const text = raw.trim(); if (!text) return null;
  const lines = text.split(/\r?\n/); const nonEmpty = lines.filter(line => line.trim() && !line.trim().startsWith('#'));
  if (nonEmpty.length === 1 && !nonEmpty[0]!.includes('=')) return nonEmpty[0]!.trim();
  let fallback: string | null = null;
  for (const line of lines) { const value = line.trim(); if (!value || value.startsWith('#')) continue; if (!fallback) fallback = value;
    const match = value.match(/^[A-Za-z_][A-Za-z0-9_]*\s*=\s*(.*)$/); if (match) { let key = match[1]!.trim(); if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) key = key.slice(1, -1).trim(); if (key) return key; }
  }
  return fallback;
}
export function maskKey(key: string | null) { if (!key) return null; return key.length <= 8 ? '****' : `${key.slice(0, 4)}****${key.slice(-4)}`; }
async function storedConfig(file: string): Promise<StoredAiConfig> { try { return JSON.parse(await readFile(file, 'utf8')) as StoredAiConfig; } catch { return {}; } }
async function readKeyFile(file: string | null | undefined) { if (!file?.trim()) return { key: null as string | null, readable: false, error: null as string | null }; try { const key = extractKeyFromText(await readFile(file.trim(), 'utf8')); return { key, readable: true, error: key ? null : '密钥文件为空或未找到密钥' }; } catch (error) { return { key: null, readable: false, error: error instanceof Error ? error.message : '无法读取密钥文件' }; } }
export async function resolveDeepseekRuntimeConfig(aiConfigPath = defaultAiConfigPath()) {
  const stored = await storedConfig(aiConfigPath); let apiKey: string | null = null, source: AiConfigSource = 'none'; let keyFileReadable: boolean | undefined, keyFileError: string | null | undefined;
  if (stored.apiKey?.trim()) { apiKey = stored.apiKey.trim(); source = 'runtime_key'; }
  else if (stored.apiKeyFile?.trim()) { const result = await readKeyFile(stored.apiKeyFile); keyFileReadable = result.readable; keyFileError = result.error; if (result.key) { apiKey = result.key; source = 'runtime_file'; } }
  if (!apiKey && process.env.DEEPSEEK_API_KEY?.trim()) { apiKey = process.env.DEEPSEEK_API_KEY.trim(); source = 'env_key'; }
  else if (!apiKey && process.env.DEEPSEEK_API_KEY_FILE?.trim()) { const result = await readKeyFile(process.env.DEEPSEEK_API_KEY_FILE); keyFileReadable = result.readable; keyFileError = result.error; if (result.key) { apiKey = result.key; source = 'env_file'; } }
  return { configured: Boolean(apiKey), apiKey, source, keyHint: maskKey(apiKey), apiKeyFile: stored.apiKeyFile?.trim() || null, flashModel: stored.flashModel?.trim() || config.flashModel, proModel: stored.proModel?.trim() || config.proModel, updatedAt: stored.updatedAt, keyFileReadable, keyFileError };
}
export async function getPublicAiConfig(file = defaultAiConfigPath()) { const { configured, source, keyHint, apiKeyFile, flashModel, proModel, updatedAt } = await resolveDeepseekRuntimeConfig(file); return { configured, source, keyHint, apiKeyFile, flashModel, proModel, updatedAt }; }
export async function saveAiConfig(file: string, patch: { apiKey?: string | null; apiKeyFile?: string | null; flashModel?: string | null; proModel?: string | null; clearSavedKey?: boolean }) {
  const value = await storedConfig(file); if (patch.clearSavedKey) { delete value.apiKey; delete value.apiKeyFile; }
  else { const key = typeof patch.apiKey === 'string' ? patch.apiKey.trim() : patch.apiKey; const keyFile = typeof patch.apiKeyFile === 'string' ? patch.apiKeyFile.trim() : patch.apiKeyFile;
    if (patch.apiKey !== undefined) { if (key) { value.apiKey = key; if (!keyFile) delete value.apiKeyFile; } else delete value.apiKey; }
    if (patch.apiKeyFile !== undefined) { if (keyFile) { value.apiKeyFile = keyFile; if (!key) delete value.apiKey; } else if (!key) delete value.apiKeyFile; }
  }
  if (patch.flashModel !== undefined) { const model = patch.flashModel?.trim(); if (model) value.flashModel = model; else delete value.flashModel; }
  if (patch.proModel !== undefined) { const model = patch.proModel?.trim(); if (model) value.proModel = model; else delete value.proModel; }
  value.updatedAt = new Date().toISOString(); await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, JSON.stringify(value, null, 2), 'utf8'); return getPublicAiConfig(file);
}
export async function testDeepseekConnection(file = defaultAiConfigPath(), override?: { apiKey?: string | null; apiKeyFile?: string | null; flashModel?: string | null; proModel?: string | null }) {
  let runtime = await resolveDeepseekRuntimeConfig(file);
  if (override && (override.apiKey?.trim() || override.apiKeyFile?.trim())) {
    const key = override.apiKey?.trim(); const keyFile = override.apiKeyFile?.trim();
    if (key) runtime = { ...runtime, apiKey: key, configured: true, source: 'runtime_key', keyHint: maskKey(key) };
    else { const result = await readKeyFile(keyFile); runtime = { ...runtime, apiKey: result.key, configured: Boolean(result.key), source: result.key ? 'runtime_file' : 'none', keyHint: maskKey(result.key), apiKeyFile: keyFile ?? null }; }
  }
  if (override?.flashModel?.trim()) runtime.flashModel = override.flashModel.trim(); if (override?.proModel?.trim()) runtime.proModel = override.proModel.trim();
  if (!runtime.apiKey) return { ok: false, status: null, message: '请先配置 DeepSeek API Key', availableModels: [] as string[], testedSource: runtime.source, keyHint: runtime.keyHint };
  try { const response = await fetch('https://api.deepseek.com/models', { headers: { authorization: `Bearer ${runtime.apiKey}` }, signal: AbortSignal.timeout(10000) }); const body = await response.json().catch(() => null) as { data?: Array<{ id?: string }> } | null; if (!response.ok) return { ok: false, status: response.status, message: `DeepSeek 返回 HTTP ${response.status}`, availableModels: [] as string[], testedSource: runtime.source, keyHint: runtime.keyHint }; const availableModels = body?.data?.map(item => item.id).filter((id): id is string => Boolean(id)) ?? []; return { ok: true, status: response.status, message: '连接成功', availableModels, testedSource: runtime.source, keyHint: runtime.keyHint }; }
  catch { return { ok: false, status: null, message: '连接 DeepSeek 失败，请检查网络或密钥文件', availableModels: [] as string[], testedSource: runtime.source, keyHint: runtime.keyHint }; }
}
