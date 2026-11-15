import PhotosUI
import SwiftUI

struct ComposerView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    @State private var draft = Draft()
    @State private var picks: [PhotosPickerItem] = []
    @State private var loadingMedia = false
    @State private var coverPick: PhotosPickerItem?
    @State private var loadingCover = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                // Content first, then the formats it can go out as.
                mediaSection

                Section {
                    FormatPicker(selection: $draft.kind, allowed: Set(PostKind.allCases.filter(draft.allows)))
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets())
                } header: {
                    Text("Формат")
                } footer: {
                    if let formatHint { Text(formatHint) }
                }

                if draft.usesCover, let video = draft.media.first { coverSection(video) }

                Section {
                    ForEach(Platform.allCases) { p in platformToggle(p) }
                } header: {
                    Text("Куди")
                } footer: {
                    if draft.kind == .story { Text("Сторіс — лише Instagram.") }
                    if draft.kind == .text { Text("Пост без фото — лише Threads.") }
                }

                if draft.kind.hasCaption { textSection }

                Section("Коли") {
                    DatePicker("Дата і час", selection: $draft.scheduledAt, in: Date.now.addingTimeInterval(-60)..., displayedComponents: [.date, .hourAndMinute])
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            quick("Зараз", .now)
                            quick("Сьогодні 18:00", at(hour: 18, dayOffset: 0))
                            quick("Завтра 09:00", at(hour: 9, dayOffset: 1))
                            quick("Завтра 12:00", at(hour: 12, dayOffset: 1))
                        }
                    }
                    .listRowInsets(EdgeInsets(top: 8, leading: 16, bottom: 8, trailing: 16))
                }

                if !draft.warnings.isEmpty {
                    Section {
                        ForEach(draft.warnings, id: \.self) { w in
                            Label(w, systemImage: "exclamationmark.triangle").font(.footnote).foregroundStyle(.orange)
                        }
                    }
                }
                if let error {
                    Section { Text(error).foregroundStyle(.red).font(.footnote) }
                }
            }
            .navigationTitle("Нова публікація")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Скасувати") {
                        MediaProcessor.clearTemp()
                        dismiss()
                    }
                    .disabled(model.sending != nil)
                }
            }
            .safeAreaInset(edge: .bottom) { sendBar }
            .disabled(model.sending != nil)
            .onChange(of: draft.kind) { old, k in
                // The platform choice is kept; a single-platform format (story, text) switches its platform on.
                if k.platforms.count == 1 { draft.platforms.formUnion(k.platforms) }
                // Story photos are not cropped, feed photos are — re-crop them from the originals.
                if (old == .story) != (k == .story) { reprocess(story: k == .story) }
            }
            .onChange(of: picks) { _, items in load(items) }
            .onChange(of: draft.media.first?.id) { draft.resetCoverFrame() }
            .onChange(of: coverPick) { _, item in loadCover(item) }
            .task(id: frameKey) { await showFrame() }
            .onAppear {
                // Only connected platforms start switched on.
                let connected = Set(Platform.allCases.filter { model.accounts[$0] != nil })
                if !connected.isEmpty { draft.platforms = connected }
            }
        }
    }

    // MARK: - Sections

    private func platformToggle(_ p: Platform) -> some View {
        let allowed = draft.kind.platforms.contains(p)
        let account = model.accounts[p]
        return Toggle(isOn: Binding(
            get: { allowed && draft.platforms.contains(p) },
            set: { on in if on { draft.platforms.insert(p) } else { draft.platforms.remove(p) } }
        )) {
            HStack(spacing: 12) {
                Image(systemName: p.symbol).frame(width: 24).foregroundStyle(Color.accentColor)
                VStack(alignment: .leading, spacing: 2) {
                    Text(p.title)
                    Text(account.map { "@\($0.username)" } ?? "Не підключено").font(.caption).foregroundStyle(.secondary)
                }
            }
        }
        .disabled(!allowed)
    }

    private var mediaSection: some View {
        Section {
            if !draft.media.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 10) {
                        ForEach(Array(draft.media.enumerated()), id: \.element.id) { i, m in
                            MediaTile(media: m, index: draft.media.count > 1 ? i + 1 : nil,
                                      aspect: draft.kind == .story ? 9.0 / 16 : 4.0 / 5) {
                                draft.media.removeAll { $0.id == m.id }
                                draft.fitKindToMedia()
                            }
                        }
                    }
                    .padding(.vertical, 4)
                }
                .listRowInsets(EdgeInsets(top: 8, leading: 16, bottom: 8, trailing: 16))
            }
            if draft.mediaRoom > 0 {
            // Photos and videos are always shown; the formats then follow what was picked.
            PhotosPicker(selection: $picks, maxSelectionCount: draft.mediaRoom, selectionBehavior: .ordered, matching: .any(of: [.images, .videos])) {
                HStack {
                    Label(draft.media.isEmpty ? "Обрати з галереї" : "Додати ще", systemImage: "photo.on.rectangle.angled")
                    if loadingMedia { Spacer(); ProgressView() }
                }
            }
            .disabled(loadingMedia)
            }
        } header: {
            Text(draft.media.isEmpty ? "Медіа" : "Фото і відео (\(draft.media.count)/\(PostKind.carousel.maxMedia))")
        } footer: {
            if draft.kind != .story, draft.media.contains(where: { $0.kind == .image }) {
                Text("Фото ширші за 1.91:1 чи вужчі за 4:5 обрізаються по центру — так вимагає Instagram.")
            }
        }
    }

    private func coverSection(_ video: MediaFile) -> some View {
        Section {
            Picker("Обкладинка", selection: $draft.coverMode) {
                ForEach(CoverMode.allCases) { Text($0.title).tag($0) }
            }
            .pickerStyle(.segmented)
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets())

            switch draft.coverMode {
            case .auto:
                EmptyView()
            case .frame:
                HStack(spacing: 14) {
                    CoverThumb(image: draft.coverFrame ?? video.preview)
                    VStack(alignment: .leading, spacing: 6) {
                        Slider(value: $draft.coverTime, in: 0...max(0.1, (video.duration ?? 0) - 0.05))
                        Text(clock(draft.coverTime)).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                    }
                }
            case .photo:
                HStack(spacing: 14) {
                    if let p = draft.coverPhoto { CoverThumb(image: p.preview) }
                    PhotosPicker(selection: $coverPick, matching: .images) {
                        HStack {
                            Label(draft.coverPhoto == nil ? "Обрати фото" : "Інше фото", systemImage: "photo")
                            if loadingCover { Spacer(); ProgressView() }
                        }
                    }
                    .disabled(loadingCover)
                }
            }
        } header: {
            Text("Обкладинка Reels")
        } footer: {
            Text(coverHint)
        }
    }

    private var coverHint: String {
        var hint = switch draft.coverMode {
        case .auto: "Instagram візьме перший кадр відео."
        case .frame: "Посуньте повзунок до потрібного кадру."
        case .photo: "Найкраще — вертикальне фото 9:16, Instagram покаже його повністю."
        }
        if draft.chosenPlatforms.contains(.threads) { hint += " У Threads обкладинку обрати не можна — там буде перший кадр." }
        return hint
    }

    private func clock(_ t: Double) -> String {
        String(format: "%d:%04.1f", Int(t) / 60, t.truncatingRemainder(dividingBy: 60))
    }

    /// Changes while the slider moves; the frame is fetched once it rests for a moment.
    private var frameKey: String? {
        guard draft.usesCover, draft.coverMode == .frame, let v = draft.media.first else { return nil }
        return "\(v.id)-\(draft.coverTime)"
    }

    /// Why some formats are locked.
    private var formatHint: String? {
        switch draft.media.count {
        case 0: "Спершу оберіть фото чи відео. Без медіа — лише текстовий пост у Threads."
        case 1: nil
        default: "Кілька файлів — це карусель."
        }
    }

    private var textSection: some View {
        Group {
            Section {
                CaptionEditor(
                    text: $draft.caption,
                    placeholder: draft.kind == .text ? "Що нового в Donuts Club?" : "Текст публікації, хештеги…",
                    limit: draft.kind == .text ? Draft.threadsLimit : Draft.captionLimit
                )
            } header: {
                Text(draft.separateThreads ? "Текст для Instagram" : "Текст")
            } footer: {
                if !draft.separateThreads, draft.kind != .text, draft.chosenPlatforms.contains(.threads), draft.caption.count > Draft.threadsLimit {
                    Text("Для Threads текст задовгий (до 500 символів) — увімкніть окремий текст.").foregroundStyle(.red)
                }
            }
            if draft.kind != .text, draft.chosenPlatforms.contains(.threads), draft.chosenPlatforms.contains(.instagram) {
                Section {
                    Toggle("Окремий текст для Threads", isOn: $draft.separateThreads.animation())
                    if draft.separateThreads {
                        CaptionEditor(text: $draft.threadsText, placeholder: "Коротший текст для Threads", limit: Draft.threadsLimit)
                    }
                }
            }
        }
    }

    private var sendBar: some View {
        VStack(spacing: 8) {
            if let s = model.sending {
                ProgressView(value: s.fraction) { Text(s.step).font(.footnote) }
            } else if let problem = draft.problem {
                Text(problem).font(.footnote).foregroundStyle(.secondary)
            }
            Button(action: send) {
                Text(sendTitle).font(.headline).frame(maxWidth: .infinity, minHeight: 50)
            }
            .buttonStyle(.borderedProminent)
            .buttonBorderShape(.capsule)
            .disabled(draft.problem != nil || model.sending != nil || loadingMedia || loadingCover)
        }
        .padding(.horizontal, 16)
        .padding(.top, 10)
        .padding(.bottom, 6)
        .background(.bar)
    }

    private var sendTitle: String {
        draft.scheduledAt <= .now.addingTimeInterval(60) ? "Опублікувати зараз" : "Запланувати на \(draft.scheduledAt.formatted(.dateTime.day().month().hour().minute()))"
    }

    private func quick(_ title: String, _ date: Date) -> some View {
        Button(title) { draft.scheduledAt = date }
            .font(.footnote.weight(.semibold))
            .buttonStyle(.bordered)
            .buttonBorderShape(.capsule)
            .disabled(date < .now.addingTimeInterval(-60))
    }

    private func at(hour: Int, dayOffset: Int) -> Date {
        let cal = Calendar.current
        let day = cal.date(byAdding: .day, value: dayOffset, to: .now) ?? .now
        return cal.date(bySettingHour: hour, minute: 0, second: 0, of: day) ?? .now
    }

    // MARK: - Actions

    private func load(_ items: [PhotosPickerItem]) {
        guard !items.isEmpty else { return }
        loadingMedia = true
        error = nil
        let kind = draft.kind
        Task {
            for item in items where draft.mediaRoom > 0 {
                do {
                    draft.media.append(try await MediaProcessor.load(item, for: kind))
                    draft.fitKindToMedia()
                } catch {
                    self.error = error.localizedDescription
                }
            }
            picks = []
            loadingMedia = false
        }
    }

    private func loadCover(_ item: PhotosPickerItem?) {
        guard let item else { return }
        loadingCover = true
        error = nil
        Task {
            do {
                // Not cropped to the feed range: covers are vertical.
                draft.coverPhoto = try await MediaProcessor.load(item, for: .story)
            } catch {
                self.error = error.localizedDescription
            }
            coverPick = nil
            loadingCover = false
        }
    }

    private func showFrame() async {
        guard frameKey != nil, let v = draft.media.first else { return }
        try? await Task.sleep(for: .milliseconds(60))
        guard !Task.isCancelled, let image = try? await MediaProcessor.frame(of: v.file, at: draft.coverTime), !Task.isCancelled else { return }
        draft.coverFrame = image
    }

    /// Re-crops the picked photos for a story or for the feed, keeping their order.
    private func reprocess(story: Bool) {
        let items = draft.media
        guard items.contains(where: { $0.kind == .image }) else { return }
        loadingMedia = true
        Task {
            var out: [MediaFile] = []
            for m in items {
                do {
                    out.append(try await MediaProcessor.reprocess(m, story: story))
                } catch {
                    self.error = error.localizedDescription
                    out.append(m)
                }
            }
            // Skip if the media changed meanwhile.
            if draft.media.map(\.id) == items.map(\.id) { draft.media = out }
            loadingMedia = false
        }
    }

    private func send() {
        error = nil
        Task {
            do {
                try await model.send(draft)
                dismiss()
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}

/// A vertical preview of the Reels cover.
struct CoverThumb: View {
    let image: UIImage

    var body: some View {
        Image(uiImage: image)
            .resizable()
            .scaledToFill()
            .frame(width: 72, height: 128)
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
    }
}

struct MediaTile: View {
    let media: MediaFile
    let index: Int?
    let aspect: CGFloat
    let remove: () -> Void

    var body: some View {
        Image(uiImage: media.preview)
            .resizable()
            .scaledToFill()
            .frame(width: 110 * aspect / (4.0 / 5) * 0.9, height: 124)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(alignment: .topTrailing) {
                Button(action: remove) {
                    Image(systemName: "xmark.circle.fill").font(.title3).symbolRenderingMode(.palette).foregroundStyle(.white, .black.opacity(0.5))
                }
                .buttonStyle(.plain)
                .padding(4)
            }
            .overlay(alignment: .bottomLeading) {
                if index != nil || media.duration != nil {
                HStack(spacing: 4) {
                    if let index { Text("\(index)") }
                    if let d = media.duration { Image(systemName: "play.fill"); Text(Duration.seconds(d).formatted(.time(pattern: .minuteSecond))) }
                }
                .font(.caption2.weight(.bold))
                .foregroundStyle(.white)
                .padding(.horizontal, 6)
                .padding(.vertical, 3)
                .background(.black.opacity(0.5), in: Capsule())
                .padding(5)
                }
            }
    }
}

/// The format switch. SwiftUI's segmented picker can't lock single segments, UIKit's can:
/// formats the content doesn't allow are greyed out, and nothing is highlighted until one applies.
struct FormatPicker: UIViewRepresentable {
    @Binding var selection: PostKind
    let allowed: Set<PostKind>

    func makeUIView(context: Context) -> UISegmentedControl {
        let control = UISegmentedControl(items: PostKind.allCases.map(\.title))
        control.addTarget(context.coordinator, action: #selector(Coordinator.changed(_:)), for: .valueChanged)
        control.setContentHuggingPriority(.defaultLow, for: .horizontal)
        return control
    }

    func updateUIView(_ control: UISegmentedControl, context: Context) {
        context.coordinator.parent = self
        for (i, kind) in PostKind.allCases.enumerated() {
            control.setEnabled(allowed.contains(kind), forSegmentAt: i)
        }
        control.selectedSegmentIndex = allowed.contains(selection)
            ? PostKind.allCases.firstIndex(of: selection) ?? UISegmentedControl.noSegment
            : UISegmentedControl.noSegment
    }

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    final class Coordinator: NSObject {
        var parent: FormatPicker
        init(_ parent: FormatPicker) { self.parent = parent }

        @objc func changed(_ control: UISegmentedControl) {
            guard PostKind.allCases.indices.contains(control.selectedSegmentIndex) else { return }
            parent.selection = PostKind.allCases[control.selectedSegmentIndex]
        }
    }
}

struct CaptionEditor: View {
    @Binding var text: String
    let placeholder: String
    let limit: Int

    var body: some View {
        VStack(alignment: .trailing, spacing: 4) {
            TextField(placeholder, text: $text, axis: .vertical)
                .lineLimit(4...14)
            Text(verbatim: "\(text.count)/\(limit)")
                .font(.caption2.monospacedDigit())
                .foregroundStyle(text.count > limit ? .red : .secondary)
        }
    }
}
