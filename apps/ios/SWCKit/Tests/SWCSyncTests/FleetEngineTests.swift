import Foundation
import Synchronization
import Testing
import SWCTransport
import SWCWire
@testable import SWCSync

/// Turns a fake machine off and on: its HTTP refuses connections and its
/// sockets close, as when the Mac sleeps or leaves the network.
final class PowerSwitch: Sendable {
  private let on = Mutex(true)
  var isOn: Bool { on.withLock { $0 } }
  func set(_ value: Bool) { on.withLock { $0 = value } }
}

final class SwitchedConnector: WebSocketConnector {
  let inner: FakeConnector
  let power: PowerSwitch

  init(_ inner: FakeConnector, power: PowerSwitch) {
    self.inner = inner
    self.power = power
  }

  func connect(to url: URL) async throws -> any WebSocketConnection {
    guard power.isOn else { throw URLError(.cannotConnectToHost) }
    return try await inner.connect(to: url)
  }

  /// Drops every open socket.
  func cut() {
    for connection in inner.connections.values { connection.close() }
  }
}

@MainActor
@Suite struct FleetEngineTests {
  let env = FakeMachine.environmentId
  nonisolated static let minis = "env-2"

  struct Harness {
    let engine: LiveEngine
    let model: AppModel
    let machine: FakeMachine
    let http: FakeHTTP
    let registry: MachineRegistry
    let credentials: InMemoryCredentialStore
    let connector: SwitchedConnector
    let power: PowerSwitch
    let cache: FleetCache
  }

  /// The hub roster: M4 plus a Mac mini the phone has never paired with.
  nonisolated static func roster(mint: [String]) -> String {
    let pairing = mint.contains(minis) ? #","pairing":{"code":"code-minis","expiresAt":"2099-01-01T00:00:00.000Z"}"# : ""
    return #"{"hub":{"environmentId":"env-1","label":"M4"},"machines":[{"environmentId":"env-2","label":"Sam's Mac mini","routes":[{"kind":"lan","httpBaseUrl":"http://192.168.1.30:8319"}]\#(pairing)}]}"#
  }

  nonisolated static func mint(_ request: URLRequest) -> [String] {
    guard let body = request.httpBody, let json = try? JSONDecoder().decode([String: [String]].self, from: body) else { return [] }
    return json["mint"] ?? []
  }

