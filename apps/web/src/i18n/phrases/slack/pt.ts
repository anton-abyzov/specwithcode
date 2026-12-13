import type { PhraseCatalog } from "../../phrases";

/** Settings > Integrations > Slack (1769). */
export const slackPt: PhraseCatalog = {
  "A Client ID is two numbers joined by a dot.":
    "Um Client ID são dois números unidos por um ponto.",
  "A message is posted as you only after you press Send on a card with its exact text (chat.postMessage).":
    "Uma mensagem só é publicada em seu nome depois que você pressiona Enviar em um cartão com o texto exato (chat.postMessage).",
  "Address Slack sent you to": "Endereço para onde o Slack enviou você",
  "Agents find a private channel you are in by its #name (conversations.list).":
    "Os agentes encontram um canal privado do qual você participa pelo #nome (conversations.list).",
  "Agents find a public channel by its #name (conversations.list).":
    "Os agentes encontram um canal público pelo #nome (conversations.list).",
  "Agents read private channels you are in, and their threads (conversations.history).":
    "Os agentes leem os canais privados dos quais você participa e suas conversas (conversations.history).",
  "Agents read public channels and their threads (conversations.history).":
    "Os agentes leem os canais públicos e suas conversas (conversations.history).",
  "Agents search the messages you can see (search.messages).":
    "Os agentes pesquisam as mensagens que você pode ver (search.messages).",
  "Connect Slack": "Conectar o Slack",
  "Could not change project access": "Não foi possível alterar o acesso do projeto",
  "Could not disconnect Slack": "Não foi possível desconectar o Slack",
  "Could not finish Slack sign-in": "Não foi possível concluir o login no Slack",
  "Could not remove Slack": "Não foi possível remover o Slack",
  "Could not save the Client ID": "Não foi possível salvar o Client ID",
  "Could not start Slack sign-in": "Não foi possível iniciar o login no Slack",
  "Create your Slack app": "Criar seu app do Slack",
  "Disconnect forgets the sign-in and keeps the Client ID and each project's access.":
    "Desconectar apaga o login e mantém o Client ID e o acesso de cada projeto.",
  "Each permission your Slack app grants, and why Persi asks for it.":
    "Cada permissão que seu app do Slack concede e por que o Persi a pede.",
  "Find private channels": "Encontrar canais privados",
  "Find public channels": "Encontrar canais públicos",
  "Finish in the {a}. This page updates when Slack sends you back.":
    "Conclua na {a}. Esta página se atualiza quando o Slack trouxer você de volta.",
  Granted: "Concedida",
  "In your new app, open Basic Information and copy the Client ID. It is not a secret, and no client secret is needed.":
    "No novo app, abra Basic Information e copie o Client ID. Ele não é secreto, e nenhum client secret é necessário.",
  "Let agents search and read the Slack channels you can see. They post as you only after you press Send on a card with the exact message.":
    "Deixe os agentes pesquisarem e lerem os canais do Slack que você vê. Eles só publicam em seu nome depois que você pressiona Enviar em um cartão com a mensagem exata.",
  "Messages show who wrote them by name (users.info).":
    "As mensagens mostram o nome de quem as escreveu (users.info).",
  "No access": "Sem acesso",
  "No projects yet. Add one to let its agents use Slack.":
    "Nenhum projeto ainda. Adicione um para que os agentes dele usem o Slack.",
  "Not granted": "Não concedida",
  "Paste the Client ID": "Cole o Client ID",
  Personal: "Pessoal",
  "Personal projects may search and read from the start. Other projects start with no access; turn on only what their agents need.":
    "Projetos pessoais podem pesquisar e ler desde o início. Os outros projetos começam sem acesso; ative só o que os agentes deles precisam.",
  "Projects on this machine": "Projetos nesta máquina",
  "Read private channels": "Ler canais privados",
  "Read public channels": "Ler canais públicos",
  "Remove forgets the sign-in, the Client ID and every project's Slack access on this machine.":
    "Remover apaga o login, o Client ID e o acesso ao Slack de todos os projetos nesta máquina.",
  "Search and read": "Pesquisar e ler",
  "Search messages": "Pesquisar mensagens",
  "Search, read and send with approval": "Pesquisar, ler e enviar com aprovação",
  "Send as you, after you approve": "Enviar em seu nome, depois que você aprovar",
  "Send with approval": "Enviar com aprovação",
  "Send with approval only": "Somente enviar com aprovação",
  "Set up Slack": "Configurar o Slack",
  "Show names": "Mostrar nomes",
  "Signed in as {name}": "Conectado como {name}",
  "Signing in": "Fazendo login",
  Slack: "Slack",
  "Slack app Client ID": "Client ID do app do Slack",
  "Slack asks you to allow the permissions, then sends you back here.":
    "O Slack pede que você permita as permissões e depois traz você de volta para cá.",
  "Slack did not grant every permission. Check the app's User Token Scopes, then sign in again.":
    "O Slack não concedeu todas as permissões. Confira os User Token Scopes do app e faça login de novo.",
  "Slack no longer accepts this sign-in. Sign in again; each project's access is kept.":
    "O Slack não aceita mais este login. Faça login de novo; o acesso de cada projeto é mantido.",
  "Slack opens with the app's name, the address it returns to and the seven permissions below filled in. Pick your workspace, then press Create.":
    "O Slack abre com o nome do app, o endereço de retorno e as sete permissões abaixo já preenchidos. Escolha seu workspace e crie o app.",
  "Slack permissions": "Permissões do Slack",
  "Slack project access": "Acesso dos projetos ao Slack",
  "Slack returns to {redirectUrl}.": "O Slack volta para {redirectUrl}.",
  "Slack returns to {redirectUrl}. If Persi runs on another machine, that page will not load: copy the address from the browser and paste it here.":
    "O Slack volta para {redirectUrl}. Se o Persi roda em outra máquina, essa página não vai carregar: copie o endereço do navegador e cole aqui.",
  "Slack search and read for {title}": "Pesquisa e leitura do Slack para {title}",
  "Slack send with approval for {title}": "Envio ao Slack com aprovação para {title}",
  "Slack sign-in tab": "aba de login do Slack",
  "Slack workspace": "Workspace do Slack",
  "The Persi service this app is connected to (version {serverVersion}) is older than Slack support. Update that service to use it.":
    "O serviço do Persi ao qual este app está conectado (versão {serverVersion}) é anterior ao suporte ao Slack. Atualize esse serviço para usá-lo.",
  "What Persi may do in Slack": "O que o Persi pode fazer no Slack",
  "You sign in with a Slack app of your own, so nothing is shared with Persi. The sign-in stays on this machine.":
    "Você faz login com um app do Slack próprio, então nada é compartilhado com o Persi. O login fica nesta máquina.",
};
