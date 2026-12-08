import { Injectable, Module, OnModuleInit } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import { DataSource, Repository } from 'typeorm';
import { AuthController, AuthGuard, cpfLimpo, EMPRESAS } from './auth';
import { AppController, ColaboradoresController, PostosController, UsuariosController } from './cadastros';
import { DiariasController, DiariasService } from './diarias';
import { Arquivo, Auditoria, Chamado, Colaborador, Config, Diaria, Dispositivo, Notificacao, PedidoSenha, Posto, User } from './entities';
import { FilesController } from './files';
import { BrandingController, ChamadosController, SenhasController } from './extras';
import { DispositivosController, NotificacoesController, NotificarService } from './notificar';

const ENTIDADES = [User, Colaborador, Posto, Diaria, Auditoria, Arquivo, Chamado, Config, Notificacao, Dispositivo, PedidoSenha];

@Injectable()
export class SeedService implements OnModuleInit {
  constructor(@InjectRepository(User) private users: Repository<User>, private ds: DataSource) {}
  /** Novo fluxo (v3): supervisÃ£o cria > colaborador realiza > gerÃªncia confere > financeiro paga. Roda uma Ãºnica vez. */
  private async migrarFluxoV3() {
    const ja = await this.ds.query(`SELECT 1 FROM config WHERE chave = 'mig_fluxo_v3'`);
    if (ja.length) return;
    const agora = `(extract(epoch from now()) * 1000)::bigint`;
    const nota = (t: string) => `jsonb_build_array(jsonb_build_object('ts', ${agora}, 'uid', null, 'nome', 'Sistema', 'papel', 'sistema', 'acao', '${t}'))`;
    await this.ds.query(`UPDATE diarias SET status = 'AGUARDANDO_REALIZACAO', "atualizadoEm" = ${agora},
      historico = historico || ${nota('DiÃ¡ria migrada para o novo fluxo: segue para o colaborador realizar')}
      WHERE status = 'AGUARDANDO_GERENCIA' AND "realizadoEm" IS NULL`);
    await this.ds.query(`UPDATE diarias SET status = 'AGUARDANDO_GERENCIA', "realizadoEm" = COALESCE("realizadoEm", ("selfieFim"->>'ts')::bigint), "atualizadoEm" = ${agora},
      historico = historico || ${nota('DiÃ¡ria migrada para o novo fluxo: segue para a gerÃªncia conferir as selfies')}
      WHERE status = 'AGUARDANDO_REALIZACAO' AND "selfieFim" IS NOT NULL`);
    await this.ds.query(`UPDATE diarias SET "etapaCancelada" = CASE "etapaCancelada" WHEN 1 THEN 2 WHEN 2 THEN 1 ELSE "etapaCancelada" END
      WHERE status = 'CANCELADA' AND "etapaCancelada" IN (1, 2)`);
    await this.ds.query(`INSERT INTO config (chave, valor) VALUES ('mig_fluxo_v3', '{"ok":true}'::jsonb)`);
    console.log('MigraÃ§Ã£o do fluxo v3 aplicada Ã s diÃ¡rias em andamento.');
  }

  async onModuleInit() {
    if (process.env.SKIP_STARTUP_MIGRATIONS !== 'true') {
      await this.ds.query('CREATE SEQUENCE IF NOT EXISTS diaria_numero_seq START 1');
      await this.ds.query('CREATE SEQUENCE IF NOT EXISTS chamado_numero_seq START 1');
      await this.ds.query('UPDATE diarias SET "selfieInicio" = selfie WHERE selfie IS NOT NULL AND "selfieInicio" IS NULL AND "selfieFim" IS NULL');
      await this.migrarFluxoV3();
    } else {
      console.log('Migrações automáticas de dados desativadas por configuração.');
    }

    if ((await this.users.count()) > 0) return;

    const cpf = cpfLimpo(process.env.ADMIN_CPF);
    const senha = process.env.ADMIN_SENHA || '';

    if (!cpf || senha.length < 8) {
      console.warn('Defina ADMIN_CPF e ADMIN_SENHA para criar o primeiro administrador.');
      return;
    }

    await this.users.save(this.users.create({
      nome: process.env.ADMIN_NOME || 'Administrador',
      cpf,
      senhaHash: await bcrypt.hash(senha, 10),
      role: 'administrador',
      empresas: EMPRESAS,
      colaboradorId: null,
      ativo: true,
      trocarSenha: true,
      criadoEm: Date.now(),
    }));

    console.log('Administrador inicial criado.');
  }
}

@Module({
  imports: [
    TypeOrmModule.forRoot({
      type: 'postgres', url: process.env.DATABASE_URL, entities: ENTIDADES,
      synchronize: process.env.DB_SYNC === 'true',
    }),
    TypeOrmModule.forFeature(ENTIDADES),
    JwtModule.register({ global: true, secret: process.env.JWT_SECRET, signOptions: { expiresIn: '7d' } }),
  ],
  controllers: [AuthController, DiariasController, ColaboradoresController, PostosController, UsuariosController, FilesController, AppController, ChamadosController, BrandingController, SenhasController, NotificacoesController, DispositivosController],
  providers: [DiariasService, NotificarService, SeedService, { provide: APP_GUARD, useClass: AuthGuard }],
})
export class AppModule {}

