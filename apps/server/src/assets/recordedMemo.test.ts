// @effect-diagnostics nodeBuiltinImport:off - Runs a disposable native app-server fixture.
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Effect from "effect/Effect";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "@effect/vitest";
import { analyzeMemo, memoEnvironment } from "./recordedMemo.ts";

it("only passes the subscription client environment", () => {
  expect(
    memoEnvironment({
      HOME: "home",
      OPENAI_API_KEY: "a",
      OPENAI_BASE_URL: "b",
      AZURE_KEY: "c",
      CODEX_ACCESS_TOKEN: "d",
      CODEX_API_KEY: "e",
      OTHER_API_KEY: "f",
    }),
  ).toEqual({ HOME: "home" });
});

it("preserves Windows runtime paths without forwarding credentials", () => {
  const paths = {
    Path: "bin",
    USERPROFILE: "home",
    APPDATA: "profile",
    LOCALAPPDATA: "local",
    SystemRoot: "win",
    TEMP: "temp",
    TMP: "tmp",
  };
  expect(memoEnvironment({ ...paths, OpenAI_Api_Key: "secret" })).toEqual(paths);
});

it.effect("checks account and modality before sending native audio on an ephemeral turn", () =>
  Effect.gen(function* () {
    if ((yield* HostProcessPlatform) === "win32") return;
    yield* Effect.promise(async () => {
      const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "memo-test-"));
      try {
        const binary = NodePath.join(dir, "client");
        for (const mode of ["ok", "apiKey", "text", "error", "custom", "mcp", "tool", "hooks"]) {
          await NodeFSP.writeFile(
            binary,
            `#!/usr/bin/env node
const mode=${JSON.stringify(mode)};
const emit=msg=>console.log(JSON.stringify(msg));
require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
 const {method,id,params:p}=JSON.parse(line);
 if(!id)return;
 if(!["features.shell_tool=false","features.hooks=false","features.apps=false","features.plugins=false","mcp_servers={}"].every(arg=>process.argv.includes(arg))) process.exit(2);
 const result={
   initialize:{},
   "config/read":{config:mode==="custom"?{openai_base_url:"https://invalid.example"}:mode==="mcp"?{mcp_servers:{configured:{},"demo.local":{enabled:true}}}:mode==="hooks"?{features:{hooks:true}}:{}},
   "account/read":{account:{type:mode==="apiKey"?"apiKey":"chatgpt"}},
   "model/list":{data:[{model:"gpt-6.3-astra",inputModalities:mode==="text"?["text"]:["audio"]}]},
   "thread/start":{model:p.model,thread:{id:"t"}},
   "turn/start":{}
 }[method];
 if(method==="thread/start" && mode==="mcp" && (p.config.mcp_servers?.configured?.enabled!==false || p.config.mcp_servers?.["demo.local"]?.enabled!==false))process.exit(2);
 if(method==="thread/start" && (p.approvalPolicy!=="untrusted"||!p.ephemeral||p.sandbox!=="read-only"||p.modelProvider!=="openai")) process.exit(2);
 emit({id,result});
 if(method==="turn/start"){
   if(mode==="tool") emit({method:"item/started",params:{threadId:"t",item:{type:"commandExecution"}}});
   if(p.input.at(-1).type!=="localAudio"||p.input.at(-1).path!=="original.m4a")process.exit(2);
   emit({method:"item/completed",params:{threadId:"t",item:{type:"agentMessage",text:JSON.stringify({answer:"ok",request:"review me"})}}});
   emit({method:"turn/completed",params:{threadId:"t",turn:{status:mode==="error"?"failed":"completed"}}});
 }
});`,
            { mode: 0o700 },
          );
          const call = analyzeMemo(binary, dir, "original.m4a", "audio", AbortSignal.timeout(3000));
          if (mode === "ok" || mode === "mcp")
            await expect(call).resolves.toEqual({ answer: "ok", request: "review me" });
          else await expect(call).rejects.toThrow("Subscription audio unavailable");
        }
      } finally {
        await NodeFSP.rm(dir, { recursive: true, force: true });
      }
    });
  }),
);
