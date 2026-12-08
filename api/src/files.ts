import {
  BadRequestException, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Res, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import { join } from 'path';
import { Repository } from 'typeorm';
import { Me } from './auth';
import { Arquivo, Diaria, User } from './entities';

export const UPLOAD_DIR = process.env.UPLOAD_DIR || join(process.cwd(), 'uploads');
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

@Controller('files')
export class FilesController {
  constructor(
    @InjectRepository(Arquivo) private files: Repository<Arquivo>,
    @InjectRepository(Diaria) private diarias: Repository<Diaria>,
  ) {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  }

  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 8 * 1024 * 1024 } }))
  async enviar(@Me() u: User, @UploadedFile() f: Express.Multer.File) {
    if (!f) throw new BadRequestException('Arquivo não enviado.');
    const mime = detectar(f.buffer);
    if (!mime) throw new BadRequestException('Formato não aceito. Envie PDF, JPG ou PNG.');
    const id = randomUUID();
    await fs.promises.writeFile(join(UPLOAD_DIR, id), f.buffer);
    const nome = String(f.originalname || 'arquivo').slice(0, 120);
    await this.files.save(this.files.create({ id, nome, mime, enviadoPor: u.id, ts: Date.now() }));
    return { id, nome, t: mime };
  }

  @Get(':id')
  async baixar(@Me() u: User, @Param('id') id: string, @Res() res: any) {
    const f = UUID.test(id) ? await this.files.findOne({ where: { id } }) : null;
    if (!f) throw new NotFoundException('Arquivo não encontrado.');
    if (u.role === 'colaborador' && f.enviadoPor !== u.id) {
      const n = await this.diarias.createQueryBuilder('d')
        .where('d.colaboradorId = :c', { c: u.colaboradorId })
        .andWhere(`(d.selfie->'ref'->>'id' = :f OR d.pagamento->'comprovante'->>'id' = :f OR d.anexos @> CAST(:arr AS jsonb))`,
          { f: id, arr: JSON.stringify([{ id }]) })
        .getCount();
      if (!n) throw new ForbiddenException('Sem acesso a este arquivo.');
    }
    const caminho = join(UPLOAD_DIR, f.id);
    if (!fs.existsSync(caminho)) throw new NotFoundException('Arquivo não encontrado.');
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('Content-Disposition', 'inline');
    fs.createReadStream(caminho).pipe(res);
  }
}
