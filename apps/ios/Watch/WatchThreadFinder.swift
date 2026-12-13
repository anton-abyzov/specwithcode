import SwiftUI
import SWCWatchCore

struct WatchThreadFinder: View {
  let store: WatchStore
  let open: (WatchThread) -> Void
  @State private var query = ""
  @State private var rows: [WatchThread] = []
  @State private var message: String?
  @State private var loading = true

  var body: some View {
    ScrollView {
      VStack(alignment: .leading) {
        TextField("Thread or project", text: $query)
        if loading { ProgressView() }
        else if let message { Text(message).font(.footnote) }
        else {
          ForEach(rows) { row in
            Button { open(row) } label: { ThreadRow(row: row) }.buttonStyle(.plain)
          }
        }
      }
    }
    .navigationTitle("Find a thread")
    .task(id: query) {
      loading = true
      let search = query
      do { try await Task.sleep(for: .milliseconds(200)) } catch { return }
      let reply = await store.findThreads(search)
      guard !Task.isCancelled, query == search else { return }
      rows = reply.matches ?? []
      message = reply.ok ? (rows.isEmpty ? "No matching threads." : nil) : reply.message
      loading = false
    }
  }
}
