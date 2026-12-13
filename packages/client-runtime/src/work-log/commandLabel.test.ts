import { describe, expect, it } from "vite-plus/test";

import {
  commandDisplayText,
  commandHighlightLanguage,
  commandProgramName,
} from "./commandLabel.ts";

describe("commandProgramName", () => {
  it.each([
    ["/bin/zsh -lc 'vp test run apps/web/src/session-logic.test.ts'", "vp"],
    ['/bin/zsh -lc "npx -y react-doctor@latest apps/web"', "npx"],
    ["/bin/bash --noprofile --norc -l -c 'sed -n 1,270p file.ts'", "sed"],
    ["/bin/bash -o pipefail -lc 'vp test run'", "vp"],
    ["/bin/bash --rcfile /tmp/config -c 'git status'", "git"],
    ["zsh -lc 'CI=1 env -u DEBUG sudo -u root vp test run'", "vp"],
    ["env CI=1 /bin/zsh -lc '\"/Applications/My Tools/bin/check\" --verbose'", "check"],
    ["bash -lc \"zsh -c 'git status'\"", "git"],
    ['"C:\\Program Files\\Git\\bin\\bash.exe" -lc "git status"', "git"],
    ["/bin/zsh -lc 'git status\nsed -n '\"'1,20p' apps/web/src/components/DiffPanel.tsx\"", "git"],
  ])("unwraps shell scripts without executing them: %s", (command, program) => {
    expect(commandProgramName(command)).toBe(program);
  });

  it.each([
    ["vp test run", "vp"],
    ["sudo -u root pnpm test", "pnpm"],
    ["env --split-string='CI=1 node scripts/check.js'", "node"],
    ['"C:\\Program Files\\nodejs\\node.exe" script.js', "node.exe"],
    ["/bin/zsh", "zsh"],
    ["/bin/bash -l", "bash"],
    ["zsh script.sh -c 'git status'", "zsh"],
    ["bash --rcfile config.sh", "bash"],
    ["my-shell -c 'git status'", "my-shell"],
    ['"$ANDROID_HOME/emulator/emulator" -list-avds', "emulator"],
  ])("preserves ordinary programs and actual shell launches: %s", (command, program) => {
    expect(commandProgramName(command)).toBe(program);
  });

  it.each([
    "",
    "zsh -lc",
    "zsh -lc ''",
    "zsh -lc 'git status",
    "zsh -lc 'env'",
    'zsh -lc "git \\\"',
  ])("falls back for missing or malformed scripts: %s", (command) => {
    expect(commandProgramName(command)).toBeNull();
  });

  it.each([
    "if test -f package.json; then vp test; fi",
    "[ -f package.json ]",
    'for file in *; do echo "$file"; done',
    "case $name in test) vp test;; esac",
    "function check() { vp test; }",
    "{ vp test; }",
    "(vp test)",
    "(( count += 1 ))",
    "! vp test",
    ":",
    ". ./script.sh",
    "eval 'vp test'",
    "cd packages/client-runtime",
    "export NODE_ENV=test",
    "set -e",
    "alias ll='ls -la'",
    "repeat 3 echo ok",
    "and vp test",
    "return 1",
    "true",
  ])("falls back for shell syntax and internal control commands: %s", (command) => {
    expect(commandProgramName(command)).toBeNull();
  });

  it.each([
    ['rg -n "if|for|while" src', "rg"],
    ["printf '%s\\n' 'a;b|c'", "printf"],
    ["node -e \"if (true) console.log('ok')\"", "node"],
    ["echo '$(git status)'", "echo"],
    ["vp test && git status", "vp"],
    ["rg needle src | head", "rg"],
    ["vp test &", "vp"],
    ['echo "$(git status)"', "echo"],
    ["echo `git status`", "echo"],
    ["cat <(rg needle src)", "cat"],
  ])("uses the first executable-looking program: %s", (command, program) => {
    expect(commandProgramName(command)).toBe(program);
  });

  it.each([
    ["cd packages/client-runtime && vp test run", "vp"],
    ['cd "a path with spaces"; git status', "git"],
    ["cd apps/web\npnpm test", "pnpm"],
    ["CI=1 cd apps/web && npm test", "npm"],
    ["PATH+=:/tools npm test", "npm"],
    ["PATH+=:/tools && npm test", "npm"],
    ['TMP=$(mktemp -d); cd "$TMP"; npm pack ./package', "npm"],
    ["cd $(find . -type d | head -1) && git status", "git"],
    ["cd `find . -type d | head -1` && node script.js", "node"],
    ["cd /tmp 2>&1 && npm test", "npm"],
    ["cd work |& npm test", "npm"],
    ["cd /tmp && # use the selected workspace\nnpm test", "npm"],
    ["export CI=1; # first note\n# second note\npnpm test", "pnpm"],
    ["export CI=1;pnpm test", "pnpm"],
    ["cd ${ROOT:-path;with;semicolons} && bun test", "bun"],
    ["cd /tmp \\\n&& npm test", "npm"],
    ["/bin/zsh -lc 'cd apps/web && vp test run'", "vp"],
  ])("skips leading cd commands and uses the next useful program: %s", (command, program) => {
    expect(commandProgramName(command)).toBe(program);
  });

  it.each([
    ["source ~/.nvm/nvm.sh && nvm use", "nvm"],
    [". ./.env && pnpm test", "pnpm"],
    ["export CI=1 && vp test run", "vp"],
    ["export CI=1 && cd apps/web && pnpm test", "pnpm"],
  ])("skips shell setup commands and uses the next useful program: %s", (command, program) => {
    expect(commandProgramName(command)).toBe(program);
  });

  it.each([
    ["set -eu; npm test", "npm"],
    [": && npm test", "npm"],
    ["false || npm test", "npm"],
    ["sudo -n true && npm test", "npm"],
    ["test -d node_modules || vp i", "vp"],
  ])("skips non-descriptive shell commands before a useful program: %s", (command, program) => {
    expect(commandProgramName(command)).toBe(program);
  });

  it.each(
    ["cd /tmp", "export CI=1", "unset DEBUG", "source env.sh", ". env.sh"].flatMap((setup) =>
      ["&&", " || ", ";", "\n", "|", " |& ", " & "].map(
        (operator) => [`${setup}${operator}npm test`, "npm"] as const,
      ),
    ),
  )("handles shell setup followed by every command separator: %s", (command, program) => {
    expect(commandProgramName(command)).toBe(program);
  });

  it.each([
    ["command git status", "git"],
    ["builtin printf ok", "printf"],
    ["command cd /tmp && npm test", "npm"],
    ["exec node app.js", "node"],
    ["exec env CI=1 /opt/tools/check --verbose", "check"],
    ['exec "C:\\Program Files\\nodejs\\node.exe" app.js', "node.exe"],
    ["exec sh -c 'cd /tmp && npm test'", "npm"],
    ["exec bash -c 'set -e\nnpm test'", "npm"],
  ])("unwraps shell command wrappers: %s", (command, program) => {
    expect(commandProgramName(command)).toBe(program);
  });

  it.each([
    ["timeout 10 pnpm test", "pnpm"],
    ["nohup npx expo start >/tmp/metro.log 2>&1 &", "npx"],
    ["arch -x86_64 ./build/app-under-test", "app-under-test"],
    ["arch -arch arm64 /opt/tools/check", "check"],
    ["bundle exec pod install", "pod"],
    ["timeout 60 script -q /dev/null env CI=1 node app.js", "node"],
  ])("unwraps process-launch wrappers: %s", (command, program) => {
    expect(commandProgramName(command)).toBe(program);
  });

  it.each([
    ["& 'C:\\Program Files\\nodejs\\node.exe' script.js", "node.exe"],
    ['& "$env:WINDIR\\Microsoft.NET\\Framework64\\v4\\csc.exe" file.cs', "csc.exe"],
  ])("resolves literal PowerShell call operators: %s", (command, program) => {
    expect(commandProgramName(command)).toBe(program);
  });

  it.each([
    ["$env:CI='1'; npm test", "npm"],
    ["$value = 'configured'; node app.js", "node"],
    ["$process = Get-Process node; $process.Id", "Get-Process"],
    ["$process = Start-Process -FilePath .\\app.exe -PassThru; $process.Id", "app.exe"],
  ])("labels commands inside simple PowerShell assignments: %s", (command, program) => {
    expect(commandProgramName(command)).toBe(program);
  });

  it.each([
    ["cmd /c bcdedit /enum", "bcdedit"],
    ["cmd /c cd C:\\work && npm test", "npm"],
    [
      'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "C:\\work\\scripts\\doctor.ps1"',
      "doctor.ps1",
    ],
    ['pwsh -NoProfile -Command "Set-Location C:\\work; pnpm test"', "pnpm"],
  ])("unwraps Windows shell launchers: %s", (command, program) => {
    expect(commandProgramName(command)).toBe(program);
  });

  it.each([
    ["Set-Location C:\\work; npm test", "npm"],
    ["Start-Process -FilePath node -ArgumentList server.js", "node"],
    ['Start-Process "C:\\Program Files\\Example\\app.exe"', "app.exe"],
    [".\\.venv\\Scripts\\python.exe script.py", "python.exe"],
    ['"=== CHECK FILE ==="; Get-Content file.txt', "Get-Content"],
    ["$x = @'\ndata'; Get-Fake\n'@\nGet-Process", "Get-Process"],
    ["@'\nprint('ok; still data')\n'@ | python -", "python"],
  ])("handles common PowerShell setup and launch commands: %s", (command, program) => {
    expect(commandProgramName(command)).toBe(program);
  });

  it.each([
    ["timeout --help", "timeout"],
    ["arch", "arch"],
    ["bundle install", "bundle"],
    ["/usr/bin/timeout 10 node app.js", "timeout"],
  ])("keeps process-launch wrappers when no safe payload is present: %s", (command, program) => {
    expect(commandProgramName(command)).toBe(program);
  });

  it.each([
    "command -v git",
    "builtin -p",
    "exec",
    "exec > output.log",
    "exec cd /tmp && npm test",
    "exec CI=1 npm test",
    "env CI=1 cd /tmp && npm test",
    "env CI=1; npm test",
    "sudo cd /tmp && npm test",
    "command CI=1 npm test",
    "command false && npm test",
    "cmd /c false && npm test",
    "cd /tmp <<EOF\nunterminated heredoc",
    "cd /tmp && >/tmp/log",
    "(xcrun simctl io booted recordVideo /tmp/video.mp4 &) ; wait",
    "export CI=1 && (bundle exec pod install || pod install)",
    "$PY scripts/check.py",
    "${TOOL} --version",
    "& $tool --version",
    "& { Get-Process }",
    "$value = 'configured'",
    "$headers = @{ 'Accept' = 'application/json'; 'Content-Type' = 'application/json' }; Invoke-WebRequest https://example.com",
    '"sha256(value)=$hash"',
    "broken{",
    "@echo off",
    ":: comment",
    "time -- npm test",
    "coproc npm test",
    "cd [first|second] && pnpm test",
    "npm) --version",
    "try { Invoke-WebRequest https://example.com } catch { Write-Error $_ }",
    "# comment only",
  ])("does not treat shell lookup and commandless wrapper forms as executions: %s", (command) => {
    expect(commandProgramName(command)).toBeNull();
  });

  it.each([
    ["parallel -j4", "parallel"],
    ["rem comment", "rem"],
    ["Exec node app.js", "Exec"],
    ["CD /tmp && npm test", "CD"],
  ])("does not hide legitimate or case-distinct program names: %s", (command, program) => {
    expect(commandProgramName(command)).toBe(program);
  });

  it.each([
    ["env sh -c 'cd /tmp && npm test'", "npm"],
    ["sudo zsh -lc 'export CI=1 && pnpm test'", "pnpm"],
  ])("parses shell setup inside an explicitly launched shell: %s", (command, program) => {
    expect(commandProgramName(command)).toBe(program);
  });

  it.each([
    ["nocorrect pnpm test", "pnpm"],
    ["time node app.js", "node"],
    ["time nocorrect npm test", "npm"],
  ])("skips shell precommand modifiers: %s", (command, program) => {
    expect(commandProgramName(command)).toBe(program);
  });

  it("uses the command after leading shell comments", () => {
    expect(commandProgramName("# first comment\n  # second comment\ngit status")).toBe("git");
  });

  it.each([
    ["CI=1 # note\nnpm test", "npm"],
    ['CI=1 # "unterminated quote\nbun test', "bun"],
    [">/tmp/log # note\npnpm test", "pnpm"],
  ])("skips comments after commandless shell setup: %s", (command, program) => {
    expect(commandProgramName(command)).toBe(program);
  });

  it.each([
    ["./cd /tmp && npm test", "cd"],
    ["/opt/exec node app.js", "exec"],
  ])("does not treat qualified paths as shell syntax: %s", (command, program) => {
    expect(commandProgramName(command)).toBe(program);
  });

  it("skips a shell array assignment before the command", () => {
    expect(commandProgramName("items=(one two); npm test")).toBe("npm");
  });

  it.each([
    ['EMU="/opt/android/emulator"; "$EMU" -list-avds', "emulator"],
    ["AAPT=/opt/android/aapt2\n$AAPT dump badging app.apk", "aapt2"],
    [
      'SSH=(ssh -i /tmp/key -o IdentitiesOnly=yes); HOST=user@example; "${SSH[@]}" "$HOST" uptime',
      "ssh",
    ],
  ])("resolves literal command aliases from earlier shell segments: %s", (command, program) => {
    expect(commandProgramName(command)).toBe(program);
  });

  it.each([
    'TOOL=$(pick-command); "$TOOL" --version',
    'TOOL="git status"; "$TOOL"',
    "# TOOL=git\n$TOOL status",
    'TOOL=git true; "$TOOL" status',
    'TOOL=git; unset TOOL; "$TOOL" status',
  ])("does not evaluate dynamic or non-persistent command aliases: %s", (command) => {
    expect(commandProgramName(command)).toBeNull();
  });

  it("does not retain aliases assigned inside control flow", () => {
    expect(commandProgramName('TOOL=git; if false; then\nTOOL=npm\nfi\n"$TOOL" status')).toBe(
      "git",
    );
  });

  it.each([
    ["ROOT=${BASE:-path with spaces}; npm test", "npm"],
    ["ROOT=`printf 'path with spaces'`; pnpm test", "pnpm"],
  ])("keeps expansions inside assignment words: %s", (command, program) => {
    expect(commandProgramName(command)).toBe(program);
  });

  it.each([
    [">/tmp/log && npm test", "npm"],
    ["cd /tmp && >/tmp/log npm test", "npm"],
    ["cd /tmp && 2>&1 bun test", "bun"],
    ["cd /tmp && &>/tmp/log git status", "git"],
    ["cd /tmp && <<<input ruby script.rb", "ruby"],
  ])("skips redirections before the next command: %s", (command, program) => {
    expect(commandProgramName(command)).toBe(program);
  });

  it.each([
    ["cd /tmp <<EOF\nnot-a-command\nEOF\nnpm test", "npm"],
    ["cd /tmp <<'EOF'\nnot-a-command\nEOF\npnpm test", "pnpm"],
    ["cd /tmp <<-EOF\n\tnot-a-command\n\tEOF\nbun test", "bun"],
    ["cd /tmp <<EOF; # setup\nnot-a-command\nEOF\nnpm test", "npm"],
    ["cd /tmp <<EOF && pnpm test\nnot-a-command\nEOF\nbun test", "pnpm"],
  ])("skips heredoc bodies before finding the next command: %s", (command, program) => {
    expect(commandProgramName(command)).toBe(program);
  });

  it.each(["cd apps/web && [ -f package.json ]", "cd apps/web || exit 1", "cd one && cd two"])(
    "falls back when no useful program follows cd: %s",
    (command) => {
      expect(commandProgramName(command)).toBeNull();
    },
  );

  it.each([
    "if test -f package.json\nthen\n  npm test\nfi",
    "[[ -d first && -d second ]] && npm test",
    'for file in *\ndo\n  echo "$file"\ndone',
    "cd /tmp; build () { npm test; }",
  ])("does not label commands inside multiline shell control flow: %s", (command) => {
    expect(commandProgramName(command)).toBeNull();
  });

  it("bounds nested shell unwrapping", () => {
    let command = "git status";
    for (let depth = 0; depth < 9; depth += 1) {
      command = `sh -c '${command.replaceAll("'", "'\\''")}'`;
    }
    expect(commandProgramName(command)).toBeNull();
  });

  it("does not spend the shell nesting budget on setup commands", () => {
    const command = [
      ...Array.from({ length: 10 }, (_, index) => `export VALUE_${index}=configured`),
      "npm test",
    ].join("\n");

    expect(commandProgramName(command)).toBe("npm");
  });

  it("bounds the number of top-level setup segments", () => {
    const command = [
      ...Array.from({ length: 2_000 }, (_, index) => `export VALUE_${index}=configured`),
      "npm test",
    ].join(";");

    expect(commandProgramName(command)).toBeNull();
  });

  it("bounds nested command wrappers", () => {
    expect(commandProgramName(`${"command ".repeat(9)}git status`)).toBeNull();
  });
});

