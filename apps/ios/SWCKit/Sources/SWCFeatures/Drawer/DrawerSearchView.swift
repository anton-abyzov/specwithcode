import SwiftUI
import SWCSync
import Weave

/// Search over projects and threads, shown in place of the drawer list.
struct DrawerSearchView: View {
  @Binding var isPresented: Bool
  @Environment(AppModel.self) private var model
  @Environment(AppRouter.self) private var router
  @State private var query = ""
  @State private var finder = FinderSearch()
  @FocusState private var focused: Bool

  var body: some View {
    let projects = (model.aideSeats.isEmpty ? [model.aide].compactMap(\.self) : model.aideSeats) + model.projects
    let results = SearchResults(query: query, projects: projects, threads: model.allThreads, content: finder.content)
    VStack(spacing: 0) {
      HStack(spacing: WeaveSpacing.s2) {
        HStack(spacing: WeaveSpacing.s2) {
          Image(systemName: "magnifyingglass")
            .font(.system(size: 15, weight: .medium))
            .foregroundStyle(Color.weave.muted)
            .accessibilityHidden(true)
          TextField("Search", text: $query, prompt: .weavePlaceholder("Search"))
            .font(.weave(.body))
            .foregroundStyle(Color.weave.ink)
            .focused($focused)
            .submitLabel(.search)
            .autocorrectionDisabled()
            .accessibilityLabel("Search projects and threads")
          FinderMicButton(finder: finder, query: $query)
          if !query.isEmpty {
            Button {
              finder.close()
              query = ""
            } label: {
              Image(systemName: "xmark.circle.fill")
                .foregroundStyle(Color.weave.control)
                .frame(width: WeaveSize.minTap, height: WeaveSize.minTap)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Clear search")
          }
        }
        .padding(.leading, WeaveSpacing.s4)
        .frame(minHeight: WeaveSize.control)
        .weaveGlass(in: Capsule())
        // The whole capsule focuses the field; the Clear button keeps its tap.
        .contentShape(Capsule())
        .onTapGesture { focused = true }
        Button("Cancel") {
          finder.close()
          withAnimation(.snappy) { isPresented = false }
        }
        .font(.weave(.body))
        .foregroundStyle(Color.weave.ink)
        .buttonStyle(.plain)
        .frame(minHeight: WeaveSize.minTap)
      }
      .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
      .padding(.horizontal, WeaveSpacing.gutter)
      .padding(.bottom, WeaveSpacing.s2)
      FinderMicError(finder: finder)

      ScrollView {
        VStack(alignment: .leading, spacing: 0) {
          if results.isEmpty {
            hint(query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "Type or say a project or thread, or what it was about." : "No matches for \u{201C}\(query)\u{201D}.")
          } else {
            if !results.projects.isEmpty {
              DrawerSectionLabel("Projects")
              ForEach(results.projects) { project in
                // Beside a linked Persi, assistants are named as their rows are.
                let named = project.isLinkedAide || project.aideNotJoined
                WeaveRow(named ? project.aideRowTitle : project.title, subtitle: named ? project.aideRowSubtitle : project.machineLabel, styledSubtitle: named ? nil : MachineMark.text(project.machineLabel, model.machineColors[project.ref.environmentId]), titleLineLimit: 1, subtitleLineLimit: 1, action: { open(project) }) {
                  ProjectAvatar(icon: project.icon.avatarIcon, title: project.title, size: 24, style: .plain)
                    .frame(width: 28)
                    .accessibilityHidden(true)
                } trailing: {
                  ProjectStatusGlyphs(project: project)
                }
                .accessibilityValue(ProjectStatusGlyphs.spoken(project))
              }
            }
            if !results.threads.isEmpty {
              DrawerSectionLabel("Threads")
              ForEach(results.threads) { thread in
                // Found by what was said in it: the matching words come first.
                let said = results.snippets[thread.ref].map { "\u{201C}\($0)\u{201D}" }
                WeaveRow(thread.title, subtitle: [said, thread.identity.label, thread.projectTitle, thread.placement.subtitle()].compactMap { $0 }.joined(separator: " · "), styledSubtitle: MachineMark.joined([said.map { Text(verbatim: $0) }, Text(thread.identity.label), thread.projectTitle.map { Text($0) }, MachineMark.subtitle(thread.placement)]), titleLineLimit: 1, subtitleLineLimit: said == nil ? 2 : 3, action: { finder.close(); router.open(.thread(thread.ref)) }) {
                  ThreadIdentityMarks(identity: thread.identity)
                } trailing: {
                  RecentThreadGlyph(thread: thread)
                }
                .accessibilityValue(RecentThreadGlyph.spoken(thread))
              }
            }
          }
        }
        .padding(.bottom, WeaveSpacing.s8)
      }
      .scrollDismissesKeyboard(.interactively)
    }
    .onAppear { focused = true }
    .onChange(of: query, initial: true) { _, query in finder.queryChanged(query, engine: model.engine) }
    .onDisappear { finder.close() }
  }

  private func hint(_ text: String) -> some View {
    Text(text)
      .weaveFont(.callout)
      .foregroundStyle(Color.weave.muted)
      .padding(.horizontal, WeaveSpacing.s4)
      .padding(.top, WeaveSpacing.s4)
  }

  private func open(_ project: ProjectSummary) {
    finder.close()
    router.open(project.kind == .personal ? .aide(project.ref) : .project(project.ref))
  }
}
