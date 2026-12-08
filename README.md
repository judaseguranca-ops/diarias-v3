# Sistema de Diárias · Juda Segurança Privada e Pentecostal Mão de Obra

Servidor (NestJS + PostgreSQL) + app para celular (Android e iOS, via Capacitor) + versão web.
O mesmo código de tela atende o navegador e os aplicativos.

```
diarias-sistema/
├── api/                 servidor (NestJS, TypeORM, PostgreSQL)
├── app/
│   ├── www/             telas (index.html), config.js, ícones
│   ├── assets/          ícone e splash (fonte para gerar os tamanhos)
│   └── capacitor.config.json
├── docker-compose.yml   banco + servidor + HTTPS automático (Caddy)
├── Caddyfile
└── .env.example
```

> **Versão atual (v3):** novo fluxo, chat, notificações, esqueci minha senha, selfie por câmera, login novo. Veja `ATUALIZACAO-v3.md`.

## O que o sistema faz

- Fluxo: supervisão lança → gerência aprova/reprova (motivo obrigatório) → supervisão confirma a realização (ou cancela) → financeiro paga e anexa o comprovante → diária vira **Paga**.
- Perfis: colaborador, supervisão, gerente, financeiro, administrativo, administrador. Duas empresas no mesmo sistema, dados separados.
- Colaborador: acompanha a etapa, envia selfie (com GPS comparado ao raio do posto), vê comprovante e histórico.
- Administrativo/administrador: agem em qualquer etapa no lugar do responsável, **com justificativa obrigatória**, e tudo fica na auditoria.
- Central de pendências, relatórios, tempo de cada etapa, cadastro de colaboradores, postos e usuários, exportação CSV.
- **Permissões aplicadas no servidor**: cada ação é validada pelo perfil, pela empresa e pela etapa da diária (não só escondida na tela).
- Login por CPF + senha (bcrypt), sessão por token (7 dias), bloqueio após 5 tentativas erradas, troca obrigatória da senha provisória.

## 1. Colocar o servidor no ar

Precisa de: um servidor Linux (VPS com 2 GB de RAM basta no começo), Docker, e um domínio.

1. Aponte um registro **A** do domínio (ex.: `diarias.seudominio.com.br`) para o IP do servidor.
2. Copie esta pasta para o servidor e crie o `.env`:
   ```bash
   cp .env.example .env
   nano .env        # preencha DOMAIN, DB_PASSWORD, JWT_SECRET, ADMIN_CPF, ADMIN_SENHA
   openssl rand -hex 32   # use o resultado como JWT_SECRET
   ```
3. Suba tudo:
   ```bash
   docker compose up -d --build
   docker compose logs -f api    # deve aparecer "API no ar" e "Administrador inicial criado"
   ```
4. Abra `https://SEU-DOMINIO`, entre com o `ADMIN_CPF` e a senha provisória, e troque a senha.
5. Em **Postos** e **Colaboradores** cadastre os dados; em **Usuários** crie o acesso de cada pessoa (CPF + senha provisória + perfil).

O HTTPS é emitido sozinho pelo Caddy. A versão web já funciona no celular e pode ser instalada na tela inicial.

### Backup (faça desde o primeiro dia)
```bash
# banco
docker compose exec -T db pg_dump -U diarias diarias | gzip > backup-$(date +%F).sql.gz
# fotos e comprovantes
docker run --rm -v diarias-sistema_uploads:/d -v $PWD:/b alpine tar czf /b/uploads-$(date +%F).tgz -C /d .
```
Agende no `crontab` e guarde cópias fora do servidor.

## 2. Gerar os aplicativos Android e iOS

Precisa de Node 18+. Para Android: Android Studio. Para iOS: um Mac com Xcode.

```bash
cd app
npm install
```
1. Edite `www/config.js` e coloque o endereço do servidor: `API_URL: "https://SEU-DOMINIO"`.
2. Ícones e splash: `npm run assets` (usa a pasta `assets/`; troque pelas imagens com a logo das empresas).
3. Crie os projetos nativos:
   ```bash
   npx cap add android
   npx cap add ios        # só no Mac
   npx cap sync
   ```
4. **Permissões** (câmera e localização):
   - Android: em `android/app/src/main/AndroidManifest.xml`, dentro de `<manifest>`, adicione
     ```xml
     <uses-permission android:name="android.permission.CAMERA" />
     <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />
     <uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />
     ```
   - iOS: em `ios/App/App/Info.plist`, adicione
     ```xml
     <key>NSCameraUsageDescription</key><string>Usada para a selfie de confirmação da diária.</string>
     <key>NSLocationWhenInUseUsageDescription</key><string>Usada para confirmar que a selfie foi feita no posto.</string>
     <key>NSPhotoLibraryUsageDescription</key><string>Usada para anexar comprovantes.</string>
     ```
5. Abrir e testar: `npx cap open android` (Android Studio) ou `npx cap open ios` (Xcode). Rode em um aparelho real para testar câmera e GPS.
6. Publicar:
   - **Google Play**: conta de desenvolvedor (US$ 25, única vez). Gere o *Android App Bundle* (Build > Generate Signed Bundle) e envie pelo Play Console.
   - **App Store**: Apple Developer Program (US$ 99/ano). Archive no Xcode e envie pelo App Store Connect.
   - Ambas pedem política de privacidade (veja LGPD abaixo), capturas de tela e descrição.
   - Alternativa sem loja: Android pode distribuir o arquivo `.apk` direto; iOS exige TestFlight ou loja.

Sempre que mudar `www/`, rode `npx cap sync` e gere o app de novo.

## 3. LGPD e segurança (importante)

- Selfie, localização e CPF são dados pessoais. Tenha um **termo de ciência/consentimento** do colaborador e uma **política de privacidade** (as lojas exigem).
- Defina por quanto tempo guarda selfies e comprovantes (ex.: 5 anos para fins trabalhistas/fiscais) e apague depois. As imagens ficam no volume `uploads`.
- A selfie aqui é **comprovação de presença revisada por uma pessoa**; o sistema **não faz reconhecimento facial**. Se um dia fizer, isso passa a ser dado biométrico (sensível) e exige tratamento mais rígido.
- Mantenha o servidor atualizado, use senha forte no `.env` e restrinja o acesso SSH.
- O arquivo `.env` nunca deve ir para repositório público.

## 4. Limitações conhecidas (leia antes de usar em produção)

- **Este código foi escrito e a tela foi testada com um servidor simulado, mas o servidor NestJS não foi compilado nem executado de ponta a ponta** neste ambiente (sem acesso à internet para instalar dependências). Espere pequenos ajustes na primeira subida (`docker compose logs api` mostra qualquer erro). Teste todo o fluxo com usuários de teste antes de liberar.
- O banco usa `synchronize` do TypeORM (cria/ajusta tabelas sozinho). Para produção madura, passe a usar *migrations*.
- A atualização das telas é por consulta a cada 12 s (não em tempo real) e não há notificações push. Dá para adicionar push (Firebase) depois.
- Os aplicativos precisam de internet; não há modo offline.
- A exportação CSV funciona melhor na versão web; dentro do app nativo o download pode não abrir.
- Fotos de selfie são reduzidas no aparelho antes do envio (até 8 MB por arquivo no servidor).
- Perfis, empresas e etapas são validados no servidor, mas não há (ainda) autenticação em dois fatores nem recuperação de senha por e-mail: o administrador redefine a senha em **Usuários**.
