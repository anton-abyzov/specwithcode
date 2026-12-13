// @effect-diagnostics nodeBuiltinImport:off - pinned file descriptors and destination-volume staging.
import * as Crypto from "node:crypto";
import * as Fs from "node:fs/promises";
import { constants } from "node:fs";
import * as Path from "node:path";
import {
  CHUNK_BYTES,
  FileTransferRefusal,
  assertRoomFor,
  expandHome,
  inboxFolder,
  isCredentialLocation,
  isWithin,
  pinResolved,
  readPinned,
  type PinnedFile,
} from "./files.ts";
import { prepareEntry } from "./folder.ts";
import {
  isSecretLikeProjectPath,
  isUntrackedSecretConfigPath,
} from "../../workspace/WorkspaceSensitivePaths.ts";

export type BulkScope = {
  roots: readonly string[];
  baseDir: string;
  stateDir: string;
  owner: string;
  canChoose: boolean;
};
export type Entry = {
  relative: string;
  kind: "file" | "directory" | "skip";
  size: number;
  mtime: number;
  reason?: string;
};
type Source = Entry & { pin?: PinnedFile };
export const hashText = (value: string) => Crypto.createHash("sha256").update(value).digest("hex");
function fail(message: string): never {
  throw new FileTransferRefusal(message);
}
const exists = (path: string) =>
  Fs.lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
const protectedName = (name: string) =>
  !name ||
  name === "." ||
  name === ".." ||
  /[<>:"/\\|?*\x00-\x1f]|[. ]$|^(?:\.git|\.specwithcode|\.specweave-studio|(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?)$|\.swcpart(?:\.json)?$/iu.test(
    name,
  );
export function checkRelative(name: string) {
  if (typeof name !== "string" || name.length > 4096 || name.split("/").some(protectedName))
    fail("Unsafe or reserved transfer name.");
}
const secretName = (name: string) =>
  isSecretLikeProjectPath(name) || isUntrackedSecretConfigPath(name);

async function allowed(scope: BulkScope, real: string) {
  if (
    !scope.roots.some((root) => isWithin(root, real)) ||
    (await isCredentialLocation(real, scope.baseDir, scope.stateDir))
  )
    fail("The path is protected or outside the granted folders.");
}
export async function walkFolder(scope: BulkScope, asked: string) {
  const path = expandHome(asked);
  if (!Path.isAbsolute(path) || (await Fs.lstat(path)).isSymbolicLink())
    fail("Choose an absolute source without links.");
  const root = await Fs.realpath(path);
  await allowed(scope, root);
  const inbox = await Fs.realpath(inboxFolder(scope.stateDir)).catch(() =>
    inboxFolder(scope.stateDir),
  );
  const entries: Source[] = [];
  const directory = (await Fs.stat(root)).isDirectory();
  async function visit(real: string, relative: string) {
    if (entries.length >= 200000 || relative.split("/").length > 128)
      fail("Split the transfer into smaller trees.");
    const skip = (reason: string) => {
      entries.push({ relative, kind: "skip", size: 0, mtime: 0, reason });
    };
    if (relative && (relative.split("/").some(protectedName) || secretName(relative)))
      return skip("Protected name");
    if (isWithin(inbox, real)) return skip("Transfer inbox");
    const stat = await Fs.lstat(real);
    if (stat.isSymbolicLink() || (await Fs.realpath(real)) !== real) return skip("Link");
    if (await isCredentialLocation(real, scope.baseDir, scope.stateDir))
      return skip("Protected location");
    if (stat.isDirectory()) {
      if (relative) entries.push({ relative, kind: "directory", size: 0, mtime: 0 });
      const seen = new Set<string>();
      for (const name of (await Fs.readdir(real)).sort()) {
        const key = name.normalize("NFC").toLowerCase();
        if (seen.has(key)) fail("Two source names collide on the destination.");
        seen.add(key);
        await visit(Path.join(real, name), relative ? relative + "/" + name : name);
      }
    } else if (!stat.isFile() || stat.nlink !== 1) return skip("Special file or hard link");
    else {
      const pin = await pinResolved(real);
      if (pin.secret) return skip("Secret");
      entries.push({ relative, kind: "file", size: pin.size, mtime: pin.mtimeMs, pin });
    }
  }
  await visit(root, directory ? "" : Path.basename(root));
  return { root, directory, entries };
}

