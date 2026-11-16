# Operação SDR · WhatsApp

Prospecção por WhatsApp com agentes SDR (Baileys + LangChain), vários números unificados num painel único e integração com o Bitrix24.

## Rodar

```bash
cp .env.example .env      # opcional: chaves de IA, Datajud, ADMIN_KEY…
npm install
npm run dev               # web em http://localhost:3200 · servidor (API/Baileys/agentes) em :4120
```

Na 1ª execução o console mostra a **chave de administrador** (ou use `ADMIN_KEY` no `.env`). Depois: Configurações → Modelos de IA (chave do provedor), Configurações → Bitrix24 (webhook de entrada e funil), e Dashboard → Adicionar (vincular o número por QR code).

> O servidor Baileys mantém conexões WebSocket permanentes: rode em máquina/VPS/container sempre ligado (não em funções serverless da Vercel). A web (Next.js) pode ficar em qualquer lugar que alcance o servidor (`SERVER_URL`).

## Telas

| Rota | O que faz |
|---|---|
| `/` Dashboard | 4 quadrantes redimensionáveis (tamanhos salvos): **Conexões de WhatsApp** (adicionar/remover/reconectar, agente + 3 entradas de documentos por número), **Conversas concluídas** (sucesso/falha), **Conversas rodando** (de qual número → para qual), **Conversa ativa** (acompanhar e assumir) |
| `/configuracoes` | Bitrix24 (webhook, funil/etapa do lead bem-sucedido, avisos), leads (webhook de entrada + colar lista), operação (tempos, limites, horários de reunião), modelos de IA, fontes jurídicas |
| `/calendario` | Reuniões por dia com o vendedor atribuído |
| `/relatorio` | Período livre: funil, falhas por motivo, evolução diária, resultado por número |
| `/permissoes` | Quem assume conversas, treina IA, vê relatórios, é vendedor/admin; chave de acesso por pessoa (importa usuários do Bitrix) |

## Origem dos números a prospectar

Os números vêm do **webhook de saída do Bitrix24** (Configurações → Bitrix24 mostra a URL): cada lead/negócio/contato criado ou atualizado dispara o evento, o sistema lê o telefone via REST e o número da operação inicia a conversa. Opcional: filtrar por etapa (ex.: só quando o card entra em “Prospectar”). Mensagens de números que não foram prospectados são ignoradas.

## Regras do SDR (código em `server/flows`)

1. **Confirmação primeiro**: a 1ª mensagem só pede *Sim* ou *Não* para a identidade (nada sigiloso).
2. **Regra das 2 mensagens**: sem resposta → 2ª mensagem (“Olá, o(a) senhor(a) está aí?! Há um processo…”) → sem resposta de novo → encerra como falha. Resposta negativa/“não”/pedido para parar encerra **sem enviar mais nada**.
3. **Fallback de números**: número banido/caído → o próximo lead pula para outro número conectado; conversas abertas são migradas com resumo.
4. **Agente LangChain** (`server/agent`): ferramentas para horários/agendamento com vendedor, consulta de processos por CPF (DJEN + Datajud, e provedor privado opcional), atualização do lead, confirmação de fechamento de contrato (só após o cliente confirmar; avisa vendedores no Bitrix com prioridade), passar para humano.
5. **Sigilo**: sempre em português; CPF só é consultado se o próprio cliente o informou na conversa; CPFs alheios nunca saem nas respostas.

## Testes

```bash
npm test      # lógica + fluxo completo com WhatsApp simulado (sem rede, sem IA)
npm run typecheck
```

## Observações sobre as fontes jurídicas

- **DJEN** (`comunicaapi.pje.jus.br`) é pesquisado por texto; só vale resultado cujo texto contém o CPF (o DJEN costuma ocultar documentos das partes, então nem sempre há retorno).
- **Datajud** (CNJ) não indexa CPF: é usado para detalhar cada processo achado (classe, órgão, última movimentação). Chave pública em `datajud-wiki.cnj.jus.br/api-publica/acesso`.
- Para busca direta por CPF configure um provedor privado (ex.: Infosimples) em Configurações → Consulta jurídica; a resposta é lida de forma tolerante a formatos.
