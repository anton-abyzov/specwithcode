import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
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

it.skipIf(process.platform === "win32")(
  "checks account and modality before sending native audio on an ephemeral turn",
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "memo-test-"));
    try {
      const binary = join(dir, "client");
      for (const mode of ["ok", "apiKey", "text", "error"]) {
        await writeFile(
          binary,
          `#!/usr/bin/env node
const mode=${JSON.stringify(mode)};
const emit=msg=>console.log(JSON.stringify(msg));
require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
 const {method,id,params:p}=JSON.parse(line);
 if(!id)return;
 const result={
   initialize:{},
   "account/read":{account:{type:mode==="apiKey"?"apiKey":"chatgpt"}},
   "model/list":{data:[{model:"gpt-6.3-astra",inputModalities:mode==="text"?["text"]:["audio"]}]},
   "thread/start":{model:p.model,thread:{id:"t"}},
   "turn/start":{}
 }[method];
 if(method==="thread/start" && (!p.ephemeral||p.sandbox!=="read-only"||p.modelProvider!=="openai")) process.exit(2);
 emit({id,result});
 if(method==="turn/start"){
   if(p.input.at(-1).type!=="localAudio"||p.input.at(-1).path!=="original.m4a")process.exit(2);
   emit({method:"item/completed",params:{threadId:"t",item:{type:"agentMessage",text:JSON.stringify({answer:"ok",request:"review me"})}}});
   emit({method:"turn/completed",params:{threadId:"t",turn:{status:mode==="error"?"failed":"completed"}}});
 }
});`,
          { mode: 0o700 },
        );
        const call = analyzeMemo(binary, dir, "original.m4a", "audio", AbortSignal.timeout(3000));
        if (mode === "ok")
          await expect(call).resolves.toEqual({ answer: "ok", request: "review me" });
        else await expect(call).rejects.toThrow("Subscription audio unavailable");
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);
