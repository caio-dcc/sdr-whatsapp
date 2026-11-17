'use client'

import type { ReactNode } from 'react'
import { Text } from '@mantine/core'
import { SetupChecklist } from './Checklist'
import { Chain, FlowList } from './Flow'

export interface TourStep {
  id: string
  /** grupo mostrado no topo do cartão */
  section: 'Visão geral' | 'Agentes' | 'Bitrix e LPs' | 'Números' | 'Ao vivo' | 'Resultado'
  title: string
  /** tela onde o passo acontece */
  route?: string
  /** elemento a destacar (seletor CSS); sem ele o cartão fica no centro */
  target?: string
  /** se o alvo não existir, clica neste elemento para abri-lo (ex.: o botão que abre o painel de agentes) */
  openWith?: string
  /** mantém o painel lateral aberto (por padrão ele é fechado ao entrar no passo) */
  keepDrawer?: boolean
  /** fase do fluxo (0–6) que este passo explica; aparece como trilho no cartão */
  flow?: number
  /** só administradores veem */
  admin?: boolean
  /** o que mostrar quando o alvo não existe na tela (ex.: nenhum agente criado ainda) */
  fallback?: string
  body: ReactNode
}

const P = ({ children }: { children: ReactNode }) => (
  <Text size="xs" lh={1.45}>
    {children}
  </Text>
)
const Why = ({ children }: { children: ReactNode }) => (
  <div className="rounded-md border-l-2 border-[var(--mantine-primary-color-filled)] bg-[var(--mantine-color-dark-6)] px-2 py-1.5">
    <Text size="11px" lh={1.4} c="gray.3">
      <b>Por quê?</b> {children}
    </Text>
  </div>
)
const Ul = ({ items }: { items: ReactNode[] }) => (
  <ul className="m-0 flex list-disc flex-col gap-1 pl-4">
    {items.map((t, i) => (
      <li key={i}>
        <Text size="xs" lh={1.4} component="span">
          {t}
        </Text>
      </li>
    ))}
  </ul>
)

