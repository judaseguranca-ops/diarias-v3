import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { join } from 'path';
import { AppModule } from './app.module';

async function main() {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 24) {
    throw new Error('Defina JWT_SECRET no .env (mínimo de 24 caracteres).');
  }
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.set('trust proxy', true);
  app.useBodyParser('json', { limit: '2mb' });
  app.setGlobalPrefix('api');
  const origins = (process.env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  app.enableCors({ origin: origins.length ? origins : true });
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });
  app.useStaticAssets(process.env.WWW_DIR || join(__dirname, '..', '..', 'www'));
  const port = Number(process.env.PORT) || 10000;
await app.listen(port, '0.0.0.0');
console.log(`API no ar na porta ${port}`);
}
main();
