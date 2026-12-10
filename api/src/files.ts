import {
  BadGatewayException,
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Post,
  ServiceUnavailableException,
  Param,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { Repository } from 'typeorm';
import { Me } from './auth';
import { Arquivo, Diaria, User } from './entities';

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const STORAGE_BUCKET = process.env.SUPABASE_STORAGE_BUCKET || 'diarias-arquivos';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function detectar(b: Buffer): string | null {
  if (b.length > 12) {
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
    if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
    if (b.slice(0, 4).toString() === '%PDF') return 'application/pdf';
    if (b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP') return 'image/webp';
  }
  return null;
}

function storageConfig() {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new ServiceUnavailableException(
      'Armazenamento de arquivos não configurado no servidor.',
    );
  }
  return {
    url: `${SUPABASE_URL}/storage/v1/object/${encodeURIComponent(STORAGE_BUCKET)}`,
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
    },
  };
}

async function storageUpload(id: string, buffer: Buffer, mime: string) {
  const cfg = storageConfig();
  let response: Response;
  try {
    response = await fetch(`${cfg.url}/${encodeURIComponent(id)}`, {
      method: 'POST',
      headers: {
        ...cfg.headers,
        'Content-Type': mime,
        'x-upsert': 'false',
      },
      body: new Uint8Array(buffer),
    });
  } catch {
    throw new BadGatewayException('Não foi possível conectar ao armazenamento de arquivos.');
  }
  if (!response.ok) {
    // Não devolve detalhes internos nem credenciais do serviço ao navegador.
    throw new BadGatewayException('Falha ao salvar o arquivo no armazenamento permanente.');
  }
}

async function storageDownload(id: string): Promise<Buffer> {
  const cfg = storageConfig();
  let response: Response;
  try {
    response = await fetch(`${cfg.url}/${encodeURIComponent(id)}`, {
      method: 'GET',
      headers: cfg.headers,
    });
  } catch {
    throw new BadGatewayException('Não foi possível conectar ao armazenamento de arquivos.');
  }

  if (response.status === 404) {
    throw new NotFoundException('Arquivo não encontrado no armazenamento.');
  }
  if (!response.ok) {
    throw new BadGatewayException('Falha ao recuperar o arquivo do armazenamento.');
  }
  return Buffer.from(await response.arrayBuffer());
}

async function storageDelete(id: string) {
  const cfg = storageConfig();
  try {
    await fetch(`${cfg.url}/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: cfg.headers,
    });
  } catch {
    // A exclusão de compensação é best-effort; não mascara o erro original.
  }
}

@Controller('files')
export class FilesController {
  constructor(
    @InjectRepository(Arquivo) private files: Repository<Arquivo>,
    @InjectRepository(Diaria) private diarias: Repository<Diaria>,
  ) {}

  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 8 * 1024 * 1024 } }))
  async enviar(@Me() u: User, @UploadedFile() f: Express.Multer.File) {
    if (!f) throw new BadRequestException('Arquivo não enviado.');
    const mime = detectar(f.buffer);
    if (!mime) throw new BadRequestException('Formato não aceito. Envie PDF, JPG, PNG ou WEBP.');

    const id = randomUUID();
    await storageUpload(id, f.buffer, mime);

    const nome = String(f.originalname || 'arquivo').slice(0, 120);
    try {
      await this.files.save(this.files.create({
        id,
        nome,
        mime,
        enviadoPor: u.id,
        ts: Date.now(),
      }));
    } catch {
      await storageDelete(id);
      throw new BadGatewayException('O arquivo foi enviado, mas não foi possível registrar seus dados.');
    }
    return { id, nome, t: mime };
  }

  @Get(':id')
  async baixar(@Me() u: User, @Param('id') id: string, @Res() res: any) {
    const f = UUID.test(id) ? await this.files.findOne({ where: { id } }) : null;
    if (!f) throw new NotFoundException('Arquivo não encontrado.');

    if (u.role === 'colaborador' && f.enviadoPor !== u.id) {
      const n = await this.diarias.createQueryBuilder('d')
        .where('d.colaboradorId = :c', { c: u.colaboradorId })
        .andWhere(
          `(
            d.selfie->'ref'->>'id' = :f
            OR d.selfieInicio->'ref'->>'id' = :f
            OR d.selfieFim->'ref'->>'id' = :f
            OR d.pagamento->'comprovante'->>'id' = :f
            OR d.anexos @> CAST(:arr AS jsonb)
          )`,
          { f: id, arr: JSON.stringify([{ id }]) },
        )
        .getCount();
      if (!n) throw new ForbiddenException('Sem acesso a este arquivo.');
    }

    const conteudo = await storageDownload(f.id);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('Content-Disposition', 'inline');
    res.send(conteudo);
  }
}
