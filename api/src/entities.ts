import { Column, Entity, Index, PrimaryColumn, PrimaryGeneratedColumn } from 'typeorm';

// colunas numeric/bigint voltam como string do Postgres; convertemos para number
const N = { to: (v: any) => v, from: (v: any) => (v === null || v === undefined ? null : Number(v)) };

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column() nome: string;
  @Index({ unique: true }) @Column() cpf: string; // somente dígitos (login)
  @Column() senhaHash: string;
  @Column({ type: 'varchar', nullable: true }) role: string | null;
  @Column({ type: 'jsonb', default: () => "'[]'" }) empresas: string[];
  @Column({ type: 'uuid', nullable: true }) colaboradorId: string | null;
  @Column({ default: true }) ativo: boolean;
  @Column({ default: false }) trocarSenha: boolean;
  @Column({ type: 'bigint', transformer: N }) criadoEm: number;
}

@Entity('colaboradores')
export class Colaborador {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column() nome: string;
  @Column() empresaId: string;
  @Column({ default: '' }) matricula: string;
  @Column({ default: '' }) cpf: string;
  @Column({ default: '' }) telefone: string;
  @Column({ default: true }) ativo: boolean;
}

@Entity('postos')
export class Posto {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column() nome: string;
  @Column() empresaId: string;
  @Column({ default: '' }) cidade: string;
  @Column({ type: 'numeric', precision: 12, scale: 2, default: 0, transformer: N }) valorPadrao: number;
  @Column({ type: 'double precision', nullable: true }) lat: number | null;
  @Column({ type: 'double precision', nullable: true }) lng: number | null;
  @Column({ type: 'int', default: 300 }) raio: number;
  @Column({ default: true }) ativo: boolean;
}

@Entity('diarias')
@Index(['empresaId', 'status'])
export class Diaria {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Index({ unique: true }) @Column({ type: 'int' }) numero: number;
  @Column() empresaId: string;
  @Index() @Column({ type: 'uuid' }) colaboradorId: string;
  @Column() colaboradorNome: string;
  @Column({ default: '' }) colaboradorDoc: string;
  @Column({ type: 'uuid' }) postoId: string;
  @Column() postoNome: string;
  @Column({ default: '' }) cidade: string;
  @Column({ type: 'jsonb', nullable: true }) postoGeo: any;
  @Column({ type: 'uuid' }) supervisorId: string;
  @Column() supervisorNome: string;
  @Column({ type: 'varchar', length: 10 }) data: string;
  @Column({ type: 'varchar', length: 5 }) horaIni: string;
  @Column({ type: 'varchar', length: 5 }) horaFim: string;
  @Column() tipo: string;
  @Column({ type: 'text', default: '' }) motivo: string;
  @Column({ type: 'numeric', precision: 12, scale: 2, transformer: N }) valorUnit: number;
  @Column({ type: 'int' }) qtd: number;
  @Column({ type: 'numeric', precision: 12, scale: 2, transformer: N }) total: number;
  @Column({ type: 'text', default: '' }) obs: string;
  @Column({ type: 'jsonb', default: () => "'[]'" }) anexos: any[];
  @Column({ type: 'int', default: 0 }) reprovacoes: number;
  @Column() status: string;
  @Column({ type: 'bigint', transformer: N }) criadoEm: number;
  @Column({ type: 'bigint', transformer: N }) atualizadoEm: number;
  @Column({ type: 'bigint', nullable: true, transformer: N }) aprovadoEm: number | null;
  @Column({ type: 'bigint', nullable: true, transformer: N }) realizadoEm: number | null;
  @Column({ type: 'bigint', nullable: true, transformer: N }) pagoEm: number | null;
  @Column({ type: 'bigint', nullable: true, transformer: N }) canceladaEm: number | null;
  @Column({ type: 'text', nullable: true }) motivoCancelamento: string | null;
  @Column({ type: 'int', nullable: true }) etapaCancelada: number | null;
  @Column({ type: 'text', nullable: true }) confirmSemSelfie: string | null;
  @Column({ type: 'jsonb', nullable: true }) selfie: any; // legado (versão 1): migrado para selfieInicio
  @Column({ type: 'jsonb', nullable: true }) selfieInicio: any;
  @Column({ type: 'jsonb', nullable: true }) selfieFim: any;
  @Column({ type: 'text', nullable: true }) revisaoMotivo: string | null;
  @Column({ type: 'boolean', default: false }) realizadoAuto: boolean; // legado (v2)
  @Column({ type: 'bigint', nullable: true, transformer: N }) lembreteInicio: number | null;
  @Column({ type: 'bigint', nullable: true, transformer: N }) lembreteFim: number | null;
  @Column({ type: 'jsonb', nullable: true }) pagamento: any;
  @Column({ type: 'jsonb', default: () => "'[]'" }) historico: any[];
}

