import type { PhraseCatalog } from "../../phrases";

/** Which machine the window, the coordinator and its messages are on (1427). */
export const machineLabelsPt: PhraseCatalog = {
  "Window on {machine}": "Janela em {machine}",
  "This window runs on {machine}": "Esta janela é executada em {machine}",
  "{machine}'s coordinator": "Coordenador de {machine}",
  "Showing {machine}'s coordinator. This window runs on {window}.":
    "Mostrando o coordenador de {machine}. Esta janela roda em {window}.",
  "this window": "esta janela",
  "Coordinator on {machine} · {model}": "Coordenador em {machine} · {model}",
  "To {machine}'s coordinator": "Para o coordenador de {machine}",
  "Restart {machine} to update": "Reiniciar {machine} para atualizar",
  "Update {machine} now": "Atualizar {machine} agora",
  "Retry update on {machine}": "Tentar atualizar {machine} de novo",
  "{machine} is not connected. Changes can be made once it reconnects.":
    "{machine} não está conectada. As alterações podem ser feitas quando ela se reconectar.",
  "{machine} · this window": "{machine} · esta janela",
  "{machine} joins {project}. Each machine keeps its own coordinator: linking moves nothing.":
    "{machine} entra em {project}. Cada máquina mantém seu próprio coordenador: vincular não move nada.",
  "Each machine keeps its own coordinator. To continue {main}'s conversation on {machine}, use Continue here after linking.":
    "Cada máquina mantém seu próprio coordenador. Para continuar a conversa de {main} em {machine}, use Continuar aqui depois de vincular.",
  "Link {machine} to this project. {machine} gives up its own goal and instructions: it follows this project's from now on. Each machine keeps its own coordinator, and {machine}'s workers keep running. Files are not copied.":
    "Vincular {machine} a este projeto. {machine} abre mão do próprio objetivo e das próprias instruções: passa a seguir os deste projeto. Cada máquina mantém seu próprio coordenador, e os workers de {machine} continuam rodando. Os arquivos não são copiados.",
  "{project} is one project on {main} and {machine}. Each machine keeps its own coordinator.":
    "{project} é um só projeto em {main} e {machine}. Cada máquina mantém seu próprio coordenador.",
  "Each machine keeps its own coordinator, and the workers on {machine} keep running. To send {machine} work from {main}, choose Allow on {machine}'s card in Settings > Machines.":
    "Cada máquina mantém seu próprio coordenador, e os workers de {machine} continuam rodando. Para enviar trabalho para {machine} a partir de {main}, escolha Permitir no cartão de {machine} em Configurações > Máquinas.",
  "Make these one project. Each machine keeps its own coordinator, and the workers on both keep running. Files are not copied.":
    "Transformar em um só projeto. Cada máquina mantém seu próprio coordenador, e os workers das duas continuam rodando. Os arquivos não são copiados.",
  // Why the machine menu cannot open a machine (1517).
  "Could not connect to {machine}. Choose Connect… to try again.":
    "Não foi possível conectar a {machine}. Escolha “Conectar…” para tentar novamente.",
  "Waiting for approval: type {code} on {machine} or on a device it allows":
    "Aguardando aprovação: digite {code} em {machine} ou em um dispositivo que {machine} permite",
  "{machine} is offline on SpecWithCode Connect": "{machine} está offline no SpecWithCode Connect",
  "Choose Connect… to open {machine}": "Escolha “Conectar…” para abrir {machine}",
  "Sign in to SpecWithCode Connect on this device to open {machine}":
    "Entre no SpecWithCode Connect neste dispositivo para abrir {machine}",
  "Away from {machine}? Type the code in SpecWithCode on a phone or computer {machine} already allows.":
    "Longe de {machine}? Digite o código no SpecWithCode em um telefone ou computador que {machine} já permite.",
  "Away from a machine? Type its code in SpecWithCode on a phone or computer that machine already allows.":
    "Longe de uma máquina? Digite o código dela no SpecWithCode em um telefone ou computador que essa máquina já permite.",
  // Machine hardware specs and live load summary (1610).
  "{cores} cores": "{cores} núcleos",
  "{memory} GB RAM": "{memory} GB de RAM",
  Busy: "Ocupada",
  "Busy: {reasons}": "Ocupada: {reasons}",
  "{count} running · {memory} GB free": "{count} em execução · {memory} GB livres",
  "{count} running": "{count} em execução",
  "Idle · {memory} GB free": "Livre · {memory} GB livres",
  "No active runs": "Livre",
  "low disk ({memory} GB free)": "pouco espaço em disco ({memory} GB livres)",
  "low memory ({memory} GB free)": "pouca memória ({memory} GB livres)",
  "high CPU load ({load}/core)": "carga alta de CPU ({load}/núcleo)",
  "{active}/{cap} active runs": "{active}/{cap} execuções ativas",
};
