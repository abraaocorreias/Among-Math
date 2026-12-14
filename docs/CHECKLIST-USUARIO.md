# Checklist do Professor — Do Zero ao Deploy Hoje

Siga esta ordem exata (12 passos curtos). Se algo falhar em qualquer passo, **copie todos os erros da tela/terminal de uma vez só e cole aqui para mim**.

---

## 1. Criar o projeto Supabase na região São Paulo
1. Acesse [supabase.com](https://supabase.com/), clique em **New project** (plano **Free** — sem cartão).
2. Em **Region**, selecione **`South America (São Paulo)`** (`sa-east-1`).

## 2. Ativar login anônimo e aumentar limite por IP
1. Vá em **Authentication → Providers → Anonymous Sign-Ins** → marque **Enable Anonymous Sign-Ins** e salve.
2. Vá em **Authentication → Rate Limits → Anonymous sign-ins** e troque de `30` (padrão) para **`120`** ou **`150`** por hora.
   - *(Confirmado na doc: padrão é 30/hora/IP e gera erro `429`. Estimativa escolar: 48 alunos no mesmo Wi-Fi precisam de 120–150/h ou entrada em ondas de ~15 alunos).*

## 3. Criar conta do professor, desligar novos cadastros e preencher a allowlist
1. Vá em **Authentication → Users → Add user → Create new user**.
2. Informe seu e-mail e senha de professor, marque **Auto Confirm User** e crie. *(Nunca crie alunos aqui).*
3. Em **Authentication → Multi-Factor Authentication**, confirme que **TOTP (Authenticator App)** está ativo.
4. Em **Authentication → Sign In / Providers → User Signups**, mantenha **`Allow new users to sign up` = ON**, **`Allow anonymous sign-ins` = ON** e **`Confirm email` = ON** *(confirmado em teste real: no Supabase, desligar "Allow new users to sign up" bloqueia também o login anônimo dos alunos; quem restringe o painel exclusivamente ao seu usuário é a tabela privada `teacher_allowlist` criada abaixo)*.
5. No seu computador local, edite o arquivo privado **`supabase/seed_private/0003_private_teacher_allowlist.sql`** (ou ajuste diretamente no **`supabase/seed_private/bundle_private.sql`**) trocando `'SEU_EMAIL_DE_PROFESSOR@ESCOLA.COM'` pelo **seu e-mail real de professor** cadastrado no passo 3.2.
   - *(Sem o seu e-mail na tabela privada `teacher_allowlist`, nenhuma conta — mesmo não anônima — consegue criar salas, abrir o Telão ou consultar relatórios).*

## 4. Colar os 2 bundles SQL no SQL Editor
Abra **SQL Editor → New Query** e execute nesta ordem:
1. Cole inteiro o arquivo público `supabase/bundle_for_sql_editor.sql` e clique em **Run**.
   - Confira nos resultados finais: **`22` tabelas públicas, todas com `rls_habilitado = true`** (`total_tabelas_publicas = 22` e `tabelas_com_rls = 22`), **`total_arestas_skeld = 28`**, **`healthcheck id = 1`**.
2. Abra uma nova aba no SQL Editor, cole inteiro o arquivo privado local **`supabase/seed_private/bundle_private.sql`** *(ignorado pelo Git, já com seu e-mail de professor preenchido)* e clique em **Run**.
   - Confira: **`total_tasks_com_gabarito = 22`** (11 tasks clássicas + 11 estações de Potência & Raiz), **`total_sabotagens_com_gabarito = 2`**, a lista de **famílias de perguntas** (`P1`…`T1`, **193 perguntas** no total) e **`total_professores_allowlist >= 1`**.
   - **Se o SQL Editor devolver erro:** copie a **mensagem de erro inteira** e o **trecho do SQL que falhou** — é o que o agente precisa para corrigir tudo de uma vez.

## 5. Confirmar que o acesso Realtime público está DESLIGADO
1. No painel do Supabase, vá em **Realtime → Settings** (ou **Project Settings → Realtime**).
2. Garanta que **Allow public access** esteja **DESLIGADO / OFF** (*Private-only channels enforced*). Isso obriga todo canal a passar pela política RLS em `realtime.messages`.

## 6. Copiar URL + Chave `anon` e preencher o `.env` local
Em **Project Settings → API**, copie apenas **Project URL** e **anon public key** (NUNCA use a chave administrativa secreta) e crie o arquivo `.env` na raiz do projeto:

```dotenv
VITE_SUPABASE_URL="https://SEU_PROJETO.supabase.co"
VITE_SUPABASE_ANON_KEY="SUA_CHAVE_ANON_AQUI"
```

## 7. Validar segurança real (RLS e canais privados) no terminal
```bash
export PATH="/Users/acs/Documents/Among Us/.tools/node/bin:$PATH"
set -a && source .env && set +a
npm run verify:rls
```
Resultado obrigatório: **100% `[PASSOU]`** e saída com código `0`.

## 8. Enviar o repositório limpo para o GitHub
*(O histórico local já foi reconstruído sem segredos, sem gabaritos e sem docs privados).*
```bash
git remote add origin https://github.com/SEU_USUARIO/SEU_REPO.git
git push -u origin main
```

## 9. Adicionar os 2 secrets no repositório do GitHub
No GitHub, abra **Settings → Secrets and variables → Actions → New repository secret** e cadastre exatamente estes 2 nomes:
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`

## 10. Ativar GitHub Pages
1. No GitHub, abra **Settings → Pages → Build and deployment → Source** e escolha **GitHub Actions**.
2. O workflow `.github/workflows/deploy-pages.yml` (`base: './'`) compila e publica automaticamente ao receber `push` na `main`.
3. O workflow `.github/workflows/supabase-keepalive.yml` roda ~6 vezes por semana e verifica Auth, a RPC `keepalive_ping` e a leitura REST do `healthcheck`. Na primeira vez, abra **Actions → Supabase Keep-Alive → Run workflow** e confirme que fica verde. *(Se o GitHub pausar após 60 dias sem commits: abra **Actions → Enable workflow**. Se o Supabase pausar em 7 dias: clique em **Restore project** no painel Supabase).*

## 10.1 Atualizar um projeto Supabase que JÁ estava rodando (Etapas 1–5)
Se você já colou os bundles antes, não precisa recriar nada: no **SQL Editor**, rode **uma vez cada, nesta ordem**:
1. `supabase/migrations/0006_stability_hot_path.sql`
2. `supabase/migrations/0007_impostor_charges_quick_challenges.sql`
3. `supabase/migrations/0008_quick_modules_potenciacao_radiciacao.sql`
4. `supabase/migrations/0009_unified_topics_telao.sql`
5. O arquivo privado **atualizado** `supabase/seed_private/bundle_private.sql` (gerado por `npm run sql:bundle`; traz as 11 estações e as 193 perguntas).

> Rode as 4 migrations **juntas, antes da aula**: a 0007 muda as regras do Impostor (2ª eliminação e sabotagem passam a exigir desafio rápido) e o app publicado depois do `git push` já espera essas RPCs.

## 11. Teste rápido com 2 ou 3 aparelhos antes da turma
Antes de liberar para os alunos (se possível já na **mesma rede Wi-Fi da escola**, para validar também eventual bloqueio/isolamento de rede escolar):
1. Pegue **2 ou 3 aparelhos** (ex.: seu celular + 1–2 Chromebooks) na URL publicada do GitHub Pages.
2. Como professor: entre em **Área do Professor** (cadastre seu **MFA TOTP** no primeiro login), confira **`#/diagnostico`** (tudo verde) e **crie 1 sala**.
3. Nos outros aparelhos: **entre pelo código**, **inicie a partida** (4+ jogadores no teste ou complete no Telão/modo de teste), **mova o personagem** pelos corredores, **resolva 1 task** e **chame 1 reunião** para confirmar o Realtime em tempo real.
4. Escolha o módulo **Potência & Raiz**, erre 1 estação de propósito (deve aparecer a **pausa de 4 s com dica**) e acerte a seguinte. No aparelho do Impostor: elimine 1 vez, confira o aviso **"Responda 1 desafio rápido para recarregar eliminação"**, recarregue e use **Liberar sabotagem**. No Telão, o Cantinho Pedagógico deve mostrar **Potenciação / Radiciação** sem nomes.
5. Na aula real, libere os códigos no **Telão** em **ondas de ~15 estudantes** se a escola tiver apenas 1 IP externo.

---

## Se algo falhar (cole todos os erros juntos aqui)
- **Erro `429` nos alunos:** aumente `Anonymous sign-ins` para `150/h` em *Authentication → Rate Limits* e libere os códigos 1 equipe por vez.
- **Erro `CHANNEL_ERROR`:** confirme passo 4 e passo 5 (bundle 1 + Realtime público OFF).
- **Erro ao validar task no botão `"Verificando..."`:** faltou colar `supabase/seed_private/bundle_private.sql` (passo 4.2).
- **Estação mostra "Banco de desafios vazio" / "function request_quick_challenge does not exist":** faltou rodar 0007–0009 ou o `bundle_private.sql` atualizado (passo 10.1).
- **Apps Script do Segundo Cérebro:** cole `apps-script/IndexarSegundoCerebro.gs` na planilha do Google Sheets, preencha `DRIVE_FOLDER_ID` e rode `gerarIndiceSkeldNoDrive`.