  func harness(cache prepare: (FleetCache) async throws -> Void = { _ in }, startOn: Bool = true, config: String = FakeMachine.config) async throws -> Harness {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent("swcfleet-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let registry = MachineRegistry(fileURL: directory.appendingPathComponent("machines.json"))
    try await registry.upsert(MachineRecord(environmentId: env, label: "M4", routes: [try #require(MachineRoute(httpBase: "http://192.168.1.20:8319"))]))
    let credentials = InMemoryCredentialStore([CredentialKey(environmentId: env, issuer: "http://192.168.1.20:8319"): MachineCredential(token: "tok", expiresAt: Date().addingTimeInterval(30 * 86_400), permissions: ["orchestration:read", "orchestration:operate"])])
    let cache = FleetCache(directory: directory.appendingPathComponent("Fleet"))
    try await prepare(cache)
    let machine = FakeMachine(config: config)
    let power = PowerSwitch()
    power.set(startOn)
    let hub = machine.http()
    let http = FakeHTTP { request in
      guard power.isOn else { throw URLError(.cannotConnectToHost) }
      let host = request.url?.host ?? ""
      switch (host, request.url?.path ?? "") {
      case ("192.168.1.30", "/.well-known/studio/environment"):
        return (200, #"{"environmentId":"env-2","label":"Sam's Mac mini","platform":{"os":"darwin","arch":"arm64"},"serverVersion":"1.0.50","orchestrationProtocolVersion":2,"capabilities":{}}"#)
      case ("192.168.1.30", "/oauth/token"):
        return (200, #"{"access_token":"tok-minis","token_type":"Bearer","expires_in":2592000,"scope":"orchestration:read orchestration:operate"}"#)
      case ("192.168.1.30", _):
        return (404, "")
      case (_, "/.well-known/studio/environment"):
        // As a real machine, the descriptor and config agree on the name.
        return (200, FakeMachine.descriptor().replacingOccurrences(of: "Wire Probe", with: "M4"))
      case (_, "/api/studio/fleet/phone"):
        return (200, Self.roster(mint: Self.mint(request)))
      default:
        let (data, response) = try await hub.send(request)
        return (response.statusCode, String(decoding: data, as: UTF8.self))
      }
    }
    let connector = SwitchedConnector(FakeConnector(machine), power: power)
    let engine = LiveEngine(
      registry: registry,
      credentials: credentials,
      http: MachineHTTP(transport: http),
      connector: connector,
      options: LiveEngine.Options(
        publishInterval: .milliseconds(5),
        socketWait: .seconds(3),
        retryDelay: .milliseconds(10),
        connection: MachineConnection.Configuration(probeStagger: .milliseconds(5), stableConnection: .zero),
        monitorsNetwork: false,
        resubscribeDelay: .milliseconds(5),
        resubscribeMaximum: .milliseconds(20)
      ),
      fleetCache: cache
    )
    let model = AppModel(engine: engine)
    return Harness(engine: engine, model: model, machine: machine, http: http, registry: registry, credentials: credentials, connector: connector, power: power, cache: cache)
  }

  func rows(_ h: Harness) -> [ThreadSummary] { h.model.recentThreads.filter { $0.ref.environmentId == env } }

  // MARK: Fleet linking

  @Test func linksTheRestOfTheFleetThroughOneMachine() async throws {
    let h = try await harness()
    #expect(await until { h.model.machines.first?.status == .connected })
    #expect(await until { h.http.requests(path: "/oauth/token").count == 1 })
    let fleet = h.http.requests(path: "/api/studio/fleet/phone")
    #expect(fleet.map(Self.mint) == [[], [Self.minis]])
    #expect(fleet.allSatisfy { $0.url?.host == "192.168.1.20" && $0.value(forHTTPHeaderField: "Authorization") == "Bearer tok" })
    #expect(await until { h.model.machines.count == 2 })
    let minis = try #require(await h.registry.machine(Self.minis))
    #expect(minis.routes.contains { $0.address == "http://192.168.1.30:8319" })
    #expect(try h.credentials.credential(for: try #require(minis.routes.first), of: Self.minis)?.token == "tok-minis")
  }

  @Test func theMachineServingTheRosterIsHomeAndListsTheProjects() async throws {
    let h = try await harness()
    #expect(await until { h.model.machines.count == 2 })
    #expect(await untilAsync { await h.cache.home() == [env] })
    // The linked machine's own projects stay out of the list, as on the desktop.
    #expect(await until { !h.model.projects.isEmpty })
    #expect(h.model.projects.allSatisfy { $0.ref.environmentId == env })
    #expect(h.model.machines.contains { $0.id == Self.minis })

    h.engine.removeMachine(id: Self.minis)
    #expect(await untilAsync { await h.cache.home() == [env] })
  }

  @Test func anInstallFromBeforeHomeMachinesStartsFromTheMachinePairedByHand() async throws {
    // Offline from the start, so no roster names a hub: the saved pairing does.
    let h = try await harness(startOn: false)
    #expect(await untilAsync { await h.cache.savedHome() == [env] })
  }

  @Test func onlyAHomeHubsRosterAddsHomeMachines() throws {
    func roster(hub: String, machines: String = "") throws -> PhoneRoster {
      try JSONDecoder().decode(PhoneRoster.self, from: Data(#"{"hub":{"environmentId":"\#(hub)","label":"x"},"machines":[\#(machines)]}"#.utf8))
    }
    // A worker answers a roster naming itself as hub; it never becomes home.
    #expect(LiveEngine.homeFromRoster(try roster(hub: "m1"), home: ["m4"]).isEmpty)
    #expect(LiveEngine.homeFromRoster(try roster(hub: "m1"), home: []) == ["m1"])
    // The desktop pairs a hub's Tailscale machines by itself and lists them.
    let machines = #"{"environmentId":"m3","label":"M3","routes":[{"kind":"fleet","httpBaseUrl":"https://m3.tail1.ts.net"}]},{"environmentId":"m1","label":"M1","routes":[{"kind":"lan","httpBaseUrl":"http://192.168.1.30:8319"}]},{"environmentId":"m2","label":"M2","routes":[{"kind":"fleet","httpBaseUrl":"https://m2.tail1.ts.net"}],"problem":"unreachable"}"#
    #expect(LiveEngine.homeFromRoster(try roster(hub: "m4", machines: machines), home: ["m4"]) == ["m4", "m3"])
  }

  @Test func firstPairedByHandSkipsLearnedAndConnectOnlyMachines() throws {
    let learned = try #require(MachineRoute(httpBase: "http://192.168.1.40:8319", learned: true))
    let paired = try #require(MachineRoute(httpBase: "http://192.168.1.20:8319"))
    let records = [
      MachineRecord(environmentId: "learned", label: "L", routes: [learned]),
      MachineRecord(environmentId: "connect", label: "C", routes: []),
      MachineRecord(environmentId: "m4", label: "M4", routes: [paired]),
    ]
    #expect(LiveEngine.firstPairedByHand(records) == "m4")
    #expect(LiveEngine.firstPairedByHand(Array(records.prefix(2))) == nil)
  }

  @Test func machinesGoByTheNicknamesInTheirSettings() async throws {
    let nicknames = #""machineNicknames":{"env-1":{"name":"Office","updatedAt":"2026-10-20T21:00:00.000Z"},"env-2":{"name":"Minis","updatedAt":"2026-10-20T21:00:00.000Z"}},"#
    let h = try await harness(config: FakeMachine.config.replacingOccurrences(of: #""settings":{"#, with: #""settings":{\#(nicknames)"#))
    #expect(await until { Set(h.model.machines.map(\.displayName)) == ["Office", "Minis"] })
    #expect(h.model.machines.first { $0.id == env }?.label == "M4")
    #expect(await until { !rows(h).isEmpty && rows(h).allSatisfy { $0.placement.owner == "Office" } })
  }

  @Test func neverRelinksAMachineThePersonRemoved() async throws {
    let h = try await harness(cache: { await $0.dismiss(Self.minis) })
    #expect(await until { h.http.requests(path: "/api/studio/fleet/phone").count == 1 })
    try await Task.sleep(for: .milliseconds(100))
    #expect(h.http.requests(path: "/api/studio/fleet/phone").map(Self.mint) == [[]])
    #expect(h.http.requests(path: "/oauth/token").isEmpty)
    #expect(await h.registry.machine(Self.minis) == nil)
    // Its roster name is still known for threads that run there.
    #expect(await h.cache.labels()[Self.minis] == "Sam's Mac mini")
  }

  // MARK: A machine going away and coming back

  @Test func unreachableMachineKeepsItsSavedThreadsAsUnknown() async throws {
    let seen = Date(timeIntervalSince1970: 1_792_510_000)
    let h = try await harness(cache: { cache in
      await cache.saveSnapshot(try TestData.shell(), for: FakeMachine.environmentId)
      await cache.setLastSeen(seen, for: FakeMachine.environmentId)
    }, startOn: false)
    // Unknown once the first attempt fails; until then the machine is connecting.
    #expect(await until { rows(h).count == 1 && rows(h).first?.isUnknown == true })
    let row = try #require(rows(h).first)
    #expect(row.isUnknown)
    #expect(row.placement.unknown?.lastSeenAt == seen)
    #expect(row.placement.label == "M4")
    #expect(h.model.projects.first?.workingCount == 0)

    // Back: the live list replaces the saved one, with no second row.
    h.power.set(true)
    h.engine.reconnect(machineId: env)
    #expect(await until { h.model.machines.first?.status == .connected && rows(h).first?.isUnknown == false })
    #expect(rows(h).map(\.ref.threadId) == ["thr_1"])
    #expect(h.model.projects.count == 1)
  }

  @Test func coldStartKeepsTheSavedAideSettingUntilTheMachineAnswers() async throws {
    let h = try await harness(cache: { cache in
      await cache.saveSnapshot(try TestData.shell(), for: FakeMachine.environmentId)
      await cache.setAideEnabled(true, for: FakeMachine.environmentId)
    }, startOn: false)
    // Offline with no live settings: Percy stays as it was, and setup waits instead of refusing.
    #expect(await until { rows(h).count == 1 })
    #expect(h.model.aideEnabled)
    await #expect(throws: SyncError.noMachineConnected) { try await h.engine.setupAide() }

    // The machine answers with Percy off: the live setting wins and is saved.
    h.power.set(true)
    h.engine.reconnect(machineId: env)
    #expect(await until { h.model.machines.first?.status == .connected && !h.model.aideEnabled })
    #expect(await untilAsync { await h.cache.cached(env).aideEnabled == false })
  }

  @Test func coldStartKeepsTheSavedMachineNameAndColor() async throws {
    let office = MachineNicknameEntry(name: "Office", updatedAt: "2026-10-20T10:00:00.000Z", color: .rose)
    let h = try await harness(cache: { cache in
      await cache.saveSnapshot(try TestData.shell(), for: FakeMachine.environmentId)
      await cache.setNicknames([FakeMachine.environmentId: office], for: FakeMachine.environmentId)
    }, startOn: false)
    #expect(await until { rows(h).count == 1 && h.model.machineColors[env] == .rose })
    #expect(rows(h).first?.placement.label == "Office")
    #expect(h.model.machines.first?.displayName == "Office")
    #expect(h.model.machines.first?.color == .rose)

    // The machine answers with no name of its own choosing: the live settings win and are saved.
    h.power.set(true)
    h.engine.reconnect(machineId: env)
    #expect(await until { h.model.machines.first?.status == .connected && h.model.machines.first?.displayName == "M4" })
    #expect(await untilAsync { await h.cache.cached(env).nicknames == [:] })
    await h.cache.dismiss(env)
    #expect(await h.cache.cached(env).nicknames == nil)
  }

  @Test func machineNamesKeepTheNewestInAnyDeliveryOrder() async throws {
    func settings(_ name: String, _ color: MachineColor, _ hour: Int) throws -> ServerSettings {
      try WireCoding.decoder.decode(ServerSettings.self, from: Data(#"{"machineNicknames":{"env-1":{"name":"\#(name)","color":"\#(color.rawValue)","updatedAt":"2026-10-20T\#(hour):00:00.000Z"}}}"#.utf8))
    }
    let old = try settings("Old Office", .rose, 10), new = try settings("New Office", .teal, 11)
    let h = try await harness()
    try #require(await until { h.model.machines.first?.status == .connected })
    let entry = try #require(h.engine.machines[env])
    // A late reply older than the stream, and a stale stream snapshot before a newer reply.
    for order in [[new, old], [old, new]] {
      entry.settingsAreLive = false
      for value in order { h.engine.settingsChanged(entry, value) }
      #expect(entry.settings?.machineNicknames[env]?.name == "New Office")
      #expect(await until { h.model.machines.first?.displayName == "New Office" && h.model.machineColors[env] == .teal })
      #expect(await untilAsync { await h.cache.cached(env).nicknames?[env]?.color == .teal })
    }
    // A rename without a color never lifts the color to its stamp, where it
    // would beat a newer choice another machine holds.
    entry.settingsAreLive = false
    h.engine.settingsChanged(entry, old)
    var plain = old
    plain.machineNicknames[env] = MachineNicknameEntry(name: "Renamed", updatedAt: "2026-10-20T12:00:00.000Z")
    h.engine.settingsChanged(entry, plain)
    #expect(entry.settings?.machineNicknames[env]?.colorUpdatedAt == "2026-10-20T11:00:00.000Z")
    let fleet = MachineNickname.mergeEntries([try #require(entry.settings).machineNicknames, new.machineNicknames])[env]
    #expect(fleet?.name == "Renamed")
    #expect(fleet?.color == .teal)
    // The next socket's first answer replaces what this one left.
    entry.settingsAreLive = false
    h.engine.settingsChanged(entry, old)
    #expect(entry.settings?.machineNicknames[env]?.name == "Old Office")
  }

  @Test func aReconnectOrColdStartKeepsTheColorAColorlessRenameLeft() async throws {
    let h = try await harness()
    try #require(await until { h.model.machines.first?.status == .connected })
    let entry = try #require(h.engine.machines[env])
    try #require(await until { entry.settings != nil })
    func settings(_ nickname: MachineNicknameEntry?) throws -> ServerSettings {
      var settings = try #require(entry.settings)
      settings.machineNicknames = nickname.map { [env: $0] } ?? [:]
      return settings
    }
    let teal = try settings(MachineNicknameEntry(name: "Office", updatedAt: "2026-10-20T11:00:00.000Z", color: .teal))
    let plain = try settings(MachineNicknameEntry(name: "New Office", updatedAt: "2026-10-20T12:00:00.000Z"))
    // What another machine still says.
    let rose = [env: MachineNicknameEntry(name: "Office", updatedAt: "2026-10-20T10:00:00.000Z", color: .rose)]
    func expectTeal() async {
      let fleet = MachineNickname.mergeEntries([entry.settings?.machineNicknames ?? [:], rose])[env]
      #expect(fleet?.name == "New Office")
      #expect(fleet?.color == .teal)
      #expect(await untilAsync { await h.cache.cached(env).nicknames?[env] == entry.settings?.machineNicknames[env] })
    }
    entry.settingsAreLive = false
    for value in [teal, plain] { h.engine.settingsChanged(entry, value) }
    await expectTeal()
    // Two reconnects in a row, each starting from the colorless entry.
    for _ in 0..<2 {
      entry.settingsAreLive = false
      h.engine.settingsChanged(entry, plain)
      await expectTeal()
    }
    // A cold start has only what the phone saved.
    entry.cachedNicknames = await h.cache.cached(env).nicknames
    entry.settings = nil
    entry.settingsAreLive = false
    h.engine.settingsChanged(entry, plain)
    await expectTeal()
    // A stale copy with an older color and the rename answer in either order,
    // after a reconnect and after a cold start.
    let stale = try settings(rose[env])
    for cold in [false, true] {
      for order in [[stale, plain], [plain, stale]] {
        if cold {
          entry.cachedNicknames = await h.cache.cached(env).nicknames
          entry.settings = nil
        }
        entry.settingsAreLive = false
        for value in order { h.engine.settingsChanged(entry, value) }
        await expectTeal()
      }
    }
    // A machine its settings no longer name is gone.
    entry.settingsAreLive = false
    h.engine.settingsChanged(entry, try settings(nil))
    #expect(entry.settings?.machineNicknames[env] == nil)
  }

  @Test func aLateConfigReplyNeverReplacesNewerMachineNames() async throws {
    let old = FakeMachine.config.replacingOccurrences(of: #""settings":{"#, with: #""settings":{"machineNicknames":{"env-1":{"name":"Old Office","color":"rose","updatedAt":"2026-10-20T10:00:00.000Z"}},"#)
    let h = try await harness(config: old)
    try #require(await until { h.model.machines.first?.displayName == "Old Office" && h.machine.requests("subscribeServerConfig").count == 1 })
    let socket = try #require(h.connector.inner.connections.values.first)
    let stream = try #require(h.machine.requests("subscribeServerConfig").first?["id"]?.intValue)
    socket.push(FakeMachine.chunk(stream, #"{"version":1,"type":"settingsUpdated","payload":{"settings":{"machineNicknames":{"env-1":{"name":"New Office","color":"teal","updatedAt":"2026-10-20T11:00:00.000Z"}}}}}"#))
    try #require(await until { h.model.machines.first?.displayName == "New Office" && h.model.machineColors[env] == .teal })
    let entry = try #require(h.engine.machines[env])
    await h.engine.loadConfig(entry, try #require(entry.socket))
    #expect(entry.settings?.machineNicknames[env]?.name == "New Office")
    #expect(await untilAsync { await h.cache.cached(env).nicknames?[env]?.color == .teal })
  }

  @Test func theMachinesAideSettingIsSavedForTheNextLaunch() async throws {
    let h = try await harness(config: FakeMachine.aideConfig)
    #expect(await until { h.model.aideEnabled })
    #expect(await untilAsync { await h.cache.cached(env).aideEnabled == true })
    await h.cache.dismiss(env)
    #expect(await h.cache.cached(env).aideEnabled == nil)
  }

  @Test func machineOffMidSessionThenBackLeavesNoDuplicates() async throws {
    let h = try await harness()
    #expect(await until { h.model.machines.first?.label == "M4" && h.model.machines.first?.status == .connected && rows(h).count == 1 })
    #expect(rows(h).first?.isUnknown == false)

    h.power.set(false)
    h.connector.cut()
    #expect(await until { h.model.machines.first?.status != .connected && rows(h).first?.isUnknown == true })
    let unknown = try #require(rows(h).first)
    #expect(unknown.placement.unknown?.lastSeenAt != nil)
    #expect(unknown.placement.subtitle().hasPrefix("M4 · Unknown · last seen "))
    #expect(await untilAsync { await h.cache.cached(env).snapshot?.threads.map(\.id) == ["thr_1"] })

    h.power.set(true)
    h.engine.reconnect(machineId: env)
    #expect(await until { h.model.machines.first?.status == .connected && rows(h).first?.isUnknown == false })
    #expect(rows(h).map(\.ref.threadId) == ["thr_1"])
    #expect(h.model.threads(in: try #require(h.model.projects.first).ref).count == 1)
  }

  @Test func removingAMachineDismissesIt() async throws {
    let h = try await harness()
    #expect(await until { h.model.machines.count == 2 })
    h.engine.removeMachine(id: Self.minis)
    #expect(await until { h.model.machines.count == 1 })
    #expect(await untilAsync { await h.cache.dismissed() == [Self.minis] })
  }
}

/// `until` with an async condition.
@MainActor func untilAsync(timeout: Duration = .seconds(5), _ condition: () async -> Bool) async -> Bool {
  let deadline = ContinuousClock.now + timeout
  while ContinuousClock.now < deadline {
    if await condition() { return true }
    try? await Task.sleep(for: .milliseconds(5))
  }
  return await condition()
}
