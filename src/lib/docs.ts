/*
 * Conteúdo da página /documentacao. Texto com **negrito** (renderizado em DocsView).
 * Ao criar uma tela ou rota nova, acrescente aqui.
 */

export interface DocItem {
  title: string
  /** parágrafos; **negrito** é suportado */
  body: string[]
  /** passo a passo opcional */
  steps?: string[]
}
export interface DocSection {
  id: string
  title: string
  intro: string
  items: DocItem[]
}
export interface ApiRoute {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  path: string
  /** quem pode chamar */
  perm: 'login' | 'assumir' | 'relatórios' | 'treinar' | 'admin' | 'token' | 'público'
  what: string
}

export const SECTIONS: DocSection[] = [
  {
    id: 'visao',
    title: 'Visão geral',
    intro: 'O sistema é um **SDR (pré-vendas) automático por WhatsApp** ligado ao **Bitrix24**: o card entra numa etapa, a IA conversa com o cliente, marca a reunião e entrega o lead ao vendedor.',
    items: [
      {
        title: 'O caminho de um lead',
        body: ['Do card ao vendedor, tudo acontece sozinho; a equipe só acompanha e **assume a conversa quando quiser**.'],
        steps: [
          '**Card entra na etapa** configurada no webhook (ou você inicia uma **Prospecção manual**).',
          'O sistema escolhe um **número** do webhook (o que enviou menos no dia) e o **agente** daquele número.',
          'A IA envia a **confirmação de identidade** e conduz a conversa, **contra-argumentando** as objeções.',
          'Se o cliente topa, a IA oferece horários e **cadastra a reunião no calendário** (e no Bitrix do vendedor, se ativado).',
          'A **triagem da IA** avalia se o lead agendou, quer fechar ou não quis, e mostra as barras de personalidade.',
          '**Reunião ou contrato:** o card qualificado é criado no funil de destino e o vendedor é avisado. **Recusa:** a conversa é encerrada e vai para o relatório.',
        ],
      },
      {
        title: 'Conceitos',
        body: [
          '**Número (conexão):** um WhatsApp conectado por QR Code. Cada número tem **um agente**.',
          '**Agente:** a identidade da IA (nome, empresa, instruções, voz) com seus **3 grupos de documentos de treinamento**. Um agente pode atender **vários números**.',
          '**Webhook:** uma URL que o Bitrix chama quando um card muda. Define **funil, etapa, números e informações do card**.',
          '**Conversa:** o diálogo com um cliente. Tem **modo** (agente, humano, encerrada) e **desfecho** (sucesso ou falha).',
        ],
      },
    ],
  },
  {
    id: 'telas',
    title: 'Telas',
    intro: 'Cada tela tem uma rota. O menu lateral só mostra o que **o seu perfil pode usar**.',
    items: [
      {
        title: 'Dashboard — `/`',
        body: [
          '**Conversas rodando:** lista por número, com busca por **palavra-chave, valor ou ID do card Bitrix**. O botão **“Ignorar números não vindos do Bitrix”** esconde as conversas corporativas importadas do WhatsApp.',
          '**Conversa ativa:** o chat em tempo real. **Assumir conversa** pausa a IA; **Devolver ao agente** a retoma. Mostra a **Triagem da IA** e as barras de **tom de voz**, **boa recepção**, **temperatura**, **demora para responder** e **compreensão**.',
          '**Linha do Tempo:** clique no cabeçalho da conversa para ver as etapas, o **resumo minucioso** e as **métricas** (inclui o **tempo até a 1ª mensagem**).',
          '**Conexões de WhatsApp:** conectar por QR Code, escolher o **agente do número**, ligar/desligar e importar o **histórico**.',
        ],
      },
      {
        title: 'Prospecção — `/prospeccao`',
        body: [
          'Dispara um **contato avulso**. Escolha **agente, finalidade (SDR, cobrança, negociação, venda), tom e instrução**; use **{{campo}}** para citar informações do card.',
          '**Importar card do Bitrix:** informe o **ID** de um negócio ou lead e o sistema preenche **telefone, nome, empresa** e traz todas as informações do card para a IA.',
          'Ao **Iniciar**, o formulário **desliza para uma coluna** e abre o acompanhamento: **chat à direita**, **análise da IA** (salva como resumo) e a barra de **orientação**.',
          '**Argumentos:** botões (benefícios, prova social, urgência…) que **instruem a IA**; o campo de texto também **não envia mensagem**: a IA reescreve a orientação **no tom escolhido**.',
        ],
      },
      {
        title: 'Calendário — `/calendario`',
        body: ['Reuniões marcadas pela IA, por vendedor, com **baixa** (realizada/cancelada). Abaixo: a **lista de clientes** concluídos e o painel **Desempenho da operação**.', '**Desempenho:** conclusão e fracasso **por número**, funil da **abordagem** e **contra-argumentação** por tema. **Clique** em qualquer bloco para abrir **exemplos reais** num modal.'],
      },
      {
        title: 'Relatório — `/relatorio`',
        body: ['Totais do período (prospectadas, respostas, **concluídas**, **falhas**, reuniões, contratos), **motivos de falha**, gráfico diário e tabela **por número**. Exige a permissão **relatórios**.'],
      },
      {
        title: 'Configurações — `/configuracoes` (admin)',
        body: [
          '**Bitrix24:** conexão, **webhooks** e funil padrão dos qualificados. No webhook, o **assistente em 4 passos** escolhe **Funil → Etapa → Informações do card → Prospecção automática**.',
          '**Operação:** horário comercial, limite diário por número, intervalos, tempos de reenvio e desistência.',
          '**Modelos de IA:** provedor, modelo e chaves (também usadas pela **voz** do agente).',
        ],
      },
      { title: 'Permissões — `/permissoes` (admin)', body: ['Cadastro de colaboradores: **admin**, **assumir conversas**, **subir documentos**, **ver relatórios** e **vendedor** (recebe reuniões e fechamentos). Cada pessoa pode ter uma **chave de acesso**.'] },
      { title: 'Documentação — `/documentacao`', body: ['Esta página: telas, funcionalidades e **todas as rotas da API**.'] },
    ],
  },
  {
    id: 'funcionalidades',
    title: 'Funcionalidades',
    intro: 'O que o sistema faz por baixo das telas.',
    items: [
      {
        title: 'Números por webhook (funil/etapa)',
        body: ['Em cada webhook você escolhe **quais números atendem** aquele funil e etapa. O lead vai para o número com **menos envios no dia**, usando o **agente daquele número**. **Vazio = qualquer número** com agente ligado. Sem número conectado, o lead **espera na fila**.', '`?agent=Nome` na URL do webhook restringe aos números de **um agente**.'],
      },
      {
        title: 'Informações do card para a IA',
        body: ['No assistente do webhook você marca os campos do card (e do contato) que a IA precisa. Na configuração do agente eles aparecem como **chips**: clique para inserir **{{campo}}** nas instruções. Mesmo sem inserir, a IA **recebe todos** no contexto do cliente. Campo sem valor vira **“(não informado)”**.'],
      },
      {
        title: 'Triagem e “personalidade” do lead',
        body: [
          '**Tom de voz (0–10):** 10 = cordial, 0 = agressivo (xingamento ou grosseria sempre derruba a nota).',
          '**Boa recepção (0–10):** 0 = recebeu mal ou cortou, 10 = recebeu bem.',
          '**Temperatura (0–10):** 0 = frio, 10 = quente (quer avançar).',
          '**Demora para responder:** tempo médio de resposta (sem custo de IA).',
          '**Compreensão (0–10):** 0 = não entendeu a explicação do bot, 10 = entendeu bem.',
          '**Triagem:** **Agendou**, **Não quis**, **Interessado** ou **Indefinido**. Reunião registrada **sempre** vale “Agendou”. Sem chave de IA, o sistema usa **regras por palavras**.',
        ],
      },
      {
        title: 'Contra-argumentação e abordagem',
        body: ['O painel de desempenho reconhece **objeções** do cliente (preço, sem tempo, vou pensar, desconfiança, já tem, sem interesse), mede se a IA **respondeu**, se o cliente **seguiu a conversa** e se **converteu**.'],
      },
      {
        title: 'Histórico do WhatsApp e conversas importadas',
        body: ['O histórico dos números vira conversas **somente de consulta/atendimento humano**: a IA **não responde** a elas e elas ficam **fora dos relatórios**.'],
      },
      {
        title: 'Objetivo e ferramentas do agente',
        body: [
          'Cada finalidade da prospecção tem uma **meta**: **SDR** marca reunião com um advogado; **Cobrança** recebe (gera o **link de pagamento**); **Negociação** chega a um acordo; **Venda** compra o **precatório** (levanta os dados, cria o card e marca reunião).',
          'Ferramentas: **gerar_link_pagamento** (só com valor do card ou combinado no chat, e dentro do limite), **criar_card_bitrix**, **avisar_equipe_messenger** (mensagem no messenger do Bitrix, máx. 3 por conversa), **listar_advogados** e **agendar_reuniao** (escolhe um advogado da lista pelo nome).',
          'O link é configurado em **Configurações → Pagamento** (URL própria com `{{valor}}` ou Mercado Pago). As **instruções da equipe** são ordens para a IA: ela nunca as repete ao cliente.',
        ],
      },
      {
        title: 'Prospecção automática (Bitrix)',
        body: [
          'Quando o card **cai na etapa** do webhook, o Bitrix chama o sistema, que **lê o card**, acha o telefone e a IA começa a conversa. O telefone pode estar no contato, no próprio card ou no campo **“número correto”**.',
          'Cada webhook tem o **objetivo da IA** (finalidade, tom, instrução e como abrir). Contatos que já estavam no histórico do WhatsApp **entram na prospecção**; quem **já foi prospectado** não recebe mensagem de novo.',
          'Em **Configurações → Bitrix24** o painel **Prontidão** mostra o que falta (HTTPS público, chave de IA, números, evento recebido) e **“Testar com um card”** mostra o que aconteceria, sem enviar nada.',
          'No Bitrix é preciso cadastrar o **webhook de SAÍDA** apontando para a URL do webhook (só funciona em **HTTPS** público).',
        ],
      },
      {
        title: 'Segurança da IA',
        body: ['A IA **nunca revela dados de outros clientes**, só consulta processos do **CPF que o próprio cliente informou** e **não promete** resultado, prazo ou valor fora dos documentos.'],
      },
    ],
  },
]

