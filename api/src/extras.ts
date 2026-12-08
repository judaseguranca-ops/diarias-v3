import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, HttpException, NotFoundException, Param, Post, Put, Req,
} from '@nestjs/common';
import { randomInt } from 'crypto';
import * as bcrypt from 'bcryptjs';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ADM, CHAMADOS_ROLES, cpfLimpo, cpfValido, EMPRESAS, empresasDe, Me, Public, Roles } from './auth';
import { NotificarService } from './notificar';
import { Auditoria, Chamado, Colaborador, Config, Diaria, PedidoSenha, User } from './entities';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const txt = (v: any, max: number) => String(v == null ? '' : v).trim().slice(0, max);

/* ============================== CHAMADOS ============================== */
const CATEGORIAS = ['Diária', 'Pagamento', 'Dados cadastrais', 'Acesso ou aplicativo', 'Outro'];
const STATUS = ['ABERTO', 'EM_ANDAMENTO', 'RESOLVIDO'];

@Controller('chamados')
export class ChamadosController {
  constructor(
    @InjectRepository(Chamado) private repo: Repository<Chamado>,
    @InjectRepository(Colaborador) private colabs: Repository<Colaborador>,
    @InjectRepository(Diaria) private diarias: Repository<Diaria>,
    @InjectRepository(Auditoria) private aud: Repository<Auditoria>,
    private nt: NotificarService,
  ) {}

  private acesso(u: User, c: Chamado) {
    if (u.role === 'colaborador') { if (c.colaboradorId !== u.colaboradorId) throw new ForbiddenException(); return; }
    if (!CHAMADOS_ROLES.includes(u.role) || !empresasDe(u).includes(c.empresaId)) throw new ForbiddenException('Sem acesso a este chamado.');
  }
  private log(u: User, c: Chamado, acao: string, detalhe = '') {
    return this.aud.save(this.aud.create({
      ts: Date.now(), uid: u.id, nome: u.nome, papel: u.role, acao: `${acao} (chamado #${c.numero})`, empresaId: c.empresaId, detalhe,
    }));
  }

  @Post() @Roles('colaborador')
  async abrir(@Me() u: User, @Body() b: any) {
    b = b || {};
    if (!u.colaboradorId) throw new BadRequestException('Seu acesso não está vinculado a um cadastro de colaborador. Fale com o administrativo.');
    const col = await this.colabs.findOne({ where: { id: u.colaboradorId } });
    if (!col) throw new BadRequestException('Cadastro de colaborador não encontrado.');
    if (!CATEGORIAS.includes(b.categoria)) throw new BadRequestException('Escolha a categoria do chamado.');
    const assunto = txt(b.assunto, 120), descricao = txt(b.descricao, 2000);
    if (assunto.length < 5) throw new BadRequestException('Informe o assunto (mínimo de 5 letras).');
    if (descricao.length < 10) throw new BadRequestException('Descreva o problema com um pouco mais de detalhe.');
    let diariaId: string = null, diariaNumero: number = null;
    if (b.diariaId) {
      const d = UUID.test(String(b.diariaId)) ? await this.diarias.findOne({ where: { id: b.diariaId, colaboradorId: u.colaboradorId } }) : null;
      if (!d) throw new BadRequestException('Diária inválida.');
      diariaId = d.id; diariaNumero = d.numero;
    }
    const [{ n }] = await this.repo.query("SELECT nextval('chamado_numero_seq') AS n");
    const ts = Date.now();
    const c = await this.repo.save(this.repo.create({
      numero: Number(n), empresaId: col.empresaId, colaboradorId: col.id, colaboradorNome: col.nome, abertoPor: u.id,
      categoria: b.categoria, assunto, diariaId, diariaNumero, status: 'ABERTO', criadoEm: ts, atualizadoEm: ts, resolvidoEm: null,
      mensagens: [{ ts, uid: u.id, nome: u.nome, papel: 'colaborador', texto: descricao }],
    }));
    await this.log(u, c, 'Abriu chamado', assunto);
    await this.nt.paraPerfis(CHAMADOS_ROLES, c.empresaId, { tipo: 'chat', titulo: 'Nova conversa no chat', texto: `${col.nome}: ${assunto}`, chamadoId: c.id });
    return c;
  }

