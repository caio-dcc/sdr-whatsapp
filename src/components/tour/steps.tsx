'use client'

import type { ReactNode } from 'react'
import { Text } from '@mantine/core'
import { SetupChecklist } from './Checklist'
import { Chain, FlowList } from './Flow'

export interface TourStep {
  id: string
  /** grupo mostrado no topo do cartão */
  section: 'Visão geral' | 'Configurar' | 'Operar' | 'Resultado'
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
    title: 'Como a operação funciona, de ponta a ponta',
    body: (
      <>
        <P>Este tour mostra o caminho de um contato: do card no Bitrix até virar um card qualificado, e onde você configura cada parte.</P>
        <FlowList />
        <Why>Cada fase depende da anterior. Se uma configuração faltar, o contato simplesmente não avança, e o tour mostra onde olhar.</Why>
      </>
    ),
  },
  {
    id: 'config-nav',
    section: 'Configurar',
    title: 'Tudo começa em Configurações',
    route: '/',
    target: '[data-nav="/configuracoes"]',
    admin: true,
    flow: 0,
    body: (
      <>
        <P>Os <b>webhooks</b> (e o funil e a etapa de cada um) são cadastrados em <b>Configurações → Bitrix24</b>. Depois, em cada <b>agente</b>, você escolhe de quais webhooks ele participa.</P>
        <Chain items={['Configurações: webhook + funil/etapa', 'Agente: participa do webhook', 'Número: envia as mensagens']} />
        <Why>O webhook decide <i>quando</i> prospectar; o agente decide <i>quem</i> conversa; o número é <i>por onde</i> a mensagem sai.</Why>
      </>
    ),
  },
  {
    id: 'conexao',
    section: 'Configurar',
    title: '1º: conecte o Bitrix24',
    route: '/configuracoes',
    target: '[data-tour="bx-conn"]',
    openWith: '[data-tour="tab-bitrix"]',
    admin: true,
    flow: 0,
    body: (
      <>
        <P>Cole a URL do <b>webhook de entrada</b> do Bitrix (formato <code>…/rest/1/xxxx/</code>), clique em <b>Testar</b> e depois em <b>Salvar conexão</b>.</P>
        <Ul items={['Com ela o sistema lê o telefone do lead/contato, lista seus funis e etapas e cria o card qualificado.', 'Sem salvar a conexão, as listas de funil e etapa ficam vazias.']} />
        <Why>É o “login” do sistema no Bitrix. Todo o resto depende dele.</Why>
      </>
    ),
  },
  {
    id: 'hook-url',
    section: 'Configurar',
    title: '2º: o webhook e a URL de saída',
    route: '/configuracoes',
    target: '[data-tour="hook-url"]',
    openWith: '[data-tour="tab-bitrix"]',
    admin: true,
    flow: 1,
    fallback: 'Salve o webhook para gerar a URL. Clique em “Adicionar webhook” e depois em “Salvar webhooks”.',
    body: (
      <>
        <P>Cada webhook tem uma <b>URL própria</b>. Cole-a no Bitrix em <b>Aplicativos → Webhooks de saída</b>, com os eventos de lead e negócio (criado e atualizado).</P>
        <Ul items={['Quando algo muda no card, o Bitrix avisa esta URL.', 'Pode haver vários webhooks: um por funil, campanha ou equipe.', '“Nova URL” invalida a antiga: use só se o endereço vazou.']} />
        <Why>O Bitrix só manda o ID do card. O sistema vai buscar o telefone e a etapa atuais dele, então a URL precisa estar no Bitrix para a automação começar.</Why>
      </>
    ),
  },
  {
    id: 'hook-stage',
    section: 'Configurar',
    title: '3º: funil e etapa que disparam',
    route: '/configuracoes',
    target: '[data-tour="hook-stage"]',
    openWith: '[data-tour="tab-bitrix"]',
    admin: true,
    flow: 1,
    body: (
      <>
        <P>Aqui está a regra principal: o webhook <b>só dispara</b> se o card estiver <b>nesta etapa deste funil</b>. Em qualquer outra, o evento é ignorado.</P>
        <Chain items={['Card vai para “Prospectar”', 'Bitrix avisa o webhook', 'Etapa confere?', 'Entra na fila']} />
        <Ul items={['Obrigatório: sem funil e etapa o webhook não prospecta ninguém.', 'O mesmo telefone nunca entra duas vezes: mexer no card de novo não duplica a prospecção.']} />
        <Why>Assim você controla a prospecção pelo próprio Bitrix: mover o card para a etapa certa liga o robô; qualquer outra etapa o mantém desligado.</Why>
      </>
    ),
  },
  {
    id: 'hook-agents',
    section: 'Configurar',
    title: '4º: quais números atendem esse funil e etapa',
    route: '/configuracoes',
    target: '[data-tour="hook-agents"]',
    openWith: '[data-tour="tab-bitrix"]',
    admin: true,
    flow: 2,
    body: (
      <>
        <P>Escolha os <b>números de WhatsApp</b> que atendem os leads deste funil e etapa. O <b>agente é o de cada número</b> (definido nas conexões).</P>
        <Ul items={['Com vários números, cada lead vai para o que enviou menos no dia.', 'Número sem agente (ou com o agente desligado) não atende: o aviso laranja mostra qual.', 'Números conectados agora têm prioridade; se nenhum estiver, o lead espera na fila.', 'Vazio = qualquer número com agente ligado.']} />
        <Why>Dá para ter um funil atendido por um número e outro funil por outros, cada um com seu agente, e dividir a carga entre números para reduzir o risco de bloqueio no WhatsApp.</Why>
      </>
    ),
  },
  {
    id: 'hook-dest',
    section: 'Configurar',
    title: '5º: para onde vai o card qualificado',
    route: '/configuracoes',
    target: '[data-tour="hook-dest"]',
    openWith: '[data-tour="tab-bitrix"]',
    admin: true,
    flow: 6,
    body: (
      <>
        <P>Quando a conversa dá certo (reunião ou contrato), o sistema cria um card novo. Aqui você define <b>em qual funil e etapa</b> ele nasce.</P>
        <Ul items={['“Usar o funil padrão” segue a configuração geral (próximo passo).', '“Funil específico” dá a este webhook um destino só dele.']} />
        <Why>O funil que <i>dispara</i> (entrada) e o que <i>recebe</i> (qualificados) costumam ser diferentes: prospecção de um lado, vendas do outro.</Why>
      </>
    ),
  },
  {
    id: 'hook-default',
    section: 'Configurar',
    title: 'Funil padrão dos qualificados',
    route: '/configuracoes',
    target: '[data-tour="bx-default"]',
    openWith: '[data-tour="tab-bitrix"]',
    admin: true,
    flow: 6,
    body: (
      <>
        <P>É o destino usado por todo webhook que não tem funil próprio. Escolha <b>Negócio</b> ou <b>Lead</b>, o funil, a etapa de entrada e a origem.</P>
        <Why>Garante que nenhum card qualificado fique sem lugar para cair, mesmo em webhooks novos.</Why>
      </>
    ),
  },
  {
    id: 'agentes-btn',
    section: 'Configurar',
    title: '6º: os agentes SDR',
    route: '/',
    target: '[data-tour="btn-agents"]',
    flow: 2,
    body: (
      <>
        <P>Um <b>agente</b> é a “personalidade” do SDR: nome, empresa, instruções e 3 entradas de documentos de treinamento. Um agente pode atender vários números.</P>
        <P>Clique em <b>Agentes</b> para criar ou editar.</P>
        <Why>Separar o agente do número permite trocar de número (ou ter vários) sem refazer o treinamento.</Why>
      </>
    ),
  },
  {
    id: 'numeros',
    section: 'Configurar',
    title: '7º: os números de WhatsApp',
    route: '/',
    target: '[data-tour="connections"]',
    flow: 3,
    body: (
      <>
        <P>Cada <b>conexão</b> é um número de WhatsApp. Use <b>Adicionar</b>, leia o QR code (ou use o código de pareamento) e escolha o <b>agente</b> daquele número no cartão.</P>
        <Ul items={['Um número sem agente só recebe: quem responde é uma pessoa.', 'Número desconectado ou banido não envia: o lead vai para outro número do agente, se houver.']} />
        <Why>A mensagem sai de um dos números escolhidos no webhook, com o agente daquele número. Sem número conectado, o lead espera na fila.</Why>
      </>
    ),
  },
  {
    id: 'envio',
    section: 'Operar',
    title: 'O que acontece quando o card cai na etapa',
    route: '/',
    target: '[data-tour="running"]',
    flow: 3,
    body: (
      <>
        <P>O contato entra na fila e o sistema segue esta lógica, sempre com cuidado para não ser bloqueado:</P>
        <Ul
          items={[
            <>Só envia dentro do <b>horário comercial</b> e abaixo do <b>limite diário</b> por número.</>,
            <>Espera um <b>intervalo aleatório</b> entre uma prospecção e outra.</>,
            <>1ª mensagem: <b>confirma a identidade</b> (“Sim/Não”).</>,
            'Sem resposta, manda uma 2ª (“está aí?”). Se continuar em silêncio, a conversa é encerrada como “sem resposta”.',
          ]}
        />
        <Why>Esses limites imitam um atendimento humano. Ajuste os valores em Configurações → Operação.</Why>
      </>
    ),
  },
  {
    id: 'rodando',
    section: 'Operar',
    title: 'Conversas rodando, por número',
    route: '/',
    target: '[data-tour="running"]',
    flow: 4,
    body: (
      <>
        <P>Aqui estão as conversas em andamento, agrupadas por <b>número (instância)</b>. Abra um grupo para ver a grade com lead, telefone, card, situação e última mensagem.</P>
        <Ul
          items={[
            <>A barra <b>X/10</b> é a nota de “como está indo”: etapa, engajamento, respostas pendentes e tempo parado.</>,
            'Verde (7+) vai bem, amarelo (4–6) pede atenção, vermelho (até 3) está esfriando.',
            '“Precisa de humano” aparece quando o cliente pede uma pessoa ou o SDR não resolve.',
          ]}
        />
        <Why>Você prioriza o que está esfriando sem ler todas as conversas.</Why>
      </>
    ),
  },
  {
    id: 'chat',
    section: 'Operar',
    title: 'Acompanhe e assuma a conversa',
    route: '/',
    target: '[data-tour="chat"]',
    flow: 4,
    body: (
      <>
        <P>Clique em uma conversa para vê-la aqui em tempo real. Cada mensagem mostra quem falou: o <b>SDR (IA)</b>, o cliente ou o <b>atendente</b> (nome da instância).</P>
        <Ul items={['“Assumir conversa” pausa o robô: a partir daí você responde.', '“Devolver ao agente” religa o robô quando quiser.', 'Marque como concluída ou falha manualmente pelo menu ao lado.']} />
        <Why>O robô cuida do volume; você entra só quando a conversa pede uma pessoa.</Why>
      </>
    ),
  },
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
        <P>Nesta lista ficam os contatos do Bitrix com conversa concluída ou fracassada, com o atendente (nome e número). Clique para ver a conversa.</P>
        <Chain items={['Sucesso', 'Card no funil', 'Resumo anexado', 'Vendedor avisado']} />
        <Why>O vendedor recebe o lead já qualificado, com contexto, e não precisa reler a conversa.</Why>
      </>
    ),
  },
  {
    id: 'fim',
    section: 'Visão geral',
    title: 'Sua configuração, agora',
    body: (
      <>
        <P>Veja o que já está pronto e o que falta para a prospecção automática funcionar:</P>
        <SetupChecklist />
        <Why>Você pode refazer este tour quando quiser pelo ícone no canto inferior direito.</Why>
      </>
    ),
  },
]