describe("commandDisplayText", () => {
  it.each([
    ["/bin/zsh -lc 'git diff --stat'", "git diff --stat"],
    ['bash -c "printf \\"%s\\" hello; git status"', 'printf "%s" hello; git status'],
    ["zsh -lc 'pwd\nls'", "pwd\nls"],
    ["git status", "git status"],
    ["zsh -lc 'echo $1' name value", "zsh -lc 'echo $1' name value"],
    ["zsh -lc 'pwd'; git status", "zsh -lc 'pwd'; git status"],
    ["zsh -lc 'unterminated", "zsh -lc 'unterminated"],
  ])("shows the script without hiding meaningful outer commands: %s", (input, expected) => {
    expect(commandDisplayText(input)).toBe(expected);
  });
});

describe("commands recorded from each provider", () => {
  // Inputs are copied from the recorded replay transcripts in
  // apps/server/src/orchestration-v2/testkit/fixtures (turn_interrupt_mid_tool,
  // todo_list, grok_background_bash and
  // opencode_running_child_approval). In turn_interrupt_mid_tool every provider
  // ran the same script, and only Codex wraps it in a login shell.
  const interruptScript = `node -e "console.log('interrupt fixture tool started'); setTimeout(() => {}, 30000)"`;
  it.each([
    ["Claude", interruptScript, interruptScript],
    [
      "Codex",
      `/bin/bash -lc "node -e \\"console.log('interrupt fixture tool started'); setTimeout(() => {}, 30000)\\""`,
      interruptScript,
    ],
    [
      "Codex",
      "/bin/bash -lc 'cat package.json && cat tsconfig.json'",
      "cat package.json && cat tsconfig.json",
    ],
    [
      "Grok",
      "for i in 1 2 3; do sleep 8; echo tock $i; done",
      "for i in 1 2 3; do sleep 8; echo tock $i; done",
    ],
    [
      "OpenCode",
      "printf 'running child approval' > running-child.txt",
      "printf 'running child approval' > running-child.txt",
    ],
  ])("%s shows the script it ran: %s", (_provider, input, script) => {
    expect(commandDisplayText(input)).toBe(script);
    expect(commandHighlightLanguage(commandDisplayText(input))).toBe("shellscript");
  });
});

