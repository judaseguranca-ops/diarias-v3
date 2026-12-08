# Atualização v3: o que mudou e como aplicar (sem perder dados)

## O fluxo agora é
**Supervisão cria → colaborador realiza e tira as selfies → gerência confere e aprova ou reprova → financeiro paga.**

| Etapa | Quem | O que acontece |
|---|---|---|
| 1 | Supervisão | Lança a diária e toca em **Enviar ao colaborador**. O colaborador é avisado. |
| 2 | Colaborador | Tira a **selfie de início** (ao chegar) e a **selfie de fim** (ao terminar). Ao enviar a de fim, a diária é finalizada e vai **sozinha** para a gerência. |
| 3 | Gerente | Vê as duas selfies e o local (dentro/fora da área do posto). **Aprova** (segue ao financeiro) ou **reprova** com motivo. A gerência é avisada quando chega diária. |
| 4 | Financeiro | Paga e anexa o comprovante. A diária vira **Paga**. |

Regras que eu defini (me avise se quiser mudar):
- **Reprovada** volta para a supervisão. Ela pode editar e **reenviar**: sem marcar nada, volta direto à conferência da gerência; marcando "pedir novas selfies", volta ao colaborador, que refaz a diária. A supervisão também pode **cancelar**.
- Se o colaborador não conseguir finalizar (sem celular, por exemplo), a supervisão usa **Finalizar pelo colaborador**, com justificativa obrigatória, e a diária segue para a gerência com um aviso.
- Se não houver selfie de início, ou alguma estiver fora da área ou sem localização, a gerência vê um **alerta** na conferência.
- A supervisão pode marcar **Não realizada** (cancela) enquanto a diária está com o colaborador.

## Outras novidades
- **Chat com a empresa** (colaborador) e caixa de conversas (supervisão, financeiro, administrativo, administrador). Atualiza a cada 4 s com a conversa aberta.
- **Notificações**: sino com contador em todas as telas, avisos dentro do sistema e push no celular (ver abaixo).
  - Colaborador: diária disponível; hora da selfie de início; hora da selfie de fim.
  - Gerência: diária chegou para conferência.
  - Também: mensagens do chat e pedidos de nova senha.
- **Esqueci minha senha**: o colaborador informa o CPF; o administrativo/administrador vê em **Senhas**, gera uma senha provisória e repassa. No primeiro acesso a troca é obrigatória.
  (Não há envio por e-mail/SMS porque não existe um serviço de envio configurado. Se quiser, dá para integrar depois.)
- **Selfie**: agora há o botão **Tirar selfie** com a câmera do aparelho (sem anexar arquivo da galeria). Selfie de início e de fim, com GPS.
- **Novo login** com a imagem do Grupo Juda (a mesma imagem que você enviou, sem o formulário desenhado nela).
- **Personalização** (administrador): nome, logo e cor do sistema e de cada empresa. Na pasta `logos/` há as logos já recortadas da sua imagem, prontas para enviar.
- **Excluir colaborador e posto** quando estiverem desativados (bloqueia se houver diárias em andamento; o histórico concluído fica com o nome gravado).

## Isso muda a base de dados?
**Não apaga nem recria nada.** O que acontece:
1. **Só adiciona**: tabelas novas (chat, notificações, dispositivos, pedidos de senha, personalização) e colunas novas em `diarias`. Usuários, colaboradores, postos, diárias, pagamentos, comprovantes, selfies e auditoria permanecem.
2. **Migração automática, uma única vez**, das diárias em andamento para o novo fluxo (fica registrada no histórico de cada uma):
   - estava na gerência, antes de realizar → **volta para o colaborador realizar**;
   - estava aguardando a supervisão com a selfie de fim já enviada → **vai para a gerência conferir**;
   - **Pagas, Canceladas e Aguardando pagamento não mudam**;
   - a selfie única da versão anterior passa a valer como **selfie de início**.
3. Ao subir, o log mostra `Migração do fluxo v3 aplicada...`.

## Como aplicar (servidor)
```bash
cd /root/diarias-sistema
# 1) backup ANTES de qualquer coisa
docker compose exec -T db pg_dump -U diarias diarias | gzip > backup-antes-v3-$(date +%F).sql.gz
cp -r /root/diarias-sistema /root/diarias-sistema-anterior
# 2) copie os arquivos novos por cima (NÃO substitua o arquivo .env) e crie a pasta segredos
# 3) acrescente ao seu .env as linhas novas de .env.example (TZ_OFFSET e, se for usar push, FIREBASE_SERVICE_ACCOUNT)
docker compose up -d --build
docker compose logs -f api     # procure: "API no ar" e "Migração do fluxo v3 aplicada"
```
Se algo der errado: volte para `diarias-sistema-anterior` e rode `docker compose up -d --build`; em último caso, restaure o backup.
A versão web já atualiza sozinha. **Os aplicativos instalados só mudam quando você gerar e publicar uma nova versão** (a tela fica dentro do app).

## Notificações push (celular fechado): configurar o Firebase
Sem isso o sistema funciona normalmente, com avisos dentro do app e do navegador. Para avisar com o app fechado:
1. Crie um projeto em console.firebase.google.com e adicione um app **Android** com o id `br.com.juda.diarias`. Baixe o `google-services.json` e coloque em `app/android/app/`.
2. Em Configurações do projeto > Contas de serviço, gere uma chave privada. Salve como `segredos/firebase.json` no servidor e ative no `.env`: `FIREBASE_SERVICE_ACCOUNT=/segredos/firebase.json`.
3. No app: `cd app && npm install && npx cap sync`. No `AndroidManifest.xml` acrescente `<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />`. Gere e publique o app de novo.
4. **iOS** exige mais passos (chave APNs enviada ao Firebase, capacidade Push Notifications no Xcode e o SDK do Firebase no projeto). Siga o guia oficial do plugin `@capacitor/push-notifications` para Firebase no iOS.

## Honestidade sobre os testes
- A tela foi testada em navegador com um servidor simulado (login, fluxo por perfil, câmera simulada, chat, notificações, senhas). O código do servidor passou na checagem de tipos, mas **não foi executado com banco real** neste ambiente. O push do Firebase e a migração SQL **não foram testados**. Teste com usuários de teste e backup feito antes de liberar.
- Os lembretes de selfie rodam no servidor a cada minuto, usando a data e o horário da diária (fuso `TZ_OFFSET`).
- O chat não é instantâneo (consulta a cada 4 s com a conversa aberta). Tempo real de verdade exige WebSocket.
