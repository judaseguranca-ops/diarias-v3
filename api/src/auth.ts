import {
  BadRequestException, Body, CanActivate, Controller, createParamDecorator, ExecutionContext, ForbiddenException,
  HttpException, Injectable, Post, Req, SetMetadata, UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import { Repository } from 'typeorm';
import { User } from './entities';

export const EMPRESAS = ['juda', 'pentecostal'];
export const PAPEIS = ['colaborador', 'supervisao', 'gerente', 'financeiro', 'administrativo', 'administrador'];
export const ADM = ['administrativo', 'administrador'];
export const CHAMADOS_ROLES = ['supervisao', 'financeiro', 'administrativo', 'administrador'];

export const Roles = (...r: string[]) => SetMetadata('roles', r);
export const Public = () => SetMetadata('public', true);
export const Me = createParamDecorator((_d: any, ctx: ExecutionContext) => ctx.switchToHttp().getRequest().user);

export const empresasDe = (u: User): string[] =>
  u.role === 'administrador' ? EMPRESAS : (u.empresas || []).filter((e) => EMPRESAS.includes(e));
export const cpfLimpo = (v: any) => String(v || '').replace(/\D/g, '');
export const cpfFmt = (c: string) => c.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
export function cpfValido(c: string) {
  if (!/^\d{11}$/.test(c) || /^(\d)\1{10}$/.test(c)) return false;
  const dig = (n: number) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += Number(c[i]) * (n + 1 - i);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dig(9) === Number(c[9]) && dig(10) === Number(c[10]);
}
export const pub = (u: User) => ({
  id: u.id, nome: u.nome, cpf: u.cpf, role: u.role, empresas: u.empresas,
  colaboradorId: u.colaboradorId, ativo: u.ativo, trocarSenha: u.trocarSenha,
});

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private jwt: JwtService,
    private reflector: Reflector,
    @InjectRepository(User) private users: Repository<User>,
  ) {}
  async canActivate(ctx: ExecutionContext) {
    const alvo = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride('public', alvo)) return true;
    const req = ctx.switchToHttp().getRequest();
    const h: string = req.headers.authorization || '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : '';
    let p: any;
    try { p = await this.jwt.verifyAsync(token); } catch { throw new UnauthorizedException('Sessão expirada.'); }
    const u = await this.users.findOne({ where: { id: p.sub } });
    if (!u || !u.ativo) throw new UnauthorizedException('Acesso desativado.');
    if (!u.role) throw new ForbiddenException('Seu acesso ainda não foi liberado pelo administrador.');
    const roles = this.reflector.getAllAndOverride<string[]>('roles', alvo);
    if (roles && !roles.includes(u.role)) throw new ForbiddenException('Seu perfil não tem permissão para esta ação.');
    req.user = u;
    return true;
  }
}

@Controller('auth')
export class AuthController {
  private falhas = new Map<string, { n: number; ate: number }>();
  constructor(private jwt: JwtService, @InjectRepository(User) private users: Repository<User>) {}

  @Public() @Post('login')
  async login(@Body() b: any, @Req() req: any) {
    const cpf = cpfLimpo(b && b.cpf);
    const chave = cpf + '|' + (req.ip || '');
    const f = this.falhas.get(chave);
    if (f && f.n >= 5 && Date.now() < f.ate) throw new HttpException('Muitas tentativas. Aguarde 15 minutos.', 429);
    const u = cpf ? await this.users.findOne({ where: { cpf } }) : null;
    const ok = !!u && u.ativo && (await bcrypt.compare(String((b && b.senha) || ''), u.senhaHash));
    if (!ok) {
      const n = (f && Date.now() < f.ate ? f.n : 0) + 1;
      this.falhas.set(chave, { n, ate: Date.now() + 15 * 60000 });
      throw new UnauthorizedException('CPF ou senha inválidos.');
    }
    this.falhas.delete(chave);
    return { token: await this.jwt.signAsync({ sub: u.id }), user: pub(u) };
  }

  @Post('senha')
  async senha(@Me() u: User, @Body() b: any) {
    const nova = String((b && b.nova) || '');
    if (nova.length < 8) throw new BadRequestException('A nova senha precisa ter ao menos 8 caracteres.');
    if (!(await bcrypt.compare(String((b && b.atual) || ''), u.senhaHash))) throw new BadRequestException('Senha atual incorreta.');
    u.senhaHash = await bcrypt.hash(nova, 10);
    u.trocarSenha = false;
    await this.users.save(u);
    return { ok: true };
  }
}
