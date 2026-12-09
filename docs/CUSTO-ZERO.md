# Garantia de Custo Zero — Operação Nave Skeld

Este documento consolida a auditoria completa de dependências, serviços externos, limites reais de cada plano gratuito e proteções técnicas implementadas para que **Operação Nave Skeld** rode em sala de aula com **custo R$ 0,00** e **sem cadastrar cartão de crédito**.

---

## 1. Auditoria Completa de Serviços e Dependências (Runtime e CI)

| Serviço / Recurso | Onde é usado | Plano / Custo | Limites Oficiais do Plano Gratuito | Alternativa / Fallback em Caso de Bloqueio |
| :--- | :--- | :--- | :--- | :--- |
| **GitHub Pages** | Hospedagem do frontend estático (`dist/` com `base: './'`) | Gratuito (repositório **público**) | • **100 GB/mês** de banda (soft limit)<br>• **1 GB** máximo de artefato publicado<br>• Limite padrão de 10 builds/h **não se aplica** usando workflow customizado do GitHub Actions | Nenhum custo; site completo tem `~600 KB` JS + assets WebP/SVG locais (~1 MB total) |
| **GitHub Actions** | `.github/workflows/deploy-pages.yml` + `supabase-keepalive.yml` (3 em 3 dias) | Gratuito (repositório **público**) | • Runners padrão (`ubuntu-latest`) gratuitos e sem cobrança em repositórios públicos<br>• Schedules (`cron`) podem ser pausados pelo GitHub após **60 dias sem commits** | Reativar manualmente em **Actions → Enable workflow** ou disparar `workflow_dispatch` |
| **Supabase Free** | Postgres, Auth (e-mail+MFA professor / anônima alunos), Realtime privado, RPCs `SECURITY DEFINER` | Gratuito (**máx. 2 projetos**, sem cartão) | • **200** conexões Realtime simultâneas<br>• **100** mensagens Realtime/segundo (média móvel de 1 minuto, contando **entregas/fan-out**)<br>• **100** channel joins/segundo<br>• **2.000.000** mensagens Realtime/mês<br>• **500 MB** banco de dados Postgres<br>• **5 GB** egress (transferência/mês)<br>• **Pausa após 7 dias** de inatividade<br>• Rate limit auth anônima padrão: **30/h/IP** | • Keep-alive a cada 3 dias evita pausa de 7 dias<br>• Fallback automático para **Modo Grafo**<br>• **Modo Economia** reduz taxas e desliga chat<br>• Elevar auth anônima para **120–150/h** no painel + ondas de ~15 alunos |
| **Google Fonts (`fonts.googleapis.com`)** | `index.html` (`Fredoka`, `Nunito`, `JetBrains Mono`) | Gratuito (CDN pública, sem conta/cartão) | Uso livre sem chave ou faturamento | Fallback nativo completo em `src/styles/tokens.css` (`Trebuchet MS`, `system-ui`, `ui-monospace`) se a rede da escola bloquear fontes externas |
| **Áudio & Sprites (`soundEngine.ts` + `public/assets/`)** | Web Audio API no navegador + WebP/SVG locais | Custo zero, 100% local no próprio GitHub Pages | Zero chamadas externas de áudio, zero CDNs de terceiros, zero analytics/trackers pagos | — |
| **Dependências NPM (`react`, `lucide-react`, `@supabase/supabase-js`, `vite`, `@electric-sql/pglite`, `sharp`, `vitest`)** | Bundle estático e testes locais | Open-source (MIT/Apache) | Empacotadas localmente no build; nenhuma exige SaaS pago ou chave comercial | — |

---

## 2. O Que Acontece Quando Um Limite é Excedido?

> **Ponto mais importante:** nem o **Supabase Free** nem o **GitHub Free (repositório público)** possuem cobrança automática quando não há cartão de crédito cadastrado.

