import type { PhraseCatalog } from "../../phrases";

/** The provider sign-in step: installed, verified, unknown and skipped (1362). */
export const providerSignInKo: PhraseCatalog = {
  "Other GitHub sign-ins on {environmentLabel}": "{environmentLabel}의 다른 GitHub 로그인",
  "These are not Copilot CLI's own sign-in.": "이것들은 Copilot CLI 자체의 로그인이 아닙니다.",
  "Installed on {environmentLabel}. Not signed in yet.":
    "{environmentLabel}에 설치됨. 아직 로그인하지 않았습니다.",
  "Installed on {environmentLabel}. Sign-in not verified yet.":
    "{environmentLabel}에 설치됨. 로그인이 아직 확인되지 않았습니다.",
  "Not installed on {environmentLabel} yet.": "{environmentLabel}에 아직 설치되지 않았습니다.",
  "Could not read the sign-in state on {environmentLabel}.":
    "{environmentLabel}의 로그인 상태를 읽을 수 없습니다.",
  "Waiting for {environmentLabel} to report this provider. Its sign-in state is not known yet.":
    "{environmentLabel}이(가) 이 제공업체를 보고하기를 기다리는 중입니다. 로그인 상태는 아직 알 수 없습니다.",
  "Skip keeps this provider on {environmentLabel} without a sign-in. It cannot run threads there until you sign in under Settings > Providers.":
    "건너뛰면 이 제공업체는 로그인 없이 {environmentLabel}에 남습니다. 설정 > 제공업체에서 로그인할 때까지 그곳에서 스레드를 실행할 수 없습니다.",
  "Installed on {environmentLabel}. Google refused this account for Gemini CLI.":
    "{environmentLabel}에 설치됨. Google이 이 계정의 Gemini CLI 사용을 거부했습니다.",
  "Google accepted the sign-in, but no longer serves Gemini CLI on personal Google accounts (free, Google AI Pro or Ultra). Sign in with a Gemini API key, Vertex AI, or a Gemini Code Assist Standard or Enterprise licence.":
    "Google 로그인에 성공했지만 개인 Google 계정(무료, Google AI Pro 또는 Ultra)에서는 더 이상 Gemini CLI를 사용할 수 없습니다. Gemini API 키, Vertex AI 또는 Gemini Code Assist Standard나 Enterprise 라이선스로 로그인하세요.",
  "Use an API key": "API 키 사용",
  "The check did not finish. Try again in a moment.":
    "확인이 끝나지 않았습니다. 잠시 후 다시 시도하세요.",
  "Check status": "상태 확인",
  "Could not check the sign-in. Try again.": "로그인을 확인할 수 없습니다. 다시 시도하세요.",
  "Checked: signed in.": "확인됨: 로그인되어 있습니다.",
  "Checked: sign-in failed.": "확인됨: 로그인에 실패했습니다.",
  "Checked: sign-in could not be verified.": "확인됨: 로그인을 검증할 수 없습니다.",
  "Checked: not signed in yet.": "확인됨: 아직 로그인하지 않았습니다.",
  "Check {account} sign-in": "{account} 로그인 확인",
  "Check sign-in": "로그인 확인",
  "Checking your {account} sign-in on {environmentLabel}…":
    "{environmentLabel}에서 {account} 로그인을 확인하는 중…",
  "Checking the sign-in on {environmentLabel}…": "{environmentLabel}에서 로그인을 확인하는 중…",
};
