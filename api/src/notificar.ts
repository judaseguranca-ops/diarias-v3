import { Body, Controller, Injectable, OnModuleDestroy, OnModuleInit, Post } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as fs from 'fs';
import { In, Repository } from 'typeorm';
import { Me } from './auth';
import { Diaria, Dispositivo, Notificacao, User } from './entities';

export interface Aviso { tipo: string; titulo: string; texto: string; diariaId?: string; chamadoId?: string }
const HORA = 3600000;

@Injectable()
export class NotificarService implements OnModuleInit, OnModuleDestroy {
  private fb: any = null;
  private timer: any = null;
  constructor(
    @InjectRepository(Notificacao) private notifs: Repository<Notificacao>,
    @InjectRepository(Dispositivo) private disp: Repository<Dispositivo>,
    @InjectRepository(User) private users: Repository<User>,
    @InjectRepository(Diaria) private diarias: Repository<Diaria>,
  ) {}

  onModuleInit() {
    this.iniciarFirebase();
    this.timer = setInterval(() => this.lembretes().catch((e) => console.warn('lembretes:', e.message)), 60000);
  }
  onModuleDestroy() { clearInterval(this.timer); }

  /* ---------- push (Firebase) opcional ---------- */
  private iniciarFirebase() {
    try {
      const raw = (process.env.FIREBASE_SERVICE_ACCOUNT || '').trim();
      if (!raw) { console.log('Push desativado (FIREBASE_SERVICE_ACCOUNT não definido). Os avisos aparecem dentro do sistema.'); return; }
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const admin = require('firebase-admin');
      const cred = JSON.parse(raw.startsWith('{') ? raw : fs.readFileSync(raw, 'utf8'));
      if (!admin.apps.length) admin.initializeApp({ credential: admin.credential.cert(cred) });
      this.fb = admin;
      console.log('Push (Firebase) ativado.');
    } catch (e) { console.warn('Push desativado:', e.message); }
  }
  private async push(ids: string[], n: Aviso) {
    if (!this.fb || !ids.length) return;
    const toks = await this.disp.find({ where: { userId: In(ids) } });
    if (!toks.length) return;
    try {
      const data: any = { tipo: n.tipo };
      if (n.diariaId) data.diariaId = n.diariaId;
      if (n.chamadoId) data.chamadoId = n.chamadoId;
      const r = await this.fb.messaging().sendEachForMulticast({
        tokens: toks.map((t) => t.token), notification: { title: n.titulo, body: n.texto }, data,
        android: { priority: 'high', notification: { sound: 'default' } }, apns: { payload: { aps: { sound: 'default' } } },
      });
      const ruins: string[] = [];
      r.responses.forEach((x: any, i: number) => {
        const c = x.error && x.error.code;
        if (!x.success && (c === 'messaging/registration-token-not-registered' || c === 'messaging/invalid-registration-token')) ruins.push(toks[i].token);
      });
      if (ruins.length) await this.disp.delete({ token: In(ruins) });
    } catch (e) { console.warn('push:', e.message); }
  }

  /* ---------- envio ---------- */
  async paraUsuarios(ids: string[], n: Aviso) {
    if (!ids.length) return;
    try {
      const ts = Date.now();
      await this.notifs.save(ids.map((userId) => this.notifs.create({
        userId, ts, tipo: n.tipo, titulo: n.titulo, texto: n.texto, diariaId: n.diariaId || null, chamadoId: n.chamadoId || null, lida: false,
      })));
      await this.push(ids, n);
    } catch (e) { console.warn('notificar:', e.message); }
  }
  async paraColaborador(colaboradorId: string, n: Aviso) {
    try {
      const us = await this.users.find({ where: { colaboradorId, ativo: true } });
      await this.paraUsuarios(us.map((u) => u.id), n);
    } catch (e) { console.warn('notificar:', e.message); }
  }
  async paraPerfis(roles: string[], empresaId: string | null, n: Aviso, exceto?: string) {
    try {
      const us = await this.users.find({ where: { role: In(roles), ativo: true } });
      const ids = us
        .filter((u) => u.id !== exceto && (u.role === 'administrador' || !empresaId || (u.empresas || []).includes(empresaId)))
        .map((u) => u.id);
      await this.paraUsuarios(ids, n);
    } catch (e) { console.warn('notificar:', e.message); }
  }

  /* ---------- lembretes de selfie (a cada minuto) ---------- */
  async lembretes() {
    const agora = Date.now();
    const off = process.env.TZ_OFFSET || '-03:00'; // Palmas/TO e Brasília
    const ds = await this.diarias.find({ where: { status: 'AGUARDANDO_REALIZACAO' } });
    for (const d of ds) {
      const ini = Date.parse(`${d.data}T${d.horaIni}:00${off}`);
      let fim = Date.parse(`${d.data}T${d.horaFim}:00${off}`);
      if (isNaN(ini) || isNaN(fim)) continue;
      if (fim <= ini) fim += 24 * HORA; // turno que vira a noite
      if (!d.lembreteInicio && !d.selfieInicio && agora >= ini && agora < ini + 12 * HORA) {
        await this.diarias.update({ id: d.id }, { lembreteInicio: agora });
        await this.paraColaborador(d.colaboradorId, { tipo: 'selfie_inicio', titulo: 'Hora da selfie de início', texto: `Chegou ao posto ${d.postoNome}? Tire a selfie de início da diária.`, diariaId: d.id });
      }
      if (!d.lembreteFim && !d.selfieFim && agora >= fim && agora < fim + 12 * HORA) {
        await this.diarias.update({ id: d.id }, { lembreteFim: agora });
        await this.paraColaborador(d.colaboradorId, { tipo: 'selfie_fim', titulo: 'Hora da selfie de fim', texto: `Terminou a diária em ${d.postoNome}? Tire a selfie de fim para finalizar.`, diariaId: d.id });
      }
    }
  }
}

@Controller('notificacoes')
export class NotificacoesController {
  constructor(@InjectRepository(Notificacao) private repo: Repository<Notificacao>) {}
  @Post('lidas')
  async lidas(@Me() u: User, @Body() b: any) {
    const ids = Array.isArray(b && b.ids) ? b.ids.map(String).slice(0, 200) : null;
    if (ids && ids.length) await this.repo.update({ userId: u.id, id: In(ids) }, { lida: true });
    else await this.repo.update({ userId: u.id, lida: false }, { lida: true });
    return { ok: true };
  }
}

@Controller('dispositivos')
export class DispositivosController {
  constructor(@InjectRepository(Dispositivo) private repo: Repository<Dispositivo>) {}
  @Post()
  async registrar(@Me() u: User, @Body() b: any) {
    const token = String((b && b.token) || '').slice(0, 400);
    if (token.length < 20) return { ok: false };
    const ex = await this.repo.findOne({ where: { token } });
    if (ex) { ex.userId = u.id; ex.ts = Date.now(); await this.repo.save(ex); }
    else await this.repo.save(this.repo.create({ userId: u.id, token, plataforma: String((b && b.plataforma) || '').slice(0, 20), ts: Date.now() }));
    return { ok: true };
  }
  @Post('remover')
  async remover(@Me() u: User, @Body() b: any) {
    await this.repo.delete({ userId: u.id, token: String((b && b.token) || '') });
    return { ok: true };
  }
}