| Limite Atingido | O que o serviço faz na prática | Como o jogo reage / como resolver |
| :--- | :--- | :--- |
| **`100 msg/s` (Pico Realtime)** | O Supabase Realtime encerra a conexão com evento `tenant_events` / erro de pressão (`too_many_messages`) e tenta reconectar quando o tráfego cai. | O código detecta erros de pressão/reconexões repetidas e ativa **automaticamente o Modo Grafo**, reduzindo o pico de posição para **`0 msg/s`** e mantendo a aula rodando. |
| **`2.000.000 msgs/mês` (Realtime)** | Sem cobrança: o projeto pode sofrer restrição ou suspensão temporária do Realtime (`RealtimeDisabledForTenant`) até a virada do ciclo mensal. | Ative o **Modo Economia** no Painel do Professor / `/diagnostico` antes da aula e use o **Modo Grafo + Modo Oral** se tiver muitas turmas no mesmo mês. |
| **`200` conexões simultâneas** | Novas conexões WebSocket são rejeitadas (`too_many_connections`). | Uma turma completa usa apenas **`49` conexões** (4 salas × 12 + Telão). Nunca abra mais de 4 turmas simultâneas no mesmo projeto no mesmo minuto. |
| **`500 MB` de banco Postgres** | O banco entra em proteção **somente leitura** até liberar espaço (não cobra). | Limpe salas antigas encerradas no Painel do Professor (`Remover Sala`) ao fim do mês. Dados de 1 turma ocupam apenas poucos KB/MB. |
| **`5 GB` de egress / mês** | A transferência adicional é limitada até o próximo mês civil. | O frontend (`~600 KB`) fica no GitHub Pages (`100 GB/mês`), não no Supabase; o tráfego do Supabase é apenas JSON pequeno de RPCs/Realtime. |
| **`7 dias` sem atividade no Supabase** | Projeto entra em estado **Paused**. | O workflow `supabase-keepalive.yml` faz consulta real a cada 3 dias. Se pausar após férias, clique gratuitamente em **Restore project** no painel do Supabase. |
| **`30/h/IP` (Auth Anônima no Wi-Fi único)** | Alunos excedentes recebem HTTP `429`. | Ajuste **Rate Limits → Anonymous sign-ins** para `120–150/h` (ou libere os códigos 1 equipe por vez); o app já aplica backoff automático amigável. |
| **`100 GB/mês` (GitHub Pages)** | Soft limit: pode aplicar throttling/`429`, sem faturamento automático. | Cada carregamento inicial consome ~1–2 MB; 100 GB comportam dezenas de milhares de aberturas mensais. |

---

## 3. Como Acompanhar o Uso Real e Proteções Ativas

1. **Acompanhamento oficial (Professor):** acesse **Supabase Dashboard → `Organization Settings → Usage`** (ou `Project Settings → Billing / Usage`) para ver o consumo real de conexões, mensagens Realtime do mês, tamanho do banco e egress.
2. **Card integrado no app:** o **Painel de Comando do Professor** e a tela **`#/diagnostico`** exibem o card **"Uso do Plano Gratuito"** com estimativa em tempo real de conexões e pico `msg/s` e o interruptor **"Modo Economia"**.
3. **Proteções automáticas contra pico:**
   - Modo Andar transmite posição apenas entre **2–5 colegas no mesmo setor** (`800 ms` / `1,25 Hz` para 2–3; `1.500 ms` / `0,67 Hz` para 4–5) e **pausa automaticamente quando há `>= 6` alunos no mesmo setor** (evitando o pico de spawn na Cafeteria).
   - No **Modo Economia**, reduz para `0,67 Hz`, pausa em `>= 4` colegas no setor, sobe o *throttle* do Telão para `5.000 ms` e coloca novas salas no **Modo Oral (chat OFF)**.
   - Se o WebSocket registrar erro de pressão ou desconexões repetidas, o cliente ativa o **Modo Grafo automaticamente**.

---

## 4. Aviso Inegociável (Para Nunca Pagar Nada)

> **AVISO IMPORTANTE:**
> - **NUNCA clique em "Upgrade", "Upgrade to Pro" nem adicione cartão de crédito** no painel do Supabase ou no GitHub.
> - Para projetos pessoais e escolares com **até 4 salas simultâneas (49 conexões)**, o plano gratuito é suficiente e **não exige cartão**. Se um dia qualquer limite for atingido, o máximo que ocorre é limitação/pausa temporária do projeto — **jamais cobrança no cartão**, desde que nenhum método de pagamento seja cadastrado.
