import path from 'node:path';
try { process.loadEnvFile?.(); } catch {}
export const config={host:process.env.HOST??'127.0.0.1',port:Number(process.env.PORT??3100),dbPath:path.resolve(process.env.DB_PATH??'./data/selection.sqlite'),imageDir:path.resolve(process.env.IMAGE_DIR??'./data/images'),corsOrigin:process.env.CORS_ORIGIN??'http://localhost:5173',flashModel:process.env.DEEPSEEK_FLASH_MODEL??'deepseek-flash',proModel:process.env.DEEPSEEK_PRO_MODEL??'deepseek-v4-pro'};
