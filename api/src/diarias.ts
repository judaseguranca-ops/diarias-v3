import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Injectable, NotFoundException, Param, Post, Put,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Not, Repository } from 'typeorm';
import { ADM, empresasDe, Me, Roles } from './auth';
import { Arquivo, Auditoria, Colaborador, Diaria, Posto, User } from './entities';
import { NotificarService } from './notificar';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
// posição da etapa no fluxo: 0 lançamento, 1 realização, 2 aprovação (gerência), 3 pagamento
const ETAPA: any = { RASCUNHO: 0, AGUARDANDO_REALIZACAO: 1, AGUARDANDO_GERENCIA: 2, REPROVADA: 2, AGUARDANDO_PAGAMENTO: 3 };
const FORMAS = ['PIX', 'Transferência', 'Dinheiro', 'Outro'];
const fmtData = (d: string) => d.split('-').reverse().join('/');
const numero = (n: number) => '#' + String(n || 0).padStart(6, '0');

function distM(a: number, b: number, c: number, d: number) {
  const R = 6371000, t = (x: number) => (x * Math.PI) / 180;
  const dl = t(c - a), dn = t(d - b);
  const h = Math.sin(dl / 2) ** 2 + Math.cos(t(a)) * Math.cos(t(c)) * Math.sin(dn / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

@Injectable()
export class DiariasService {
  constructor(@InjectRepository(Diaria) private repo: Repository<Diaria>, private nt: NotificarService) {}

  listar(u: User) {
    if (u.role === 'colaborador') {
      if (!u.colaboradorId) return Promise.resolve([]);
      return this.repo.find({ where: { colaboradorId: u.colaboradorId, status: Not('RASCUNHO') }, order: { criadoEm: 'DESC' } });
    }
    return this.repo.find({ where: { empresaId: In(empresasDe(u)) }, order: { criadoEm: 'DESC' }, take: 1000 });
  }

  /* ---------- avisos ---------- */
  private avisarColaborador(d: Diaria) {
    return this.nt.paraColaborador(d.colaboradorId, {
      tipo: 'diaria', titulo: 'Nova diária disponível para você',
      texto: `${fmtData(d.data)}, ${d.horaIni} às ${d.horaFim}, ${d.postoNome}`, diariaId: d.id,
    });
  }
  private avisarGerencia(d: Diaria) {
    return this.nt.paraPerfis(['gerente'], d.empresaId, {
      tipo: 'gerencia', titulo: 'Diária aguardando sua conferência',
      texto: `${numero(d.numero)}, ${d.colaboradorNome}, ${d.postoNome}. Confira as selfies.`, diariaId: d.id,
    });
  }

  private acesso(u: User, d: Diaria) {
    if (u.role === 'colaborador') { if (d.colaboradorId !== u.colaboradorId) throw new ForbiddenException(); }
    else if (!empresasDe(u).includes(d.empresaId)) throw new ForbiddenException('Empresa não permitida.');
  }
  private ev(u: User, acao: string, ts: number, extra?: any) {
    const e: any = { ts, uid: u.id, nome: u.nome, papel: u.role, acao };
    Object.keys(extra || {}).forEach((k) => { if (extra[k] !== undefined) e[k] = extra[k]; });
    return e;
  }
  private log(m: EntityManager, u: User, acao: string, d: Diaria, detalhe?: string, interv?: boolean) {
    return m.save(Auditoria, {
      ts: Date.now(), uid: u.id, nome: u.nome, papel: u.role, acao, diariaId: d.id, numero: d.numero,
      empresaId: d.empresaId, detalhe: detalhe || '', interv: !!interv,
    } as any);
  }

  /** Para onde vai a diária quando a supervisão a envia (primeiro envio ou reenvio após reprovação). */
  private destinoEnvio(d: Diaria, refazerSelfies: boolean) {
    const volta = d.status === 'REPROVADA';
    const limpa = volta && refazerSelfies === true;
    if (volta && d.selfieFim && !limpa) {
      return { novo: 'AGUARDANDO_GERENCIA', texto: 'Corrigiu e reenviou para a gerência', campos: {} as any, avisa: 'gerencia' };
    }
    const campos: any = limpa ? { selfieInicio: null, selfieFim: null, revisaoMotivo: null, realizadoEm: null, aprovadoEm: null } : {};
    return { novo: 'AGUARDANDO_REALIZACAO', texto: volta ? 'Corrigiu e devolveu ao colaborador' : 'Enviou ao colaborador', campos, avisa: 'colaborador' };
  }

  private async preencher(m: EntityManager, u: User, b: any) {
    const empresaId = String(b.empresaId || '');
    if (!empresasDe(u).includes(empresaId)) throw new ForbiddenException('Empresa não permitida.');
    if (!UUID.test(String(b.colaboradorId)) || !UUID.test(String(b.postoId))) throw new BadRequestException('Colaborador ou posto inválido.');
    const c = await m.findOne(Colaborador, { where: { id: b.colaboradorId, empresaId, ativo: true } });
    const p = await m.findOne(Posto, { where: { id: b.postoId, empresaId, ativo: true } });
    if (!c || !p) throw new BadRequestException('Colaborador ou posto inválido para esta empresa.');
    const vu = Number(b.valorUnit), q = Number(b.qtd);
    if (!(vu > 0) || !(q >= 1) || !Number.isInteger(q)) throw new BadRequestException('Informe valor e quantidade válidos.');
    if (!DATA.test(String(b.data)) || isNaN(Date.parse(b.data))) throw new BadRequestException('Data inválida.');
    if (!HORA.test(String(b.horaIni)) || !HORA.test(String(b.horaFim))) throw new BadRequestException('Horários inválidos.');
    const motivo = String(b.motivo || '').trim();
    if (!motivo) throw new BadRequestException('Informe o motivo.');
    const ids = (Array.isArray(b.anexos) ? b.anexos : []).map(String).filter((x: string) => UUID.test(x)).slice(0, 5);
    const arqs = ids.length ? await m.find(Arquivo, { where: { id: In(ids) } }) : [];
    return {
      empresaId, colaboradorId: c.id, colaboradorNome: c.nome, colaboradorDoc: c.matricula || '',
      postoId: p.id, postoNome: p.nome, cidade: p.cidade || '',
      postoGeo: p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng, raio: p.raio || 300 } : null,
      data: b.data, horaIni: b.horaIni, horaFim: b.horaFim, tipo: String(b.tipo || 'Outro').slice(0, 60),
      motivo: motivo.slice(0, 300), valorUnit: vu, qtd: q, total: Math.round(vu * q * 100) / 100,
      obs: String(b.obs || '').slice(0, 1000),
      anexos: arqs.map((a) => ({ k: 'f', id: a.id, nome: a.nome, t: a.mime })),
    };
  }

  async criar(u: User, b: any) {
    const d = await this.repo.manager.transaction(async (m) => {
      const c = await this.preencher(m, u, b);
      const [{ n }] = await m.query("SELECT nextval('diaria_numero_seq') AS n");
      const ts = Date.now();
      const env = !!b.enviar && u.role === 'supervisao';
      const hist = [this.ev(u, 'Criou a diária', ts)];
      if (env) hist.push(this.ev(u, 'Enviou ao colaborador', ts));
      const nova = m.create(Diaria, {
        ...c, numero: Number(n), supervisorId: u.id, supervisorNome: u.nome, reprovacoes: 0,
        criadoEm: ts, atualizadoEm: ts, status: env ? 'AGUARDANDO_REALIZACAO' : 'RASCUNHO', historico: hist,
      } as any);
      await m.save(nova);
      await this.log(m, u, env ? 'Criou e enviou ao colaborador' : 'Criou rascunho', nova);
      return nova;
    });
    if (d.status === 'AGUARDANDO_REALIZACAO') await this.avisarColaborador(d);
    return d;
  }

  async editar(u: User, id: string, b: any) {
    if (!UUID.test(id)) throw new NotFoundException('Diária não encontrada.');
    let aviso = '';
    const r = await this.repo.manager.transaction(async (m) => {
      const d = await m.findOne(Diaria, { where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!d) throw new NotFoundException('Diária não encontrada.');
      this.acesso(u, d);
      if (!['supervisao', ...ADM].includes(u.role)) throw new ForbiddenException();
      if (!['RASCUNHO', 'REPROVADA'].includes(d.status)) throw new ConflictException('Esta diária não pode mais ser editada.');
      Object.assign(d, await this.preencher(m, u, { ...b, empresaId: d.empresaId }));
      const ts = Date.now();
      d.atualizadoEm = ts;
      if (b.enviar && u.role === 'supervisao') {
        const x = this.destinoEnvio(d, b.refazerSelfies === true);
        Object.assign(d, x.campos);
        d.historico = [...d.historico, this.ev(u, x.texto, ts)];
        d.status = x.novo; aviso = x.avisa;
      }
      await m.save(d);
      await this.log(m, u, 'Editou a diária', d);
      return d;
    });
    if (aviso === 'colaborador') await this.avisarColaborador(r);
    if (aviso === 'gerencia') await this.avisarGerencia(r);
    return r;
  }

  async acao(u: User, id: string, acao: string, b: any) {
    if (!UUID.test(id)) throw new NotFoundException('Diária não encontrada.');
    let evento: () => Promise<any> = null;
    const r = await this.repo.manager.transaction(async (m) => {
      const d = await m.findOne(Diaria, { where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!d) throw new NotFoundException('Diária não encontrada.');
      this.acesso(u, d);
      const role = u.role, adm = ADM.includes(role), ts = Date.now();
      const quando = (normal: string) => {
        if (role === normal) return false;
        if (adm) return true;
        throw new ForbiddenException('Seu perfil não pode executar esta ação.');
      };
      const interv = (i: boolean) => {
        if (!i) return undefined;
        const t = String(b.interv || '').trim();
        if (t.length < 5) throw new BadRequestException('Informe a justificativa da intervenção.');
        return t.slice(0, 300);
      };
      const status = (...s: string[]) => {
        if (!s.includes(d.status)) throw new ConflictException('Esta diária já foi atualizada por outra pessoa. Atualize a tela.');
      };
      const motivo = () => {
        const t = String(b.motivo || '').trim();
        if (t.length < 5) throw new BadRequestException('Informe o motivo.');
        return t.slice(0, 300);
      };
      let novo = d.status, texto = '', extra: any = {}, campos: any = {};

      switch (acao) {
        case 'enviar': {
          status('RASCUNHO', 'REPROVADA');
          extra.interv = interv(quando('supervisao'));
          const x = this.destinoEnvio(d, b.refazerSelfies === true);
          novo = x.novo; texto = x.texto; campos = x.campos;
          evento = () => (x.avisa === 'gerencia' ? this.avisarGerencia(d) : this.avisarColaborador(d));
          break;
        }
        case 'excluir': {
          status('RASCUNHO');
          const iv = interv(quando('supervisao'));
          await m.delete(Diaria, { id });
          await this.log(m, u, 'Excluiu rascunho', d, iv, !!iv);
          return { ok: true };
        }
        case 'aprovar': {
          status('AGUARDANDO_GERENCIA');
          extra.interv = interv(quando('gerente'));
          texto = 'Aprovou a diária (selfies conferidas)'; novo = 'AGUARDANDO_PAGAMENTO'; campos.aprovadoEm = ts;
          break;
        }
        case 'reprovar': {
          status('AGUARDANDO_GERENCIA');
          extra.interv = interv(quando('gerente'));
          extra.motivo = motivo();
          texto = 'Reprovou a diária'; novo = 'REPROVADA'; campos.reprovacoes = (d.reprovacoes || 0) + 1;
          break;
        }
        case 'realizada': {
          // a supervisão finaliza no lugar do colaborador (ex.: sem celular); justificativa obrigatória
          status('AGUARDANDO_REALIZACAO');
          extra.interv = interv(quando('supervisao'));
          const j = String(b.justificativa || b.semSelfie || '').trim();
          if (j.length < 5) throw new BadRequestException('Informe a justificativa para finalizar pelo colaborador.');
          campos.confirmSemSelfie = j.slice(0, 300);
          campos.realizadoEm = ts;
          campos.revisaoMotivo = 'Finalizada pela supervisão, sem a conclusão do colaborador.';
          texto = 'Finalizou a diária pelo colaborador e enviou para a gerência'; novo = 'AGUARDANDO_GERENCIA';
          evento = () => this.avisarGerencia(d);
          break;
        }
        case 'naorealizada':
        case 'cancelar': {
          if (acao === 'naorealizada') { status('AGUARDANDO_REALIZACAO'); extra.interv = interv(quando('supervisao')); }
          else if (role === 'supervisao') { status('REPROVADA'); }
          else {
            if (!adm) throw new ForbiddenException('Seu perfil não pode cancelar a diária nesta etapa.');
            status('AGUARDANDO_GERENCIA', 'REPROVADA', 'AGUARDANDO_REALIZACAO', 'AGUARDANDO_PAGAMENTO');
            extra.interv = interv(true);
          }
          const mo = motivo(); extra.motivo = mo;
          texto = acao === 'naorealizada' ? 'Marcou como não realizada e cancelou' : 'Cancelou a diária';
          novo = 'CANCELADA';
          campos = { canceladaEm: ts, motivoCancelamento: mo, etapaCancelada: ETAPA[d.status] };
          break;
        }
        case 'selfie_inicio':
        case 'selfie_fim': {
          if (role !== 'colaborador') throw new ForbiddenException('Somente o colaborador envia a selfie.');
          status('AGUARDANDO_REALIZACAO');
          const fim = acao === 'selfie_fim';
          const f = UUID.test(String(b.fileId)) ? await m.findOne(Arquivo, { where: { id: b.fileId, enviadoPor: u.id } }) : null;
          if (!f || !f.mime.startsWith('image/')) throw new BadRequestException('Selfie inválida. Tire a foto novamente.');
          const tem = b.lat != null && b.lng != null && b.lat !== '' && b.lng !== '';
          const lat = Number(b.lat), lng = Number(b.lng);
          const geoOk = tem && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
          let dist: number = null, dentro: boolean = null;
          if (geoOk && d.postoGeo && d.postoGeo.lat != null) {
            dist = Math.round(distM(lat, lng, d.postoGeo.lat, d.postoGeo.lng));
            dentro = dist <= (d.postoGeo.raio || 300);
          }
          const s = {
            ref: { k: 'f', id: f.id, nome: f.nome, t: f.mime }, ts, lat: geoOk ? lat : null, lng: geoOk ? lng : null,
            acc: geoOk && Number.isFinite(Number(b.acc)) ? Math.round(Number(b.acc)) : null, dist, dentro,
            device: String(b.device || '').slice(0, 40),
          };
          if (!fim) { texto = 'Enviou a selfie de início'; campos.selfieInicio = s; break; }
          // selfie de fim: finaliza a diária e envia automaticamente à gerência, com alertas para a conferência
          campos.selfieFim = s; campos.realizadoEm = ts; campos.realizadoAuto = false;
          const ini = d.selfieInicio;
          const postoTemGeo = !!(d.postoGeo && d.postoGeo.lat != null);
          const semGeo = (x: any) => postoTemGeo && x && x.dist == null;
          const alertas: string[] = [];
          if (!ini) alertas.push('não há selfie de início');
          else if (ini.dentro === false) alertas.push('selfie de início fora da área do posto');
          if (s.dentro === false) alertas.push('selfie de fim fora da área do posto');
          if ((ini && semGeo(ini)) || semGeo(s)) alertas.push('selfie sem localização para conferir o posto');
          campos.revisaoMotivo = alertas.length ? 'Atenção: ' + alertas.join('; ') + '.' : null;
          texto = 'Enviou a selfie de fim e finalizou a diária'; novo = 'AGUARDANDO_GERENCIA';
          evento = () => this.avisarGerencia(d);
          break;
        }
        case 'pagar': {
          status('AGUARDANDO_PAGAMENTO');
          extra.interv = interv(quando('financeiro'));
          const v = Number(b.valor);
          if (!(v > 0)) throw new BadRequestException('Informe o valor pago.');
          if (!DATA.test(String(b.data))) throw new BadRequestException('Informe a data do pagamento.');
          if (!FORMAS.includes(b.forma)) throw new BadRequestException('Forma de pagamento inválida.');
          const f = UUID.test(String(b.comprovanteId)) ? await m.findOne(Arquivo, { where: { id: b.comprovanteId } }) : null;
          if (!f) throw new BadRequestException('Anexe o comprovante de pagamento.');
          campos.pagamento = {
            data: b.data, valor: v, forma: b.forma, banco: String(b.banco || '').slice(0, 80), obs: String(b.obs || '').slice(0, 300),
            comprovante: { k: 'f', id: f.id, nome: f.nome, t: f.mime }, pagoPor: u.nome,
          };
          campos.pagoEm = ts;
          texto = 'Registrou o pagamento e anexou o comprovante'; novo = 'FINALIZADA';
          break;
        }
        default:
          throw new BadRequestException('Ação desconhecida.');
      }

      Object.assign(d, campos, { status: novo, atualizadoEm: ts, historico: [...d.historico, this.ev(u, texto, ts, extra)] });
      await m.save(d);
      await this.log(m, u, texto, d, extra.motivo || extra.interv, !!extra.interv);
      return d;
    });
    if (evento) await evento().catch(() => null);
    return r;
  }
}

@Controller('diarias')
export class DiariasController {
  constructor(private s: DiariasService) {}
  @Post() @Roles('supervisao', 'administrativo', 'administrador')
  criar(@Me() u: User, @Body() b: any) { return this.s.criar(u, b || {}); }
  @Put(':id') @Roles('supervisao', 'administrativo', 'administrador')
  editar(@Me() u: User, @Param('id') id: string, @Body() b: any) { return this.s.editar(u, id, b || {}); }
  @Post(':id/acoes/:acao')
  acao(@Me() u: User, @Param('id') id: string, @Param('acao') a: string, @Body() b: any) { return this.s.acao(u, id, a, b || {}); }
}