export const API: { group: string; routes: ApiRoute[] }[] = [
  {
    group: 'Sessão',
    routes: [
      { method: 'GET', path: '/api/health', perm: 'público', what: 'Verifica se o servidor está no ar.' },
      { method: 'POST', path: '/api/auth/login', perm: 'público', what: 'Entra com a chave de acesso.' },
      { method: 'POST', path: '/api/auth/logout', perm: 'login', what: 'Sai da sessão.' },
      { method: 'GET', path: '/api/auth/me', perm: 'login', what: 'Quem sou eu e quais permissões tenho.' },
    ],
  },
  {
    group: 'Conversas',
    routes: [
      { method: 'GET', path: '/api/dashboard', perm: 'login', what: 'Tudo do painel numa chamada (conversas, números, contadores).' },
      { method: 'GET', path: '/api/conversations?q=&bitrix=1', perm: 'login', what: 'Busca conversas por palavra, valor ou ID do card; `bitrix=1` ignora as não vindas do Bitrix.' },
      { method: 'GET', path: '/api/conversations/:id', perm: 'login', what: 'Detalhe: mensagens, lead, reunião e **traits** (barras de personalidade).' },
      { method: 'GET', path: '/api/messages/:id/media', perm: 'login', what: 'Áudio ou imagem de uma mensagem.' },
      { method: 'POST', path: '/api/conversations/:id/read', perm: 'login', what: 'Zera as não lidas.' },
      { method: 'GET', path: '/api/conversations/:id/summary', perm: 'login', what: 'Resumo salvo (gera se não houver).' },
      { method: 'POST', path: '/api/conversations/:id/summarize', perm: 'login', what: 'Recalcula o resumo.' },
      { method: 'POST', path: '/api/conversations/:id/takeover', perm: 'assumir', what: '**Assume** a conversa (pausa a IA).' },
      { method: 'POST', path: '/api/conversations/:id/release', perm: 'assumir', what: '**Devolve** a conversa à IA.' },
      { method: 'POST', path: '/api/conversations/:id/messages', perm: 'assumir', what: 'Envia uma mensagem como atendente humano.' },
      { method: 'POST', path: '/api/conversations/:id/close', perm: 'assumir', what: 'Encerra como sucesso ou falha.' },
      { method: 'POST', path: '/api/conversations/:id/nudge-agent', perm: 'assumir', what: 'Pede à IA que responda agora.' },
      { method: 'POST', path: '/api/conversations/:id/guide', perm: 'assumir', what: '**Orienta a IA** (texto e/ou argumento) sem enviar nada ao cliente; ela escreve no tom escolhido.' },
      { method: 'POST', path: '/api/conversations/:id/analysis', perm: 'assumir', what: 'Análise da IA da prospecção; **salva como resumo**.' },
      { method: 'DELETE', path: '/api/conversations/:id', perm: 'assumir', what: 'Exclui a conversa.' },
    ],
  },
  {
    group: 'Prospecção manual',
    routes: [
      { method: 'POST', path: '/api/prospect', perm: 'assumir', what: 'Cria o lead e entra na fila (agente, finalidade, tom, instrução, **card** e **bitrixRef**).' },
      { method: 'GET', path: '/api/prospect/:leadId', perm: 'assumir', what: 'Acompanha: status do lead e **id da conversa** quando ela nasce.' },
      { method: 'POST', path: '/api/bitrix/card', perm: 'assumir', what: '**Importa um card** (negócio ou lead) pelo ID.' },
      { method: 'GET', path: '/api/guide/arguments', perm: 'assumir', what: 'Botões de argumento disponíveis.' },
    ],
  },
  {
    group: 'Números (conexões WhatsApp)',
    routes: [
      { method: 'GET', path: '/api/instances', perm: 'login', what: 'Lista os números.' },
      { method: 'POST', path: '/api/instances', perm: 'admin', what: 'Cria um número.' },
      { method: 'PATCH', path: '/api/instances/:id', perm: 'admin', what: 'Edita (nome, agente, ligado, prioridade).' },
      { method: 'DELETE', path: '/api/instances/:id', perm: 'admin', what: 'Remove (e tira dos webhooks).' },
      { method: 'POST', path: '/api/instances/:id/connect', perm: 'admin', what: 'Conecta (gera o QR Code).' },
      { method: 'POST', path: '/api/instances/:id/pair', perm: 'admin', what: 'Conecta por código de pareamento.' },
      { method: 'POST', path: '/api/instances/:id/disconnect', perm: 'admin', what: 'Desconecta.' },
    ],
  },
  {
    group: 'Agentes e documentos',
    routes: [
      { method: 'GET', path: '/api/agents', perm: 'login', what: 'Lista os agentes e seus números.' },
      { method: 'POST', path: '/api/agents', perm: 'admin', what: 'Cria um agente.' },
      { method: 'PATCH', path: '/api/agents/:id', perm: 'treinar', what: 'Edita identidade, instruções e voz.' },
      { method: 'DELETE', path: '/api/agents/:id', perm: 'admin', what: 'Exclui (só sem números).' },
      { method: 'GET', path: '/api/agents/:id/hooks', perm: 'login', what: 'Webhooks em que o agente atua, com as **informações do card**.' },
      { method: 'PUT', path: '/api/agents/:id/hooks', perm: 'admin', what: 'Escolhe os números do agente em cada webhook.' },
      { method: 'GET', path: '/api/agents/:id/docs', perm: 'login', what: 'Documentos de treinamento.' },
      { method: 'POST', path: '/api/agents/:id/docs', perm: 'treinar', what: 'Envia um documento.' },
      { method: 'GET', path: '/api/docs/:id', perm: 'login', what: 'Lê um documento.' },
      { method: 'DELETE', path: '/api/docs/:id', perm: 'treinar', what: 'Remove um documento.' },
    ],
  },
  {
    group: 'Leads, agenda e relatórios',
    routes: [
      { method: 'POST', path: '/api/leads', perm: 'assumir', what: 'Cadastra leads (JSON) para prospectar.' },
      { method: 'GET', path: '/api/leads', perm: 'login', what: 'Lista de leads.' },
      { method: 'GET', path: '/api/clients/finished', perm: 'login', what: 'Clientes do Bitrix concluídos ou fracassados.' },
      { method: 'GET', path: '/api/meetings?from=&to=', perm: 'login', what: 'Reuniões do período.' },
      { method: 'PATCH', path: '/api/meetings/:id', perm: 'assumir', what: 'Baixa: realizada ou cancelada.' },
      { method: 'GET', path: '/api/report?from=&to=', perm: 'relatórios', what: 'Relatório do período.' },
      { method: 'GET', path: '/api/insights?from=&to=', perm: 'relatórios', what: 'Desempenho por número, **abordagem** e **contra-argumentação** com exemplos.' },
    ],
  },
  {
    group: 'Bitrix24',
    routes: [
      { method: 'POST', path: '/api/bitrix/test', perm: 'admin', what: 'Testa o webhook de entrada.' },
      { method: 'GET', path: '/api/bitrix/users', perm: 'admin', what: 'Usuários do Bitrix.' },
      { method: 'GET', path: '/api/bitrix/pipelines?entity=deal|lead', perm: 'admin', what: 'Funis e etapas.' },
      { method: 'GET', path: '/api/bitrix/fields?entity=deal|lead', perm: 'admin', what: 'Campos do card e do contato.' },
      { method: 'GET', path: '/api/dispatch/pipelines', perm: 'assumir', what: 'Funis e etapas (negócios e leads) para a lista de disparos.' },
      { method: 'GET', path: '/api/dispatch/cards?entity=&pipeline=&stage=', perm: 'assumir', what: 'Cards da etapa, em ordem, com a situação de cada número.' },
      { method: 'POST', path: '/api/dispatch/start', perm: 'assumir', what: 'Coloca os cards na fila de prospecção, em ordem, para o agente escolhido.' },
      { method: 'POST', path: '/api/bitrix/import-users', perm: 'admin', what: 'Importa usuários como colaboradores.' },
      { method: 'POST', path: '/webhook/leads/:token', perm: 'token', what: '**Webhook de entrada**: aceita eventos do Bitrix ou leads em JSON.' },
    ],
  },
  {
    group: 'Configurações e permissões',
    routes: [
      { method: 'GET', path: '/api/settings', perm: 'admin', what: 'Todas as configurações.' },
      { method: 'PUT', path: '/api/settings/bitrix', perm: 'admin', what: 'Conexão e funil padrão.' },
      { method: 'PUT', path: '/api/settings/hooks', perm: 'admin', what: 'Webhooks: etapa, números, informações do card e funil de destino.' },
      { method: 'POST', path: '/api/settings/hooks/:id/token', perm: 'admin', what: 'Gera nova URL do webhook.' },
      { method: 'PUT', path: '/api/settings/operation', perm: 'admin', what: 'Horários, limites e tempos.' },
      { method: 'PUT', path: '/api/settings/llm', perm: 'admin', what: 'Provedor e modelo de IA.' },
      { method: 'PUT', path: '/api/settings/secret', perm: 'admin', what: 'Chaves de API.' },
      { method: 'GET', path: '/api/readiness', perm: 'admin', what: 'Checagem de **prontidão** da prospecção automática (o que falta e como resolver).' },
      { method: 'POST', path: '/api/settings/hooks/:id/test', perm: 'admin', what: '**Testa o webhook com um card real**, sem enviar nada ao cliente.' },
      { method: 'PUT', path: '/api/settings/payment', perm: 'admin', what: 'Provedor do **link de pagamento** e valor máximo.' },
      { method: 'PUT', path: '/api/settings/legal', perm: 'admin', what: 'Consulta de processos.' },
      { method: 'GET', path: '/api/llm/models', perm: 'admin', what: 'Modelos disponíveis no provedor.' },
      { method: 'GET', path: '/api/events', perm: 'admin', what: 'Registro de eventos do sistema.' },
      { method: 'GET', path: '/api/collaborators', perm: 'admin', what: 'Colaboradores e permissões.' },
      { method: 'POST', path: '/api/collaborators', perm: 'admin', what: 'Cria colaborador.' },
      { method: 'PATCH', path: '/api/collaborators/:id', perm: 'admin', what: 'Edita permissões.' },
      { method: 'POST', path: '/api/collaborators/:id/key', perm: 'admin', what: 'Gera chave de acesso.' },
      { method: 'DELETE', path: '/api/collaborators/:id/key', perm: 'admin', what: 'Revoga a chave.' },
      { method: 'DELETE', path: '/api/collaborators/:id', perm: 'admin', what: 'Remove o colaborador.' },
    ],
  },
]
