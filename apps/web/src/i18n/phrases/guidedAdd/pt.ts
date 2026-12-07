import type { PhraseCatalog } from "../../phrases";

/** The guided add of an MCP server (1472): paste box, catalog, tools, machines, review and sign-in. */
export const guidedAddPt: PhraseCatalog = {
  "The machine did not confirm the change.": "O computador não confirmou a alteração.",
  "Use a name that starts with a letter: letters, digits, - and _.":
    "Use um nome que comece com uma letra: letras, dígitos, - e _.",
  "Tick at least one tool.": "Marque pelo menos uma ferramenta.",
  "Fill in {key} first.": "Preencha {key} primeiro.",
  "The machine did not show the change.": "O computador não mostrou a alteração.",
  "Add a server": "Adicionar um servidor",
  "Add {server}": "Adicionar {server}",
  "Paste what the server's setup page gives you: a web address, a command, or a settings block.":
    "Cole o que a página de instalação do servidor fornece: um endereço web, um comando ou um bloco de configurações.",
  "Web address, command or settings block": "Endereço web, comando ou bloco de configurações",
  "Popular servers": "Servidores populares",
  "What will be added": "O que será adicionado",
  Kind: "Tipo",
  Address: "Endereço",
  "In each tool, if the server asks for it.": "Em cada ferramenta, se o servidor pedir.",
  "This is a program. It will run on each machine you tick, with your account's rights.":
    "Isto é um programa. Ele será executado em cada computador que você marcar, com os direitos da sua conta.",
  "Which AI tools get it": "Quais ferramentas de IA o recebem",
  "SpecWithCode cannot add web addresses to {tool}":
    "O SpecWithCode não pode adicionar endereços web a {tool}",
  "Each tool keeps its own list. A thread sees this server when the tool it runs on is ticked. Grok Build threads read Claude Code's list.":
    "Cada ferramenta mantém sua própria lista. Uma thread vê este servidor quando a ferramenta em que ela roda está marcada. As threads do Grok Build leem a lista do Claude Code.",
  "Other AI tools, such as Cursor or Gemini CLI, appear here once they are installed on {machine}.":
    "Outras ferramentas de IA, como Cursor ou Gemini CLI, aparecem aqui assim que são instaladas em {machine}.",
  Where: "Onde",
  "Also add on": "Adicionar também em",
  "This overlaps with something built in": "Isto se sobrepõe a algo integrado",
  "Open {page}: {tool}": "Abrir {page}: {tool}",
  "Add anyway": "Adicionar mesmo assim",
  "Checking {machine}…": "Verificando {machine}…",
  "Nothing is written until you save. A backup is kept, so you can undo.":
    "Nada é gravado até você salvar. Um backup é mantido, então você pode desfazer.",
  "Cannot be added on {machine}": "Não pode ser adicionado em {machine}",
  "Not added": "Não adicionado",
  "Where it was added": "Onde foi adicionado",
  "One step left: sign in once in each tool": "Falta um passo: entre uma vez em cada ferramenta",
  "If {server} asks for sign-in, do it once in each tool. SpecWithCode cannot see whether you are signed in, so it does not guess.":
    "Se {server} pedir login, faça isso uma vez em cada ferramenta. O SpecWithCode não consegue ver se você está conectado, então não tenta adivinhar.",
  "In a terminal on {machine}, run": "Em um terminal em {machine}, execute",
  "Tools pick the change up when they next start.":
    "As ferramentas aplicam a alteração na próxima vez que iniciarem.",
  "This sign-in cannot change files on {machine}":
    "Este login não pode alterar arquivos em {machine}",
  "Update SpecWithCode on {machine} to add servers from here.":
    "Atualize o SpecWithCode em {machine} para adicionar servidores daqui.",
  "None of the ticked AI tools is installed on {machine}.":
    "Nenhuma das ferramentas de IA marcadas está instalada em {machine}.",
  "A tool on {machine} already has a server named {name}. {machine} will be skipped. Rename this one or remove that one to include it.":
    "Uma ferramenta em {machine} já tem um servidor chamado {name}. {machine} será ignorado. Renomeie este ou remova aquele para incluir esse computador.",
  "Agents here already browse and click in your signed-in Chrome.":
    "Os agentes aqui já navegam e clicam no seu Chrome conectado.",
  "This server adds Chrome's developer tools, such as performance traces and network logs.":
    "Este servidor adiciona as ferramentas de desenvolvedor do Chrome, como rastreamentos de desempenho e logs de rede.",
  "Agents here already open pages, click and take screenshots in the in-app browser.":
    "Os agentes aqui já abrem páginas, clicam e fazem capturas de tela no navegador integrado.",
  "This server adds a separate browser that it starts itself.":
    "Este servidor adiciona um navegador separado que ele mesmo inicia.",
  "Agents here already see the screen, click and type in Mac apps.":
    "Os agentes aqui já veem a tela, clicam e digitam em apps do Mac.",
  "This server adds its own way of controlling the screen.":
    "Este servidor adiciona sua própria forma de controlar a tela.",
  "Agents here already open the iOS Simulator and the Android Emulator.":
    "Os agentes aqui já abrem o iOS Simulator e o Android Emulator.",
  "This server adds its own simulator commands.":
    "Este servidor adiciona seus próprios comandos de simulador.",
  "On {machine} only.": "Somente em {machine}.",
  "Save on {machines}": "Salvar em {machines}",
  "This is not a web address, a command or a settings block.":
    "Isto não é um endereço web, um comando nem um bloco de configurações.",
  "This is an SSE server. SpecWithCode adds web addresses that use streamable HTTP; ask the vendor for that address.":
    "Este é um servidor SSE. O SpecWithCode adiciona endereços web que usam streamable HTTP; peça esse endereço ao fornecedor.",
  "The program path {command} is relative, so it would not be the same file for every tool. Use the full path.":
    "O caminho do programa {command} é relativo, então não seria o mesmo arquivo para todas as ferramentas. Use o caminho completo.",
  "SpecWithCode cannot carry the {cli} option {flag} over to other tools. Remove it, or use “Enter details by hand”.":
    "O SpecWithCode não consegue levar a opção {flag} do {cli} para outras ferramentas. Remova-a ou use “Inserir detalhes manualmente”.",
  "This command uses {feature}, which a settings file cannot hold. Paste the plain command that starts the server.":
    "Este comando usa {feature}, algo que um arquivo de configurações não comporta. Cole o comando simples que inicia o servidor.",
  "SpecWithCode reads “{cli} mcp add …” lines. This one is “{cli} mcp {verb}”.":
    "O SpecWithCode lê linhas “{cli} mcp add …”. Esta é “{cli} mcp {verb}”.",
  "The setting “{key}” only works in the tool this block was written for, so SpecWithCode cannot add it to the others. Remove it, or use “Enter details by hand”.":
    "A configuração “{key}” só funciona na ferramenta para a qual este bloco foi escrito, então o SpecWithCode não pode adicioná-la às outras. Remova-a ou use “Inserir detalhes manualmente”.",
  "This block has {count} servers. Paste one at a time.":
    "Este bloco tem {count} servidores. Cole um de cada vez.",
  "Images and video. Browser sign-in, uses your Higgsfield credits.":
    "Imagens e vídeo. Login pelo navegador, usa seus créditos do Higgsfield.",
  "In the browser, after you add it. No key to paste.":
    "No navegador, depois de adicionar. Nenhuma chave para colar.",
  "Generations use your Higgsfield credits at the standard rates.":
    "As gerações usam seus créditos do Higgsfield nas tarifas padrão.",
  "Issues, pull requests, code search. Needs a personal access token.":
    "Issues, pull requests, busca de código. Requer um token de acesso pessoal.",
  "With a GitHub personal access token, pasted below.":
    "Com um token de acesso pessoal do GitHub, colado abaixo.",
  "GitHub's own guides for Claude Code and Codex use a personal access token.":
    "Os guias do próprio GitHub para Claude Code e Codex usam um token de acesso pessoal.",
  "GitHub personal access token": "Token de acesso pessoal do GitHub",
  "Issues and projects. Browser sign-in.": "Tarefas e projetos. Login pelo navegador.",
  "Pages and databases. Browser sign-in.": "Páginas e bancos de dados. Login pelo navegador.",
  "Only members of a workspace can connect; guests are refused.":
    "Somente membros de um workspace podem se conectar; convidados são recusados.",
  "Errors and traces. Browser sign-in.": "Erros e rastreamentos. Login pelo navegador.",
  "Current library docs. No sign-in.": "Documentação atual de bibliotecas. Sem login.",
  "None needed. An API key from Context7 raises the limits.":
    "Não é necessário. Uma chave de API do Context7 aumenta os limites.",
  "Designs and components. Browser sign-in.": "Designs e componentes. Login pelo navegador.",
  "How many calls you get depends on your Figma plan and seat.":
    "Quantas chamadas você tem depende do seu plano e da sua licença do Figma.",
  "Figma only lets in the AI tools on its own list, such as Claude Code and Cursor.":
    "O Figma só aceita as ferramentas de IA da sua própria lista, como Claude Code e Cursor.",
  "{machine} runs a version that cannot show you a change before it is written. After the update, this page shows the add box.":
    "{machine} executa uma versão que não consegue mostrar uma alteração antes de ela ser gravada. Depois da atualização, esta página mostra a caixa de adição.",
  "Pick one below, or paste what the server's setup page gives you.":
    "Escolha um abaixo ou cole o que a página de instalação do servidor fornece.",
  "{server} opens a browser window to sign in. SpecWithCode cannot see whether you are signed in, so it does not guess.":
    "{server} abre uma janela do navegador para o login. O SpecWithCode não consegue ver se você está conectado, então não tenta adivinhar.",
  "{machine} did not answer": "{machine} não respondeu",
  "{machine}: {message}": "{machine}: {message}",
  "Sign-in": "Login",
  "a server": "um servidor",
  "The path {path} is relative, so each tool would look for it in a different folder. Use the full path.":
    "O caminho {path} é relativo, então cada ferramenta o procuraria em uma pasta diferente. Use o caminho completo.",
  "The argument {argument} uses a shell variable, which a settings file cannot hold. Put the real value in its place.":
    "O argumento {argument} usa uma variável do shell, que um arquivo de configurações não pode guardar. Coloque o valor real no lugar.",
  "This block turns the server off. Remove “{key}” to add it.":
    "Este bloco desativa o servidor. Remova “{key}” para adicioná-lo.",
  "This command has a quote that is never closed. Paste the whole command.":
    "Este comando tem uma aspa que nunca é fechada. Cole o comando inteiro.",
  "This command runs another command inside it, which a settings file cannot hold. Paste the plain command that starts the server.":
    "Este comando executa outro comando dentro dele, o que um arquivo de configurações não consegue guardar. Cole o comando simples que inicia o servidor.",
};