// Hash and inspect the entire stream before disclosing a byte. Also inspect
// markers split at chunk boundaries. Recheck the descriptor after the last read.
export async function checkedHash(pin: PinnedFile) {
  if (pin.secret) fail("Secret files require individual approval.");
  const hash = Crypto.createHash("sha256");
  let tail = "";
  for (let i = 0; i * CHUNK_BYTES < pin.size; i++) {
    const block = await readPinned(pin, i);
    if (block.length !== Math.min(CHUNK_BYTES, pin.size - i * CHUNK_BYTES))
      fail("Source changed during transfer.");
    const window = tail + block.toString("latin1");
    if (
      /"(?:client_secret|private_key)"\s*(?::|$)|-----BEGIN [A-Z0-9 ]*(?:PRIVATE KEY-{1,5})?$/u.test(
        window,
      ) ||
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/u.test(window)
    )
      fail("Credential content was refused.");
    tail = window.slice(-256);
    hash.update(block);
  }
  await verifyPin(pin);
  return hash.digest("hex");
}
async function verifyPin(pin: PinnedFile) {
  const now = await pinResolved(pin.real);
  if (
    now.dev !== pin.dev ||
    now.ino !== pin.ino ||
    now.size !== pin.size ||
    now.mtimeMs !== pin.mtimeMs ||
    now.secret
  )
    fail("Source changed during transfer.");
}

const noFollow = constants.O_NOFOLLOW ?? 0;
const active = new Set<string>();
export class ResumableIncoming {
  private readonly waiting = new Set<number>();
  private closed = false;
  private serial = Promise.resolve();
  readonly final: string;
  readonly size: number;
  next: number;
  private readonly partial: string;
  private readonly sidecar: string;
  private readonly handle: Fs.FileHandle;
  private readonly identity: string;
  private readonly parent: { dev: number; ino: number };
  private constructor(
    final: string,
    partial: string,
    sidecar: string,
    handle: Fs.FileHandle,
    identity: string,
    size: number,
    next: number,
    parent: { dev: number; ino: number },
  ) {
    this.final = final;
    this.partial = partial;
    this.sidecar = sidecar;
    this.handle = handle;
    this.identity = identity;
    this.size = size;
    this.next = next;
    this.parent = parent;
  }