@Entity('auditoria')
export class Auditoria {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Index() @Column({ type: 'bigint', transformer: N }) ts: number;
  @Column({ type: 'uuid', nullable: true }) uid: string;
  @Column() nome: string;
  @Column() papel: string;
  @Column() acao: string;
  @Column({ type: 'uuid', nullable: true }) diariaId: string | null;
  @Column({ type: 'int', nullable: true }) numero: number | null;
  @Column({ type: 'varchar', nullable: true }) empresaId: string | null;
  @Column({ type: 'text', default: '' }) detalhe: string;
  @Column({ default: false }) interv: boolean;
}

@Entity('arquivos')
export class Arquivo {
  @PrimaryColumn('uuid') id: string;
  @Column() nome: string;
  @Column() mime: string;
  @Column({ type: 'uuid' }) enviadoPor: string;
  @Column({ type: 'bigint', transformer: N }) ts: number;
}

@Entity('chamados')
export class Chamado {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Index({ unique: true }) @Column({ type: 'int' }) numero: number;
  @Column() empresaId: string;
  @Index() @Column({ type: 'uuid' }) colaboradorId: string;
  @Column() colaboradorNome: string;
  @Column({ type: 'uuid' }) abertoPor: string;
  @Column() categoria: string;
  @Column() assunto: string;
  @Column({ type: 'uuid', nullable: true }) diariaId: string | null;
  @Column({ type: 'int', nullable: true }) diariaNumero: number | null;
  @Column() status: string; // ABERTO | EM_ANDAMENTO | RESOLVIDO
  @Column({ type: 'bigint', transformer: N }) criadoEm: number;
  @Column({ type: 'bigint', transformer: N }) atualizadoEm: number;
  @Column({ type: 'bigint', nullable: true, transformer: N }) resolvidoEm: number | null;
  @Column({ type: 'jsonb', default: () => "'[]'" }) mensagens: any[];
}

@Entity('config')
export class Config {
  @PrimaryColumn() chave: string;
  @Column({ type: 'jsonb' }) valor: any;
}

@Entity('notificacoes')
@Index(['userId', 'ts'])
export class Notificacao {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid' }) userId: string;
  @Column({ type: 'bigint', transformer: N }) ts: number;
  @Column() tipo: string;
  @Column() titulo: string;
  @Column({ type: 'text' }) texto: string;
  @Column({ type: 'uuid', nullable: true }) diariaId: string | null;
  @Column({ type: 'uuid', nullable: true }) chamadoId: string | null;
  @Column({ default: false }) lida: boolean;
}

@Entity('dispositivos')
export class Dispositivo {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Index() @Column({ type: 'uuid' }) userId: string;
  @Index({ unique: true }) @Column({ type: 'varchar', length: 400 }) token: string;
  @Column({ default: '' }) plataforma: string;
  @Column({ type: 'bigint', transformer: N }) ts: number;
}

@Entity('pedidos_senha')
export class PedidoSenha {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ type: 'uuid' }) userId: string;
  @Column() nome: string;
  @Column({ type: 'bigint', transformer: N }) ts: number;
  @Column({ default: 'PENDENTE' }) status: string; // PENDENTE | ATENDIDO | DESCARTADO
  @Column({ type: 'uuid', nullable: true }) atendidoPor: string | null;
  @Column({ type: 'bigint', nullable: true, transformer: N }) atendidoEm: number | null;
}