describe("commandDisplayText with redacted Codex commands", () => {
  // Codex replaces secrets in command text before sending it
  // (codex-rs/secrets/src/sanitizer.rs). Usually the quoting survives.
  it("unwraps a redacted command whose quoting is intact", () => {
    expect(
      commandDisplayText(
        `/bin/zsh -lc 'curl -H "Authorization: Bearer [REDACTED_SECRET]" https://example.com'`,
      ),
    ).toBe('curl -H "Authorization: Bearer [REDACTED_SECRET]" https://example.com');
  });

  // Its secret-assignment pattern can also swallow the backslash of an escaped
  // quote: `token=config[\"apiToken\"]` becomes `token=[REDACTED_SECRET]"apiToken\"]`.
  // The bare quote ends the -lc argument early, so where the script ends is unknown.
  it("keeps the wrapper when redaction broke the quoting", () => {
    const input = `/bin/zsh -lc "python3 -c 'token=[REDACTED_SECRET]"apiToken\\"]; print(token)'"`;
    expect(commandDisplayText(input)).toBe(input);
  });
});

describe("commandDisplayText control characters", () => {
  it.each([
    ["printf '\u001b[31mred\u001b[0m'", "printf '␛[31mred␛[0m'"],
    ["echo bell\u0007 delete\u007f", "echo bell␇ delete␡"],
    ["printf 'a\\tb'\r\necho done", "printf 'a\\tb'\r\necho done"],
  ])("shows %j as %j", (input, expected) => {
    expect(commandDisplayText(input)).toBe(expected);
  });
});

describe("commandHighlightLanguage", () => {
  it.each([
    [
      '"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoProfile -Command "Get-ChildItem -Recurse"',
      "powershell",
    ],
    ["& pwsh -c 'Get-Date'", "powershell"],
    ["PWSH.EXE -Command Get-Date", "powershell"],
    ["pwsh-preview -c 'Get-Date'", "shellscript"],
    ["git status; pwsh -c 'Get-Date'", "shellscript"],
    ["cat <<'EOF' > notes.txt\npwsh\nEOF", "shellscript"],
    ["", "shellscript"],
    // Windows agents also run PowerShell directly, without a pwsh wrapper.
    ["Get-Content package.json | Select-String version", "powershell"],
    ["$env:CI='1'; npm test", "powershell"],
    ["$tmp = Join-Path $env:TEMP repo; git clone example", "powershell"],
    ["& 'C:\\Python312\\python.exe' -c 'print(1)'", "powershell"],
    ["update-alternatives --list java", "shellscript"],
    ["echo Get-Content; git status", "shellscript"],
  ])("%s", (command, language) => {
    expect(commandHighlightLanguage(command)).toBe(language);
  });
});