  static async open(final: string, key: string, size: number, mtime: number, digest: string) {
    if (
      !Number.isSafeInteger(size) ||
      size < 0 ||
      !Number.isFinite(mtime) ||
      !/^[a-f0-9]{64}$/u.test(digest)
    )
      fail("Invalid transfer metadata.");
    if (active.has(final)) fail("This file already has an active transfer.");
    active.add(final);
    let handle: Fs.FileHandle | undefined;
    try {
      const dir = Path.dirname(final);
      if ((await Fs.realpath(dir)) !== dir || (await exists(final)))
        fail("Destination changed or already exists.");
      const parent = await Fs.stat(dir);
      const partial = Path.join(dir, "." + hashText(key + "\0" + final) + ".swcpart");
      const sidecar = partial + ".json";
      const identity = hashText(JSON.stringify([key, final, size, mtime, digest]));
      const previous = await exists(partial);
      let next = 0;
      if (previous) {
        const meta = await exists(sidecar);
        if (
          !previous.isFile() ||
          previous.nlink !== 1 ||
          !meta?.isFile() ||
          meta.nlink !== 1 ||
          meta.size > 4096
        )
          fail("An unknown file occupies the staging path.");
        const record = JSON.parse(await Fs.readFile(sidecar, "utf8"));
        if (
          // A remount may change st_dev. Check the current handle against the
          // current directory entry below and verify the full digest before publish.
          record.ino !== previous.ino ||
          record.key !== hashText(key + "\0" + final)
        )
          fail("The staging file changed.");
        if (
          record.identity === identity &&
          Number.isSafeInteger(record.next) &&
          record.next >= 0 &&
          record.next <= Math.ceil(size / CHUNK_BYTES) &&
          previous.size >= Math.min(size, record.next * CHUNK_BYTES)
        )
          next = record.next;
      } else if (await exists(sidecar)) fail("An unknown file occupies the progress path.");
      await assertRoomFor(dir, Math.max(0, size - next * CHUNK_BYTES), "Destination");
      handle = await Fs.open(
        partial,
        constants.O_RDWR | noFollow | (previous ? 0 : constants.O_CREAT | constants.O_EXCL),
        0o600,
      );
      const stat = await handle.stat();
      if (
        stat.nlink !== 1 ||
        !stat.isFile() ||
        (previous && (stat.ino !== previous.ino || stat.dev !== previous.dev))
      )
        fail("Staging file changed while opening.");
      await handle.truncate(Math.min(size, next * CHUNK_BYTES));
      const incoming = new ResumableIncoming(
        final,
        partial,
        sidecar,
        handle,
        identity,
        size,
        next,
        parent,
      );
      await incoming.checkpoint();
      return incoming;
    } catch (error) {
      await handle?.close();
      active.delete(final);
      throw error;
    }
  }
  private async check() {
    const parent = await Fs.stat(Path.dirname(this.final));
    const stat = await this.handle.stat();
    const named = await Fs.lstat(this.partial);
    if (
      (await Fs.realpath(this.partial)) !== this.partial ||
      parent.dev !== this.parent.dev ||
      parent.ino !== this.parent.ino ||
      stat.nlink !== 1 ||
      named.dev !== stat.dev ||
      named.ino !== stat.ino
    )
      fail("The destination changed during transfer.");
    return stat;
  }
  private async checkpoint() {
    const stat = await this.check();
    await this.handle.sync();
    const tmp = this.sidecar + "." + Crypto.randomUUID();
    const key = Path.basename(this.partial).slice(1, -".swcpart".length);
    await Fs.writeFile(
      tmp,
      JSON.stringify({
        key,
        identity: this.identity,
        dev: stat.dev,
        ino: stat.ino,
        next: this.next,
      }),
      { flag: "wx", mode: 0o600 },
    );
    await Fs.rename(tmp, this.sidecar);
  }
  write(index: number, bytes: Uint8Array) {
    if (this.closed) fail("Transfer closed.");
    const task = this.serial.then(async () => {
      const offset = index * CHUNK_BYTES;
      if (
        !Number.isSafeInteger(index) ||
        index < 0 ||
        offset >= this.size ||
        bytes.length !== Math.min(CHUNK_BYTES, this.size - offset)
      )
        fail("Invalid transfer piece.");
      if (index < this.next || this.waiting.has(index)) return;
      await this.check();
      let used = 0;
      while (used < bytes.length) {
        const { bytesWritten } = await this.handle.write(
          bytes,
          used,
          bytes.length - used,
          offset + used,
        );
        if (!bytesWritten) fail("Short write.");
        used += bytesWritten;
      }
      this.waiting.add(index);
      const before = this.next;
      while (this.waiting.delete(this.next)) this.next++;
      if (Math.floor(before / 32) !== Math.floor(this.next / 32)) await this.checkpoint();
    });
    this.serial = task.catch(() => {});
    return task;
  }
  async close(abandon = false) {
    if (this.closed) return;
    this.closed = true;
    try {
      await this.serial;
      if (abandon) {
        await this.check();
        await Fs.unlink(this.partial);
        await Fs.unlink(this.sidecar);
      } else await this.checkpoint();
    } finally {
      await this.handle.close();
      active.delete(this.final);
    }
  }
  async finish(expected: string) {
    if (this.closed) fail("Transfer closed.");
    this.closed = true;
    try {
      await this.serial;
      await this.checkpoint();
      if (this.next !== Math.ceil(this.size / CHUNK_BYTES)) fail("Transfer incomplete.");
      const pin = await pinResolved(this.partial);
      if (pin.size !== this.size || (await checkedHash(pin)) !== expected)
        fail("The received SHA-256 differs from the source.");
      await this.check();
      try {
        await Fs.link(this.partial, this.final);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "EEXIST") fail("A competing destination exists. Nothing was overwritten.");
        if (["EPERM", "ENOTSUP", "EOPNOTSUPP", "ENOSYS"].includes(code ?? ""))
          fail(
            "This volume does not allow hard links. Choose a destination that supports atomic file publication.",
          );
        throw error;
      }
      await Fs.unlink(this.partial);
      await Fs.unlink(this.sidecar);
    } catch (error) {
      // Remove only our still-pinned staging file, never a competing destination.
      await this.check();
      await Fs.unlink(this.partial);
      await Fs.unlink(this.sidecar);
      throw error;
    } finally {
      await this.handle.close();
      active.delete(this.final);
    }
  }
}