  @Post(':id/mensagens')
  async responder(@Me() u: User, @Param('id') id: string, @Body() b: any) {
    if (!UUID.test(id)) throw new NotFoundException('Chamado não encontrado.');
    const texto = txt(b && b.texto, 2000);
    if (!texto) throw new BadRequestException('Escreva a mensagem.');
    const res = await this.repo.manager.transaction(async (m) => {
      const c = await m.findOne(Chamado, { where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!c) throw new NotFoundException('Chamado não encontrado.');
      this.acesso(u, c);
      if (c.mensagens.length >= 200) throw new ConflictException('Este chamado atingiu o limite de mensagens. Abra um novo chamado.');
      const ts = Date.now();
      c.mensagens = [...c.mensagens, { ts, uid: u.id, nome: u.nome, papel: u.role, texto }];
      if (u.role === 'colaborador') { if (c.status === 'RESOLVIDO') { c.status = 'ABERTO'; c.resolvidoEm = null; } }
      else if (c.status === 'ABERTO') c.status = 'EM_ANDAMENTO';
      c.atualizadoEm = ts;
      return m.save(c);
    });
    if (u.role === 'colaborador') {
      await this.nt.paraPerfis(CHAMADOS_ROLES, res.empresaId, { tipo: 'chat', titulo: 'Nova mensagem no chat', texto: `${res.colaboradorNome}: ${texto.slice(0, 90)}`, chamadoId: res.id }, u.id);
    } else {
      await this.nt.paraColaborador(res.colaboradorId, { tipo: 'chat', titulo: 'Resposta da empresa no chat', texto: texto.slice(0, 100), chamadoId: res.id });
    }
    return res;
  }

  @Post(':id/status')
  async mudarStatus(@Me() u: User, @Param('id') id: string, @Body() b: any) {
    if (!UUID.test(id)) throw new NotFoundException('Chamado não encontrado.');
    const novo = String(b && b.status);
    if (!STATUS.includes(novo)) throw new BadRequestException('Situação inválida.');
    return this.repo.manager.transaction(async (m) => {
      const c = await m.findOne(Chamado, { where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!c) throw new NotFoundException('Chamado não encontrado.');
      this.acesso(u, c);
      if (u.role === 'colaborador' && novo !== 'RESOLVIDO') throw new ForbiddenException('Você só pode marcar o chamado como resolvido.');
      const ts = Date.now();
      c.status = novo; c.atualizadoEm = ts; c.resolvidoEm = novo === 'RESOLVIDO' ? ts : null;
      c.mensagens = [...c.mensagens, { ts, uid: u.id, nome: u.nome, papel: u.role, sistema: true, texto: novo === 'RESOLVIDO' ? 'Marcou o chamado como resolvido.' : novo === 'EM_ANDAMENTO' ? 'Colocou o chamado em andamento.' : 'Reabriu o chamado.' }];
      const r = await m.save(c);
      await m.save(Auditoria, { ts, uid: u.id, nome: u.nome, papel: u.role, acao: `Chamado #${c.numero}: ${novo}`, empresaId: c.empresaId, detalhe: c.assunto } as any);
      return r;
    });
  }
}

/* ============================== PERSONALIZAÇÃO (logo e nomes) ============================== */
const PADRAO = () => ({
  ver: 0, sistemaNome: 'Diárias', sistemaSub: '', cor: null as string, logo: null as string,
  empresas: {
    juda: { nome: 'Juda Segurança Privada', curto: 'Juda', logo: null as string, cor: null as string },
    pentecostal: { nome: 'Pentecostal Mão de Obra', curto: 'Pentecostal', logo: null as string, cor: null as string },
  } as any,
});
const COR = /^#[0-9a-f]{6}$/i;
const LOGO = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const bad = (m: string): never => { throw new BadRequestException(m); };
const vCor = (v: any) => (v == null || v === '' ? null : COR.test(String(v)) ? String(v) : bad('Cor inválida.'));
const vLogo = (v: any, atual: string) => {
  if (v === undefined) return atual;
  if (v === null || v === '') return null;
  return typeof v === 'string' && v.length <= 450000 && LOGO.test(v) ? v : bad('Logo inválida. Use PNG, JPG ou WEBP pequeno (até uns 300 KB).');
};

@Controller('branding')
export class BrandingController {
  constructor(@InjectRepository(Config) private cfg: Repository<Config>, @InjectRepository(Auditoria) private aud: Repository<Auditoria>) {}

  private async obter() {
    const p = PADRAO();
    const r = await this.cfg.findOne({ where: { chave: 'branding' } });
    const v: any = (r && r.valor) || {};
    const emp: any = {};
    EMPRESAS.forEach((id) => { emp[id] = { ...p.empresas[id], ...((v.empresas || {})[id] || {}) }; });
    return { ...p, ...v, empresas: emp };
  }

  @Public() @Get()
  ler() { return this.obter(); }

  @Put() @Roles('administrador')
  async salvar(@Me() u: User, @Body() b: any) {
    b = b || {};
    const atual: any = await this.obter();
    const novo: any = {
      ver: Date.now(),
      sistemaNome: txt(b.sistemaNome, 40) || 'Diárias',
      sistemaSub: txt(b.sistemaSub, 80),
      cor: vCor(b.cor),
      logo: vLogo(b.logo, atual.logo),
      empresas: {},
    };
    EMPRESAS.forEach((id) => {
      const e = (b.empresas || {})[id] || {};
      const a = atual.empresas[id];
      novo.empresas[id] = {
        nome: txt(e.nome, 80) || a.nome, curto: txt(e.curto, 30) || a.curto,
        logo: vLogo(e.logo, a.logo), cor: e.cor === undefined ? a.cor : vCor(e.cor),
      };
    });
    await this.cfg.save({ chave: 'branding', valor: novo } as any);
    await this.aud.save(this.aud.create({ ts: Date.now(), uid: u.id, nome: u.nome, papel: u.role, acao: 'Alterou a personalização do sistema', detalhe: novo.sistemaNome }));
    return novo;
  }
}

/* ============================== ESQUECI MINHA SENHA ============================== */
const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';

@Controller('senhas')
export class SenhasController {
  private tent = new Map<string, { n: number; ate: number }>();
  constructor(
    @InjectRepository(PedidoSenha) private pedidos: Repository<PedidoSenha>,
    @InjectRepository(User) private users: Repository<User>,
    @InjectRepository(Auditoria) private aud: Repository<Auditoria>,
    private nt: NotificarService,
  ) {}

  /** Público: o colaborador informa o CPF. Não revela se o CPF existe. */
  @Public() @Post('esqueci')
  async esqueci(@Body() b: any, @Req() req: any) {
    const ip = String(req.ip || '');
    const t = this.tent.get(ip);
    if (t && t.n >= 5 && Date.now() < t.ate) throw new HttpException('Muitas solicitações. Tente novamente mais tarde.', 429);
    this.tent.set(ip, { n: (t && Date.now() < t.ate ? t.n : 0) + 1, ate: Date.now() + 3600000 });
    const resposta = { ok: true, mensagem: 'Se o CPF estiver cadastrado, o administrativo foi avisado e vai gerar uma senha provisória para você. Procure-o para receber.' };
    const cpf = cpfLimpo(b && b.cpf);
    if (!cpfValido(cpf)) return resposta;
    const u = await this.users.findOne({ where: { cpf, ativo: true } });
    if (!u || !u.role) return resposta;
    if (!(await this.pedidos.findOne({ where: { userId: u.id, status: 'PENDENTE' } }))) {
      await this.pedidos.save(this.pedidos.create({ userId: u.id, nome: u.nome, ts: Date.now(), status: 'PENDENTE', atendidoPor: null, atendidoEm: null }));
      await this.nt.paraPerfis(['administrativo', 'administrador'], null, { tipo: 'senha', titulo: 'Pedido de nova senha', texto: `${u.nome} pediu uma nova senha.` });
    }
    return resposta;
  }

  private async carregar(me: User, id: string) {
    const p = /^[0-9a-f-]{36}$/i.test(id) ? await this.pedidos.findOne({ where: { id } }) : null;
    if (!p || p.status !== 'PENDENTE') throw new NotFoundException('Pedido não encontrado ou já atendido.');
    const alvo = await this.users.findOne({ where: { id: p.userId } });
    if (!alvo) throw new NotFoundException('Usuário não encontrado.');
    if (me.role !== 'administrador') {
      if (alvo.role !== 'colaborador' || !(alvo.empresas || []).some((e) => empresasDe(me).includes(e))) throw new ForbiddenException('Você só pode atender pedidos de colaboradores das suas empresas.');
    }
    return { p, alvo };
  }

  @Post(':id/atender') @Roles('administrativo', 'administrador')
  async atender(@Me() me: User, @Param('id') id: string) {
    const { p, alvo } = await this.carregar(me, id);
    let senha = '';
    for (let i = 0; i < 8; i++) senha += ALFABETO[randomInt(ALFABETO.length)];
    alvo.senhaHash = await bcrypt.hash(senha, 10);
    alvo.trocarSenha = true;
    await this.users.save(alvo);
    p.status = 'ATENDIDO'; p.atendidoPor = me.id; p.atendidoEm = Date.now();
    await this.pedidos.save(p);
    await this.aud.save(this.aud.create({ ts: Date.now(), uid: me.id, nome: me.nome, papel: me.role, acao: 'Gerou senha provisória para ' + alvo.nome, detalhe: 'Pedido de nova senha' }));
    return { senha, nome: alvo.nome };
  }

  @Post(':id/descartar') @Roles('administrativo', 'administrador')
  async descartar(@Me() me: User, @Param('id') id: string) {
    const { p } = await this.carregar(me, id);
    p.status = 'DESCARTADO'; p.atendidoPor = me.id; p.atendidoEm = Date.now();
    await this.pedidos.save(p);
    return { ok: true };
  }
}
