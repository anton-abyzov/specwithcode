import type { PhraseCatalog } from "../../phrases";

/** Project settings > Models: a project follows the global model setup part by part (1733). */
export const projectModelsKo: PhraseCatalog = {
  "Automatic review": "자동 리뷰",
  "Built-in order": "기본 제공 순서",
  "Complex track": "복잡 트랙",
  Customize: "사용자 지정",
  "Customize for this project": "이 프로젝트에 맞게 사용자 지정",
  "Daily track": "일상 트랙",
  "Follow global": "전역 따르기",
  "Follow global (Off)": "전역 따르기(끔)",
  "Follow global (On)": "전역 따르기(켬)",
  "Frontier model": "최첨단 모델",
  Global: "전역",
  "Global differs by machine; this shows the machine in view.":
    "전역 설정은 기기마다 다릅니다. 지금 보고 있는 기기의 설정을 표시합니다.",
  "Global is {value}. This project does not follow changes made there.":
    "전역 값은 {value}입니다. 이 프로젝트는 그곳의 변경을 따르지 않습니다.",
  "Global setup, with 1 part of its own": "전역 설정, 자체 부분 1개",
  "Global setup, with {count} parts of its own": "전역 설정, 자체 부분 {count}개",
  "It covers threads a person starts, work they hand to workers, and any thread whose own review is On.":
    "사람이 시작한 스레드, 그 스레드가 워커에게 넘긴 작업, 자체 리뷰가 켬인 모든 스레드에 적용됩니다.",
  "Make global the same on all machines": "모든 기기에서 전역을 똑같이 맞추기",
  "Not connected, so not shown or changed here: {machines}.":
    "연결되지 않아 여기서 표시하거나 변경하지 않음: {machines}.",
  "Not the same on every machine: this project's own on {owners}; following global on {followers}.":
    "기기마다 다릅니다: {owners}에서는 이 프로젝트 자체 값, {followers}에서는 전역을 따릅니다.",
  "Not the same on every machine: {owners} hold different values.":
    "기기마다 다릅니다: {owners}의 값이 서로 다릅니다.",
  "On for {names}": "{names}에서 켬",
  "On: each finished increment is reviewed": "켬: 완료된 인크리먼트마다 리뷰",
  "Open global Models settings": "전역 모델 설정 열기",
  "Regular model": "일반 모델",
  "Reset to global": "전역으로 재설정",
  "Same as global now ({value}), but this project's own: it does not follow changes made there.":
    "지금은 전역과 같지만({value}) 이 프로젝트 자체 값입니다. 그곳의 변경을 따르지 않습니다.",
  "Still following global. A change here makes this part the project's own.":
    "아직 전역을 따릅니다. 여기서 변경하면 이 부분은 프로젝트 자체 값이 됩니다.",
  "The machines this page changes have different values. Switching sets the same value on all of them.":
    "이 페이지가 변경하는 기기들의 값이 서로 다릅니다. 전환하면 모두 같은 값으로 설정됩니다.",
  "This project differs by machine: on for {onNames}, off for {offNames}. Switching sets it on for every machine.":
    "이 프로젝트는 기기마다 다릅니다: {onNames}에서는 켬, {offNames}에서는 끔. 전환하면 모든 기기에서 켜집니다.",
  "This project follows Settings > Models. Changes there apply here.":
    "이 프로젝트는 설정 > 모델을 따릅니다. 그곳의 변경이 여기에도 적용됩니다.",
  "Use this on all {count} machines": "{count}개 기기 모두에 사용",
  "Use this on the machine": "이 기기에 사용",
  "Using your global setup": "전역 설정 사용 중",
  "When a limit hits": "한도에 도달하면",
  "{parts}: this project's own. Everything else follows Settings > Models.":
    "{parts}: 이 프로젝트 자체 값. 나머지는 모두 설정 > 모델을 따릅니다.",
  "Still following Settings > Models. A part becomes this project's own when you change it.":
    "계속 설정 > 모델을 따릅니다. 변경한 부분만 이 프로젝트의 자체 설정이 됩니다.",
  "Applies on machines using One model ({machines}). Machines on Tracks ({tracks}) use the Daily and Complex tracks below.":
    "단일 모델을 사용하는 기기({machines})에 적용됩니다. 트랙을 사용하는 기기({tracks})는 아래의 일상 트랙과 복잡 트랙을 사용합니다.",
  "Applies to new threads without a named model and unpinned routines once a machine reconnects. The coordinator's model, explicit model picks, and pinned routines do not change.":
    "기기가 다시 연결되면 모델이 지정되지 않은 새 스레드와 고정되지 않은 루틴에 적용됩니다. 코디네이터 모델, 직접 선택한 모델, 고정된 루틴은 바뀌지 않습니다.",
  "Applies to new topics without a named model and unpinned routines once a machine reconnects. Persi's model, explicit model picks, and pinned routines do not change.":
    "기기가 다시 연결되면 모델이 지정되지 않은 새 주제와 고정되지 않은 루틴에 적용됩니다. Persi 모델, 직접 선택한 모델, 고정된 루틴은 바뀌지 않습니다.",
  "Choosing Tracks or One model applies it to all connected machines.":
    "트랙 또는 단일 모델을 선택하면 연결된 모든 기기에 적용됩니다.",
  "Connected machines use different defaults for new threads without a named model. Pick a mode to apply it to connected machines. Explicit model picks and pinned routines do not change.":
    "연결된 기기마다 모델이 지정되지 않은 새 스레드의 기본 모드가 다릅니다. 모드를 선택하면 연결된 기기에 적용됩니다. 직접 선택한 모델과 고정된 루틴은 바뀌지 않습니다.",
  "Connected machines use different modes for new threads without a named model and unpinned routines. Pick a mode to apply it to connected machines. The coordinator's model, explicit model picks, and pinned routines do not change.":
    "연결된 기기마다 모델이 지정되지 않은 새 스레드와 고정되지 않은 루틴의 모드가 다릅니다. 모드를 선택하면 연결된 기기에 적용됩니다. 코디네이터 모델, 직접 선택한 모델, 고정된 루틴은 바뀌지 않습니다.",
  "Connected machines use different modes for new topics without a named model and unpinned routines. Pick a mode to apply it to connected machines. Persi's model, explicit model picks, and pinned routines do not change.":
    "연결된 기기마다 모델이 지정되지 않은 새 주제와 고정되지 않은 루틴의 모드가 다릅니다. 모드를 선택하면 연결된 기기에 적용됩니다. Persi 모델, 직접 선택한 모델, 고정된 루틴은 바뀌지 않습니다.",
  "Default mode for new threads without a named model once a machine reconnects. Explicit model picks and pinned routines do not change.":
    "기기가 다시 연결되면 모델이 지정되지 않은 새 스레드에 적용되는 기본 모드입니다. 직접 선택한 모델과 고정된 루틴은 바뀌지 않습니다.",
  "Follows global": "전역 설정 따름",
  "Machine details": "기기별 세부 정보",
  "Machine details for all {count} machines": "전체 {count}대 기기 세부 정보",
  "Mode by machine": "기기별 모드",
  "Needs app update (not changed here): {machines}.":
    "앱 업데이트 필요(여기서는 변경 안 됨): {machines}.",
  "Needs app update, not changed here": "앱 업데이트 필요, 여기서는 변경 안 됨",
  "New threads use": "새 스레드 사용 모드",
  "New threads use saved": "새 스레드 사용 모드를 저장했습니다",
  "New threads without a named model and unpinned routines start on the Complex track for hard work, else the Daily track, and fall back when a limit hits. The coordinator's model, explicit model picks, and pinned routines do not change.":
    "모델이 지정되지 않은 새 스레드와 고정되지 않은 루틴은 어려운 작업은 복잡 트랙, 그 외에는 일상 트랙에서 시작하며 한도에 도달하면 대체 모델로 전환합니다. 코디네이터 모델, 직접 선택한 모델, 고정된 루틴은 바뀌지 않습니다.",
  "New threads without a named model start on the Complex track for hard work, else the Daily track. Explicit model picks and pinned routines do not change.":
    "모델이 지정되지 않은 새 스레드는 어려운 작업은 복잡 트랙, 그 외에는 일상 트랙에서 시작합니다. 직접 선택한 모델과 고정된 루틴은 바뀌지 않습니다.",
  "New threads without a named model take the model below, or the machine default if unset. The coordinator's model, explicit model picks, and pinned routines do not change.":
    "모델이 지정되지 않은 새 스레드는 아래 모델 또는 미설정 시 기기 기본 모델을 사용합니다. 코디네이터 모델, 직접 선택한 모델, 고정된 루틴은 바뀌지 않습니다.",
  "New threads without a named model use the machine's default model. Explicit model picks and pinned routines do not change.":
    "모델이 지정되지 않은 새 스레드는 기기의 기본 모델을 사용합니다. 직접 선택한 모델과 고정된 루틴은 바뀌지 않습니다.",
  "New topics use": "새 주제 사용 모드",
  "New topics use saved": "새 주제 사용 모드를 저장했습니다",
  "New topics without a named model and unpinned routines start on the Complex track for hard work, else the Daily track, and fall back when a limit hits. Persi's model, explicit model picks, and pinned routines do not change.":
    "모델이 지정되지 않은 새 주제와 고정되지 않은 루틴은 어려운 작업은 복잡 트랙, 그 외에는 일상 트랙에서 시작하며 한도에 도달하면 대체 모델로 전환합니다. Persi 모델, 직접 선택한 모델, 고정된 루틴은 바뀌지 않습니다.",
  "New topics without a named model take the model below, or the machine default if unset. Persi's model, explicit model picks, and pinned routines do not change.":
    "모델이 지정되지 않은 새 주제는 아래 모델 또는 미설정 시 기기 기본 모델을 사용합니다. Persi 모델, 직접 선택한 모델, 고정된 루틴은 바뀌지 않습니다.",
  "Not connected (not changed here): {machines}.": "연결 안 됨(여기서는 변경 안 됨): {machines}.",
  "Not connected, not changed here": "연결 안 됨, 여기서는 변경 안 됨",
  "Not saved on {machines}. Reconnect or update the app and try again.":
    "{machines}에 저장되지 않았습니다. 다시 연결하거나 앱을 업데이트한 뒤 다시 시도하세요.",
  "One model": "단일 모델",
  "Project override": "프로젝트 재정의",
  "Tracks (Recommended)": "트랙 (권장)",
  "Tracks on {tracks}; One model on {model}.": "{tracks}에서는 트랙, {model}에서는 단일 모델.",
  "Unavailable machines keep their current setting until reconnected or updated.":
    "사용할 수 없는 기기는 다시 연결되거나 업데이트될 때까지 현재 설정을 유지합니다.",
  "Varies by machine": "기기마다 다름",
  "new thread model choice": "새 스레드 모델 선택",
  "new topic model choice": "새 주제 모델 선택",
};