export type SmallItem = {
  entry: Entry;
  offset: number;
  digest?: string;
  data?: string;
  verified?: boolean;
  error?: string;
};
export type BulkRequest = {
  batch?: SmallItem[];
  action:
    | "hashSmall"
    | "checkSmall"
    | "readSmall"
    | "writeSmall"
    | "probe"
    | "scan"
    | "list"
    | "destination"
    | "hash"
    | "receive"
    | "read"
    | "write"
    | "finish"
    | "discard"
    | "close"
    | "status";
  id: string;
  path?: string;
  folder?: boolean;
  name?: string;
  offset?: number;
  entry?: Entry;
  digest?: string;
  index?: number;
  data?: string;
  abandon?: boolean;
  ticket?: string;
  operation?: string;
};
export type BulkAnswer = {
  expired?: boolean;
  batch?: SmallItem[];
  bulk?: boolean;
  ticket?: string;
  entries?: Entry[];
  directory?: boolean;
  count?: number;
  name?: string;
  path?: string;
  digest?: string;
  next?: number;
  data?: string;
  verified?: boolean;
};
type Session = {
  owner: string;
  touched: number;
  roots: string;
  source?: Awaited<ReturnType<typeof walkFolder>>;
  base?: string;
  directory?: boolean;
  inbox?: string;
  pin?: PinnedFile | undefined;
  incoming?: ResumableIncoming | undefined;
  digest?: string;
  pending?: {
    settled?: Promise<void>;
    operation: string | undefined;
    action: BulkRequest["action"];
    ticket: string;
    answer?: BulkAnswer;
    error?: string;
  };
};
function validateEntry(entry: Entry | undefined) {
  if (
    !entry ||
    !["file", "directory"].includes(entry.kind) ||
    !Number.isSafeInteger(entry.size) ||
    entry.size < 0 ||
    !Number.isFinite(entry.mtime)
  )
    fail("Invalid transfer entry.");
  checkRelative(entry.relative);
  if (secretName(entry.relative)) fail("Secret files require their own approval.");
  return entry;
}
export class BulkOffers {
  private sessions = new Map<string, Session>();
  async call(scope: BulkScope, request: BulkRequest): Promise<BulkAnswer> {
    const { id, action } = request;
    if (!/^[a-f0-9]{64}$/u.test(id)) fail("Invalid job id.");
    if (action === "probe") {
      if (!request.path || !Path.isAbsolute(expandHome(request.path))) return { bulk: false };
      const real = await Fs.realpath(expandHome(request.path)).catch(() => null);
      if (
        !real ||
        !scope.roots.some((root) => isWithin(root, real)) ||
        (await isCredentialLocation(real, scope.baseDir, scope.stateDir))
      )
        return { bulk: false };
      const stat = await Fs.stat(real);
      return { bulk: stat.isDirectory() || stat.size > 64 * 1024 * 1024 };
    }
    const key = scope.owner + "\0" + id;
    const roots = hashText(JSON.stringify([scope.canChoose, [...scope.roots].sort()]));
    for (const [k, v] of this.sessions) {
      if (
        performance.now() - v.touched > 3600000 &&
        (!v.pending || v.pending.answer || v.pending.error)
      ) {
        this.sessions.delete(k);
        await v.incoming?.close();
      }
    }
    let session = this.sessions.get(key);
    // A retry after a lost response must return the same ticket, even after completion.
    if (
      session?.roots === roots &&
      request.operation &&
      session.pending?.operation === request.operation &&
      session.pending.action === action
    )
      return { ticket: session.pending.ticket };
    if (action === "scan" || action === "destination") {
      if (session?.pending && !session.pending.answer && !session.pending.error)
        return { expired: true };
      if (session?.incoming) await session.incoming.close();
      if (!session && this.sessions.size >= 64) fail("Too many transfers.");
      session = { owner: scope.owner, roots, touched: performance.now() };
      this.sessions.set(key, session);
    }
    if (!session || session.roots !== roots) return { expired: true };
    const job = session;
    job.touched = performance.now();
    if (action === "status") {
      const p = job.pending;
      if (!p || p.ticket !== request.ticket) fail("Unknown progress request.");
      if (p.error) fail(p.error);
      return p.answer ?? { ticket: p.ticket };
    }
    // A receive may still be opening its file when the caller disconnects.
    if (action === "close") await job.pending?.settled;
    if (job.pending && !job.pending.answer && !job.pending.error) fail("Transfer is busy.");
    if (["scan", "hash", "finish", "receive"].includes(action)) {
      const pending: NonNullable<Session["pending"]> = {
        action,
        operation: request.operation,
        ticket: Crypto.randomUUID(),
      };
      job.pending = pending;
      pending.settled = this.execute(scope, job, request).then(
        (answer) => {
          pending.answer = answer;
        },
        (error) => {
          pending.error =
            error instanceof FileTransferRefusal ? error.message : "Transfer I/O failed.";
        },
      );
      return { ticket: pending.ticket };
    }
    const result = await this.execute(scope, job, request);
    if (action === "close" && this.sessions.get(key) === job) this.sessions.delete(key);
    return result;
  }
  private async execute(scope: BulkScope, job: Session, r: BulkRequest): Promise<BulkAnswer> {
    switch (r.action) {
      case "hashSmall":
      case "checkSmall":
      case "readSmall":
      case "writeSmall": {
        if (!Array.isArray(r.batch) || r.batch.length > 64) fail("Invalid small file batch.");
        let bytes = 0;
        const batch: SmallItem[] = [];
        for (const item of r.batch) {
          const entry = validateEntry(item.entry);
          bytes += entry.size;
          if (entry.kind !== "file" || entry.size >= 256 * 1024 || bytes > CHUNK_BYTES)
            fail("Invalid batch size.");
          const result: SmallItem = { entry, offset: item.offset };
          batch.push(result);
          try {
            if (r.action === "hashSmall" || r.action === "readSmall") {
              const pin = job.source?.entries[item.offset]?.pin;
              if (
                !pin ||
                pin.size !== entry.size ||
                job.source?.entries[item.offset]?.relative !== entry.relative
              )
                fail("Source entry changed.");
              await allowed(scope, pin.real);
              if (r.action === "hashSmall") result.digest = await checkedHash(pin);
              else {
                if (!item.digest || (await checkedHash(pin)) !== item.digest)
                  fail("Source changed during transfer.");
                const data = await readPinned(pin, 0);
                if (Crypto.createHash("sha256").update(data).digest("hex") !== item.digest)
                  fail("Source changed during transfer.");
                result.data = data.toString("base64");
              }
            } else {
              if (!job.base || !job.directory || !item.digest) fail("Missing batch destination.");
              const path = Path.join(job.base, ...entry.relative.split("/"));
              const permitted = job.inbox ? { ...scope, roots: [job.inbox] } : scope;
              if (secretName(path.split(Path.sep).join("/"))) fail("Protected destination name.");
              const prepared = await prepareEntry(permitted, path, false, entry.size, item.digest);
              result.verified = prepared.verified;
              if (!prepared.verified && r.action === "writeSmall") {
                if (typeof item.data !== "string" || item.data.length > 350000)
                  fail("Missing batch data.");
                const data = Buffer.from(item.data, "base64");
                if (
                  data.length !== entry.size ||
                  Crypto.createHash("sha256").update(data).digest("hex") !== item.digest
                )
                  fail("Invalid batch digest.");
                const incoming = await ResumableIncoming.open(
                  prepared.final,
                  scope.owner + ":" + r.id,
                  entry.size,
                  entry.mtime,
                  item.digest,
                );
                try {
                  if (data.length) await incoming.write(0, data);
                  await incoming.finish(item.digest);
                  result.verified = true;
                } finally {
                  await incoming.close(true);
                }
              }
            }
          } catch (error) {
            result.error =
              error instanceof FileTransferRefusal ? error.message : "File I/O failed.";
          }
        }
        return { batch };
      }
      case "scan": {
        if (!r.path) fail("Missing source.");
        job.source = await walkFolder(scope, r.path);
        return {
          directory: job.source.directory,
          count: job.source.entries.length,
          name: Path.basename(job.source.root),
        };
      }
      case "list": {
        if (!job.source || !Number.isSafeInteger(r.offset) || r.offset! < 0)
          fail("Invalid source page.");
        return {
          entries: job.source.entries
            .slice(r.offset!, r.offset! + 128)
            .map(({ pin: _, ...entry }) => entry),
        };
      }
      case "hash": {
        const entry = validateEntry(r.entry);
        const source = job.source?.entries[r.offset!];
        job.pin = undefined;
        if (!source?.pin || source.relative !== entry.relative) fail("Missing source file.");
        await allowed(scope, source.pin.real);
        const digest = await checkedHash(source.pin);
        job.pin = source.pin;
        return { digest };
      }
      case "read": {
        if (
          !job.pin ||
          !Number.isSafeInteger(r.index) ||
          r.index! < 0 ||
          r.index! * CHUNK_BYTES >= job.pin.size
        )
          fail("Invalid read.");
        await allowed(scope, job.pin.real);
        const data = await readPinned(job.pin, r.index!);
        await verifyPin(job.pin);
        return { data: data.toString("base64") };
      }
      case "destination": {
        if (r.path !== undefined && !scope.canChoose)
          fail("A chosen destination requires full access.");
        if (!r.name) fail("Missing destination name.");
        checkRelative(r.name);
        if (secretName(r.name)) fail("Protected destination name.");
        let expanded: string;
        if (r.path !== undefined) {
          expanded = expandHome(r.path);
          if (!Path.isAbsolute(expanded)) fail("Choose an absolute destination.");
          checkRelative(Path.basename(expanded));
          const destination = Path.resolve(expanded).split(Path.sep).join("/");
          if (secretName(destination) || (r.folder && secretName(destination + "/_")))
            fail("Protected destination name.");
        } else {
          await Fs.mkdir(scope.stateDir, { recursive: true, mode: 0o700 });
          const state = await Fs.realpath(scope.stateDir);
          const inbox = Path.join(inboxFolder(state), r.id);
          await Fs.mkdir(inboxFolder(state), { recursive: true, mode: 0o700 });
          if ((await Fs.realpath(inboxFolder(state))) !== inboxFolder(state))
            fail("Inbox crosses a link.");
          await Fs.mkdir(inbox, { recursive: true, mode: 0o700 });
          if ((await Fs.realpath(inbox)) !== inbox) fail("Inbox crosses a link.");
          job.inbox = inbox;
          expanded = Path.join(inbox, r.name);
        }
        const permitted = job.inbox ? { ...scope, roots: [job.inbox] } : scope;
        const folder = r.folder ? expanded : Path.dirname(expanded);
        const { final } = await prepareEntry(permitted, folder, true, 0, undefined);
        job.directory = !!r.folder;
        job.base = r.folder ? final : Path.join(final, Path.basename(expanded));
        checkRelative(Path.basename(job.base));
        if (secretName(Path.basename(job.base))) fail("Protected destination name.");
        return { path: job.base };
      }
      case "receive": {
        if (!job.base) fail("Missing destination.");
        const entry = validateEntry(r.entry);
        const path = job.directory ? Path.join(job.base, ...entry.relative.split("/")) : job.base;
        if (!job.directory && entry.kind !== "file") fail("Expected one file.");
        const permitted = job.inbox ? { ...scope, roots: [job.inbox] } : scope;
        if (secretName(path.split(Path.sep).join("/"))) fail("Protected destination name.");
        const result = await prepareEntry(
          permitted,
          path,
          entry.kind === "directory",
          entry.size,
          r.digest,
        );
        if (result.verified) return { verified: true };
        if (!r.digest || job.incoming) fail("Missing hash or unfinished file.");
        job.digest = r.digest;
        job.incoming = await ResumableIncoming.open(
          result.final,
          scope.owner + ":" + r.id,
          entry.size,
          entry.mtime,
          r.digest,
        );
        return { next: job.incoming.next };
      }
      case "write": {
        if (
          !job.incoming ||
          !r.digest ||
          r.digest !== job.digest ||
          typeof r.data !== "string" ||
          r.data.length > Math.ceil(CHUNK_BYTES / 3) * 4
        )
          fail("Invalid file piece.");
        await job.incoming.write(r.index!, Buffer.from(r.data, "base64"));
        return { next: job.incoming.next };
      }
      case "finish": {
        if (!job.incoming || !job.digest) fail("No open file.");
        try {
          await job.incoming.finish(job.digest);
        } finally {
          job.incoming = undefined;
        }
        return { verified: true };
      }
      case "discard": {
        try {
          await job.incoming?.close(true);
        } finally {
          job.incoming = undefined;
        }
        return {};
      }
      case "close": {
        await job.incoming?.close(r.abandon);
        return {};
      }
      default:
        return fail("Unknown transfer operation.");
    }
  }
}
