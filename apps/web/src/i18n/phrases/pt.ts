import type { PhraseCatalog } from "../phrases";
import { syncPt } from "./sync/pt";
import { handoffPt } from "./handoff/pt";
import { iphonePt } from "./iphone/pt";
import { machineLabelsPt } from "./machineLabels/pt";
import { actionMachinePt } from "./actionMachine/pt";
import { coordinatorMessagesPt } from "./coordinatorMessages/pt";
import { providerSignInPt } from "./providerSignIn/pt";
import { limitHopsPt } from "./limitHops/pt";
import { installedPagesPt } from "./installedPages/pt";
import { guidedTourPt } from "./guidedTour/pt";
import { helperChatsPt } from "./helperChats/pt";
import { skillInstallScopePt } from "./skillInstallScope/pt";
import { accountConnectorsPt } from "./accountConnectors/pt";
import { mcpSignInPt } from "./mcpSignIn/pt";
import { deviceStepsPt } from "./deviceSteps/pt";
import { previewUnreachablePt } from "./previewUnreachable/pt";
import { guidedAddPt } from "./guidedAdd/pt";
import { starNoticePt } from "./starNotice/pt";
import { featureLoadPt } from "./featureLoad/pt";

/** Brazilian Portuguese Settings titles and labels, "você", as in the message catalog. */
export const pt: PhraseCatalog = {
  ...syncPt,
  ...skillInstallScopePt,
  ...accountConnectorsPt,
  ...mcpSignInPt,
  ...deviceStepsPt,
  ...previewUnreachablePt,
  ...guidedAddPt,
  ...starNoticePt,
  ...featureLoadPt,
  ...handoffPt,
  ...iphonePt,
  ...machineLabelsPt,
  ...actionMachinePt,
  ...coordinatorMessagesPt,
  ...providerSignInPt,
  ...limitHopsPt,
  ...installedPagesPt,
  ...guidedTourPt,
  ...helperChatsPt,
  About: "Sobre",
  "Accent color": "Cor de destaque",
  Account: "Conta",
  "Account name": "Nome da conta",
  "Accounts & integrations": "Contas e integrações",
  Actions: "Ações",
  "Add a device with a code": "Adicionar um dispositivo com um código",
  "Add this project on another machine. Every machine runs its own coordinator.":
    "Adicione este projeto em outra máquina. Cada máquina executa seu próprio coordenador.",
  "Make this project and the same project on another machine one project. Each machine keeps its own coordinator.":
    "Faça deste projeto e do mesmo projeto em outra máquina um só projeto. Cada máquina mantém seu próprio coordenador.",
  "Needs an update: this machine is on a version from before every machine ran its own coordinator.":
    "Precisa de atualização: esta máquina está em uma versão anterior a cada máquina ter seu próprio coordenador.",
  "Pick {project} on another machine. It joins this project and keeps its own coordinator.":
    "Escolha {project} em outra máquina. Ele entra neste projeto e mantém seu próprio coordenador.",
  "Pick {project} on another machine. Linking makes them one project; each machine keeps its own coordinator.":
    "Escolha {project} em outra máquina. A vinculação faz deles um só projeto; cada máquina mantém seu próprio coordenador.",
  "{joining} has joined the project; retry to finish listing it on {kept}.":
    "{joining} entrou no projeto; tente novamente para terminar de registrá-lo em {kept}.",
  "Runs its own coordinator for this project.":
    "Executa seu próprio coordenador para este projeto.",
  "Update SpecWithCode on {machine} to link projects.":
    "Atualize o SpecWithCode em {machine} para vincular projetos.",
  "Use this machine from a browser on a phone or another computer, also when SpecWithCode Connect is off or cannot be reached. The SpecWithCode app signed in to the same Connect account needs no code.":
    "Use esta máquina a partir do navegador de um celular ou de outro computador, também quando o SpecWithCode Connect estiver desligado ou inacessível. O app SpecWithCode conectado à mesma conta do Connect não precisa de código.",
  "Add a device": "Adicionar um dispositivo",
  "Add a machine": "Adicionar máquina",
  "Add project starts in": "Pasta inicial ao adicionar projeto",
  Advanced: "Avançado",
  "Advanced connections": "Conexões avançadas",
  "Adversarial review": "Revisão adversarial",
  "Agent browser access": "Acesso dos agentes ao navegador",
  "Agent computer access": "Acesso dos agentes ao computador",
  "Agent device access": "Acesso dos agentes a dispositivos",
  "Agent installation": "Instalação de agentes",
  "Agent instructions": "Instruções para agentes",
  Agents: "Agentes",
  "Agents are paused": "Os agentes estão pausados",
  "Alert when a thread needs you": "Avisar quando uma thread precisar de você",
  "Also back up syncs to the repository's remote":
    "Também fazer backup das sincronizações no remoto do repositório",
  "Also served by": "Também servido por",
  "Also treat these as secrets": "Também tratar estes como segredos",
  App: "App",
  "App folder": "Pasta do app",
  "App folder size": "Tamanho da pasta do app",
  Appearance: "Aparência",
  Archive: "Arquivar",
  "Archive confirmation": "Confirmação ao arquivar",
  "Archive inactive chats": "Arquivar chats inativos",
  "Archived threads": "Threads arquivadas",
  Arguments: "Argumentos",
  "Artifacts and logs": "Artefatos e logs",
  Assistant: "Assistente",
  "Authorized clients": "Clientes autorizados",
  "Auto model routing": "Escolha automática de modelo",
  "Auto-resolve verified merged threads":
    "Resolver automaticamente threads mescladas e verificadas",
  "Auto-resume limited threads": "Retomar automaticamente threads limitadas",
  "Auto-show floating preview": "Mostrar automaticamente a prévia flutuante",
  "Automatic worktree cleanup": "Limpeza automática de worktrees",
  "Background activity": "Atividade em segundo plano",
  Behavior: "Comportamento",
  "Binary path": "Caminho do executável",
  "Bitbucket credentials": "Credenciais do Bitbucket",
  "Branch naming instructions": "Instruções de nome de branch",
  "Branch prefix": "Prefixo de branch",
  Browser: "Navegador",
  "Browser profile for agents": "Perfil de navegador para agentes",
  "Browser profiles": "Perfis de navegador",
  "Browser recording frame rate": "Taxa de quadros das gravações do navegador",
  "CODEX_HOME path": "Caminho do CODEX_HOME",
  "Capture animations": "Animações de captura",
  "Capture flash": "Flash de captura",
  "Capture shortcut": "Atalho de captura",
  "Capture sound": "Som de captura",
  "Chat history": "Histórico de chats",
  "Chat width": "Largura do chat",
  "ChatGPT account": "Conta do ChatGPT",
  "Check for updates automatically": "Verificar atualizações automaticamente",
  Checkouts: "Cópias de trabalho",
  Chrome: "Chrome",
  "Chrome for agents": "Chrome para agentes",
  "Claude in Chrome (optional)": "Claude no Chrome (opcional)",
  "Claude workflow mode": "Modo de workflows do Claude",
  "Claude workflows": "Workflows do Claude",
  "Code & machines": "Código e máquinas",
  "Code font": "Fonte do código",
  "Codex runtime": "Runtime do Codex",
  "Collapse composer on scroll": "Recolher o campo de mensagem ao rolar",
  "Color scheme": "Esquema de cores",
  "Colors & themes": "Cores e temas",
  "Compact archived chats": "Compactar chats arquivados",
  "Composer context": "Contexto do campo de mensagem",
  Confirmations: "Confirmações",
  "Connect private machines automatically": "Conectar máquinas privadas automaticamente",
  "Context window indicator": "Indicador da janela de contexto",
  "Continue threads after restarts": "Continuar threads após reiniciar",
  Contrast: "Contraste",
  "Could not check SpecWithCode Connect": "Não foi possível verificar o SpecWithCode Connect",
  "Could not load your phones": "Não foi possível carregar seus celulares",
  "Cursor account": "Conta do Cursor",
  "Cursor account usage": "Uso da conta do Cursor",
  "Custom worktree folder": "Pasta de worktrees personalizada",
  Danger: "Zona de perigo",
  "Data & privacy": "Dados e privacidade",
  "Default browser appearance": "Aparência padrão do navegador",
  "Default browser profile": "Perfil de navegador padrão",
  "Default browser viewport": "Viewport padrão do navegador",
  "Default browser zoom": "Zoom padrão do navegador",
  "Default diff file state": "Estado padrão dos arquivos no diff",
  "Default merge method": "Método de merge padrão",
  "Default model": "Modelo padrão",
  "Delete confirmation": "Confirmação ao excluir",
  "Delete inactive worktrees": "Excluir worktrees inativas",
  "Delete merged worktrees": "Excluir worktrees mescladas",
  "Delete old browser artifacts": "Excluir artefatos antigos do navegador",
  "Delete old rotated logs": "Excluir logs rotacionados antigos",
  "Delete old scratch folders": "Excluir pastas temporárias antigas",
  "Delete unchanged worktrees": "Excluir worktrees sem alterações",
  "Delete worktrees with deleted threads": "Excluir worktrees de threads excluídas",
  "Design systems": "Design systems",
  "Detailed history": "Histórico detalhado",
  "Device hosts": "Hosts de dispositivos",
  "Device hub": "Central de dispositivos",
  Devices: "Dispositivos",
  Diagnostics: "Diagnóstico",
  "Diagnostics report": "Relatório de diagnóstico",
  "Diff colors": "Cores do diff",
  "Diff layout": "Layout do diff",
  "Different actions across environments": "Ações diferentes em cada ambiente",
  "Display name": "Nome de exibição",
  "Download in the background": "Baixar em segundo plano",
  Driver: "Driver",
  "Environment identification": "Identificação do ambiente",
  "Environment-wide setting. Select an environment to change it.":
    "Configuração de todo o ambiente. Selecione um ambiente para alterá-la.",
  Environments: "Ambientes",
  Error: "Erro",
  "Everyday work": "Trabalho do dia a dia",
  "Follow change request templates": "Seguir modelos de solicitação de mudança",
  "Follow-up behavior": "Comportamento de acompanhamento",
  "Font smoothing": "Suavização de fontes",
  General: "Geral",
  "Git fetch interval": "Intervalo do git fetch",
  "GitHub accounts and token": "Contas e token do GitHub",
  "GitHub sharing": "Compartilhamento no GitHub",
  "Glass opacity": "Opacidade do vidro",
  "Google account": "Conta do Google",
  "Hardest work": "Trabalho mais difícil",
  "Health check interval": "Intervalo de verificação de integridade",
  "Help improve SpecWithCode": "Ajude a melhorar o SpecWithCode",
  "Hide whitespace changes": "Ocultar mudanças de espaços",
  "Hold webhooks while offline": "Reter webhooks quando offline",
  "Host & collection": "Host e coleta",
  "In-app notifications": "Notificações no app",
  "Include app text": "Incluir texto do app",
  "Install automatically": "Instalar automaticamente",
  "Instrumented application I/O": "E/S instrumentada do aplicativo",
  Integrations: "Integrações",
  Interface: "Interface",
  "Interface font": "Fonte da interface",
  "Keep active chats per project": "Chats ativos por projeto",
  "Keep awake while sessions work": "Manter acordado enquanto sessões trabalham",
  "Keep this project's threads ready to move": "Manter as threads deste projeto prontas para mover",
  "Keep threads ready to move": "Manter threads prontas para mover",
  Keybindings: "Atalhos de teclado",
  Language: "Idioma",
  "Latest Failures": "Falhas mais recentes",
  "Learned model preferences": "Preferências de modelo aprendidas",
  "Limited permissions": "Permissões limitadas",
  "Linked routine": "Rotina vinculada",
  "Live Processes": "Processos ativos",
  "Live process tree": "Árvore de processos ativos",
  "Load balancing": "Balanceamento de carga",
  "MCP connections": "Conexões MCP",
  Machines: "Máquinas",
  Messaging: "Mensagens",
  "Minimum tier": "Nível mínimo",
  Model: "Modelo",
  "Model tier per task": "Nível de modelo por tarefa",
  "Model tiers": "Níveis de modelo",
  Models: "Modelos",
  Mods: "Mods",
  "Most Common Failures": "Falhas mais comuns",
  Motion: "Movimento",
  "Moving work": "Mover trabalho",
  "Moving work between machines": "Mover trabalho entre máquinas",
  "Name and icon": "Nome e ícone",
  "Native sessions": "Sessões nativas",
  "Network access": "Acesso à rede",
  "New keybinding": "Novo atalho",
  "New threads": "Novas threads",
  "No hubs configured.": "Nenhuma central configurada.",
  "No matching routines": "Nenhuma rotina correspondente",
  "No routines": "Nenhuma rotina",
  "No routines for active projects": "Nenhuma rotina para projetos ativos",
  "No routines match these filters": "Nenhuma rotina corresponde a estes filtros",
  "Open links in": "Abrir links em",
  "Open source licenses": "Licenças de código aberto",
  Organization: "Organização",
  "Other machines": "Outras máquinas",
  "Other thread alerts": "Outros alertas de threads",
  Overrides: "Substituições",
  "Paid API models": "Modelos de API pagos",
  "Pair a phone": "Parear um celular",
  "Pair a phone with a private QR code": "Parear um celular com um QR code privado",
  "Panel animations": "Animações de painéis",
  "Pause running work after": "Pausar trabalho em andamento após",
  Permissions: "Permissões",
  "Personal assistant": "Assistente pessoal",
  Phone: "Celular",
  "Plan mode (legacy)": "Modo de plano (antigo)",
  "Proactive panels": "Painéis proativos",
  "Product improvement and diagnostics": "Melhoria do produto e diagnóstico",
  Project: "Projeto",
  "Project defaults and overrides": "Padrões e substituições do projeto",
  "Project grouping": "Agrupamento de projetos",
  "Project order": "Ordem dos projetos",
  "Project overview": "Visão geral do projeto",
  "Projects & threads": "Projetos e threads",
  "Prompt font": "Fonte do prompt",
  "Provider update checks": "Verificação de atualizações dos provedores",
  Providers: "Provedores",
  "Providers Auto may use": "Provedores que o Auto pode usar",
  "Publish agent activity": "Publicar atividade dos agentes",
  "Purge deleted chats": "Apagar chats excluídos definitivamente",
  "Quality preference": "Preferência de qualidade",
  "Quit shortcut": "Atalho para sair",
  "Reconnect the selected environment to change this setting.":
    "Reconecte o ambiente selecionado para alterar esta configuração.",
  "Refresh upstreams at startup": "Atualizar upstreams ao iniciar",
  "Regular and frontier models": "Modelos comuns e de fronteira",
  "Remove agent credits when merging": "Remover créditos de agentes ao fazer merge",
  "Resource History": "Histórico de recursos",
  "Resource monitor": "Monitor de recursos",
  "Resource timeline": "Linha do tempo de recursos",
  "Response streaming": "Streaming de respostas",
  "Response style": "Estilo de resposta",
  "Restart automatically when idle": "Reiniciar automaticamente quando ocioso",
  "Restart when idle waits up to": "Reiniciar quando ocioso espera até",
  "Retry once on the usual model": "Tentar de novo uma vez no modelo de sempre",
  "Review depth": "Profundidade da revisão",
  "Reviewer order": "Ordem dos revisores",
  "Rich text composer": "Campo de mensagem com formatação",
  "Routine unavailable": "Rotina indisponível",
  Routines: "Rotinas",
  Runtime: "Runtime",
  Search: "Pesquisar",
  "Search settings": "Pesquisar configurações",
  "Secret files": "Arquivos secretos",
  "Send shortcut": "Atalho para enviar",
  "Server environment": "Ambiente do servidor",
  "Server listener": "Listener do servidor",
  "Set on the Project page": "Definido na página do projeto",
  Settings: "Configurações",
  "Settings breadcrumb": "Trilha de navegação das configurações",
  Setup: "Configuração",
  "Setup unavailable": "Configuração indisponível",
  "Shadow home path": "Caminho da home sombra",
  "Show What you can do": "Mostrar “O que você pode fazer”",
  "Show key presses in recordings": "Mostrar teclas pressionadas nas gravações",
  "Show mouse presses in recordings": "Mostrar cliques do mouse nas gravações",
  "Show skills in slash menu": "Mostrar habilidades no menu /",
  "Sidebar (inbox)": "Barra lateral (caixa de entrada)",
  "Sidebar (legacy)": "Barra lateral (antiga)",
  "Simulator limit": "Limite do simulador",
  "Simulator support": "Suporte ao simulador",
  Skills: "Habilidades",
  "Slowest Spans": "Spans mais lentos",
  SnapShots: "Snapshots",
  "Snooze limited threads": "Adiar threads limitadas",
  "Source Control": "Controle de versão",
  "Source control": "Controle de versão",
  "Source control writer model": "Modelo de escrita do controle de versão",
  "Source control writing style": "Estilo de escrita do controle de versão",
  "Span Logs": "Logs de spans",
  "SpecWithCode Browser extension": "Extensão de navegador do SpecWithCode",
  "SpecWithCode Connect": "SpecWithCode Connect",
  "SpecWithCode Connect account": "Conta do SpecWithCode Connect",
  "SpecWithCode service": "Serviço do SpecWithCode",
  "Start from origin": "Começar do origin",
  Storage: "Armazenamento",
  Submodules: "Submódulos",
  "Suggested prompts": "Prompts sugeridos",
  "Tailscale HTTPS": "Tailscale HTTPS",
  "Team rules": "Regras da equipe",
  Telegram: "Telegram",
  "Telegram channel": "Canal do Telegram",
  "Terminal font": "Fonte do terminal",
  "Text generation": "Geração de texto",
  "Text generation model": "Modelo de geração de texto",
  Themes: "Temas",
  "Third-party notices": "Avisos de terceiros",
  "This connection does not have permission to change environment settings.":
    "Esta conexão não tem permissão para alterar as configurações do ambiente.",
  "This machine": "Esta máquina",
  "Thread notifications": "Notificações de threads",
  "Time format": "Formato de hora",
  "What threads show": "O que as threads mostram",
  "Top Span Names": "Nomes de spans mais frequentes",
  "Trace Diagnostics": "Diagnóstico de traces",
  "Try first": "Tentar primeiro",
  "Turn summary": "Resumo do turno",
  Typography: "Tipografia",
  "Unavailable selection": "Seleção indisponível",
  "Unpin confirmation": "Confirmação ao desafixar",
  "Update required": "Atualização necessária",
  "Update track": "Canal de atualização",
  "Usage data": "Dados de uso",
  "Usage reporting": "Relatórios de uso",
  "Usage reporting only": "Somente relatórios de uso",
  "Use Jev for decisions": "Usar Jev para decisões",
  "Use machines with unknown usage": "Usar máquinas com uso desconhecido",
  "Use quota before it resets": "Usar a cota antes de reiniciar",
  "Use worktrees": "Usar worktrees",
  Variables: "Variáveis",
  Version: "Versão",
  "Voice calls with the coordinator": "Chamadas de voz com o coordenador",
  "WSL backend": "Backend do WSL",
  "WSL only": "Somente WSL",
  "Warn when the app folder is large": "Avisar quando a pasta do app estiver grande",
  "When a thread finishes": "Quando uma thread terminar",
  "Who can run work here": "Quem pode executar trabalho aqui",
  "Word wrap": "Quebra de linha",
  "Working section (beta)": "Seção Em andamento (beta)",
  Workspace: "Espaço de trabalho",
  "Worktree branch naming": "Nomes de branches de worktree",
  "Worktree cleanup": "Limpeza de worktrees",
  "Worktree storage": "Armazenamento de worktrees",
  Worktrees: "Worktrees",
  "Your data": "Seus dados",
  "specweave-studio.json is invalid": "specweave-studio.json é inválido",
  "Clear settings search": "Limpar a pesquisa de configurações",
  "No settings found": "Nenhuma configuração encontrada",
  "Settings search results": "Resultados da pesquisa de configurações",
  "Settings sections": "Seções de configurações",
  "Settings section": "Seção de configurações",
  "A short checklist on Overview, ticked from what you have set up. It goes away once everything is done.":
    "Uma lista curta na Visão geral, marcada conforme o que você já configurou. Some quando tudo estiver pronto.",
  "A short note at each turn end: what's done, what's next, open questions. It helps the next machine pick up.":
    "Uma nota curta no fim de cada turno: o que foi feito, o que vem a seguir e perguntas em aberto. Ajuda a próxima máquina a continuar.",
  "A specweave-studio.json exists in this checkout but fails to parse, so every action and icon it declares is ignored. Check the JSON syntax and icon values.":
    "Existe um specweave-studio.json nesta cópia de trabalho, mas ele não pode ser lido, então todas as ações e ícones que ele declara são ignorados. Confira a sintaxe do JSON e os valores dos ícones.",
  "API keys, base URLs, and other per-instance CLI settings.":
    "Chaves de API, URLs base e outras configurações de CLI desta instância.",
  "Add provider": "Adicionar provedor",
  "Add remote machines with simulator or emulator runtimes installed, and the selected environments will connect over SSH and set up device tools automatically.":
    "Adicione máquinas remotas com simuladores ou emuladores instalados, e os ambientes selecionados vão se conectar por SSH e configurar as ferramentas de dispositivo automaticamente.",
  "Adjust the contrast of colors and borders across the interface.":
    "Ajuste o contraste de cores e bordas em toda a interface.",
  "Allow workers": "Permitir workers",
  "Also include skills in the / command menu. Skills always appear when you type $.":
    "Também incluir habilidades no menu de comandos /. As habilidades sempre aparecem quando você digita $.",
  "Animate captured windows into your draft.": "Animar as janelas capturadas até o seu rascunho.",
  "Appended to the naming prompt. The model returns the complete branch name; no prefix or suffix is added.":
    "Adicionado ao prompt de nomes. O modelo retorna o nome completo da branch; nenhum prefixo ou sufixo é adicionado.",
  "Archive completed chats after 30 days without activity. Running, stopped, pinned, scheduled chats and saved drafts stay protected. History stays available. Worktree cleanup is a separate policy and preserves dirty or unpushed work.":
    "Arquivar chats concluídos após 30 dias sem atividade. Chats em andamento, parados, fixados e agendados e rascunhos salvos ficam protegidos. O histórico continua disponível. A limpeza de worktrees é uma política separada e preserva trabalho sem commit ou sem push.",
  "Ask before deleting a thread and its chat history.":
    "Perguntar antes de excluir uma thread e o histórico do chat dela.",
  "Ask before unpinning a thread from the pinned section.":
    "Perguntar antes de desafixar uma thread da seção de fixadas.",
  "Auto picks only among providers that are switched on here, signed in and below the usage threshold. A worker never moves to a provider you turn off.":
    "O Auto só escolhe entre provedores ativados aqui, conectados e abaixo do limite de uso. Um worker nunca vai para um provedor que você desligou.",
  "Automatically resume interrupted threads after an update, crash, or machine restart on the selected environments.":
    "Retomar automaticamente threads interrompidas após uma atualização, falha ou reinício da máquina nos ambientes selecionados.",
  "Balanced uses the tiers below. Save usage moves routine text work (translation, transcripts, summaries, research) to Economy models. Best model always keeps every task on its usual model.":
    "Equilibrado usa os níveis abaixo. Economizar uso passa o trabalho de texto rotineiro (tradução, transcrições, resumos, pesquisa) para modelos Economy. Sempre o melhor modelo mantém cada tarefa no modelo de sempre.",
  "CLIProxyAPI hubs report Codex account quotas and skip Claude accounts. Adding a hub does not connect its models to SpecWithCode chats.":
    "As centrais CLIProxyAPI informam as cotas das contas do Codex e ignoram as contas do Claude. Adicionar uma central não conecta os modelos dela aos chats do SpecWithCode.",
  "Check installed provider CLIs for newer available versions.":
    "Verificar se há versões mais novas das CLIs de provedores instaladas.",
  "Choose alerts for completions, failures and stalls. Input-needed alerts have their own switch below. Disconnect turns off all system alerts.":
    "Escolha alertas de conclusão, falhas e travamentos. Os alertas de entrada necessária têm um botão próprio abaixo. Desconectar desliga todos os alertas do sistema.",
  "Choose colors for additions and deletions, including change counts.":
    "Escolha as cores de adições e remoções, incluindo as contagens de mudanças.",
  "Choose how Dev and Nightly environments are identified.":
    "Escolha como os ambientes Dev e Nightly são identificados.",
  "Choose how new worktree branches are named from your first message.":
    "Escolha como as novas branches de worktree são nomeadas a partir da sua primeira mensagem.",
  "Choose one environment to edit its list. Adding an action here adds it on every selected environment.":
    "Escolha um ambiente para editar a lista dele. Uma ação adicionada aqui é adicionada em todos os ambientes selecionados.",
  "Choose the sound played when capture starts.": "Escolha o som tocado quando a captura começa.",
  "Choose when Enter sends a prompt or inserts a new line":
    "Escolha quando Enter envia um prompt ou insere uma nova linha",
  "Choose where new isolated checkouts are created. Project folder stays unchanged. Existing worktrees stay where they are.":
    "Escolha onde as novas cópias isoladas são criadas. A pasta do projeto não muda. As worktrees existentes continuam onde estão.",
  "Code blocks, diffs, file previews, and the terminal.":
    "Blocos de código, diffs, prévias de arquivos e o terminal.",
  "Combine matching repositories across environments.":
    "Combinar repositórios iguais entre ambientes.",
  "Commands that run in this project's checkout or its worktree, with optional shortcuts.":
    "Comandos que rodam na cópia de trabalho deste projeto ou na worktree dele, com atalhos opcionais.",
  "Concise agents lead with the result in a few plain sentences and send coordinators the outcome and the path or link that proves it instead of a replay of their steps. Detailed agents explain their steps. Errors, failing tests and security warnings stay complete either way.":
    "Agentes concisos começam pelo resultado em poucas frases simples e enviam aos coordenadores o resultado e o caminho ou link que o comprova, em vez de repetir seus passos. Agentes detalhados explicam os passos. Erros, testes com falha e avisos de segurança aparecem completos nos dois casos.",
  "Couldn't load the WSL backend state.": "Não foi possível carregar o estado do backend do WSL.",
  "Creates the worktree from the latest matching branch on origin instead of your local branch.":
    "Cria a worktree a partir da branch correspondente mais recente no origin, em vez da sua branch local.",
  "Creates this project's worktrees from the latest matching branch on origin instead of the local branch.":
    "Cria as worktrees deste projeto a partir da branch correspondente mais recente no origin, em vez da branch local.",
  "Current version of the application.": "Versão atual do aplicativo.",
  "Delete folders in the scratch folder that nothing changed in for this many days. Folders a thread, project, agent session, terminal or running process uses are always kept. Deleted folders are not copied anywhere. Off unless you turn it on.":
    "Excluir as pastas da pasta temporária que não mudaram por esta quantidade de dias. Pastas usadas por uma thread, projeto, sessão de agente, terminal ou processo em execução são sempre mantidas. As pastas excluídas não são copiadas para lugar nenhum. Desligado até você ativar.",
  "Delete inactive rotated log files after this many days. Current logs are kept.":
    "Excluir arquivos de log rotacionados inativos após esta quantidade de dias. Os logs atuais são mantidos.",
  "Delete saved browser captures after this many days. Older capture links will no longer open.":
    "Excluir as capturas de navegador salvas após esta quantidade de dias. Links de capturas antigas deixarão de abrir.",
  "Device that runs this provider.": "Dispositivo que executa este provedor.",
  "Device unavailable": "Dispositivo indisponível",
  "Disabled prevents native workflows and Ultracode. On request starts them when you ask. Automatic turns Ultracode on for threads that leave it unset. A model's own Ultracode toggle and its reasoning effort are set in the model picker.":
    "Desativado impede os workflows nativos e o Ultracode. Sob demanda os inicia quando você pede. Automático liga o Ultracode nas threads que não o definem. O botão de Ultracode de cada modelo e o esforço de raciocínio são definidos no seletor de modelos.",
  "Drop the raw event log of chats archived and untouched this many days. Their messages, steps, titles and pull request links stay readable. 2 days by default.":
    "Descartar o log bruto de eventos dos chats arquivados e sem mudanças por esta quantidade de dias. As mensagens, passos, títulos e links de pull requests continuam legíveis. 2 dias por padrão.",
  "Each account has its own Codex instance and sign-in. Choose the other account on the sign-in page.":
    "Cada conta tem sua própria instância do Codex e seu próprio login. Escolha a outra conta na página de login.",
  "Enable a provider to choose its regular and frontier models.":
    "Ative um provedor para escolher os modelos comuns e de fronteira dele.",
  Environment: "Ambiente",
  "Environment variables": "Variáveis de ambiente",
  "Every routine here belongs to an archived project.":
    "Todas as rotinas aqui pertencem a um projeto arquivado.",
  "Everything outside code blocks and the terminal.":
    "Tudo fora dos blocos de código e do terminal.",
  "Fetch and verify a new release as soon as it is found.":
    "Baixar e verificar uma nova versão assim que ela for encontrada.",
  "Fold working and monitoring threads into a Working section. They return to the top of the inbox when they need you.":
    "Reunir threads em andamento e em monitoramento numa seção Em andamento. Elas voltam ao topo da caixa de entrada quando precisam de você.",
  "For example, specweave-studio or studio/ produces studio/add-search. Leave empty for no prefix.":
    "Por exemplo, specweave-studio ou studio/ gera studio/add-search. Deixe vazio para não usar prefixo.",
  Headers: "Cabeçalhos",
  "Higher values make menus, dialogs, and the composer more solid.":
    "Valores mais altos deixam menus, diálogos e o campo de mensagem mais sólidos.",
  "Highlight mouse presses and held buttons in new recordings.":
    "Destacar cliques e botões do mouse pressionados nas novas gravações.",
  "Hold mode also quits on two quick presses.":
    "O modo segurar também sai com dois toques rápidos.",
  "Hold off idle sleep while a session is working, so turns on this machine keep running. Closing the lid still sleeps.":
    "Impedir a suspensão por inatividade enquanto uma sessão trabalha, para que os turnos nesta máquina continuem. Fechar a tampa ainda suspende.",
  "Include text and controls when the app makes them available.":
    "Incluir texto e controles quando o app os disponibiliza.",
  "Install and manage Antigravity.": "Instale e gerencie o Antigravity.",
  "Keep branch and worktree controls below the composer after a thread starts.":
    "Manter os controles de branch e worktree abaixo do campo de mensagem depois que uma thread começa.",
  "Keep every chat's raw event log (replay detail) this many days. Older activity folds into the chat itself: messages, steps, titles and pull request links stay readable. Chats linked to another machine or still working are never folded. 7 days by default.":
    "Manter o log bruto de eventos de cada chat (detalhes para reprodução) por esta quantidade de dias. A atividade mais antiga é incorporada ao próprio chat: mensagens, passos, títulos e links de pull requests continuam legíveis. Chats ligados a outra máquina ou ainda em andamento nunca são incorporados. 7 dias por padrão.",
  "Link SpecWithCode Connect on the other machine":
    "Vincule o SpecWithCode Connect na outra máquina",
  "Make a join line there": "Gere uma linha de entrada lá",
  "Mark the app folder here when it passes this size, or when a part of it grows by 10 GB or more between checks. The size is checked every six hours. A notice appears only when the disk itself runs low.":
    "Marcar a pasta do app aqui quando ela passar deste tamanho, ou quando uma parte dela crescer 10 GB ou mais entre verificações. O tamanho é verificado a cada seis horas. Um aviso só aparece quando o próprio disco está com pouco espaço.",
  "Maximum recording rate. 30 fps saves CPU and storage; 60 fps is smoother.":
    "Taxa máxima de gravação. 30 fps economiza CPU e armazenamento; 60 fps é mais suave.",
  "Measured a few minutes after the app starts, then every six hours.":
    "Medido alguns minutos após o app iniciar e depois a cada seis horas.",
  "Model for source control text and branch or bookmark names. Off uses the environment's text generation model.":
    "Modelo para textos de controle de versão e nomes de branches ou marcadores. Desligado usa o modelo de geração de texto do ambiente.",
  "Monospace font": "Fonte monoespaçada",
  "Most simulators and emulators that may run at once on each device host. Starting another fails until one is shut down. Physical devices do not count.":
    "Máximo de simuladores e emuladores que podem rodar ao mesmo tempo em cada host de dispositivos. Iniciar outro falha até que um seja desligado. Dispositivos físicos não contam.",
  "No coding agent is installed and enabled there.":
    "Nenhum agente de código está instalado e ativado lá.",
  "No routines match this machine and project selection.":
    "Nenhuma rotina corresponde a esta máquina e a este projeto.",
  "No task routes below this tier, whatever its class allows.":
    "Nenhuma tarefa vai abaixo deste nível, seja o que for que a classe dela permita.",
  "Notices for dependencies, assets, and optional tools used by SpecWithCode.":
    "Avisos de dependências, recursos e ferramentas opcionais usados pelo SpecWithCode.",
  "Notify when a thread needs your answer or approval. Connect notifications above first. Disconnect overrides this switch on this device.":
    "Avisar quando uma thread precisar da sua resposta ou aprovação. Conecte as notificações acima primeiro. Desconectar tem prioridade sobre este botão neste dispositivo.",
  "Off by default. The server sends product usage events only when STUDIO_TELEMETRY_ENABLED is set to true in its environment.":
    "Desligado por padrão. O servidor só envia eventos de uso do produto quando STUDIO_TELEMETRY_ENABLED está definido como true no ambiente dele.",
  "On this machine, restart a downloaded app update after five minutes without keyboard or mouse activity, once no work or questions are waiting. Never stops running work. Turn this off to install the app on quit or with Restart. Each machine keeps its own setting.":
    "Nesta máquina, reiniciar uma atualização baixada do app após cinco minutos sem atividade de teclado ou mouse, quando nenhum trabalho ou pergunta estiver esperando. Nunca interrompe o trabalho em andamento. Desligue para instalar o app ao sair ou com Reiniciar. Cada máquina tem sua própria configuração.",
  "One literal argument per row, in launch order.":
    "Um argumento literal por linha, na ordem de execução.",
  "One moment.": "Só um momento.",
  "One per line, like .gitignore: settings.local.json or config/keys/. A copy offers them only when you include secrets. A ~/ entry, such as ~/.config/acme/token.json, is listed so you can copy it yourself; sign-in and start-up files are never listed.":
    "Um por linha, como no .gitignore: settings.local.json ou config/keys/. Uma cópia só os oferece quando você inclui segredos. Uma entrada com ~/, como ~/.config/acme/token.json, é listada para você mesmo copiar; arquivos de login e de inicialização nunca são listados.",
  "Only the box you write prompts in. Mono works well here.":
    "Só a caixa onde você escreve os prompts. Uma fonte monoespaçada funciona bem aqui.",
  "Open linked pull requests first. Otherwise, open Changes for edits to at least 3 files or 50 lines.":
    "Abrir primeiro os pull requests vinculados. Senão, abrir Mudanças quando houver edições em pelo menos 3 arquivos ou 50 linhas.",
  "Optional marker shown in the picker.": "Marcação opcional exibida no seletor.",
  "Order of projects in the sidebar project picker and command palette.":
    "Ordem dos projetos no seletor de projetos da barra lateral e na paleta de comandos.",
  "Page zoom applied to new browser tabs.": "Zoom da página aplicado às novas abas do navegador.",
  "Paste the join line here": "Cole a linha de entrada aqui",
  "Permanently remove the messages, steps and attachments of chats deleted this many days ago, to keep the database small. 7 days by default; it cannot be undone.":
    "Remover definitivamente as mensagens, passos e anexos dos chats excluídos há esta quantidade de dias, para manter o banco de dados pequeno. 7 dias por padrão; não pode ser desfeito.",
  "Preparing managed setup.": "Preparando a configuração gerenciada.",
  "Preparing sign-in.": "Preparando o login.",
  "Profiles separate cookies and logins. Incognito data is cleared when the app closes. Agents start every tab signed out unless you choose a profile for them.":
    "Os perfis separam cookies e logins. Os dados anônimos são apagados quando o app fecha. Os agentes abrem cada aba desconectados, a menos que você escolha um perfil para eles.",
  "Prompt sent to the agent": "Prompt enviado ao agente",
  "Provider setup is read-only.": "A configuração do provedor é somente leitura.",
  "Pushes each sync to origin under refs/specwithcode/handoff, including uncommitted and untracked files. Moves don't need it. Your branches are never pushed.":
    "Envia cada sincronização para o origin em refs/specwithcode/handoff, incluindo arquivos não commitados e não rastreados. Mover não precisa disso. Suas branches nunca são enviadas.",
  Query: "Consulta",
  "Show Cursor plan limits and history by reading this machine's Cursor sign-in. Cursor has no public usage API, so this stays off until you turn it on.":
    "Mostra os limites do plano e o histórico do Cursor lendo o login do Cursor desta máquina. O Cursor não tem uma API pública de uso, então isso fica desligado até você ligar.",
  "Turn on Cursor account usage?": "Ligar o uso da conta do Cursor?",
  "Cursor has no public usage API. The app reads your Cursor sign-in and calls Cursor's private endpoints, which Cursor says breaks its terms and can get your account banned.":
    "O Cursor não tem uma API pública de uso. O app lê seu login do Cursor e chama endpoints privados do Cursor, o que, segundo o Cursor, viola os termos e pode fazer sua conta ser banida.",
  "Reconnect this device to set up its provider, or select another device.":
    "Reconecte este dispositivo para configurar o provedor dele, ou selecione outro dispositivo.",
  "Refresh provider status, versions, and models in the background. Set to 0 to disable.":
    "Atualizar em segundo plano o status, as versões e os modelos dos provedores. 0 desativa.",
  "Remove recognized agent credit lines from GitHub merge and squash messages, keeping human co-authors. Includes auto-merge. Excludes merge queues, stack merges, and existing commits.":
    "Remover linhas de crédito de agentes reconhecidas das mensagens de merge e squash do GitHub, mantendo os coautores humanos. Inclui auto-merge. Exclui filas de merge, merges de pilhas e commits existentes.",
  "Remove unused worktrees when active or archived threads are deleted. Worktrees with local changes are kept.":
    "Remover worktrees sem uso quando threads ativas ou arquivadas forem excluídas. Worktrees com mudanças locais são mantidas.",
  Rename: "Renomear",
  "Require a second click on the inline archive action before a thread is archived.":
    "Exigir um segundo clique na ação de arquivar da linha antes de arquivar uma thread.",
  "Resolve only when every relevant pull request is merged and the latest turn has recorded delivery evidence: push, merge, deployment and verification. A merge alone or unknown evidence keeps the thread active.":
    "Resolver só quando todos os pull requests relevantes estiverem mesclados e o último turno tiver registrado evidências de entrega: push, merge, deploy e verificação. Só um merge ou evidências desconhecidas mantêm a thread ativa.",
  "Rest the composer of an existing thread into a single line when you scroll the conversation. Focus the composer or start typing to expand it again.":
    "Recolher o campo de mensagem de uma thread existente em uma única linha ao rolar a conversa. Foque o campo ou comece a digitar para expandir de novo.",
  "Restore Build/Plan, /plan, /default, and Shift+Tab. Off uses build mode.":
    "Restaurar Build/Plan, /plan, /default e Shift+Tab. Desligado usa o modo build.",
  "Restore per-project thread trees instead of the default flat sidebar.":
    "Restaurar as árvores de threads por projeto em vez da barra lateral plana padrão.",
  "Restore the Projects and Recent tabs with pinning and snooze instead of projects and chats.":
    "Restaurar as abas Projetos e Recentes com fixar e adiar em vez de projetos e chats.",
  "Resume agent-owned conversations as SpecWithCode threads.":
    "Retomar as conversas dos agentes como threads do SpecWithCode.",
  "Resume usage-limit stops at the reported reset time. Each thread can cancel its scheduled continuation.":
    "Retomar paradas por limite de uso no horário de reinício informado. Cada thread pode cancelar a continuação agendada.",
  "Run the selected WSL distro alongside Windows. Projects remain on their current filesystem.":
    "Executar a distribuição do WSL selecionada junto com o Windows. Os projetos continuam no sistema de arquivos atual.",
  "Selected by SpecWithCode.": "Escolhido pelo SpecWithCode.",
  "Set how fast panels open and close.": "Defina a velocidade com que os painéis abrem e fecham.",
  "Set how wide messages and the composer can grow on large screens.":
    "Defina até que largura as mensagens e o campo de mensagem podem crescer em telas grandes.",
  "Set whether the diff panel ignores whitespace-only edits by default.":
    "Defina se o painel de diff ignora por padrão edições só de espaços.",
  "Shared Codex config, sessions, and state.":
    "Configuração, sessões e estado compartilhados do Codex.",
  "Show Percy, your personal assistant, in the sidebar and command palette. Off hides it without deleting its chats.":
    "Mostrar o Percy, seu assistente pessoal, na barra lateral e na paleta de comandos. Desligado o esconde sem excluir os chats dele.",
  "Show a gentle cue on the captured window.": "Mostrar um sinal discreto na janela capturada.",
  "Show a toast when another thread finishes, fails, or needs input or approval while this app has focus.":
    "Mostrar um aviso quando outra thread terminar, falhar ou precisar de resposta ou aprovação enquanto este app estiver em foco.",
  "Show diffs stacked or side by side. The toggle in the diff toolbar changes this too.":
    "Mostrar diffs empilhados ou lado a lado. O botão na barra do diff também muda isso.",
  "Show formatted Markdown as you type.": "Mostrar Markdown formatado enquanto você digita.",
  "Show pressed keys and shortcuts in new recordings. Password fields are excluded.":
    "Mostrar teclas e atalhos pressionados nas novas gravações. Campos de senha são excluídos.",
  "Show the floating preview when an agent opens a browser or device unless the agent says otherwise.":
    "Mostrar a prévia flutuante quando um agente abrir um navegador ou dispositivo, a menos que o agente diga o contrário.",
  "Shown for this project group in the sidebar and thread lists.":
    "Exibido para este grupo de projetos na barra lateral e nas listas de threads.",
  "Shown in the provider list and model picker.":
    "Exibido na lista de provedores e no seletor de modelos.",
  "Shown in the provider list, the model picker and Limits.":
    "Exibido na lista de provedores, no seletor de modelos e em Limites.",
  "Shows context window usage as a circular indicator in the composer, with where the conversation compacts.":
    "Mostra o uso da janela de contexto como um indicador circular no campo de mensagem, com o ponto em que a conversa é compactada.",
  "Snooze usage-limit stops until the reported reset time. Combine with auto-resume to continue when they wake.":
    "Adiar paradas por limite de uso até o horário de reinício informado. Combine com a retomada automática para continuar quando elas acordarem.",
  "Source Control Providers": "Provedores de controle de versão",
  "Start with files expanded or collapsed when opening diffs or a pull request's Code tab.":
    "Começar com os arquivos expandidos ou recolhidos ao abrir diffs ou a aba Código de um pull request.",
  "Subscription usage is what Auto spends by default. Providers billed per token (API credits) are left out unless allowed here, and only up to the tier you pick. Auto never adds a key, signs in or buys credits.":
    "Por padrão, o Auto gasta o uso da assinatura. Provedores cobrados por token (créditos de API) ficam de fora, a menos que sejam permitidos aqui, e só até o nível que você escolher. O Auto nunca adiciona uma chave, faz login ou compra créditos.",
  "Switches the hosted app release channel.": "Muda o canal de versões do app hospedado.",
  "System default follows your browser or OS clock preference.":
    "O padrão do sistema segue a preferência de relógio do navegador ou do sistema operacional.",
  "Tab size for you and agents. Fill fits the panel; other sizes show the device toolbar.":
    "Tamanho da aba para você e os agentes. Ajustar preenche o painel; os outros tamanhos mostram a barra do dispositivo.",
  "Terminal output, independent from code blocks and diffs.":
    "Saída do terminal, independente dos blocos de código e dos diffs.",
  "The cheapest tier each kind of task may use. Code, review, design and final animation never go below Standard; other work stays on Frontier. Unclear tasks keep their usual model.":
    "O nível mais barato que cada tipo de tarefa pode usar. Código, revisão, design e animação final nunca ficam abaixo de Standard; o restante do trabalho fica em Frontier. Tarefas pouco claras mantêm o modelo de sempre.",
  "The color scheme pages are told to prefer. System follows your OS setting.":
    "O esquema de cores que as páginas devem preferir. Sistema segue a configuração do sistema operacional.",
  "The regular model does everyday work; the frontier model runs when the strongest one is asked for, such as a review at frontier depth.":
    "O modelo comum faz o trabalho do dia a dia; o modelo de fronteira roda quando o mais forte é pedido, como numa revisão em profundidade de fronteira.",
  "Then running work is stopped for the update, the app restarts, and running and queued threads continue after it.":
    "Depois, o trabalho em andamento é interrompido para a atualização, o app reinicia, e as threads em andamento e na fila continuam depois dela.",
  "This routine no longer exists or is outside the selected project scope.":
    "Esta rotina não existe mais ou está fora dos projetos selecionados.",
  "Try again in a moment.": "Tente de novo daqui a pouco.",
  "Update this environment to manage Antigravity.":
    "Atualize este ambiente para gerenciar o Antigravity.",
  "Use the repository's template for change request descriptions when available.":
    "Usar o modelo do repositório para descrições de solicitações de mudança quando houver.",
  "Use thinner grayscale text smoothing instead of the macOS default.":
    "Usar uma suavização de texto em tons de cinza mais fina em vez do padrão do macOS.",
  "Used for thread titles and other generated text on connected devices with this provider. Source control can override it.":
    "Usado para títulos de threads e outros textos gerados nos dispositivos conectados com este provedor. O controle de versão pode substituí-lo.",
  "Using CURSOR_API_KEY. Remove it from this provider's environment to use browser sign-in.":
    "Usando CURSOR_API_KEY. Remova-a do ambiente deste provedor para usar o login pelo navegador.",
  "WSL is unavailable, so Windows is running instead. Turn WSL off to clear this preference.":
    "O WSL não está disponível, então o Windows está rodando no lugar. Desligue o WSL para limpar esta preferência.",
  "When a model later in a lane has much of its subscription quota left and that quota resets soon (the 5-hour window within 90 minutes, the weekly within a day), the worker starts there instead, so the first model keeps its own quota. It only picks models already in the lane, and only from quota windows a subscription reports.":
    "Quando um modelo mais adiante numa faixa tem muita cota de assinatura sobrando e essa cota reinicia em breve (a janela de 5 horas em até 90 minutos, a semanal em até um dia), o worker começa por ele, para que o primeiro modelo guarde a própria cota. Ele só escolhe modelos que já estão na faixa e só por janelas de cota informadas por uma assinatura.",
  "When a project has more chats than this, the oldest finished ones are archived. History stays available, and Unarchive brings a chat back. Running, waiting, pinned or recently active chats are never archived.":
    "Quando um projeto tem mais chats do que isso, os concluídos mais antigos são arquivados. O histórico continua disponível, e Desarquivar traz um chat de volta. Chats em andamento, aguardando, fixados ou com atividade recente nunca são arquivados.",
  "When a thread Auto moved fails for a reason a stronger model may fix, it continues once, in the same thread, on the model it would have used without Auto. A delegated task reports its failure to the thread that started it, which may retry it once on that model. Usage limits are left to the fallback rules above.":
    "Quando uma thread movida pelo Auto falha por um motivo que um modelo mais forte pode resolver, ela continua uma vez, na mesma thread, no modelo que teria usado sem o Auto. Uma tarefa delegada informa a falha à thread que a iniciou, que pode tentar de novo uma vez nesse modelo. Os limites de uso ficam a cargo das regras de fallback acima.",
  "Where chat and terminal links open. ⌘/Ctrl-click skips the in-app browser.":
    "Onde os links do chat e do terminal abrem. ⌘/Ctrl-clique ignora o navegador do app.",
  "Which of each provider's models reviews while the reviewer order is empty. A frontier model is slower and uses more of the plan; set the models under Regular and frontier models.":
    "Qual modelo de cada provedor faz a revisão enquanto a ordem de revisores está vazia. Um modelo de fronteira é mais lento e usa mais do plano; defina os modelos em Modelos comuns e de fronteira.",
  "Which skills each agent loads in this folder, with vskill versions and drift.":
    "Quais habilidades cada agente carrega nesta pasta, com as versões do vskill e as divergências.",
  "Wrap long lines in code blocks, diffs, and file previews by default.":
    "Quebrar linhas longas em blocos de código, diffs e prévias de arquivos por padrão.",
  "Save usage": "Economizar uso",
  Balanced: "Equilibrado",
  "Best model always": "Sempre o melhor modelo",
  Disabled: "Desativado",
  "On request": "Sob demanda",
  Automatic: "Automático",
  Mixed: "Misto",
  Add: "Adicionar",
  "Add custom model": "Adicionar modelo personalizado",
  "Add to favorites": "Adicionar aos favoritos",
  "Add variable": "Adicionar variável",
  "Add {name} to favorites": "Adicionar {name} aos favoritos",
  All: "Todos",
  "All connected machines": "Todas as máquinas conectadas",
  Authenticated: "Autenticado",
  "Authenticated · {account}": "Autenticado · {account}",
  Available: "Disponível",
  "CLI not detected on PATH.": "CLI não encontrada no PATH.",
  Cancel: "Cancelar",
  "Checking provider status": "Verificando o status do provedor",
  "Clear {name}": "Limpar {name}",
  "Custom models are always shown in the picker":
    "Modelos personalizados sempre aparecem no seletor",
  "Custom models: {reach}.": "Modelos personalizados: {reach}.",
  "Disable all": "Desativar todos",
  "Edit name and options": "Editar nome e opções",
  "Edit {name}": "Editar {name}",
  "Enable all": "Ativar todos",
  "Enable {name}": "Ativar {name}",
  "Enter a model slug.": "Digite o identificador do modelo.",
  Favorites: "Favoritos",
  "Filter models": "Filtrar modelos",
  "Model ID": "ID do modelo",
  "Stars and arrows arrange the model picker only. The model that takes over at a usage limit is set in Fallback order and Model tiers.":
    "Estrelas e setas só organizam o seletor de modelos. O modelo que assume ao atingir um limite de uso é definido em Ordem de fallback e Níveis de modelo.",
  "For a model this list does not show yet. Type the exact ID the provider accepts; it is sent as typed.":
    "Para um modelo que esta lista ainda não mostra. Digite o ID exato que o provedor aceita; ele é enviado como digitado.",
  "Hidden from picker": "Ocultos no seletor",
  "Model slugs must be {max} characters or less.":
    "O identificador do modelo deve ter no máximo {max} caracteres.",
  "Move down": "Mover para baixo",
  "Move up": "Mover para cima",
  "Move {name} down": "Mover {name} para baixo",
  "Move {name} up": "Mover {name} para cima",
  "Needs attention": "Precisa de atenção",
  "No models match.": "Nenhum modelo corresponde.",
  "No models reported for this provider yet.": "Este provedor ainda não informou nenhum modelo.",
  "Not authenticated": "Não autenticado",
  "Not authenticated · {account}": "Não autenticado · {account}",
  "Not found": "Não encontrado",
  "Remove custom model": "Remover modelo personalizado",
  "Remove from favorites": "Remover dos favoritos",
  "Remove {name}": "Remover {name}",
  "Remove {name} from favorites": "Remover {name} dos favoritos",
  "SDK access and billing": "Acesso ao SDK e cobrança",
  "Select {name}": "Selecionar {name}",
  "Show {name} in the model picker": "Mostrar {name} no seletor de modelos",
  "Shown in picker": "Visível no seletor",
  "Stored secret - enter a new value to replace":
    "Segredo salvo: digite um novo valor para substituí-lo",
  "That custom model is already saved.": "Esse modelo personalizado já está salvo.",
  "That model is already built in.": "Esse modelo já vem incluído.",
  "The provider failed its startup checks.":
    "O provedor não passou nas verificações de inicialização.",
  "This device": "Este dispositivo",
  "This machine: {name}": "Esta máquina: {name}",
  "This project": "Este projeto",
  "This provider is installed but disabled for new sessions in SpecWithCode.":
    "Este provedor está instalado, mas desativado para novas sessões no SpecWithCode.",
  Unavailable: "Indisponível",
  "Waiting for the server to report installation and authentication details.":
    "Aguardando o servidor informar a instalação e a autenticação.",
  "Grok Build (Cursor account) is turned off on this machine, so account model discovery is not running. Enable it and complete setup to check available models.":
    "O Grok Build (Cursor account) está desligado nesta máquina, então a descoberta de modelos da conta não está rodando. Ative-o e conclua a configuração para ver os modelos disponíveis.",
  "{reach}: favorites, visibility and order. These preferences follow the provider instance ID, including matching default slots on other machines.":
    "{reach}: favoritos, visibilidade e ordem. Essas preferências seguem o ID da instância do provedor, incluindo os slots padrão correspondentes em outras máquinas.",
  "{name} cleared because the server address changed. Enter it again to use it there.":
    "{name} foi limpo porque o endereço do servidor mudou. Digite de novo para usar lá.",
  "Uses Cursor’s Agent SDK with a local agent loop and hosted inference. Sign in with your Cursor account or use an API key. SDK access may require a paid Cursor plan; models and usage depend on your account.":
    "Usa o Agent SDK do Cursor com um loop de agente local e inferência hospedada. Entre com sua conta do Cursor ou use uma chave de API. O acesso ao SDK pode exigir um plano pago do Cursor; modelos e uso dependem da sua conta.",
  "Cursor API key": "Chave de API do Cursor",
  "Optional. Overrides browser sign-in for this provider.":
    "Opcional. Substitui o login pelo navegador para este provedor.",
  "Paste API key": "Cole a chave de API",
  "Meta API key": "Chave de API da Meta",
  "Optional pay-as-you-go route. Wonder Full requires native subscription sign-in instead.":
    "Opção opcional de pagamento por uso. O Wonder Full exige login com a assinatura nativa.",
  "The provider is installed, but the server could not fully verify it.":
    "O provedor está instalado, mas o servidor não conseguiu verificá-lo por completo.",
  "Actions for {name}": "Ações para {name}",
  "Add project": "Adicionar projeto",
  "All machines": "Todas as máquinas",
  "Archive project": "Arquivar projeto",
  "Archived chats": "Chats arquivados",
  "Archived projects": "Projetos arquivados",
  "Automated projects": "Projetos automáticos",
  "Chat name": "Nome do chat",
  Chats: "Chats",
  "Choose an available machine before starting a new chat.":
    "Escolha uma máquina disponível antes de iniciar um novo chat.",
  "Could not archive this chat": "Não foi possível arquivar este chat",
  "Could not change notifications for {name}": "Não foi possível alterar as notificações de {name}",
  "Could not move {name}": "Não foi possível mover {name}",
  "Could not rename the project. Try again.": "Não foi possível renomear o projeto. Tente de novo.",
  "Could not rename this chat. Try again.": "Não foi possível renomear este chat. Tente de novo.",
  "Could not reopen this chat": "Não foi possível reabrir este chat",
  "Could not resolve this chat": "Não foi possível resolver este chat",
  Design: "Design",
  Designs: "Designs",
  "Drop here to pin": "Solte aqui para fixar",
  "Filter and sort chats": "Filtrar e ordenar chats",
  "Filter and sort chats, filter active": "Filtrar e ordenar chats, filtro ativo",
  "Its machine": "A máquina dele",
  Machine: "Máquina",
  "Move to project…": "Mover para projeto…",
  "Chat settings": "Configurações do chat",
  "New chat": "Novo chat",
  "New project": "Novo projeto",
  "No chats on {machine} match this filter.": "Nenhum chat em {machine} corresponde a este filtro.",
  "No project": "Sem projeto",
  "Not the same project": "Não é o mesmo projeto",
  Notifications: "Notificações",
  "Notifications off": "Notificações desligadas",
  "On {machine}": "Em {machine}",
  Open: "Abrir",
  Overview: "Visão geral",
  "Pin project": "Fixar projeto",
  Pinned: "Fixado",
  "Project machine unavailable": "Máquina do projeto indisponível",
  "Project name": "Nome do projeto",
  Projects: "Projetos",
  "Rename project": "Renomear projeto",
  Reopen: "Reabrir",
  "Reset to defaults": "Restaurar padrões",
  Resolve: "Resolver",
  "Restore project": "Restaurar projeto",
  Review: "Revisar",
  "Set up": "Configurar",
  "Show all": "Mostrar tudo",
  "Show fewer": "Mostrar menos",
  "Show more": "Mostrar mais",
  "Show {count} more": "Mostrar mais {count}",
  "Showing chats on {machine}. Show all machines":
    "Mostrando chats em {machine}. Mostrar todas as máquinas",
  "Unpin project": "Desafixar projeto",
  "Untitled chat": "Chat sem título",
  "Could not archive {name}": "Não foi possível arquivar {name}",
  "Could not restore {name}": "Não foi possível restaurar {name}",
  "No chats yet. Threads agents started are on their project page.":
    "Ainda não há chats. As threads iniciadas por agentes ficam na página do projeto delas.",
  "No chats yet.": "Ainda não há chats.",
  "No chats match this filter.": "Nenhum chat corresponde a este filtro.",
  Today: "Hoje",
  Yesterday: "Ontem",
  "Previous 7 days": "Últimos 7 dias",
  "Previous 30 days": "Últimos 30 dias",
  Older: "Mais antigos",
  "All chats": "Todos os chats",
  "Needs you": "Precisam de você",
  Working: "Em andamento",
  Offline: "Offline",
  Idle: "Ociosos",
  Resolved: "Resolvidos",
  Status: "Status",
  "Last activity": "Última atividade",
  "Agent threads": "Threads de agentes",
  "Group by": "Agrupar por",
  "Sort by": "Ordenar por",
  Active: "Ativos",
  "Any time": "Qualquer período",
  "Last day": "Último dia",
  "Last 7 days": "Últimos 7 dias",
  "Last 30 days": "Últimos 30 dias",
  Hide: "Ocultar",
  Show: "Mostrar",
  Date: "Data",
  None: "Nenhum",
  "Date created": "Data de criação",
  Name: "Nome",
  "Waiting for background work": "Aguardando trabalho em segundo plano",
  "Run failed": "A execução falhou",
  "Status unknown": "Status desconhecido",
  "fallback for {model} ({reason})": "substituto de {model} ({reason})",
  "saved model {model}": "modelo salvo {model}",
  "{machine} can't be reached": "{machine} está inacessível",
  "runs on {machine}": "roda em {machine}",
  "Add an MCP server": "Adicionar um servidor MCP",
  "Server name": "Nome do servidor",
  search: "pesquisar",
  "How the tool reaches the server": "Como a ferramenta chega ao servidor",
  Command: "Comando",
  npx: "npx",
  "Arguments, one per line": "Argumentos, um por linha",
  "Environment, KEY=value per line": "Ambiente, KEY=value por linha",
  "Headers, Name: value per line": "Cabeçalhos, Name: value por linha",
  "Add it to": "Adicionar a",
  "Checking…": "Verificando…",
  Preview: "Prévia",
  "Review the change": "Revise a alteração",
  "A backup is kept, so you can undo this. Tools pick the change up when they next start.":
    "Um backup é mantido, então você pode desfazer. As ferramentas aplicam a alteração na próxima vez que iniciarem.",
  "Saving…": "Salvando…",
  Save: "Salvar",
  Copied: "Copiado",
  "Copy location": "Copiar local",
  "Set by this project's settings": "Definido pelas configurações deste projeto",
  "Managed in your ChatGPT account": "Gerenciado na sua conta do ChatGPT",
  "Close details": "Fechar detalhes",
  Source: "Origem",
  Transport: "Transporte",
  "Access owner": "Dono do acesso",
  "{value} manages native access": "{value} gerencia o acesso nativo",
  Session: "Sessão",
  "Not checked": "Não verificado",
  "Other declarations": "Outras declarações",
  "Not declared in any tool shown.": "Não declarado em nenhuma ferramenta mostrada.",
  "Project trust, account permissions and runtime policy may prevent use. SpecWithCode project grants apply only to SpecWithCode-managed calls.":
    "A confiança do projeto, as permissões da conta e a política de execução podem impedir o uso. As permissões de projeto do SpecWithCode valem só para chamadas gerenciadas pelo SpecWithCode.",
  "Some sources could not be inspected: {value}. Results are incomplete.":
    "Não foi possível inspecionar algumas fontes: {value}. Os resultados estão incompletos.",
  "Connection limit reached. Results are incomplete.":
    "Limite de conexões atingido. Os resultados estão incompletos.",
  "No declarations could be confirmed.": "Nenhuma declaração pôde ser confirmada.",
  "No MCP declarations found in the inspected configuration files.":
    "Nenhuma declaração MCP encontrada nos arquivos de configuração inspecionados.",
  "Search servers, plugins, folders": "Pesquisar servidores, plugins, pastas",
  "Search connections": "Pesquisar conexões",
  "Filter by AI tool": "Filtrar por ferramenta de IA",
  "Show tools": "Mostrar ferramentas",
  "Filter by status": "Filtrar por status",
  "Show servers": "Mostrar servidores",
  Density: "Densidade",
  Compact: "Compacta",
  Detailed: "Detalhada",
  "No connections match these filters.{button}":
    "Nenhuma conexão corresponde a esses filtros.{button}",
  "Clear filters": "Limpar filtros",
  "Status legend": "Legenda de status",
  "Configured MCP connections by AI tool": "Conexões MCP configuradas por ferramenta de IA",
  Server: "Servidor",
  "Showing {length} of {length2} servers. {button}":
    "Mostrando {length} de {length2} servidores. {button}",
  "Plugins · {length}": "Plugins · {length}",
  " · From your ChatGPT account": " · Da sua conta do ChatGPT",
  "About this list: sources and limits": "Sobre esta lista: fontes e limites",
  "{value} Enabled means the entry is turned on in its file; sign-in and session availability are not checked.":
    "{value} Ativado significa que a entrada está ativada no arquivo dela; login e disponibilidade da sessão não são verificados.",
  "{value}Plugins count only when enabled. Changes go to user files only, each previewed first and backed up so it can be undone. Copy location copies the file and key, never the command, URL or secrets. Cached Codex account apps are listed; their current account access is not checked. Account connectors without a local declaration or cache are not listed. Managed settings, ancestor configurations and alternate client profiles are not inventoried. Matching names do not prove matching servers or accounts.":
    "{value}Plugins só contam quando ativados. As alterações vão apenas para arquivos de usuário, cada uma com prévia e backup para poder ser desfeita. Copiar local copia o arquivo e a chave, nunca o comando, a URL ou segredos. Apps de conta do Codex em cache aparecem; o acesso atual à conta não é verificado. Conectores de conta sem declaração local ou cache não aparecem. Configurações gerenciadas, configurações de pastas superiores e perfis de cliente alternativos não são inventariados. Nomes iguais não provam que servidores ou contas sejam os mesmos.",
  "Scanned {value} · Running sessions may keep their previous configuration":
    "Verificado {value} · Sessões em andamento podem manter a configuração anterior",
  "Configuration on this machine. Loaded instructions, runtime tools and sign-in are not checked. Other machines keep their own configuration.":
    "Configuração desta máquina. Instruções carregadas, ferramentas em execução e login não são verificados. Outras máquinas mantêm a própria configuração.",
  "Account app cached": "App de conta em cache",
  "Skills enabled": "Skills ativadas",
  "Skills disabled": "Skills desativadas",
  "Enabled in config": "Ativado na configuração",
  "Disabled in config": "Desativado na configuração",
  "{value}Connect this machine to inspect its MCP configurations.":
    "{value}Conecte esta máquina para inspecionar as configurações MCP dela.",
  "Filesystem read access is required to inspect configurations on this machine.":
    "É preciso acesso de leitura ao sistema de arquivos para inspecionar as configurações desta máquina.",
  "Scanning…": "Verificando…",
  "Refresh configurations": "Atualizar configurações",
  "Could not inspect connections. {error}": "Não foi possível inspecionar as conexões. {error}",
  "Undoing…": "Desfazendo…",
  Undo: "Desfazer",
  "Reading native configurations…": "Lendo configurações nativas…",
  "Rename…": "Renomear…",
  "Delete…": "Excluir…",
  Checking: "Verificando",
  "Check again": "Verificar de novo",
  Rescanning: "Verificando de novo",
  Rescan: "Verificar novamente",
  "New design system": "Novo design system",
  "Search design systems": "Pesquisar design systems",
  "Search by name": "Pesquisar por nome",
  "Pending proposals": "Propostas pendentes",
  "Loading proposals…": "Carregando propostas…",
  "No proposals are waiting for review.": "Nenhuma proposta aguardando revisão.",
  "New: ": "Novo: ",
  "Update: ": "Atualização: ",
  "Design systems give designs in SpecWithCode your real tokens and components. A project's systems are saved in its folder and travel with the repository; Playground systems stay on this machine.":
    "Design systems dão aos designs no SpecWithCode seus tokens e componentes reais. Os systems de um projeto ficam salvos na pasta dele e acompanham o repositório; os systems do Playground ficam nesta máquina.",
  "Loading design systems…": "Carregando design systems…",
  "No design systems yet. Start one with New design system.":
    "Ainda não há design systems. Comece um com Novo design system.",
  Owner: "Dono",
  Sources: "Fontes",
  Updated: "Atualizado",
  "{tokenCount} tokens · {componentCount} components":
    "{tokenCount} tokens · {componentCount} componentes",
  "Loading…": "Carregando…",
  "Removing…": "Removendo…",
  Remove: "Remover",
  "Installing…": "Instalando…",
  "Install / update agent": "Instalar / atualizar agente",
  "From the ACP Registry": "Do ACP Registry",
  "The ACP Registry is the public catalog of coding agents built on the Agent Client Protocol, an open standard that lets any app drive any agent. The app installs the agent you pick on this machine. {a}":
    "O ACP Registry é o catálogo público de agentes de programação feitos sobre o Agent Client Protocol, um padrão aberto que permite que qualquer app controle qualquer agente. O app instala nesta máquina o agente que você escolher. {a}",
  "About ACP": "Sobre o ACP",
  "More agents": "Mais agentes",
  "Search the full registry, or add an agent by ID or local command":
    "Pesquise o registro inteiro ou adicione um agente por ID ou comando local",
  "Search ACP Registry": "Pesquisar no ACP Registry",
  "Search agents…": "Pesquisar agentes…",
  "Enter manually": "Inserir manualmente",
  "Local ACP command": "Comando ACP local",
  "Searching the ACP Registry.": "Pesquisando no ACP Registry.",
  "Refreshing ACP Registry results.": "Atualizando resultados do ACP Registry.",
  "Searching the registry...": "Pesquisando no registro...",
  "No compatible agents found": "Nenhum agente compatível encontrado",
  "Try a broader search.": "Tente uma pesquisa mais ampla.",
  "About {name}": "Sobre {name}",
  Added: "Adicionado",
  "Logging out": "Saindo",
  "Log out": "Sair",
  "Project for ACP sessions": "Projeto para sessões ACP",
  Loading: "Carregando",
  "List sessions": "Listar sessões",
  Refresh: "Atualizar",
  Imported: "Importado",
  Importing: "Importando",
  Import: "Importar",
  Deleting: "Excluindo",
  Delete: "Excluir",
  "Load more": "Carregar mais",
  "Agent providers": "Provedores de agentes",
  "Configure non-secret routing. Headers are write-only.":
    "Configure o roteamento sem segredos. Cabeçalhos são somente escrita.",
  "List providers": "Listar provedores",
  "Project for ACP providers": "Projeto para provedores ACP",
  Configured: "Configurado",
  " · Required": " · Obrigatório",
  Saving: "Salvando",
  Disable: "Desativar",
  "active chat limit": "limite de chats ativos",
  "{DEFAULT_CAP} chats": "{DEFAULT_CAP} chats",
  Custom: "Personalizado",
  "No limit": "Sem limite",
  "{input} chats": "{input} chats",
  "Active chats to keep": "Chats ativos a manter",
  "Add an API account": "Adicionar uma conta de API",
  "Turns on this account are billed per token to its credits at API prices, not to your subscription. Create the key in the {console}. Add one account per key; when one runs out of credits, a stopped thread can continue on the next.":
    "Os turnos nesta conta são cobrados por token dos créditos dela a preços de API, não da sua assinatura. Crie a chave no {console}. Adicione uma conta por chave; quando uma ficar sem créditos, uma thread parada pode continuar na próxima.",
  "API key": "Chave de API",
  "Workspace ID (optional)": "ID do workspace (opcional)",
  "A workspace ID starts with wrkspc_.": "Um ID de workspace começa com wrkspc_.",
  "Needed for a key that is not scoped to a workspace (user keys, sk-ant-usr…). Copy it from Settings → Workspaces in the Claude Console.":
    "Necessário para uma chave que não está limitada a um workspace (chaves de usuário, sk-ant-usr…). Copie em Settings → Workspaces no Claude Console.",
  "Name (optional)": "Nome (opcional)",
  "This device cannot change providers on that machine.":
    "Este dispositivo não pode alterar provedores naquela máquina.",
  "Adding…": "Adicionando…",
  "Add account": "Adicionar conta",
  "Add Claude account": "Adicionar conta do Claude",
  "Copy command": "Copiar comando",
  "Check sign-in": "Verificar login",
  "e.g. Work or Marketing": "ex.: Trabalho ou Marketing",
  Done: "Concluído",
  "Finish later": "Terminar depois",
  "Adding account…": "Adicionando conta…",
  Continue: "Continuar",
  "Add ChatGPT account": "Adicionar conta do ChatGPT",
  "e.g. Personal or Work": "ex.: Pessoal ou Trabalho",
  "Add an account or configure a provider on {environmentLabel}.":
    "Adicione uma conta ou configure um provedor em {environmentLabel}.",
  "Built-in providers": "Provedores integrados",
  "Grok Build CLI runs the grok CLI already on {environmentLabel}. No CLI there? Add the Grok Build registry agent below instead; it installs its own copy.":
    "O Grok Build CLI executa a CLI grok que já está em {environmentLabel}. Não tem CLI lá? Adicione abaixo o agente do registro Grok Build; ele instala sua própria cópia.",
  "How to connect": "Como conectar",
  "Grok Build CLI": "Grok Build CLI",
  "Cursor account (SDK)": "Conta do Cursor (SDK)",
  "Runs the grok command on this machine, with its own sign-in or an xAI API key.":
    "Executa o comando grok nesta máquina, com login próprio ou uma chave de API da xAI.",
  "For a Cursor plan or a Cursor API key. Uses the Cursor SDK; no CLI needed.":
    "Para um plano do Cursor ou uma chave de API do Cursor. Usa o SDK do Cursor; não precisa de CLI.",
  "Enter an official registry ID and any local executable or auth override.":
    "Insira um ID oficial do registro e, se precisar, um executável local ou uma substituição de autenticação.",
  "Search registry": "Pesquisar no registro",
  Docs: "Documentação",
  Label: "Rótulo",
  "Shown in the provider list.": "Exibido na lista de provedores.",
  "e.g. Work": "ex.: Trabalho",
  "Instance ID": "ID da instância",
  "Letters, digits, '-', or '_'.": "Letras, dígitos, '-' ou '_'.",
  "This driver has no required configuration. You can add the instance now.":
    "Este driver não precisa de configuração. Você pode adicionar a instância agora.",
  Back: "Voltar",
  "Configure manually": "Configurar manualmente",
  "{claudeAI}Add Claude account": "{claudeAI}Adicionar conta do Claude",
  Next: "Próximo",
  "Continue to sign-in": "Continuar para o login",
  "Add instance": "Adicionar instância",
  "Add a CLIProxyAPI usage hub": "Adicionar um hub de uso do CLIProxyAPI",
  "Read Codex account quotas on {environmentLabel}. Claude accounts are skipped. This does not connect chat models or sign in an agent. The key stays on that server.":
    "Lê as cotas das contas do Codex em {environmentLabel}. Contas do Claude são ignoradas. Isso não conecta modelos de chat nem faz login de um agente. A chave fica naquele servidor.",
  "Hub URL": "URL do hub",
  "Management key": "Chave de gerenciamento",
  "Label (optional)": "Rótulo (opcional)",
  "Defaults to the hub's host name": "Por padrão, o nome do host do hub",
  "Add hub": "Adicionar hub",
  "automatic review": "revisão automática",
  "review depth": "profundidade da revisão",
  "Tried top to bottom; the first ready model outside the author's family reviews.{policyTooltip}":
    "Tentados de cima para baixo; revisa o primeiro modelo pronto fora da família do autor.{policyTooltip}",
  "reviewer order": "ordem de revisores",
  "No providers available": "Nenhum provedor disponível",
  Default: "Padrão",
  "{value}Availability follows the {button} rules.":
    "{value}A disponibilidade segue as regras da {button}.",
  "This project's own order; reset it to use the {button}.":
    "Ordem própria deste projeto; redefina para usar a {button}.",
  "app-wide reviewer order": "ordem de revisores do app inteiro",
  "App-wide for this machine; a project can set its own in its settings.":
    "Para o app inteiro nesta máquina; um projeto pode definir a sua nas configurações dele.",
  "fallback order": "ordem de fallback",
  "response style": "estilo de resposta",
  "Changes what coordinators, workers and threads write, for every provider. The reply button in a thread or project header sets it for that project. The Show setting only changes how much of their work is shown. New turns use the saved style.":
    "Muda o que coordenadores, workers e threads escrevem, para todos os provedores. O botão de resposta no cabeçalho de uma thread ou projeto define isso para aquele projeto. “O que as threads mostram” só muda quanto do trabalho deles é mostrado. Novos turnos usam o estilo salvo.",
  "Applies to Claude Code providers with native workflow support. Workers already running keep their launch settings.":
    "Vale para provedores do Claude Code com suporte nativo a workflows. Workers já em execução mantêm as configurações de início.",
  "agent instructions": "instruções do agente",
  "Mixed. Enter instructions to apply to all selected targets.":
    "Misto. Digite instruções para aplicar a todos os destinos selecionados.",
  "Add project conventions, goals, and verification rules.":
    "Adicione convenções, objetivos e regras de verificação do projeto.",
  "Add your working preferences and shared rules.":
    "Adicione suas preferências de trabalho e regras compartilhadas.",
  "SpecWithCode adds its own rules (response style, safety and orchestration) after these; editing or clearing this text never removes them. Native project instructions remain included. These reach every coordinator and worker on Claude Code, Codex, Grok Build, OpenCode and ACP agents, and Claude workflow workers. New sessions and resumed turns use the saved rules; running workers keep their launch context.":
    "O SpecWithCode adiciona as próprias regras (estilo de resposta, segurança e orquestração) depois destas; editar ou apagar este texto nunca as remove. As instruções nativas do projeto continuam incluídas. Elas chegam a cada coordenador e worker no Claude Code, Codex, Grok Build, OpenCode e agentes ACP, e aos workers de workflow do Claude. Novas sessões e turnos retomados usam as regras salvas; workers em execução mantêm o contexto de início.",
  "Effective instructions preview": "Prévia das instruções efetivas",
  "Global instructions": "Instruções globais",
  "Global instructions + project additions": "Instruções globais + adições do projeto",
  "Connect a selected environment to edit agent instructions.":
    "Conecte um ambiente selecionado para editar as instruções do agente.",
  "Stored secret, enter a new value to replace":
    "Segredo salvo; digite um novo valor para substituir",
  "Not set": "Não definido",
  "Bitbucket sign-in method": "Método de login do Bitbucket",
  "Access token": "Token de acesso",
  "Atlassian account email": "E-mail da conta Atlassian",
  "API token": "Token de API",
  "Without a saved token, the server falls back to its STUDIO_BITBUCKET_* environment variables.":
    "Sem um token salvo, o servidor usa as variáveis de ambiente STUDIO_BITBUCKET_* dele.",
  "branch naming": "nomes de branches",
  "branch prefix": "prefixo da branch",
  "No prefix": "Sem prefixo",
  "The model chooses a prefix that describes the work, such as feat/add-search, fix/login-timeout, or refactor/auth.":
    "O modelo escolhe um prefixo que descreve o trabalho, como feat/add-search, fix/login-timeout ou refactor/auth.",
  "branch naming instructions": "instruções de nomes de branches",
  "Use feature/ followed by the issue ID and a short description.":
    "Use feature/ seguido do ID da issue e uma descrição curta.",
  Copy: "Copiar",
  "This device cannot read that machine's settings.":
    "Este dispositivo não pode ler as configurações daquela máquina.",
  "Add to Chrome": "Adicionar ao Chrome",
  "(opens the Chrome Web Store)": "(abre a Chrome Web Store)",
  "Chrome Web Store link": "Link da Chrome Web Store",
  "Install it in Chrome on {machine}: copy the link and open it there, in the profile agents should use.":
    "Instale no Chrome em {machine}: copie o link e abra lá, no perfil que os agentes devem usar.",
  "This code works only in Chrome on {machine}, not in Chrome on {thisComputer}.":
    "Este código só funciona no Chrome em {machine}, não no Chrome em {thisComputer}.",
  "Pairing code": "Código de pareamento",
  "pairing code": "código de pareamento",
  "Reset code": "Redefinir código",
  "You are on {b}. This sets up Chrome on {b2}, a different computer; its pairing code does not work in Chrome here.":
    "Você está em {b}. Isto configura o Chrome em {b2}, outro computador; o código de pareamento dele não funciona no Chrome daqui.",
  "Set up Chrome on {thisComputer}": "Configurar o Chrome em {thisComputer}",
  "Every chat, project thread and Percy on {machine}, with any provider, uses the paired Chrome profile at the same time. Each works in its own tabs, in the blue SpecWithCode tab group. Threads on your other connected machines can use it too, once you allow that machine here.":
    "Todo chat, thread de projeto e Percy em {machine}, com qualquer provedor, usa o perfil do Chrome pareado ao mesmo tempo. Cada um trabalha nas próprias abas, no grupo de abas azul do SpecWithCode. Threads nas suas outras máquinas conectadas também podem usá-lo, depois que você permitir essa máquina aqui.",
  "Test connection": "Testar conexão",
  Reconnect: "Reconectar",
  "This device can view {machine}'s Chrome but not pair or test it.":
    "Este dispositivo pode ver o Chrome de {machine}, mas não pareá-lo nem testá-lo.",
  "Reading Chrome on {machine}…": "Lendo o Chrome em {machine}…",
  "Pair another Chrome profile": "Parear outro perfil do Chrome",
  "Your other machines": "Suas outras máquinas",
  "was declined": "foi recusado",
  "This device cannot change who may use {machine}'s Chrome.":
    "Este dispositivo não pode mudar quem pode usar o Chrome de {machine}.",
  "Checked {value}": "Verificado {value}",
  Answered: "Respondido",
  "No answer": "Sem resposta",
  "Use SpecWithCode Browser in Claude threads": "Usar o SpecWithCode Browser em threads do Claude",
  "While a Chrome profile is paired with {machine}, Claude threads there start without Claude in Chrome, so agents use the profile named above instead of asking you to pick a browser. Off keeps Claude in Chrome. Applies from a thread's next message.":
    "Enquanto um perfil do Chrome estiver pareado com {machine}, as threads do Claude lá começam sem o Claude in Chrome, então os agentes usam o perfil indicado acima em vez de pedir que você escolha um navegador. Desativado mantém o Claude in Chrome. Vale a partir da próxima mensagem de uma thread.",
  "A thread no longer listed": "Uma thread que não aparece mais",
  "{span} on {machine}": "{span} em {machine}",
  "Untitled thread": "Thread sem título",
  "Paired Chrome profiles": "Perfis do Chrome pareados",
  "{browser} · extension {extensionVersion} · connected {value} · {value2}":
    "{browser} · extensão {extensionVersion} · conectado {value} · {value2}",
  "Loaded by hand, so it does not update itself. Remove it in {code}, then {a} and pair it under Pair another Chrome profile, with the same name.":
    "Carregada manualmente, então não se atualiza sozinha. Remova-a em {code}, depois {a} e pareie em Parear outro perfil do Chrome, com o mesmo nome.",
  "add it from the Chrome Web Store{externalLinkIcon}{span}":
    "adicione-a pela Chrome Web Store{externalLinkIcon}{span}",
  "{threadLabel} · {tabs} tab · last action {value2}":
    "{threadLabel} · {tabs} aba · última ação {value2}",
  "Recent agent actions": "Ações recentes dos agentes",
  "Quit {name} to import": "Feche o {name} para importar",
  "{name} is open, so its cookies can’t be read yet. Quit it, then continue.":
    "O {name} está aberto, então os cookies dele ainda não podem ser lidos. Feche-o e continue.",
  "I’ve quit it": "Já fechei",
  "Let SpecWithCode read {name}’s cookies": "Permita que o SpecWithCode leia os cookies do {name}",
  "To import cookies from {name}, SpecWithCode needs Full Disk Access. Turn it on in System Settings, then come back to finish the import — you can revoke it again once the import is done.":
    "Para importar cookies do {name}, o SpecWithCode precisa de Acesso Total ao Disco. Ative em Ajustes do Sistema e volte para terminar a importação; você pode revogar quando a importação terminar.",
  "Access is still required. Quit and reopen SpecWithCode if you just allowed it, then retry the import.":
    "O acesso ainda é necessário. Se você acabou de permitir, feche e abra o SpecWithCode de novo e tente a importação outra vez.",
  "If access doesn't update after you allow it, quit and reopen SpecWithCode, then retry the import.":
    "Se o acesso não atualizar depois de permitir, feche e abra o SpecWithCode de novo e tente a importação outra vez.",
  "Import from {name}": "Importar do {name}",
  "Choose which cookies to import for {destinationEnvironmentName}.":
    "Escolha quais cookies importar para {destinationEnvironmentName}.",
  From: "De",
  Into: "Para",
  "New profile": "Novo perfil",
  "Created for these cookies": "Criado para estes cookies",
  "Existing profile": "Perfil existente",
  "Importing cookies": "Importando cookies",
  "This may take a moment.": "Isso pode levar um momento.",
  "Importing…": "Importando…",
  "Checking {sourceName}": "Verificando {sourceName}",
  "Checking Full Disk Access.": "Verificando o Acesso Total ao Disco.",
  "Checking whether the browser has closed.": "Verificando se o navegador foi fechado.",
  "Checking access…": "Verificando acesso…",
  "No cookies found": "Nenhum cookie encontrado",
  Skipped: "Ignorado",
  "Couldn’t import from {name}": "Não foi possível importar do {name}",
  "Try again": "Tentar de novo",
  "link target": "destino dos links",
  Shortcut: "Atalho",
  "Press your shortcut. Esc cancels.": "Pressione seu atalho. Esc cancela.",
  "Saved, but the shortcut needs attention. Check Advanced for help.":
    "Salvo, mas o atalho precisa de atenção. Veja Avançado para ajuda.",
  "Shortcut removed.": "Atalho removido.",
  "Review the change below to remove your shortcut.":
    "Revise a alteração abaixo para remover seu atalho.",
  "Review the change below, then save your shortcut.":
    "Revise a alteração abaixo e salve seu atalho.",
  "There's no capture shortcut to remove.": "Não há atalho de captura para remover.",
  "This shortcut is already set up.": "Este atalho já está configurado.",
  "Shortcut changes": "Alterações do atalho",
  "Only these changes will be saved. We'll keep a backup.":
    "Só estas alterações serão salvas. Vamos manter um backup.",
  "Save shortcut": "Salvar atalho",
  "Remove shortcut": "Remover atalho",
  "Allow SpecWithCode to read your desktop settings. You'll review any changes here before saving.":
    "Permita que o SpecWithCode leia as configurações da sua área de trabalho. Você revisará qualquer alteração aqui antes de salvar.",
  "Preparing changes…": "Preparando alterações…",
  "Review changes": "Revisar alterações",
  "Update SpecWithCode to finish setting up your shortcut.":
    "Atualize o SpecWithCode para terminar de configurar seu atalho.",
  "Connecting to your desktop…": "Conectando à sua área de trabalho…",
  "Restart SpecWithCode to finish connecting your shortcut.":
    "Reinicie o SpecWithCode para terminar de conectar seu atalho.",
  Troubleshooting: "Solução de problemas",
  "Settings file": "Arquivo de configurações",
  "SpecWithCode also reads any files included by this file.":
    "O SpecWithCode também lê os arquivos incluídos por este arquivo.",
  "Linked to {resolvedPath}. The link will be kept.":
    "Vinculado a {resolvedPath}. O vínculo será mantido.",
  "Choose a different file…": "Escolher outro arquivo…",
  "Remove shortcut…": "Remover atalho…",
  "Use your desktop's shortcut settings file. {value}":
    "Use o arquivo de configurações de atalhos da sua área de trabalho. {value}",
  "Backup: {backupPath}": "Backup: {backupPath}",
  "Manual setup": "Configuração manual",
  "{value} Change the keys if needed.": "{value} Mude as teclas se precisar.",
  "Copy shortcut": "Copiar atalho",
  "Turn capture off in SpecWithCode to stop it. Remove the shortcut from {desktop} to free up the keys.":
    "Desative a captura no SpecWithCode para pará-la. Remova o atalho de {desktop} para liberar as teclas.",
  "I've added the shortcut": "Já adicionei o atalho",
  "Reconnect ChatGPT": "Reconectar o ChatGPT",
  "On OpenAI, sign in with the account you choose here.":
    "No OpenAI, entre com a conta que você escolher aqui.",
  "ChatGPT account to connect": "Conta do ChatGPT a conectar",
  "Use a different account": "Usar outra conta",
  "Continue with ChatGPT": "Continuar com o ChatGPT",
  "Manage usage": "Gerenciar uso",
  "Your ChatGPT plan is connected": "Seu plano do ChatGPT está conectado",
  "Eligible usage in SpecWithCode uses your ChatGPT plan. Manage your shared usage and any credit settings in ChatGPT.":
    "O uso elegível no SpecWithCode usa seu plano do ChatGPT. Gerencie seu uso compartilhado e as configurações de créditos no ChatGPT.",
  "{providerName} on {environmentLabel}": "{providerName} em {environmentLabel}",
  "Agents publish, read dashboards and fill forms in your real Chrome, signed in as you. Pick the computer whose Chrome you are setting up: Chrome pairs only with SpecWithCode on its own computer.":
    "Os agentes publicam, leem dashboards e preenchem formulários no seu Chrome de verdade, logados como você. Escolha o computador cujo Chrome você está configurando: o Chrome só pareia com o SpecWithCode no próprio computador.",
  "Connect a machine to set up Chrome on it.": "Conecte uma máquina para configurar o Chrome nela.",
  "This computer": "Este computador",
  "Not needed with the extension above. Open only if you also use Anthropic's Claude in Chrome extension on {machine}.":
    "Não é necessário com a extensão acima. Abra só se você também usa a extensão Claude in Chrome da Anthropic em {machine}.",
  "Claude in Chrome on {machine}": "Claude in Chrome em {machine}",
  "Checked {value}{value2}": "Verificado {value}{value2}",
  "Chrome on {machine} now shows Connect in the extension. Press it in the {AGENT_CHROME_PROFILE} profile. Waiting up to 2 minutes.":
    "O Chrome em {machine} agora mostra Connect na extensão. Clique nele no perfil {AGENT_CHROME_PROFILE}. Aguardando até 2 minutos.",
  "This device can view {machine}'s Chrome but not test it.":
    "Este dispositivo pode ver o Chrome de {machine}, mas não testá-lo.",
  "Connected browsers": "Navegadores conectados",
  " · in use": " · em uso",
  "How each provider reaches Chrome": "Como cada provedor chega ao Chrome",
  "Let {names} share Claude's browser": "Permitir que {names} compartilhem o navegador do Claude",
  "Add this entry to the provider's MCP settings on this machine, then start a new thread. It uses the same extension and the same Chrome profile.":
    "Adicione esta entrada às configurações MCP do provedor nesta máquina e inicie uma nova thread. Ela usa a mesma extensão e o mesmo perfil do Chrome.",
  "Set up Claude in Chrome": "Configurar o Claude in Chrome",
  "Signed in as {redactedSensitiveText}.": "Conectado como {redactedSensitiveText}.",
  "Checking your Codex CLI...": "Verificando seu Codex CLI...",
  "Code with your ChatGPT subscription.": "Programe com sua assinatura do ChatGPT.",
  Ready: "Pronto",
  "Use existing CLI": "Usar a CLI existente",
  "Open sign-in page": "Abrir página de login",
  "Finishing sign-in...": "Concluindo o login...",
  "Retry connection": "Tentar conexão de novo",
  "Open ChatGPT sign-in": "Abrir login do ChatGPT",
  "Signing in...": "Entrando...",
  "If sign-in doesn't return to SpecWithCode, paste the URL from the final localhost page.":
    "Se o login não voltar ao SpecWithCode, cole a URL da última página localhost.",
  "ChatGPT sign-in redirect URL": "URL de redirecionamento do login do ChatGPT",
  "Paste the URL from the sign-in tab": "Cole a URL da aba de login",
  Connect: "Conectar",
  "Try sign-in in your browser": "Tentar o login no navegador",
  "Other ways to connect": "Outras formas de conectar",
  "Use SpecWithCode desktop for automatic return":
    "Use o SpecWithCode para desktop para voltar automaticamente",
  "Having trouble signing in?": "Problemas para entrar?",
  "Connected to ChatGPT.": "Conectado ao ChatGPT.",
  "Setting up...": "Configurando...",
  "Reconnect account": "Reconectar conta",
  "Codex setup": "Configuração do Codex",
  "Change account": "Trocar conta",
  Disconnect: "Desconectar",
  "Could not read Codex setup status. Reconnect and try again.":
    "Não foi possível ler o status de configuração do Codex. Reconecte e tente de novo.",
  "Codex binary path": "Caminho do binário do Codex",
  "Could not read runtime path": "Não foi possível ler o caminho de execução",
  "Not installed": "Não instalado",
  "Codex home path": "Caminho da pasta inicial do Codex",
  "Codex shadow home path": "Caminho da pasta inicial sombra do Codex",
  "Not used": "Não usado",
  "Sign in to SpecWithCode Connect": "Entrar no SpecWithCode Connect",
  "Use SpecWithCode Connect": "Usar o SpecWithCode Connect",
  "Retrying…": "Tentando de novo…",
  "Retry now": "Tentar agora",
  "Show less": "Mostrar menos",
  "Connect a machine to see its MCP servers.":
    "Conecte uma máquina para ver os servidores MCP dela.",
  "Granted scopes": "Permissões concedidas",
  "Pairing link scopes": "Permissões do link de pareamento",
  "Create a new link to share from this client.":
    "Crie um novo link para compartilhar a partir deste cliente.",
  "No address another machine can open yet. Turn on SpecWithCode Connect, Tailscale HTTPS or Network access above for a shareable link, or copy the code and enter it with this machine's address.":
    "Ainda não há um endereço que outra máquina possa abrir. Ative SpecWithCode Connect, Tailscale HTTPS ou Acesso à rede acima para ter um link compartilhável, ou copie o código e digite-o com o endereço desta máquina.",
  Share: "Compartilhar",
  "Copy code": "Copiar código",
  "Show link": "Mostrar link",
  "Show code": "Mostrar código",
  "Hosted app pairing link": "Link de pareamento do app hospedado",
  "Pairing link": "Link de pareamento",
  "Clipboard copy is unavailable here. Open or manually copy this hosted app link on the device you want to connect.":
    "Não é possível copiar para a área de transferência aqui. Abra ou copie manualmente este link do app hospedado no dispositivo que você quer conectar.",
  "Clipboard copy is unavailable here. Open or manually copy this full pairing URL on the device you want to connect.":
    "Não é possível copiar para a área de transferência aqui. Abra ou copie manualmente esta URL de pareamento completa no dispositivo que você quer conectar.",
  "Clipboard copy is unavailable here. Manually copy this code into another client.":
    "Não é possível copiar para a área de transferência aqui. Copie este código manualmente em outro cliente.",
  "Pairing link — scan to open on another device":
    "Link de pareamento — escaneie para abrir em outro dispositivo",
  "Revoking…": "Revogando…",
  Revoke: "Revogar",
  "Endpoint the pairing QR code and URL use":
    "Endereço usado pelo QR code e pela URL de pareamento",
  "Reach this machine via": "Chegar a esta máquina por",
  "Copy link": "Copiar link",
  "Copy code only": "Copiar só o código",
  "No QR for this endpoint. Another device scanning a loopback link would dial itself; copy the URL for use on this machine instead.":
    "Não há QR para este endereço. Outro dispositivo que escaneasse um link de loopback chamaria a si mesmo; copie a URL para usar nesta máquina.",
  "Client scopes": "Permissões do cliente",
  "Revoke others": "Revogar os outros",
  "Revoke {count} unused": "Revogar {count} sem uso",
  "Computer sign-ins paired by link or code with no connection for 24 hours":
    "Sessões de computadores pareadas por link ou código sem conexão há 24 horas",
  "Revoke {count} computer sign-ins that have had no connection for 24 hours? A computer that was only switched off for a day is among them and will need a new pairing link or code. This app, connected clients, phones, your other machines and their keys are kept.":
    "Revogar {count} sessões de computadores sem conexão há 24 horas? Um computador que só ficou desligado por um dia está entre elas e precisará de um novo link ou código de pareamento. Este app, os clientes conectados, os telefones, suas outras máquinas e as chaves delas são mantidos.",
  "Revoked {count} unused sign-ins": "{count} sessões sem uso revogadas",
  "Could not revoke {count} sign-ins": "Não foi possível revogar {count} sessões",
  "Create link": "Criar link",
  "Create pairing link": "Criar link de pareamento",
  "Generate a one-time link that another device can use to pair with this backend as an authorized client.":
    "Gere um link de uso único que outro dispositivo pode usar para parear com este backend como cliente autorizado.",
  "Client label (optional)": "Rótulo do cliente (opcional)",
  "e.g. Living room iPad": "ex.: iPad da sala",
  "Limit what the paired client can do.": "Limite o que o cliente pareado pode fazer.",
  "Read only": "Somente leitura",
  Standard: "Padrão",
  "Select at least one permission.": "Selecione pelo menos uma permissão.",
  "This client can create or revoke access for other devices.":
    "Este cliente pode criar ou revogar o acesso de outros dispositivos.",
  "Creating…": "Criando…",
  "No pairing links or client sessions.": "Nenhum link de pareamento ou sessão de cliente.",
  "Setup required": "Configuração necessária",
  "Set as default": "Definir como padrão",
  "Reachable at": "Acessível em",
  "Connection path": "Caminho da conexão",
  "Retry update": "Tentar atualização de novo",
  Update: "Atualizar",
  "Connect from this device": "Conectar deste dispositivo",
  "This client cannot connect to this machine.":
    "Este cliente não pode se conectar a esta máquina.",
  "Controls this device's connection. Does not stop work on the other machine or change its permissions.":
    "Controla a conexão deste dispositivo. Não para o trabalho na outra máquina nem muda as permissões dela.",
  "Hide routes": "Ocultar rotas",
  Routes: "Rotas",
  "Copy MCP URL": "Copiar URL do MCP",
  "Copy public MCP URL": "Copiar URL pública do MCP",
  "Copy trace ID": "Copiar ID do trace",
  "Remove from this device…": "Remover deste dispositivo…",
  "Sign in": "Entrar",
  Host: "Host",
  "Paste a full pairing URL here to fill both fields automatically.":
    "Cole aqui uma URL de pareamento completa para preencher os dois campos automaticamente.",
  "This machine is on your SpecWithCode Connect account. This app can open it through Connect too.":
    "Esta máquina está na sua conta do SpecWithCode Connect. Este app também pode abri-la pelo Connect.",
  "Add SpecWithCode Connect": "Adicionar SpecWithCode Connect",
  "Add route": "Adicionar rota",
  "SSH host or alias": "Host ou alias SSH",
  "Search hosts or type devbox": "Pesquise hosts ou digite devbox",
  "Loading hosts…": "Carregando hosts…",
  Username: "Nome de usuário",
  root: "root",
  Port: "Porta",
  "Enable network access": "Ativar acesso à rede",
  Retry: "Tentar de novo",
  "Switch to Windows": "Mudar para Windows",
  "WSL backend couldn't start: {preflightError}":
    "O backend do WSL não pôde iniciar: {preflightError}",
  Off: "Desativado",
  "Default distro": "Distribuição padrão",
  "Run WSL only": "Executar só o WSL",
  "Enable Tailscale HTTPS": "Ativar Tailscale HTTPS",
  "More actions for this machine": "Mais ações para esta máquina",
  "Up to date": "Atualizado",
  "This connection can create access links but cannot view authorized clients.":
    "Esta conexão pode criar links de acesso, mas não pode ver os clientes autorizados.",
  "Enable network access?": "Ativar o acesso à rede?",
  "Disable network access?": "Desativar o acesso à rede?",
  "Let your other devices connect to SpecWithCode over your local network. This mode uses plain HTTP, so its traffic is not encrypted: anyone on the same network can capture the sign-in and use it to control the app. Turn it on only on a network you trust, and use SpecWithCode Connect or Tailscale HTTPS for remote access. Pair devices to give them access. The app will restart.":
    "Permita que seus outros dispositivos se conectem ao SpecWithCode pela sua rede local. Este modo usa HTTP simples, então o tráfego não é criptografado: qualquer pessoa na mesma rede pode capturar o login e usá-lo para controlar o app. Ative só em uma rede confiável e use o SpecWithCode Connect ou o Tailscale HTTPS para acesso remoto. Pareie dispositivos para dar acesso a eles. O app será reiniciado.",
  "Devices connected over your local network will disconnect. Existing tunnels, such as SpecWithCode Connect or Tailscale HTTPS, keep working. SpecWithCode will restart.":
    "Os dispositivos conectados pela sua rede local serão desconectados. Túneis existentes, como o SpecWithCode Connect ou o Tailscale HTTPS, continuam funcionando. O SpecWithCode será reiniciado.",
  "Restarting…": "Reiniciando…",
  "Restart and enable": "Reiniciar e ativar",
  "Restart and disable": "Reiniciar e desativar",
  "Turn off WSL and switch back to Windows?": "Desligar o WSL e voltar para o Windows?",
  "Disable WSL backend?": "Desativar o backend do WSL?",
  "Switch WSL distro?": "Trocar a distribuição do WSL?",
  "Start the WSL backend": "Iniciar o backend do WSL",
  "Run only the WSL backend?": "Executar só o backend do WSL?",
  "Re-enable the Windows backend?": "Reativar o backend do Windows?",
  "SpecWithCode will restart on the Windows backend. Threads and projects opened against WSL stay safe inside the distro and become available again when you re-enable WSL.":
    "O SpecWithCode será reiniciado no backend do Windows. Threads e projetos abertos no WSL ficam seguros dentro da distribuição e voltam a ficar disponíveis quando você reativar o WSL.",
  "The WSL backend will stop. Threads and projects opened against WSL stay safe inside the distro, but they'll be unavailable in SpecWithCode until you re-enable WSL.":
    "O backend do WSL vai parar. Threads e projetos abertos no WSL ficam seguros dentro da distribuição, mas ficarão indisponíveis no SpecWithCode até você reativar o WSL.",
  "SpecWithCode will restart the WSL backend on the new distro. Sessions still running on the current distro will be interrupted.":
    "O SpecWithCode vai reiniciar o backend do WSL na nova distribuição. Sessões ainda em execução na distribuição atual serão interrompidas.",
  "Run the WSL backend alongside the Windows one, or stop the Windows backend and use only WSL? You can change this later from Settings.":
    "Executar o backend do WSL junto com o do Windows, ou parar o backend do Windows e usar só o WSL? Você pode mudar isso depois em Configurações.",
  "SpecWithCode will restart and start only the WSL backend. Your Windows-side projects won't be accessible until you turn this off again.":
    "O SpecWithCode vai reiniciar e iniciar só o backend do WSL. Seus projetos do lado do Windows ficarão inacessíveis até você desativar isso.",
  "SpecWithCode will restart and bring the Windows backend back up alongside WSL.":
    "O SpecWithCode vai reiniciar e trazer o backend do Windows de volta junto com o WSL.",
  "Applying…": "Aplicando…",
  "Use only WSL": "Usar só o WSL",
  "Run both backends": "Executar os dois backends",
  "Disable WSL": "Desativar o WSL",
  "Switch distro": "Trocar distribuição",
  "Disable Tailscale HTTPS?": "Desativar o Tailscale HTTPS?",
  "SpecWithCode will restart the local backend without Tailscale Serve.":
    "O SpecWithCode vai reiniciar o backend local sem o Tailscale Serve.",
  "Tailscale will stop serving HTTPS for the SpecWithCode service on this computer.":
    "O Tailscale vai parar de servir HTTPS para o serviço do SpecWithCode neste computador.",
  "Set up Tailscale HTTPS?": "Configurar o Tailscale HTTPS?",
  "SpecWithCode will restart the local backend with Tailscale Serve enabled and ask Tailscale to proxy HTTPS traffic to this backend.":
    "O SpecWithCode vai reiniciar o backend local com o Tailscale Serve ativado e pedir ao Tailscale para encaminhar o tráfego HTTPS para este backend.",
  "Tailscale will serve HTTPS on your tailnet and forward it to the SpecWithCode service on this computer.":
    "O Tailscale vai servir HTTPS na sua tailnet e encaminhá-lo para o serviço do SpecWithCode neste computador.",
  "HTTPS port": "Porta HTTPS",
  "Enter a port from 1 to 65535.": "Digite uma porta de 1 a 65535.",
  "HTTPS endpoint": "Endereço HTTPS",
  "Pending MagicDNS endpoint": "Endereço MagicDNS pendente",
  Enable: "Ativar",
  "Pair this machine again over another address, such as its Tailscale name. It joins the existing routes instead of adding a second machine.":
    "Pareie esta máquina de novo por outro endereço, como o nome dela no Tailscale. Ela entra nas rotas existentes em vez de virar uma segunda máquina.",
  value: "valor",
  "Choice value": "Valor da opção",
  "Choice label": "Rótulo da opção",
  "{switch}Default": "{switch}Padrão",
  "Default choice": "Opção padrão",
  "Remove choice": "Remover opção",
  "Option {value}": "Opção {value}",
  "Option id": "ID da opção",
  "Custom…": "Personalizado…",
  "Option label": "Rótulo da opção",
  "Option type": "Tipo de opção",
  Toggle: "Alternância",
  Choices: "Opções",
  "Add choice": "Adicionar opção",
  "Options shown in the composer": "Opções mostradas no compositor",
  "Copy options from a built-in model": "Copiar opções de um modelo integrado",
  "Copy from…": "Copiar de…",
  "No custom options. The composer uses the provider's default options.":
    "Sem opções personalizadas. O compositor usa as opções padrão do provedor.",
  "Custom option": "Opção personalizada",
  "Jev, from TypeSafe, picks one option from a fixed list in well under a second and costs almost nothing. When the coordinator does not say whether a task is complex or routine, Jev picks the lane, and it settles the kind of work when the keyword rules are unsure. The coordinator can also ask it any multiple-choice question. If Jev is slow or unreachable, routing keeps the rules' answer.":
    "O Jev, da TypeSafe, escolhe uma opção de uma lista fixa em bem menos de um segundo e quase não custa nada. Quando o coordenador não diz se uma tarefa é complexa ou rotineira, o Jev escolhe a faixa, e define o tipo de trabalho quando as regras de palavras-chave não têm certeza. O coordenador também pode fazer qualquer pergunta de múltipla escolha a ele. Se o Jev estiver lento ou inacessível, o roteamento mantém a resposta das regras.",
  "Decision model provider": "Provedor do modelo de decisão",
  "Jev answers once a key is saved. Create one at {a}. It stays in this machine's secret store and is only sent to {label}.":
    "O Jev responde assim que uma chave for salva. Crie uma em {a}. Ela fica no cofre de segredos desta máquina e só é enviada para {label}.",
  Saved: "Salvo",
  "Connect to this machine to see design systems.":
    "Conecte-se a esta máquina para ver os design systems.",
  "This window may not read design systems.": "Esta janela não pode ler design systems.",
  "Open {title}": "Abrir {title}",
  "Add device host": "Adicionar host de dispositivos",
  "Edit device host": "Editar host de dispositivos",
  "{value} Hosts on the same machine are skipped.": "{value} Hosts na mesma máquina são ignorados.",
  "Mac mini": "Mac mini",
  "SSH target": "Destino SSH",
  "user@host or SSH alias": "user@host ou alias SSH",
  "SSH options": "Opções de SSH",
  "Identity file": "Arquivo de identidade",
  "SSH config default": "Padrão da configuração SSH",
  "Optional. Resolved separately on each environment.":
    "Opcional. Resolvido separadamente em cada ambiente.",
  "Checking environments…": "Verificando ambientes…",
  "Connection checks passed": "As verificações de conexão passaram",
  "Check access before saving": "Verificar acesso antes de salvar",
  "Already available locally": "Já disponível localmente",
  Failed: "Falhou",
  Connected: "Conectado",
  "Show error": "Mostrar erro",
  "Save host": "Salvar host",
  "Add host": "Adicionar host",
  "Connect a selected environment to manage device hosts.":
    "Conecte um ambiente selecionado para gerenciar hosts de dispositivos.",
  "No device hosts.": "Nenhum host de dispositivos.",
  "iOS available": "iOS disponível",
  "Android available": "Android disponível",
  "The Android device list may be incomplete. Refresh devices to try again.":
    "A lista de dispositivos Android pode estar incompleta. Atualize os dispositivos para tentar de novo.",
  "Connection failed": "Falha na conexão",
  Edit: "Editar",
  "Copied trace ID": "ID do trace copiado",
  "Copy full trace ID": "Copiar ID do trace completo",
  Memory: "Memória",
  Type: "Tipo",
  Kill: "Encerrar",
  "No live descendant processes found.": "Nenhum processo descendente ativo encontrado.",
  "Avg {value}%, peak {value2}%": "Média {value}%, pico {value2}%",
  "Process history period": "Período do histórico de processos",
  Process: "Processo",
  "CPU Time": "Tempo de CPU",
  Current: "Atual",
  Average: "Média",
  Peak: "Pico",
  "Max Mem": "Mem. máx.",
  "Checked unavailable": "Verificado, indisponível",
  Checked: "Verificado",
  "Connect an environment to see diagnostics.": "Conecte um ambiente para ver os diagnósticos.",
  "Checking diagnostics access…": "Verificando acesso aos diagnósticos…",
  "Refresh process diagnostics": "Atualizar diagnósticos de processos",
  "Child Processes": "Processos filhos",
  "Total CPU across live child processes of the current server process. The desktop shell and other parent processes are not included.":
    "CPU total dos processos filhos ativos do processo de servidor atual. O shell da área de trabalho e outros processos pais não estão incluídos.",
  "Total resident memory across live child processes of the current server process. The desktop shell and other parent processes are not included.":
    "Memória residente total dos processos filhos ativos do processo de servidor atual. O shell da área de trabalho e outros processos pais não estão incluídos.",
  "Server PID": "PID do servidor",
  "Loading live processes...": "Carregando processos ativos...",
  "Refresh resource history": "Atualizar histórico de recursos",
  "Approximate active CPU time for the SpecWithCode server root process and its descendants during the selected window. It grows only while sampled processes use CPU and older samples leave as the window moves.":
    "Tempo de CPU ativo aproximado do processo raiz do servidor do SpecWithCode e seus descendentes na janela selecionada. Ele só cresce enquanto os processos amostrados usam CPU, e amostras antigas saem conforme a janela avança.",
  Samples: "Amostras",
  "In-memory process samples retained by the server. This resets when the server restarts.":
    "Amostras de processos mantidas em memória pelo servidor. São zeradas quando o servidor reinicia.",
  Interval: "Intervalo",
  Processes: "Processos",
  "Collecting process resource samples...": "Coletando amostras de recursos dos processos...",
  "No process resource samples found for this window.":
    "Nenhuma amostra de recursos dos processos nesta janela.",
  "Open logs folder": "Abrir pasta de logs",
  "Refresh trace diagnostics": "Atualizar diagnósticos de traces",
  Spans: "Spans",
  Failures: "Falhas",
  "Slow Spans": "Spans lentos",
  "Spans at or above the configured slow-span threshold.":
    "Spans iguais ou acima do limite de span lento configurado.",
  "Parse Errors": "Erros de análise",
  "Loading failures...": "Carregando falhas...",
  "No failed spans found.": "Nenhum span com falha encontrado.",
  "Loading failure groups...": "Carregando grupos de falhas...",
  "No repeated failures found.": "Nenhuma falha repetida encontrada.",
  "Loading slow spans...": "Carregando spans lentos...",
  "No spans found.": "Nenhum span encontrado.",
  Time: "Hora",
  Level: "Nível",
  Span: "Span",
  Message: "Mensagem",
  Trace: "Trace",
  "Loading recent logs...": "Carregando logs recentes...",
  "No warnings or errors found.": "Nenhum aviso ou erro encontrado.",
  "Loading span names...": "Carregando nomes de spans...",
  Icon: "Ícone",
  detected: "detectado",
  default: "padrão",
  "Connection paths to {destinationLabel}": "Caminhos de conexão para {destinationLabel}",
  "Tried in preference order. If one cannot connect, another is tried. Drag to change the order. An address may forward through another machine; the destination identity must still match.":
    "Tentados por ordem de preferência. Se um não conectar, outro é tentado. Arraste para mudar a ordem. Um endereço pode passar por outra máquina; a identidade do destino ainda precisa corresponder.",
  "Add connection path": "Adicionar caminho de conexão",
  "Remove route": "Remover rota",
  "In use": "Em uso",
  "Saved alternative": "Alternativa salva",
  "Connected to": "Conectado a",
  Destination: "Destino",
  "Address: {address}": "Endereço: {address}",
  "Identity verified by the current connection.": "Identidade verificada pela conexão atual.",
  "Used when selected by connection order and availability. Identity checked when connecting.":
    "Usado quando escolhido pela ordem de conexão e disponibilidade. A identidade é verificada ao conectar.",
  " Found automatically.": " Encontrado automaticamente.",
  "Featured ACP providers": "Provedores ACP em destaque",
  "Added · check setup": "Adicionado · verifique a configuração",
  "Checking registry…": "Verificando o registro…",
  "Registry unavailable": "Registro indisponível",
  "Unavailable on this environment": "Indisponível neste ambiente",
  "Add another GitHub account": "Adicionar outra conta do GitHub",
  "Preparing…": "Preparando…",
  Manage: "Gerenciar",
  "Add an agent, complete its sign-in, then choose its models in chat. Registry agents work in the project folder; projects with additional approved folders currently require Codex, Claude or Muse Code.":
    "Adicione um agente, conclua o login e depois escolha os modelos dele no chat. Agentes do registro trabalham na pasta do projeto; projetos com pastas aprovadas adicionais exigem, por enquanto, Codex, Claude ou Muse Code.",
  "Main machine": "Máquina principal",
  "Another machine": "Outra máquina",
  "Invitation line for the main machine": "Linha de convite para a máquina principal",
  " Use it within an hour; it works once.": " Use em até uma hora; funciona uma vez.",
  "Revoke this line": "Revogar esta linha",
  "Name on the main machine (optional)": "Nome na máquina principal (opcional)",
  "Revoked. That line no longer works anywhere.":
    "Revogada. Essa linha não funciona mais em lugar nenhum.",
  "Making the line…": "Criando a linha…",
  "Manage access required": "É preciso Gerenciar acesso",
  "Tailscale is off here, so the line uses SpecWithCode Connect.":
    "O Tailscale está desligado aqui, então a linha usa o SpecWithCode Connect.",
  "Install Tailscale": "Instalar o Tailscale",
  "Or in Terminal:": "Ou no Terminal:",
  "Command that installs Tailscale with Homebrew": "Comando que instala o Tailscale com o Homebrew",
  "Opening Tailscale…": "Abrindo o Tailscale…",
  "Sign in to Tailscale": "Entrar no Tailscale",
  "Open the sign-in page again": "Abrir a página de login de novo",
  "Checking SpecWithCode Connect…": "Verificando o SpecWithCode Connect…",
  "Link SpecWithCode Connect first": "Vincule o SpecWithCode Connect primeiro",
  "The line carries this machine’s SpecWithCode Connect address, so your main machine can reach it from anywhere. This updates on its own once Connect is linked here. Your main machine does not need to be signed in.":
    "A linha leva o endereço do SpecWithCode Connect desta máquina, para que sua máquina principal a alcance de qualquer lugar. Ela se atualiza sozinha quando o Connect for vinculado aqui. Sua máquina principal não precisa estar logada.",
  "SpecWithCode Connect is linked on this machine, so you can make the line now. No sign-in is needed in this window.":
    "O SpecWithCode Connect está vinculado nesta máquina, então você já pode criar a linha. Não é preciso entrar nesta janela.",
  "Your main machine can then start work here. The line carries this machine’s SpecWithCode Connect address, so link Connect here first. After that, the main machine’s own keys reach this machine; no one needs to stay signed in.":
    "Depois, sua máquina principal poderá iniciar trabalho aqui. A linha leva o endereço do SpecWithCode Connect desta máquina, então vincule o Connect aqui primeiro. A partir daí, as próprias chaves da máquina principal chegam a esta máquina; ninguém precisa ficar logado.",
  "Search fonts…": "Pesquisar fontes…",
  "No fonts found.": "Nenhuma fonte encontrada.",
  "Hidden account": "Conta oculta",
  "Choose which {code} login each GitHub host uses, or turn a host off.":
    "Escolha qual login do {code} cada host do GitHub usa, ou desative um host.",
  "Hide GitHub accounts": "Ocultar contas do GitHub",
  "Reveal GitHub accounts": "Mostrar contas do GitHub",
  "Signed in as": "Conectado como",
  "Active gh account{value}": "Conta gh ativa{value}",
  "The chosen login is no longer signed in, so the active gh login is used.":
    "O login escolhido não está mais ativo, então o login ativo do gh é usado.",
  "Use active login": "Usar o login ativo",
  "can't be used: {value}": "não pode ser usado: {value}",
  "{environmentVariable} is set on the server, so it overrides the account chosen here until it is unset.":
    "{environmentVariable} está definida no servidor, então ela substitui a conta escolhida aqui até ser removida.",
  "When adding a machine, copy this machine's GitHub sign-in":
    "Ao adicionar uma máquina, copiar o login do GitHub desta máquina",
  "The token goes to that machine's secret store over the tailnet and is used by SpecWithCode only. Off: a one-time code is offered first.":
    "O token vai para o cofre de segredos daquela máquina pela tailnet e só é usado pelo SpecWithCode. Desativado: um código de uso único é oferecido primeiro.",
  "Ask before copying": "Perguntar antes de copiar",
  "Ask before copying this machine's GitHub sign-in":
    "Perguntar antes de copiar o login do GitHub desta máquina",
  "gh on {environmentLabel}: {value}. SpecWithCode never switches or removes it.":
    "gh em {environmentLabel}: {value}. O SpecWithCode nunca o troca nem o remove.",
  "SpecWithCode's pull requests and reviews on {environmentLabel}, and the agents, terminals and git it starts there, use the copied sign-in for github.com over HTTPS; it wins over GH_TOKEN and gh there. {environmentLabel2}'s gh logins, git config and credential helpers stay as they were, and SSH remotes keep using SSH keys.":
    "Os pull requests e revisões do SpecWithCode em {environmentLabel}, e os agentes, terminais e git que ele inicia lá, usam o login copiado para o github.com via HTTPS; ele tem prioridade sobre GH_TOKEN e gh lá. Os logins do gh, a configuração do git e os auxiliares de credenciais de {environmentLabel2} continuam como estavam, e remotos SSH continuam usando chaves SSH.",
  " (one for github.com)": " (um para o github.com)",
  "Confirm copying the GitHub sign-in": "Confirmar a cópia do login do GitHub",
  "Copy {login}'s GitHub sign-in ({value}) from {sourceLabel}? It is stored only in {environmentLabel}'s secret store and can be removed here; revoking it on GitHub signs out every machine using it.{value2}":
    "Copiar o login do GitHub de {login} ({value}) de {sourceLabel}? Ele fica guardado só no cofre de segredos de {environmentLabel} e pode ser removido aqui; revogá-lo no GitHub desconecta todas as máquinas que o usam.{value2}",
  "Copy sign-in": "Copiar login",
  "{checkbox}Don't ask again": "{checkbox}Não perguntar de novo",
  "Don't ask again": "Não perguntar de novo",
  "Remove copied sign-in": "Remover login copiado",
  "Use gh's {otherGhLogin} for SpecWithCode instead":
    "Usar o {otherGhLogin} do gh para o SpecWithCode",
  "Machines you trust here can read PR data through each other's GitHub access. Enable both machines. Read and act may use broader permissions than the machine that owns them. This applies only to this device.":
    "Máquinas em que você confia aqui podem ler dados de PR pelo acesso ao GitHub umas das outras. Ative as duas máquinas. Ler e agir podem usar permissões mais amplas que as da máquina dona. Vale só para este dispositivo.",
  "Sign in from here: {environmentLabel} runs gh, you approve it on github.com in this browser. The sign-in stays on {environmentLabel2}.":
    "Entre daqui: {environmentLabel} executa o gh e você aprova no github.com neste navegador. O login fica em {environmentLabel2}.",
  "Starting gh on {environmentLabel}…": "Iniciando o gh em {environmentLabel}…",
  "Open {value} on this device, enter this code and approve. The sign-in is saved on {environmentLabel} only.":
    "Abra {value} neste dispositivo, digite este código e aprove. O login fica salvo só em {environmentLabel}.",
  "Code copied": "Código copiado",
  "Open {value}": "Abrir {value}",
  "Waiting for GitHub to confirm…": "Aguardando a confirmação do GitHub…",
  "Checking the sign-in on {environmentLabel}…": "Verificando o login em {environmentLabel}…",
  "The GitHub sign-in stopped.": "O login do GitHub parou.",
  "A token saved here is used before {code} and the {code2} login, so GitHub works without the GitHub CLI. Give it read and write access to pull requests and contents. {inlineButton}":
    "Um token salvo aqui é usado antes do {code} e do login do {code2}, então o GitHub funciona sem a CLI do GitHub. Dê a ele acesso de leitura e escrita a pull requests e conteúdo. {inlineButton}",
  "Create a token": "Criar um token",
  Token: "Token",
  "No token saved; the server uses GH_TOKEN or the gh login.":
    "Nenhum token salvo; o servidor usa GH_TOKEN ou o login do gh.",
  "Default account": "Conta padrão",
  "Make default": "Tornar padrão",
  "Morning briefing": "Resumo da manhã",
  "Not connected": "Não conectado",
  "The SpecWithCode service this app is connected to (version {serverVersion}) is older than Google account support. Update that service to use it.":
    "O serviço do SpecWithCode ao qual este app está conectado (versão {serverVersion}) é anterior ao suporte a contas do Google. Atualize esse serviço para usar.",
  "Your own OAuth client": "Seu próprio cliente OAuth",
  "{value}In Google Cloud Console, enable the Gmail, Google Calendar and Google Drive APIs, set up the consent screen, then create credentials of type {span} and application type {span2}. Paste its ID and secret here.":
    "{value}No Google Cloud Console, ative as APIs do Gmail, Google Calendar e Google Drive, configure a tela de consentimento e crie credenciais do tipo {span} com o tipo de aplicativo {span2}. Cole o ID e o segredo aqui.",
  "OAuth client ID": "ID do cliente OAuth",
  "Desktop app": "App para computador",
  "Google OAuth client ID": "ID do cliente OAuth do Google",
  "Google OAuth client secret": "Segredo do cliente OAuth do Google",
  "A client ID ends in .apps.googleusercontent.com.":
    "Um ID de cliente termina em .apps.googleusercontent.com.",
  "Save client": "Salvar cliente",
  "Your OAuth client {span}": "Seu cliente OAuth {span}",
  "Replace client": "Substituir cliente",
  "not connected": "não conectado",
  "Label, such as Work or Personal": "Rótulo, como Trabalho ou Pessoal",
  "Save label": "Salvar rótulo",
  "Signed in as {span}. SpecWithCode can read {value}.":
    "Conectado como {span}. O SpecWithCode pode ler {value}.",
  "your account": "sua conta",
  "Connect your Google account": "Conecte sua conta do Google",
  "Pick what SpecWithCode may read. Gmail drafts lets your assistant save replies and send an exact copy only after you choose Send on its review card. The original draft stays in Gmail. Google asks you to confirm access in your browser.":
    "Escolha o que o SpecWithCode pode ler. Os rascunhos do Gmail permitem que seu assistente salve respostas e envie uma cópia exata só depois que você escolher Enviar no card de revisão. O rascunho original fica no Gmail. O Google pede que você confirme o acesso no navegador.",
  "Connect Google": "Conectar Google",
  "Add another Google account": "Adicionar outra conta do Google",
  "If Google says it has not verified SpecWithCode yet, choose Advanced, then Go to SpecWithCode.":
    "Se o Google disser que ainda não verificou o SpecWithCode, escolha Avançado e depois Acessar SpecWithCode.",
  "Finish in the {a}. This page updates when Google sends you back.":
    "Conclua na {a}. Esta página se atualiza quando o Google trouxer você de volta.",
  "Google sign-in tab": "aba de login do Google",
  "Google returns to {redirectUri}. If SpecWithCode runs on another machine, that page will not load: copy the address from the browser and paste it here.":
    "O Google volta para {redirectUri}. Se o SpecWithCode estiver em outra máquina, essa página não vai carregar: copie o endereço do navegador e cole aqui.",
  "Address Google sent you to": "Endereço para onde o Google enviou você",
  "Finish sign-in": "Concluir login",
  "Projects that may read each account": "Projetos que podem ler cada conta",
  "Projects that may read it": "Projetos que podem lê-la",
  "Let Percy and the projects you choose read your Gmail, Calendar and Drive, so Percy can brief you on your day, find a document or check who is coming to a meeting.":
    "Deixe o Percy e os projetos que você escolher lerem seu Gmail, Calendar e Drive, para que o Percy possa resumir seu dia, encontrar um documento ou ver quem vai a uma reunião.",
  "Agents in a project see only the services you turn on for it.":
    "Os agentes de um projeto só veem os serviços que você ativar para ele.",
  "Agents use the default account unless asked for another, and may read every account turned on here.":
    "Os agentes usam a conta padrão, a menos que outra seja pedida, e podem ler todas as contas ativadas aqui.",
  "Your personal assistant. It starts with access when you connect an account.":
    "Seu assistente pessoal. Ele tem acesso assim que você conecta uma conta.",
  "Hidden on this machine. You can still turn its access off here.":
    "Oculto nesta máquina. Você ainda pode desativar o acesso dele aqui.",
  "Proactive briefing": "Resumo proativo",
  "No projects yet. Percy above can already use this account.":
    "Ainda não há projetos. O Percy, acima, já pode usar esta conta.",
  "No projects yet. Add one to let its agents read this account.":
    "Ainda não há projetos. Adicione um para que os agentes dele leiam esta conta.",
  "Enable {service} for all active projects": "Ativar {service} para todos os projetos ativos",
  "Disable {service} for all projects": "Desativar {service} para todos os projetos",
  "{service} for {title}": "{service} para {title}",
  "Make {account} the default for {title}": "Tornar {account} padrão para {title}",
  "this account": "esta conta",
  "Percy is opened from its own entry, not as a project":
    "O Percy é aberto pela própria entrada, não como projeto",
  "Agents read. With Gmail drafts on they save reply drafts, and send one only when you choose Send for it on a reply card; they never change or delete anything. SpecWithCode talks Google from this machine, keeps the sign-in in a private file on this machine, and gives a project nothing until you turn it on below. Only Percy starts with access.":
    "Os agentes leem. Com os rascunhos do Gmail ativados, eles salvam rascunhos de resposta e só enviam um quando você escolhe Enviar em um card de resposta; nunca alteram nem excluem nada. O SpecWithCode fala com o Google a partir desta máquina, guarda o login em um arquivo privado nesta máquina e não dá nada a um projeto até você ativar abaixo. Só o Percy começa com acesso.",
  "Enable for all active projects": "Ativar para todos os projetos ativos",
  "Not now": "Agora não",
  "{span} · {onCount} of {length} active": "{span} · {onCount} de {length} ativos",
  "No active projects of your own here.": "Nenhum projeto ativo seu aqui.",
  automated: "automatizado",
  "Use your own OAuth client": "Usar seu próprio cliente OAuth",
  "Remove forgets every sign-in, your own OAuth client if you saved one, and every project's access on this machine.":
    "Remover apaga todos os logins, seu próprio cliente OAuth se você salvou um, e o acesso de todos os projetos nesta máquina.",
  "Move running threads…": "Mover threads em execução…",
  "Projects set differently": "Projetos configurados de outro jeito",
  "A removed project": "Um projeto removido",
  "Use default": "Usar padrão",
  "A removed machine": "Uma máquina removida",
  "More options": "Mais opções",
  "inactive chat archiving": "arquivamento de chats inativos",
  "After 30 days": "Depois de 30 dias",
  Never: "Nunca",
  "{input} days": "{input} dias",
  "Archive after days": "Arquivar depois de (dias)",
  "Machine sending work": "Máquina que envia trabalho",
  "Choose a machine": "Escolha uma máquina",
  "Most access for this work{select}": "Acesso máximo para este trabalho{select}",
  "Most access for incoming work": "Acesso máximo para trabalho recebido",
  "Setting up…": "Configurando…",
  "Allow {coordinatorLabel}": "Permitir {coordinatorLabel}",
  Allowed: "Permitido",
  Expiring: "Expirando",
  "Not allowed": "Não permitido",
  Revoked: "Revogado",
  Expired: "Expirado",
  "On {coordinatorLabel}: done": "Em {coordinatorLabel}: pronto",
  "{coordinatorLabel} can run work here · {access} · until {date}":
    "{coordinatorLabel} pode executar trabalho aqui · {access} · até {date}",
  "{coordinatorLabel} can run work here · {access}":
    "{coordinatorLabel} pode executar trabalho aqui · {access}",
  "Open the installed desktop app to set this up.":
    "Abra o app de desktop instalado para configurar isso.",
  "Connect to {coordinatorLabel} first.": "Conecte-se primeiro a {coordinatorLabel}.",
  "Manage access is needed on {hereLabel}.": "É preciso gerenciar o acesso em {hereLabel}.",
  "default browser viewport": "viewport padrão do navegador",
  "Fill panel": "Preencher o painel",
  Responsive: "Responsivo",
  "Default viewport width": "Largura padrão do viewport",
  "Default viewport height": "Altura padrão do viewport",
  Rotate: "Girar",
  "default browser zoom": "zoom padrão do navegador",
  "default browser appearance": "aparência padrão do navegador",
  "browser recording frame rate": "taxa de quadros da gravação do navegador",
  "{frameRate} fps": "{frameRate} fps",
  "{rate} fps": "{rate} fps",
  "Updating…": "Atualizando…",
  "Check versions": "Verificar versões",
  "simulator limit": "limite de simuladores",
  "auto-show floating preview": "mostrar a prévia flutuante automaticamente",
  "Add profile": "Adicionar perfil",
  "Blank profile": "Perfil em branco",
  "You’ve reached the profile limit": "Você atingiu o limite de perfis",
  "Import from": "Importar de",
  "Looking for browsers…": "Procurando navegadores…",
  "No supported browsers found": "Nenhum navegador compatível encontrado",
  "Connect to an environment to import cookies": "Conecte-se a um ambiente para importar cookies",
  "Stop using for agents": "Parar de usar para agentes",
  "Use for agents": "Usar para agentes",
  "Clear cookies and cache": "Limpar cookies e cache",
  "Remove profile and data": "Remover perfil e dados",
  "Update the server to share logins with agents":
    "Atualize o servidor para compartilhar logins com os agentes",
  "Connect to an environment to clear profile data":
    "Conecte-se a um ambiente para limpar os dados do perfil",
  "Remove “{name}”?": "Remover “{name}”?",
  "Its cookies and logins are deleted. Desktop tabs already open in this profile stay open until you close them; server browser tabs close now.":
    "Os cookies e logins dele serão excluídos. As abas do computador já abertas neste perfil continuam abertas até você fechá-las; as abas do navegador do servidor fecham agora.",
  "Connect to an environment to remove this profile and its data.":
    "Conecte-se a um ambiente para remover este perfil e os dados dele.",
  "Remove profile": "Remover perfil",
  "Clear “{name}”’s cookies and cache?": "Limpar os cookies e o cache de “{name}”?",
  "You are signed out of its sites. Server browser tabs open in this profile close now.":
    "Você sai dos sites dele. As abas do navegador do servidor abertas neste perfil fecham agora.",
  "Clear data": "Limpar dados",
  "Only available in the desktop app.": "Disponível só no app para computador.",
  "Search keybindings": "Pesquisar atalhos de teclado",
  "SpecWithCode does not recognize this condition yet. It can still be saved, but it may not match unless the runtime provides it.":
    "O SpecWithCode ainda não reconhece esta condição. Ela pode ser salva mesmo assim, mas pode não corresponder se o ambiente de execução não a fornecer.",
  "{description} The most recent matching binding wins when both conditions can apply.":
    "{description} O atalho correspondente mais recente vence quando as duas condições podem valer.",
  Condition: "Condição",
  Not: "Não",
  "Negate group": "Negar grupo",
  and: "e",
  or: "ou",
  Group: "Grupo",
  When: "Quando",
  Always: "Sempre",
  "When expression": "Expressão de condição",
  "Fix the expression above to continue editing visually.":
    "Corrija a expressão acima para continuar editando visualmente.",
  "Press shortcut": "Pressione o atalho",
  Unassigned: "Não atribuído",
  "Reset to default": "Restaurar padrão",
  "Cancel new keybinding": "Cancelar novo atalho",
  "Add keybinding": "Adicionar atalho",
  "Open keybindings.json": "Abrir keybindings.json",
  "This connection can view keybindings but cannot change them.":
    "Esta conexão pode ver os atalhos de teclado, mas não alterá-los.",
  "No keybindings match your search.": "Nenhum atalho corresponde à sua pesquisa.",
  "Automatically balance load": "Equilibrar a carga automaticamente",
  "New threads in shared projects start on the machine with the most free CPU and memory, weighted by each machine's preference.":
    "Novas threads em projetos compartilhados começam na máquina com mais CPU e memória livres, ponderado pela preferência de cada máquina.",
  "SpecWithCode will restart and start running a server on this computer again.":
    "O SpecWithCode vai reiniciar e voltar a executar um servidor neste computador.",
  "Restart and turn off": "Reiniciar e desligar",
  "Restart and turn on": "Reiniciar e ligar",
  "other machines": "outras máquinas",
  "No paired machines": "Nenhuma máquina pareada",
  "Couldn't read paired machines": "Não foi possível ler as máquinas pareadas",
  "Checking paired machines": "Verificando máquinas pareadas",
  "Machine targets": "Máquinas de destino",
  "Order tried": "Ordem de tentativa",
  "try first": "tentar primeiro",
  "unknown usage": "uso desconhecido",
  "different rules": "regras diferentes",
  "not paired": "não pareada",
  offline: "offline",
  "Ready to work on {environmentLabel}?": "Pronto para trabalhar em {environmentLabel}?",
  "Check readiness": "Verificar prontidão",
  "Coding-agent sign-ins are never copied between machines. Each one happens on {environmentLabel} itself.":
    "Os logins dos agentes de programação nunca são copiados entre máquinas. Cada um acontece no próprio {environmentLabel}.",
  "Sign in on {environmentLabel}": "Entrar em {environmentLabel}",
  "GitHub CLI: not installed": "GitHub CLI: não instalada",
  "GitHub CLI: not signed in": "GitHub CLI: sem login",
  "GitHub CLI: sign-in unknown": "GitHub CLI: login desconhecido",
  "Git uses the GitHub CLI's sign-in": "O Git usa o login da CLI do GitHub",
  "Git has its own credential helper for GitHub":
    "O Git tem o próprio auxiliar de credenciais para o GitHub",
  "Git has no credential helper for GitHub": "O Git não tem auxiliar de credenciais para o GitHub",
  "Git credential helper: unknown": "Auxiliar de credenciais do Git: desconhecido",
  "no origin": "sem origin",
  "Every tool the project's actions call is installed":
    "Todas as ferramentas que as ações do projeto chamam estão instaladas",
  "{length} folders": "{length} pastas",
  Archived: "Arquivado",
  "Search projects and threads": "Pesquisar projetos e threads",
  "Nothing matches “{value}”.": "Nada corresponde a “{value}”.",
  "No projects on {name} yet.": "Ainda não há projetos em {name}.",
  "Temporary workspaces": "Espaços de trabalho temporários",
  "Hide temporary workspaces": "Ocultar espaços de trabalho temporários",
  "Recent threads": "Threads recentes",
  "No threads on {name} yet.": "Ainda não há threads em {name}.",
  "Agents on {name}": "Agentes em {name}",
  "Opens setup on this machine. It does not start an agent.":
    "Abre a configuração nesta máquina. Não inicia um agente.",
  "Add a project": "Adicionar um projeto",
  Online: "Online",
  "Close terminal": "Fechar terminal",
  "This connection cannot control terminals on this machine.":
    "Esta conexão não pode controlar terminais nesta máquina.",
  Close: "Fechar",
  "Allow again": "Permitir de novo",
  "Allowed before work could be limited, so it may use every project and sign-in here until you change it.":
    "Permitido antes de o trabalho poder ser limitado, então pode usar todos os projetos e logins daqui até você mudar.",
  "Whose machine is it": "De quem é esta máquina",
  "Projects it may run work in": "Projetos em que pode executar trabalho",
  "Sign-ins its work may use": "Logins que o trabalho dela pode usar",
  "Could not read who can run work here. Refresh to retry.":
    "Não foi possível ler quem pode executar trabalho aqui. Atualize para tentar de novo.",
  "Checking who can run work here…": "Verificando quem pode executar trabalho aqui…",
  "Checking your machines…": "Verificando suas máquinas…",
  "No machines yet.": "Nenhuma máquina ainda.",
  "Advanced connection settings": "Configurações avançadas de conexão",
  "also on {value}": "também em {value}",
  "also on": "também em",
  "Same account on {value}": "Mesma conta em {value}",
  "Connecting…": "Conectando…",
  "rules {fingerprint}": "regras {fingerprint}",
  "No projects of your own here.": "Nenhum projeto seu aqui.",
  "Connect to see its projects.": "Conecte para ver os projetos dela.",
  Accounts: "Contas",
  "Connect to see its accounts.": "Conecte para ver as contas dela.",
  "No account reported.": "Nenhuma conta informada.",
  "allow workers": "permita workers",
  "Works once, until {expiresAt}. Paste it only into SpecWithCode on {machineLabel}, not into a chat.":
    "Funciona uma vez, até {expiresAt}. Cole apenas no SpecWithCode em {machineLabel}, não em um chat.",
  Updates: "Atualizações",
  "Service {currentVersion}": "Serviço {currentVersion}",
  "Machine unreachable. Saved update permission has not changed.":
    "Máquina inacessível. A permissão de atualização salva não mudou.",
  "Update status unavailable. Permission has not been changed.":
    "Status de atualização indisponível. A permissão não foi alterada.",
  "Reading update status…": "Lendo status de atualização…",
  "This machine does not have a managed service installation.":
    "Esta máquina não tem uma instalação de serviço gerenciada.",
  "Managed updates are unavailable on this installation.":
    "Atualizações gerenciadas não estão disponíveis nesta instalação.",
  "Managed by this machine's updater.": "Gerenciado pelo atualizador desta máquina.",
  "Automatic updates on {label}: {value}. Permission changes preserve this setting.":
    "Atualizações automáticas em {label}: {value}. Mudanças de permissão preservam esta configuração.",
  "Last result: {value}{value2}. Last check: {value3}.":
    "Último resultado: {value}{value2}. Última verificação: {value3}.",
  "Update permission is separate from connection and agent work access.":
    "A permissão de atualização é separada do acesso à conexão e ao trabalho dos agentes.",
  "Refresh status": "Atualizar status",
  Repair: "Reparar",
  "Revoke update permission": "Revogar permissão de atualização",
  "Grant update permission": "Conceder permissão de atualização",
  "Check for updates": "Verificar atualizações",
  " Use the installed app on this machine.": " Use o app instalado nesta máquina.",
  " Being connected does not grant update permission.":
    " Estar conectado não concede permissão de atualização.",
  "Checking for updates requires permission for this connection.":
    "Verificar atualizações requer permissão para esta conexão.",
  "This connection does not have maintenance access to check for updates.":
    "Esta conexão não tem acesso de manutenção para verificar atualizações.",
  "Check for updates finds releases; it does not download or install them.":
    "Verificar atualizações encontra versões; não as baixa nem instala.",
  "Update request was refused or failed. Refresh status and try again; changed permissions require fresh approval.":
    "O pedido de atualização foi recusado ou falhou. Atualize o status e tente de novo; permissões alteradas exigem nova aprovação.",
  "Talk to a project's coordinator from your phone, like a personal agent. Messages you send become work for the coordinator on this machine, and its answers, your routines' results and waiting approvals come back to the chat.":
    "Fale com o coordenador de um projeto pelo celular, como um agente pessoal. As mensagens que você envia viram trabalho para o coordenador nesta máquina, e as respostas dele, os resultados das suas rotinas e as aprovações pendentes voltam para o chat.",
  "This machine calls Telegram; nothing on it is opened to the internet. Only the one chat that sends the pairing code can reach the coordinator, and approvals still happen in SpecWithCode. Answers arrive while this machine is awake.":
    "Esta máquina chama o Telegram; nada nela fica aberto para a internet. Só o chat que envia o código de pareamento pode alcançar o coordenador, e as aprovações continuam acontecendo no SpecWithCode. As respostas chegam enquanto esta máquina está ativa.",
  "The SpecWithCode service this app is connected to (version {serverVersion}) is older than the Telegram channel. Update that service to use it.":
    "O serviço SpecWithCode ao qual o app está conectado (versão {serverVersion}) é mais antigo que o canal do Telegram. Atualize esse serviço para usá-lo.",
  "Bot token": "Token do bot",
  "Telegram bot token": "Token do bot do Telegram",
  "In Telegram, message @BotFather, send /newbot and paste the token it gives you. It stays on this machine.":
    "No Telegram, mande mensagem para @BotFather, envie /newbot e cole o token que ele der. Ele fica nesta máquina.",
  "That does not look like a bot token. It has digits, a colon, then letters.":
    "Isso não parece um token de bot. Ele tem dígitos, dois-pontos e depois letras.",
  "Project for the Telegram channel": "Projeto do canal do Telegram",
  "{value}Messages go to this project's coordinator. {value2}":
    "{value}As mensagens vão para o coordenador deste projeto. {value2}",
  "Off stops listening; the pairing is kept.": "Desligar para de escutar; o pareamento é mantido.",
  "Telegram channel on": "Canal do Telegram ligado",
  "Connect bot": "Conectar bot",
  "Unpair chat": "Desparear chat",
  "Paired with {span}{value}.": "Pareado com {span}{value}.",
  "your chat": "seu chat",
  "Open the bot in Telegram": "Abrir o bot no Telegram",
  "Pair your phone": "Parear seu celular",
  "Scan the code with your phone, or open {value} and send:":
    "Escaneie o código com o celular, ou abra {value} e envie:",
  "The code works once and expires in 30 minutes. This page updates when the chat pairs.":
    "O código funciona uma vez e expira em 30 minutos. Esta página atualiza quando o chat for pareado.",
  "The pairing code expired. Press Save to get a new one.":
    "O código de pareamento expirou. Pressione Salvar para obter um novo.",
  "No models configured for this lane. Workers keep their baseline model.":
    "Nenhum modelo configurado para esta faixa. Os workers mantêm o modelo base.",
  "everyday work": "trabalho do dia a dia",
  "Seed from favorites": "Preencher a partir dos favoritos",
  "hardest work": "trabalho mais difícil",
  "learned preferences": "preferências aprendidas",
  "No learned model preferences yet. Rules are learned when you give feedback in chat, or can be recorded by the coordinator.":
    "Nenhuma preferência de modelo aprendida ainda. As regras são aprendidas quando você dá feedback no chat, ou podem ser registradas pelo coordenador.",
  "Feedback: “{note}”": "Feedback: “{note}”",
  "Turn on": "Ligar",
  "Review and approve": "Revisar e aprovar",
  "Turn off": "Desligar",
  "Draws its own commands and panes only.": "Desenha apenas os próprios comandos e painéis.",
  "Stopped with an error: {runtimeError}": "Parou com um erro: {runtimeError}",
  "Mods add commands, panes and status to the workbench. Each runs in a sandbox with no network, files or credentials, and only after you approve its exact contents. Any edit pauses it until you approve again.":
    "Mods adicionam comandos, painéis e status à bancada. Cada um roda em uma sandbox sem rede, arquivos ou credenciais, e só depois que você aprova o conteúdo exato. Qualquer edição o pausa até você aprovar de novo.",
  "{value} {span}. Check a mod with {span2}.": "{value} {span}. Verifique um mod com {span2}.",
  "Folder on this host:": "Pasta neste host:",
  "The SpecWithCode service this app is connected to{value} is older than Mods, so it has no mods to show. Update that service to list, approve and run mods.":
    "O serviço SpecWithCode ao qual o app está conectado{value} é mais antigo que os Mods, então não há mods para mostrar. Atualize esse serviço para listar, aprovar e executar mods.",
  "No mods on this host yet.": "Nenhum mod neste host ainda.",
  "Approve {name}?": "Aprovar {name}?",
  "Read the files in {value}/{name} first. This approves exactly the contents with this fingerprint; the CLI's validate command prints the same one.":
    "Leia primeiro os arquivos em {value}/{name}. Isso aprova exatamente o conteúdo com esta impressão digital; o comando validate da CLI mostra a mesma.",
  "It asks for no permissions beyond drawing its own UI.":
    "Não pede nenhuma permissão além de desenhar a própria interface.",
  "A mod can never answer approvals, grant folders, choose accounts or start a turn.":
    "Um mod nunca pode responder aprovações, conceder pastas, escolher contas ou iniciar um turno.",
  Approve: "Aprovar",
  "Send test": "Enviar teste",
  "Connect notifications": "Conectar notificações",
  "Project source": "Código-fonte do projeto",
  "Search open-source licenses": "Pesquisar licenças de código aberto",
  "Search licenses": "Pesquisar licenças",
  "Open-source notices are unavailable": "Os avisos de código aberto não estão disponíveis",
  "No licenses match that search.": "Nenhuma licença corresponde à pesquisa.",
  "Loading open-source notices…": "Carregando avisos de código aberto…",
  "Replay panel animation preview": "Repetir prévia da animação do painel",
  "Turning on…": "Ligando…",
  "This phone": "Este celular",
  "Remove phone": "Remover celular",
  "Pair with a private QR code": "Parear com um QR code privado",
  "Computer address · no pairing code": "Endereço do computador · sem código de pareamento",
  "Copy computer address": "Copiar endereço do computador",
  "This window cannot create pairing codes. Reopen SpecWithCode with access to this computer.":
    "Esta janela não pode criar códigos de pareamento. Reabra o SpecWithCode com acesso a este computador.",
  "Ready to scan. The phone has not confirmed a connection yet.":
    "Pronto para escanear. O celular ainda não confirmou a conexão.",
  "This code expired. Generate a new code when your phone is ready.":
    "Este código expirou. Gere um novo quando o celular estiver pronto.",
  "The computer address changed. Generate a new code for this address.":
    "O endereço do computador mudou. Gere um novo código para este endereço.",
  "Set up Tailscale HTTPS": "Configurar Tailscale HTTPS",
  "Copy pairing link": "Copiar link de pareamento",
  "Generate pairing code": "Gerar código de pareamento",
  "Generate new code": "Gerar novo código",
  "This is the entire report. It contains versions, diagnostic counts, and failure categories. Conversation content, raw logs, files, credentials, paths, and identifiers are excluded.":
    "Este é o relatório completo. Ele contém versões, contagens de diagnóstico e categorias de falha. Conteúdo de conversas, logs brutos, arquivos, credenciais, caminhos e identificadores ficam de fora.",
  "Diagnostics report preview": "Prévia do relatório de diagnóstico",
  "I reviewed this report": "Revisei este relatório",
  "I reviewed this report and want to save a copy.":
    "Revisei este relatório e quero salvar uma cópia.",
  "Save report": "Salvar relatório",
  "The file is saved on your device. Share it with support only if you choose.":
    "O arquivo fica salvo no seu aparelho. Compartilhe com o suporte só se quiser.",
  "Data and privacy": "Dados e privacidade",
  "You control what you share.": "Você controla o que compartilha.",
  "Chat history, uploaded attachments, server settings, and diagnostic logs are stored on the environment you use. Provider logs and terminal output can contain conversation content or sensitive data.":
    "Histórico de chat, anexos enviados, configurações do servidor e logs de diagnóstico ficam armazenados no ambiente que você usa. Logs de provedores e saída do terminal podem conter conteúdo de conversas ou dados sensíveis.",
  "Drafts, preferences, and cached interface data can also remain on the device where you use the app, including with a remote environment. Drafts can contain prompts, attachment details, and selected terminal text.":
    "Rascunhos, preferências e dados de interface em cache também podem ficar no aparelho em que você usa o app, inclusive com um ambiente remoto. Rascunhos podem conter prompts, detalhes de anexos e texto selecionado do terminal.",
  "When you start an agent turn or use a connected service, the selected provider receives the context needed for that request under its own privacy policy.":
    "Quando você inicia um turno de agente ou usa um serviço conectado, o provedor escolhido recebe o contexto necessário para esse pedido, sob a própria política de privacidade.",
  "Send crash and error reports automatically":
    "Enviar relatórios de falhas e erros automaticamente",
  "On by default. Sends the app version, OS, architecture, failure category, provider and model when relevant, a sanitized error and stack with home paths removed, and a random install id. Never sends prompts, responses, files, tokens, or account or conversation ids. Setting STUDIO_CRASH_REPORTS=false on the server also turns it off.":
    "Ativado por padrão. Envia a versão do app, o sistema, a arquitetura, a categoria da falha, o provedor e o modelo quando relevante, um erro e uma pilha limpos sem caminhos pessoais e um id de instalação aleatório. Nunca envia prompts, respostas, arquivos, tokens nem ids de conta ou conversa. STUDIO_CRASH_REPORTS=false no servidor também desativa.",
  "Turned off by STUDIO_CRASH_REPORTS or team rules on this server.":
    "Desativado por STUDIO_CRASH_REPORTS ou regras da equipe neste servidor.",
  "Update this server to change crash report settings.":
    "Atualize este servidor para alterar as configurações de relatórios de falhas.",
  "Product usage collection": "Coleta de uso do produto",
  "Collection is off by default. If enabled by the server operator, usage events include provider and model choices, turn results, durations, and token totals. They exclude prompts, responses, and file contents.":
    "A coleta vem desligada por padrão. Se o operador do servidor ativar, os eventos de uso incluem escolhas de provedor e modelo, resultados de turnos, durações e totais de tokens. Eles excluem prompts, respostas e conteúdo de arquivos.",
  "Local diagnostic collection helps troubleshoot problems. External trace, metric, and log export is separate from product usage collection and can be configured by the server operator.":
    "A coleta local de diagnóstico ajuda a resolver problemas. A exportação externa de traces, métricas e logs é separada da coleta de uso do produto e pode ser configurada pelo operador do servidor.",
  "Connect an environment to inspect its diagnostic export settings.":
    "Conecte um ambiente para inspecionar as configurações de exportação de diagnóstico dele.",
  "Technical details": "Detalhes técnicos",
  "There is no built-in analytics destination. Enabling collection requires STUDIO_TELEMETRY_ENABLED=true and a PostHog host and key on the server. To disable it, set STUDIO_TELEMETRY_ENABLED=false and restart the server. External OpenTelemetry export is configured separately. These indicators show startup settings, not confirmed delivery.":
    "Não há destino de análise integrado. Ativar a coleta exige STUDIO_TELEMETRY_ENABLED=true e um host e uma chave do PostHog no servidor. Para desativar, defina STUDIO_TELEMETRY_ENABLED=false e reinicie o servidor. A exportação externa do OpenTelemetry é configurada à parte. Estes indicadores mostram as configurações de inicialização, não entrega confirmada.",
  "Create a report from the selected environment, review every field, then save it if you want to share it. Creating a report does not upload it.":
    "Crie um relatório a partir do ambiente selecionado, revise cada campo e depois salve se quiser compartilhar. Criar um relatório não o envia.",
  "Preparing report…": "Preparando relatório…",
  "Preview diagnostic report": "Prévia do relatório de diagnóstico",
  "Could not prepare the report. Reconnect the environment and try again.":
    "Não foi possível preparar o relatório. Reconecte o ambiente e tente de novo.",
  "Send SIGINT": "Enviar SIGINT",
  "Send SIGKILL": "Enviar SIGKILL",
  "No actions configured.": "Nenhuma ação configurada.",
  setup: "configuração",
  "preview · desktop only": "prévia · só desktop",
  "Import scripts": "Importar scripts",
  "Import from studio.json": "Importar de studio.json",
  "Add actions declared by this checkout without editing them first.":
    "Adicionar as ações declaradas por este checkout sem editá-las antes.",
  "Add action": "Adicionar ação",
  "default model": "modelo padrão",
  "Open Projects": "Abrir Projetos",
  "Open project settings": "Abrir configurações do projeto",
  "new worktrees start from origin": "novos worktrees partem de origin",
  "Start new worktrees from origin by default":
    "Iniciar novos worktrees a partir de origin por padrão",
  "default permissions": "permissões padrão",
  "Default permissions": "Permissões padrão",
  "worktree submodules": "submódulos dos worktrees",
  "Worktree submodules": "Submódulos dos worktrees",
  "startup upstream refresh": "atualização do upstream na inicialização",
  "Reset startup upstream refresh to off":
    "Voltar a atualização do upstream na inicialização para desligada",
  "agent credit removal": "remoção do crédito dos agentes",
  "Keep agent credits": "Manter crédito dos agentes",
  "default merge method": "método de merge padrão",
  "Reset to last selected": "Voltar ao último selecionado",
  "Default pull request merge method": "Método de merge padrão de pull requests",
  "Last selected": "Último selecionado",
  "default browser access": "acesso padrão ao navegador",
  "default computer access": "acesso padrão ao computador",
  "browser profile": "perfil do navegador",
  "Isolated, no logins": "Isolado, sem logins",
  "Choose project icon": "Escolher ícone do projeto",
  "Default ({defaultText})": "Padrão ({defaultText})",
  "Monogram letters": "Letras do monograma",
  "Search icons": "Pesquisar ícones",
  "Search or paste an emoji": "Pesquise ou cole um emoji",
  Icons: "Ícones",
  "No icons found.": "Nenhum ícone encontrado.",
  Emoji: "Emoji",
  "No emoji found. Paste any emoji to use it.":
    "Nenhum emoji encontrado. Cole qualquer emoji para usá-lo.",
  "Icon color": "Cor do ícone",
  "Icon type": "Tipo de ícone",
  "Image…": "Imagem…",
  "Reset icon and color": "Redefinir ícone e cor",
  "Use app setting": "Usar configuração do app",
  "Keep it to {MAX_PROJECT_SECRET_FILES} entries.":
    "Mantenha até {MAX_PROJECT_SECRET_FILES} entradas.",
  "Save secret files": "Salvar arquivos secretos",
  "Add a project from the sidebar to configure it here.":
    "Adicione um projeto pela barra lateral para configurá-lo aqui.",
  "This project is no longer available.": "Este projeto não está mais disponível.",
  "Shared settings require permission to change every checkout in this group.":
    "Configurações compartilhadas exigem permissão para alterar todos os checkouts deste grupo.",
  "This connection cannot change this project.": "Esta conexão não pode alterar este projeto.",
  "Change the project icon": "Alterar o ícone do projeto",
  "Change icon": "Alterar ícone",
  "Open skills": "Abrir skills",
  "Remove checkout": "Remover checkout",
  "Remove all entries": "Remover todas as entradas",
  "Remove project": "Remover projeto",
  Dismiss: "Dispensar",
  Apply: "Aplicar",
  "Install {span} {span2} on other machines.": "Instalar {span} {span2} em outras máquinas.",
  "Reading the fleet…": "Lendo a frota…",
  "No other machines are in this machine's fleet.":
    "Nenhuma outra máquina está na frota desta máquina.",
  unreachable: "inacessível",
  "project not there": "projeto não está lá",
  "Install for": "Instalar para",
  "{radio} This project": "{radio} Este projeto",
  "{radio} User": "{radio} Usuário",
  Results: "Resultados",
  failed: "falhou",
  "Needs permission to maintain machines.": "Precisa de permissão para manter máquinas.",
  "Bump, publish and submit a new version in Skill Studio.":
    "Incremente, publique e envie uma nova versão no Skill Studio.",
  "Release in Skill Studio": "Lançar no Skill Studio",
  "Push to machines…": "Enviar para máquinas…",
  "Open source": "Abrir código-fonte",
  "Open on verified-skill.com": "Abrir em verified-skill.com",
  "Change version…": "Alterar versão…",
  "Remove…": "Remover…",
  "Copy path": "Copiar caminho",
  "Local skill. No registry versions.": "Skill local. Sem versões no registro.",
  "pinned {value}": "fixada {value}",
  "Versions could not be read: {error}": "Não foi possível ler as versões: {error}",
  "No versions": "Sem versões",
  installed: "instalada",
  Install: "Instalar",
  Unpin: "Desafixar",
  Pin: "Fixar",
  "Update to {latest}": "Atualizar para {latest}",
  "Choose a project to see which skills each agent loads in its folder.":
    "Escolha um projeto para ver quais skills cada agente carrega na pasta dele.",
  "lock says {lock}": "o lock diz {lock}",
  pinned: "fixada",
  "agent only": "só agente",
  "Also listed as {value}.": "Também listada como {value}.",
  Problems: "Problemas",
  "Discovered by": "Detectada por",
  "No agent reports this skill in this folder.": "Nenhum agente informa esta skill nesta pasta.",
  "Declared dependencies present": "Dependências declaradas presentes",
  "Cannot run here": "Não pode ser executado aqui",
  "Readiness unknown": "Prontidão desconhecida",
  "Identity not reported": "Identidade não informada",
  Folder: "Pasta",
  "Native thread": "Thread nativa",
  "No live session selected": "Nenhuma sessão ativa selecionada",
  Thread: "Thread",
  "Capability evidence stages": "Etapas de evidência de capacidades",
  Discovered: "Detectado",
  "Registered in session": "Registrado na sessão",
  "Last safe check": "Última verificação segura",
  "Workflow dependencies": "Dependências do fluxo de trabalho",
  "{label} workflow capabilities": "Capacidades de fluxo de trabalho de {label}",
  "{label} dependency checks": "Verificações de dependências de {label}",
  "Discovery does not prove instructions loaded or service access. Checks apply only to the machine, provider, folder and session shown.":
    "Detectar não prova que as instruções foram carregadas nem que há acesso ao serviço. As verificações valem só para a máquina, o provedor, a pasta e a sessão mostrados.",
  "Readiness unknown. This machine has not supplied dependency evidence; refresh or update its server.":
    "Prontidão desconhecida. Esta máquina não enviou evidências de dependências; atualize a visualização ou o servidor dela.",
  "Tools from another machine or account do not satisfy these checks. Configure missing dependencies on this machine; sign-in and access remain under your control.":
    "Ferramentas de outra máquina ou conta não atendem a estas verificações. Configure as dependências que faltam nesta máquina; login e acesso continuam sob seu controle.",
  "plugin ": "plugin ",
  "as {name}": "como {name}",
  off: "desligada",
  "{copies} separate copies on disk{value}": "{copies} cópias separadas no disco{value}",
  "Agents: {value}. Lockfiles: {value2}. {value3}":
    "Agentes: {value}. Lockfiles: {value2}. {value3}",
  "Every skill each agent discovers for you on this machine, in every project. Turning one off changes only that agent's own settings, so other agents keep it and nothing is deleted. Pick a project to see its project skills too. Click a skill for details.":
    "Todas as skills que cada agente detecta para você nesta máquina, em todos os projetos. Desligar uma muda só as configurações daquele agente, então os outros agentes a mantêm e nada é apagado. Escolha um projeto para ver também as skills dele. Clique em uma skill para ver detalhes.",
  "Which skills each agent discovers in {span}, and whether each still matches the version vskill installed. Filter by agent or by level: project skills live in this folder, user skills apply to every project. Click a skill for details.":
    "Quais skills cada agente detecta em {span}, e se cada uma ainda corresponde à versão instalada pelo vskill. Filtre por agente ou por nível: skills de projeto ficam nesta pasta, skills de usuário valem para todos os projetos. Clique em uma skill para ver detalhes.",
  "· showing {length}": "· mostrando {length}",
  "Search skills": "Pesquisar skills",
  "Search skills, agents, sources": "Pesquisar skills, agentes, fontes",
  "{switch}Only problems{value}": "{switch}Só problemas{value}",
  "Only problems": "Só problemas",
  Agent: "Agente",
  Tier: "Nível",
  "Scanning skill folders and lockfiles…": "Varrendo pastas de skills e lockfiles…",
  "The last rescan failed ({error}); showing the previous result.":
    "A última varredura falhou ({error}); mostrando o resultado anterior.",
  "Project skills": "Skills do projeto",
  Skill: "Skill",
  Scope: "Escopo",
  "Nothing needs attention.": "Nada precisa de atenção.",
  "No skills match these filters.": "Nenhuma skill corresponde a estes filtros.",
  "Choose a project to manage its name, icon, checkouts and actions.":
    "Escolha um projeto para gerenciar nome, ícone, checkouts e ações.",
  "Accent color hue": "Matiz da cor de destaque",
  "Custom hex accent color": "Cor de destaque hexadecimal personalizada",
  "Change accent color": "Alterar cor de destaque",
  "Clear color": "Limpar cor",
  "Provider sign-in terminal": "Terminal de login do provedor",
  "Signed in as {redactedSensitiveText}": "Conectado como {redactedSensitiveText}",
  "Signed in as {value}": "Conectado como {value}",
  "Sign-in method": "Método de login",
  "Provider default": "Padrão do provedor",
  "Open browser": "Abrir navegador",
  "Copy sign-in link": "Copiar link de login",
  "Open docs": "Abrir documentação",
  "Cancel sign-in": "Cancelar login",
  "Retry sign-in": "Tentar login de novo",
  "Sign out": "Sair",
  "Sign in to {value} on {environmentLabel}": "Entrar em {value} em {environmentLabel}",
  "Open the sign-in page on this device, enter this code, and approve access for the account you want to use on {environmentLabel}.":
    "Abra a página de login neste aparelho, digite este código e aprove o acesso para a conta que você quer usar em {environmentLabel}.",
  "If the provider asks for confirmation, use the sign-in terminal below.":
    "Se o provedor pedir confirmação, use o terminal de login abaixo.",
  "Loading sign-in terminal…": "Carregando terminal de login…",
  "If the final localhost page does not load, paste its full URL here.{input}":
    "Se a página localhost final não carregar, cole a URL completa dela aqui.{input}",
  "Sensitive, stored separately": "Sensível, armazenado à parte",
  "Plain text": "Texto simples",
  "Sensitive values are stored separately and never returned to the app.":
    "Valores sensíveis são armazenados à parte e nunca devolvidos ao app.",
  Updating: "Atualizando",
  "Update now": "Atualizar agora",
  "{span}or, update manually using{span2}": "{span}ou atualize manualmente com{span2}",
  "Copy update command": "Copiar comando de atualização",
  "Turned on automatically because its CLI is signed in.{button}":
    "Ligado automaticamente porque a CLI está conectada.{button}",
  "This instance uses {code}, which is not available in this build. Its configuration is preserved.":
    "Esta instância usa {code}, que não está disponível nesta build. A configuração dela é preservada.",
  "Continue authentication": "Continuar autenticação",
  "Instance label": "Rótulo da instância",
  "usage limit rule": "regra de limite de uso",
  "only these models": "só estes modelos",
  "excluded models": "modelos excluídos",
  "switch threshold": "limite de troca",
  "reset wait": "espera pelo reset",
  "subscription change approval": "aprovação de troca de assinatura",
  "Continue on a new subscription automatically":
    "Continuar em uma nova assinatura automaticamente",
  "banked reset use": "uso de resets guardados",
  "Keep banked resets for manual use": "Guardar resets para uso manual",
  "credit spending": "gasto de créditos",
  "Stop spending credits automatically": "Parar de gastar créditos automaticamente",
  "API credit use": "uso de créditos de API",
  "Stop using API credits automatically": "Parar de usar créditos de API automaticamente",
  "Use machine settings": "Usar configurações da máquina",
  "Reset to built-in": "Voltar ao padrão embutido",
  custom: "personalizado",
  "Add argument": "Adicionar argumento",
  "No connected devices": "Nenhum aparelho conectado",
  "Loading devices": "Carregando aparelhos",
  "Connect an execution environment before configuring providers.":
    "Conecte um ambiente de execução antes de configurar provedores.",
  "Reading connected execution environments.": "Lendo ambientes de execução conectados.",
  "Refresh provider status": "Atualizar status dos provedores",
  "Refreshing providers": "Atualizando provedores",
  "Configure agents on {environmentLabel}. Add Copilot, Grok Build, Gemini or another agent, complete setup, then choose its models in chat.":
    "Configure agentes em {environmentLabel}. Adicione Copilot, Grok Build, Gemini ou outro agente, conclua a configuração e escolha os modelos no chat.",
  "This provider instance is no longer available on this device.":
    "Esta instância de provedor não está mais disponível neste aparelho.",
  "No providers configured.": "Nenhum provedor configurado.",
  "This interval is configured here, then the shared Background activity policy decides whether provider probes may run when the timer fires. Custom intervals appear as Advanced in General settings.":
    "Este intervalo é configurado aqui, e depois a política compartilhada de atividade em segundo plano decide se as verificações dos provedores podem rodar quando o timer dispara. Intervalos personalizados aparecem como Avançado nas configurações Gerais.",
  "provider health check interval": "intervalo de verificação de saúde dos provedores",
  "Decrease provider health check interval":
    "Diminuir intervalo de verificação de saúde dos provedores",
  "Provider health check interval in seconds":
    "Intervalo de verificação de saúde dos provedores em segundos",
  "Increase provider health check interval":
    "Aumentar intervalo de verificação de saúde dos provedores",
  seconds: "segundos",
  "Antigravity setup": "Configuração do Antigravity",
  "Enable Antigravity": "Ativar Antigravity",
  "Uses the custom binary path below. Installation keeps that path.":
    "Usa o caminho de binário personalizado abaixo. A instalação mantém esse caminho.",
  "Automatic installation unavailable. Set a binary path or use another environment.":
    "Instalação automática indisponível. Defina um caminho de binário ou use outro ambiente.",
  "Antigravity download": "Download do Antigravity",
  "Cancel installation": "Cancelar instalação",
  "Update Antigravity": "Atualizar Antigravity",
  "Reinstall Antigravity": "Reinstalar Antigravity",
  "Retry installation": "Tentar instalação de novo",
  "Install managed runtime": "Instalar runtime gerenciado",
  "Install Antigravity": "Instalar Antigravity",
  "Remove downloaded runtime": "Remover runtime baixado",
  "Retry setup status": "Tentar status da configuração de novo",
  "Skip for now": "Pular por enquanto",
  "One step needs the administrator password": "Um passo precisa da senha de administrador",
  "SpecWithCode never asks for it. In a terminal on {environmentLabel}, read the script, run this line, then press Retry.":
    "O SpecWithCode nunca pede essa senha. Em um terminal em {environmentLabel}, leia o script, execute esta linha e depois pressione Tentar de novo.",
  "Your steps": "Seus passos",
  "Provisioning never signs in, copies sign-ins, allows workers or turns on billing.":
    "O provisionamento nunca faz login, copia logins, permite workers nem ativa cobrança.",
  "Log: {logPath}": "Log: {logPath}",
  "Provision {environmentLabel}": "Provisionar {environmentLabel}",
  "Installs the tools workers need, at the versions this release pins, on {environmentLabel} itself. It never restarts the SpecWithCode server there, signs in, allows workers or turns on billing.":
    "Instala as ferramentas de que os workers precisam, nas versões fixadas por esta versão, no próprio {environmentLabel}. Nunca reinicia o servidor SpecWithCode lá, faz login, permite workers ou ativa cobrança.",
  "Checking {environmentLabel}…": "Verificando {environmentLabel}…",
  "Check and finish": "Verificar e concluir",
  "Provisioning…": "Provisionando…",
  "Run again": "Executar de novo",
  "Needs permission to maintain that machine": "Precisa de permissão para manter essa máquina",
  Provision: "Provisionar",
  "provider order": "ordem dos provedores",
  "Providers for the recommended model": "Provedores do modelo recomendado",
  "Rename machine": "Renomear máquina",
  "Runs on, thread rows, the sidebar and your other devices show this name.":
    "Executar em, as linhas de thread, a barra lateral e seus outros dispositivos mostram este nome.",
  "Short name": "Nome curto",
  "Computer name: {hostLabel}, unchanged.": "Nome do computador: {hostLabel}, sem alteração.",
  "Call it {name}": "Chamar de {name}",
  "An old record of this computer, which can't connect, is still called {name}. Remove it so only this machine has the name.":
    "Um registro antigo deste computador, que não consegue se conectar, ainda se chama {name}. Remova-o para que só esta máquina tenha o nome.",
  "Another record of this computer is already called {name}. If it is an old copy, remove it under Other machines.":
    "Outro registro deste computador já se chama {name}. Se for uma cópia antiga, remova-o em Outras máquinas.",
  "{host} is already called {name}. Two machines with one name are hard to tell apart.":
    "{host} já se chama {name}. Duas máquinas com o mesmo nome são difíceis de distinguir.",
  "{host}, which can't connect now, is already called {name}. If it is gone, remove it under Other machines.":
    "{host}, que não consegue se conectar agora, já se chama {name}. Se ela não existe mais, remova-a em Outras máquinas.",
  "Use the computer name": "Usar o nome do computador",
  "Chip letters": "Letras do chip",
  "Narrow chip": "Chip estreito",
  "Customize chip letters, color and icon": "Personalizar letras do chip, cor e ícone",
  "2 or 3 characters for a chip too narrow for the name. Empty follows the name.":
    "2 ou 3 caracteres para um chip estreito demais para o nome. Vazio segue o nome.",
  "Old record": "Registro antigo",
  "Old record: this machine joined again as a new one":
    "Registro antigo: esta máquina entrou de novo como uma nova",
  "Remove old record": "Remover registro antigo",
  "Could not remove the old record": "Não foi possível remover o registro antigo",
  "Remove the old record of {name} ({host}) from this device?\nThis machine joined again as a new one and keeps working; only the dead record and its cached threads here go.":
    "Remover deste dispositivo o registro antigo de {name} ({host})?\nA máquina entrou de novo como uma nova e continua funcionando; só o registro morto e as conversas em cache aqui saem.",
  "Use 2 or 3 characters.": "Use 2 ou 3 caracteres.",
  "{name} wears {color}": "{name} usa {color}",
  "Change the color of {name}, now {color}": "Mudar a cor de {name}, agora {color}",
  "Change color": "Mudar cor",
  "Color of {name}": "Cor de {name}",
  "{color}, also on {names}": "{color}, também em {names}",
  "Letters under a color name the machines that wear it.":
    "As letras sob uma cor indicam as máquinas que a usam.",
  Violet: "Violeta",
  Teal: "Verde-azulado",
  Amber: "Âmbar",
  Rose: "Rosa",
  Blue: "Azul",
  Green: "Verde",
  Orange: "Laranja",
  Slate: "Ardósia",
  "Computer name {hostLabel}": "Nome do computador {hostLabel}",
  "Use {defaultName}": "Usar {defaultName}",
  "Waiting for sample": "Aguardando amostra",
  "Updated {span}{value}": "Atualizado {span}{value}",
  process: "processo",
  processes: "processos",
  Read: "Leitura",
  Write: "Escrita",
  "Available when this page runs inside the desktop app.":
    "Disponível quando esta página roda dentro do app para desktop.",
  "Resource history period": "Período do histórico de recursos",
  "{span} CPU average": "{span} média de CPU",
  "{span} I/O reads": "{span} leituras de E/S",
  "{span} I/O writes": "{span} escritas de E/S",
  "CPU avg {value}%": "CPU média {value}%",
  "CPU peak {value}%": "CPU pico {value}%",
  "Read {value}": "Leitura {value}",
  "Write {value}": "Escrita {value}",
  Category: "Categoria",
  "Read Total": "Leitura total",
  "Write Total": "Escrita total",
  "Waiting for the native process monitor.": "Aguardando o monitor de processos nativo.",
  "Peak CPU": "Pico de CPU",
  "Peak Mem": "Pico de mem.",
  "No retained process samples in this window.": "Nenhuma amostra de processo retida nesta janela.",
  Component: "Componente",
  Operation: "Operação",
  "Logical Read": "Leitura lógica",
  "Logical Write": "Escrita lógica",
  Count: "Contagem",
  "No instrumented application I/O has been recorded yet.":
    "Nenhuma E/S instrumentada do aplicativo foi registrada ainda.",
  Native: "Nativo",
  "Refresh resource telemetry": "Atualizar telemetria de recursos",
  "Refresh telemetry snapshot": "Atualizar snapshot de telemetria",
  "SpecWithCode system footprint": "Footprint de sistema do SpecWithCode",
  "Live native counters for the server, providers, terminals, desktop processes, and the monitor itself.":
    "Contadores nativos ao vivo do servidor, provedores, terminais, processos do desktop e do próprio monitor.",
  "{span}Sampling every {value}": "{span}Amostrando a cada {value}",
  "Current CPU": "CPU atual",
  "Resident memory": "Memória residente",
  "Process count": "Número de processos",
  "Read throughput": "Taxa de leitura",
  "Write throughput": "Taxa de escrita",
  "CPU speed limit": "Limite de velocidade da CPU",
  "Backend + agents": "Backend + agentes",
  Desktop: "Desktop",
  "Monitor overhead": "Sobrecarga do monitor",
  "Retry monitor": "Tentar monitor de novo",
  "{span}Host state": "{span}Estado do host",
  "Power source": "Fonte de energia",
  "Low power mode": "Modo de pouca energia",
  Thermal: "Temperatura",
  "Desktop host signals not connected": "Sinais do host desktop não conectados",
  "Power, idle, lock, and thermal state are supplied by the desktop host. Process telemetry remains fully active in this browser session.":
    "Energia, ociosidade, bloqueio e estado térmico são informados pelo host desktop. A telemetria de processos continua totalmente ativa nesta sessão do navegador.",
  "{span}Collection health": "{span}Saúde da coleta",
  "Native process monitor": "Monitor de processos nativo",
  "Electron main process": "Processo principal do Electron",
  "Collection time": "Tempo de coleta",
  "Process scan": "Varredura de processos",
  Inaccessible: "Inacessível",
  Sidecar: "Sidecar",
  Restarts: "Reinícios",
  "Waiting for collector health.": "Aguardando a saúde do coletor.",
  "Identity: {span}": "Identidade: {span}",
  "PID + start time": "PID + hora de início",
  "Logical bytes by operation": "Bytes lógicos por operação",
  "Native counters identify which process is reading or writing. These application-level counters identify known SpecWithCode operations so process spikes can be correlated with specific persistence and logging paths.":
    "Os contadores nativos identificam qual processo está lendo ou escrevendo. Estes contadores no nível do aplicativo identificam operações conhecidas do SpecWithCode, para que picos de processos possam ser ligados a caminhos específicos de persistência e log.",
  "Delete finished ({length})": "Excluir concluídas ({length})",
  "Search routines": "Pesquisar rotinas",
  Provider: "Provedor",
  State: "Estado",
  "Group by {value}": "Agrupar por {value}",
  "paused and finished": "pausadas e concluídas",
  Run: "Executar",
  Pause: "Pausar",
  Resume: "Retomar",
  Deliveries: "Entregas",
  "Deliveries · {title}": "Entregas · {title}",
  "Recent requests to this routine's webhook URL.":
    "Requisições recentes para a URL do webhook desta rotina.",
  "Loading delivery…": "Carregando entrega…",
  "Signature verified": "Assinatura verificada",
  "No run was started for this request.": "Nenhuma execução foi iniciada para esta requisição.",
  "Empty placeholders: {value}": "Placeholders vazios: {value}",
  "Body (truncated)": "Corpo (truncado)",
  Body: "Corpo",
  "Loading deliveries…": "Carregando entregas…",
  "No requests yet.": "Nenhuma requisição ainda.",
  "{length} empty placeholder": "{length} placeholder vazio",
  "New routine": "Nova rotina",
  "No environments available": "Nenhum ambiente disponível",
  "Connect an environment to manage routines.": "Conecte um ambiente para gerenciar rotinas.",
  "The URL appears after you save.": "A URL aparece depois que você salvar.",
  "Webhook URL": "URL do webhook",
  "Held for up to 24 hours while this environment is offline. ":
    "Guardadas por até 24 horas enquanto este ambiente está offline. ",
  "Forwarded live. Requests fail while this environment is offline. ":
    "Encaminhadas ao vivo. As requisições falham enquanto este ambiente está offline. ",
  "Change in Connections": "Alterar em Conexões",
  "Edit routine": "Editar rotina",
  "Run a prompt automatically — on an interval, at a fixed time, or when a webhook is called.":
    "Execute um prompt automaticamente: em um intervalo, em um horário fixo ou quando um webhook for chamado.",
  "Reconnect this environment before saving.": "Reconecte este ambiente antes de salvar.",
  "Runs on": "Executa em",
  "Unavailable environment": "Ambiente indisponível",
  "This routine no longer exists.": "Esta rotina não existe mais.",
  "e.g. Check for Sentry issues": "ex.: Verificar issues do Sentry",
  "Select a project": "Selecione um projeto",
  "Create a new worktree": "Criar um novo worktree",
  "Use the project checkout": "Usar o checkout do projeto",
  "Use a specific checkout": "Usar um checkout específico",
  "Runs in its own thread, which keeps this routine's history apart from the coordinator.":
    "Executa na própria thread, o que mantém o histórico desta rotina separado do coordenador.",
  "Runs in a thread of its own, named after the routine: the first run starts it in this workspace and later runs continue it.":
    "Executa em uma thread própria, com o nome da rotina: a primeira execução a cria neste workspace e as próximas a continuam.",
  "Continues the worker thread it was set up from.":
    "Continua a thread do worker a partir da qual foi configurada.",
  "Base branch": "Branch base",
  "Checkout path": "Caminho do checkout",
  Prompt: "Prompt",
  "What should the agent do each time this runs?": "O que o agente deve fazer a cada execução?",
  "Use a specific model": "Usar um modelo específico",
  "Every run uses this model.": "Toda execução usa este modelo.",
  "The routine's thread starts on this model, then each run uses what its next turn would, switching to a provider with room when one runs out.":
    "A thread da rotina começa neste modelo, e depois cada execução usa o que o próximo turno usaria, trocando para um provedor com folga quando um se esgota.",
  "This routine uses a legacy interval below one minute. Saving updates it to at least one minute.":
    "Esta rotina usa um intervalo antigo de menos de um minuto. Salvar o atualiza para pelo menos um minuto.",
  Schedule: "Agendamento",
  "Schedule type": "Tipo de agendamento",
  Once: "Uma vez",
  "At a time": "Em um horário",
  "Every interval": "A cada intervalo",
  "On webhook": "Por webhook",
  "When I ask": "Quando eu pedir",
  Monthly: "Mensal",
  "Skip requests older than": "Ignorar requisições mais antigas que",
  "minutes, optional": "minutos, opcional",
  "Run every request": "Executar toda requisição",
  "Require signature": "Exigir assinatura",
  "Reject requests without a valid HMAC-SHA256 signature of the body.":
    "Rejeitar requisições sem uma assinatura HMAC-SHA256 válida do corpo.",
  Header: "Cabeçalho",
  Prefix: "Prefixo",
  Encoding: "Codificação",
  hex: "hex",
  Secret: "Segredo",
  Unchanged: "Inalterado",
  "Shared secret": "Segredo compartilhado",
  "Runs only when you press Run now, or an agent runs it for you.":
    "Só executa quando você pressiona Executar agora, ou quando um agente a executa por você.",
  "Run once at": "Executar uma vez em",
  "then it turns off": "depois ela desliga",
  Day: "Dia",
  at: "às",
  "Run at": "Executar às",
  on: "em",
  "Days to run": "Dias de execução",
  "Run every": "Executar a cada",
  minutes: "minutos",
  Enabled: "Ativada",
  "Paused routines stay saved but do not run.":
    "Rotinas pausadas continuam salvas, mas não executam.",
  "Save routine": "Salvar rotina",
  "Create routine": "Criar rotina",
  "Overridden by": "Substituído por",
  "Terminal font preview": "Prévia da fonte do terminal",
  "What's new": "Novidades",
  Nightly: "Nightly",
  Latest: "Latest",
  "Background Activity": "Atividade em segundo plano",
  "Tune the shared power policy and the background intervals that feed it.":
    "Ajuste a política de energia compartilhada e os intervalos em segundo plano que a alimentam.",
  "Shared policy": "Política compartilhada",
  "Controls whether background work may run after a subscribed interval fires.":
    "Controla se o trabalho em segundo plano pode rodar depois que um intervalo assinado dispara.",
  "Shared background policy": "Política compartilhada de segundo plano",
  "Refresh remote branch status in the background.":
    "Atualizar o status das branches remotas em segundo plano.",
  "Decrease Git fetch interval": "Diminuir intervalo do Git fetch",
  "Git fetch interval in seconds": "Intervalo do Git fetch em segundos",
  "Increase Git fetch interval": "Aumentar intervalo do Git fetch",
  "Provider health interval": "Intervalo de saúde dos provedores",
  "Refresh provider availability, versions, auth state, and model metadata.":
    "Atualizar disponibilidade, versões, estado de autenticação e metadados de modelos dos provedores.",
  "Decrease provider health interval": "Diminuir intervalo de saúde dos provedores",
  "Provider health interval in seconds": "Intervalo de saúde dos provedores em segundos",
  "Increase provider health interval": "Aumentar intervalo de saúde dos provedores",
  "Host power monitor": "Monitor de energia do host",
  "Poll host power state while clients are active.":
    "Consultar o estado de energia do host enquanto houver clientes ativos.",
  "Decrease active host power interval": "Diminuir intervalo de energia com atividade",
  "Active host power interval in seconds": "Intervalo de energia com atividade em segundos",
  "Increase active host power interval": "Aumentar intervalo de energia com atividade",
  "Idle host monitor": "Monitor do host ocioso",
  "Poll host power state when no foreground client is active.":
    "Consultar o estado de energia do host quando nenhum cliente em primeiro plano estiver ativo.",
  "Decrease idle host power interval": "Diminuir intervalo de energia ocioso",
  "Idle host power interval in seconds": "Intervalo de energia ocioso em segundos",
  "Increase idle host power interval": "Aumentar intervalo de energia ocioso",
  "Reset all": "Redefinir tudo",
  contrast: "contraste",
  "glass opacity": "opacidade do vidro",
  "environment identification": "identificação do ambiente",
  "diff colors": "cores do diff",
  "Blue & orange": "Azul e laranja",
  "Red & green": "Vermelho e verde",
  "Red & green (default)": "Vermelho e verde (padrão)",
  "composer context": "contexto do editor",
  "Keep composer context visible in active threads":
    "Manter o contexto do editor visível em threads ativas",
  "chat width": "largura do chat",
  "Comfortable (default)": "Confortável (padrão)",
  Wide: "Larga",
  Full: "Total",
  "what threads show": "o que as threads mostram",
  "{panelAnimationDurationMs} ms": "{panelAnimationDurationMs} ms",
  "Panel animation duration": "Duração da animação dos painéis",
  "panel animations": "animações dos painéis",
  "font smoothing": "suavização de fonte",
  "word wrapping": "quebra de linha",
  "Wrap code, diffs, and file previews by default":
    "Quebrar linhas de código, diffs e prévias de arquivos por padrão",
  "Advanced{switch}": "Avançado{switch}",
  "Show advanced typography settings": "Mostrar configurações avançadas de tipografia",
  "{value} px": "{value} px",
  "{px} px": "{px} px",
  "Legacy features": "Recursos legados",
  "project grouping": "agrupamento de projetos",
  "project order": "ordem dos projetos",
  "working section": "seção Em andamento",
  "auto-resolve on verified merge": "resolver automaticamente após merge verificado",
  "Inactivity never resolves work. Snooze hides a thread temporarily while work remains active; completion, errors and approval requests can wake it early.":
    "Inatividade nunca resolve o trabalho. Adiar esconde uma thread temporariamente enquanto o trabalho continua ativo; conclusão, erros e pedidos de aprovação podem despertá-la antes.",
  "time format": "formato de hora",
  "Timestamp format": "Formato do carimbo de data/hora",
  "response streaming": "streaming de respostas",
  "diff whitespace changes": "mudanças de espaço no diff",
  "Hide whitespace changes by default": "Ocultar mudanças de espaço por padrão",
  "default diff file state": "estado padrão dos arquivos no diff",
  Collapsed: "Recolhido",
  Expanded: "Expandido",
  "diff layout": "layout do diff",
  "proactive panels": "painéis proativos",
  "skills in slash menu": "skills no menu de barra",
  "rich text composer": "editor de texto rico",
  "collapse composer on scroll": "recolher o editor ao rolar",
  "context window indicator": "indicador da janela de contexto",
  "send shortcut": "atalho de envio",
  "follow-up behavior": "comportamento de acompanhamento",
  Queue: "Fila",
  Steer: "Direcionar",
  "suggested prompts": "prompts sugeridos",
  "provider update checks": "verificação de atualizações dos provedores",
  "Check provider versions": "Verificar versões dos provedores",
  "continue threads after restarts": "continuar threads após reinícios",
  "This shared policy gates background work such as Git refreshes and provider health probes after their individual intervals elapse.":
    "Esta política compartilhada controla o trabalho em segundo plano, como atualizações do Git e verificações de saúde dos provedores, depois que seus intervalos passam.",
  "background activity": "atividade em segundo plano",
  "Background activity profile": "Perfil de atividade em segundo plano",
  "Configure advanced background activity": "Configurar atividade avançada em segundo plano",
  "Configure background activity": "Configurar atividade em segundo plano",
  "add project base directory": "adicionar diretório base de projetos",
  "Add project base directory": "Adicionar diretório base de projetos",
  "unpin confirmation": "confirmação ao desafixar",
  "Confirm thread unpinning": "Confirmar ao desafixar threads",
  "archive confirmation": "confirmação ao arquivar",
  "Confirm thread archiving": "Confirmar ao arquivar threads",
  "delete confirmation": "confirmação ao excluir",
  "Confirm thread deletion": "Confirmar ao excluir threads",
  "quit shortcut behavior": "comportamento do atalho de sair",
  "Quit shortcut behavior": "Comportamento do atalho de sair",
  "text generation model": "modelo de geração de texto",
  "Connect an environment to choose its text generation model.":
    "Conecte um ambiente para escolher o modelo de geração de texto dele.",
  "No text generation providers available.": "Nenhum provedor de geração de texto disponível.",
  "View diagnostics": "Ver diagnóstico",
  "View licenses": "Ver licenças",
  "Loading archived threads": "Carregando threads arquivadas",
  "Could not load archived threads": "Não foi possível carregar as threads arquivadas",
  "No archived threads": "Nenhuma thread arquivada",
  "Archived {value} · Created {value2}": "Arquivada {value} · Criada {value2}",
  Unarchive: "Desarquivar",
  "No {noun} match “{value}”.": "Nenhum resultado ({noun}) para “{value}”.",
  "{first}–{last} of {total}": "{first}–{last} de {total}",
  "Previous page": "Página anterior",
  "Page {value} of {pageCount}": "Página {value} de {pageCount}",
  "Next page": "Próxima página",
  "Open all environments": "Abrir todos os ambientes",
  "Nothing to choose yet.": "Nada para escolher ainda.",
  "Applying settings {connective}": "Aplicando configurações {connective}",
  "Applying settings for": "Aplicando configurações para",
  "No environments": "Nenhum ambiente",
  "All environments": "Todos os ambientes",
  "No checkout": "Nenhum checkout",
  "Unavailable project": "Projeto indisponível",
  "All projects": "Todos os projetos",
  "Enable snapshots": "Ativar snapshots",
  "Include app text in snapshots": "Incluir texto do app nos snapshots",
  "Change shortcut": "Alterar atalho",
  "Shortcut permissions": "Permissões do atalho",
  "Whoosh {span}": "Whoosh {span}",
  Click: "Click",
  "Play Whoosh": "Tocar Whoosh",
  "Play Click": "Tocar Click",
  "Flash captured window": "Piscar a janela capturada",
  "Animate snapshots": "Animar snapshots",
  "Set up snapshots": "Configurar snapshots",
  "Reinstall helper": "Reinstalar assistente",
  "Capture needs attention. Go back to check access.":
    "A captura precisa de atenção. Volte para verificar o acesso.",
  "Couldn't finish this step. Try again or check Advanced for help.":
    "Não foi possível concluir esta etapa. Tente de novo ou veja Avançado para obter ajuda.",
  "Included with SpecWithCode. No download needed.":
    "Incluído no SpecWithCode. Não precisa baixar nada.",
  "Disable extension": "Desativar extensão",
  "Remove capture helper": "Remover assistente de captura",
  "Update helper": "Atualizar assistente",
  "Install helper": "Instalar assistente",
  "Enabling…": "Ativando…",
  "Working…": "Trabalhando…",
  "Update extension": "Atualizar extensão",
  "Install extension": "Instalar extensão",
  "Enable extension": "Ativar extensão",
  "Test capture and continue": "Testar captura e continuar",
  "Allow capture": "Permitir captura",
  "Save and finish": "Salvar e concluir",
  "Coming Soon": "Em breve",
  "This interval is configured for Git only. The shared Background activity policy still decides whether Git refreshes may run when the timer fires. Custom intervals appear as Advanced in General settings.":
    "Este intervalo vale só para o Git. A política compartilhada de atividade em segundo plano ainda decide se as atualizações do Git podem rodar quando o timer dispara. Intervalos personalizados aparecem como Avançado nas configurações Gerais.",
  "fetch interval": "intervalo de fetch",
  "Refresh remote branches in the background. Set to 0 to avoid automatic Git prompts.":
    "Atualizar branches remotas em segundo plano. Defina 0 para evitar prompts automáticos do Git.",
  "Decrease fetch interval": "Diminuir intervalo de fetch",
  "Automatic Git fetch interval in seconds": "Intervalo do Git fetch automático em segundos",
  "Increase fetch interval": "Aumentar intervalo de fetch",
  "Could not scan the server environment": "Não foi possível varrer o ambiente do servidor",
  "Nothing detected yet": "Nada detectado ainda",
  "Install Git on the server, add optional hosting integrations or credentials your workspace needs, then rescan.":
    "Instale o Git no servidor, adicione as integrações de hospedagem ou credenciais opcionais de que seu workspace precisa e varra de novo.",
  Scan: "Varrer",
  "Rescan server environment": "Varrer de novo o ambiente do servidor",
  "Rescan Git and hosting integrations": "Varrer de novo o Git e as integrações de hospedagem",
  "Connect an environment to inspect its version control tools and hosting integrations.":
    "Conecte um ambiente para inspecionar as ferramentas de controle de versão e as integrações de hospedagem dele.",
  "source control writing style": "estilo de escrita do controle de versão",
  "Custom source control instructions for all selected environments":
    "Instruções personalizadas de controle de versão para todos os ambientes selecionados",
  "Write the instructions each selected environment should use.":
    "Escreva as instruções que cada ambiente selecionado deve usar.",
  "Apply instructions to all": "Aplicar instruções a todos",
  "Write custom instructions for all": "Escrever instruções personalizadas para todos",
  "Keep titles concise. Use short bullet points in descriptions.":
    "Mantenha os títulos concisos. Use tópicos curtos nas descrições.",
  "Custom source control writing instructions":
    "Instruções personalizadas de escrita do controle de versão",
  "change request templates": "modelos de solicitação de mudança",
  "Connect an environment to choose its source control writer model.":
    "Conecte um ambiente para escolher o modelo de escrita do controle de versão dele.",
  "Use a separate source control writer model":
    "Usar um modelo separado para a escrita do controle de versão",
  "worktree storage": "armazenamento de worktrees",
  "Inside project": "Dentro do projeto",
  "Custom folder": "Pasta personalizada",
  "App-managed": "Gerenciado pelo app",
  "Worktree location": "Local dos worktrees",
  "Storage differs across selected machines.":
    "O armazenamento é diferente entre as máquinas selecionadas.",
  "Each selected machine uses its own worktree storage. Select one machine to inspect its resolved path.":
    "Cada máquina selecionada usa o próprio armazenamento de worktrees. Selecione uma máquina para ver o caminho resolvido.",
  days: "dias",
  "Update the selected machines to configure project worktree cleanup.":
    "Atualize as máquinas selecionadas para configurar a limpeza de worktrees de projetos.",
  "Update the selected environments to use storage cleanup, or choose a machine that supports it.":
    "Atualize os ambientes selecionados para usar a limpeza de armazenamento, ou escolha uma máquina que tenha suporte.",
  Inherit: "Herdar",
  "{path}, checked {value}{value2}. Copies that share disk space (APFS clones) count in full here, so the disk may use less.":
    "{path}, verificado {value}{value2}. Cópias que compartilham espaço em disco (clones APFS) contam integralmente aqui, então o disco pode usar menos.",
  Workers: "Workers",
  workers: "workers",
  " Allowing them needs Manage access.": " Permiti-los exige acesso de Gerenciar.",
  "Most access a worker gets": "Acesso máximo de um worker",
  "the most access a worker gets": "o acesso máximo de um worker",
  "The most a worker started on {label} may do, even when its coordinator has more.":
    "O máximo que um worker iniciado em {label} pode fazer, mesmo quando o coordenador dele tem mais.",
  "Change access": "Alterar acesso",
  "Private machines could not be checked. Refresh to retry.":
    "Não foi possível verificar as máquinas privadas. Atualize para tentar de novo.",
  "Saved for the machine picker": "Salvo para o seletor de máquinas",
  "Approve again": "Aprovar de novo",
  "Connect machine": "Conectar máquina",
  "Stop workers": "Parar workers",
  "Coordinators on this machine can no longer start threads on {label}. Workers already running there keep running.":
    "Os coordenadores desta máquina não podem mais iniciar threads em {label}. Os workers que já rodam lá continuam rodando.",
  "Remove machine": "Remover máquina",
  "Hide readiness": "Ocultar prontidão",
  "Checking your private machines…": "Verificando suas máquinas privadas…",
  "No other machines yet. Add another computer or a server you rent below.":
    "Nenhuma outra máquina ainda. Adicione abaixo outro computador ou um servidor alugado.",
  "Connect automatically": "Conectar automaticamente",
  "Let agents on this machine start work on another computer.":
    "Permitir que os agentes desta máquina iniciem trabalho em outro computador.",
  "Connect command": "Comando de conexão",
  "this machine's ID": "o ID desta máquina",
  "Without its window, run this command on that machine instead:":
    "Sem a janela dela, execute este comando naquela máquina:",
  "join line command": "comando de linha de entrada",
  "It works once, within an hour.": "Funciona uma vez, dentro de uma hora.",
  "Invitation from the other machine": "Convite da outra máquina",
  "swc-machine-…": "swc-machine-…",
  "Add machine": "Adicionar máquina",
  "Adding a Linux server you rent? Start with the {a}.":
    "Vai adicionar um servidor Linux alugado? Comece pelo {a}.",
  "Linux worker guide": "guia de workers Linux",
  "Link SpecWithCode Connect here first, then make a line to paste on your main machine.":
    "Vincule primeiro o SpecWithCode Connect aqui e depois gere uma linha para colar na sua máquina principal.",
  "Make a join line": "Gerar linha de entrada",
  "Turn Auto off": "Desligar o Auto",
  "Long audio is transcribed first (speech to text), the transcript is split into chunks that fit the model's context, and the cheaper model works through the chunks. Auto never sends audio to a model that cannot hear it.":
    "Áudio longo é transcrito primeiro (fala para texto), a transcrição é dividida em partes que cabem no contexto do modelo e o modelo mais barato processa as partes. O Auto nunca envia áudio para um modelo que não consegue ouvi-lo.",
  "A failure on the cheaper model gets one retry on the model the work would have used without Auto. Model changes happen only between turns.":
    "Uma falha no modelo mais barato ganha uma nova tentativa no modelo que o trabalho teria usado sem o Auto. As trocas de modelo só acontecem entre turnos.",
  "Routing conflicts": "Conflitos de roteamento",
  "task tiers": "níveis de tarefa",
  "Default ({value})": "Padrão ({value})",
  "Let Auto use paid API models?": "Permitir que o Auto use modelos pagos de API?",
  "Workers in this project may run on providers billed per token, up to the tier you picked. Those turns are billed to the provider's API account at API rates. SpecWithCode cannot read or cap that balance; set a spend limit with the provider.":
    "Os workers deste projeto podem rodar em provedores cobrados por token, até o nível que você escolheu. Esses turnos são cobrados na conta de API do provedor, com preços de API. O SpecWithCode não consegue ler nem limitar esse saldo; defina um limite de gastos com o provedor.",
  "Workers may run on providers billed per token, up to the tier you picked, in every project that does not override this. Those turns are billed to the provider's API account at API rates. SpecWithCode cannot read or cap that balance; set a spend limit with the provider.":
    "Os workers podem rodar em provedores cobrados por token, até o nível que você escolheu, em todos os projetos que não substituírem isso. Esses turnos são cobrados na conta de API do provedor, com preços de API. O SpecWithCode não consegue ler nem limitar esse saldo; defina um limite de gastos com o provedor.",
  "Allow paid API": "Permitir API paga",
  "The team rules file has an error, so no agent turn can start on this machine. Fixing the file resumes agents without a restart.{value}":
    "O arquivo de regras da equipe tem um erro, então nenhum turno de agente pode começar nesta máquina. Corrigir o arquivo retoma os agentes sem reiniciar.{value}",
  "See {contact}.": "Veja {contact}.",
  "{value}Your own choices come back if the rules are removed.":
    "{value}Suas próprias escolhas voltam se as regras forem removidas.",
  "Why this is locked: {contact}.": "Por que está bloqueado: {contact}.",
  "Choose a color": "Escolha uma cor",
  "Theme name": "Nome do tema",
  "e.g. Aurora": "ex.: Aurora",
  Light: "Claro",
  Dark: "Escuro",
  "Theme appearance": "Aparência do tema",
  Colors: "Cores",
  "Two colors, rest derived": "Duas cores, o resto é derivado",
  "Filter colors": "Filtrar cores",
  "Use advanced theme colors": "Usar cores avançadas do tema",
  "No matches.": "Nenhum resultado.",
  Background: "Fundo",
  Accent: "Destaque",
  "Edit theme": "Editar tema",
  "Create theme": "Criar tema",
  "Select an element · Esc to cancel": "Selecione um elemento · Esc para cancelar",
  "Select a color below": "Selecione uma cor abaixo",
  "Cancel inspecting app colors": "Cancelar inspeção das cores do app",
  "Inspect app colors": "Inspecionar cores do app",
  Inspect: "Inspecionar",
  "Cancel and clear the selection": "Cancelar e limpar a seleção",
  "Pick a color from the app": "Pegar uma cor do app",
  "Expand the theme editor": "Expandir o editor de temas",
  "Minimize the theme editor": "Minimizar o editor de temas",
  "Close the theme editor": "Fechar o editor de temas",
  "Save changes": "Salvar alterações",
  "Theme JSON": "JSON do tema",
  "Add a theme": "Adicionar um tema",
  "or import a file": "ou importe um arquivo",
  "Reading…": "Lendo…",
  "Already installed": "Já instalado",
  "Keep both": "Manter ambos",
  "Update existing": "Atualizar o existente",
  "Theme file": "Arquivo do tema",
  "Drop SpecWithCode or VS Code .json files": "Solte arquivos .json do SpecWithCode ou do VS Code",
  "Add theme": "Adicionar tema",
  "Use for light mode only": "Usar só no modo claro",
  "Use for dark mode only": "Usar só no modo escuro",
  "Search community themes": "Pesquisar temas da comunidade",
  "Find open-source themes from Open VSX.": "Encontre temas de código aberto no Open VSX.",
  "Search Open VSX themes": "Pesquisar temas do Open VSX",
  "Search themes...": "Pesquisar temas...",
  Popular: "Populares",
  Sort: "Ordenar",
  "Sort themes": "Ordenar temas",
  "Searching themes...": "Pesquisando temas...",
  "No supported open-source themes found": "Nenhum tema de código aberto compatível encontrado",
  "{publisher} · {value} downloads": "{publisher} · {value} downloads",
  "A community color theme for your editor.": "Um tema de cores da comunidade para o seu editor.",
  "Update “{name}”?": "Atualizar “{name}”?",
  "This replaces its installed variants, including any local edits. Variants no longer in the extension will be removed.":
    "Isso substitui as variantes instaladas, incluindo edições locais. As variantes que não estão mais na extensão serão removidas.",
  "Update theme": "Atualizar tema",
  "Light and dark theme variants": "Variantes clara e escura do tema",
  "Duplicate theme": "Duplicar tema",
  "Export theme file": "Exportar arquivo do tema",
  "Remove themes": "Remover temas",
  "Remove theme": "Remover tema",
  "Use the first variants for light and dark": "Usar as primeiras variantes para claro e escuro",
  "Use for both light and dark": "Usar para claro e escuro",
  "Appearance mode": "Modo de aparência",
  "Follow the system appearance": "Seguir a aparência do sistema",
  System: "Sistema",
  "Select the variants you want to remove. You can restore them by importing the extension again.":
    "Selecione as variantes que quer remover. Você pode restaurá-las importando a extensão de novo.",
  "You can bring it back anytime by importing its JSON file.":
    "Você pode trazê-lo de volta a qualquer momento importando o arquivo JSON dele.",
  "Download updates in the background": "Baixar atualizações em segundo plano",
  "Install updates automatically": "Instalar atualizações automaticamente",
  "Install now": "Instalar agora",
  "Check now": "Verificar agora",
  "Set up chat providers": "Configurar provedores de chat",
  Running: "Rodando",
  "Not running": "Parado",
  ". Adding it reads the management key on that machine; the key never reaches this browser.":
    ". Adicionar lê a chave de gerenciamento naquela máquina; a chave nunca chega a este navegador.",
  ". Its management key is not stored beside it, so paste the key to add it.":
    ". A chave de gerenciamento não está guardada junto dele, então cole a chave para adicioná-lo.",
  "Add this hub": "Adicionar este hub",
  "Add with key": "Adicionar com chave",
  "CLIProxyAPI · Usage reporting{value}{value2}{value3}":
    "CLIProxyAPI · Relatório de uso{value}{value2}{value3}",
  "Remove {label}?": "Remover {label}?",
  "The hub's management key is deleted from this server. Its accounts leave the Limits view; the hub itself is untouched. Add it again with the URL and key to bring them back.":
    "A chave de gerenciamento do hub é apagada deste servidor. As contas dele saem da visão Limites; o hub em si não é alterado. Adicione-o de novo com a URL e a chave para trazê-las de volta.",
  "Remove hub": "Remover hub",
  "Background policy details": "Detalhes da política de segundo plano",
  override: "substituição",
  "Reset to inherited value": "Voltar ao valor herdado",
  "Restore device defaults": "Restaurar padrões do aparelho",
  "Reconnect {label} to change its settings.":
    "Reconecte {label} para alterar as configurações dele.",
  "{length} empty placeholders": "{length} placeholders vazios",
  "{threadLabel} · {tabs} tabs · last action {value2}":
    "{threadLabel} · {tabs} abas · última ação {value2}",
  "in use by {count} thread": "em uso por {count} thread",
  "in use by {count} threads": "em uso por {count} threads",
  "{count} agent tab": "{count} aba de agente",
  "{count} agent tabs": "{count} abas de agente",
  idle: "ocioso",
  "{value} is built in": "{value} já vem integrado",
  "{value} are built in": "{value} já vêm integrados",
  "Choose it under Built-in providers above.": "Escolha-o acima, em Provedores integrados.",
  "Choose them under Built-in providers above.": "Escolha-os acima, em Provedores integrados.",
  "Sign in above, or with {code} on {environmentLabel}, then rescan to choose accounts here. A saved token above also works.":
    "Entre acima, ou com {code} em {environmentLabel}, e depois varra de novo para escolher contas aqui. Um token salvo acima também funciona.",
  "Sign in with {code} on {environmentLabel}, then rescan to choose accounts here. A saved token above also works.":
    "Entre com {code} em {environmentLabel} e depois varra de novo para escolher contas aqui. Um token salvo acima também funciona.",
  "gh reports this login as invalid.": "O gh informa que este login é inválido.",
  "Already signed in as {login} on {environmentLabel}.":
    "Já conectado como {login} em {environmentLabel}.",
  "Already signed in on {environmentLabel}.": "Já conectado em {environmentLabel}.",
  "Signed in as {login} on {environmentLabel}.": "Conectado como {login} em {environmentLabel}.",
  "Signed in on {environmentLabel}.": "Conectado em {environmentLabel}.",
  nothing: "nada",
  "Connected. Let the active project read {value2}?":
    "Conectado. Permitir que o projeto ativo leia {value2}?",
  "Connected. Let all {length} active projects read {value2}?":
    "Conectado. Permitir que todos os {length} projetos ativos leiam {value2}?",
  "Reset it": "Redefinir",
  " · {version} available": " · {version} disponível",
  never: "nunca",
  " through @{bot}": " por meio de @{bot}",
  ", and their contents differ.": ", e o conteúdo delas é diferente.",
  ", all identical.": ", todas idênticas.",
  " · Disabled": " · Desativado",
  " · Not running": " · Parado",
  "Or, in a terminal on {environmentLabel}, run gh auth login.":
    "Ou, em um terminal em {environmentLabel}, execute gh auth login.",
  "In a terminal on {environmentLabel}, run gh auth login.":
    "Em um terminal em {environmentLabel}, execute gh auth login.",
  "Ready to work on {environmentLabel}": "Pronto para trabalhar em {environmentLabel}",
  "Turn on plugin {name}": "Ativar o plugin {name}",
  "Turn off plugin {name}": "Desativar o plugin {name}",
  'No hosts match "{value}".': "Nenhum host corresponde a “{value}”.",
  "Branch changed — was": "A branch mudou — era",
  "This thread last ran on {threadBranch}. Sending will continue on {currentBranch}.":
    "Esta thread rodou pela última vez em {threadBranch}. Ao enviar, ela continuará em {currentBranch}.",
  "Restore branch": "Restaurar branch",
  "Pull requests unavailable": "Pull requests indisponíveis",
  "Drop files to attach": "Solte arquivos para anexar",
  "Switch to {code}?": "Mudar para {code}?",
  "You have uncommitted changes. They'll carry over to the other branch, or block the switch if they conflict.":
    "Você tem alterações não commitadas. Elas vão junto para a outra branch ou bloqueiam a troca se houver conflito.",
  "Switch branch": "Trocar de branch",
  "Edit from here?": "Editar a partir daqui?",
  "Rewind chat to before this message. Your prompt and attachments return to the composer.":
    "Volta o chat para antes desta mensagem. Seu prompt e seus anexos voltam para o editor.",
  "Revert files too": "Reverter os arquivos também",
  "Revert and keep changes": "Reverter e manter alterações",
  "Asked for": "Solicitado",
  Deny: "Negar",
  "Allow for this session": "Permitir nesta sessão",
  "Always allow on this machine": "Sempre permitir nesta máquina",
  "on {hostLabel}": "em {hostLabel}",
  "Confirm and continue": "Confirmar e continuar",
  "Link and consolidate on {destName}": "Vincular e consolidar em {destName}",
  "{targetFolder} on {destName} already has this repository. Review what comes over from {sourceName}; nothing there is overwritten without your choice.":
    "{targetFolder} em {destName} já tem este repositório. Revise o que vem de {sourceName}; nada lá é sobrescrito sem a sua escolha.",
  "{destName} needs {value} free for this copy and has {value2}.":
    "{destName} precisa de {value} livres para esta cópia e tem {value2}.",
  "Secret files to send: {value}": "Arquivos secretos a enviar: {value}",
  "The copy stopped.": "A cópia parou.",
  "Secret files sent": "Arquivos secretos enviados",
  " was already the same.": " já era igual.",
  " is in place, readable only by you.": " está no lugar, legível só por você.",
  "{targetFolder} on {destName} is back to how it was before the copy.":
    "{targetFolder} em {destName} voltou a ser como era antes da cópia.",
  "{targetFolder} on {destName} is back to how it was before the copy, and not linked to {sourceName}.":
    "{targetFolder} em {destName} voltou a ser como era antes da cópia e não está vinculado a {sourceName}.",
  "Cancel copy": "Cancelar cópia",
  "Apply and link": "Aplicar e vincular",
  "Undo and keep edited files aside": "Desfazer e guardar à parte os arquivos editados",
  "Undo the copy": "Desfazer a cópia",
  "Undo…": "Desfazer…",
  "Link…": "Vincular…",
  "Link and consolidate": "Vincular e consolidar",
  "Clone to {destName}": "Clonar em {destName}",
  "Prepare {title} on {destName}": "Preparar {title} em {destName}",
  "{destName} gets its own checkout. Preparing it does not start work or move this thread. The coordinator stays on {sourceName}.":
    "{destName} ganha o próprio checkout. Preparar não inicia trabalho nem move esta thread. O coordenador continua em {sourceName}.",
  to: "para",
  "Cloning on {destName}…": "Clonando em {destName}…",
  "Checking that {destName} can read the repository…":
    "Verificando se {destName} consegue ler o repositório…",
  "Clone with": "Clonar com",
  "{radio}Clone over SSH": "{radio}Clonar via SSH",
  "Clone from": "Clonar de",
  "Folder on {destName}": "Pasta em {destName}",
  "Use {suggestion}": "Usar {suggestion}",
  "{checkbox}Copy ignored files": "{checkbox}Copiar arquivos ignorados",
  "Looking for secret files on {sourceName}…": "Procurando arquivos secretos em {sourceName}…",
  "{message} Cloning still works; only extra files can't be copied.":
    "{message} A clonagem continua funcionando; só os arquivos extras não podem ser copiados.",
  "Have API credits? Add an API key and this turn can continue on them, billed per token to that account.":
    "Tem créditos de API? Adicione uma chave de API e este turno pode continuar com eles, cobrado por token nessa conta.",
  "Continue on API credits: the same model, billed per token to that API account at API prices, not to your subscription. Nothing is bought, and the thread stays there until you switch its model back.":
    "Continuar com créditos de API: o mesmo modelo, cobrado por token nessa conta de API com preços de API, não na sua assinatura. Nada é comprado, e a thread fica nele até você trocar o modelo de volta.",
  "Continuing…": "Continuando…",
  "Continue on API credits": "Continuar com créditos de API",
  "Add an API key": "Adicionar uma chave de API",
  "Add another API key": "Adicionar outra chave de API",
  "Search artifacts": "Pesquisar artefatos",
  "No artifacts match “{query}”.": "Nenhum artefato corresponde a “{query}”.",
  "View source": "Ver código-fonte",
  "Edit citation comment": "Editar comentário da citação",
  "Add comment to citation": "Adicionar comentário à citação",
  "Comment on selected text": "Comentar o texto selecionado",
  "Add an optional comment...": "Adicione um comentário opcional...",
  "Comments can contain up to {value} characters.": "Comentários podem ter até {value} caracteres.",
  "Shorten comment": "Encurtar comentário",
  "Selection is too long to cite": "A seleção é longa demais para citar",
  "Cite selection in composer": "Citar a seleção no editor",
  "Shorten selection": "Encurtar seleção",
  Cite: "Citar",
  "Background work": "Trabalho em segundo plano",
  "{length} changed file": "{length} arquivo alterado",
  "{length} changed files": "{length} arquivos alterados",
  "{failedCount} failed": "{failedCount} com falha",
  "+{length} not from edit tools": "+{length} fora das ferramentas de edição",
  "Collapse all folders": "Recolher todas as pastas",
  "Expand all folders": "Expandir todas as pastas",
  "Open diff": "Abrir diff",
  "Open the full diff": "Abrir o diff completo",
  Plan: "Planejar",
  Build: "Construir",
  "Open provider settings": "Abrir configurações do provedor",
  "No provider available": "Nenhum provedor disponível",
  "Write custom answer": "Escrever resposta própria",
  "Dismiss this error": "Dispensar este erro",
  "Expand composer": "Expandir editor",
  "Choose an option above": "Escolha uma opção acima",
  "Type your own answer, or leave this blank to use the selected option":
    "Digite sua própria resposta ou deixe em branco para usar a opção selecionada",
  "Message the project coordinator…": "Mensagem para o coordenador do projeto…",
  "Enable a provider in Settings": "Ative um provedor nas Configurações",
  "Ask anything...": "Pergunte qualquer coisa...",
  "Send with credits": "Enviar com créditos",
  "Send to this thread on {machine}": "Enviar para esta thread em {machine}",
  "Start a thread on {machine}": "Iniciar uma thread em {machine}",
  "Start one thread per model on {machine}": "Iniciar uma thread por modelo em {machine}",
  "Finding pull request...": "Procurando pull request...",
  "Searching workspace files...": "Pesquisando arquivos do workspace...",
  "Draft attachment may not persist": "O anexo do rascunho pode não ser mantido",
  "Draft attachment could not be saved locally and may be lost on navigation.":
    "O anexo do rascunho não pôde ser salvo localmente e pode se perder ao navegar.",
  "Attach again": "Anexar de novo",
  "Remove to send": "Remova para enviar",
  "Resolve this approval request to continue": "Resolva este pedido de aprovação para continuar",
  "Reply in chat, or pick an option above": "Responda no chat ou escolha uma opção acima",
  "Add feedback to refine the plan, or leave this blank to implement it":
    "Adicione feedback para refinar o plano ou deixe em branco para implementá-lo",
  "Choose a project above to start a thread": "Escolha um projeto acima para iniciar uma thread",
  "Enable a provider in Settings to send a message":
    "Ative um provedor nas Configurações para enviar uma mensagem",
  "Ask anything, @tag files/folders, $use skills, or / for commands":
    "Pergunte qualquer coisa, @marque arquivos/pastas, $use skills ou / para comandos",
  "Attach files": "Anexar arquivos",
  "{openAI}Using ChatGPT plan": "{openAI}Usando o plano do ChatGPT",
  "New thread in {activeProjectName}": "Nova thread em {activeProjectName}",
  "Thread title": "Título da thread",
  "Chrome is not connected on {machine}": "O Chrome não está conectado em {machine}",
  "Copy the pairing code from Settings › Chrome and paste it into the SpecWithCode Browser popup in the Chrome profile agents should use, then ask the agent to try again.":
    "Copie o código de pareamento em Configurações › Chrome e cole no pop-up do SpecWithCode Browser no perfil do Chrome que os agentes devem usar; depois peça ao agente para tentar de novo.",
  "Connect Chrome on {machine}": "Conectar o Chrome em {machine}",
  "More composer controls": "Mais controles do editor",
  Mode: "Modo",
  Chat: "Chat",
  Access: "Acesso",
  "Show fewer notices": "Mostrar menos avisos",
  Notices: "Avisos",
  "Show notice details": "Mostrar detalhes do aviso",
  "Notice details": "Detalhes do aviso",
  "Dismiss notice": "Dispensar aviso",
  "Searching workspace skills...": "Pesquisando skills do workspace...",
  "No skills found. Try / to browse provider commands.":
    "Nenhuma skill encontrada. Digite / para ver os comandos do provedor.",
  "No matching files or folders.": "Nenhum arquivo ou pasta correspondente.",
  "No matching command.": "Nenhum comando correspondente.",
  " Skill": " Skill",
  "Approves this and future requests in this chat": "Aprova este e os próximos pedidos neste chat",
  "Switch chat to Full access": "Mudar o chat para acesso total",
  "Preview unavailable": "Prévia indisponível",
  "1 of {pendingCount}": "1 de {pendingCount}",
  "Provider process is gone — interrupt or restart the run to respond.":
    "O processo do provedor sumiu — interrompa ou reinicie a execução para responder.",
  "File path": "Caminho do arquivo",
  "Supplied patch": "Patch fornecido",
  "Previous file path": "Caminho anterior do arquivo",
  "Show the question and its options": "Mostrar a pergunta e as opções",
  "Question:": "Pergunta:",
  "Can't steer now": "Não dá para direcionar agora",
  "Show the full description": "Mostrar a descrição completa",
  "Hide the full description": "Ocultar a descrição completa",
  "Hide the question and its options": "Ocultar a pergunta e as opções",
  "+{waitingCount} more": "+{waitingCount} mais",
  "Dismiss question without answering": "Dispensar a pergunta sem responder",
  "Select one or more options.": "Selecione uma ou mais opções.",
  Recommended: "Recomendado",
  "Or just {button}.": "Ou simplesmente {button}.",
  "reply in chat": "responda no chat",
  "or reply in chat": "ou responda no chat",
  "Plan ready": "Plano pronto",
  "Stop generation": "Parar geração",
  Interrupt: "Interromper",
  "Previous question": "Pergunta anterior",
  Previous: "Anterior",
  Refine: "Refinar",
  Implement: "Implementar",
  "Implementation actions": "Ações de implementação",
  "Implement in a new thread": "Implementar em uma nova thread",
  "Waiting for {waitingFor}": "Aguardando {waitingFor}",
  "No skills match.": "Nenhuma skill corresponde.",
  "Built into the agent, such as Codex skills in ~/.codex/skills/.system.":
    "Embutidas no agente, como as skills do Codex em ~/.codex/skills/.system.",
  "Open Skills settings": "Abrir configurações de skills",
  Stash: "Guardar",
  "Close stash": "Fechar guardados",
  "Stashed prompts": "Prompts guardados",
  "Nothing stashed yet.{value}": "Nada guardado ainda.{value}",
  "saving {pendingImageCount} image…": "salvando {pendingImageCount} imagem…",
  "saving {pendingImageCount} images…": "salvando {pendingImageCount} imagens…",
  "{value} image dropped": "{value} imagem descartada",
  "{value} images dropped": "{value} imagens descartadas",
  "Delete stashed prompt": "Excluir prompt guardado",
  Tasks: "Tarefas",
  now: "agora",
  "Compact the conversation or start a new thread with a shorter prompt to continue.":
    "Compacte a conversa ou inicie uma nova thread com um prompt mais curto para continuar.",
  "Start a new thread with a shorter prompt to continue.":
    "Inicie uma nova thread com um prompt mais curto para continuar.",
  "Compact context": "Compactar contexto",
  "New thread": "Nova thread",
  "Context Window": "Janela de contexto",
  "Context window usage": "Uso da janela de contexto",
  "Total processed": "Total processado",
  Cost: "Custo",
  "{value}Your included allowance is separate. Continuing uses existing paid credits for this request; it does not buy credits or enable automatic reload.":
    "{value}Sua cota incluída é separada. Continuar usa créditos pagos que você já tem para este pedido; não compra créditos nem ativa a recarga automática.",
  "{balance} credits reported available. ": "{balance} créditos informados como disponíveis. ",
  "Credit balance unavailable. ": "Saldo de créditos indisponível. ",
  "Continue using credits": "Continuar usando créditos",
  "Refresh Providers to verify this account, model and credit balance before continuing.":
    "Atualize Provedores para verificar esta conta, o modelo e o saldo de créditos antes de continuar.",
  Decision: "Decisão",
  "Decision{value}": "Decisão{value}",
  " · {count} answered": " · {count} respondidas",
  "Answered by an agent": "Respondida por um agente",
  "Answered in chat": "Respondida no chat",
  "Sent to the agent": "Enviada ao agente",
  replied: "respondeu",
  chose: "escolheu",
  "Choose a project": "Escolha um projeto",
  "or start without a project": "ou comece sem projeto",
  "What should we work on?": "No que vamos trabalhar?",
  "What should we build in {projectSelector}?": "O que vamos construir em {projectSelector}?",
  "{projectSelector} to start": "{projectSelector} para começar",
  "Add a project to start": "Adicione um projeto para começar",
  "Selected machine": "Máquina selecionada",
  Fix: "Corrigir",
  "Run this draft on": "Executar este rascunho em",
  "Auto balance matching projects": "Balancear automaticamente os projetos correspondentes",
  "Add to another machine…": "Adicionar a outra máquina…",
  Link: "Vincular",
  "Leave this machine…": "Sair desta máquina…",
  "Another project or no project": "Outro projeto ou nenhum projeto",
  "Rename a machine": "Renomear uma máquina",
  "Add {title} to": "Adicionar {title} a",
  "Choose a project on": "Escolha um projeto em",
  "Project on {name}": "Projeto em {name}",
  "No active checkout of {title} is saved on {name}. Choose another project or No project. Your draft stays here until you choose.":
    "Nenhum checkout ativo de {title} está salvo em {name}. Escolha outro projeto ou Nenhum projeto. Seu rascunho fica aqui até você escolher.",
  "No project is available on this machine.": "Nenhum projeto disponível nesta máquina.",
  "Run on": "Executar em",
  "Can't reach": "Inacessível",
  "Not saved": "Não salvo",
  Auto: "Auto",
  "Preparing machine…": "Preparando máquina…",
  "Connect machines…": "Conectar máquinas…",
  "Copy full path": "Copiar caminho completo",
  "{value} of {imageCount}": "{value} de {imageCount}",
  "Previous media": "Mídia anterior",
  "Next media": "Próxima mídia",
  "Copy image": "Copiar imagem",
  "Open in file viewer": "Abrir no visualizador de arquivos",
  "This image could not be loaded.": "Não foi possível carregar esta imagem.",
  "Image unavailable. The file may have been moved or deleted.":
    "Imagem indisponível. O arquivo pode ter sido movido ou excluído.",
  "Expanded {mediaLabel} preview": "Prévia ampliada de {mediaLabel}",
  "Switch model": "Trocar modelo",
  Now: "Agora",
  "Meant for": "Destinado a",
  Return: "Retorno",
  "By hand": "Manual",
  Order: "Ordem",
  "Fallback order": "Ordem de fallback",
  "Harness: {name} {span}": "Harness: {name} {span}",
  "The harness runs tools and keeps the native session. The model below supplies the responses; its vendor can differ from the harness.":
    "O harness executa as ferramentas e mantém a sessão nativa. O modelo abaixo gera as respostas; o fornecedor dele pode ser diferente do harness.",
  "Billing comes from the configured account or model endpoint. A model name or catalog entry does not prove subscription access or a free turn.":
    "A cobrança vem da conta ou do endpoint de modelo configurado. Um nome de modelo ou uma entrada de catálogo não comprovam acesso pela assinatura nem um turno grátis.",
  "Models and capabilities come from this runtime. Local, subscription and API models can have different tool, image and billing support.":
    "Os modelos e recursos vêm deste runtime. Modelos locais, de assinatura e de API podem ter suporte diferente a ferramentas, imagens e cobrança.",
  "Made a visual": "Criou um visual",
  "Loading visual…": "Carregando visual…",
  Report: "Relatório",
  "Earlier version. The newest is further down.":
    "Versão anterior. A mais recente está mais abaixo.",
  "Motion presentation": "Apresentação animada",
  Play: "Reproduzir",
  "Plays full size with sound. Press Escape to close.":
    "Reproduz em tamanho total com som. Pressione Esc para fechar.",
  "Open report": "Abrir relatório",
  "Open in reader": "Abrir no leitor",
  "Loading report…": "Carregando relatório…",
  "A preview. Open the report to click its links, tabs and evidence files.":
    "Uma prévia. Abra o relatório para clicar em seus links, abas e arquivos de evidência.",
  "Stop command": "Parar comando",
  "Run command": "Executar comando",
  "Stop the command": "Parar o comando",
  "Confirm command": "Confirmar comando",
  "Command output": "Saída do comando",
  Stop: "Parar",
  Clear: "Limpar",
  "Jump to latest, new messages below": "Ir para o mais recente, novas mensagens abaixo",
  "Jump to latest": "Ir para o mais recente",
  "Jump to latest{value}": "Ir para o mais recente{value}",
  New: "Novo",
  "No other machine can take this thread now.":
    "Nenhuma outra máquina pode assumir esta thread agora.",
  "Link increment": "Vincular incremento",
  "Choose the SpecWeave increment this thread's plan card follows. SpecWithCode reads its spec and ledger and never writes to them.":
    "Escolha o incremento do SpecWeave que o cartão de plano desta thread acompanha. O SpecWithCode lê a spec e o registro dele e nunca escreve neles.",
  "Search increments by number or title": "Pesquisar incrementos por número ou título",
  Increments: "Incrementos",
  "Showing {length} of {total}.{value}": "Mostrando {length} de {total}.{value}",
  "Search to narrow the list.": "Pesquise para filtrar a lista.",
  "No increment matches.": "Nenhum incremento corresponde.",
  "No increments in this thread's checkout (.specweave/increments).":
    "Nenhum incremento no checkout desta thread (.specweave/increments).",
  "Could not list the increments.": "Não foi possível listar os incrementos.",
  "Open with the default app": "Abrir com o app padrão",
  "{name} could not be read here: {error}": "Não foi possível ler {name} aqui: {error}",
  "Loading {name}…": "Carregando {name}…",
  "1 file": "1 arquivo",
  "Unable to render diagram: {message}": "Não foi possível renderizar o diagrama: {message}",
  "Expand diagram": "Ampliar diagrama",
  "Copy message": "Copiar mensagem",
  "Send a message to start the conversation.": "Envie uma mensagem para começar a conversa.",
  "Load earlier turns": "Carregar turnos anteriores",
  "Loading earlier turns…": "Carregando turnos anteriores…",
  "User message": "Mensagem do usuário",
  "Download {name}": "Baixar {name}",
  "Message from coordinator": "Mensagem do coordenador",
  "Message from another thread": "Mensagem de outra thread",
  "Message from another agent": "Mensagem de outro agente",
  Coordinator: "Coordenador",
  You: "Você",
  "Queued behind the active turn": "Na fila atrás do turno ativo",
  "Originally queued, then promoted to steer the active turn":
    "Estava na fila e depois foi promovida para direcionar o turno ativo",
  "Steered the active turn": "Direcionou o turno ativo",
  "Edit from here": "Editar a partir daqui",
  "Load earlier steps": "Carregar etapas anteriores",
  "Loading earlier steps…": "Carregando etapas anteriores…",
  "Collapse · {label}": "Recolher · {label}",
  "Partial output retained": "Saída parcial mantida",
  "Fork from this response": "Ramificar a partir desta resposta",
  Inherited: "Herdado",
  Synthetic: "Sintético",
  "From {sourceThreadId}": "De {sourceThreadId}",
  Activity: "Atividade",
  "Tool calls": "Chamadas de ferramenta",
  "Working for {workingTimer}": "Trabalhando há {workingTimer}",
  " offline, status may be stale": " offline, o status pode estar desatualizado",
  "Waiting on": "Aguardando",
  "No activity {value}": "Sem atividade {value}",
  "Quiet run actions": "Ações da execução silenciosa",
  "Compacting…": "Compactando…",
  "No new events": "Nenhum evento novo",
  Thinking: "Pensando",
  "Tool call failed": "A chamada de ferramenta falhou",
  "Thinking {liveDuration}": "Pensando {liveDuration}",
  note: "nota",
  notes: "notas",
  "Annotated preview crop": "Recorte anotado da prévia",
  "Screenshot unavailable": "Captura de tela indisponível",
  "Preview annotation": "Anotação da prévia",
  "{value} more selected elements": "Mais {value} elementos selecionados",
  "This context is no longer available.": "Este contexto não está mais disponível.",
  "· earlier turn": "· turno anterior",
  "+{moreCount} more": "+{moreCount} mais",
  "Open chat": "Abrir chat",
  "Open subagent thread": "Abrir thread do subagente",
  "Open subagent": "Abrir subagente",
  "Copy paths": "Copiar caminhos",
  "Copy script": "Copiar script",
  "Checking where the file is…": "Verificando onde está o arquivo…",
  "Files with similar names in {folder}:": "Arquivos com nomes parecidos em {folder}:",
  "New model": "Novo modelo",
  "Ready on {value}. Accounts and sign-ins are per machine.":
    "Pronto em {value}. Contas e logins são por máquina.",
  "Retry install": "Tentar instalação de novo",
  "Provider setup": "Configuração do provedor",
  "Only the owner of {machine} can install providers there.":
    "Só o dono de {machine} pode instalar provedores lá.",
  "Ready now instead. Picking one switches this chat to that provider.":
    "Prontos agora. Escolher um troca este chat para esse provedor.",
  "No other provider is ready here.": "Nenhum outro provedor está pronto aqui.",
  "Search models or providers": "Pesquisar modelos ou provedores",
  "Legacy models": "Modelos legados",
  "{count} models": "{count} modelos",
  Effort: "Esforço",
  Fast: "Rápido",
  "Open provider setup": "Abrir configuração do provedor",
  "No models found": "Nenhum modelo encontrado",
  "Turned on {value}": "{value} ativado",
  "On your other machines": "Nas suas outras máquinas",
  "· ready on {value}": "· pronto em {value}",
  "Turn on here": "Ativar aqui",
  "Add or manage providers": "Adicionar ou gerenciar provedores",
  "1 provider": "1 provedor",
  "Hide older": "Ocultar antigos",
  "Connection: {connection}": "Conexão: {connection}",
  "Reset, not read since": "Redefinido, não lido desde",
  "Shared by every model": "Compartilhado por todos os modelos",
  "Limits for one model family": "Limites de uma família de modelos",
  "{span} Your pick, {pickLabel}, starts with your next message.":
    "{span} Sua escolha, {pickLabel}, começa na sua próxima mensagem.",
  "This turn stays on {runningLabel}.": "Este turno continua em {runningLabel}.",
  "Picks apply from your next message.": "As escolhas valem a partir da sua próxima mensagem.",
  "New messages": "Novas mensagens",
  "No SSH route to {environmentLabel}": "Nenhuma rota SSH para {environmentLabel}",
  "No installed editors found": "Nenhum editor instalado encontrado",
  "Opens over SSH. Needs your key on {environmentLabel}":
    "Abre via SSH. Precisa da sua chave em {environmentLabel}",
  "Open in {label}": "Abrir no {label}",
  "Open in…": "Abrir em…",
  "Open in editor": "Abrir no editor",
  "Open file in preferred editor": "Abrir arquivo no editor preferido",
  "Choose editor": "Escolher editor",
  "Toggle thread details panel": "Alternar painel de detalhes da thread",
  "Toggle thread details{value}": "Alternar detalhes da thread{value}",
  "Toggle terminal drawer": "Alternar gaveta do terminal",
  "Terminal drawer is unavailable": "A gaveta do terminal não está disponível",
  "Toggle right panel": "Alternar painel direito",
  "Plan actions": "Ações do plano",
  "Copied!": "Copiado!",
  "Copy to clipboard": "Copiar para a área de transferência",
  "Download as markdown": "Baixar como markdown",
  "Save to workspace": "Salvar no workspace",
  "Collapse plan": "Recolher plano",
  "Expand plan": "Expandir plano",
  "Save plan to workspace": "Salvar plano no workspace",
  "Enter a path relative to {code}.": "Digite um caminho relativo a {code}.",
  "the workspace": "o workspace",
  "Workspace path": "Caminho no workspace",
  "Runs on its own": "Executa por conta própria",
  "Open parent thread": "Abrir thread pai",
  "Queued by you": "Na fila por você",
  "Queued by": "Na fila por",
  "Dismiss queue error": "Dispensar erro da fila",
  Discard: "Descartar",
  "Collapse queued messages": "Recolher mensagens na fila",
  "Expand queued messages": "Expandir mensagens na fila",
  "Reorder queued message (drag, or press the arrow keys)":
    "Reordenar mensagem na fila (arraste ou use as setas)",
  "Editing queued message:": "Editando mensagem na fila:",
  "Saving queued message": "Salvando mensagem na fila",
  "Delivered by the server": "Entregue pelo servidor",
  "on {pickedModel}": "com {pickedModel}",
  "An automatic delivery cannot be edited, steered, removed or moved.":
    "Uma entrega automática não pode ser editada, direcionada, removida nem movida.",
  "Delivers after this turn": "Entrega depois deste turno",
  "Steering…": "Direcionando…",
  "Remove queued message": "Remover mensagem da fila",
  "Remove from queue": "Remover da fila",
  "Cancel editing queued message": "Cancelar edição da mensagem na fila",
  "Edit queued message": "Editar mensagem na fila",
  "Steer now": "Direcionar agora",
  "Run now": "Executar agora",
  "Report · {value} words": "Relatório · {value} palavras",
  "Save to increment": "Salvar no incremento",
  "Save to reports": "Salvar em relatórios",
  Increment: "Incremento",
  Outline: "Sumário",
  "Find in report": "Localizar no relatório",
  "Previous match": "Resultado anterior",
  "Next match": "Próximo resultado",
  "Close find": "Fechar busca",
  "Copy report": "Copiar relatório",
  "More actions": "Mais ações",
  "Show in chat": "Mostrar no chat",
  "Copy saved path": "Copiar caminho salvo",
  "Save securely": "Salvar com segurança",
  Decline: "Recusar",
  "View accessibility data": "Ver dados de acessibilidade",
  "No accessibility data": "Sem dados de acessibilidade",
  "Accessibility data": "Dados de acessibilidade",
  "Structured accessibility elements were included, but they have no readable names or values.":
    "Elementos de acessibilidade estruturados foram incluídos, mas não têm nomes ou valores legíveis.",
  "The app or capture backend did not provide verified accessibility data.":
    "O app ou o mecanismo de captura não forneceu dados de acessibilidade verificados.",
  "Captured window": "Janela capturada",
  Yes: "Sim",
  empty: "vazio",
  none: "nenhum",
  "{value} more rows in the raw view": "Mais {value} linhas na visão bruta",
  "{value} more entries in the raw view": "Mais {value} entradas na visão bruta",
  "Captured terminal output": "Saída do terminal capturada",
  "{value}. {name} can be opened once it is back.":
    "{value}. {name} poderá ser aberto quando ela voltar.",
  "The machine is offline": "A máquina está offline",
  "{value} of {count}": "{value} de {count}",
  "Previous artifact": "Artefato anterior",
  "Next artifact": "Próximo artefato",
  "Open in panel": "Abrir no painel",
  "Open this file from a thread to preview it.":
    "Abra este arquivo a partir de uma conversa para visualizá-lo.",
  "Open in browser": "Abrir no navegador",
  "{name} could not be loaded from the host.": "Não foi possível carregar {name} do host.",
  Attachments: "Anexos",
  "Artifacts in this thread": "Artefatos nesta thread",
  "Artifacts {span}": "Artefatos {span}",
  "Manage routines": "Gerenciar rotinas",
  "Could not load routines: {error}": "Não foi possível carregar as rotinas: {error}",
  " · paused": " · pausada",
  Blocked: "Bloqueado",
  "Blocked:": "Bloqueado:",
  "Thread details": "Detalhes da thread",
  "Chat folder": "Pasta do chat",
  "Version Control": "Controle de versão",
  "Merge conflicts with {baseBranch}": "Conflitos de merge com {baseBranch}",
  file: "arquivo",
  files: "arquivos",
  "Watching: the agent wakes when checks finish, someone comments, or the branch conflicts. Click to stop.":
    "Observando: o agente acorda quando as verificações terminam, alguém comenta ou a branch entra em conflito. Clique para parar.",
  "Merge pull request?": "Fazer merge da pull request?",
  "This merges #{number} using {selectedMergeMethod}.":
    "Isso faz o merge de #{number} usando {selectedMergeMethod}.",
  Merge: "Fazer merge",
  "ChatGPT usage limit reached": "Limite de uso do ChatGPT atingido",
  "Review your usage settings in ChatGPT to continue.":
    "Revise suas configurações de uso no ChatGPT para continuar.",
  "Dismiss error": "Dispensar erro",
  "Turn timing": "Tempo dos turnos",
  "Current turn elapsed": "Tempo do turno atual",
  "Last turn elapsed": "Tempo do último turno",
  "Not started": "Não iniciado",
  "Recorded turn elapsed": "Tempo registrado do turno",
  "Turns with timing": "Turnos com tempo",
  "{timedCount} of {recordedCount} recorded": "{timedCount} de {recordedCount} registrados",
  "Start-to-finish elapsed time includes tool, provider and answer waits. It is not measured active work. Gaps between turns and background watch time outside a turn are excluded; overlapping spans count once.":
    "O tempo do início ao fim inclui esperas por ferramentas, provedor e respostas. Não é trabalho ativo medido. Intervalos entre turnos e observação em segundo plano fora de um turno ficam de fora; trechos sobrepostos contam uma vez.",
  "Only the available history is included. This is not a lifetime total.":
    "Só o histórico disponível está incluído. Não é um total de todo o período.",
  "Subagent of": "Subagente de",
  "Show fewer pull requests": "Mostrar menos pull requests",
  Fewer: "Menos",
  unverified: "não verificado",
  "this thread": "esta thread",
  "Agent checklist progress": "Progresso da checklist do agente",
  "Plan progress": "Progresso do plano",
  "Now:": "Agora:",
  "No increment": "Sem incremento",
  "Next: {next}": "Próximo: {next}",
  "{verified} of {total} acceptance criteria verified":
    "{verified} de {total} critérios de aceitação verificados",
  "· verify {span}": "· verificar {span}",
  passed: "aprovado",
  "The agent's own checklist from its provider. It is not a SpecWeave increment.":
    "A checklist do próprio agente, vinda do provedor dele. Não é um incremento do SpecWeave.",
  "This thread changed code without a SpecWeave increment. Increments are recommended, not required: link the one it works on, or mark it as not needing one.":
    "Esta thread alterou código sem um incremento do SpecWeave. Incrementos são recomendados, não obrigatórios: vincule aquele em que ela trabalha ou marque que não precisa de um.",
  Steps: "Etapas",
  "No SpecWeave increment and no checklist from the agent yet. Link the increment this thread works on, or the steps appear when the agent writes its checklist.":
    "Ainda não há incremento do SpecWeave nem checklist do agente. Vincule o incremento em que esta thread trabalha, ou as etapas aparecem quando o agente escrever a checklist.",
  "The increment's tasks or ledger could not be read.":
    "Não foi possível ler as tarefas ou o registro do incremento.",
  "No steps yet.": "Nenhuma etapa ainda.",
  "Acceptance criteria{span}": "Critérios de aceitação{span}",
  "Open spec": "Abrir spec",
  "Open spec in editor": "Abrir spec no editor",
  editor: "editor",
  "Open increment": "Abrir incremento",
  "Change increment": "Trocar incremento",
  Unlink: "Desvincular",
  "No increment needed": "Não precisa de incremento",
  "{length} accepted skip{value2}": "{length} dispensa aceita{value2}",
  "{length} accepted skips{value2}": "{length} dispensas aceitas{value2}",
  "; other requirements remain open": "; outros requisitos continuam abertos",
  "Accepted by {acceptedBy} · {time}": "Aceito por {acceptedBy} · {time}",
  "Authorization: {authorization}": "Autorização: {authorization}",
  "Recorded by {by} · {at}": "Registrado por {by} · {at}",
  "Acceptance criteria": "Critérios de aceitação",
  "No story": "Sem história",
  "Related threads": "Threads relacionadas",
  "Show {value} more": "Mostrar mais {value}",
  Lineage: "Linhagem",
  "More thread actions": "Mais ações da thread",
  "Disconnect agent session": "Desconectar sessão do agente",
  "Merge back to source conversation": "Fazer merge de volta na conversa de origem",
  "Complete a run in this fork before merging it back":
    "Conclua uma execução neste fork antes de fazer o merge de volta",
  "Merge this conversation back into its source": "Fazer merge desta conversa de volta na origem",
  "Stop {childNoun}": "Parar {childNoun}",
  "Agent replies in this project": "Respostas de agentes neste projeto",
  "This connection cannot change project settings.":
    "Esta conexão não pode alterar as configurações do projeto.",
  "Conversation shows": "A conversa mostra",
  "Applies to": "Aplica-se a",
  "This thread": "Esta thread",
  "Every thread": "Todas as threads",
  "Other threads show {value}.": "As outras threads mostram {value}.",
  "Next level": "Próximo nível",
  'Your prompt contains "ultrathink" in the text. Remove it to change this option.':
    'Seu prompt contém "ultrathink" no texto. Remova para alterar esta opção.',
  "Not set: follows the Claude workflow mode": "Não definido: segue o modo de trabalho do Claude",
  "Ultrafast mode on": "Modo Ultrafast ativado",
  "Fast mode on": "Modo rápido ativado",
  "Turning into project...": "Transformando em projeto...",
  "Now a project": "Agora é um projeto",
  "Turn into project": "Transformar em projeto",
  "This chat continued. The original provider's included allowance may still be exhausted.":
    "Este chat continuou. A cota incluída do provedor original ainda pode estar esgotada.",
  "Usage limit resolved — chat continued.": "Limite de uso resolvido — o chat continuou.",
  "Execution environment: {environmentId}": "Ambiente de execução: {environmentId}",
  "Open routing thread": "Abrir thread de roteamento",
  "Open sending thread": "Abrir thread de envio",
  "via another thread": "por outra thread",
  "from coordinator": "do coordenador",
  "from another agent": "de outro agente",
  "Sent by routine": "Enviado por rotina",
  "Message received from coordinator · View coordinator":
    "Mensagem recebida do coordenador · Ver coordenador",
  "Sent by another agent": "Enviado por outro agente",
  "Copy details": "Copiar detalhes",
  "Tool output image": "Imagem da saída da ferramenta",
  Output: "Saída",
  "Loading output…": "Carregando saída…",
  "Couldn't load output: {error}": "Não foi possível carregar a saída: {error}",
  "No output.": "Sem saída.",
  Input: "Entrada",
  "exit {exitCode}": "saída {exitCode}",
  "Copying…": "Copiando…",
  "Couldn't copy": "Não foi possível copiar",
  "Copy full": "Copiar tudo",
  patch: "patch",
  "Too large to show here": "Grande demais para mostrar aqui",
  Patch: "Patch",
  "Couldn't load: {error}": "Não foi possível carregar: {error}",
  "The provider's old and new text could not be compared.":
    "Não foi possível comparar o texto antigo e o novo do provedor.",
  "No inline patch for this edit.": "Nenhum patch inline para esta edição.",
  "Show all {length} files": "Mostrar todos os {length} arquivos",
  "Loading patch…": "Carregando patch…",
  "Couldn't load the patch: {error}": "Não foi possível carregar o patch: {error}",
  "Search result": "Resultado da busca",
  "{value} · {length} files": "{value} · {length} arquivos",
  "Roll back": "Reverter",
  "Open fork": "Abrir fork",
  "Transfer {value} · {status}": "Transferência {value} · {status}",
  "Interrupt requested": "Interrupção solicitada",
  "Run interrupted": "Execução interrompida",
  "Switched model": "Modelo trocado",
  "{model} limit": "Limite do {model}",
  "{model} limit until {date}": "Limite do {model} até {date}",
  "Forked from conversation": "Fork da conversa",
  "Conversation fork": "Fork de conversa",
  "Open source conversation": "Abrir conversa de origem",
  "Created thread": "Thread criada",
  "Created thread{value}": "Thread criada{value}",
  "Open with default app": "Abrir com o app padrão",
  "Copy name": "Copiar nome",
  "Image controls": "Controles da imagem",
  "Zoom out": "Diminuir zoom",
  "Zoom in": "Aumentar zoom",
  "Fit to view": "Ajustar à tela",
  Reveal: "Revelar",
  "{name} was not found. The link names it without saying where it lives, and it is in none of these places:":
    "{name} não foi encontrado. O link cita o nome sem dizer onde fica, e ele não está em nenhum destes lugares:",
  "Ask the worker for its full path, or look in its worktree.":
    "Peça ao worker o caminho completo ou procure no worktree dele.",
  "This is a folder. Open it in the panel to browse it.":
    "Isto é uma pasta. Abra no painel para navegar.",
  "This is a folder, so there is nothing to read here.":
    "Isto é uma pasta, então não há nada para ler aqui.",
  "Use the project folder": "Usar a pasta do projeto",
  "Use worktree": "Usar worktree",
  "Current checkout": "Checkout atual",
  Branch: "Branch",
  Base: "Base",
  Path: "Caminho",
  "Worktree setup": "Configuração do worktree",
  Details: "Detalhes",
  "Open terminal": "Abrir terminal",
  "Work locally": "Trabalhar localmente",
  "{value}% zoom": "Zoom de {value}%",
  "Load earlier": "Carregar anteriores",
  Raw: "Bruto",
  Wrap: "Quebrar linhas",
  Collapse: "Recolher",
  Expand: "Expandir",
  "Couldn't copy. Select the text and copy it manually.":
    "Não foi possível copiar. Selecione o texto e copie manualmente.",
  "No projects yet. Create one or open a folder.":
    "Nenhum projeto ainda. Crie um ou abra uma pasta.",
  "Run this command on {where}?": "Executar este comando em {where}?",
  "Run this command?": "Executar este comando?",
  On: "Ativado",
  "Saving...": "Salvando...",
  "Sending...": "Enviando...",
  "Restoring...": "Restaurando...",
  "Continuing...": "Continuando...",
  " Press {shortcut} with a prompt in the composer to stash it.":
    " Pressione {shortcut} com um prompt no editor para guardá-lo.",
  "{host} in {cwd}": "{host} em {cwd}",
  "Toggle main sidebar": "Mostrar ou ocultar a barra lateral principal",
  "Toggle main sidebar ({shortcut})": "Mostrar ou ocultar a barra lateral principal ({shortcut})",
  "Projects and chats": "Projetos e chats",
  "Agents on this machine cannot see or control its desktop.":
    "Os agentes nesta máquina não podem ver nem controlar a área de trabalho dela.",
  "Project configuration includes user declarations and project overrides.":
    "A configuração do projeto inclui declarações do usuário e substituições do projeto.",
  "User configurations, plugins and folder-only Claude Code entries on this machine.":
    "Configurações de usuário, plugins e entradas do Claude Code exclusivas de pastas nesta máquina.",
  "Only the registered project root is inspected. ":
    "Somente a raiz registrada do projeto é inspecionada. ",
  "Select a project to inspect its project files and overrides. ":
    "Selecione um projeto para inspecionar os arquivos e substituições dele. ",
  "{label}: version {version}. Show details": "{label}: versão {version}. Mostrar detalhes",
  "{label}: not installed. Show details": "{label}: não instalado. Mostrar detalhes",
  "{label}: version unknown. Show details": "{label}: versão desconhecida. Mostrar detalhes",
  "Version unknown": "Versão desconhecida",
  "Versions unavailable": "Versões indisponíveis",
  Versions: "Versões",
  "Device tools": "Ferramentas de dispositivos",
  Required: "Exigida",
  Installed: "Instaladas",
  "Versions have not been checked.": "As versões ainda não foram verificadas.",
  "Managed by {owner}. Tools update automatically on this host when needed.":
    "Gerenciado por {owner}. As ferramentas são atualizadas automaticamente neste host quando necessário.",
  "Tools update automatically on this host when needed.":
    "As ferramentas são atualizadas automaticamente neste host quando necessário.",
  "Additional rules for this project. Global instructions are always included before these additions.":
    "Regras adicionais para este projeto. As instruções globais são sempre incluídas antes destes acréscimos.",
  "Your own rules, sent with every coordinator and worker request, on every provider, in every project on each selected environment. Empty by default.":
    "Suas próprias regras, enviadas com cada solicitação do coordenador e dos workers, em todos os provedores, em todos os projetos de cada ambiente selecionado. Vazio por padrão.",
  "Effective instructions for {label}": "Instruções efetivas para {label}",
  "Ask Google for {service}": "Pedir ao Google: {service}",
  "Edit shortcut for {command}: {shortcut}": "Editar atalho de {command}: {shortcut}",
  "Edit when clause for {command}": "Editar condição de {command}",
  "Paired machines a limited thread can move to, best first. The thread resumes there from its last checkpoint. A machine counts only when its account differs from the one that ran out, its usage is below the switch threshold, it is online, signed in to the provider, and its work grant covers this project.":
    "Máquinas pareadas para onde uma thread limitada pode ir, a melhor primeiro. A thread continua lá a partir do último checkpoint. Uma máquina só conta quando a conta dela é diferente da que esgotou, o uso está abaixo do limite de troca, ela está online, conectada ao provedor e a permissão de trabalho dela cobre este projeto.",
  "Which list a limited thread tries first: other machines, or this machine's fallback order. When nothing qualifies, the thread waits and the limit banner names the reason for each machine.":
    "Qual lista uma thread limitada tenta primeiro: outras máquinas ou a ordem de reserva desta máquina. Quando nada se qualifica, a thread espera e o aviso de limite informa o motivo de cada máquina.",
  "Count a machine whose provider reports no usage as having room. Off by default: a machine that may be on the same account, or near its limit, is skipped.":
    "Contar como disponível uma máquina cujo provedor não informa uso. Desativado por padrão: uma máquina que pode estar na mesma conta, ou perto do limite, é ignorada.",
  "{reason}. Choose another project to save, or turn the channel off. ":
    "{reason}. Escolha outro projeto para salvar ou desative o canal. ",
  "A personal assistant works best for everyday errands; a code project works for checking on builds from your phone.":
    "Um assistente pessoal funciona melhor para tarefas do dia a dia; um projeto de código serve para acompanhar builds pelo celular.",
  "A code project works for checking on builds from your phone.":
    "Um projeto de código serve para acompanhar builds pelo celular.",
  "Your models for regular, well-specified tasks in this project, best first. A new task starts on the first available one. With no fallback order, a thread that runs out continues down this list, each model on any provider that serves it, then hardest work.":
    "Seus modelos para tarefas comuns e bem definidas neste projeto, o melhor primeiro. Uma tarefa nova começa no primeiro disponível. Sem ordem de reserva, uma thread que esgota segue por esta lista, cada modelo em qualquer provedor que o ofereça, e depois pelo trabalho mais difícil.",
  "Your models for regular, well-specified tasks, best first. A new task starts on the first available one. With no fallback order, a thread that runs out continues down this list, each model on any provider that serves it, then hardest work. Projects can override it.":
    "Seus modelos para tarefas comuns e bem definidas, o melhor primeiro. Uma tarefa nova começa no primeiro disponível. Sem ordem de reserva, uma thread que esgota segue por esta lista, cada modelo em qualquer provedor que o ofereça, e depois pelo trabalho mais difícil. Os projetos podem substituir isso.",
  "Add model to everyday work": "Adicionar modelo ao trabalho do dia a dia",
  "Your best models for architecture, design, deep debugging and open-ended work in this project, best first. Hard tasks and the coordinator start on the first available one. With no fallback order, a thread that runs out continues down this list, then everyday work.":
    "Seus melhores modelos para arquitetura, design, depuração profunda e trabalho aberto neste projeto, o melhor primeiro. Tarefas difíceis e o coordenador começam no primeiro disponível. Sem ordem de reserva, uma thread que esgota segue por esta lista e depois pelo trabalho do dia a dia.",
  "Your best models for architecture, design, deep debugging and open-ended work, best first. Hard tasks and the coordinator start on the first available one. With no fallback order, a thread that runs out continues down this list, then everyday work. Projects can override it.":
    "Seus melhores modelos para arquitetura, design, depuração profunda e trabalho aberto, o melhor primeiro. Tarefas difíceis e o coordenador começam no primeiro disponível. Sem ordem de reserva, uma thread que esgota segue por esta lista e depois pelo trabalho do dia a dia. Os projetos podem substituir isso.",
  "Add model to hardest work": "Adicionar modelo ao trabalho mais difícil",
  "Rules learned from your feedback in this project, or recorded by the coordinator. Matching prefer rules are tried first; avoid rules are skipped.":
    "Regras aprendidas com seu feedback neste projeto, ou registradas pelo coordenador. As regras de preferir correspondentes são tentadas primeiro; as regras de evitar são ignoradas.",
  "Rules learned from your feedback, or recorded by the coordinator. Matching prefer rules are tried first; avoid rules are skipped.":
    "Regras aprendidas com seu feedback, ou registradas pelo coordenador. As regras de preferir correspondentes são tentadas primeiro; as regras de evitar são ignoradas.",
  "Alerts on this device from connected machines while a SpecWithCode window is open or minimized. No mobile app needed.":
    "Alertas de máquinas conectadas neste dispositivo enquanto uma janela do SpecWithCode está aberta ou minimizada. Não precisa do app móvel.",
  "Alerts on this device from connected machines while this browser page is open. Closing it stops delivery.":
    "Alertas de máquinas conectadas neste dispositivo enquanto esta página do navegador está aberta. Fechá-la interrompe a entrega.",
  "This window cannot create pairing codes. Quit and reopen SpecWithCode so it signs in with full access to this computer.":
    "Esta janela não pode criar códigos de pareamento. Feche e reabra o SpecWithCode para que ele entre com acesso total a este computador.",
  "Selected environment: local tracing on; external diagnostic export configured.":
    "Ambiente selecionado: rastreamento local ativado; exportação externa de diagnóstico configurada.",
  "Selected environment: local tracing on; external diagnostic export off.":
    "Ambiente selecionado: rastreamento local ativado; exportação externa de diagnóstico desativada.",
  "Selected environment: local tracing off; external diagnostic export configured.":
    "Ambiente selecionado: rastreamento local desativado; exportação externa de diagnóstico configurada.",
  "Selected environment: local tracing off; external diagnostic export off.":
    "Ambiente selecionado: rastreamento local desativado; exportação externa de diagnóstico desativada.",
  "Thread and worker model": "Modelo de threads e workers",
  "New threads in this project, and every worker started here without a named model. Model lanes and Auto apply only when this is unset; a worker moved off it at a usage limit is marked on its thread.":
    "Novas threads neste projeto e cada worker iniciado aqui sem um modelo indicado. As faixas de modelo e o Auto só se aplicam quando isto não está definido; um worker tirado dele por um limite de uso fica marcado na sua thread.",
  "Default model for new threads. Projects can override it.":
    "Modelo padrão para novas threads. Os projetos podem substituí-lo.",
  "Permissions for all existing and future chats in this project. Active provider turns finish before restarting. App approvals remain separate.":
    "Permissões para todos os chats atuais e futuros neste projeto. Os turnos ativos do provedor terminam antes de reiniciar. As aprovações de apps continuam separadas.",
  "Default permissions for new threads. Projects can override them.":
    "Permissões padrão para novas threads. Os projetos podem substituí-las.",
  "How new worktrees in this project populate git submodules.":
    "Como as novas worktrees deste projeto preenchem os submódulos git.",
  "How new worktrees populate git submodules. Projects and their specweave-studio.json can override it.":
    "Como as novas worktrees preenchem os submódulos git. Os projetos e o specweave-studio.json deles podem substituir isso.",
  "Fetches this project's upstream refs when SpecWithCode starts. Use Pull to update the checkout.":
    "Busca as referências upstream deste projeto quando o SpecWithCode inicia. Use Pull para atualizar a cópia de trabalho.",
  "Fetches upstream refs when SpecWithCode starts. Use Pull to update checkouts. Projects can override it.":
    "Busca as referências upstream quando o SpecWithCode inicia. Use Pull para atualizar as cópias de trabalho. Os projetos podem substituir isso.",
  "When a thread in its own worktree finishes, with nothing queued, its branch targets this repository's default branch. Merging waits for required checks and branch protection; nothing is force-pushed.":
    "Quando uma thread na própria worktree termina sem nada na fila, o branch dela aponta para o branch padrão deste repositório. O merge espera as verificações obrigatórias e a proteção de branch; nada recebe force-push.",
  "When a thread in its own worktree finishes, with nothing queued, its branch targets the repository's default branch. Merging waits for required checks and branch protection; nothing is force-pushed. New projects start on Open PR and auto-merge.":
    "Quando uma thread na própria worktree termina sem nada na fila, o branch dela aponta para o branch padrão do repositório. O merge espera as verificações obrigatórias e a proteção de branch; nada recebe force-push. Novos projetos começam com Abrir PR e merge automático.",
  "Pull requests in this project start with this method.":
    "Os pull requests deste projeto começam com este método.",
  "Pull requests start with this method. Last selected reuses whatever you chose most recently on this device.":
    "Os pull requests começam com este método. Último selecionado reutiliza o que você escolheu mais recentemente neste dispositivo.",
  "Allow agents in this project to use the shared browser. Applies when the agent session next starts.":
    "Permitir que os agentes deste projeto usem o navegador compartilhado. Vale quando a sessão do agente iniciar de novo.",
  "Allow agents to use the shared browser. Projects can override it.":
    "Permitir que os agentes usem o navegador compartilhado. Os projetos podem substituir isso.",
  "Let agents on this machine, in every project and with every provider, see and control its desktop through the SpecWithCode app, for System Settings and other native apps. Available on macOS only for now; Windows and Linux are not supported yet. macOS needs Screen Recording and Accessibility for SpecWithCode; allow them below. Applies when an agent session next starts.":
    "Permite que os agentes desta máquina, em todos os projetos e com todos os provedores, vejam e controlem a área de trabalho dela pelo app SpecWithCode, para os Ajustes do Sistema e outros apps nativos. Por enquanto disponível só no macOS; Windows e Linux ainda não são compatíveis. O macOS precisa de Gravação de Tela e Acessibilidade para o SpecWithCode; permita abaixo. Vale quando uma sessão de agente iniciar de novo.",
  "The SpecWithCode browser profile this project's agents open pages in, with its saved logins. Isolated tabs keep no logins.":
    "O perfil de navegador do SpecWithCode em que os agentes deste projeto abrem páginas, com os logins salvos dele. Abas isoladas não guardam logins.",
  "The SpecWithCode browser profile agents open pages in, with its saved logins. Projects can choose their own.":
    "O perfil de navegador do SpecWithCode em que os agentes abrem páginas, com os logins salvos dele. Os projetos podem escolher o próprio.",
  "Change accent color for {name}": "Alterar cor de destaque de {name}",
  "Add accent color for {name}": "Adicionar cor de destaque a {name}",
  "{summary} · {count} project override": "{summary} · {count} substituição em projeto",
  "{summary} · {count} project overrides": "{summary} · {count} substituições em projetos",
  "{summary}. Show where this value comes from": "{summary}. Mostrar de onde vem este valor",
  "Choose how much agent work threads and project coordinators show; agents write the same either way. {detail}.":
    "Escolha quanto do trabalho dos agentes as threads e os coordenadores de projeto mostram; os agentes escrevem o mesmo de qualquer forma. {detail}.",
  "Queue follow-ups while the agent runs or steer the current run. Press {modifier} + Enter for single-line prompts or {modifier} + Shift + Enter for multiline prompts to do the opposite for one message.":
    "Coloque mensagens de acompanhamento na fila enquanto o agente trabalha ou direcione a execução atual. Pressione {modifier} + Enter para prompts de uma linha ou {modifier} + Shift + Enter para prompts de várias linhas para fazer o contrário em uma mensagem.",
  "Queue follow-ups while the agent runs or steer the current run. Press {shortcut} + Enter to do the opposite for one message.":
    "Coloque mensagens de acompanhamento na fila enquanto o agente trabalha ou direcione a execução atual. Pressione {shortcut} + Enter para fazer o contrário em uma mensagem.",
  'Leave empty to use "~/" when the Add Project browser opens.':
    'Deixe vazio para usar "~/" quando o navegador de Adicionar projeto abrir.',
  "Inspect processes, resource use, and logs on this environment.":
    "Inspecione processos, uso de recursos e logs neste ambiente.",
  "Inspect processes, resource use, and logs on one environment at a time.":
    "Inspecione processos, uso de recursos e logs de um ambiente por vez.",
  "Support for {label} is coming soon.": "O suporte a {label} chega em breve.",
  "Not available on this server: {hint}": "Indisponível neste servidor: {hint}",
  as: "como",
  "Available. {hint}": "Disponível. {hint}",
  "Every {label} host is turned off.": "Todos os hosts do {label} estão desativados.",
  "{label} is not authenticated on this server. Sign in or configure credentials using the {tool} tool on the server host to enable change request features.":
    "{label} não está autenticado neste servidor. Entre ou configure credenciais com a ferramenta {tool} no host do servidor para ativar os recursos de solicitações de mudança.",
  "Could not verify {label}. {detail}": "Não foi possível verificar {label}. {detail}",
  "Open Settings > Machines > SpecWithCode Connect there, or run this command. Any Connect account works. This machine does not need to be signed in.":
    "Lá, abra Configurações > Máquinas > SpecWithCode Connect ou execute este comando. Qualquer conta do Connect serve. Esta máquina não precisa estar conectada.",
  "There, choose Join one of your machines under Settings > Machines and enter this machine’s ID:":
    "Lá, escolha Conecte-se a uma das suas máquinas em Configurações > Máquinas e informe o ID desta máquina:",
  "Picks the model for this project's delegated workers by what the task needs: routine work such as translation, transcripts or a first animation draft can run on a cheaper model, while final code, review and design stay on a strong one. A model named for a thread always wins. Decided by rules, without a model call.":
    "Escolhe o modelo para os workers delegados deste projeto conforme o que a tarefa precisa: trabalho de rotina como tradução, transcrições ou um primeiro rascunho de animação pode rodar em um modelo mais barato, enquanto o código final, a revisão e o design ficam em um modelo forte. Um modelo indicado para uma thread sempre prevalece. Decidido por regras, sem chamar um modelo.",
  "Picks the model for delegated workers by what the task needs: routine work such as translation, transcripts or a first animation draft can run on a cheaper model, while final code, review and design stay on a strong one. A model named for a thread always wins. Decided by rules, without a model call. Projects can override it.":
    "Escolhe o modelo para os workers delegados conforme o que a tarefa precisa: trabalho de rotina como tradução, transcrições ou um primeiro rascunho de animação pode rodar em um modelo mais barato, enquanto o código final, a revisão e o design ficam em um modelo forte. Um modelo indicado para uma thread sempre prevalece. Decidido por regras, sem chamar um modelo. Os projetos podem substituir isso.",
  "the environment": "o ambiente",
  "Mixed across selected environments": "Diferente entre os ambientes selecionados",
  "Overridden for this project": "Substituído para este projeto",
  "Inherited from the repository's specweave-studio.json":
    "Herdado do specweave-studio.json do repositório",
  "Inherited from {source}": "Herdado de: {source}",
  "Set on the environment": "Definido no ambiente",
  "Built-in default": "Padrão integrado",
  "Hosts & capacity": "Hosts e capacidade",
  "Manage connections": "Gerenciar conexões",
  "Independent capacity unknown": "Capacidade independente desconhecida",
  "{count} verified quota pool": "{count} pool de cota verificado",
  "{count} verified quota pools": "{count} pools de cota verificados",
  "{eligible} eligible · {unknownPools} unverified":
    "{eligible} elegíveis · {unknownPools} não verificados",
  "Hosts and prepared slots do not create additional subscriptions.":
    "Hosts e slots preparados não criam assinaturas adicionais.",
  "Eligible profiles map to a verified quota pool. Hosts and prepared slots do not create additional subscriptions.":
    "Perfis elegíveis correspondem a um pool de cota verificado. Hosts e slots preparados não criam assinaturas adicionais.",
  "Connect a host.": "Conecte um host.",
  "Add a private pairing connection to see its native sessions and observed capacity.":
    "Adicione uma conexão de pareamento privada para ver as sessões nativas dela e a capacidade observada.",
  "Open Connections": "Abrir Conexões",
  "This action could not be completed. Check the connection or its permissions.":
    "Não foi possível concluir esta ação. Verifique a conexão ou as permissões dela.",
  "Reconnect this host to observe current capacity.":
    "Reconecte este host para observar a capacidade atual.",
  "Capacity read failed or was denied. No available capacity is assumed.":
    "A leitura de capacidade falhou ou foi negada. Nenhuma capacidade disponível é presumida.",
  "The local Switch service is unavailable. Start Switch on this machine, then choose Refresh observations.":
    "O serviço Switch local está indisponível. Inicie o Switch nesta máquina e depois escolha “Atualizar observações”.",
  "The local Switch service timed out. Choose Refresh observations to try again. If it keeps timing out, restart Switch on this machine.":
    "O serviço Switch local excedeu o tempo limite. Escolha “Atualizar observações” para tentar de novo. Se o tempo limite continuar sendo excedido, reinicie o Switch nesta máquina.",
  "The local Switch response could not be verified. Update Switch on this machine, then choose Refresh observations.":
    "Não foi possível verificar a resposta do serviço Switch local. Atualize o Switch nesta máquina e depois escolha “Atualizar observações”.",
  "No providers signed in yet.": "Nenhum provedor conectado ainda.",
  "Set up providers": "Configurar provedores",
  "Capacity is unavailable with this connection’s session read permission.":
    "A capacidade está indisponível com a permissão de leitura de sessões desta conexão.",
  "Client not supported": "Cliente incompatível",
  "Reading host-local observations…": "Lendo observações locais do host…",
  "No native profiles were reported.": "Nenhum perfil nativo foi informado.",
  "Show {value} more prepared profiles": "Mostrar mais {value} perfis preparados",
  "Show primary profiles": "Mostrar perfis principais",
  "Capacity policy": "Política de capacidade",
  "No eligible native instance for this policy.":
    "Nenhuma instância nativa elegível para esta política.",
  "How selection works": "Como a seleção funciona",
  "{value} {value2} Applies to new sessions. Existing sessions keep their account and provider to preserve cache affinity.":
    "{value} {value2} Vale para novas sessões. As sessões existentes mantêm a conta e o provedor para preservar a afinidade de cache.",
  "Use eligible quota that resets soonest; equal resets prefer the one with less left.":
    "Usar a cota elegível que reinicia primeiro; com reinícios iguais, prefere a que tem menos sobrando.",
  "Use the eligible quota with the least left first.":
    "Usar primeiro a cota elegível com menos sobrando.",
  "Use the eligible quota with the most left first.":
    "Usar primeiro a cota elegível com mais sobrando.",
  "A pinned account waits if it is unavailable.":
    "Uma conta fixada espera se estiver indisponível.",
  "Selection is automatic.": "A seleção é automática.",
  "Draft using capacity policy": "Rascunho com a política de capacidade",
  "Return to Automatic": "Voltar para Automático",
  "Refresh observations": "Atualizar observações",
  "Provider spend control blocks new work":
    "O controle de gastos do provedor bloqueia trabalho novo",
  "Not observed": "Não observado",
  " · pool verified": " · pool verificado",
  " · pool unverified": " · pool não verificado",
  "Spend limit reached": "Limite de gastos atingido",
  "Provider allows new work": "O provedor permite trabalho novo",
  "Included usage unavailable": "Uso incluído indisponível",
  "Provider allowance unknown": "Franquia do provedor desconhecida",
  " · provider reported a limit": " · o provedor informou um limite",
  "Banked resets unknown": "Reinícios acumulados desconhecidos",
  "No supported quota observation": "Nenhuma observação de cota compatível",
  "Pool identity unknown": "Identidade do pool desconhecida",
  "Open native draft": "Abrir rascunho nativo",
  Preferred: "Preferido",
  Prefer: "Preferir",
  Unknown: "Desconhecido",
  "Resets {value}": "Reinicia {value}",
  "This capacity choice is no longer available. Refresh observations or check the host connection and permissions, then choose again.":
    "Esta escolha de capacidade não está mais disponível. Atualize as observações ou verifique a conexão do host e as permissões e escolha de novo.",
  "The draft could not be opened. Reconnect the host or check the project, then try again.":
    "Não foi possível abrir o rascunho. Reconecte o host ou verifique o projeto e tente de novo.",
  "Private workspace": "Espaço de trabalho privado",
  Connections: "Conexões",
  "New session": "Nova sessão",
  "The project’s native provider and permission settings apply.":
    "Valem as configurações nativas de provedor e permissões do projeto.",
  "No connected project is available with this connection’s operating permission. {link} or {link2}.":
    "Nenhum projeto conectado está disponível com a permissão de operação desta conexão. {link} ou {link2}.",
  "Choose a registered project…": "Escolha um projeto registrado…",
  "Opening…": "Abrindo…",
  "A clear desk.": "Mesa limpa.",
  "Add your first project.": "Adicione seu primeiro projeto.",
  "Untitled session": "Sessão sem título",
  "Project unavailable": "Projeto indisponível",
  "What you can do": "O que você pode fazer",
  "{done} of {total} done": "{done} de {total} concluídos",
  "Dismiss What you can do": "Dispensar O que você pode fazer",
  "Toggle Sidebar": "Mostrar ou ocultar a barra lateral",
  "Resize Sidebar": "Redimensionar a barra lateral",
  "Drag to resize sidebar": "Arraste para redimensionar a barra lateral",
  "Each paragraph or code block appears as soon as it is complete.":
    "Cada parágrafo ou bloco de código aparece assim que fica completo.",
  "Text appears once the agent finishes its turn.":
    "O texto aparece quando o agente termina o turno.",
  "Suggest a next prompt after each reply: Claude's own, or one written by the text generation model for other providers. Press Tab to use it.":
    "Sugerir um próximo prompt após cada resposta: o do próprio Claude, ou um escrito pelo modelo de geração de texto para outros provedores. Pressione Tab para usá-lo.",
  "Suggest a next prompt only when Claude sends one with its reply. Press Tab to use it.":
    "Sugerir um próximo prompt só quando o Claude envia um com a resposta. Pressione Tab para usá-lo.",
  "Never suggest a next prompt.": "Nunca sugerir um próximo prompt.",
  "Pauses probes for idle clients, locked hosts, or low power mode.":
    "Pausa as sondagens para clientes ociosos, hosts bloqueados ou modo de economia de energia.",
  "Allows scoped background probes while any subscribed client remains connected.":
    "Permite sondagens em segundo plano limitadas enquanto algum cliente inscrito estiver conectado.",
  "Also pauses background probes when the host or client is on battery.":
    "Também pausa as sondagens em segundo plano quando o host ou o cliente está na bateria.",
  "Hide thinking, tool runs and in-between messages; one line per turn, opened on click":
    "Ocultar raciocínio, execuções de ferramentas e mensagens intermediárias; uma linha por turno, aberta ao clicar",
  "Fold finished turns and tool groups": "Recolher turnos concluídos e grupos de ferramentas",
  "Open every turn, tool call and thought": "Abrir cada turno, chamada de ferramenta e pensamento",
  "In each project, matches recent change descriptions and change request titles.":
    "Em cada projeto, segue as descrições de mudanças e os títulos de solicitações de mudança recentes.",
  "Use Conventional Commit prefixes and keep change request text concise.":
    "Usar prefixos de Conventional Commits e manter conciso o texto das solicitações de mudança.",
  "Use your instructions for change descriptions and change requests in every project.":
    "Usar suas instruções para descrições de mudanças e solicitações de mudança em todos os projetos.",
  "Network settings are managed where this server runs.":
    "As configurações de rede são gerenciadas onde este servidor roda.",
  "Bound to this machine. Private HTTPS and SSH tunnels can still provide remote access.":
    "Vinculado a esta máquina. Túneis HTTPS privados e SSH ainda podem dar acesso remoto.",
  "Remote connections are enabled. Pairing is required for access.":
    "As conexões remotas estão ativadas. O pareamento é necessário para o acesso.",
  "Check the server launch settings for its listener address.":
    "Verifique as configurações de inicialização do servidor para saber o endereço de escuta.",
  "Automatic capture isn't available here. Choose a window instead.":
    "A captura automática não está disponível aqui. Escolha uma janela.",
  "Capture a window and attach it to your current draft.":
    "Capture uma janela e anexe ao seu rascunho atual.",
  "This desktop only provides a screenshot.":
    "Esta área de trabalho só fornece uma captura de tela.",
  "Update the desktop app to use snapshots.": "Atualize o app desktop para usar capturas.",
  "Unknown — this environment does not report its usage collection settings.":
    "Desconhecido — este ambiente não informa as configurações de coleta de uso.",
  "On — usage events are enabled for a configured destination.":
    "Ativado — os eventos de uso estão ativados para um destino configurado.",
  "Unknown — collection configuration is incomplete.":
    "Desconhecido — a configuração de coleta está incompleta.",
  "Off — a destination is configured, but collection is disabled.":
    "Desativado — há um destino configurado, mas a coleta está desativada.",
  "Off — no analytics destination is configured.":
    "Desativado — nenhum destino de análise está configurado.",
  "Account not reported": "Conta não informada",
  "Apps allowed on this machine": "Apps permitidos nesta máquina",
  "No apps allowed on this machine yet. When an agent asks to use an app, choose Always on this machine to stop it asking again.":
    "Ainda não há apps permitidos nesta máquina. Quando um agente pedir para usar um app, escolha Sempre nesta máquina para que ele não pergunte de novo.",
  "Devices allowed on this machine": "Dispositivos permitidos nesta máquina",
  "No devices allowed on this machine yet. When an agent asks to use a device, choose Always on this machine to stop it asking again.":
    "Ainda não há dispositivos permitidos nesta máquina. Quando um agente pedir para usar um dispositivo, escolha Sempre nesta máquina para que ele não pergunte de novo.",
  "Enable this environment to open simulators and emulators, whether they run here or on a remote device host.":
    "Permite que este ambiente abra simuladores e emuladores, rodando aqui ou em um host de dispositivos remoto.",
  "Allow new agent sessions in this environment to start and control local and remote devices, with required tools set up automatically.":
    "Permite que novas sessões de agente neste ambiente iniciem e controlem dispositivos locais e remotos, com as ferramentas necessárias configuradas automaticamente.",
  "Each AI tool keeps its own MCP list, so a server enabled in Claude Code is not available in Codex until it is added there too.":
    "Cada ferramenta de IA mantém a própria lista de MCP, então um servidor ativado no Claude Code não fica disponível no Codex até ser adicionado lá também.",
  "Claude Code loads these only when it runs in that folder. Other folders, projects and providers do not get them. They are stored in your ~/.claude.json.":
    "O Claude Code só carrega estes quando roda nessa pasta. Outras pastas, projetos e provedores não os recebem. Eles ficam no seu ~/.claude.json.",
  "Codex user config.toml": "config.toml de usuário do Codex",
  "Project .codex/config.toml": ".codex/config.toml do projeto",
  "Codex plugins": "Plugins do Codex",
  "Claude user .claude.json": ".claude.json de usuário do Claude",
  "This folder's entry in ~/.claude.json": "Entrada desta pasta em ~/.claude.json",
  "Folder-only entries in ~/.claude.json": "Entradas exclusivas de pastas em ~/.claude.json",
  "Project .mcp.json": ".mcp.json do projeto",
  "Claude Code plugins": "Plugins do Claude Code",
  "Claude user settings.json": "settings.json de usuário do Claude",
  "Native configuration": "Configuração nativa",
  "This agent is unavailable on this machine.": "Este agente está indisponível nesta máquina.",
  "Connect an agent": "Conecte um agente",
  "Sign in to Claude, Codex or another provider.":
    "Entre no Claude, no Codex ou em outro provedor.",
  "Open Providers": "Abrir Provedores",
  "Point SpecWithCode at a folder or repository.":
    "Aponte o SpecWithCode para uma pasta ou repositório.",
  "Start a session": "Inicie uma sessão",
  "Describe a task and an agent works on it.": "Descreva uma tarefa e um agente trabalha nela.",
  "Set up a routine": "Configure uma rotina",
  "Run a task on a schedule, without asking each time.":
    "Execute uma tarefa em uma programação, sem perguntar toda vez.",
  "Open Routines": "Abrir Rotinas",
  "Add another machine": "Adicione outra máquina",
  "See it from here, then let agents work on it.":
    "Veja daqui e depois deixe os agentes trabalharem nela.",
  "Open Machines": "Abrir Máquinas",
  "Agent device": "Dispositivo do agente",
  Gmail: "Gmail",
  Calendar: "Agenda",
  Drive: "Drive",
  "Gmail drafts": "Rascunhos do Gmail",
  "Keybinding for {command}": "Atalho de {command}",
  "Actions for {command}": "Ações de {command}",
  "No models reported yet. Refresh provider status after completing setup.":
    "Nenhum modelo informado ainda. Atualize o status do provedor depois de concluir a configuração.",
  "Pinned: {account} · ": "Fixada: {account} · ",
  "Recommended: {label} · next reset {time}": "Recomendado: {label} · próximo reinício {time}",
  "Recommended: {label} · next reset unknown":
    "Recomendado: {label} · próximo reinício desconhecido",
  "{count} banked reset": "{count} reinício acumulado",
  "{count} banked resets": "{count} reinícios acumulados",
  " · next expires {time}": " · próximo vencimento {time}",
  "Manual observation · {time}": "Observação manual · {time}",
  "Native observation · {time}": "Observação nativa · {time}",
  " · stale": " · desatualizado",
  "Pool identity verified · {time}": "Identidade do pool verificada · {time}",
  "{left}% left": "{left}% restante",
  "limit reached": "limite atingido",
  " · last observed": " · última observação",
  "Time unknown": "Horário desconhecido",
  "Just now": "Agora mesmo",
  "{count}m ago": "há {count} min",
  "{count}h ago": "há {count} h",
  "{count}d ago": "há {count} d",
  "Native instance: {instance} · {model}": "Instância nativa: {instance} · {model}",
  "No project, not available here": "Sem projeto, indisponível aqui",
  "Archived project, not available here": "Projeto arquivado, indisponível aqui",
  "Automated project, not available here": "Projeto automatizado, indisponível aqui",
  "Not a code project, not available here": "Não é um projeto de código, indisponível aqui",
  "Could not load the apps allowed on this machine.":
    "Não foi possível carregar os apps permitidos nesta máquina.",
  "Could not load the devices allowed on this machine.":
    "Não foi possível carregar os dispositivos permitidos nesta máquina.",
  "Project .claude/settings.json": ".claude/settings.json do projeto",
  "Project .claude/settings.local.json": ".claude/settings.local.json do projeto",
  "Signed in": "Conectado",
  "Not reported": "Não informado",
  "Set up here": "Configurar aqui",
  "Percy is the same on each machine where you turned it on. A chat stays on the machine it was started on.":
    "O Percy é o mesmo em cada máquina onde você o ativou. Um chat fica na máquina em que foi iniciado.",
  "This assistant lives on {name}.": "Este assistente fica em {name}.",
  "Open this machine's assistant": "Abrir o assistente desta máquina",
  "Optional. Reach this computer from your phone and other machines.":
    "Opcional. Acesse este computador pelo celular e por outras máquinas.",
  "Sign-in did not load": "O login não carregou",
  "Connect sign-in did not load, so check this computer's network.":
    "O login do Connect não carregou; verifique a rede deste computador.",
  "You can add a computer with a pairing link instead.":
    "Você pode adicionar um computador com um link de pareamento.",
  "Continue without an agent": "Continuar sem agente",
  "Checking which agents can run…": "Verificando quais agentes podem rodar…",
  "No agent is ready yet, so chats will not start. Sign in or install one above.":
    "Nenhum agente está pronto ainda, então os chats não vão iniciar. Entre ou instale um acima.",
  "Ready: {agents}.": "Pronto: {agents}.",
  "Could not confirm {agents}; your first chat will tell.":
    "Não foi possível confirmar {agents}; seu primeiro chat vai dizer.",
  "Nothing is ready on {machines}, so chats there will not start.":
    "Nada está pronto em {machines}, então os chats lá não vão iniciar.",
  "{agent} on {machine}": "{agent} em {machine}",
  "Catching up": "Atualizando",
  "Chats that need you": "Chats que precisam de você",
  "Chats that need you or are working are listed above.":
    "Os chats que precisam de você ou estão em andamento aparecem acima.",
  "Chats you start or continue show here while they work.":
    "Os chats que você inicia ou continua aparecem aqui enquanto trabalham.",
  "Check connection": "Verificar conexão",
  "Choose New chat above. Plans, approvals and checkpoints stay with the chat.":
    "Escolha Novo chat acima. Planos, aprovações e checkpoints ficam com o chat.",
  "Connect this machine or another one in Connections.":
    "Conecte esta máquina ou outra em Conexões.",
  "Connection settings for {machine}": "Configurações de conexão de {machine}",
  "Each connected machine reports its chats.": "Cada máquina conectada informa seus chats.",
  Earlier: "Anteriores",
  "Filter chats": "Filtrar chats",
  "New chat in {project}": "Novo chat em {project}",
  "No approvals, questions or plans reported by connected machines need a decision.":
    "Nenhuma aprovação, pergunta ou plano informado pelas máquinas conectadas precisa de decisão.",
  "No chats match.": "Nenhum chat corresponde.",
  "No finished chats yet.": "Nenhum chat concluído ainda.",
  "No other open chats.": "Nenhum outro chat aberto.",
  "None working": "Nenhum em andamento",
  "Nothing is running.": "Nada em execução.",
  "Nothing needs you": "Nada precisa de você",
  "Project and machine": "Projeto e máquina",
  "Projects and machines": "Projetos e máquinas",
  "Reading your chats…": "Lendo seus chats…",
  Recent: "Recentes",
  Reconnecting: "Reconectando",
  "Register a folder on a connected machine to start chats in it.":
    "Registre uma pasta em uma máquina conectada para iniciar chats nela.",
  "Show all {count}": "Mostrar todos os {count}",
  "Show only chats that need you in {project}":
    "Mostrar só os chats que precisam de você em {project}",
  "Showing chats in {name}": "Chats em {name}",
  "Showing chats on {name}": "Chats em {name}",
  "Some machines are still reporting, so these counts may be incomplete.":
    "Algumas máquinas ainda estão informando, então estas contagens podem estar incompletas.",
  "The next chat starts here.": "O próximo chat começa aqui.",
  "This device is offline. Saved chats may be out of date; reconnect before starting work.":
    "Este dispositivo está offline. Os chats salvos podem estar desatualizados; reconecte antes de começar.",
  "Try a shorter name, or switch between Open and Done.":
    "Tente um nome mais curto ou alterne entre Abertos e Concluídos.",
  move: "mover",
  open: "abrir",
  "this machine": "esta máquina",
  "{count} chat": "{count} chat",
  "{count} chats": "{count} chats",
  "{count} machine": "{count} máquina",
  "{count} machines": "{count} máquinas",
  "{count} project": "{count} projeto",
  "{count} projects": "{count} projetos",
  "{count} working": "{count} em andamento",
  "{em} need you": "{em} precisam de você",
  "{em} needs you": "{em} precisa de você",
  "{machines} are not current, so their chats may be missing from these counts.":
    "{machines} não estão atualizadas, então os chats delas podem faltar nestas contagens.",
  "{machine} is {status}, so its chats may be missing from these counts.":
    "{machine}: {status}, então os chats dela podem faltar nestas contagens.",
  "{shown} of {total}": "{shown} de {total}",
  "{working} · {chats} in {projects} on {machines}":
    "{working} · {chats} em {projects} em {machines}",
  "Access requested": "Acesso solicitado",
  "Answer needed": "Resposta necessária",
  "Approval requested": "Aprovação solicitada",
  "No recent activity": "Sem atividade recente",
  "Plan ready to review": "Plano pronto para revisão",
  "Queued messages held": "Mensagens na fila retidas",
  "Queue held": "Fila retida",
  "Reply needed": "Retorno necessário",
  "Sign-in needed": "Login necessário",
  "Usage limit reached": "Limite de uso atingido",
  "Each new thread gets its own branch and worktree, so parallel threads never share a checkout. Off: threads work in the project folder.":
    "Cada nova thread recebe sua própria branch e worktree, então threads em paralelo nunca compartilham um checkout. Desativado: as threads trabalham na pasta do projeto.",
  "Adding a machine to this one?": "Vai adicionar uma máquina a esta?",
  "Agents on {here} already start work on {machines}. A line made here lets the machine you pick start work on {here}. To add a new machine to {here} instead, open SpecWithCode on the new machine, choose Join one of your machines there and paste its line here under Add a machine.":
    "Os agentes de {here} já iniciam trabalho em {machines}. Uma linha gerada aqui permite que a máquina escolhida inicie trabalho em {here}. Para adicionar uma máquina nova a {here}, abra o SpecWithCode na máquina nova, escolha lá “Conecte-se a uma das suas máquinas” e cole a linha dela aqui, em “Adicionar máquina”.",
  "Agents here already start work on {machines}. A line made here lets the machine you pick start work on this one. To add a new machine to this one instead, open SpecWithCode on the new machine, choose Join one of your machines there and paste its line here under Add a machine.":
    "Os agentes desta máquina já iniciam trabalho em {machines}. Uma linha gerada aqui permite que a máquina escolhida inicie trabalho nesta. Para adicionar uma máquina nova a esta, abra o SpecWithCode na máquina nova, escolha lá “Conecte-se a uma das suas máquinas” e cole a linha dela aqui, em “Adicionar máquina”.",
  "{count} more": "mais {count}",
  "The app updates when idle if enabled below, or the next time you quit it. The service updates once no session is working. With “Pause running work for updates” on, running work pauses for it after the wait below and continues after the update. Off means you install from here.":
    "O app é atualizado quando ocioso, se isso estiver ativado abaixo, ou na próxima vez que você o fechar. O serviço é atualizado quando nenhuma sessão está trabalhando. Com “Pausar trabalho em andamento para atualizar” ligado, o trabalho em andamento pausa para ele depois da espera abaixo e continua após a atualização. Desligado significa que você instala por aqui.",
  "Applies once “Pause running work for updates” is on: how long an automatic update of the SpecWithCode service waits for running work. Then the running turns pause, the service updates, and they continue where they left off. Later in the sidebar waits another hour.":
    "Vale quando “Pausar trabalho em andamento para atualizar” está ligado: quanto tempo uma atualização automática do serviço do SpecWithCode espera pelo trabalho em andamento. Depois, os turnos em andamento pausam, o serviço é atualizado e eles continuam de onde pararam. Depois, na barra lateral, espera mais uma hora.",
  "Pause running work for updates": "Pausar trabalho em andamento para atualizar",
  "After the wait set in “Pause running work after”, running turns pause, the update installs, and they continue where they left off.":
    "Depois da espera definida em “Pausar trabalho em andamento após”, os turnos em andamento pausam, a atualização é instalada e eles continuam de onde pararam.",
  "After 30 minutes of waiting, running turns pause, the update installs, and they continue where they left off.":
    "Depois de 30 minutos de espera, os turnos em andamento pausam, a atualização é instalada e eles continuam de onde pararam.",
  "After the wait, running turns pause, the update installs, and they continue where they left off. On a Mac the wait is “Pause running work after”; on Linux it is 30 minutes.":
    "Depois da espera, os turnos em andamento pausam, a atualização é instalada e eles continuam de onde pararam. Num Mac a espera é “Pausar trabalho em andamento após”; no Linux são 30 minutos.",
  "An update waits until {machine} has no running work, however long that takes. Update now still installs right away.":
    "Uma atualização espera até {machine} não ter trabalho em andamento, leve o tempo que levar. Atualizar agora continua instalando na hora.",
  "An update waits up to 30 minutes for {machine} to have no running work. If it is still busy then, {machine} stays on its version until the next update. Update now still installs right away.":
    "Uma atualização espera até 30 minutos para {machine} não ter trabalho em andamento. Se ainda estiver ocupado, {machine} fica na versão atual até a próxima atualização. Atualizar agora continua instalando na hora.",
  "An update waits for {machine} to have no running work. A Mac keeps waiting as long as that takes; a Linux machine waits up to 30 minutes and, if still busy, stays on its version until the next update. Update now still installs right away.":
    "Uma atualização espera até {machine} não ter trabalho em andamento. Um Mac espera o tempo que for preciso; uma máquina Linux espera até 30 minutos e, se ainda estiver ocupada, fica na versão atual até a próxima atualização. Atualizar agora continua instalando na hora.",
  "Has no effect on {machine} while “Continue threads after restarts” is off there: paused turns would not continue, so updates wait for quiet. Turn that on in Settings > General.":
    "Não tem efeito em {machine} enquanto “Continuar threads após reiniciar” estiver desligado lá: turnos pausados não continuariam, então as atualizações esperam o trabalho acabar. Ligue isso em Configurações > Geral.",
  "{machine} is unreachable, so this setting cannot be changed now.":
    "{machine} está inacessível, então esta configuração não pode ser alterada agora.",
  "This connection cannot change settings on {machine}.":
    "Esta conexão não pode alterar configurações em {machine}.",
  "Could not save update settings": "Não foi possível salvar as configurações de atualização",
  "The change could not be confirmed on {machine}. The switch shows what {machine} reports.":
    "Não foi possível confirmar a alteração em {machine}. O interruptor mostra o que {machine} informa.",
  "{machine} runs a SpecWithCode version without this setting. Update {machine} first.":
    "{machine} usa uma versão do SpecWithCode sem esta configuração. Atualize {machine} primeiro.",
  "{name} can only run a project it has a copy of. Open a project on this machine first, then add it to {name} here.":
    "{name} só pode executar um projeto do qual tem uma cópia. Abra primeiro um projeto nesta máquina e depois adicione-o a {name} aqui.",
  "{name} can only run a project it has a copy of. Add one, then choose {name} under Run on in a chat, or list it under Machines for workers in the project's settings.":
    "{name} só pode executar um projeto do qual tem uma cópia. Adicione um e depois escolha {name} em “Executar em” num chat, ou inclua-a em “Machines for workers” nas configurações do projeto.",
  "Add {project} to {name}": "Adicionar {project} a {name}",
  "Add a project to {name}": "Adicionar um projeto a {name}",
  "Once {machineLabel} is open on {coordinatorLabel}, you can add a project copy there. In the project’s machine menu, choose “{addAction}”. In a new chat, choose {machineLabel} under “{runOn}”.":
    "Depois de abrir {machineLabel} em {coordinatorLabel}, pode adicionar uma cópia do projeto nessa máquina. No menu de máquinas do projeto, escolha “{addAction}”. Num novo chat, selecione {machineLabel} em “{runOn}”.",
  "Signed in as {account}": "Conectado como {account}",
  "Loading sign-in…": "Carregando o login…",
  "New here? This also creates your account, one for all your machines and your phone.":
    "Primeira vez? Isto também cria sua conta, uma para todas as suas máquinas e seu telefone.",
  "On {hereLabel}, open Settings > Machines > Join one of your machines, pick {coordinatorLabel} and copy the line. On {coordinatorLabel}, open Settings > Machines > Add a machine, paste it, then choose Allow on {hereLabel}'s card.":
    "Em {hereLabel}, abra Configurações > Máquinas > “Conecte-se a uma das suas máquinas”, escolha {coordinatorLabel} e copie a linha. Em {coordinatorLabel}, abra Configurações > Máquinas > “Adicionar máquina”, cole a linha e escolha “Permitir” no cartão de {hereLabel}.",
  "Join one of your machines": "Conecte-se a uma das suas máquinas",
  "Your other machines are listed here once this {machine} is linked.":
    "Suas outras máquinas aparecem aqui quando este {machine} estiver vinculado.",
  "{label} can start work on this {machine}": "{label} pode iniciar trabalho neste {machine}",
  "{count} of your machines can start work on this {machine}":
    "{count} das suas máquinas podem iniciar trabalho neste {machine}",
  "Pick it below and press Allow. Nothing to copy or paste.":
    "Escolha abaixo e pressione Permitir. Nada para copiar ou colar.",
  "If this is your first machine, there is nothing to choose: continue.":
    "Se esta é sua primeira máquina, não há nada a escolher: continue.",
  "Your phone: get SpecWithCode at specwithcode.com/get and sign in as {account}. This {machine} shows up there by itself.":
    "Seu celular: baixe o SpecWithCode em specwithcode.com/get e entre como {account}. Este {machine} aparece lá sozinho.",
  "Sign in once. This {machine} then links to your account and lists your other machines by itself.":
    "Entre uma vez. Este {machine} então se vincula à sua conta e mostra suas outras máquinas sozinho.",
  "Turn on SpecWithCode Connect": "Ativar o SpecWithCode Connect",
  "Set up other computers too": "Configurar outros computadores também",
  "Use without an account": "Usar sem conta",
  "Link this {machine}": "Vincular este {machine}",
  "Happens by itself after you sign in.": "Acontece sozinho depois que você entra.",
  "Checking this {machine}…": "Verificando este {machine}…",
  "Linking this {machine}…": "Vinculando este {machine}…",
  "Getting the Connect helper: checking what is installed (step 1 of 7)":
    "Obtendo o auxiliar do Connect: verificando o que está instalado (etapa 1 de 7)",
  "Getting the Connect helper: waiting for another install to finish (step 2 of 7)":
    "Obtendo o auxiliar do Connect: aguardando outra instalação terminar (etapa 2 de 7)",
  "Getting the Connect helper: downloading (step 3 of 7)":
    "Obtendo o auxiliar do Connect: baixando (etapa 3 de 7)",
  "Getting the Connect helper: checking the download (step 4 of 7)":
    "Obtendo o auxiliar do Connect: verificando o download (etapa 4 de 7)",
  "Getting the Connect helper: installing (step 5 of 7)":
    "Obtendo o auxiliar do Connect: instalando (etapa 5 de 7)",
  "Getting the Connect helper: testing it (step 6 of 7)":
    "Obtendo o auxiliar do Connect: testando (etapa 6 de 7)",
  "Getting the Connect helper: turning it on (step 7 of 7)":
    "Obtendo o auxiliar do Connect: ativando (etapa 7 de 7)",
  "Still linking. This can take a minute on a new {machine}. You can continue: it finishes by itself.":
    "Ainda vinculando. Em um {machine} novo isso pode levar um minuto. Você pode continuar: termina sozinho.",
  "This {machine} is linked": "Este {machine} está vinculado",
  "Your other machines and your phone can reach it.":
    "Suas outras máquinas e seu telefone podem alcançá-lo.",
  "This {machine} could not be linked": "Não foi possível vincular este {machine}",
  "SpecWithCode Connect could not be read on this {machine}. Check its internet connection.":
    "Não foi possível ler o SpecWithCode Connect neste {machine}. Verifique a conexão com a internet.",
  "SpecWithCode Connect is off on this {machine}":
    "O SpecWithCode Connect está desativado neste {machine}",
  "Turn it on and your other machines can reach this one.":
    "Ative-o e suas outras máquinas poderão alcançar esta.",
  "Team rules keep it off here, so your other machines cannot reach this one.":
    "As regras da equipe o mantêm desativado aqui, então suas outras máquinas não podem alcançar esta.",
  "This window is not allowed to turn it on.": "Esta janela não tem permissão para ativá-lo.",
  "Done:": "Concluído:",
  "Linking…": "Vinculando…",
  "Signed in here. This links the machine without leaving this window.":
    "Conectado aqui. Isso vincula a máquina sem sair desta janela.",
  "Connect admin": "Administração do Connect",
  Totals: "Totais",
  "Tunnel address": "Endereço do túnel",
  "No tunnel address": "Sem endereço de túnel",
  "Machine id": "ID da máquina",
  Linked: "Vinculada",
  "Last update": "Última atualização",
  Unlinked: "Desvinculada",
  "Connection last changed": "Última mudança de conexão",
  "App {version}": "App {version}",
  "Last seen {time}": "Última atividade: {time}",
  "Never seen": "Nunca visto",
  "Loading machines and phones…": "Carregando máquinas e celulares…",
  "No machine has been linked to this account.": "Nenhuma máquina foi vinculada a esta conta.",
  Phones: "Celulares",
  "No phone is signed in to this account.": "Nenhum celular entrou nesta conta.",
  "Founder #{number}": "Fundador nº {number}",
  "Machines: {count}": "Máquinas: {count}",
  "Phones: {count}": "Celulares: {count}",
  "First seen {time}": "Primeira atividade: {time}",
  "Loading totals…": "Carregando totais…",
  "Search accounts": "Buscar contas",
  "Email, name or account id": "E-mail, nome ou ID da conta",
  "Loading accounts…": "Carregando contas…",
  "Names and emails could not be read from Clerk. Account ids are shown instead.":
    "Não foi possível ler nomes e e-mails do Clerk. Os IDs das contas são mostrados no lugar.",
  "More accounts match than are shown. Narrow the search.":
    "Há mais contas correspondentes do que as mostradas. Refine a busca.",
  "No account matches that search.": "Nenhuma conta corresponde a essa busca.",
  "No one has signed in to SpecWithCode Connect yet.":
    "Ninguém entrou no SpecWithCode Connect ainda.",
  "Checking this account…": "Verificando esta conta…",
  "Could not check whether this account is an owner.":
    "Não foi possível verificar se esta conta é de um dono.",
  "This page is only for the owners of SpecWithCode Connect.":
    "Esta página é apenas para os donos do SpecWithCode Connect.",
  "No machine limit, set by an owner": "Sem limite de máquinas, definido por um dono",
  "No machine limit": "Sem limite de máquinas",
  "Machine limit: {count}, set by an owner": "Limite de máquinas: {count}, definido por um dono",
  "Machine limit: {count}, founder": "Limite de máquinas: {count}, fundador",
  "Machine limit: {count}, free plan": "Limite de máquinas: {count}, plano gratuito",
  "Linked machines": "Máquinas vinculadas",
  "Tunnels ready / allocated": "Túneis prontos / alocados",
  "Founder seats taken": "Vagas de fundador ocupadas",
  "Machine limit on the free plan": "Limite de máquinas do plano gratuito",
  "Tunnel cap for all accounts": "Teto de túneis para todas as contas",
  "No cap": "Sem teto",
  "Linked without a Connect tunnel": "Vinculada sem túnel do Connect",
  "Tunnel is being set up": "O túnel está sendo configurado",
  "Offline: the machine gave its tunnel back": "Offline: a máquina devolveu o túnel",
  "Online, connection degraded": "Online, conexão degradada",
  "Offline: the tunnel is down": "Offline: o túnel está fora do ar",
  "Offline: the tunnel never connected": "Offline: o túnel nunca se conectou",
  "Tunnel ready, live status not read": "Túnel pronto, status ao vivo não lido",
  "This page needs a Connect session in this window.":
    "Esta página precisa de uma sessão do Connect nesta janela.",
  "This account is not a Connect owner": "Esta conta não é de um dono do Connect",
  "SpecWithCode Connect does not list this account as an owner.":
    "O SpecWithCode Connect não lista esta conta entre os donos.",
  "No Connect account has that id": "Nenhuma conta do Connect tem esse ID",
  "It may have been deleted since the list was read.":
    "Ela pode ter sido excluída depois que a lista foi lida.",
  "SpecWithCode Connect could not read its data":
    "O SpecWithCode Connect não conseguiu ler seus dados",
  "Nothing was changed. Try again in a moment.": "Nada foi alterado. Tente de novo em instantes.",
  "SpecWithCode Connect did not answer in time": "O SpecWithCode Connect não respondeu a tempo",
  "Could not reach SpecWithCode Connect": "Não foi possível acessar o SpecWithCode Connect",
  "Could not read this window's Connect session":
    "Não foi possível ler a sessão do Connect desta janela",
  "Check this computer's connection, then try again.":
    "Verifique a conexão deste computador e tente de novo.",
  "SpecWithCode Connect sent an answer this page could not read":
    "O SpecWithCode Connect enviou uma resposta que esta página não conseguiu ler",
  "Get SpecWithCode on your phone": "Instale o SpecWithCode no seu celular",
  "It gets a private address that only your account can use.":
    "Ele recebe um endereço privado que só a sua conta pode usar.",
  "It links {machine} to your account in the same click. No VPN, open ports or terminal.":
    "Ele vincula {machine} à sua conta no mesmo clique. Sem VPN, portas abertas nem terminal.",
  "Linked as {account}. Reachable from anywhere, by your account only.":
    "Vinculado como {account}. Acessível de qualquer lugar, só pela sua conta.",
  "Pair over your own network instead.": "Em vez disso, pareie pela sua própria rede.",
  "Reachable from anywhere, by its account only.":
    "Acessível de qualquer lugar, só pela conta dele.",
  "Scan this with the phone's camera. It opens the App Store on an iPhone and Google Play on Android. Or search the store for “SpecWithCode”.":
    "Escaneie isto com a câmera do celular. Ele abre a App Store no iPhone e o Google Play no Android. Ou pesquise “SpecWithCode” na loja.",
  "Sign in on the phone as {account}": "Entre no celular como {account}",
  "Sign in on the phone with the same account": "Entre no celular com a mesma conta",
  "Signed in as {account}. It gets a private address that only your account can use.":
    "Conectado como {account}. Ele recebe um endereço privado que só a sua conta pode usar.",
  "SpecWithCode Connect is not in this build": "O SpecWithCode Connect não está nesta versão",
  "To add another phone, scan this with its camera. It opens the App Store on an iPhone and Google Play on Android.":
    "Para adicionar outro celular, escaneie isto com a câmera dele. Ele abre a App Store no iPhone e o Google Play no Android.",
  "Turn on SpecWithCode Connect for {machine}": "Ligar o SpecWithCode Connect para {machine}",
  "Your phone": "Seu celular",
  "iPhone or Android. The store code shows here once this machine is on SpecWithCode Connect.":
    "iPhone ou Android. O código da loja aparece aqui quando esta máquina estiver no SpecWithCode Connect.",
  "{machine} is on SpecWithCode Connect": "{machine} está no SpecWithCode Connect",
  "{machine} shows up on the phone by itself, and the phone shows up here. Nothing to scan or type.":
    "{machine} aparece no celular automaticamente, e o celular aparece aqui. Nada para escanear nem digitar.",
  "{machine} shows up there by itself.": "{machine} aparece lá automaticamente.",
  "Next step": "Próximo passo",
  "Open SpecWithCode on {machine} to do this.": "Abra o SpecWithCode em {machine} para fazer isso.",
  "Waiting for your phone…": "Aguardando seu celular…",
  "You are set": "Tudo pronto",
  "Agents run on this machine. Turn off and they run only on your other machines.":
    "Os agentes rodam nesta máquina. Se você desligar, rodam só nas suas outras máquinas.",
  "Run agents on this machine": "Executar agentes nesta máquina",
  "Run agents on this machine again?": "Executar agentes nesta máquina de novo?",
  "SpecWithCode will restart without running a server on this computer. Any agents and terminals running here will stop, and other devices will no longer be able to connect to this computer. Your projects, history and other machines are unaffected.":
    "O SpecWithCode vai reiniciar sem executar um servidor neste computador. Os agentes e terminais em execução aqui vão parar, e outros dispositivos não poderão mais se conectar a este computador. Seus projetos, seu histórico e suas outras máquinas não são afetados.",
  "Stop running agents on this machine?": "Parar de executar agentes nesta máquina?",
  "Turned off. Agents run only on your other machines.":
    "Desligado. Os agentes rodam só nas suas outras máquinas.",
  "App Store · Google Play": "App Store · Google Play",
  "Code that opens the App Store or Google Play": "Código que abre a App Store ou o Google Play",
  "Main machine ID": "ID da máquina principal",
  "This machine’s ID: {code}": "ID desta máquina: {code}",
  "Copy the computer address below and open it in the phone's browser. If it does not load, check Tailscale on both devices before making a code.":
    "Copie o endereço do computador abaixo e abra no navegador do celular. Se não carregar, verifique o Tailscale nos dois aparelhos antes de gerar um código.",
  "For when you cannot use SpecWithCode Connect. Your phone must reach this computer directly, on the same network or over Tailscale. Prepare the connection first, then make a one-time code.":
    "Para quando não dá para usar o SpecWithCode Connect. O celular precisa alcançar este computador diretamente, na mesma rede ou pelo Tailscale. Prepare a conexão primeiro e depois gere um código de uso único.",
  "If scanning fails, check the address in the phone's browser, the VPN connection and the code's expiry. A working address on this computer does not prove your phone can reach it.":
    "Se o escaneamento falhar, verifique o endereço no navegador do celular, a conexão VPN e a validade do código. Um endereço que funciona neste computador não prova que o celular consegue alcançá-lo.",
  "Install Tailscale on your phone. Sign in to the same Tailscale network as this computer and turn the VPN on.":
    "Instale o Tailscale no celular. Entre na mesma rede do Tailscale deste computador e ligue a VPN.",
  "Network access, for a phone on the same Wi-Fi or network.":
    "Acesso à rede, para um celular no mesmo Wi-Fi ou rede.",
  "Open SpecWithCode on your phone, choose Pair a machine, then Scan QR code.":
    "Abra o SpecWithCode no celular, escolha Parear uma máquina e depois Escanear QR code.",
  "Open the computer address in the phone's browser. Once it loads, open SpecWithCode and choose Pair a machine, then Scan QR code.":
    "Abra o endereço do computador no navegador do celular. Quando carregar, abra o SpecWithCode e escolha Parear uma máquina e depois Escanear QR code.",
  "Pair over your own network": "Parear pela sua própria rede",
  "Pairing code for the SpecWithCode phone app":
    "Código de pareamento para o app SpecWithCode no celular",
  "Scan with your phone": "Escaneie com o celular",
  "Show Network access and Tailscale HTTPS": "Mostrar Acesso à rede e Tailscale HTTPS",
  "Tailscale HTTPS, for a phone on your Tailscale network, anywhere.":
    "Tailscale HTTPS, para um celular na sua rede do Tailscale, de qualquer lugar.",
  "This window cannot change how this computer is reached. Open SpecWithCode on this computer and turn on Network access or Tailscale HTTPS there, or sign in to SpecWithCode Connect, which needs neither.":
    "Esta janela não pode mudar como este computador é acessado. Abra o SpecWithCode neste computador e ligue lá o Acesso à rede ou o Tailscale HTTPS, ou entre no SpecWithCode Connect, que não precisa de nenhum dos dois.",
  "Turn on Network access": "Ligar Acesso à rede",
  "Your phone needs an address for this computer. Turn on one of these first:":
    "O celular precisa de um endereço para este computador. Primeiro ligue uma destas opções:",
  "Add a machine, manage its routes and allow or stop workers in {link}. Machines that may run work here are under Who can run work here. To disconnect one, use its card there: Remove machine stops agents here from using it, and Remove under Saved connections stops this app seeing it.":
    "Adicione uma máquina, gerencie suas rotas e permita ou pare workers em {link}. As máquinas que podem executar trabalho aqui ficam em Quem pode executar trabalho aqui. Para desconectar uma, use o cartão dela lá: Remover máquina impede os agentes daqui de usá-la, e Remover em Conexões salvas faz o app deixar de vê-la.",
  "Projects and accounts on this machine": "Projetos e contas desta máquina",
  "Activity for phone notifications": "Atividade para as notificações do celular",
  "Machine icon": "Ícone da máquina",
  "Saved connections": "Conexões salvas",
  "Advanced: run agents on this machine, network access, Tailscale, signed-in browsers and apps, saved connections":
    "Avançado: executar agentes nesta máquina, acesso à rede, Tailscale, navegadores e apps conectados, conexões salvas",
  "Keep webhook requests for up to 24 hours while this machine is offline, then deliver them. Turn off and SpecWithCode Connect only forwards requests and stores nothing.":
    "Guarda as solicitações de webhook por até 24 horas enquanto esta máquina está offline e depois as entrega. Se você desligar, o SpecWithCode Connect só encaminha as solicitações e não guarda nada.",
  "Optional. Sign in to reach your machines from anywhere and to change the settings below.":
    "Opcional. Entre para acessar suas máquinas de qualquer lugar e mudar as configurações abaixo.",
  "Send activity for phone notifications": "Enviar atividade para as notificações do celular",
  "Send agent activity to your phone's notifications and Live Activities, even while SpecWithCode Connect is off for this machine. Turn off and your phone shows no activity from this machine.":
    "Envia a atividade dos agentes para as notificações e Live Activities do celular, mesmo com o SpecWithCode Connect desligado para esta máquina. Se você desligar, o celular não mostra atividade desta máquina.",
  "Sign in to SpecWithCode Connect to change this. Notifications go to the phones signed in to your account.":
    "Entre no SpecWithCode Connect para mudar isso. As notificações vão para os celulares conectados à sua conta.",
  "Turn on to reach this machine from your phone and your other machines, from anywhere.":
    "Ligue para acessar esta máquina pelo celular e pelas suas outras máquinas, de qualquer lugar.",
  "Your phone and your other machines reach this machine from anywhere. Turn off and they can no longer reach it this way.":
    "O celular e suas outras máquinas acessam esta máquina de qualquer lugar. Se você desligar, não poderão mais acessá-la assim.",
  "Current machine": "Máquina atual",
  "To connect one, open a pairing link from this server’s owner with {value}, or use Add connection with that machine’s own link.":
    "Para conectar uma, abra um link de pareamento do dono deste servidor com {value}, ou use Adicionar conexão com o link da própria máquina.",
  "Cannot use Connect? Pair over your own network":
    "Não dá para usar o Connect? Pareie pela sua própria rede",
  "Cannot use Connect? Pair over your own network.":
    "Não dá para usar o Connect? Pareie pela sua própria rede.",
  "Scan a one-time code with the SpecWithCode app on your phone. It connects to {url}.":
    "Escaneie um código de uso único com o app SpecWithCode no celular. Ele se conecta a {url}.",
  "To pair over your own network, open these settings in the SpecWithCode desktop app on this computer and turn on Network access or Tailscale HTTPS.":
    "Para parear pela sua própria rede, abra estas configurações no app para desktop do SpecWithCode neste computador e ligue o Acesso à rede ou o Tailscale HTTPS.",
  "To pair over your own network, your phone needs an address for this computer. Turn on Network access or Tailscale HTTPS first.":
    "Para parear pela sua própria rede, o celular precisa de um endereço para este computador. Primeiro ligue o Acesso à rede ou o Tailscale HTTPS.",
  "Your phone must be able to open this address. Keep this computer awake and online.":
    "O celular precisa conseguir abrir este endereço. Mantenha este computador ativo e online.",
  "Your phone needs the Tailscale app, signed in to the same Tailscale network as this computer.":
    "O celular precisa do app Tailscale, conectado à mesma rede do Tailscale deste computador.",
  "Your phone needs to be on the same Wi-Fi as this computer. To reach it from anywhere, sign in to SpecWithCode Connect instead.":
    "O celular precisa estar no mesmo Wi-Fi deste computador. Para acessar de qualquer lugar, entre no SpecWithCode Connect.",
  "Add a connection": "Adicionar uma conexão",
  "Add connection": "Adicionar conexão",
  "Click “Add connection” to pair another machine, or connect one from SpecWithCode Connect.":
    "Clique em “Adicionar conexão” para parear outra máquina, ou conecte uma pelo SpecWithCode Connect.",
  "Click “Add connection” to pair another machine.":
    "Clique em “Adicionar conexão” para parear outra máquina.",
  "Connect a machine to see its settings and access.":
    "Conecte uma máquina para ver as configurações e o acesso dela.",
  "No machine connected": "Nenhuma máquina conectada",
  "No saved connections": "Nenhuma conexão salva",
  "Not encrypted: anyone on the same network can capture the sign-in. Turn off and only this machine can open the app. For remote access, use SpecWithCode Connect or Tailscale HTTPS.":
    "Sem criptografia: qualquer pessoa na mesma rede pode capturar o login. Se você desligar, só esta máquina pode abrir o app. Para acesso remoto, use o SpecWithCode Connect ou o Tailscale HTTPS.",
  "Pair another machine with this app.": "Pareie outra máquina com este app.",
  "Run only the WSL backend. Turn off and the Windows backend runs beside it again. SpecWithCode restarts when this changes.":
    "Executa só o backend do WSL. Se você desligar, o backend do Windows volta a rodar ao lado dele. O SpecWithCode reinicia quando isso muda.",
  "Turn on to reach this machine at an HTTPS address on your tailnet, through Tailscale Serve.":
    "Ligue para acessar esta máquina em um endereço HTTPS da sua tailnet, pelo Tailscale Serve.",
  "Add your phone": "Adicione seu celular",
  "Connect: checking…": "Connect: verificando…",
  "Connect: could not check": "Connect: não foi possível verificar",
  "Connect: linked as {account}": "Connect: vinculado como {account}",
  "Connect: linked to another account": "Connect: vinculado a outra conta",
  "Connect: not in this build": "Connect: não está nesta versão",
  "Connect: not signed in": "Connect: sem login",
  "Connect: off by your team's rules": "Connect: desligado pelas regras da sua equipe",
  "Connect: off for this machine": "Connect: desligado para esta máquina",
  "Connect: on": "Connect: ligado",
  "Helper for {machine}": "Auxiliar de {machine}",
  "Helper for {machine} and {count} more": "Auxiliar de {machine} e mais {count}",
  "Not set up": "Não configurado",
  "Other machines: none": "Outras máquinas: nenhuma",
  "Other machines: {count}": "Outras máquinas: {count}",
  "Phone: 1 linked": "Celular: 1 vinculado",
  "Phone: checking…": "Celular: verificando…",
  "Phone: none yet": "Celular: nenhum ainda",
  "Phone: sign in to see": "Celular: entre para ver",
  "Phones: {count} linked": "Celulares: {count} vinculados",
  "Turn on SpecWithCode Connect for this machine": "Ligar o SpecWithCode Connect para esta máquina",
  "{version}, up to date": "{version}, atualizado",
  "{version}, update to {next} available": "{version}, atualização para {next} disponível",
  "{url}. Turn off and this address stops answering.":
    "{url}. Se você desligar, este endereço deixa de responder.",
  "Unlink {machine}": "Desvincular {machine}",
  "Remove {phone}": "Remover {phone}",
  "Change the machine limit for {account}": "Alterar o limite de máquinas de {account}",
  "Change limit": "Alterar limite",
  "Machine limit": "Limite de máquinas",
  "Machine limit for {account}": "Limite de máquinas de {account}",
  "It applies to the account's next link. Machines already linked stay linked.":
    "Vale para a próxima vinculação da conta. As máquinas já vinculadas continuam vinculadas.",
  "Now: {limit}": "Agora: {limit}",
  "Plan default": "Padrão do plano",
  "This many machines": "Este número de máquinas",
  "Number of machines": "Número de máquinas",
  "Enter a whole number from 0 to {max}.": "Digite um número inteiro de 0 a {max}.",
  "Account id: {id}": "ID da conta: {id}",
  "The change is recorded with your account id.":
    "A alteração fica registrada com o ID da sua conta.",
  "Unlink “{machine}” from {account}?": "Desvincular “{machine}” de {account}?",
  "The machine loses its Connect link, its credentials and its tunnel. The account can link it again from that machine.":
    "A máquina perde o vínculo com o Connect, as credenciais e o túnel. A conta pode vinculá-la de novo a partir dessa máquina.",
  "Unlink machine": "Desvincular máquina",
  "Unlinking…": "Desvinculando…",
  "Remove “{phone}” from {account}?": "Remover “{phone}” de {account}?",
  "The phone is signed out of SpecWithCode Connect, and the account's machines stop accepting its keys.":
    "O celular sai do SpecWithCode Connect e as máquinas da conta deixam de aceitar as chaves dele.",
  "That machine or phone is no longer on this account":
    "Essa máquina ou esse celular não está mais nesta conta",
  "Refresh to see the account as it is now.": "Atualize para ver a conta como está agora.",
  "SpecWithCode Connect could not record the change":
    "O SpecWithCode Connect não conseguiu registrar a alteração",
  "The change stopped part way": "A alteração parou no meio",
  "It is recorded as failed. Check the account, then send it again if needed.":
    "Ficou registrada como falha. Confira a conta e envie de novo se for preciso.",
  "No clear answer from SpecWithCode Connect": "Sem resposta clara do SpecWithCode Connect",
  "The change may or may not have been made. Close this and check the account.":
    "A alteração pode ter sido feita ou não. Feche isto e confira a conta.",
  "Recent changes": "Alterações recentes",
  "Loading recent changes…": "Carregando alterações recentes…",
  "No owner has changed anything yet.": "Nenhum dono alterou nada ainda.",
  "Unlinked machine {name}": "Máquina {name} desvinculada",
  "Removed phone {name}": "Celular {name} removido",
  "Changed the machine limit": "Limite de máquinas alterado",
  "Set the machine limit to {count}": "Limite de máquinas definido como {count}",
  "Removed the machine limit": "Limite de máquinas removido",
  "Reset the machine limit to the plan default": "Limite de máquinas de volta ao padrão do plano",
  "Account {id}": "Conta {id}",
  "By {id}": "Por {id}",
  "Not finished": "Não concluída",
  "Setup can be closed once the import finishes.":
    "A configuração pode ser fechada quando a importação terminar.",
  "Add a folder on this machine": "Adicionar uma pasta deste computador",
  "Start with SpecWeave, for plans and a board": "Começar com o SpecWeave, para planos e um quadro",
  "Type a path, browse or drop a folder": "Digite um caminho, procure ou solte uma pasta",
  "Starting from nothing?": "Começando do zero?",
  "New empty project or clone a repository": "Novo projeto vazio ou clonar um repositório",
  "Add {folder}": "Adicionar {folder}",
  "That drop held no folder. Type or paste the path instead.":
    "O que foi solto não tinha nenhuma pasta. Digite ou cole o caminho.",
  "Used the folder that holds the dropped file.": "Foi usada a pasta que contém o arquivo solto.",
  "This machine keeps its folders inside WSL. Type or paste the path instead.":
    "Este computador mantém suas pastas dentro do WSL. Digite ou cole o caminho.",
  "Shown on the device you are using. Your other computers show a badge.":
    "Mostrado no dispositivo que você está usando. Seus outros computadores mostram um selo.",
  "{count} more on {machine}, in use there": "Mais {count} em {machine}, em uso lá",
  "Agents found on {machine}": "Agentes encontrados em {machine}",
  "Looking for {agents}…": "Procurando {agents}…",
  "{found} of {count} agents found on {machine}.":
    "{found} de {count} agentes encontrados em {machine}.",
  "Find agents": "Procurar agentes",
  "Installed, not added.": "Instalado, não adicionado.",
  "Signed in, not turned on.": "Com sessão iniciada, desligado.",
  "Installed, not signed in.": "Instalado, sem sessão iniciada.",
  "Installed, not turned on.": "Instalado, desligado.",
  "Muse Code can share your code with Meta when its Contributor mode is on. Check that setting before you turn it on.":
    "O Muse Code pode compartilhar seu código com a Meta quando o modo Contributor está ligado. Confira essa configuração antes de ligá-lo.",
  "Add agent": "Adicionar agente",
  "Not found: {agents}.": "Não encontrados: {agents}.",
  "No answer from: {agents}.": "Sem resposta de: {agents}.",
  "Where it looked": "Onde foi procurado",
  "{names} and {count} more": "{names} e mais {count}",
  "Turn on {agent}": "Ligar {agent}",
  "Add {agent}": "Adicionar {agent}",
  "Sign-in failed. Try again.": "Não foi possível entrar. Tente de novo.",
  "That is not the whole code. Copy it from the page again: it has two parts joined by #.":
    "Esse não é o código inteiro. Copie de novo da página: ele tem duas partes unidas por #.",
  "Could not copy. Select the text and copy it.":
    "Não foi possível copiar. Selecione o texto e copie.",
  "Signed in as {account}.": "Conectado como {account}.",
  "Signed in.": "Conectado.",
  "Plan: {plan}.": "Plano: {plan}.",
  "Its limits now show under Usage > Limits.": "Os limites dela agora aparecem em Uso > Limites.",
  "Run the command below once in a terminal on {machine}. It opens Claude's page in the browser.":
    "Execute o comando abaixo uma vez em um terminal em {machine}. Ele abre a página do Claude no navegador.",
  "A sign-in for this account is in progress in another window.":
    "Um login desta conta está em andamento em outra janela.",
  "Starting Claude Code's sign-in…": "Iniciando o login do Claude Code…",
  "Sign in on the page that opened. If it shows a code, paste it here.":
    "Entre na página que abriu. Se ela mostrar um código, cole aqui.",
  "Claude's sign-in page opens in your browser. No terminal needed.":
    "A página de login do Claude abre no seu navegador. Não precisa de terminal.",
  "Finish in your browser": "Termine no seu navegador",
  "Could not open the page. Copy the link.": "Não foi possível abrir a página. Copie o link.",
  "Open the page again": "Abrir a página de novo",
  "Link copied": "Link copiado",
  "Copy the link": "Copiar o link",
  "Sign in with Claude": "Entrar com Claude",
  "Code from the page": "Código da página",
  "The Claude desktop app has its own sign-in, and it does not count here.":
    "O app de desktop do Claude tem seu próprio login, e ele não vale aqui.",
  "A sign-in inside WSL or under another Windows user does not count either.":
    "Um login dentro do WSL ou com outro usuário do Windows também não vale.",
  "Show command": "Mostrar comando",
  "After a sign-in in a terminal, the app checks again when you come back to this window.":
    "Depois de um login em um terminal, o app verifica de novo quando você volta a esta janela.",
  "Add another ChatGPT account": "Adicionar outra conta do ChatGPT",
  "More for Codex": "Mais para o Codex",
  "Not installed: {agents}.": "Não instalados: {agents}.",
  "Pi signs in from inside. Type /login once it has opened.":
    "O Pi entra por dentro. Digite /login quando ele abrir.",
  "Sign in to {agent}": "Entrar no {agent}",
  "Sign in with ChatGPT": "Entrar com o ChatGPT",
  "The existing Codex sign-in is used.": "A sessão do Codex que já existe é usada.",
  "Use another account": "Usar outra conta",
  "Uses its own sign-in": "Usa o próprio login",
  "Uses the accounts set up in OpenCode": "Usa as contas configuradas no OpenCode",
  "Uses the accounts set up in Pi": "Usa as contas configuradas no Pi",
  "Uses your ChatGPT plan": "Usa seu plano do ChatGPT",
  "Uses your Claude plan": "Usa seu plano do Claude",
  "Uses your Cursor plan": "Usa seu plano do Cursor",
  "Uses your GitHub Copilot plan": "Usa seu plano do GitHub Copilot",
  "Uses your Google account": "Usa sua conta do Google",
  "Uses your Grok account": "Usa sua conta do Grok",
  "Uses your Meta account": "Usa sua conta da Meta",
  "{agent}'s sign-in is running here. Its row updates when it is done.":
    "O login de {agent} está em execução aqui. A linha dele é atualizada ao terminar.",
  "The sign-in ended before {agent} was signed in. Try again.":
    "O login terminou antes de {agent} entrar. Tente de novo.",
  Usage: "Uso",
  "Loading usage…": "Carregando uso…",
  "Signed up in total": "Cadastros no total",
  "Last 24 hours": "Últimas 24 horas",
  "New sign-ups": "Novos cadastros",
  "People active": "Pessoas ativas",
  "New accounts on Connect": "Contas novas no Connect",
  "Accounts seen by Connect": "Contas vistas pelo Connect",
  "Machines linked": "Máquinas vinculadas",
  "Sign-ups could not be read from Clerk. The numbers from SpecWithCode Connect are shown.":
    "Não foi possível ler os cadastros no Clerk. São mostrados os números do SpecWithCode Connect.",
  "Clerk returned only part of the people in these periods. The sign-up numbers are at least this many.":
    "O Clerk retornou só parte das pessoas nesses períodos. Os números de cadastros são no mínimo estes.",
  "Sign-ups per week": "Cadastros por semana",
  "New accounts on Connect per week": "Contas novas no Connect por semana",
  "Week of {date}: {count}": "Semana de {date}: {count}",
  "These numbers count people signed in to SpecWithCode Connect. The app sends no usage data, so use without signing in is not counted.":
    "Estes números contam pessoas conectadas ao SpecWithCode Connect. O app não envia dados de uso, então o uso sem entrar na conta não é contado.",
  "As of {time}": "Dados de {time}",
  Downloads: "Downloads",
  "Loading downloads…": "Carregando downloads…",
  "Installer downloads could not be read from GitHub.":
    "Não foi possível ler os downloads do instalador no GitHub.",
  "Mac installer": "Instalador para Mac",
  "Windows installer": "Instalador para Windows",
  "Linux packages": "Pacotes para Linux",
  "Installer downloads added up over {count} releases on GitHub. Mac counts new installs. Windows and Linux also count updates.":
    "Downloads do instalador somados em {count} versões no GitHub. No Mac contam as novas instalações. No Windows e no Linux as atualizações também contam.",
  "Older releases were not counted.": "As versões mais antigas não foram contadas.",
  "Installs from npm could not be read.": "Não foi possível ler as instalações pelo npm.",
  "Installs from npm": "Instalações pelo npm",
  "Machine access settings": "Configurações de acesso entre máquinas",
  "{machine} offline": "{machine} offline",
  coordinator: "coordenador",
  "Link them below to make one project.": "Vincule-os abaixo para que sejam um só projeto.",
  "{value}Messages go to Percy. {value2}": "{value}As mensagens vão para o Percy. {value2}",
  "Show only topics that need you in {project}":
    "Mostrar só os tópicos que precisam de você em {project}",
  "New topic in {title}": "Novo tópico em {title}",
  Percy: "Percy",
  "Ask again": "Perguntar de novo",
  "Asking macOS to install its developer tools, which carry Git. This is its log.":
    "Pedindo ao macOS que instale suas ferramentas de desenvolvedor, que incluem o Git. Este é o log.",
  "Install Git": "Instalar o Git",
  "Install and sign in": "Instalar e entrar",
  "Install {agent} and sign in": "Instalar {agent} e entrar",
  "An install is running. Wait for it to end, or close its log to stop it.":
    "Há uma instalação em andamento. Aguarde o término ou feche o registro para interrompê-la.",
  "Installing {agent}. This is its log.": "Instalando {agent}. Este é o log.",
  "Installing {agent}. This is its log. Its sign-in opens when the install is done.":
    "Instalando {agent}. Este é o log. O login abre quando a instalação terminar.",
  "Installing. Its log is below, and its sign-in opens when the install is done.":
    "Instalando. O log está abaixo, e o login abre quando a instalação terminar.",
  "Not installed yet. One click installs it, then opens its sign-in.":
    "Ainda não instalado. Um clique instala e depois abre o login.",
  "Not installed. Install Git, then press Check again.":
    "Não instalado. Instale o Git e depois pressione Verificar de novo.",
  "Recommended. Agents use Git to track and undo their changes.":
    "Recomendado. Os agentes usam o Git para acompanhar e desfazer suas alterações.",
  "The install of {agent} ended with an error (exit code {code}). Its log is below.":
    "A instalação de {agent} terminou com um erro (código de saída {code}). O log está abaixo.",
  "The install of {agent} stopped before it was done. Its log is below.":
    "A instalação de {agent} parou antes de terminar. O log está abaixo.",
  "Not installed. On a Mac it comes with Apple's developer tools. Without them, macOS shows its own prompt the first time something runs Git.":
    "Não instalado. No Mac, ele vem com as ferramentas de desenvolvedor da Apple. Sem elas, o macOS mostra um aviso próprio na primeira vez que algo executa o Git.",
  "Confirm in the macOS window that opened. The download can take a few minutes, and this row updates when it is done.":
    "Confirme na janela do macOS que abriu. O download pode levar alguns minutos, e esta linha é atualizada quando terminar.",
  "The install ended with an error. Its log is below. Press Retry there, or run the command in a terminal.":
    "A instalação terminou com um erro. O log está abaixo. Pressione Tentar de novo ali ou execute o comando em um terminal.",
  "Want another agent or a custom provider, such as Muse Code? Add it any time after setup in Settings > Providers.":
    "Quer outro agente ou um provedor personalizado, como o Muse Code? Adicione quando quiser depois da configuração em Configurações > Provedores.",
  "Connect automatically is off.": "Conectar automaticamente está desativado.",
  "SpecWithCode Connect did not answer for it.":
    "O SpecWithCode Connect não respondeu por esta máquina.",
  "Not listed: {names}. To use one here, open Settings > Machines on it and allow this machine to run work there.":
    "Não listadas: {names}. Para usar uma aqui, abra Configurações > Máquinas nela e permita que esta máquina execute trabalho lá.",
  "Not listed: {names}. This app has no connection to them yet. Sign in to SpecWithCode Connect here with the same account, or connect them in":
    "Não listadas: {names}. Este app ainda não está conectado a elas. Entre no SpecWithCode Connect aqui com a mesma conta ou conecte-as em",
  "Settings > Machines": "Configurações > Máquinas",
  "Connecting over SpecWithCode Connect…": "Conectando pelo SpecWithCode Connect…",
  "Not connected to this app yet.": "Ainda não está conectada a este app.",
  "Removed from this app.": "Removida deste app.",
  "SpecWithCode Connect cannot be reached right now.":
    "O SpecWithCode Connect não está acessível agora.",
  "Could not connect over SpecWithCode Connect.":
    "Não foi possível conectar pelo SpecWithCode Connect.",
  "SpecWithCode Connect took it, but it was not added here.":
    "O SpecWithCode Connect aceitou, mas ela não foi adicionada aqui.",
  "Not listed: {names}. To use one here, open Settings > Machines on it and allow {machine} to run work there.":
    "Não listadas: {names}. Para usar uma aqui, abra Configurações > Máquinas nela e permita que {machine} execute trabalho lá.",
  "This machine is reached over SpecWithCode Connect only, and this app's Connect account does not list it yet. Sign in to SpecWithCode Connect here with the same account, wait a moment, then press Connect again.":
    "Esta máquina só é acessível pelo SpecWithCode Connect, e a conta do Connect deste app ainda não a lista. Entre aqui no SpecWithCode Connect com a mesma conta, aguarde um instante e pressione Conectar novamente.",
  "1 chosen project (could not read this machine's projects)":
    "1 projeto escolhido (não foi possível ler os projetos desta máquina)",
  "1 more machine": "mais 1 máquina",
  "1 running thread": "1 thread em execução",
  "1 running thread stops at {time}": "1 thread em execução para às {time}",
  "Active until {time}": "Ativa até {time}",
  "Add {machineLabel}": "Adicionar {machineLabel}",
  "Added {machineLabel}. Choose Allow on this line after Refresh.":
    "{machineLabel} adicionada. Escolha Permitir nesta linha depois de Atualizar.",
  "After each turn, copies this machine's threads, existing ones too, to your other machines with the same project, so any of them can pick up. Uses a few more tokens.":
    "Depois de cada turno, copia as threads desta máquina, inclusive as existentes, para suas outras máquinas com o mesmo projeto, para que qualquer uma possa continuar. Usa alguns tokens a mais.",
  "After you left with Away. Ask shows one button to bring it back.":
    "Depois que você saiu com Ausente. Perguntar mostra um botão para trazer o trabalho de volta.",
  "This machine has not confirmed yet that closing the lid moves nothing. Another machine may still continue a thread when this one goes quiet. This copy pauses when that can happen.":
    "Esta máquina ainda não confirmou que fechar a tampa não move nada. Outra máquina ainda pode continuar uma thread quando esta parar de responder. Esta cópia pausa quando isso pode acontecer.",
  "{machine} may still run an older version that continues a thread when this machine goes quiet. Until it confirms, such a thread pauses here. Update {machine} to end this.":
    "{machine} talvez ainda rode uma versão anterior que continua uma thread quando esta máquina para de responder. Até ela confirmar, essa thread pausa aqui. Atualize {machine} para acabar com isso.",
  "Agents on {hereLabel} can start work on {thereLabel}":
    "Agentes em {hereLabel} podem iniciar trabalho em {thereLabel}",
  "All sign-ins": "Todos os logins",
  "All sign-ins on this machine": "Todos os logins desta máquina",
  Allow: "Permitir",
  "Allow all projects": "Permitir todos os projetos",
  "Allow another machine": "Permitir outra máquina",
  "Allowing them needs Manage access on this machine.":
    "Permiti-los exige acesso de Gerenciar nesta máquina.",
  "Already connected to it? Open {link} and choose Add on its card. There is nothing to copy. Otherwise, follow these steps:":
    "Já está conectado a ela? Abra {link} e escolha Adicionar no cartão dela. Não há nada para copiar. Caso contrário, siga estes passos:",
  "Away target": "Destino ao se ausentar",
  "Can manage routines": "Pode gerenciar rotinas",
  "Cannot manage routines": "Não pode gerenciar rotinas",
  "Changing this needs Manage access on this machine.":
    "Alterar isto exige acesso de Gerenciar nesta máquina.",
  "Checking your SpecWithCode Connect sign-in…": "Verificando seu login do SpecWithCode Connect…",
  "Choose Allow on its card above, on the line about agents here starting work on it.":
    "Escolha Permitir no cartão dela acima, na linha sobre agentes daqui iniciarem trabalho nela.",
  Chosen: "Escolhidos",
  "Chosen projects": "Projetos escolhidos",
  "Connection details": "Detalhes da conexão",
  "Connects this app to your machines that answer, so their projects show here. Off: you connect each one yourself. Changes no permissions. This device only.":
    "Conecta este app às suas máquinas que respondem, para que os projetos delas apareçam aqui. Desligado: você conecta cada uma por conta própria. Não altera permissões. Só neste dispositivo.",
  "Could not open {label} through SpecWithCode Connect. Check that it is online, then choose it again.":
    "Não foi possível abrir {label} pelo SpecWithCode Connect. Verifique se ela está online e escolha-a de novo.",
  "Could not read this machine's projects. The grant keeps its choices.":
    "Não foi possível ler os projetos desta máquina. A permissão mantém as escolhas dela.",
  "Every other machine this app knows is already listed under Who can run work here in Settings > Machines. Change, revoke or restore it there.":
    "Todas as outras máquinas que este app conhece já estão em Quem pode executar trabalho aqui, em Configurações > Máquinas. Altere, revogue ou restaure lá.",
  "Expired: that machine must allow workers here again":
    "Expirada: aquela máquina precisa permitir workers aqui de novo",
  Filter: "Filtrar",
  "Filter: {label}": "Filtro: {label}",
  "Its app sees this machine": "O app dela vê esta máquina",
  "Its work may use any sign-in on this machine.":
    "O trabalho dela pode usar qualquer login desta máquina.",
  "Its work may use no sign-in here, so every launch is refused.":
    "O trabalho dela não pode usar nenhum login aqui, então todo início é recusado.",
  Lasts: "Duração",
  "Let another of your machines run work here":
    "Permitir que outra das suas máquinas execute trabalho aqui",
  "Let {machine} manage scheduled routines": "Permitir que {machine} gerencie rotinas agendadas",
  Limits: "Limites",
  "Linked projects": "Projetos vinculados",
  "Linked to it": "Vinculado a ela",
  "Looking for your other machines…": "Procurando suas outras máquinas…",
  "Make pairing link": "Gerar link de pareamento",
  "Most access for agents from {hereLabel}": "Acesso máximo para agentes de {hereLabel}",
  "Most its work may do": "O máximo que o trabalho dela pode fazer",
  "My machine": "Minha máquina",
  "No longer answers. If it was wiped or reinstalled, remove it here; a fresh install joins as a new machine.":
    "Não responde mais. Se foi apagada ou reinstalada, remova-a aqui; uma instalação nova entra como uma nova máquina.",
  "No machine to choose yet. This build has no SpecWithCode Connect, so a machine joins with a code or a join line: open Another account, or no Connect below.":
    "Ainda não há máquina para escolher. Esta versão não tem SpecWithCode Connect, então uma máquina entra com um código ou uma linha de entrada: abra Outra conta, ou sem Connect abaixo.",
  "No machine to choose yet. This build has no SpecWithCode Connect, so a machine joins with a code or a join line: open Settings > Machines, then Another account, or no Connect.":
    "Ainda não há máquina para escolher. Esta versão não tem SpecWithCode Connect, então uma máquina entra com um código ou uma linha de entrada: abra Configurações > Máquinas e depois Outra conta, ou sem Connect.",
  "No other machine can start work here. To allow one, choose Allow on its card above, on the line that says its agents can start work on this machine.":
    "Nenhuma outra máquina pode iniciar trabalho aqui. Para permitir uma, escolha Permitir no cartão dela acima, na linha que diz que os agentes dela podem iniciar trabalho nesta máquina.",
  "No other machine is on your SpecWithCode Connect account yet. On the other machine, install SpecWithCode and sign in to SpecWithCode Connect with this account. It is then listed here.":
    "Ainda não há outra máquina na sua conta do SpecWithCode Connect. Na outra máquina, instale o SpecWithCode e entre no SpecWithCode Connect com esta conta. Ela então aparece aqui.",
  "No other machine is signed in to {account} yet. On the other machine, install SpecWithCode and sign in to SpecWithCode Connect with this account. It is then listed here.":
    "Ainda não há outra máquina conectada a {account}. Na outra máquina, instale o SpecWithCode e entre no SpecWithCode Connect com esta conta. Ela então aparece aqui.",
  "No project folder (chats)": "Sem pasta de projeto (chats)",
  "No projects": "Nenhum projeto",
  "No projects allowed": "Nenhum projeto permitido",
  "No sign-ins": "Nenhum login",
  "No sign-ins on this machine yet. Add one under Settings > Providers.":
    "Ainda não há logins nesta máquina. Adicione um em Configurações > Provedores.",
  "No sign-ins: every launch is refused": "Nenhum login: todo início é recusado",
  "Couldn't check. To open this machine's projects from {machineLabel}, make a one-time link here and open it there.":
    "Não foi possível verificar. Para abrir os projetos desta máquina a partir de {machineLabel}, gere um link de uso único aqui e abra-o lá.",
  "No. To open this machine's projects from {machineLabel}, make a one-time link here and open it there.":
    "Não. Para abrir os projetos desta máquina a partir de {machineLabel}, gere um link de uso único aqui e abra-o lá.",
  "Yes. {machineLabel} already lists this machine; open it there from Settings > Machines.":
    "Sim. {machineLabel} já lista esta máquina; abra-a lá em Configurações > Máquinas.",
  "Not set up yet.": "Ainda não configurado.",
  "Nothing allowed yet: tick a project or pick All projects":
    "Nada permitido ainda: marque um projeto ou escolha Todos os projetos",
  "Nothing matches.": "Nada corresponde.",
  "Nothing to choose on this machine yet.": "Ainda não há nada para escolher nesta máquina.",
  "Off: agents on {machine} can start work here, but cannot create, change, run or delete scheduled routines on this machine. Turn it on if {machine} should set up recurring work here.":
    "Desligado: agentes em {machine} podem iniciar trabalho aqui, mas não podem criar, alterar, executar nem excluir rotinas agendadas nesta máquina. Ligue se {machine} deve configurar trabalho recorrente aqui.",
  "On {coordinatorLabel}, agents can pick this machine now. Keep SpecWithCode open here; while this machine sleeps or the app is closed it shows there as not answering. To stop it, choose Revoke under Who can run work here in Settings > Machines.":
    "Em {coordinatorLabel}, os agentes já podem escolher esta máquina. Mantenha o SpecWithCode aberto aqui; enquanto esta máquina dorme ou o app está fechado, ela aparece lá como sem resposta. Para parar, escolha Revogar em Quem pode executar trabalho aqui, em Configurações > Máquinas.",
  "On: agents on {machine} may create, change, run and delete scheduled routines on this machine, in the projects it may use. Turn it off to let them start work here but leave the schedules alone.":
    "Ligado: agentes em {machine} podem criar, alterar, executar e excluir rotinas agendadas nesta máquina, nos projetos que ela pode usar. Desligue para que iniciem trabalho aqui sem mexer nos agendamentos.",
  "Opening {label} through SpecWithCode Connect…": "Abrindo {label} pelo SpecWithCode Connect…",
  "Pick the machine whose agents may start work here.":
    "Escolha a máquina cujos agentes podem iniciar trabalho aqui.",
  "Pick the machine whose agents may start work here. Machines on your SpecWithCode Connect account show up by themselves.":
    "Escolha a máquina cujos agentes podem iniciar trabalho aqui. As máquinas da sua conta do SpecWithCode Connect aparecem sozinhas.",
  "Projects linked to {machine} (could not read this machine's projects)":
    "Projetos vinculados a {machine} (não foi possível ler os projetos desta máquina)",
  "Projects linked to {machine} (none yet)": "Projetos vinculados a {machine} (nenhum ainda)",
  "Projects linked to {machine}: {projects}": "Projetos vinculados a {machine}: {projects}",
  "Projects {machine} may use": "Projetos que {machine} pode usar",
  "Refuses new work at once. Threads it started here stop in 2 minutes; their worktrees and changes stay.":
    "Recusa novo trabalho na hora. As threads que ela iniciou aqui param em 2 minutos; os worktrees e as alterações delas ficam.",
  "Search sign-ins": "Pesquisar logins",
  Secrets: "Segredos",
  "Set when it first starts work": "Definido quando ela iniciar trabalho pela primeira vez",
  Shared: "Compartilhado",
  "Show the switch": "Mostrar o interruptor",
  "Sign in to SpecWithCode Connect on this machine. Your other machines on the same account are then listed here.":
    "Entre no SpecWithCode Connect nesta máquina. Suas outras máquinas na mesma conta então aparecem aqui.",
  "Sign-ins": "Logins",
  "Sign-ins {machine} may use": "Logins que {machine} pode usar",
  Skip: "Pular",
  "Someone else's machine": "Máquina de outra pessoa",
  "SpecWithCode Connect cannot be reached right now, so your machines cannot be listed. Check this machine's internet connection, then choose Check again.":
    "O SpecWithCode Connect está inacessível agora, então suas máquinas não podem ser listadas. Verifique a conexão de internet desta máquina e escolha Verificar de novo.",
  "SpecWithCode Connect is off on this machine, so your other machines cannot reach it. Turn on the SpecWithCode Connect switch in Settings > Machines, then choose Allow.":
    "O SpecWithCode Connect está desligado nesta máquina, então suas outras máquinas não conseguem alcançá-la. Ligue o interruptor do SpecWithCode Connect em Configurações > Máquinas e escolha Permitir.",
  "The most a thread {machine} starts here may do without asking. A thread can run with less, never more. Chosen on {machine}, on this machine's card; change it there.":
    "O máximo que uma thread iniciada aqui por {machine} pode fazer sem perguntar. Uma thread pode rodar com menos, nunca com mais. Escolhido em {machine}, no cartão desta máquina; altere lá.",
  "The same choice as in a chat.": "A mesma escolha de um chat.",
  "These machines are signed in to {account}, like this one. Pick whose agents may start work here.":
    "Estas máquinas estão conectadas a {account}, como esta. Escolha de qual delas os agentes podem iniciar trabalho aqui.",
  "This machine has no projects yet. Add a project folder here, or hand a project off to it, then tick it.":
    "Esta máquina ainda não tem projetos. Adicione uma pasta de projeto aqui, ou passe um projeto para ela, e depois marque-o.",
  "Until you stop it here or on {coordinatorLabel}. After Allow, this card says whether it renews by itself or ends on a date.":
    "Até você parar aqui ou em {coordinatorLabel}. Depois de Permitir, este cartão diz se renova sozinho ou termina numa data.",
  "Until you stop it here or on {coordinatorLabel}. It renews by itself.":
    "Até você parar aqui ou em {coordinatorLabel}. Renova sozinho.",
  "Until you stop it, here or on that machine.": "Até você parar, aqui ou naquela máquina.",
  "When this machine wakes": "Quando esta máquina acordar",
  "Where Away sends your threads, routines and coordinators when you leave this machine.":
    "Para onde Ausente envia suas threads, rotinas e coordenadores quando você sai desta máquina.",
  "Where Away sends your threads, routines and coordinators when you leave this machine. Closing the lid moves nothing.":
    "Para onde Ausente envia suas threads, rotinas e coordenadores quando você sai desta máquina. Fechar a tampa não move nada.",
  "Who is it for": "Para quem é",
  "Whose machine {machine} is": "De quem é a máquina {machine}",
  "Work from {machine}": "Trabalho de {machine}",
  "Work {machine} starts here may itself start work on one more machine, and no further. It can never loop back to {machine}.":
    "O trabalho que {machine} inicia aqui pode iniciar trabalho em mais uma máquina, e não além disso. Ele nunca pode voltar para {machine}.",
  "Work {machine} starts here may itself start work on {count} more machines, and no further. It can never loop back to {machine}.":
    "O trabalho que {machine} inicia aqui pode iniciar trabalho em mais {count} máquinas, e não além disso. Ele nunca pode voltar para {machine}.",
  "Work {machine} starts here stays here: it cannot start work on another machine from this one.":
    "O trabalho que {machine} inicia aqui fica aqui: não pode iniciar trabalho em outra máquina a partir desta.",
  "archived, uncheck to remove": "arquivado, desmarque para remover",
  "automated, uncheck to remove": "automático, desmarque para remover",
  "checking…": "verificando…",
  "folder for chats, uncheck to remove": "pasta para chats, desmarque para remover",
  "not answering right now": "sem resposta no momento",
  "not connected in this app": "não conectada neste app",
  "not signed in": "sem login",
  online: "online",
  "renews automatically": "renova automaticamente",
  "until {date}": "até {date}",
  "up to {access}": "até {access}",
  "{count} chosen projects (could not read this machine's projects)":
    "{count} projetos escolhidos (não foi possível ler os projetos desta máquina)",
  "{count} more machines": "mais {count} máquinas",
  "{count} running threads": "{count} threads em execução",
  "{count} running threads stop at {time}": "{count} threads em execução param às {time}",
  "{machine} sets it the next time it starts work here. It is the most a thread it starts here may do without asking.":
    "{machine} define isso na próxima vez que iniciar trabalho aqui. É o máximo que uma thread iniciada por ela aqui pode fazer sem perguntar.",
  "{title} (archived)": "{title} (arquivado)",
  "{title} (automated)": "{title} (automático)",
  "This window is signed out": "Esta janela saiu da conta",
  "Quit and reopen the app to sign in again.": "Feche e reabra o app para entrar de novo.",
  "SpecWithCode on this machine stopped answering":
    "O SpecWithCode nesta máquina parou de responder",
  "Quit and reopen the app to continue.": "Feche e reabra o app para continuar.",
  "SpecWithCode on this machine is busy": "O SpecWithCode nesta máquina está ocupado",
  "You can send once it catches up. Your draft stays here.":
    "Você pode enviar assim que ele se atualizar. Seu rascunho fica aqui.",
  "Catching up…": "Atualizando…",
  "Signed out of {machine}": "Saiu da conta em {machine}",
  "Signed out of this host": "Saiu da conta neste host",
  "Reload the page to sign in again.": "Recarregue a página para entrar de novo.",
  "Connecting to {machine}…": "Conectando a {machine}…",
  "Connecting to this host…": "Conectando a este host…",
  "This device is offline": "Este dispositivo está offline",
  "Nothing is sent until it is back online. Your draft stays here.":
    "Nada é enviado até voltar a ficar online. Seu rascunho fica aqui.",
  "{machine} is offline": "{machine} está offline",
  "This host is offline": "Este host está offline",
  "Reconnecting…": "Reconectando…",
  "This page shows the copy synced here, read-only.":
    "Esta página mostra a cópia sincronizada aqui, somente leitura.",
  "Never synced on this device.": "Nunca sincronizado neste dispositivo.",
  "Last synced {age}.": "Última sincronização: {age}.",
  "Synced just now.": "Sincronizado agora mesmo.",
  "Hide details": "Ocultar detalhes",
  connected: "conectado",
  "Last viewed machine not listed": "A última máquina vista não está na lista",
  "Viewing {machine}. Choose a machine to view": "Vendo {machine}. Escolha uma máquina para ver",
  "{machine}: this project's machines": "{machine}: as máquinas deste projeto",
  "Nothing is sent to another machine.": "Nada é enviado para outra máquina.",
  "Your draft stays here until it reconnects.": "Seu rascunho fica aqui até a reconexão.",
  "You can start these once it reconnects.": "Você pode iniciá-los quando reconectar.",
  "If this does not clear, reload the page.": "Se isso não se resolver, recarregue a página.",
  "You can start these once it catches up.": "Você pode iniciá-los assim que ele se atualizar.",
  Connecting: "Conectando",
  Disconnected: "Desconectado",
  "Signed out": "Saiu da conta",
  "Get {tool}": "Obter {tool}",
  "Recommended. SpecWeave runs on Node.js, and many agent tools need it.":
    "Recomendado. O SpecWeave roda em Node.js, e muitas ferramentas de agentes precisam dele.",
  "Publishes projects to GitHub and opens pull requests from the app.":
    "Publica projetos no GitHub e abre pull requests pelo app.",
  "Installed. Sign in to GitHub with gh auth login when you want to publish.":
    "Instalado. Entre no GitHub com gh auth login quando quiser publicar.",
  "Installing. Its log is below.": "Instalando. O log está abaixo.",
  "The install ended with an error. Its log is below.":
    "A instalação terminou com um erro. O log está abaixo.",
  "Not installed. One click installs it with winget, and Windows asks for your permission.":
    "Não instalado. Um clique instala com o winget, e o Windows pede sua permissão.",
  "Not installed. Download Git for Windows, install it, then press Check again.":
    "Não instalado. Baixe o Git for Windows, instale e depois pressione Verificar de novo.",
  "Not installed. Run this command in a terminal, then press Check again.":
    "Não instalado. Execute este comando em um terminal e depois pressione Verificar de novo.",
  "Not installed. Install Git with your system's package manager, then press Check again.":
    "Não instalado. Instale o Git com o gerenciador de pacotes do seu sistema e depois pressione Verificar de novo.",
  "Not installed. One click installs Node.js 22 in SpecWithCode's own folder, with no admin password. A Node.js you install yourself later still comes first.":
    "Não instalado. Um clique instala o Node.js 22 na pasta do próprio SpecWithCode, sem senha de administrador. Um Node.js que você instalar depois continua tendo prioridade.",
  "Not installed. One click installs it in SpecWithCode's own folder, with no admin password.":
    "Não instalado. Um clique instala na pasta do próprio SpecWithCode, sem senha de administrador.",
  "Not installed. Get it from its own site, then press Check again.":
    "Não instalado. Baixe do site oficial e depois pressione Verificar de novo.",
  "Install {tool}": "Instalar {tool}",
  "Git, Node.js and GitHub CLI are ready.": "Git, Node.js e GitHub CLI estão prontos.",
  "Git and Node.js are ready.": "Git e Node.js estão prontos.",
  "Optional, for publishing to GitHub: GitHub CLI": "Opcional, para publicar no GitHub: GitHub CLI",
  "Install log": "Log de instalação",
  "Starting…": "Iniciando…",
  "Install {tool} on {machine}": "Instalar {tool} em {machine}",
  "SpecWeave runs on Node.js. Once it is installed, set SpecWeave up again.":
    "O SpecWeave roda em Node.js. Depois de instalá-lo, configure o SpecWeave de novo.",
  "A new project is a Git repository. Once Git is installed, create it again.":
    "Um projeto novo é um repositório Git. Depois de instalar o Git, crie-o de novo.",
  "Publishing to GitHub uses the GitHub CLI.": "A publicação no GitHub usa o GitHub CLI.",
  "This machine runs an older SpecWithCode that cannot install it. Update SpecWithCode there, or install it yourself.":
    "Esta máquina roda um SpecWithCode antigo que não consegue instalá-lo. Atualize o SpecWithCode lá ou instale você mesmo.",
  "{tool} is already on this machine.": "{tool} já está nesta máquina.",
  "Not installed. Run this command in a terminal on that Mac, then press Check again.":
    "Não instalado. Execute este comando em um terminal nesse Mac e depois toque em Verificar de novo.",
  "Not installed. Get it from its own site, or ask someone who can maintain this machine to install it from here.":
    "Não instalado. Baixe no site oficial ou peça a alguém que pode manter esta máquina para instalar daqui.",
  "Browse…": "Procurar…",
  "Add to this machine…": "Adicionar a esta máquina…",
  "Agent status": "Status do agente",
  "Last time it was not signed in.": "Da última vez, não estava conectado.",
  "Last time it was signed in as {account}.": "Da última vez, estava conectado como {account}.",
  "Last time it was signed in.": "Da última vez, estava conectado.",
  "Not signed in": "Não conectado",
  "Sign in with {account}": "Entrar com {account}",
  "Switch account": "Trocar de conta",
  "This is the Codex command line's sign-in on this machine. The Codex app signs in separately, so changing accounts there does not change it here.":
    "Este é o login da linha de comando do Codex nesta máquina. O app Codex entra separadamente, então trocar de conta lá não muda aqui.",
  "Using another ChatGPT account in the Codex app? It signs in separately. Switch account to use it here.":
    "Usa outra conta do ChatGPT no app Codex? Ele entra separadamente. Troque de conta para usá-la aqui.",
  "Turn it on to use it in chat.": "Ative-o para usá-lo no chat.",
  "On other machines": "Em outras máquinas",
  "Reviewed by {model}": "Revisado por {model}",
  "Reviewed by {model} at {commit}": "Revisado por {model} em {commit}",
  ship: "pronto para lançar",
  "fix first": "corrigir primeiro",
  "same family as the author": "mesma família do autor",
  "Review by another model family required": "Revisão por outra família de modelos necessária",
  "{family} review required": "Revisão {family} necessária",
  "Reviewed, model not recorded": "Revisado, modelo não registrado",
  "Stopped {time}. New work is refused": "Parado {time}. Novo trabalho é recusado",
  "Stopped. New work is refused": "Parado. Novo trabalho é recusado",
  "Time limit ended {time}. New work is refused":
    "O limite de tempo terminou {time}. Novo trabalho é recusado",
  "Until {date}": "Até {date}",
  "Until I stop it": "Até eu parar",
  "Allow for": "Permitir por",
  "1 hour": "1 hora",
  "1 day": "1 dia",
  "1 week": "1 semana",
  "Allow {machine} again for": "Permitir {machine} novamente por",
  "How long {machine} may start work here": "Por quanto tempo {machine} pode iniciar trabalho aqui",
  "GitHub Copilot CLI runs on Node.js. Once it is installed, sign in again.":
    "O GitHub Copilot CLI roda com Node.js. Depois de instalado, entre de novo.",
  "Plans and tracks work in SpecWeave projects.":
    "Planeja e acompanha o trabalho em projetos SpecWeave.",
  "Recommended. Plans and tracks work in SpecWeave projects.":
    "Recomendado. Planeja e acompanha o trabalho em projetos SpecWeave.",
  "Version {version} is older than SpecWeave and Copilot need (Node.js 20 or newer). Update it where you installed it.":
    "A versão {version} é mais antiga do que SpecWeave e Copilot precisam (Node.js 20 ou mais recente). Atualize onde você o instalou.",
  "Version {version} is older than SpecWithCode needs. Update it where you installed it.":
    "A versão {version} é mais antiga do que o SpecWithCode precisa. Atualize onde você o instalou.",
  "SpecWithCode's copy is version {version}. One click replaces it with the version this release uses.":
    "A cópia do SpecWithCode está na versão {version}. Um clique a substitui pela versão que esta release usa.",
  "Not installed. One click installs it in SpecWithCode's own folder with Node.js, with no admin password.":
    "Não instalado. Um clique o instala com Node.js na pasta própria do SpecWithCode, sem senha de administrador.",
  "Update {tool}": "Atualizar {tool}",
  "After the update to {version}, SpecWithCode checks these again once no work runs on this machine.":
    "Depois da atualização para {version}, o SpecWithCode verifica isso de novo quando nenhum trabalho estiver rodando nesta máquina.",
  "After the update to {version}, an install did not finish: {detail}":
    "Depois da atualização para {version}, uma instalação não terminou: {detail}",
  "After the update to {version}, SpecWithCode installed {tools}.":
    "Depois da atualização para {version}, o SpecWithCode instalou {tools}.",
  "Git, Node.js, SpecWeave and GitHub CLI are ready.":
    "Git, Node.js, SpecWeave e GitHub CLI estão prontos.",
  "Git, Node.js and SpecWeave are ready.": "Git, Node.js e SpecWeave estão prontos.",
  "{count} tools are missing or out of date on this machine.":
    "{count} ferramentas estão faltando ou desatualizadas nesta máquina.",
  "Install everything missing": "Instalar tudo o que falta",
  "GitHub Copilot in VS Code": "GitHub Copilot no VS Code",
  "GitHub CLI signed in as {account} on {host}": "GitHub CLI conectado como {account} em {host}",
  "Copilot CLI keeps its own sign-in. Sign in once with the same account; the code goes to {host}.":
    "O Copilot CLI tem o próprio login. Entre uma vez com a mesma conta; o código vai para {host}.",
  "Copilot CLI keeps its own sign-in, and SpecWithCode never copies another app's. Sign in once with the same account.":
    "O Copilot CLI tem o próprio login, e o SpecWithCode nunca copia o de outro app. Entre uma vez com a mesma conta.",
  "Machine basics": "Básico da máquina",
  "SpecWithCode's copy is version {version}, older than this release uses.":
    "A cópia do SpecWithCode é a versão {version}, mais antiga que a usada por esta versão.",
  "Tools stay on each machine and are not copied. {machineName} still needs some before agents can work on this project there.":
    "As ferramentas ficam em cada máquina e não são copiadas. {machineName} ainda precisa de algumas antes que os agentes possam trabalhar neste projeto lá.",
  Other: "Outros",
  Total: "Total",
  "Remove chart": "Remover gráfico",
  "This chart's range is not valid.": "O intervalo deste gráfico não é válido.",
  "This chart has no numbers to draw.": "Este gráfico não tem números para desenhar.",
  "This sheet could not be read.": "Não foi possível ler esta planilha.",
  "The chart could not be saved.": "Não foi possível salvar o gráfico.",
  "Formula bar": "Barra de fórmulas",
  "Select the cells to chart first.": "Primeiro selecione as células para o gráfico.",
  "Insert chart": "Inserir gráfico",
  "Chart type": "Tipo de gráfico",
  Bar: "Barras",
  Line: "Linhas",
  Donut: "Rosca",
  "Chart title": "Título do gráfico",
  "Add chart": "Adicionar gráfico",
  "Showing the first {rows} rows and {columns} columns.":
    "Mostrando as primeiras {rows} linhas e {columns} colunas.",
  "Sheet tabs": "Abas da planilha",
  "This sheet is too large to open here.": "Esta planilha é grande demais para abrir aqui.",
  Sheet: "Planilha",
  "Can’t reach it · retrying": "Sem resposta · tentando de novo",
  "Chats and projects not counted": "Chats e projetos não contados",
  "Nothing running": "Nada em execução",
  "update available": "atualização disponível",
  current: "atual",
  "{version} is available": "{version} está disponível",
  "still reading {machines}": "ainda lendo {machines}",
  "catching up": "atualizando",
  connecting: "conectando",
  "not reachable": "inacessível",
  "unable to connect": "sem conseguir conectar",
  extra: "extra",
  "Reconnecting to {machine}…": "Reconectando a {machine}…",
  "Catching up with {machine}…": "Sincronizando com {machine}…",
  "{machine} isn't answering": "{machine} não está respondendo",
  "Can't reach {machine}": "Não é possível acessar {machine}",
  "This device has no network": "Este dispositivo está sem rede",
  "Connection to {machine} failed": "A conexão com {machine} falhou",
  "{machine} is not connected": "{machine} não está conectado",
  "{machine} needs an app update": "{machine} precisa atualizar o app",
  "{machine} is connected": "{machine} está conectado",
  "Not answering": "Sem resposta",
  "No network": "Sem rede",
  "Retrying by itself": "Tentando de novo sozinho",
  "Reconnects when the network is back": "Reconecta quando a rede voltar",
  "Last answered just now": "Respondeu agora há pouco",
  "Last answered {age} ago": "Respondeu pela última vez há {age}",
  "Reconnecting to this host…": "Reconectando a este host…",
  "This host isn't answering": "Este host não está respondendo",
  "Can't reach this host": "Não é possível acessar este host",
  "Some machines can't be reached": "Algumas máquinas estão inacessíveis",
  "not answering": "sem resposta",
  reconnecting: "reconectando",
  "This host is connected": "Este host está conectado",
  "Catching up with this host…": "Sincronizando com este host…",
  "Connection to this host failed": "A conexão com este host falhou",
  "This host is not connected": "Este host não está conectado",
  "Installed, matches this app ({version}).": "Instalado, igual a este app ({version}).",
  "Installed, version {version}; this app is {appVersion}.":
    "Instalado, versão {version}; este app é {appVersion}.",
  "Installed.": "Instalado.",
  "Installed, but it runs another copy of the app at {path}.":
    "Instalado, mas executa outra cópia do app em {path}.",
  "The command points at a copy of the app that is gone ({path}). Repair points it at this app.":
    "O comando aponta para uma cópia do app que não existe mais ({path}). Reparar aponta para este app.",
  "{path} comes from the command-line install of SpecWithCode, which keeps it up to date. The app leaves it as it is.":
    "{path} vem da instalação por linha de comando do SpecWithCode, que o mantém atualizado. O app não mexe nele.",
  "Something else is already at {path}. The app will not replace it; move it away to install the app's command there.":
    "Já existe outra coisa em {path}. O app não vai substituir; mova para instalar ali o comando do app.",
  "Not installed.": "Não instalado.",
  "Open a new terminal window to use it.": "Abra uma nova janela do terminal para usar.",
  "{folder} is not on your terminal's PATH yet, so a new terminal will not find the command.":
    "{folder} ainda não está no PATH do terminal, então um terminal novo não vai achar o comando.",
  "The app could not read your terminal's PATH. If a new terminal says command not found, add this line.":
    "O app não conseguiu ler o PATH do terminal. Se um terminal novo disser command not found, adicione esta linha.",
  "Add it to {file}": "Adicionar a {file}",
  "Adds only this line, marked as added by SpecWithCode. Remove takes it out again.":
    "Adiciona só esta linha, marcada como adicionada pelo SpecWithCode. Remover tira ela de novo.",
  "Added to {file}. Open a new terminal window to use it.":
    "Adicionado a {file}. Abra uma nova janela do terminal para usar.",
  "The specwithcode command is this app driven from a terminal: the same version as the app, talking to the app that is already running. It is not a second copy and needs no separate sign-in. Use it over SSH, on a machine with no screen, or in scripts and agents.":
    "O comando specwithcode é este app usado pelo terminal: a mesma versão, falando com o app que já está aberto. Não é uma segunda cópia e não precisa de outro login. Use via SSH, numa máquina sem tela ou em scripts e agentes.",
  "What is this?": "O que é isto?",
  "Installing writes {path}, which runs the command inside the app, and adds {folder} to your user PATH. No administrator password.":
    "Instalar cria {path}, que executa o comando dentro do app, e adiciona {folder} ao PATH do seu usuário. Sem senha de administrador.",
  "Installing adds {path}, a link to the command inside the app. Nothing else changes, and no administrator password is needed.":
    "Instalar adiciona {path}, um link para o comando dentro do app. Nada mais muda e não precisa de senha de administrador.",
  "Install command-line tool": "Instalar ferramenta de linha de comando",
  "Use this copy": "Usar esta cópia",
  "A different specwithcode at {path} comes first on your PATH, so a terminal runs that one instead. The app did not change it.":
    "Outro specwithcode em {path} vem antes no seu PATH, então o terminal executa esse. O app não mexeu nele.",
  "Command line": "Linha de comando",
  "A development build has no command to install.":
    "Uma build de desenvolvimento não tem comando para instalar.",
  "This copy of the app runs from a disk image or a temporary folder. Move SpecWithCode to Applications and open it from there first.":
    "Esta cópia do app roda de uma imagem de disco ou pasta temporária. Primeiro mova o SpecWithCode para Aplicativos e abra de lá.",
  "This copy of the app has no specwithcode command inside it. Reinstall the app.":
    "Esta cópia do app não tem o comando specwithcode. Reinstale o app.",
  "Add to PATH": "Adicionar ao PATH",
  "permission denied": "permissão negada",
  "not found": "não encontrado",
  "Something changed at {path} while the app was working, so nothing was replaced. Check it and try again.":
    "Algo mudou em {path} enquanto o app trabalhava, então nada foi substituído. Verifique e tente de novo.",
  "The app does not know this shell's startup file. Add the line yourself.":
    "O app não conhece o arquivo de inicialização deste shell. Adicione a linha você mesmo.",
  "{path} already exists and was not changed. Add the line yourself.":
    "{path} já existe e não foi alterado. Adicione a linha você mesmo.",
  "{path} could not be read in full, so the app did not change it. Add the line yourself.":
    "Não foi possível ler {path} por inteiro, então o app não o alterou. Adicione a linha você mesmo.",
  "Could not change {path} ({error}). Add the line yourself.":
    "Não foi possível alterar {path} ({error}). Adicione a linha você mesmo.",
  "The command was removed, but the line in {path} could not be taken out ({error}). Delete the line marked Added by SpecWithCode yourself.":
    "O comando foi removido, mas não foi possível tirar a linha de {path} ({error}). Apague você mesmo a linha marcada Added by SpecWithCode.",
  "The command was removed, but {folder} is still on your user PATH. Remove it in Environment Variables yourself.":
    "O comando foi removido, mas {folder} ainda está no seu PATH de usuário. Remova-o você mesmo em Variáveis de Ambiente.",
  "Could not read your user PATH.": "Não foi possível ler seu PATH de usuário.",
  "Could not update your user PATH. Add {folder} to it yourself.":
    "Não foi possível atualizar seu PATH de usuário. Adicione {folder} você mesmo.",
  "Your user PATH changed while the app was updating it. Nothing was changed; try again.":
    "Seu PATH de usuário mudou enquanto o app o atualizava. Nada foi alterado; tente de novo.",
  "The AppImage's path cannot be written into the command. Move the AppImage to a simpler folder and open it from there.":
    "O caminho do AppImage não pode ser gravado no comando. Mova o AppImage para uma pasta mais simples e abra-o de lá.",
  "Could not write {path} ({error}).": "Não foi possível gravar {path} ({error}).",
  "until you stop it": "até você parar",
  "renews by itself": "renova sozinho",
  "{from} can now start work on {to}": "{from} agora pode iniciar trabalho em {to}",
  "Could not allow {machine}": "Não foi possível permitir {machine}",
  "1 running thread stops at {time}.": "1 thread em execução para às {time}.",
  "{count} running threads stop at {time}.": "{count} threads em execução param às {time}.",
  "Its access ran out {date}.": "O acesso expirou em {date}.",
  "Its access ran out.": "O acesso expirou.",
  "Time limit ended {date}.": "O limite de tempo terminou em {date}.",
  "Stopped {date}.": "Parado em {date}.",
  "Stopped.": "Parado.",
  "{there} stopped it.": "{there} parou.",
  "{there} has not allowed it yet.": "{there} ainda não permitiu.",
  "Allow…": "Permitir…",
  "Set up…": "Configurar…",
  "Change…": "Alterar…",
  "Allow {there} to start work here for": "Permitir que {there} inicie trabalho aqui por",
  "More for {machine}": "Mais para {machine}",
  "Hide connection details": "Ocultar detalhes da conexão",
  "Let {thereLabel} start work here": "Deixar {thereLabel} iniciar trabalho aqui",
  "Allow {there} to start work here": "Permitir que {there} inicie trabalho aqui",
  "Stop {there} starting work here": "Impedir que {there} inicie trabalho aqui",
  "Allow {there} again to start work here": "Permitir de novo que {there} inicie trabalho aqui",
  Advisor: "Consultor",
  "Let threads ask a stronger model": "Permitir que as threads consultem um modelo mais forte",
  "A thread can ask a stronger model to review its approach, then keep working. Each consult spends the advisor model's usage.":
    "Uma thread pode pedir a um modelo mais forte que revise sua abordagem e depois continuar trabalhando. Cada consulta gasta uso do modelo consultor.",
  advisor: "consultor",
  "Advisor model": "Modelo consultor",
  "Claude's own advisor can be the thread's own model. A brief always goes to another model, the next one in the order.":
    "O consultor do próprio Claude pode ser o mesmo modelo da thread. Um resumo sempre vai para outro modelo, o próximo da ordem.",
  "advisor model": "modelo consultor",
  "Use the default advisor order": "Usar a ordem padrão de consultores",
  "The Complex track": "A trilha Complex",
  "Advisor: {model}": "Advisor: {model}",
  "Advisor: {model}, same model as this thread": "Advisor: {model}, o mesmo modelo desta thread",
  "Past {limit} tokens: {model}": "Acima de {limit} tokens: {model}",
  "No model can advise this thread right now.": "Nenhum modelo pode orientar esta thread agora.",
  "Claude's own advisor setting answered here: {model}":
    "Aqui respondeu a configuração de advisor do próprio Claude: {model}",
  "On Claude threads, Claude's built-in advisor reads the whole conversation on each consult. A Fable advisor is billed to Claude usage credits.":
    "Nas threads do Claude, o consultor embutido do Claude relê a conversa inteira a cada consulta. Um consultor Fable é cobrado nos créditos de uso do Claude.",
  "Claude's own advisor": "consultor do próprio Claude",
  "Context limit for Claude's advisor": "Limite de contexto do consultor do Claude",
  "Above this many tokens of context, a Claude thread sends the budgeted brief instead.":
    "Acima desta quantidade de tokens de contexto, uma thread do Claude envia o resumo limitado.",
  "context limit": "limite de contexto",
  tokens: "tokens",
  "Consults per run": "Consultas por execução",
  "Further consults in the same run are refused.":
    "Consultas adicionais na mesma execução são recusadas.",
  "consults per run": "consultas por execução",
  "Brief size": "Tamanho do resumo",
  "The most a consult sends to the advisor. Older activity is left out first.":
    "O máximo que uma consulta envia ao consultor. A atividade mais antiga sai primeiro.",
  "brief size": "tamanho do resumo",
  "Asking the advisor": "Consultando o consultor",
  "Asked the advisor": "Consultor consultado",
  "Did not ask the advisor": "Consultor não consultado",
  "The advisor gave no advice": "O consultor não deu conselho",
  "Advisor unavailable": "Consultor indisponível",
  "Claude built-in": "Integrado ao Claude",
  "The advisor is still working. Its advice arrives as a new message.":
    "O consultor ainda está trabalhando. O conselho chegará como uma nova mensagem.",
  "Still working": "Ainda trabalhando",
  "{count} left this run": "Restam {count} nesta execução",
  "Advice applied (hidden by Claude)": "Conselho aplicado (oculto pelo Claude)",
  "Advisor consult": "Consulta ao consultor",
  "Follow project (on)": "Como no projeto (ativado)",
  "Follow project (off)": "Como no projeto (desativado)",
  "Lets this thread ask a stronger model to check its work.":
    "Permite que esta thread peça a um modelo mais forte para revisar o trabalho.",
  "Has a model from another family review this thread's work when its feature is finished.":
    "Faz um modelo de outra família revisar o trabalho desta thread quando a funcionalidade estiver pronta.",
  "Remove worktrees whose chats are resolved or archived and have been inactive for this many days. Branches and chat history are kept.":
    "Excluir worktrees cujos chats estão resolvidos ou arquivados e inativos por esta quantidade de dias. Branches e o histórico do chat são mantidos.",
  "Remove worktrees whose pull request is merged and whose commits are included in the default branch, or closed without merging with every commit pushed, after 2 quiet days. A chat that is running or waiting always keeps its folder. The branch stays, so a reopened chat gets its folder back. Also removes clean, pushed worktrees agents made without a chat once their pull request is merged or closed and they have been idle for a day.":
    "Excluir worktrees cujo pull request foi mesclado e cujos commits estão na branch padrão, ou fechado sem mesclar com todos os commits enviados, após 2 dias sem atividade. Um chat em execução ou aguardando sempre mantém a pasta. A branch fica, então um chat reaberto recebe a pasta de volta. Também exclui worktrees limpas e enviadas que agentes criaram sem um chat quando o pull request é mesclado ou fechado e elas ficam um dia ociosas.",
  "Remove worktrees of resolved or archived chats whose branch has no commits beyond the default branch, after 2 quiet days.":
    "Excluir worktrees de chats resolvidos ou arquivados cuja branch não tem commits além da branch padrão, após 2 dias sem atividade.",
  "What cleanup would remove": "O que a limpeza removeria",
  "Chat worktrees and leftover downloads": "Worktrees de chats e sobras de downloads",
  "Shows what the cleanup would remove and what it keeps, and why. The check asks the Git host about each finished folder, so it runs only when you press Check.":
    "Mostra o que a limpeza removeria, o que mantém e por quê. A verificação consulta o host Git sobre cada pasta concluída, então só roda quando você clica em Verificar.",
  Check: "Verificar",
  "Clean up now": "Limpar agora",
  "Cleaning up…": "Limpando…",
  "Would be removed": "Seria removido",
  Kept: "Mantido",
  "At least {size} would be freed.": "Pelo menos {size} seriam liberados.",
  "Dependency folders are left out: their files are shared with the package store.":
    "Pastas de dependências ficam de fora: os arquivos delas são compartilhados com o armazenamento de pacotes.",
  "Some folders could not be fully checked.":
    "Algumas pastas não puderam ser totalmente verificadas.",
  "size unknown": "tamanho desconhecido",
  "Leftover files of stopped downloads": "Sobras de downloads interrompidos",
  "Nothing to remove right now.": "Nada para remover agora.",
  "Nothing was removed.": "Nada foi removido.",
  "Removed 1 folder, at least {size}.": "1 pasta removida, pelo menos {size}.",
  "Removed {count} folders, at least {size}.": "{count} pastas removidas, pelo menos {size}.",
  "The check could not finish.": "A verificação não pôde terminar.",
  "This connection cannot change this machine's storage.":
    "Esta conexão não pode alterar o armazenamento desta máquina.",
  "Delete worktrees of resolved chats": "Excluir worktrees de chats resolvidos",
  "Removes the worktree of a resolved or archived chat after 2 quiet days once everything in it is committed and pushed, including verified Git-ignored build outputs (dist, dist-electron, .astro, .build, .generated, plugins/*/lib, *.tsbuildinfo). When a project has automatic worktree cleanup enabled, kept finished worktrees still prune idle Git-ignored node_modules after 2 quiet days (reinstall dependencies if reopened). The branch stays, so a reopened chat gets its folder back.":
    "Remove a worktree de um chat resolvido ou arquivado após 2 dias sem atividade quando tudo nela estiver commitado e enviado, incluindo saídas de build verificadas ignoradas pelo Git (dist, dist-electron, .astro, .build, .generated, plugins/*/lib, *.tsbuildinfo). Quando um projeto tem a limpeza automática de worktrees ativada, worktrees concluídas que permanecem ainda limpam node_modules ociosos ignorados pelo Git após 2 dias sem atividade (reinstale as dependências se reabrir). A branch fica, então um chat reaberto recebe a pasta de volta.",
  "Its pull request merged.": "O pull request foi mesclado.",
  "Its pull request closed and every commit is on the remote.":
    "O pull request foi fechado e todos os commits estão no remoto.",
  "Its chats are resolved or archived and everything is pushed.":
    "Os chats estão resolvidos ou arquivados e tudo foi enviado.",
  "Its chat was deleted.": "O chat foi excluído.",
  "Its chats are resolved or archived and it has been inactive.":
    "Os chats estão resolvidos ou arquivados e ficou inativa.",
  "Its branch has no commits of its own.": "A branch não tem commits próprios.",
  "Leftover files of stopped downloads.": "Sobras de downloads interrompidos.",
  "Work in it has not finished.": "O trabalho nela não terminou.",
  "A chat that is still open works in it or near it.":
    "Um chat ainda aberto trabalha nela ou perto dela.",
  "It was used less than 2 days ago.": "Foi usada há menos de 2 dias.",
  "It has uncommitted changes.": "Tem alterações sem commit.",
  "It has files Git does not track.": "Tem arquivos que o Git não rastreia.",
  "It has commits that exist only on this machine.": "Tem commits que existem só nesta máquina.",
  "A stash was made on its branch.": "Um stash foi feito na branch.",
  "It has ignored files outside verified build outputs (dist, dist-electron, .astro, .build, .generated, plugins/*/lib, *.tsbuildinfo) that may hold data.":
    "Tem arquivos ignorados fora das saídas de build verificadas (dist, dist-electron, .astro, .build, .generated, plugins/*/lib, *.tsbuildinfo) que podem conter dados.",
  "It holds more media than is copied automatically.":
    "Contém mais mídia do que é copiado automaticamente.",
  "Something is working in it, or it is locked.":
    "Algo está trabalhando nela, ou ela está bloqueada.",
  "Its Git registration is broken. Check it by hand.":
    "O registro do Git está quebrado. Verifique manualmente.",
  "Another repository or hidden changes sit inside it.":
    "Há outro repositório ou alterações ocultas dentro dela.",
  "No cleanup rule covers it.": "Nenhuma regra de limpeza se aplica a ela.",
  "It could not be fully checked, so it is kept.":
    "Não foi possível verificá-la por completo, então ela foi mantida.",
  "Installed, but it does not start": "Instalado, mas não inicia",
  "Install {agent} on {machine} with this command:":
    "Instale {agent} em {machine} com este comando:",
  "Run its installer again:": "Execute o instalador de novo:",
  "Install {agent} on {machine} from its own site.": "Instale {agent} em {machine} pelo site dele.",
  "Open its install guide": "Abrir o guia de instalação",
  "Run in terminal": "Executar no terminal",
  "Waiting for the install. This page updates by itself.":
    "Aguardando a instalação. Esta página se atualiza sozinha.",
  "After it installs, choose Check again.": "Depois de instalar, escolha Verificar de novo.",
  "Switching…": "Trocando…",
  "Link {machine} to this project…": "Vincular {machine} a este projeto…",
  "Link {machine} to this project": "Vincular {machine} a este projeto",
  "Link {machine}": "Vincular {machine}",
  "Review each finished increment automatically":
    "Revisar automaticamente cada incremento concluído",
  "Review each finished increment": "Revisar cada incremento concluído",
  "When a thread you started finishes and every task of its increment is done or skipped, a model from another family reviews the work in a new thread, once per increment. Applies to this machine's projects unless a project overrides it. Reviews you or an agent ask for, and the review at increment close, run either way.":
    "Quando um thread que você iniciou termina e todas as tarefas do incremento estão feitas ou puladas, um modelo de outra família revisa o trabalho em um novo thread, uma vez por incremento. Vale para os projetos desta máquina, a menos que um projeto mude. Revisões que você ou um agente pedem, e a revisão no fechamento do incremento, acontecem de qualquer forma.",
  "When a thread you started finishes and every task of its increment is done or skipped, a model from another family reviews the work in a new thread, once per increment. Applies to this project only. Reviews you or an agent ask for, and the review at increment close, run either way.":
    "Quando um thread que você iniciou termina e todas as tarefas do incremento estão feitas ou puladas, um modelo de outra família revisa o trabalho em um novo thread, uma vez por incremento. Vale só para este projeto. Revisões que você ou um agente pedem, e a revisão no fechamento do incremento, acontecem de qualquer forma.",
  "Nothing on {machine} is replaced without asking.":
    "Nada em {machine} é substituído sem perguntar.",
  "the other machine": "a outra máquina",
  "Link with a project on another machine": "Vincular a um projeto em outra máquina",
  "No project on another connected machine. Add the folder on that machine first, then link it here.":
    "Nenhum projeto em outra máquina conectada. Primeiro adicione a pasta nessa máquina e depois vincule-a aqui.",
  "{project} on {machine}": "{project} em {machine}",
  "Not a copy:": "Não é uma cópia:",
  "Compared when you review the link.": "Comparado ao revisar o vínculo.",
  "Reading folders…": "Lendo pastas…",
  "Other projects ({count})": "Outros projetos ({count})",
  "Not copies of {project} as far as their folders show. Pick one only if it is a renamed or re-cloned copy.":
    "Pelas pastas, não são cópias de {project}. Escolha um só se for uma cópia renomeada ou clonada de novo.",
  "Review link": "Revisar vínculo",
  "1 device waiting": "1 dispositivo aguardando",
  "A Linux computer": "Um computador Linux",
  "A Mac": "Um Mac",
  "A Windows PC": "Um PC com Windows",
  "A computer": "Um computador",
  "A device cannot approve itself. Type this code on another device or on the machine.":
    "Um dispositivo não pode aprovar a si mesmo. Digite este código em outro dispositivo ou na máquina.",
  "A new device wants to use {machine}": "Um novo dispositivo quer usar {machine}",
  "{count} devices want to use {machine}": "{count} dispositivos querem usar {machine}",
  "Each one shows its own code. Type the code from the device you want to allow.":
    "Cada um mostra o próprio código. Digite o código do dispositivo que você quer permitir.",
  "Type the code shown on the device you want to allow":
    "Digite o código mostrado no dispositivo que você quer permitir",
  "Allowed {device}. It can now use {machine}.": "{device} permitido. Já pode usar {machine}.",
  "ID {id}": "ID {id}",
  "Deny {device}": "Negar {device}",
  "Signed in to SpecWithCode Connect as {account}": "Entrou no SpecWithCode Connect como {account}",
  "Signed in to your SpecWithCode Connect account": "Entrou na sua conta do SpecWithCode Connect",
  "Paired through {hub}": "Pareado por {hub}",
  "Paired through another of your machines": "Pareado por outra das suas máquinas",
  "Waiting for approval": "Aguardando aprovação",
  "This device's ID is {id}. The machine shows the same ID next to it.":
    "O ID deste dispositivo é {id}. A máquina mostra o mesmo ID ao lado dele.",
  "Open SpecWithCode on each machine below and type its code:":
    "Abra o SpecWithCode em cada máquina abaixo e digite o código dela:",
  "This device connects on its own once a machine allows it.":
    "Este dispositivo se conecta sozinho assim que uma máquina permitir.",
  "A phone": "Um celular",
  "A tablet": "Um tablet",
  "Allow {coordinatorLabel} to run work on {hereLabel}?":
    "Permitir que {coordinatorLabel} execute trabalho em {hereLabel}?",
  "Allowing…": "Permitindo…",
  "An Android phone": "Um celular Android",
  "An Android tablet": "Um tablet Android",
  "An iPad": "Um iPad",
  "An iPhone": "Um iPhone",
  "Approve this device on the machine.": "Aprove este dispositivo na máquina.",
  "Approved {date} by {approver}": "Aprovado em {date} por {approver}",
  "Checking devices…": "Verificando dispositivos…",
  "Could not reach this machine.": "Não foi possível acessar esta máquina.",
  "Could not reach this machine. Try again.":
    "Não foi possível acessar esta máquina. Tente de novo.",
  "Could not remove {device}": "Não foi possível remover {device}",
  "Could not repair the list": "Não foi possível reparar a lista",
  "Could not save the list": "Não foi possível salvar a lista",
  "Could not turn that device away": "Não foi possível recusar esse dispositivo",
  "Deny turns it away for a day.": "Negar recusa o dispositivo por um dia.",
  "Devices that can use this machine": "Dispositivos que podem usar esta máquina",
  "First seen {date}": "Visto pela primeira vez em {date}",
  "It also gets a key to this machine for a year: terminals, files, settings and sign-ins, plus access, updates and skills. Project limits stay in force.":
    "Ele também recebe uma chave desta máquina por um ano: terminais, arquivos, configurações e logins, além de acesso, atualizações e habilidades. Os limites do projeto continuam valendo.",
  "It stops using {machine} right away. To use it again, it asks with a new code.":
    "Ele para de usar {machine} na hora. Para usar de novo, ele pede com um novo código.",
  "Its app was approved here with a code, so it can open this machine. Agents here can now run work on {label}; its agents can't run work here unless you allow that in Settings > Machines. To open {label} from this app, type the code shown here into {label} once.":
    "O app dele foi aprovado aqui com um código, então ele pode abrir esta máquina. Os agentes daqui já podem executar trabalho em {label}; os agentes dele não podem trabalhar aqui, a menos que você permita em Configurações > Máquinas. Para abrir {label} por este app, digite uma vez em {label} o código mostrado aqui.",
  "Kept by the update": "Mantido pela atualização",
  "Kept by the update. Check this list.": "Mantido pela atualização. Confira esta lista.",
  Later: "Depois",
  "New device approved on {machine} by {approver}":
    "Novo dispositivo aprovado em {machine} por {approver}",
  "No device is waiting with that code. Check the code shown on the device that asked for {machine}.":
    "Nenhum dispositivo está aguardando com esse código. Confira o código mostrado no dispositivo que pediu acesso a {machine}.",
  "No other devices yet. A phone or computer signed in to SpecWithCode Connect asks here first, with a code.":
    "Ainda não há outros dispositivos. Um celular ou computador conectado ao SpecWithCode Connect pede aqui primeiro, com um código.",
  "Not sent on their own. Each secret transfer asks first, and that card appears on the machine that asks, not on this one.":
    "Não são enviados sozinhos. Cada transferência de segredos pede permissão antes, e esse cartão aparece na máquina que pede, não nesta.",
  "Open SpecWithCode on {machine} and type this code:":
    "Abra o SpecWithCode em {machine} e digite este código:",
  "Remove {device}?": "Remover {device}?",
  "Sign in to SpecWithCode Connect again on this device to ask {machine} for approval.":
    "Entre de novo no SpecWithCode Connect neste dispositivo para pedir aprovação a {machine}.",
  "The device list on {machine} is damaged, so other devices are turned away until it is repaired. Repair starts an empty list; devices then ask again with a code.":
    "A lista de dispositivos em {machine} está danificada, então outros dispositivos são recusados até ela ser reparada. O reparo começa uma lista vazia; depois os dispositivos pedem de novo com um código.",
  "The device list on {machine} is damaged. Open SpecWithCode on {machine} to repair it.":
    "A lista de dispositivos em {machine} está danificada. Abra o SpecWithCode em {machine} para repará-la.",
  "The list is right": "A lista está certa",
  "These devices were in use when {machine} updated, so they were kept. Remove any you do not know.":
    "Estes dispositivos estavam em uso durante a atualização de {machine}, então foram mantidos. Remova os que você não conhece.",
  "This device connects on its own once {machine} allows it.":
    "Este dispositivo se conecta sozinho assim que {machine} permitir.",
  "This machine cannot check new devices yet. Open SpecWithCode on it and update.":
    "Esta máquina ainda não consegue verificar novos dispositivos. Abra o SpecWithCode nela e atualize.",
  "This machine does not ask before new devices connect yet. Update it to choose which devices can use it.":
    "Esta máquina ainda não pergunta antes de novos dispositivos se conectarem. Atualize-a para escolher quais dispositivos podem usá-la.",
  "Too many wrong codes. Type the code on {machine} itself, or wait 10 minutes.":
    "Muitos códigos errados. Digite o código diretamente em {machine} ou aguarde 10 minutos.",
  "Try again.": "Tente de novo.",
  "Turning away…": "Recusando…",
  "6 characters": "6 caracteres",
  "Type the code shown on {device}": "Digite o código mostrado em {device}",
  "another device": "outro dispositivo",
  "the update": "atualização",
  "{coordinatorLabel} receives a key to {hereLabel} for a year: terminals, files, settings and sign-ins, plus access, updates and skills. Its work is capped at {cap}. Project limits stay in force. Each secret transfer asks first, on {coordinatorLabel}.":
    "{coordinatorLabel} recebe uma chave de {hereLabel} por um ano: terminais, arquivos, configurações e logins, além de acesso, atualizações e habilidades. O trabalho tem limite de {cap}. Os limites do projeto continuam valendo. Cada transferência de segredos pede permissão antes, em {coordinatorLabel}.",
  "{count} devices waiting": "{count} dispositivos aguardando",
  "{device} can now use {machine}": "{device} já pode usar {machine}",
  "{device} is asking. It signed in to SpecWithCode Connect as {account}.":
    "{device} está pedindo acesso. Ele entrou no SpecWithCode Connect como {account}.",
  "{device} is asking. It signed in to your SpecWithCode Connect account.":
    "{device} está pedindo acesso. Ele entrou na sua conta do SpecWithCode Connect.",
  "{device} is waiting to use {machine}.": "{device} está aguardando para usar {machine}.",
  "{label} joined": "{label} entrou",
  "{machine} no longer lets this device in. Approve it again in SpecWithCode on {machine}.":
    "{machine} não deixa mais este dispositivo entrar. Aprove de novo no SpecWithCode em {machine}.",
  "Allow lets that device's SpecWithCode app open {machine} and use its chats and the work they start, terminals, files, settings and sign-ins, and approve or remove other devices. Letting another machine's agents run work here is a separate choice.":
    "Permitir deixa o app SpecWithCode desse dispositivo abrir {machine} e usar os chats e o trabalho que eles iniciam, terminais, arquivos, configurações e logins, e aprovar ou remover outros dispositivos. Deixar os agentes de outra máquina trabalharem aqui é uma escolha à parte.",
  "Asked at {time}": "Pedido às {time}",
  "The name is what the device calls itself. The code is what proves it is the device in front of you, so allow only a code you can read on it.":
    "O nome é o próprio dispositivo que escolhe. Só o código prova que é o dispositivo na sua frente, então permita apenas um código que você consiga ler nele.",
  "Too many devices are waiting for approval on {machine}. Try again in a few minutes.":
    "Há dispositivos demais aguardando aprovação em {machine}. Tente de novo em alguns minutos.",
  "{device} is asking. It was paired through another of your machines.":
    "{device} está pedindo acesso. Ele foi pareado por outra das suas máquinas.",
  "{device} is asking. It was paired through {hub}.":
    "{device} está pedindo acesso. Ele foi pareado por {hub}.",
  "{machine} turned this device away. Ask again tomorrow, or approve it in SpecWithCode on {machine}.":
    "{machine} recusou este dispositivo. Peça de novo amanhã ou aprove-o no SpecWithCode em {machine}.",
  "Different machine at address": "Outra máquina no endereço",
  "{machine}'s address now answers as a different SpecWithCode":
    "O endereço de {machine} agora responde como outro SpecWithCode",
  "This host's address now answers as a different SpecWithCode":
    "O endereço deste host agora responde como outro SpecWithCode",
  "Open Settings > Machines to fix it.": "Abra Configurações > Máquinas para corrigir.",
  "Resolved history from {machines} could not be loaded.":
    "Não foi possível carregar o histórico resolvido de {machines}.",
  "Resolved history from another machine could not be loaded.":
    "Não foi possível carregar o histórico resolvido de outra máquina.",
  "Set up for {project} on {machine}": "Configurar para {project} em {machine}",
  "Unavailable machine": "Máquina indisponível",
  "No machines": "Nenhuma máquina",
  "Each machine keeps its own. Changes here only affect {machine}.":
    "Cada máquina tem os seus. As alterações aqui afetam apenas {machine}.",
  "Not on {machine}": "Não está em {machine}",
  "Needs sign-in": "Requer início de sessão",
  "Update available {version}": "Atualização disponível: {version}",
  "Built into the agent": "Incluídas no agente",
  "Read {time}, scan incomplete": "Lido às {time}, análise incompleta",
  "Read {time}": "Lido às {time}",
  "Offline, not read": "Offline, não lido",
  "No project there, not read": "Sem projeto lá, não lido",
  "Could not be read": "Não foi possível ler",
  "copies differ": "as cópias diferem",
  "Across machines": "Entre máquinas",
  "No skills reported in these reads.": "Nenhuma skill reportada nestas leituras.",
  "Showing the first 32 machines. Open Connections to inspect the rest.":
    "A mostrar as primeiras 32 máquinas. Abra Ligações para ver as restantes.",
  "The machine list could not be refreshed. Listed machines may be out of date.":
    "Não foi possível atualizar a lista de máquinas. As máquinas listadas podem estar desatualizadas.",
  "These come with the agent or its account. They are listed so you can see what it loads, and cannot be installed, switched off or edited here.":
    "Vêm com o agente ou com a sua conta. São listadas para que veja o que ele carrega e não podem ser instaladas, desligadas nem editadas aqui.",
  "{agent}: no skills installed on {machine}": "{agent}: nenhuma skill instalada em {machine}",
  "This project has no folder on {machine}. Pick another machine above.":
    "Este projeto não tem pasta em {machine}. Escolha outra máquina acima.",
  "Nothing is installed on {machine} yet.": "Ainda não há nada instalado em {machine}.",
  "Skills view": "Vista de skills",
  "You are on {machine}": "Está em {machine}",
  "{machine} is offline. Its settings show when it reconnects.":
    "{machine} está offline. As definições aparecem quando voltar a ligar-se.",
  "You can look at {machine}'s settings from this sign-in, but not change them.":
    "Com este início de sessão pode ver as definições de {machine}, mas não alterá-las.",
  "Needs permission to change files and run vskill here.":
    "É preciso permissão para alterar arquivos e executar o vskill aqui.",
  "Needs permission to change settings on this machine.":
    "É preciso permissão para alterar as configurações desta máquina.",
  "Loaded now": "Carregado agora",
  "Next message": "Próxima mensagem",
  "Next session": "Próxima sessão",
  "Update available": "Atualização disponível",
  "Changed at source": "Alterado na origem",
  "Not updated from here": "Não é atualizado daqui",
  "Needs GitHub sign-in": "Requer login no GitHub",
  "Name the repo as owner/repo or paste its GitHub link.":
    "Informe o repositório como owner/repo ou cole o link do GitHub.",
  "Sign in to GitHub on {machine} to read {repo}": "Entre no GitHub em {machine} para ler {repo}",
  "GitHub has no {repo} for the account signed in on {machine}.":
    "O GitHub não tem {repo} para a conta conectada em {machine}.",
  "GitHub is limiting reads from {machine}. Sign in to GitHub there or try again later.":
    "O GitHub está limitando as leituras de {machine}. Entre no GitHub nela ou tente mais tarde.",
  "GitHub could not be reached from {machine}.":
    "Não foi possível acessar o GitHub a partir de {machine}.",
  "Installed {skill} {version}": "Instalado {skill} {version}",
  "Updated {skill} to {version}": "{skill} atualizado para {version}",
  "{skill} is already up to date": "{skill} já está atualizado",
  "Skipped {skill}": "{skill} ignorado",
  "{skill} was not changed": "{skill} não foi alterado",
  "Search skills and notes": "Buscar skills e notas",
  "Search installed skills, connected repos and notes":
    "Busque em skills instaladas, repositórios conectados e notas",
  "Installed on {machine}": "Instaladas em {machine}",
  "No installed skill matches.": "Nenhuma skill instalada corresponde.",
  "Available in a connected repo": "Disponíveis em um repositório conectado",
  "No skill in a connected repo matches.": "Nenhuma skill de um repositório conectado corresponde.",
  Private: "Privado",
  Notes: "Notas",
  "No Obsidian vault on {machine}.": "Não há cofre do Obsidian em {machine}.",
  "No note matches.": "Nenhuma nota corresponde.",
  "Open in Obsidian": "Abrir no Obsidian",
  "More notes may match. Narrow the search.": "Pode haver mais notas. Refine a busca.",
  "Obsidian on {machine} did not open the note.": "O Obsidian em {machine} não abriu a nota.",
  "When each agent has it": "Quando cada agente a tem",
  "Versions and updates": "Versões e atualizações",
  "Update all ({count})": "Atualizar tudo ({count})",
  "No skill on {machine} records a source yet.":
    "Nenhuma skill em {machine} registra uma origem ainda.",
  "Skill repos": "Repositórios de skills",
  "Connected on {machine} only. A private repo is read with the GitHub sign-in on {machine} and is never sent to a registry.":
    "Conectados apenas em {machine}. Um repositório privado é lido com o login do GitHub em {machine} e nunca é enviado a um registro.",
  "Skill repo": "Repositório de skills",
  "owner/repo or a GitHub link": "owner/repo ou um link do GitHub",
  Suggested: "Sugeridos",
  "Connect {repo}": "Conectar {repo}",
  Public: "Público",
  "Skills: {count}": "Skills: {count}",
  "No skills found in this repo.": "Nenhuma skill encontrada neste repositório.",
  "This repo holds more skills than are listed here.":
    "Este repositório tem mais skills do que as listadas aqui.",
  "Agent access": "Acesso dos agentes",
  "MCP servers": "Servidores MCP",
  "Preview and recording": "Prévia e gravação",
  "Integrations sections": "Seções de Integrações",
  "Set up on {machine}": "Configurar em {machine}",
  "Only in this app window": "Somente nesta janela do app",
  "Saved in the app on this computer. Other machines and your phone keep their own.":
    "Salvo no app deste computador. As outras máquinas e o seu celular têm os seus.",
  "Its settings show when it reconnects. Pick another machine above to set that one up.":
    "As configurações aparecem quando ela se reconectar. Escolha outra máquina acima para configurá-la.",
  "Needs an app update": "Precisa atualizar o app",
  "No permission": "Sem permissão",
  "Agents use your signed-in Chrome through the SpecWithCode extension. It has its own settings page.":
    "Os agentes usam o seu Chrome conectado por meio da extensão do SpecWithCode. Ele tem a própria página de configurações.",
  "Open Chrome settings": "Abrir configurações do Chrome",
  "Manage hosts": "Gerenciar hosts",
  "Manage profiles": "Gerenciar perfis",
  "Profiles: {count}": "Perfis: {count}",
  "Device hosts: {count}": "Hosts de dispositivos: {count}",
  "Let this machine continue a coordinator": "Permitir que esta máquina continue um coordenador",
  "Separate project · also on {machine}": "Projeto separado · também em {machine}",
  "{machine} has this repository as a separate project. Link them from the project menu to share one coordinator, plan and memory.":
    "{machine} tem este repositório como um projeto separado. Vincule-os no menu do projeto para compartilhar um só coordenador, plano e memória.",
  "No other machine has this project.": "Nenhuma outra máquina tem este projeto.",
  "Connect to see its state": "Conecte para ver o estado",
  "This app cannot see this machine, so it cannot tell what it does for this project.":
    "Este app não vê esta máquina, então não sabe dizer o que ela faz neste projeto.",
  "Continue here": "Continuar aqui",
  "{project} is on {machine}. The coordinator stays on {main}.":
    "{project} está em {machine}. O coordenador fica em {main}.",
  "{machine} has this repository as a separate project whose coordinator is on {main}. Nothing was linked.":
    "{machine} tem este repositório como um projeto separado, cujo coordenador está em {main}. Nada foi vinculado.",
  "{machine} has this repository as a separate project. Nothing was linked.":
    "{machine} tem este repositório como um projeto separado. Nada foi vinculado.",
  "Continue the coordinator on {machine}": "Continuar o coordenador em {machine}",
  "{project} on your machines": "{project} nas suas máquinas",
  "Separate project: {machine} added this repository on its own, with its own coordinator, threads and memory.":
    "Projeto separado: {machine} adicionou este repositório por conta própria, com o próprio coordenador, threads e memória.",
  "Pick a machine to see its threads and files. Nothing moves until you sync or hand off.":
    "Escolha uma máquina para ver os threads e arquivos dela. Nada se move até você sincronizar ou passar o coordenador.",
  "These are separate projects for this repository, each with its own coordinator, threads and memory. You can still open and message each one.":
    "São projetos separados para este repositório, cada um com o próprio coordenador, threads e memória. Você ainda pode abrir cada um e enviar mensagens a ele.",
  "Connect…": "Conectar…",
  "Makes the project on {machine} part of this one. The coordinator stays where it is, and threads and files stay where they are. You confirm what {machine} gives up first.":
    "Torna o projeto em {machine} parte deste. O coordenador fica onde está, e os threads e os arquivos ficam onde estão. Antes você confirma do que {machine} abre mão.",
  "Work on {machine}": "Trabalho em {machine}",
  "Continue in the folder already there": "Continuar na pasta que já existe lá",
  "Other machine": "Outra máquina",
  "{project} was not found on another machine.": "{project} não foi encontrado em outra máquina.",
  "Preparing the machine that keeps its coordinator…":
    "Preparando a máquina que mantém o coordenador…",
  "Joining the other machine…": "Incluindo a outra máquina…",
  "Copying notes and listing both machines…": "Copiando as notas e listando as duas máquinas…",
  "Reading both machines…": "Lendo as duas máquinas…",
  "The coordinator cannot continue on {machine}: it has this repository as a separate project. Link it first.":
    "O coordenador não pode continuar em {machine}: ela tem este repositório como um projeto separado. Vincule-a primeiro.",
  "Continues in a folder already saved there, which updates from origin. Always moves the coordinator there.":
    "Continua em uma pasta já salva lá, que é atualizada a partir do origin. Sempre move o coordenador para lá.",
  "Not available: that machine already has the coordinator.":
    "Indisponível: essa máquina já tem o coordenador.",
  "Not available: it would move the coordinator into a separate project.":
    "Indisponível: moveria o coordenador para um projeto separado.",
  "On {machine}. Not on this device.": "Em {machine}. Não está neste dispositivo.",
  "This machine has not confirmed where the coordinator is yet. Reconnect it to send messages.":
    "Esta máquina ainda não confirmou onde está o coordenador. Reconecte-a para enviar mensagens.",
  "Separate project": "Projeto separado",
  "From {source}. {machine} has this repository as a separate project (coordinator on {main}).":
    "De {source}. {machine} tem este repositório como um projeto separado (coordenador em {main}).",
  "From {source}. {machine} has this repository as a separate project.":
    "De {source}. {machine} tem este repositório como um projeto separado.",
  "From {source}. The coordinator continues on {machine}.":
    "De {source}. O coordenador continua em {machine}.",
  "From {source}. The coordinator continues on the machine you choose.":
    "De {source}. O coordenador continua na máquina que você escolher.",
  "From {source}. The coordinator stays on {main}.": "De {source}. O coordenador fica em {main}.",
  "From {source}.": "De {source}.",
  "Only files go into {machine}'s folder. Its coordinator stays on {main}. To make them one project, link {source} to it from the machine menu.":
    "Só os arquivos vão para a pasta de {machine}. O coordenador dela fica em {main}. Para que sejam um só projeto, vincule {source} pelo menu de máquinas.",
  "Only files go into {machine}'s folder. Its coordinator does not change. To make them one project, link {source} to it from the machine menu.":
    "Só os arquivos vão para a pasta de {machine}. O coordenador dela não muda. Para que sejam um só projeto, vincule {source} pelo menu de máquinas.",
  "The coordinator stays where it is.": "O coordenador fica onde está.",
  "Finishing the move…": "Concluindo a mudança…",
  "This window cannot open {machine}": "Esta janela não consegue abrir {machine}",
  "Offline · last seen {time}": "Offline · última atividade: {time}",
  "this project": "este projeto",
  Send: "Enviar",
  "{machine} has not confirmed where the coordinator is yet. Reconnect it to send messages.":
    "{machine} ainda não confirmou onde está o coordenador. Reconecte a máquina para enviar mensagens.",
  "Coordinator conversations": "Conversas do coordenador",
  Threads: "Threads",
  "another machine": "outra máquina",
  "Coordinator on {machine}": "Coordenador em {machine}",
  "On {here} and {machines}": "Em {here} e {machines}",
  "On {machines} and {last}": "Em {machines} e {last}",
  "On {coordinator} (coordinator) and {last}": "Em {coordinator} (coordenador) e {last}",
  "On {coordinator} (coordinator), {machines} and {last}":
    "Em {coordinator} (coordenador), {machines} e {last}",
  "Connect {machine}": "Conectar {machine}",
  "Project on another machine": "Projeto em outra máquina",
  "Not reachable from here": "Inacessível daqui",
  "Sign in to reach {machine}": "Entre para acessar {machine}",
  "Can't reach {machine} from this window": "Não é possível acessar {machine} por esta janela",
  "Signed out of SpecWithCode Connect": "Você saiu do SpecWithCode Connect",
  "This machine is not affected.": "Este computador não é afetado.",
  "Needs sign-in. Sign in to SpecWithCode Connect to reach it from this window":
    "Precisa entrar. Entre no SpecWithCode Connect para acessar por esta janela",
  "Sign in to SpecWithCode Connect to reach it from this window.":
    "Entre no SpecWithCode Connect para acessar por esta janela.",
  "This window reaches it through SpecWithCode Connect and is signed out. Sign in to reach it again.":
    "Esta janela acessa por meio do SpecWithCode Connect e está sem login. Entre para acessar de novo.",
  "{machines} can't be reached from this window until you sign in.":
    "{machines}: inacessível nesta janela até você entrar.",
  "Still connected: {machines}.": "Ainda conectados: {machines}.",
  "Some of your machines can't be reached from this window until you sign in. This machine is not affected.":
    "Alguns dos seus computadores ficam inacessíveis nesta janela até você entrar. Este computador não é afetado.",
  "{machine} is running, but this window can't reach it until you sign in.":
    "{machine} está ligado, mas esta janela não consegue acessá-lo até você entrar.",
  "{machines} are running, but this window can't reach them until you sign in.":
    "{machines} estão ligados, mas esta janela não consegue acessá-los até você entrar.",
  "Sign in to reach this machine": "Entre para acessar este computador",
  // First-run setup: the Access step, its rows and the shared Chrome steps.
  "Chrome and Safari profiles and history": "Perfis e histórico do Chrome e do Safari",
  Mail: "Mail",
  Messages: "Mensagens",
  "Photos library": "Fototeca do Fotos",
  "Time Machine backups": "Backups do Time Machine",
  "Other apps' data": "Dados de outros apps",
  "Screen Recording": "Gravação de Tela",
  Accessibility: "Acessibilidade",
  "Every agent on {machine}, in every project and with every provider, gets this until you turn it off in System Settings.":
    "Todos os agentes em {machine}, em todo projeto e com todo provedor, recebem isso até você desativar nos Ajustes do Sistema.",
  "Setup works without Connect, and you can add it later in Settings > Machines.":
    "A configuração funciona sem o Connect, e você pode adicioná-lo depois em Configurações > Máquinas.",
  "Each row has its own button. Change any of it later in Settings.":
    "Cada linha tem o próprio botão. Você pode mudar qualquer uma depois em Configurações.",
  "Continue changes nothing.": "Continuar não muda nada.",
  "On {machines}.": "Em {machines}.",
  "Full access: agents edit and run without asking each time.":
    "Acesso total: os agentes editam e executam sem perguntar toda vez.",
  "What it allows": "O que permite",
  "New chats start with Full access.": "Novos chats começam com acesso total.",
  "New chats stay Supervised.": "Novos chats continuam supervisionados.",
  "New chats keep their current access.": "Novos chats mantêm o acesso atual.",
  "Change it in Settings > General.": "Mude em Configurações > Geral.",
  "Files and commands": "Arquivos e comandos",
  "Not changed": "Sem alteração",
  Change: "Mudar",
  "Checking Chrome…": "Verificando o Chrome…",
  "{machine} is offline.": "{machine} está offline.",
  "Turned off by your team's rules.": "Desativado pelas regras da sua equipe.",
  "This window cannot pair a browser with {machine}.":
    "Esta janela não pode parear um navegador com {machine}.",
  "Chrome is not installed on {machine}.": "O Chrome não está instalado em {machine}.",
  "{asking} asks to use this Chrome for its threads.":
    "{asking} pede para usar este Chrome nas suas threads.",
  "{asking} asks to use this Chrome for its threads. This window cannot answer it: answer in Settings > Chrome where you can change access.":
    "{asking} pede para usar este Chrome nas suas threads. Esta janela não pode responder: responda em Configurações > Chrome, onde você pode mudar o acesso.",
  "Paired, not answering. Open Chrome, or reconnect.":
    "Pareado, sem resposta. Abra o Chrome ou reconecte.",
  "{profiles}: an older extension.": "{profiles}: uma extensão mais antiga.",
  "Update the extension": "Atualizar a extensão",
  "{profiles}: not from the Chrome Web Store.": "{profiles}: fora da Chrome Web Store.",
  "{profiles}: give it a name agents can tell apart.":
    "{profiles}: dê um nome que os agentes consigam distinguir.",
  "Paired: {names}": "Pareado: {names}",
  "Pair another profile": "Parear outro perfil",
  "Your browser": "Seu navegador",
  "That did not go through. Try again.": "Não deu certo. Tente de novo.",
  "Screen Recording and Accessibility are allowed.":
    "Gravação de Tela e Acessibilidade estão permitidas.",
  "Partly allowed: {missing} is still off.": "Permitido em parte: falta ativar {missing}.",
  "Needs reopening: macOS applies Screen Recording after SpecWithCode reopens.":
    "Precisa reabrir: o macOS aplica a Gravação de Tela depois que o SpecWithCode reabre.",
  "Could not check the Mac's permissions.": "Não foi possível verificar as permissões do Mac.",
  "Agents see the screen and click and type in any app.":
    "Os agentes veem a tela e clicam e digitam em qualquer app.",
  "Mac apps": "Apps do Mac",
  "Agents use only the Chrome profiles you pair, and only while they are paired.":
    "Os agentes usam só os perfis do Chrome que você parear, e só enquanto estiverem pareados.",
  "They work in the live browser, in a blue tab group you can pull a tab out of. They never read Chrome's files on disk, which Full Disk Access would open to every agent.":
    "Eles trabalham no navegador aberto, em um grupo de abas azul do qual você pode tirar uma aba. Nunca leem os arquivos do Chrome no disco, que o Acesso Total ao Disco abriria para todos os agentes.",
  "SpecWithCode reads Chrome's profile names to show this list.":
    "O SpecWithCode lê os nomes dos perfis do Chrome para mostrar esta lista.",
  "Pick the profile where the accounts agents need are signed in.":
    "Escolha o perfil em que estão conectadas as contas de que os agentes precisam.",
  "One profile is enough when everything agents need is signed in there. Pair a second one for a work account or another brand's accounts. The browser tools never reach a profile you did not pair.":
    "Um perfil basta quando tudo de que os agentes precisam está conectado nele. Pareie um segundo para uma conta de trabalho ou as contas de outra marca. As ferramentas do navegador nunca alcançam um perfil que você não pareou.",
  "Agents use the profile you name.": "Os agentes usam o perfil que você indicar.",
  "It opens in the Chrome profile you used last. To pair another, switch to it in Chrome first.":
    "Abre no último perfil do Chrome que você usou. Para parear outro, troque para ele no Chrome primeiro.",
  "Anyone with this code can pair a browser with this computer.":
    "Qualquer pessoa com este código pode parear um navegador com este computador.",
  "Chrome profile": "Perfil do Chrome",
  "Pick a profile above first.": "Escolha um perfil acima primeiro.",
  "Opens the store page in {profile}.": "Abre a página da loja em {profile}.",
  "Opens the store page in Chrome.": "Abre a página da loja no Chrome.",
  "Paste it in the extension's page, or click its icon in Chrome's toolbar and paste it there.":
    "Cole na página da extensão, ou clique no ícone dela na barra do Chrome e cole lá.",
  "Waiting for Chrome…": "Aguardando o Chrome…",
  "The pairing code could not be read. Try again.":
    "Não foi possível ler o código de pareamento. Tente de novo.",
  "The code could not be copied. Press Show instead.":
    "Não foi possível copiar o código. Toque em Mostrar.",
  "Developer: allow copies not from the Chrome Web Store":
    "Desenvolvedor: permitir cópias que não são da Chrome Web Store",
  "Off, only the SpecWithCode Browser from the Chrome Web Store can connect to {machine}. On, any other extension id can connect too, such as a copy loaded by hand in chrome://extensions, but still only with the pairing code, and it is marked not from the Chrome Web Store. Turning it off disconnects those copies.":
    "Desligado, só o SpecWithCode Browser da Chrome Web Store pode se conectar a {machine}. Ligado, qualquer outro id de extensão também pode, como uma cópia carregada à mão em chrome://extensions, mas ainda só com o código de pareamento, e ela fica marcada como não sendo da Chrome Web Store. Desligar desconecta essas cópias.",
  "Give it a name agents can tell apart": "Dê um nome que os agentes consigam distinguir",
  "What agents can use on this {machine}": "O que os agentes podem usar neste {machine}",
  "What agents can use": "O que os agentes podem usar",
  "Some tasks need it: listing Chrome profiles, reading Mail or Messages, searching Safari history, or working with another app's files. macOS blocks these for every app until you allow it.":
    "Algumas tarefas precisam dele: listar perfis do Chrome, ler o Mail ou o Mensagens, pesquisar o histórico do Safari ou trabalhar com arquivos de outro app. O macOS bloqueia isso para todos os apps até você permitir.",
  "What it unlocks": "O que ele libera",
  "A prompt hidden in a web page or file could ask an agent to read your mail. Turn it on only if you need it.":
    "Uma instrução escondida em uma página da web ou em um arquivo pode pedir a um agente que leia seus e-mails. Ative só se precisar.",
  "In System Settings › Privacy & Security › Full Disk Access, turn on":
    "Em Ajustes do Sistema › Privacidade e Segurança › Acesso Total ao Disco, ative",
  "Agents here run under a background service, so macOS asks about it, not the app. In System Settings › Privacy & Security › Full Disk Access, add":
    "Aqui os agentes rodam sob um serviço em segundo plano, então o macOS pergunta sobre ele, não sobre o app. Em Ajustes do Sistema › Privacidade e Segurança › Acesso Total ao Disco, adicione",
  "How Full Disk Access works and how to turn it off":
    "Como o Acesso Total ao Disco funciona e como desativá-lo",
  "Full Disk Access for agents: allowed, restart running threads":
    "Acesso Total ao Disco para agentes: permitido, reinicie as threads em execução",
  "Full Disk Access for agents: allowed": "Acesso Total ao Disco para agentes: permitido",
  "Full Disk Access for agents: could not be checked":
    "Acesso Total ao Disco para agentes: não foi possível verificar",
  "Full Disk Access for agents: off": "Acesso Total ao Disco para agentes: desligado",
  "Privacy access": "Acesso de privacidade",
  "Restart needed": "Precisa reiniciar",
  Optional: "Opcional",
  "New agent runs have it. Threads that were already running get it after they restart.":
    "Novas execuções de agentes já têm. Threads que já estavam rodando recebem depois de reiniciar.",
  "Optional. Agents on": "Opcional. Os agentes em",
  "can't read Chrome or Safari profiles, Mail, Messages, Notes or other apps' data.":
    "não podem ler perfis do Chrome ou do Safari, o Mail, o Mensagens, o Notas nem dados de outros apps.",
  "What this allows": "O que isso permite",
  "Open System Settings": "Abrir Ajustes do Sistema",
  "Open SpecWithCode on": "Abra o SpecWithCode em",
  "to allow it there.": "para permitir lá.",
  "Full Disk Access for agents (optional)": "Acesso Total ao Disco para agentes (opcional)",
  "Already allowed on this Mac.": "Já permitido neste Mac.",
  "You can skip this. It is also in Settings › Machines, and agents ask when a task needs it.":
    "Você pode pular isto. Também está em Configurações › Máquinas, e os agentes perguntam quando uma tarefa precisa.",
  "Use claude, codex and specweave in Terminal too. Adds one marked block to your shell startup file; turn it off any time in Settings > General.":
    "Use claude, codex e specweave no Terminal também. Adiciona um bloco marcado ao arquivo de inicialização do seu shell; desative quando quiser em Configurações > Geral.",
  "Your Connect sign-in ends at {time}": "Seu login no Connect termina às {time}",
  "Sign in again to keep reaching {machines} from this window.":
    "Entre novamente para continuar acessando {machines} por esta janela.",
  "Sign in again now": "Entrar novamente agora",
  "SpecWithCode Connect did not accept this sign-in":
    "O SpecWithCode Connect não aceitou este login",
  "Sign in again to reach your machines through SpecWithCode Connect.":
    "Entre novamente para acessar suas máquinas pelo SpecWithCode Connect.",
  "Sign in again": "Entrar novamente",
  first: "primeiro",
  "None of the ready agents runs a model on this list.":
    "Nenhum dos agentes prontos usa um modelo desta lista.",
  "No reviewer yet.": "Ainda não há revisor.",
  "A review needs a model from a second family, such as {first} or {second}.":
    "Uma revisão precisa de um modelo de outra família, como {first} ou {second}.",
  "Add one": "Adicionar um",
  "+{n} more": "+{n} mais",
  "Ready once an agent is signed in.": "Pronto assim que um agente entrar.",
  // 1398: the first feature guide and its offer.
  "Your first feature": "Sua primeira funcionalidade",
  "Turn SpecWeave on": "Ativar o SpecWeave",
  "Ask for it whole": "Pedir tudo de uma vez",
  "Read the review": "Ler a revisão",
  "This project has no plans or board yet. Turn SpecWeave on.":
    "Este projeto ainda não tem planos nem quadro. Ative o SpecWeave.",
  "Show me": "Mostrar",
  "Ask for the whole feature in one request. Your agents plan it, build it, review it and close it.":
    "Peça a funcionalidade inteira em um só pedido. Seus agentes planejam, constroem, revisam e fecham.",
  "Ask for the whole feature in one request. Your agents plan it, build it and close it.":
    "Peça a funcionalidade inteira em um só pedido. Seus agentes planejam, constroem e fecham.",
  "Write it for me": "Escrever para mim",
  "Open the thread": "Abrir a conversa",
  Planning: "Planejando",
  "Working: {done} of {total} tasks": "Trabalhando: {done} de {total} tarefas",
  "In review": "Em revisão",
  "Fixing what the review found": "Corrigindo o que a revisão encontrou",
  "When the card is in Done, open it and read what the review found.":
    "Quando o cartão estiver em Concluído, abra-o e leia o que a revisão encontrou.",
  "Open the review": "Abrir a revisão",
  Ship: "Pronta para entregar",
  "Fix first": "Corrigir antes",
  "No verdict": "Sem veredito",
  "A reviewer": "Um revisor",
  "Reviewed by {model}, the same family that built it.":
    "Revisada por {model}, da mesma família que a construiu.",
  "No review ran. A review needs a model from a second family, such as {codex} or {muse}.":
    "Nenhuma revisão foi feita. Uma revisão precisa de um modelo de uma segunda família, como {codex} ou {muse}.",
  "No review is recorded for this feature.":
    "Nenhuma revisão está registrada para esta funcionalidade.",
  "Skip this step": "Pular esta etapa",
  "Leave the guide": "Sair do guia",
  "Waiting on this step. The Board tab says what went wrong.":
    "Esta etapa está esperando. A aba Quadro diz o que deu errado.",
  "Waiting on this step. The coordinator's last message says why.":
    "Esta etapa está esperando. A última mensagem do coordenador diz por quê.",
  "That is the loop: plan, board, work, review, done.":
    "Esse é o ciclo: plano, quadro, trabalho, revisão, concluído.",
  "Review finished features in all projects on this Mac":
    "Revisar funcionalidades concluídas em todos os projetos deste Mac",
  "Each review uses the reviewer's plan.": "Cada revisão usa o plano do revisor.",
  "On for all projects on this Mac. Each review uses the reviewer's plan.":
    "Ativado para todos os projetos deste Mac. Cada revisão usa o plano do revisor.",
  "Remove the sample project": "Remover o projeto de exemplo",
  "Remove {name} from SpecWithCode? Its folder and files stay on disk.":
    "Remover {name} do SpecWithCode? A pasta e os arquivos ficam no disco.",
  "Build a first feature": "Crie uma primeira funcionalidade",
  "Your agents plan and build one small feature and another model reviews it, on your own plans.":
    "Seus agentes planejam e constroem uma pequena funcionalidade e outro modelo a revisa, nos seus próprios planos.",
  "Try a first feature": "Testar uma primeira funcionalidade",
  "Sign in an agent first": "Primeiro conecte um agente",
  "Continue your first feature": "Continue sua primeira funcionalidade",
  "Your sample project is where you left it.": "Seu projeto de exemplo está onde você parou.",
  "Open it": "Abrir",
  "Dismiss Build a first feature": "Dispensar Crie uma primeira funcionalidade",
  "First feature guide": "Guia da primeira funcionalidade",
  "Automatic review is still on for the sample": "A revisão automática continua ativada no exemplo",
  done: "concluído",
  skipped: "pulado",
  Reviews: "Revisões",
  "Removed {name}": "{name} removido",
  "Its folder and files stay on disk.": "A pasta e os arquivos ficam no disco.",
  "The guide could not be updated. Try again.": "Não foi possível atualizar o guia. Tente de novo.",
  "The setting was not saved. Try again.": "A configuração não foi salva. Tente de novo.",
  "The sample project was not removed. Try again.":
    "O projeto de exemplo não foi removido. Tente de novo.",
  "Could not make the sample project": "Não foi possível criar o projeto de exemplo",
  "The sample project has no first commit": "O projeto de exemplo não tem um primeiro commit",
  "The sample project is ready": "O projeto de exemplo está pronto",
  "It appears in the sidebar once this window catches up.":
    "Ele aparece na barra lateral quando esta janela se atualizar.",
  "This connection cannot change the settings of this Mac.":
    "Esta conexão não pode alterar as configurações deste Mac.",
  "How much longer work takes with {setting}":
    "Quanto tempo a mais o trabalho leva com “{setting}”",
  "Can make work take much longer to finish: in measured runs, reviewed work took a median 2.6 times as long as the same work before review (half of runs 1.6 to 3.6 times), because each review round and its fixes add time.":
    "Pode fazer o trabalho levar muito mais tempo: nas medições, o trabalho revisado levou em mediana 2,6 vezes o tempo do mesmo trabalho antes da revisão (metade das execuções entre 1,6 e 3,6 vezes), porque cada rodada de revisão e suas correções somam tempo.",
  "Can make work take longer: each consult adds about 2 minutes. In measured runs, threads that asked took about 1.1 times as long, and 1 in 10 took 1.4 times as long or more.":
    "Pode fazer o trabalho levar mais tempo: cada consulta soma cerca de 2 minutos. Nas medições, as threads que consultaram levaram cerca de 1,1 vezes o tempo normal, e 1 em cada 10 levou 1,4 vezes ou mais.",
  "{count} not done": "{count} não concluídos",
  "Project folder is {count} commit behind {branch}":
    "A pasta do projeto está {count} commit atrás de {branch}",
  "Project folder is {count} commits behind {branch}":
    "A pasta do projeto está {count} commits atrás de {branch}",
  "Last fetched just now.": "Última busca agora mesmo.",
  "Last fetched {age} ago.": "Última busca há {age}.",
  "From worktree {name}": "Do worktree {name}",
  "From {branch}": "De {branch}",
  "From {branch}, fetched just now": "De {branch}, buscado agora mesmo",
  "From {branch}, fetched {age} ago": "De {branch}, buscado há {age}",
  "This is the newest copy of the increment. The project folder's copy is older or missing.":
    "Esta é a cópia mais recente do incremento. A cópia da pasta do projeto é mais antiga ou não existe.",
  "This copy's files could not be read on this machine.":
    "Não foi possível ler os arquivos desta cópia nesta máquina.",
  "Review stays here: no permitted reviewer on {machine}":
    "A revisão fica aqui: nenhum revisor permitido em {machine}",
  "Review stays here: update SpecWithCode on {machine}":
    "A revisão fica aqui: atualize o SpecWithCode em {machine}",
  "Close. The code stays in Settings > Machines.":
    "Fechar. O código continua em Configurações > Máquinas.",
  "Waiting for {machine}": "Aguardando {machine}",
  "Waiting for machines to allow this device": "Aguardando máquinas permitirem este dispositivo",
  "Waiting to join": "Aguardando para entrar",
  "Sign in or switch account": "Entrar ou trocar de conta",
  "Reinstall or update": "Reinstalar ou atualizar",
  "Pick command": "Escolher comando",
  "The sign-in looks expired or missing. Sign in again, with this account or another.":
    "A sessão parece expirada ou ausente. Entre de novo, com esta conta ou outra.",
  "The install looks broken. Reinstall or update it, then check again.":
    "A instalação parece corrompida. Reinstale ou atualize e verifique de novo.",
  "The command could not be started. Pick the command to run, or reinstall.":
    "Não foi possível iniciar o comando. Escolha o comando a executar ou reinstale.",
  "Checked at {time}. Still not working.": "Verificado às {time}. Ainda não funciona.",
  "Checked at {time}.": "Verificado às {time}.",
  "This folder belongs to one terminal session and disappears when it closes. The app looks up the command again on the next check.":
    "Esta pasta pertence a uma sessão de terminal e some quando ela fecha. O app procura o comando de novo na próxima verificação.",
  Pending: "Pendente",
  "Held on {machine}": "Retido em {machine}",
  "Waiting for confirmation": "Aguardando confirmação",
  Resumed: "Retomado",
  "Resumed on {machine}": "Retomado em {machine}",
  "Ready on {machine}": "Pronto em {machine}",
  Stayed: "Ficou",
  "Not held yet": "Ainda não retido",
  "Paused on {machine}, not sent yet": "Pausado em {machine}, ainda não enviado",
  "{machine} has not answered yet": "{machine} ainda não respondeu",
  "Sent at {time}. {machine} has not answered yet":
    "Enviado às {time}. {machine} ainda não respondeu",
  "Its interrupted run continues there": "A execução interrompida continua lá",
  "Idle. Installed on {machine}; nothing started":
    "Ocioso. Instalado em {machine}; nada foi iniciado",
  "It stays on {machine}": "Fica em {machine}",
  "{target} did not accept it. It runs on {source} again":
    "{target} não o aceitou. Ele volta a rodar em {source}",
  "Same-account and unknown-usage machines are never chosen automatically, and no other track is used.":
    "Máquinas na mesma conta ou com uso desconhecido nunca são escolhidas automaticamente, e nenhuma outra trilha é usada.",
  "{track} track is out on every machine": "A trilha {track} acabou em todas as máquinas",
  "1 thread stays on {machine}. Nothing moves.": "1 thread fica em {machine}. Nada se move.",
  "{n} threads stay on {machine}. Nothing moves.": "{n} threads ficam em {machine}. Nada se move.",
  "Next reset: {machine} at {time}": "Próxima renovação: {machine} às {time}",
  "Checked again then.": "Verificado de novo nesse momento.",
  "Reset unknown": "Renovação desconhecida",
  "No eligible sign-in reports when it resets.": "Nenhum login elegível informa quando renova.",
  "Threads finished": "Threads concluídas",
  Wait: "Aguardar",
  "Open on {machine}": "Abrir em {machine}",
  "Resume here": "Retomar aqui",
  "It is being sent now, so it was not released. Nothing changed.":
    "Está sendo enviado agora, então não foi liberado. Nada mudou.",
  "Hand off progress": "Progresso da passagem",
  "This machine keeps no record of that hand off any more.":
    "Esta máquina não guarda mais registro dessa passagem.",
  "All {n} on {machine}": "Todas as {n} em {machine}",
  "{f} of {n} finished": "{f} de {n} concluídas",
  "{f} of {n} finished: {counts}": "{f} de {n} concluídas: {counts}",
  "{track} track out of tokens on {machine}": "A trilha {track} ficou sem tokens em {machine}",
  "Out of tokens on {machine}": "Sem tokens em {machine}",
  "You asked to hand off": "Você pediu a passagem",
  "You asked to continue on {machine}": "Você pediu para continuar em {machine}",
  "You asked to hand off to {machine}": "Você pediu a passagem para {machine}",
  "Hand off “{project}”": "Passar “{project}”",
  "Hand off “{project}” to {machine}": "Passar “{project}” para {machine}",
  "Waiting is not failed. {source} runs none of these threads while {target} has not answered.":
    "Aguardar não é falhar. {source} não executa nenhuma dessas threads enquanto {target} não responder.",
  "Ready means installed idle: nothing starts on {machine} until you write.":
    "Pronto significa instalado e ocioso: nada começa em {machine} até você escrever.",
  "{n} resumed": "{n} retomadas",
  "{n} ready": "{n} prontas",
  "{n} stayed": "{n} ficaram",
  "{n} failed": "{n} falharam",
  "Hand off work from {machine}": "Passar trabalho de {machine}",
  "Scope: {project}": "Escopo: {project}",
  "Scope: every project on {machine}": "Escopo: todos os projetos em {machine}",
  "Handing off…": "Passando…",
  "Nothing can go": "Nada pode ir",
  "Hand off to {machine}": "Passar para {machine}",
  "Hand off": "Passar",
  "Tick what goes. It continues on the machine you pick. Anything that cannot go stays here, untouched, with its reason.":
    "Marque o que vai. Continua na máquina que você escolher. O que não pode ir fica aqui, intacto, com o motivo.",
  "Hand off to": "Passar para",
  "Running ({n})": "Em execução ({n})",
  "Running threads": "Threads em execução",
  Goes: "Vai",
  "{machine} finishes this hand off by itself. You can close this.":
    "{machine} conclui esta passagem sozinha. Você pode fechar isto.",
  "This machine can't hand threads off yet.": "Esta máquina ainda não consegue passar threads.",
  "Hand off work to another machine": "Passar o trabalho para outra máquina",
  "Hand off every project on this machine": "Passar todos os projetos desta máquina",
  "{machine} no longer keeps every thread of this hand off, so this list is not all of it.":
    "{machine} já não guarda todos os threads desta passagem, por isso esta lista está incompleta.",
  "Show hand off progress": "Ver o progresso da passagem",
  "Nothing in {project} on {machine} can go.": "Nada em {project} em {machine} pode ir.",
  "Nothing here can go.": "Nada daqui pode ir.",
  "Waiting for your next message ({n})": "Esperando sua próxima mensagem ({n})",
  "Waiting for your next message": "Esperando sua próxima mensagem",
  "Stays ({n})": "Fica ({n})",
  "Stays here": "Fica aqui",
  "Answer it first": "Responda primeiro",
  "The personal assistant stays on this machine.": "O assistente pessoal fica nesta máquina.",
  "Its queued messages do not travel in a hand off by hand yet.":
    "As mensagens na fila ainda não vão junto numa passagem manual.",
  "Up to {n} threads go in one hand off. Hand off the rest after.":
    "Até {n} threads vão numa passagem. Passe o resto depois.",
  "{provider} sign-in expired on {machine}": "O login do {provider} em {machine} expirou",
  "{provider} sign-in expired": "O login do {provider} expirou",
  "{from} can start work on {to}": "{from} pode iniciar trabalho em {to}",
  "{from} can't start work on {to}": "{from} não pode iniciar trabalho em {to}",
  "Allow it on {there} in Settings > Machines": "Permita em {there}, em Configurações > Máquinas",
  "Set up {here} to start work on {there}": "Configurar {here} para iniciar trabalho em {there}",
  "Change what {here} may do on {there}": "Alterar o que {here} pode fazer em {there}",
  "Only on {machine}": "Só em {machine}",
  "{there} can start work on {here}: agents on {there} may start threads in {here}'s projects. Stop refuses new work at once; threads it already runs stop 2 minutes later. {here} can start work on {there}: agents on {here} may start threads there, up to the access {there} allows.":
    "{there} pode iniciar trabalho em {here}: os agentes de {there} podem iniciar threads nos projetos de {here}. Parar recusa trabalho novo na hora; threads que já estão rodando param 2 minutos depois. {here} pode iniciar trabalho em {there}: os agentes de {here} podem iniciar threads lá, até o acesso que {there} permitir.",
  "Only {machineLabel} can allow this. On {machineLabel}, open Settings > Machines and find {hereLabel}'s card: if it offers Connect, connect first, then choose Allow… there.":
    "Só {machineLabel} pode permitir isso. Em {machineLabel}, abra Configurações > Máquinas e encontre o cartão de {hereLabel}: se ele oferecer Conectar, conecte primeiro e depois escolha Permitir… lá.",
  "Not set up yet. Step 1: add {machineLabel} so {hereLabel}'s server can reach it. Step 2: Allow.":
    "Ainda não configurado. Passo 1: adicione {machineLabel} para que o servidor de {hereLabel} consiga alcançá-lo. Passo 2: Permitir.",
  "Its app": "O app dele",
  "When that machine's app opens this one, it asks once for a code: the code shows there, and you type it here.":
    "Quando o app daquela máquina abrir esta, ele pede um código uma vez: o código aparece lá, e você o digita aqui.",
  Column: "Colunas",
  "Runs as administrator on {host}": "Executa como administrador em {host}",
  "Changes system settings: {items}": "Altera ajustes do sistema: {items}",
  "A local password dialog on {host} will authenticate sudo. SpecWithCode's app, server, and logs never see it.":
    "Uma caixa local de senha em {host} vai autenticar o sudo. O app, o servidor e os logs do SpecWithCode nunca a veem.",
  "Open in Terminal": "Abrir no Terminal",
  "Waiting for your password on {host}": "Aguardando sua senha em {host}",
  "Enter the password on {host}'s screen": "Digite a senha na tela de {host}",
  "Password not given. Nothing has run.": "Senha não informada. Nada foi executado.",
  "Nobody answered on {host}. Nothing has run.": "Ninguém respondeu em {host}. Nada foi executado.",
  "Password not accepted. Nothing has run.": "Senha não aceita. Nada foi executado.",
  "This needs an administrator password. Run it in a terminal on {host}.":
    "Isto precisa de uma senha de administrador. Execute em um terminal em {host}.",
  "Opened in Terminal on {host}. The output stays there. Terminal has its own Full Disk Access switch, separate from SpecWithCode's.":
    "Aberto no Terminal em {host}. A saída fica lá. O Terminal tem seu próprio ajuste de Acesso Total ao Disco, separado do SpecWithCode.",
  "This command is asking for an administrator password.":
    "Este comando está pedindo uma senha de administrador.",
  "Run again with the Mac's prompt": "Executar de novo com o aviso do Mac",
  "macOS blocked a protected file. {app} does not have Full Disk Access on {host}. Turning it on may not unlock this file.":
    "O macOS bloqueou um arquivo protegido. {app} não tem Acesso Total ao Disco em {host}. Ativar pode não liberar este arquivo.",
  "macOS blocked this file even for an administrator. Some system files are protected by macOS itself.":
    "O macOS bloqueou este arquivo até para um administrador. Alguns arquivos do sistema são protegidos pelo próprio macOS.",
  "macOS blocked a protected file.": "O macOS bloqueou um arquivo protegido.",
  "Computer use": "Uso do computador",
  "In-app browser": "Navegador integrado",
  Simulators: "Simuladores",
  "Agents use your signed-in Chrome, through the extension.":
    "Os agentes usam seu Chrome conectado, por meio da extensão.",
  "Agents see the screen, click and type in Mac apps. Mac only.":
    "Os agentes veem a tela, clicam e digitam em apps do Mac. Somente Mac.",
  "A browser inside the app for testing sites and screenshots.":
    "Um navegador dentro do app para testar sites e fazer capturas de tela.",
  "iOS Simulator and Android Emulator. They need Xcode or Android Studio.":
    "Simulador do iOS e emulador do Android. Precisam do Xcode ou do Android Studio.",
  "Chrome settings": "Configurações do Chrome",
  Paired: "Pareado",
  "Needs setup": "Precisa configurar",
  "Mac only": "Somente Mac",
  "Built into SpecWithCode": "Integrado ao SpecWithCode",
  "These are part of the app. You never add them as MCP servers, so they are not in the list below.":
    "Fazem parte do app. Você nunca os adiciona como servidores MCP, por isso não estão na lista abaixo.",
  "Web address": "Endereço web",
  "Program on this machine": "Programa neste computador",
  "Web address (SSE)": "Endereço web (SSE)",
  "Unknown kind": "Tipo desconhecido",
  "{tool}: from the {plugin} plugin": "{tool}: do plugin {plugin}",
  "{tool}: only in the folder {folder}": "{tool}: somente na pasta {folder}",
  "{tool}: from this project's folder": "{tool}: da pasta deste projeto",
  "No MCP servers on {machine} yet": "Ainda não há servidores MCP em {machine}",
  "Turn it on in {tool}.": "Ative-o em {tool}.",
  "Search servers": "Buscar servidores",
  "No server matches the search.": "Nenhum servidor corresponde à busca.",
  "AI tools that have it": "Ferramentas de IA que o têm",
  "{tool}, off": "{tool}, desativado",
  "{tool}, broken entry": "{tool}, entrada com defeito",
  "MCP servers give your agents extra tools, like Higgsfield for video or Linear for issues.":
    "Servidores MCP dão aos seus agentes ferramentas extras, como o Higgsfield para vídeo ou o Linear para tarefas.",
  "Your servers on {machine}": "Seus servidores em {machine}",
  "Compare by AI tool": "Comparar por ferramenta de IA",
  "Enter details by hand": "Inserir detalhes manualmente",
  Undone: "Desfeito",
  "Turned off": "Desativado",
  "Turned on": "Ativado",
  Removed: "Removido",
  "Some configuration files could not be read, so this list may be incomplete. “Compare by AI tool” shows which.":
    "Alguns arquivos de configuração não puderam ser lidos, então a lista pode estar incompleta. “Comparar por ferramenta de IA” mostra quais.",
  "SpecWithCode reads each tool's own configuration files on {machine}. It cannot tell whether a server is signed in or running.":
    "O SpecWithCode lê os arquivos de configuração de cada ferramenta em {machine}. Ele não consegue saber se um servidor está conectado ou em execução.",
  "Scanned {when}.": "Verificado: {when}.",
  "No MCP servers yet.": "Ainda não há servidores MCP.",
  "Where is the code?": "Onde está o código?",
  "Open SpecWithCode on {device}.": "Abra o SpecWithCode em {device}.",
  "The code for {machine} is at the top of the screen, under “Allow this phone”.":
    "O código para {machine} está no topo da tela, em “Allow this phone”.",
  "Check that it also shows ID {id}.": "Confira se também mostra ID {id}.",
  "On {device}, open a chat on {machine} in SpecWithCode. The code is there.":
    "Em {device}, abra uma conversa de {machine} no SpecWithCode. O código está lá.",
  "No code there? Update SpecWithCode on {device}, then open it again.":
    "Sem código? Atualize o SpecWithCode em {device} e abra-o de novo.",
  "Open SpecWithCode on the device that is asking.":
    "Abra o SpecWithCode no dispositivo que está pedindo acesso.",
  "On the device that is asking, open a chat on {machine} in SpecWithCode. The code is there.":
    "No dispositivo que está pedindo acesso, abra uma conversa de {machine} no SpecWithCode. O código está lá.",
  "No code there? Update SpecWithCode on that device, then open it again.":
    "Sem código? Atualize o SpecWithCode nesse dispositivo e abra-o de novo.",
  "The code for {machine} is on a card in the app, and in Settings > Machines under “Waiting to join”.":
    "O código para {machine} está em um cartão no app e em Configurações > Máquinas, em “Aguardando para entrar”.",
  "The code is shown where it lists {machine} as waiting for approval.":
    "O código aparece onde {machine} consta como aguardando aprovação.",
  "Each device shows its code where it lists {machine} as waiting for approval. On an iPhone, look at the top of the screen or in a chat on {machine}.":
    "Cada dispositivo mostra seu código onde {machine} consta como aguardando aprovação. Em um iPhone, veja no topo da tela ou em uma conversa de {machine}.",
  "Later hides it in every window of this machine.":
    "“Depois” oculta em todas as janelas desta máquina.",
  // Quick guides on Overview.
  "Plan an increment": "Planeje um incremento",
  "Open your project's Board and select Set up SpecWeave if needed. Ask the coordinator to plan one feature. The increment records what to build, how to check it, and the tasks.":
    "Abra o quadro do projeto e configure o SpecWeave se necessário. Peça ao coordenador para planejar uma funcionalidade. O incremento registra o objetivo, os critérios e as tarefas.",
  "Follow it on the Board": "Acompanhe no quadro",
  "Open the increment card to read its spec and see tasks move as agents work. Check the acceptance criteria to see what has been verified.":
    "Abra o cartão para ler a especificação e acompanhar as tarefas. Confira os critérios de aceitação para saber o que foi verificado.",
  "Read the evidence": "Leia as evidências",
  "Before shipping, open the finished card and read its test evidence and any review findings.":
    "Antes de publicar, abra o cartão concluído e leia os resultados dos testes e as observações da revisão.",
  Artifacts: "Artefatos",
  "Create an artifact": "Crie um artefato",
  "Artifacts are project outputs such as reports, spreadsheets, documents, and whiteboards. Ask an agent to make one, or use New on the Artifacts shelf.":
    "Artefatos são entregas do projeto, como relatórios, planilhas, documentos e quadros brancos. Peça a um agente ou use Novo em Artefatos.",
  "Open it from Artifacts": "Abra em Artefatos",
  "Open the project's Artifacts shelf and select the file. You can also open an artifact from the card an agent shares in a thread.":
    "Selecione o arquivo em Artefatos do projeto ou abra-o no cartão compartilhado pelo agente na conversa.",
  "Edit where supported": "Edite quando houver suporte",
  "Edit sheets, documents, and whiteboards in their own editors. Use Save when the editor shows it. For a preview-only file, edit the source or ask the agent to revise it.":
    "Edite planilhas, documentos e quadros em seus editores. Use Salvar se aparecer. Se houver somente visualização, edite a fonte ou peça uma revisão ao agente.",
  "Multiple machines": "Vários computadores",
  "Join a machine": "Vincule um computador",
  "On the new machine, sign in to Connect and choose a machine to join. On the joined machine, enter the code shown on the new one. On the new machine, review access and select Allow.":
    "No computador novo, entre no Connect e escolha a qual computador se conectar. Digite nele o código exibido no novo. No novo, confira o acesso e escolha Permitir.",
  "Sync project files": "Sincronize os arquivos",
  "In the project's machine menu, choose {sync} to update copies on linked machines, or {add} if the project is missing on the destination. Review the changes before confirming.":
    "No menu de computadores do projeto, use {sync} para atualizar cópias ou {add} se o projeto estiver ausente no destino. Revise as mudanças antes de confirmar.",
  "Hand off unfinished work": "Transfira o trabalho pendente",
  "On the source machine, open Hand off with /away. Choose the destination and review the threads before confirming. Follow their progress in the handoff view.":
    "No computador de origem, abra a transferência com /away. Escolha o destino e confira as conversas antes de confirmar. Acompanhe o progresso na janela da transferência.",
  "Quick guides": "Guias rápidos",
};
