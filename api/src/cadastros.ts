import {
  BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, Post, Put,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import { In, Repository } from 'typeorm';
import { ADM, CHAMADOS_ROLES, cpfFmt, cpfLimpo, cpfValido, EMPRESAS, empresasDe, Me, PAPEIS, pub, Roles } from './auth';
import { Auditoria, Chamado, Colaborador, Config, Diaria, Notificacao, PedidoSenha, Posto, User } from './entities';
import { DiariasService } from './diarias';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const txt = (v: any, max: number) => String(v == null ? '' : v).trim().slice(0, max);

const ABERTAS = ['RASCUNHO', 'AGUARDANDO_GERENCIA', 'REPROVADA', 'AGUARDANDO_REALIZACAO', 'AGUARDANDO_PAGAMENTO'];

@Controller('colaboradores')
export class ColaboradoresController {
  constructor(
    @InjectRepository(Colaborador) private repo: Repository<Colaborador>,
    @InjectRepository(Diaria) private diarias: Repository<Diaria>,
    @InjectRepository(User) private users: Repository<User>,
    @InjectRepository(Auditoria) private aud: Repository<Auditoria>,
  ) {}

  @Delete(':id') @Roles('administrativo', 'administrador')
  async excluir(@Me() u: User, @Param('id') id: string) {
    const c = UUID.test(id) ? await this.repo.findOne({ where: { id } }) : null;
    if (!c) throw new NotFoundException('Colaborador não encontrado.');
    if (!empresasDe(u).includes(c.empresaId)) throw new ForbiddenException();
    if (c.ativo) throw new BadRequestException('Desative o colaborador antes de excluir.');
    const abertas = await this.diarias.count({ where: { colaboradorId: id, status: In(ABERTAS) } });
    if (abertas) throw new ConflictException(`Este colaborador tem ${abertas} diária(s) em andamento. Conclua ou cancele antes de excluir.`);
    if (await this.users.count({ where: { colaboradorId: id } })) throw new ConflictException('Há um usuário de acesso vinculado a este colaborador. Remova o vínculo em Usuários antes de excluir.');
    await this.repo.delete({ id });
    await this.aud.save(this.aud.create({ ts: Date.now(), uid: u.id, nome: u.nome, papel: u.role, acao: 'Excluiu o colaborador ' + c.nome, empresaId: c.empresaId, detalhe: '' }));
    return { ok: true };
  }


  private validar(u: User, b: any) {
    const nome = txt(b.nome, 120);
    if (nome.length < 3) throw new BadRequestException('Informe o nome do colaborador.');
    if (!empresasDe(u).includes(b.empresaId)) throw new ForbiddenException('Empresa não permitida.');
    const c = cpfLimpo(b.cpf);
    if (c && !cpfValido(c)) throw new BadRequestException('CPF inválido.');
    return { nome, empresaId: b.empresaId, matricula: txt(b.matricula, 30), cpf: c ? cpfFmt(c) : '', telefone: txt(b.telefone, 30), ativo: b.ativo !== false };
  }
  @Post() @Roles('supervisao', 'administrativo', 'administrador')
  criar(@Me() u: User, @Body() b: any) { return this.repo.save(this.repo.create(this.validar(u, b || {}))); }

  @Put(':id') @Roles('supervisao', 'administrativo', 'administrador')
  async editar(@Me() u: User, @Param('id') id: string, @Body() b: any) {
    const c = UUID.test(id) ? await this.repo.findOne({ where: { id } }) : null;
    if (!c) throw new NotFoundException('Colaborador não encontrado.');
    if (!empresasDe(u).includes(c.empresaId)) throw new ForbiddenException();
    return this.repo.save(Object.assign(c, this.validar(u, b || {})));
  }
}

@Controller('postos')
export class PostosController {
  constructor(
    @InjectRepository(Posto) private repo: Repository<Posto>,
    @InjectRepository(Diaria) private diarias: Repository<Diaria>,
    @InjectRepository(Auditoria) private aud: Repository<Auditoria>,
  ) {}

  @Delete(':id') @Roles('administrativo', 'administrador')
  async excluir(@Me() u: User, @Param('id') id: string) {
    const p = UUID.test(id) ? await this.repo.findOne({ where: { id } }) : null;
    if (!p) throw new NotFoundException('Posto não encontrado.');
    if (!empresasDe(u).includes(p.empresaId)) throw new ForbiddenException();
    if (p.ativo) throw new BadRequestException('Desative o posto antes de excluir.');
    const abertas = await this.diarias.count({ where: { postoId: id, status: In(ABERTAS) } });
    if (abertas) throw new ConflictException(`Este posto tem ${abertas} diária(s) em andamento. Conclua ou cancele antes de excluir.`);
    await this.repo.delete({ id });
    await this.aud.save(this.aud.create({ ts: Date.now(), uid: u.id, nome: u.nome, papel: u.role, acao: 'Excluiu o posto ' + p.nome, empresaId: p.empresaId, detalhe: '' }));
    return { ok: true };
  }


  private validar(u: User, b: any) {
    const nome = txt(b.nome, 120);
    if (nome.length < 2) throw new BadRequestException('Informe o nome do posto.');
    if (!empresasDe(u).includes(b.empresaId)) throw new ForbiddenException('Empresa não permitida.');
    const tem = b.lat != null && b.lat !== '' && b.lng != null && b.lng !== '';
    const lat = tem ? Number(b.lat) : null, lng = tem ? Number(b.lng) : null;
    if (tem && (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180)) throw new BadRequestException('Coordenadas inválidas.');
    return { nome, empresaId: b.empresaId, cidade: txt(b.cidade, 80), valorPadrao: Math.max(0, Number(b.valorPadrao) || 0), lat, lng, raio: Math.max(20, parseInt(b.raio) || 300), ativo: b.ativo !== false };
  }
  @Post() @Roles('administrativo', 'administrador')
  criar(@Me() u: User, @Body() b: any) { return this.repo.save(this.repo.create(this.validar(u, b || {}))); }

  @Put(':id') @Roles('administrativo', 'administrador')
  async editar(@Me() u: User, @Param('id') id: string, @Body() b: any) {
    const p = UUID.test(id) ? await this.repo.findOne({ where: { id } }) : null;
    if (!p) throw new NotFoundException('Posto não encontrado.');
    if (!empresasDe(u).includes(p.empresaId)) throw new ForbiddenException();
    return this.repo.save(Object.assign(p, this.validar(u, b || {})));
  }
}

@Controller('usuarios')
@Roles('administrador')
export class UsuariosController {
  constructor(
    @InjectRepository(User) private users: Repository<User>,
    @InjectRepository(Colaborador) private colabs: Repository<Colaborador>,
    @InjectRepository(Auditoria) private aud: Repository<Auditoria>,
  ) {}

  private async dados(b: any, parcial: boolean) {
    const nome = txt(b.nome, 120);
    if (nome.length < 3) throw new BadRequestException('Informe o nome.');
    if (!PAPEIS.includes(b.role)) throw new BadRequestException('Escolha o perfil.');
    let empresas: string[] = (Array.isArray(b.empresas) ? b.empresas : []).filter((e: string) => EMPRESAS.includes(e));
    let colaboradorId: string = null;
    if (b.role === 'colaborador') {
      const c = UUID.test(String(b.colaboradorId)) ? await this.colabs.findOne({ where: { id: b.colaboradorId } }) : null;
      if (!c) throw new BadRequestException('Vincule o cadastro do colaborador.');
      colaboradorId = c.id; empresas = [c.empresaId];
    } else if (b.role !== 'administrador' && !empresas.length) {
      throw new BadRequestException('Escolha ao menos uma empresa.');
    }
    return { nome, role: b.role, empresas, colaboradorId, ativo: b.ativo !== false };
  }

  @Post()
  async criar(@Me() me: User, @Body() b: any) {
    b = b || {};
    const cpf = cpfLimpo(b.cpf);
    if (!cpfValido(cpf)) throw new BadRequestException('CPF inválido.');
    if (await this.users.findOne({ where: { cpf } })) throw new ConflictException('Já existe um usuário com este CPF.');
    const senha = String(b.senha || '');
    if (senha.length < 8) throw new BadRequestException('A senha provisória precisa ter ao menos 8 caracteres.');
    const d = await this.dados(b, false);
    const u = await this.users.save(this.users.create({ ...d, cpf, senhaHash: await bcrypt.hash(senha, 10), trocarSenha: true, criadoEm: Date.now() }));
    await this.aud.save(this.aud.create({ ts: Date.now(), uid: me.id, nome: me.nome, papel: me.role, acao: 'Criou o usuário ' + u.nome, detalhe: d.role }));
    return pub(u);
  }

  @Put(':id')
  async editar(@Me() me: User, @Param('id') id: string, @Body() b: any) {
    b = b || {};
    const u = UUID.test(id) ? await this.users.findOne({ where: { id } }) : null;
    if (!u) throw new NotFoundException('Usuário não encontrado.');
    const d = await this.dados(b, true);
    if (u.id === me.id && (d.role !== 'administrador' || !d.ativo)) throw new BadRequestException('Você não pode remover o seu próprio acesso de administrador.');
    Object.assign(u, d);
    if (b.novaSenha) {
      if (String(b.novaSenha).length < 8) throw new BadRequestException('A nova senha precisa ter ao menos 8 caracteres.');
      u.senhaHash = await bcrypt.hash(String(b.novaSenha), 10);
      u.trocarSenha = true;
    }
    await this.users.save(u);
    await this.aud.save(this.aud.create({ ts: Date.now(), uid: me.id, nome: me.nome, papel: me.role, acao: 'Alterou o usuário ' + u.nome, detalhe: u.role + (u.ativo ? '' : ' (desativado)') + (b.novaSenha ? ' (senha redefinida)' : '') }));
    return pub(u);
  }
}

@Controller()
export class AppController {
  constructor(
    @InjectRepository(Colaborador) private c: Repository<Colaborador>,
    @InjectRepository(Posto) private p: Repository<Posto>,
    @InjectRepository(Auditoria) private a: Repository<Auditoria>,
    @InjectRepository(User) private us: Repository<User>,
    @InjectRepository(Chamado) private ch: Repository<Chamado>,
    @InjectRepository(Config) private cfg: Repository<Config>,
    @InjectRepository(Notificacao) private nf: Repository<Notificacao>,
    @InjectRepository(PedidoSenha) private pe: Repository<PedidoSenha>,
    private d: DiariasService,
  ) {}

  @Get('bootstrap')
  async boot(@Me() u: User) {
    const emp = empresasDe(u);
    const diarias = await this.d.listar(u);
    let colaboradores: Colaborador[] = [], postos: Posto[] = [];
    if (u.role === 'colaborador') {
      colaboradores = u.colaboradorId ? await this.c.find({ where: { id: u.colaboradorId } }) : [];
    } else {
      colaboradores = await this.c.find({ where: { empresaId: In(emp) } });
      postos = await this.p.find({ where: { empresaId: In(emp) } });
    }
    const auditoria = ADM.includes(u.role) ? await this.a.find({ where: { empresaId: In(emp) }, order: { ts: 'DESC' }, take: 300 }) : [];
    const usuarios = u.role === 'administrador' ? (await this.us.find()).map(pub) : [];
    let chamados: Chamado[] = [];
    if (u.role === 'colaborador') {
      if (u.colaboradorId) chamados = await this.ch.find({ where: { colaboradorId: u.colaboradorId }, order: { atualizadoEm: 'DESC' }, take: 200 });
    } else if (CHAMADOS_ROLES.includes(u.role)) {
      chamados = await this.ch.find({ where: { empresaId: In(emp) }, order: { atualizadoEm: 'DESC' }, take: 300 });
    }
    const notificacoes = await this.nf.find({ where: { userId: u.id }, order: { ts: 'DESC' }, take: 40 });
    let pedidosSenha: any[] = [];
    if (ADM.includes(u.role)) {
      const ps = await this.pe.find({ where: { status: 'PENDENTE' }, order: { ts: 'DESC' }, take: 100 });
      if (ps.length) {
        const alvo = new Map<string, User>((await this.us.find({ where: { id: In(ps.map((p) => p.userId)) } })).map((x) => [x.id, x] as [string, User]));
        pedidosSenha = ps
          .filter((p) => { const t = alvo.get(p.userId); return !!t && (u.role === 'administrador' || (t.role === 'colaborador' && (t.empresas || []).some((e) => emp.includes(e)))); })
          .map((p) => ({ id: p.id, nome: p.nome, ts: p.ts, perfil: alvo.get(p.userId).role }));
      }
    }
    const marca = await this.cfg.findOne({ where: { chave: 'branding' } });
    return { me: pub(u), diarias, colaboradores, postos, auditoria, usuarios, chamados, notificacoes, pedidosSenha, brandingVer: (marca && marca.valor && marca.valor.ver) || 0 };
  }
}
