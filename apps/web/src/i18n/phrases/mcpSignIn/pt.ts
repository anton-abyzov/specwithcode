import type { PhraseCatalog } from "../../phrases";

/** Each AI tool's own sign-in to a web-address MCP server (1557). */
export const mcpSignInPt: PhraseCatalog = {
  "Preparing link…": "Preparando o link…",
  "Approval link ready": "Link de autorização pronto",
  "Back to server list": "Voltar à lista de servidores",
  "The sign-in stopped on {machine}. Start again.": "O login parou em {machine}. Comece de novo.",
  "{machine} stopped answering. Check sign-in again when it is back.":
    "{machine} parou de responder. Verifique o login de novo quando voltar.",
  "Address the browser showed after approving": "Endereço que o navegador mostrou após aprovar",
  "After approving, the page returns to {machine}. If it does not load there, copy its address from the address bar and paste it here.":
    "Após aprovar, a página volta para {machine}. Se ela não carregar, copie o endereço da barra de endereços e cole aqui.",
  "Checked at {time}": "Verificado às {time}",
  "Checking sign-in needs permission to change settings on {machine}.":
    "Verificar o login exige permissão para alterar as configurações em {machine}.",
  "Checking sign-in…": "Verificando o login…",
  "Checking the sign-in on {machine}…": "Verificando o login em {machine}…",
  "Could not check": "Não foi possível verificar",
  "Could not open the link. Copy it into your browser.":
    "Não foi possível abrir o link. Copie-o para o navegador.",
  "Each AI tool signs in to a web-address server on its own. Check asks Claude Code and Codex on {machine}; each sign-in stays in that tool.":
    "Cada ferramenta de IA faz login sozinha em um servidor de endereço web. A verificação consulta o Claude Code e o Codex em {machine}; cada login fica naquela ferramenta.",
  "No sign-in needed": "Login não necessário",
  "In a terminal on {machine}: run copilot, then /mcp auth {name}. Keep it open until the browser says you are signed in.":
    "Em um terminal em {machine}, execute copilot e depois /mcp auth {name}. Mantenha o terminal aberto até o navegador confirmar o login.",
  "Sign-in did not finish": "O login não foi concluído",
  "Try again": "Tentar novamente",
  "Not checked. Sign in from the tool: {command}":
    "Não verificado. Faça login pela ferramenta: {command}",
  "Open link": "Abrir link",
  "Open this page and approve. The sign-in is saved in {tool} on {machine} only.":
    "Abra esta página e aprove. O login fica salvo apenas no {tool} em {machine}.",
  "Starting {tool}'s sign-in on {machine}…": "Iniciando o login do {tool} em {machine}…",
  "The server does not ask this tool to sign in.": "O servidor não pede login a esta ferramenta.",
  "The tool could not be asked. See the reason.":
    "Não foi possível consultar a ferramenta. Veja o motivo.",
  "The tool did not report a sign-in for this server.":
    "A ferramenta não informou um login para este servidor.",
  "The tool has no sign-in for this server yet.":
    "A ferramenta ainda não tem login neste servidor.",
  "The tool holds a sign-in for this server. If the server refuses it, sign in again.":
    "A ferramenta tem um login para este servidor. Se o servidor recusar, faça login de novo.",
  "The tool sends a key from its config instead of signing in.":
    "A ferramenta envia uma chave da configuração em vez de fazer login.",
  "This address may imitate another site. Check {host} before you sign in.":
    "Este endereço pode imitar outro site. Confira {host} antes de fazer login.",
  "Update Persi on {machine} to check sign-in from here.":
    "Atualize o Persi em {machine} para verificar o login daqui.",
  "Uses a key": "Usa uma chave",
  "{tool} on {machine} is signed in to {name}.": "O {tool} em {machine} fez login em {name}.",
  "{tool} sign-in to {name}": "Login do {tool} em {name}",
};
