# DM Pay — Contexto Completo para Codex
**Gerado em:** 2026-06-02  
**Fonte:** memória Claude Code + Obsidian `08_DM PAY/` + repo `~/dmpay/`

---

## O que é

SaaS B2B de controle financeiro para mercados, farmácias, autopeças.  
**Dor resolvida:** dono sem visibilidade do fluxo diário, boletos no Excel, ninguém sabe o que vence amanhã.

---

## Stack

| Item | Valor |
|---|---|
| Frontend | HTML + CSS + JS vanilla (sem framework) |
| Backend | Supabase (PostgreSQL) — projeto `ufxldjdppaonskxhmosi` |
| Deploy | `./deploy.sh "mensagem"` — commita em `dev`, depois força `main = dev` (cache busting automático) |
| Branches | `dev` é a fonte da verdade. `main` é espelho de produção sincronizado pelo `deploy.sh`. **Nunca commitar direto em `main`** |
| Repo local | `~/dmpay/` e `~/OneDrive/Documentos/DM PAY/` (Codex) |
| URL produção | `dmpayapp.com.br` |
| Preview | `https://duamrt.github.io/DM-PAY/` |
| Agente DmSync | Python em `C:\ProgramData\Microsoft\DmSync\` no servidor do cliente |

**NUNCA push manual** — `deploy.sh` é obrigatório (cache busting do SW).

---

## Cliente piloto ativo

Supermercado (cliente piloto). Dados de identificação, faturamento, contrato e contatos
ficam fora do repositório (repo público) — ver anotações internas.
- ERP: iCommerce (SQL Server 2017, servidor local da loja)
- Perfis: dono (mobile, só consulta) + admin (desktop, lança boletos)

---

## Estado atual — O que está NO AR (2026-06-02)

### Telas (26 HTMLs)
`dashboard`, `contas-a-pagar`, `contas-a-receber`, `calendario`, `fluxo-caixa`, `dre`, `vendas`, `despesas`, `alertas`, `historico-nfe`, `importar-xml`, `fornecedores`, `categorias`, `equipe`, `configuracoes`, `meu-plano`, `mobile`, `admin`, `insights`, `evolucao-anual`, `wizard`, `design-system`, `offline`, `landing`, `login`, `whatsapp-preview`

### Backend / Infra
- Auth + multi-tenant RLS (cada empresa isolada)  
- Asaas billing LIVE (recorrente pix/boleto/cartão, cliente escolhe)  
- Importação XML NF-e com anti-duplicata por `nfe_key`  
- Agente Python read-only lendo SQL Server iCommerce em produção (daily 19:30)  
- DRE mensal com Taxas Cielo, impostos por média histórica  
- Sentry Replay ativo (DSN `b02dbb8b...`, masking LGPD)  
- CSP + SRI em 26 HTMLs  
- PWA precache 20 assets + `offline.html`  
- Backup off-site diário (GitHub Actions → pg_dump v17 → GPG AES-256)  
- Healthcheck pg_cron 2x/dia (14h + 00h UTC)  
- MFA (TOTP + e-mail OTP) em `js/mfa.js`  
- Signup público bloqueado (allowlist `dmp_signup_allowlist` one-shot)  
- PostHog analytics (`phc_CtiNTixDvDa6Dd5BdyY2EByA3Z6AzUhomCjmEcb2kJ4f`)  

### Auditoria de segurança 2026-05-10 (8 game-overs fechados)
1. Signup público virava platform admin (handle_new_user ignorava metadata do client) ✅
2. Self-upgrade trial→pro sem pagar (trigger `trg_companies_block_self_billing_change`) ✅
3. `valor` arbitrário em asaas-criar-assinatura (v11 — só admin master cria) ✅
4. XSS armazenado em fornecedores/alertas/mobile/configuracoes (função `esc()`) ✅
5. Banco aceitava amount negativo (4 CHECK constraints) ✅
6. Signup público via bypass (`dmp_signup_allowlist` + trigger profundidade) ✅
7. Service Role plaintext no PC do cliente piloto (env var Machine scope + chave rotacionada) ✅
8. Frontend XSS em produção (deploy `v05101253`) ✅

### Onda 0 (operador) — entregue 2026-05-17 (v05171204)
Card vermelho "Fluxo de Caixa Torto" na home mobile (`mobile.html`).  
- **RPC `get_payables_situation(p_company_id, p_today)`** — retorna vencidos_count, vencidos_total, dias_sem_baixa, ultimo_baixador_email, baixas_mes, operador_phone, operador_name. SECURITY INVOKER, só `authenticated`.  
- Card aparece no topo do `viewResumo` com botão "Falar com operador" (wa.me com mensagem dinâmica).  
- Fallback safe: se RPC erro ou 0 vencidos → card oculto.  
- Validado com dados reais do cliente piloto no deploy.  

**Estratégia:** mostrar erro operacional em R$ de impacto pro dono — nunca acusar o operador diretamente.

### MOBILE · Etapa 1 (validar antes de publicar)

- O Início mostra o que vence hoje, o que venceu e o total em aberto. Os três valores e a lista de boletos usam a mesma leitura completa. Se alguma página falhar, a leitura anterior e seu horário permanecem durante o uso do app. Ao trocar a data do Caixa, a tela usa apenas resultados da data selecionada.
- Em **Briefing WhatsApp → Contato para boletos vencidos**, a loja define o telefone usado no mobile. O card pede conferência sem identificar quem lançou ou pagou. A mensagem não inclui valores e o app não escolhe outro destinatário quando o telefone está ausente.
- A preferência usa a configuração existente de WhatsApp da loja. A simulação local cobriu falha inicial e após leitura válida, falha no segundo lote, troca rápida de data, fornecedor com nome comprido e contato ausente ou definido. Validação com uma conta em homologação pendente.
- Nas falhas, a faixa da tela mostra o horário da última leitura disponível. Quando a lista não tem leitura anterior, ela orienta a tocar em **Atualizar**. Em **Pagar**, o valor e a contagem são calculados pelos boletos do filtro ativo.

### MOBILE · Etapa 2 (segurança no celular)

- **Sair** encerra a sessão deste navegador. O mobile oculta os dados ao perder o foco ou ir ao segundo plano. Após 15 minutos sem interação, pede um novo login e usa a confirmação adicional existente quando configurada.
- O relógio de inatividade é preservado ao recarregar e ao fechar e reabrir o app. Enquanto o login está pendente, a sessão antiga não abre a tela financeira. Em falha de rede ao sair, o app apaga a sessão local e mantém o bloqueio.
- A simulação local cobriu ocultação, retorno, recarga, sessão antiga, novo login com segundo fator e saída com erro ou demora de rede. Validação em celular físico e com conta separada em homologação pendente.
- Ao pedir login por inatividade, o navegador preenche o e-mail da conta lembrada e exibe o nome do perfil quando disponível. **Trocar** apaga essa lembrança. **Sair** pede confirmação e também apaga a identificação lembrada. A tela de entrada não oferece cadastro público.
- Em 14/12, o app instalado foi relatado preso em **Valores ocultos**. A versão publicada foi reproduzida localmente em dois cenários: voltar à tela sem receber um novo foco e iniciar com um arquivo de sessão antigo guardado. O retorno agora usa a visibilidade da tela, **Mostrar valores** revalida a sessão antes de revelar os números, e os arquivos de sessão carregam a mesma versão da página. Mantido o novo login após 15 minutos.

### MOBILE · Etapa 3 (sem conexão e carregamento)

- Ao abrir o app, as contas a pagar vêm primeiro. O Início lê os valores e datas, e Pagar busca os nomes dos fornecedores conforme exibe os boletos, em grupos de 25. Receber carrega a lista ao abrir a aba e Caixa carrega os detalhes da data selecionada. Crescimento é consultado quando aparece na rolagem.
- **A vencer** separa os valores ainda no prazo dos atrasados em Receber. Caixa soma os cupons dos fechamentos por caixa e operador. Se o dia não tem fechamento, exibe um traço na contagem.
- Ao abrir sem internet depois de uma visita online, o app apresenta a tela pública de reconexão. As consultas financeiras no mobile usam a rede, sem gravar as respostas no cache. Na tela já aberta, a última leitura pode ser exibida em memória com o horário quando a conexão cai.
- A atualização prepara a tela sem conexão e os ícones antes de trocar de versão. O app só oferece **Atualizar app** quando a nova versão está ativa. O mecanismo mantém caches de outros usos do domínio e tem um aviso de reserva caso uma página antiga apague o cache.
- Build local da etapa: `v12140605`. Testes locais incluem instalação elegível no Chrome, atualização completa e incompleta, reconexão, carregamento com CPU reduzida e regressões das etapas anteriores. Validação em celular físico e no domínio público pendente.

### MOBILE · Etapa visual (dev, pendente de publicação)

- O Início e Pagar seguem a referência aprovada, com fundo claro, cabeçalho azul-escuro, Inter e ícones de traço. O valor de hoje anima uma única vez após uma consulta bem-sucedida. Falha inicial mantém o traço; falha depois de uma leitura preserva os valores, a data de referência e o horário da leitura.
- Próximos vencimentos agrupam boletos por dia e somam os valores da mesma leitura de Pagar. O Início consulta, após carregar os valores, até um fornecedor por data exibida. Sem nome disponível, informa a quantidade de boletos. Pagar mantém a consulta dos nomes sob demanda. As faixas de situação e os filtros mantêm a cor associada ao prazo.
- A entrada usa o emblema oficial, a abertura aprovada e o desenho de fluxo de caixa. Mostra a identificação da conta lembrada e oferece **Trocar**. O número de versão fica visível na entrada, sem ocupar o cabeçalho do Início. O sistema respeita a preferência por reduzir movimento.
- **Modo privado** substitui o título **Valores ocultos**. O emblema e a linha de fluxo de caixa seguem a identidade da entrada. **Mostrar valores** fica disponível sem esperar a animação quando a sessão está ativa e a tela pode ser revelada. A simulação local confirmou o visual aprovado em 390 × 844 e 1814 × 813, o retorno ao app, a opção de reduzir movimento e o novo login após 15 minutos sem uso.
- Validação local com conta fictícia em Chrome, incluindo 390 × 844, filtros, leitura anterior, senha, troca de conta, bloqueio, ausência de internet, atualização e regressões do mobile. Validação em iPhone físico e publicação pendentes.

### Vendas e mobile · conferência de 14 e 15/12

- O fiado do iCommerce inclui somente contas recebidas de origem `sale`, com o mesmo intervalo de datas no celular e no computador. O agrupamento usa o cadastro do cliente. Pagamentos sem identificação entram na soma, separados da contagem de clientes. O total geral de recebimentos continua incluindo as outras origens.
- Antes, R$ 100 de fiado mais R$ 75 de cartão apareciam como R$ 175 de fiado. Com a correção, o caixa esperado também exclui esses R$ 75. Para conferir, use vendas de R$ 1.150, incluindo R$ 150 vendidos fiado, e R$ 50 em retiradas. Resultado esperado de R$ 1.050. Dois pagamentos de um cliente somam os dois valores e contam uma pessoa.
- Crescimento no celular e a variação mensal de Vendas comparam o mês em curso até o mesmo dia do ano anterior. Sem base positiva não há percentual. No exemplo de 1 a 14/12, R$ 52 mil frente a R$ 40 mil resultam em +30%. Usar os R$ 100 mil de dezembro inteiro do ano passado indicava incorretamente uma queda de 48%.
- **15/12 · Vendas → Importar → Digitar manualmente**. A versão anterior aceitava hoje quando ainda não havia vendas. O botão fica desligado com o motivo e o formulário só é criado após a 026 confirmar a proteção ativa para a mesma loja, o perfil e a data máxima. Resposta antiga, incompleta ou indisponível mantém o bloqueio. A data máxima é ontem no horário de São Paulo. A tela e a gravação rejeitam hoje e datas futuras, inclusive com valor já digitado ao mudar de dia. A importação do iCommerce continua aceitando vendas de hoje.
- O envio manual reconfere proteção, loja, perfil, valores e data. Bloqueia dias com vendas ou fechamento de caixa, mês fechado e falha na conferência. A tela não grava diretamente em `daily_sales`. Teste local de 15/12 em loja fictícia integrada com R$ 750 no Pix. Sem proteção, o formulário não abre. Com proteção, aceita 14/12 vazio e rejeita 15 e 16/12. Testar também perda da proteção com a janela aberta.
- A chave de `daily_sales` inclui a origem. Por isso o reenvio do agente preservava os lançamentos manuais. A 026 coordena a digitação e a importação por loja e dia. Ao receber `source = 'icommerce'`, substitui todas as formas manuais do dia, inclusive as ausentes da importação. Guarda o lançamento anterior em `audit_log` e informa as datas ao dono por 30 dias no Início, Caixa do dia, Dashboard e Vendas. Falha ao registrar a troca desfaz a importação. O reenvio não repete o aviso.
- Se o mês já estiver fechado, o dia manual é preservado. Os demais dias abertos do lote seguem normalmente. O dono vê a pendência enquanto o valor continuar manual. A ativação recusa um histórico com dias já misturados para evitar apagar dados sem conferência.
- Testes locais com dados fictícios. Em 10/12, R$ 600 em dinheiro e R$ 400 em Pix seguidos de R$ 800 em Pix e R$ 450 em crédito davam R$ 2.250. Com a proteção, o total no celular e no computador é R$ 1.250 mesmo após reenvio. Regressão em memória com `node --test supabase/tests/substituicao_vendas_manuais.cjs` e PGlite disponível no ambiente de testes. Inclui falha na gravação, isolamento entre lojas e datas, mês fechado e proteção desligada.
- Checklist de 15/12 aprovado na prévia local v12150516 com digitação bloqueada. A publicação das telas não ativa a 026. A ativação da proteção depende de autorização separada. Antes, validar em ambiente separado as origens aceitas na instalação, as permissões do agente, o envio real e a concorrência entre conexões. A definição original da migração 001 não lista `icommerce`. A 026 amplia apenas aquela restrição conhecida.
- **Próxima tarefa, fora desta entrega** — Em lojas com iCommerce, importar vendas por CSV ou planilha também pode duplicar o faturamento. Aplicar o mesmo bloqueio até haver proteção e garantir que a importação do iCommerce substitua os valores do mesmo dia, com aviso ao dono. Conferir o reenvio sem duplicação.

### Lockdown REVOKE EXECUTE anon (2026-06-01)
Funções trigger do DM Pay tiveram `REVOKE EXECUTE FROM PUBLIC,anon,authenticated` aplicado.  
Funções retornam contexto `trigger` — chamada direta retorna erro mas é inócua pra disparo legítimo.

---

## Pendentes (próximas frentes — não iniciar sem OK do Duam)

| # | Item | Prioridade |
|---|---|---|
| 1 | WhatsApp diário automático (Evolution API + pg_cron 06:15) | Alta |
| 2 | Wizard onboarding 5 passos (obrigatório antes do 2º cliente) | Alta |
| 3 | Investigar `CUPOM_FISCAL_RECEBIMENTOS` (vendas atuais PDV iCommerce) | Média |
| 4 | Onda 1 (operador) (observar impacto da Onda 0 antes de iniciar) | Aguardando |
| 5 | Hotmail Graph para leitura NF-e por e-mail | Backlog |
| 6 | MFA para usuários além do admin | Backlog |
| 7 | Headers HTTP segurança (HSTS, X-Content-Type) via Cloudflare | Backlog |
| 8 | HMAC no webhook Asaas | Backlog |

**Ducal (2º cliente) — frio até agosto/2026. Não pingar antes de 2026-08-08.**

---

## Design

- **Cores:** fundo #0F172A, primary #F59E0B (âmbar), CTA #8B5CF6 (violeta), glassmorphism
- **Tipografia:** Fira Code (DM Pay override) / JetBrains Mono
- **Ícones:** Lucide SVG line 1.5px — ZERO emojis em produção
- **Touch targets:** mín 44×44px
- **Filosofia:** Brutalismo + Minimalismo funcional

---

## Regras de negócio imutáveis

1. **Anti-duplicata:** NF-e por `nfe_key`, boleto por SHA-256(CNPJ+valor+vencimento+linha_digitável)
2. **Cadastro inteligente XML:** busca fornecedor por CNPJ, cria só se não existe — nunca duplica
3. **Autocomplete obrigatório** em qualquer campo com >15 itens — NUNCA `<select>` com scroll
4. **Fechamento mensal imutável:** após `closings`, dados do mês não editam (exceto platform admin)
5. **Auditoria obrigatória:** todo CRUD grava em `audit_log` com before/after jsonb
6. **Boleto exige linha digitável válida:** 44, 47 ou 48 dígitos (validado no frontend E no banco)
7. **DM Pay = app do DONO** — NUNCA botões transacionais (Receber/Pagar/XML) na home mobile
8. **DM Pay NÃO TOCA EM FISCAL** — boundary rígido com contador, recusar qualquer pedido de Hub Fiscal/NCM/CFOP

---

## Gotchas críticos (armadilhas que já queimaram)

### Banco / Supabase
- **`verify_jwt: false` SEMPRE** nas Edge Functions — legacy JWT desativada, auth interno via `sb.auth.getUser(jwt)`
- **NUNCA UNIQUE em `customers.cpf_cnpj`** — ERPs legados têm CPF duplicado como comportamento normal
- **PostgREST `ON CONFLICT` só aceita UNIQUE INDEX puro** — sem `WHERE` parcial, sem expressão
- **Timezone financeiro: NUNCA `new Date(iso)`** para data — usar `[y,m,d].split('-')` para evitar offset
- **PostgREST limita 1000 rows** — usar RPC para consultas grandes (ex: `get_yoy_sales`)
- **TROCO e SANGRIA negativos** — não tratar como saída no cálculo de fluxo
- **Supabase keys:** usar `sb_secret_...` (novas), NUNCA as `eyJ...` (legacy desativadas)
- **NUNCA `IS NOT NULL`** em filtros SQL do agente iCommerce — descarta dados. Usar `ISNULL(campo, 0)`

### Deploy / Frontend
- **Deploy SEMPRE via `./deploy.sh`** — push manual não faz cache busting do SW
- **DOM: NUNCA `appendChild`/reparent** em elemento existente — cria duplicata ou some
- **`DMPAY_UI`:** expõe `.open`, `.confirm` e `.alert` (alertar sem cancelar) — os três existem em `js/ui-modal.js:132`
- **`closeDrawer`:** privado em IIFE — usar `DMPAY_CP.closeDrawer()` ou `window.closeDrawer = closeDrawer`
- **`unsafe-inline` em `script-src` é necessário** — DM Pay tem inline event handlers em massa nos HTMLs

### Agente DmSync (servidor do cliente)
- **pyodbc + datetime:** passar objeto `datetime` diretamente, NUNCA string ISO (quebra no SQL Server com locale BR)
- **VENDAS iCommerce parou em 06/01/2023** — vendas atuais do PDV vão para `CUPOM_FISCAL_RECEBIMENTOS`
- **Tarefa Windows silent:** usar `pythonw.exe`, não `python.exe`
- **Filtro `own_cnpj`:** NF-es emitidas pelo próprio CNPJ do cliente são bloqueadas no sync

### Tela Vendas (CRÍTICA — não quebrar)
- Card lateral: 5 linhas fixas (Dinheiro, Crédito, Débito, PIX, Fiado) + Troco condicional
- **Dinheiro = valor BRUTO** (o que entrou no PDV)
- **Troco** só aparece quando `formas.troco < 0`, em vermelho
- Fórmula líquido: `totalVendasDia + totalFiadoRecebido − totalSangria`
- Timezone filtro: `.gte('received_at', dataIso + 'T00:00:00Z')` — **não trocar por cast `.eq(::date, ...)`**
- Versão estável de referência: `v04200542` — se regredir, diff contra esse

---

## Supabase Migrations aplicadas

```
001 — schema inicial
002 — fix function search_path
003 — uniqueness + autocomplete indexes
004 — boleto line validation
005 — audit_log uuid + ip
019 — asaas billing extras
020 — get_payables_situation (RPC Onda 0 (operador) — versionada retroativamente 2026-06-02)
(+ migrations segurança 2026-05-10 via SQL direto, ainda sem arquivo)
```

## Edge Functions ativas

| Function | Versão | Notas |
|---|---|---|
| `asaas-webhook` | v7 | fallback auto por `customer_id` |
| `asaas-criar-assinatura` | v11 | só platform admin, valor livre |
| `asaas-gerenciar-assinatura` | — | — |
| `asaas-checar-atrasos` | — | exige `x-cron-secret` |
| `criar-membro` | v5 | adiciona na allowlist antes de criar |

---

## Regras de trabalho

- Commitar e push automático após fix/feature — sem perguntar
- Merge `dev`→`main` automático após validar
- `node -c` em todo JS antes de subir
- NUNCA dizer "pronto" sem verificar de fato
- **Módulo por módulo** — 1 frente completa + deploy + validação, só depois próxima
- Resposta em português brasileiro
- Respostas breves e diretas — sem narrar o processo, só o resultado

---

## Objetivo sugerido para a 1ª frente no Codex

**Inventário completo do código atual:** ler módulo por módulo (JS por JS, HTML por HTML) e devolver um diagnóstico — o que está OK, o que tem dívida técnica, o que está desatualizado vs o que a memória diz.  
Isso serve de base para qualquer frente seguinte sem risco de editar o que não deve.

Alternativas se quiser ir direto pra uma feature:
- `"WhatsApp diário"` — próximo item mais valioso pro dono
- `"Validar Onda 0 (operador)"` — verificar se o card `get_payables_situation` está funcionando com dados reais de hoje
- `"Auditar divergência Obsidian vs código"` — Obsidian parou em 2026-05-03, código foi muito mais longe

---

## Checklist de saúde antes de qualquer deploy

- [ ] `node -c js/[arquivo].js` — zero erros
- [ ] Abrir no `npx serve -s .` local e testar tela modificada
- [ ] Confirmar que tela carrega sem erro no console
- [ ] `./deploy.sh "mensagem"` (nunca push manual)
- [ ] Verificar URL em produção e confirmar comportamento