export const TOUR_STEPS: TourStep[] = [
  {
    id: 'inicio',
    section: 'Visão geral',
    title: 'Do lead da landing page ao card qualificado',
    body: (
      <>
        <P>Este tour percorre o sistema todo, na ordem em que você configura: <b>agente</b> (quem fala), <b>Bitrix + landing pages</b> (quando disparar), <b>números</b> (por onde enviar) e o <b>acompanhamento ao vivo</b>.</P>
        <FlowList />
        <Why>Cada fase depende da anterior. Se uma configuração faltar, o lead simplesmente não avança, e o tour mostra onde olhar. Use as setas do teclado para ir e voltar.</Why>
      </>
    ),
  },

  // ───────── 1. Agentes ─────────
  {
    id: 'agentes-nav',
    section: 'Agentes',
    title: '1º: crie e treine o agente SDR',
    route: '/',
    target: '[data-nav="/agentes"]',
    flow: 2,
    body: (
      <>
        <P>O <b>agente</b> é a “personalidade” do SDR: nome, empresa, instruções, mensagens fixas e documentos de treinamento. Um agente pode atender <b>vários números</b>.</P>
        <P>Tudo sobre ele fica na tela <b>Agentes</b>: dossiê, comportamento e um playground para testá-lo sem WhatsApp.</P>
        <Why>Separar o agente do número deixa trocar ou somar números sem refazer o treinamento.</Why>
      </>
    ),
  },
  {
    id: 'agentes-escolha',
    section: 'Agentes',
    title: 'Escolha o agente e edite',
    route: '/agentes',
    target: '[data-tour="agents-picker"]',
    flow: 2,
    fallback: 'Ainda não há agente. Peça a um administrador, ou crie em Dashboard → Conexões de WhatsApp → Agentes → Novo agente.',
    body: (
      <>
        <P>Escolha o agente na lista. O botão <b>Editar</b> abre o painel de configuração (identidade, mensagens e documentos), que vemos a seguir.</P>
        <Ul items={['Novo agente: Editar → “Novo agente” (administradores).', 'Editar exige a permissão de “subir documentos”.']} />
      </>
    ),
  },
  {
    id: 'agente-identidade',
    section: 'Agentes',
    title: 'Identidade e instruções',
    route: '/agentes',
    target: '[data-tour="agent-identity"]',
    openWith: '[data-tour="agents-edit"]',
    keepDrawer: true,
    flow: 2,
    fallback: 'Escolha um agente na tela para abrir o painel de edição.',
    body: (
      <>
        <P><b>Nome de gestão</b> aparece nas listas; <b>nome de apresentação</b> é como o SDR se apresenta ao lead; <b>empresa</b> completa a apresentação.</P>
        <P>Em <b>Instruções extras</b> ficam as regras do agente: tom, público e o que nunca dizer. Use <code>{'{{campo}}'}</code> para citar informações do card do Bitrix.</P>
        <Why>Para leads de LP, descreva aqui a oferta e a origem (“o lead preencheu o formulário da página X”): a IA abre a conversa já com contexto.</Why>
      </>
    ),
  },
  {
    id: 'agente-mensagens',
    section: 'Agentes',
    title: 'Mensagens do disparo automático',
    route: '/agentes',
    target: '[data-tour="agent-messages"]',
    openWith: '[data-tour="agents-edit"]',
    keepDrawer: true,
    flow: 3,
    body: (
      <>
        <P>São os textos enviados em momentos fixos. Nada fica escondido no código: o que está aqui é o que o lead recebe.</P>
        <Ul
          items={[
            <><b>1ª mensagem</b>: confirma a identidade (“Sim/Não”). É o disparo automático.</>,
            <><b>Reconfirmação</b>: se a resposta não for Sim nem Não.</>,
            <><b>2ª mensagem</b>: lembrete se o lead não responde.</>,
            <><b>Orientação após o “Sim”</b>: instrução interna para a 1ª resposta da IA.</>,
          ]}
        />
        <Why>Use <code>{'{{nome}}'}</code>, <code>{'{{agente}}'}</code> e <code>{'{{empresa}}'}</code>: a 1ª mensagem chega personalizada para cada lead da LP.</Why>
      </>
    ),
  },
  {
    id: 'agente-docs',
    section: 'Agentes',
    title: 'Documentos de treinamento',
    route: '/agentes',
    target: '[data-tour="agent-docs"]',
    openWith: '[data-tour="agents-edit"]',
    keepDrawer: true,
    flow: 4,
    body: (
      <>
        <P>São 3 entradas de texto (roteiros, objeções, ofertas, FAQ). A cada mensagem do lead, o SDR busca os <b>trechos mais relevantes</b> e responde com base neles.</P>
        <Ul items={['Documentos grandes são cortados (≈7 mil caracteres cada).', 'O agente sempre fala português e nunca revela dados de outros clientes.']} />
        <Why>Quanto melhor o material, menos conversas precisam de um humano.</Why>
      </>
    ),
  },
  {
    id: 'agente-dossie',
    section: 'Agentes',
    title: 'Dossiê: tudo sobre o agente num só lugar',
    route: '/agentes',
    target: '[data-tour="tab-dossie"]',
    flow: 2,
    body: (
      <>
        <P>O <b>Dossiê</b> reúne identidade, mensagens, documentos, <b>desempenho</b>, conversas recentes, <b>números</b> que ele atende e <b>webhooks do Bitrix</b> que o acionam.</P>
        <Why>É o quadro de conferência: se um agente não atende nenhum número ou webhook, ele não recebe leads, e aqui isso aparece.</Why>
      </>
    ),
  },
  {
    id: 'agente-comportamento',
    section: 'Agentes',
    title: 'Comportamento: regras, tons e barreiras',
    route: '/agentes',
    target: '[data-tour="tab-comportamento"]',
    flow: 4,
    body: (
      <>
        <P>Mostra como o agente decide: regras, tons de conversa, ferramentas (agendar reunião, criar card, avisar a equipe), cadência de retorno e barreiras de segurança.</P>
        <Why>Antes de ligar o disparo automático, confirme aqui o que a IA pode e não pode fazer.</Why>
      </>
    ),
  },
  {
    id: 'agente-playground',
    section: 'Agentes',
    title: 'Playground: teste antes de disparar',
    route: '/agentes',
    target: '[data-tour="agents-playground"]',
    openWith: '[data-tour="tab-playground"]',
    flow: 4,
    fallback: 'O playground exige a permissão de assumir conversas e um agente selecionado.',
    body: (
      <>
        <P>Converse com o agente <b>sem WhatsApp</b>: fale como o lead (ou oriente a IA como equipe) e veja as respostas, as ferramentas usadas e a análise da conversa.</P>
        <Why>Nada é enviado a clientes reais. Teste as objeções mais comuns da sua LP e ajuste instruções e documentos antes de ativar o webhook.</Why>
      </>
    ),
  },

  // ───────── 2. Números ─────────
  {
    id: 'numeros',
    section: 'Números',
    title: '2º: conecte o número de WhatsApp do agente',
    route: '/',
    target: '[data-tour="connections"]',
    flow: 3,
    body: (
      <>
        <P>Cada <b>conexão</b> é um número. Use <b>Adicionar</b>, escolha o <b>agente</b> daquele número e leia o QR code (ou o código de pareamento).</P>
        <Ul items={['Um número sem agente só recebe: quem responde é uma pessoa.', 'Desconectado ou banido não envia: o lead vai para outro número do agente, se houver.']} />
        <Why>A mensagem sai de um dos números escolhidos no webhook, com o agente daquele número. Sem número conectado, o lead espera na fila.</Why>
      </>
    ),
  },

  // ───────── 3. Bitrix e LPs ─────────
  {
    id: 'config-nav',
    section: 'Bitrix e LPs',
    title: '3º: configurações do Bitrix24',
    route: '/',
    target: '[data-nav="/configuracoes"]',
    admin: true,
    flow: 0,
    body: (
      <>
        <P>Os <b>webhooks</b>, com funil e etapa de cada um, ficam em <b>Configurações → Bitrix24</b>.</P>
        <Chain items={['LP: formulário', 'Bitrix: lead/negócio', 'Webhook: etapa certa', 'Agente conversa']} />
        <Why>Os formulários e landing pages do Bitrix (CRM Forms) criam o lead no funil. O webhook decide <i>quando</i> o sistema prospecta; o agente, <i>quem</i> conversa.</Why>
      </>
    ),
  },
  {
    id: 'conexao',
    section: 'Bitrix e LPs',
    title: 'Conecte o sistema ao Bitrix24',
    route: '/configuracoes',
    target: '[data-tour="bx-conn"]',
    openWith: '[data-tour="tab-bitrix"]',
    admin: true,
    flow: 0,
    body: (
      <>
        <P>Cole a URL do <b>webhook de entrada</b> do Bitrix (<code>…/rest/1/xxxx/</code>), clique em <b>Testar</b> e depois em <b>Salvar conexão</b>.</P>
        <Ul items={['Com ela o sistema lê o telefone e os campos do lead que veio da LP, lista funis e etapas e cria o card qualificado.', 'Sem salvar, as listas de funil e etapa ficam vazias.']} />
        <Why>É o “login” do sistema no Bitrix. Todo o resto depende dele.</Why>
      </>
    ),
  },
  {
    id: 'lp-campos',
    section: 'Bitrix e LPs',
    title: 'Na LP: o formulário precisa capturar o telefone',
    route: '/configuracoes',
    target: '[data-tour="bx-conn"]',
    openWith: '[data-tour="tab-bitrix"]',
    admin: true,
    flow: 0,
    body: (
      <>
        <P>No formulário da landing page do Bitrix, inclua os campos <b>Nome</b> e <b>Telefone</b> (mapeados para o lead). Sem telefone o sistema não tem para quem escrever.</P>
        <Ul
          items={[
            'O sistema procura o telefone no contato, no próprio card ou no campo “número correto”.',
            'Campos extras da LP (produto, cidade, campanha) podem ser repassados à IA, na etapa “Informações do card” do webhook.',
            'Defina a origem/campanha no formulário para separar LPs em webhooks diferentes.',
          ]}
        />
        <Why>Quanto mais contexto da LP chega à IA, mais natural é a 1ª conversa e menor a chance de o lead achar que é spam.</Why>
      </>
    ),
  },
  {
    id: 'hook-url',
    section: 'Bitrix e LPs',
    title: 'O webhook e a URL de saída',
    route: '/configuracoes',
    target: '[data-tour="hook-url"]',
    openWith: '[data-tour="tab-bitrix"]',
    admin: true,
    flow: 1,
    fallback: 'Salve o webhook para gerar a URL. Clique em “Adicionar webhook” e depois em “Salvar webhooks”.',
    body: (
      <>
        <P>Cada webhook tem uma <b>URL própria</b>. Cole-a no Bitrix em <b>Aplicativos → Webhooks de saída</b>, com os eventos de lead e negócio (criado e atualizado).</P>
        <Ul items={['Lead criado pela LP dispara “lead criado”; mover o card dispara “atualizado”.', 'Pode haver vários webhooks: um por LP, funil, campanha ou equipe.', '“Nova URL” invalida a antiga: use só se o endereço vazou.']} />
        <Why>O Bitrix só manda o ID do card. O sistema busca telefone e etapa atuais, então a URL precisa estar no Bitrix para a automação começar.</Why>
      </>
    ),
  },
  {
    id: 'hook-stage',
    section: 'Bitrix e LPs',
    title: 'Funil e etapa que disparam',
    route: '/configuracoes',
    target: '[data-tour="hook-stage"]',
    openWith: '[data-tour="tab-bitrix"]',
    admin: true,
    flow: 1,
    body: (
      <>
        <P>Regra principal: o webhook <b>só dispara</b> se o card estiver <b>nesta etapa deste funil</b>. Em qualquer outra, o evento é ignorado.</P>
        <Chain items={['LP cria o lead na etapa “Novo”', 'Bitrix avisa o webhook', 'Etapa confere?', 'Entra na fila']} />
        <Ul items={['Escolha a etapa em que os leads das LPs caem (ou para onde a automação do Bitrix os move).', 'O mesmo telefone nunca entra duas vezes: mexer no card de novo não duplica.']} />
        <Why>Você controla o disparo pelo próprio Bitrix: a etapa certa liga o robô; qualquer outra o mantém desligado.</Why>
      </>
    ),
  },
  {
    id: 'hook-agents',
    section: 'Bitrix e LPs',
    title: 'Quais números atendem esse funil e etapa',
    route: '/configuracoes',
    target: '[data-tour="hook-agents"]',
    openWith: '[data-tour="tab-bitrix"]',
    admin: true,
    flow: 2,
    body: (
      <>
        <P>Escolha os <b>números</b> que atendem os leads deste webhook. O <b>agente é o de cada número</b> (definido na conexão).</P>
        <Ul items={['Com vários números, cada lead vai para o que enviou menos no dia.', 'Número sem agente (ou com agente desligado) não atende: o aviso laranja mostra qual.', 'Conectados agora têm prioridade; se nenhum estiver, o lead espera na fila.', 'Vazio = qualquer número com agente ligado.']} />
        <Why>Cada LP pode ter seu agente e dividir a carga entre números para reduzir o risco de bloqueio no WhatsApp.</Why>
      </>
    ),
  },
  {
    id: 'hook-dest',
    section: 'Bitrix e LPs',
    title: 'Para onde vai o card qualificado',
    route: '/configuracoes',
    target: '[data-tour="hook-dest"]',
    openWith: '[data-tour="tab-bitrix"]',
    admin: true,
    flow: 6,
    body: (
      <>
        <P>Quando a conversa dá certo (reunião ou contrato), o sistema cria um card novo. Aqui você define <b>em qual funil e etapa</b> ele nasce.</P>
        <Ul items={['“Usar o funil padrão” segue a configuração geral (próximo passo).', '“Funil específico” dá a este webhook um destino só dele.']} />
        <Why>O funil que <i>dispara</i> (leads da LP) e o que <i>recebe</i> (qualificados) costumam ser diferentes: prospecção de um lado, vendas do outro.</Why>
      </>
    ),
  },
  {
    id: 'hook-default',
    section: 'Bitrix e LPs',
    title: 'Funil padrão dos qualificados',
    route: '/configuracoes',
    target: '[data-tour="bx-default"]',
    openWith: '[data-tour="tab-bitrix"]',
    admin: true,
    flow: 6,
    body: (
      <>
        <P>Destino usado por todo webhook sem funil próprio. Escolha <b>Negócio</b> ou <b>Lead</b>, o funil, a etapa de entrada e a origem.</P>
        <Why>Garante que nenhum card qualificado fique sem lugar para cair, mesmo em webhooks novos.</Why>
      </>
    ),
  },
  {
    id: 'prontidao',
    section: 'Bitrix e LPs',
    title: 'Prontidão: confira antes de ligar',
    route: '/configuracoes',
    target: '[data-tour="bx-ready"]',
    openWith: '[data-tour="tab-bitrix"]',
    admin: true,
    flow: 1,
    body: (
      <>
        <P>Este painel mostra, em tempo real, o que falta para a prospecção automática funcionar: HTTPS público, chave de IA, números conectados e se o Bitrix já enviou algum evento.</P>
        <Ul items={['“Testar com um card” simula um lead da LP e mostra o que aconteceria, sem enviar nada.', 'Crie um lead de teste na LP e veja o evento chegar aqui.']} />
        <Why>Valida o caminho inteiro sem arriscar mensagens a clientes reais.</Why>
      </>
    ),
  },

  // ───────── 4. Ao vivo ─────────
  {
    id: 'envio',
    section: 'Ao vivo',
    title: 'O que acontece quando o lead cai na etapa',
    route: '/',
    target: '[data-tour="running"]',
    flow: 3,
    body: (
      <>
        <P>O lead entra na fila e o sistema segue esta lógica, sempre com cuidado para não ser bloqueado:</P>
        <Ul
          items={[
            <>Só envia dentro do <b>horário comercial</b> e abaixo do <b>limite diário</b> por número.</>,
            <>Espera um <b>intervalo aleatório</b> entre uma prospecção e outra.</>,
            <>1ª mensagem: <b>confirma a identidade</b> (“Sim/Não”).</>,
            'Sem resposta, manda uma 2ª (“está aí?”). Se continuar em silêncio, encerra como “sem resposta”.',
          ]}
        />
        <Why>Esses limites imitam um atendimento humano. Ajuste em Configurações → Operação.</Why>
      </>
    ),
  },
  {
    id: 'rodando',
    section: 'Ao vivo',
    title: 'Acompanhe ao vivo: conversas rodando',
    route: '/',
    target: '[data-tour="running"]',
    flow: 4,
    body: (
      <>
        <P>Aqui estão as conversas em andamento, agrupadas por <b>número</b>. A tela se atualiza sozinha: lead novo, resposta e mudança de situação aparecem sem recarregar.</P>
        <Ul
          items={[
            <>A barra <b>X/10</b> é a nota de “como está indo”: etapa, engajamento, respostas pendentes e tempo parado.</>,
            'Verde (7+) vai bem, amarelo (4–6) pede atenção, vermelho (até 3) está esfriando.',
            '“Precisa de humano” aparece quando o cliente pede uma pessoa ou o SDR não resolve.',
            'Busque por palavra-chave, valor ou ID do card Bitrix.',
          ]}
        />
        <Why>Você prioriza o que está esfriando sem ler todas as conversas.</Why>
      </>
    ),
  },
  {
    id: 'chat',
    section: 'Ao vivo',
    title: 'Leia e assuma a conversa em tempo real',
    route: '/',
    target: '[data-tour="chat"]',
    flow: 4,
    body: (
      <>
        <P>Clique em uma conversa para vê-la aqui. Cada mensagem mostra quem falou: o <b>SDR (IA)</b>, o cliente ou o <b>atendente</b>.</P>
        <Ul items={['“Assumir conversa” pausa o robô: a partir daí você responde.', '“Devolver ao agente” religa o robô quando quiser.', 'Marque como concluída ou falha manualmente pelo menu ao lado.', 'O botão de linha do tempo mostra o resumo e cada etapa da conversa.']} />
        <Why>O robô cuida do volume; você entra só quando a conversa pede uma pessoa.</Why>
      </>
    ),
  },
  {
    id: 'paineis',
    section: 'Ao vivo',
    title: 'Monte o seu painel de acompanhamento',
    route: '/',
    target: '[data-tour="finished"]',
    flow: 5,
    body: (
      <>
        <P>Cada quadrante do Dashboard tem um <b>X</b>. Feche o que não usa para dar espaço aos outros: ele vai para a barra da direita, e um clique o reabre.</P>
        <Why>Num monitor dedicado, deixe só “Rodando” e “Conversa” e acompanhe a operação como um painel de controle.</Why>
      </>
    ),
  },
  {
    id: 'prospeccao',
    section: 'Ao vivo',
    title: 'Dispare um lead avulso (prospecção manual)',
    route: '/prospeccao',
    target: '[data-tour="prospect-form"]',
    flow: 3,
    fallback: 'A prospecção manual exige a permissão de assumir conversas.',
    body: (
      <>
        <P>Para um lead que não veio do webhook, informe o <b>ID do card</b> do Bitrix (o sistema importa telefone, nome e campos) ou preencha à mão, escolha o <b>agente</b> e o <b>tom</b> e dispare.</P>
        <Why>Ideal para testar o agente de ponta a ponta com o seu próprio número antes de abrir a LP ao público.</Why>
      </>
    ),
  },

  // ───────── 5. Resultado ─────────
  {
    id: 'concluidas',
    section: 'Resultado',
    title: 'Concluídas e fracassadas',
    route: '/',
    target: '[data-tour="finished"]',
    flow: 5,
    body: (
      <>
        <P>Toda conversa termina com um resultado e um motivo:</P>
        <Ul
          items={[
            <><b>Concluída:</b> reunião marcada ou cliente quer fechar contrato.</>,
            <><b>Fracasso:</b> sem resposta, recusou, contato errado, pediu para parar ou número indisponível.</>,
          ]}
        />
        <Why>O motivo alimenta o relatório e evita insistir com quem pediu para parar.</Why>
      </>
    ),
  },
  {
    id: 'qualificado',
    section: 'Resultado',
    title: 'O card qualificado chega ao Bitrix',
    route: '/calendario',
    target: '[data-tour="clients"]',
    flow: 6,
    body: (
      <>
        <P>Em caso de <b>sucesso</b>, o sistema cria o card no funil de destino, anexa o <b>resumo da conversa</b>, avisa o vendedor no chat do Bitrix e agenda o compromisso no calendário.</P>
        <P>Nesta lista ficam os contatos do Bitrix com conversa concluída ou fracassada, com o atendente. Clique para ver a conversa.</P>
        <Chain items={['Sucesso', 'Card no funil', 'Resumo anexado', 'Vendedor avisado']} />
        <Why>O vendedor recebe o lead já qualificado, com contexto, e não precisa reler a conversa.</Why>
      </>
    ),
  },
  {
    id: 'relatorio',
    section: 'Resultado',
    title: 'Relatório: meça cada LP e cada SDR',
    route: '/relatorio',
    flow: 5,
    body: (
      <>
        <P>Escolha o período e veja conversas iniciadas, desfechos, motivos de fracasso e o desempenho de cada SDR.</P>
        <Why>Mostra se a LP está gerando leads que respondem e viram reunião, e onde a conversa esfria.</Why>
      </>
    ),
  },
  {
    id: 'fim',
    section: 'Visão geral',
    title: 'Sua configuração, agora',
    route: '/',
    body: (
      <>
        <P>Veja o que já está pronto e o que falta para o disparo automático das LPs funcionar:</P>
        <SetupChecklist />
        <Why>Refaça este tour quando quiser pelo ícone no canto inferior direito.</Why>
      </>
    ),
  },
]
