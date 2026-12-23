import WebKit
import Combine
import SwiftUI
import AppKit
import UniformTypeIdentifiers
import UserNotifications
#if RELAYCOMB_UPDATES
import Sparkle
#endif

let harnessTitles = [
    "codex":"Codex",
    "claude":"Claude Code",
    "dsh":"DSH",
    "antigravity":"Antigravity",
    "gemini":"Gemini CLI",
    "opencode":"OpenCode",
    "cursor":"Cursor",
    "copilot":"Copilot CLI",
    "kimi":"Kimi Code",
    "qwen":"Qwen Code",
    "pi":"Pi",
    "aider":"Aider",
    "cline":"Cline",
    "goose":"Goose",
    "amp":"Amp",
    "droid":"Droid",
    "hermes":"Hermes",
    "openclaw":"OpenClaw",
    "windsurf":"Windsurf",
    "custom":"Custom",
]
struct TaskRow:Decodable,Identifiable {
    let id,project,cwd,title,start,last,runtime:String
    let deviceLabel:String?
    let stale:Bool?
    let count:Int
    let active:Bool
}
struct Agent:Decodable,Identifiable {
    let path,nick,model,state,last,start:String
    let role:String?
    let tools:Int
    var id:String {path}
    var isCLI:Bool { role?.hasPrefix("cli:")==true || role?.hasPrefix("cli-linked:")==true }
    var kindLabel:String {
        if isCLI {return "CLI 调用"}
        return role?.isEmpty==false ? (role ?? "") : (path=="/root" ? "主控":"子 Agent")
    }
}
struct Event:Decodable,Identifiable {
    let time,kind,src,dst,text:String
    var id:String {time+src+kind+dst+String(text.prefix(18))}
}
struct Snapshot:Decodable {
    struct Sync:Decodable {let mode,state:String}
    var sync:Sync? = nil
    let rev:Int
    let rows:[TaskRow]
    let nodes:[Agent]
    let events:[Event]
}
let teal=Color(red:0.04,green:0.49,blue:0.44)
let ink=Color(red:0.08,green:0.24,blue:0.25)
let iso:ISO8601DateFormatter = {
    let f=ISO8601DateFormatter();f.formatOptions=[.withInternetDateTime,.withFractionalSeconds];return f
}()
func stamp(_ s:String,_ full:Bool=false)->String {
    guard let t=iso.date(from:s) else {return String(s.prefix(19))}
    return full ? t.formatted(.dateTime.month(.twoDigits).day().hour().minute()) : t.formatted(date:.omitted,time:.standard)
}
func label(_ s:String)->String {s=="/root" ? "主 Agent" : String(s.split(separator:"/").last ?? "")}

@MainActor final class Monitor:ObservableObject {
    @Published var data=Snapshot(rev:0,rows:[],nodes:[],events:[])
    @Published var selected=""
    @Published var status="正在连接数据源…"
    let menu = ActivityMenu()
    @Published var url="" {
        didSet { if url != oldValue { menu.watch(url, ssh: remote) } }
    }
    @Published private(set) var collectorStarted=false
    @Published private(set) var startFailed=false
    @Published var sourceGeneration=0 {
        didSet { menu.watch(url, ssh: remote) }
    }
    @Published var arrival:String?
    func agentLabel(_ path:String) -> String {
        guard let nick=data.nodes.first(where:{$0.path==path})?.nick,!nick.isEmpty else {return label(path)}
        return nick
    }
    @Published var runtime=""
    @Published var directory=""
    @Published var multi=false
    @Published var query=""
    @Published var focus=""
    @Published var cursor:Int?
    @Published var highlighted:Event?
    let remote:Bool = {
        let env=ProcessInfo.processInfo.environment
        let dir=URL(fileURLWithPath:env["RELAYCOMB_CONFIG_DIR"] ?? NSHomeDirectory()+"/.config/relaycomb")
        if FileManager.default.fileExists(atPath:dir.appendingPathComponent("reporter.json").path) {return false}
        if !(env["RELAYCOMB_SSH"] ?? "").isEmpty {return true}
        if let b=try? Data(contentsOf:dir.appendingPathComponent("client.json")),
           let c=try? JSONDecoder().decode([String:String].self,from:b) {return c["mode"]=="ssh"}
        return FileManager.default.fileExists(atPath:dir.appendingPathComponent("ssh-host").path)
    }()
    private var child: Process?
    private var control: FileHandle?
    var rows:[TaskRow] {data.rows.filter{(runtime.isEmpty || $0.runtime==runtime) && (directory.isEmpty || $0.cwd==directory) && (!multi || $0.count>1) && (query.isEmpty || ($0.project+$0.title+$0.cwd).localizedCaseInsensitiveContains(query))}}
    var current:TaskRow? {data.rows.first{$0.id==selected}}
    var events:[Event] {cursor.map{Array(data.events.prefix($0+1))} ?? data.events}
    func pick(_ key:String){
        if selected==key{return}
        selected=key;focus="";cursor=nil;highlighted=nil;arrival=nil
        data=Snapshot(rev:0,rows:data.rows,nodes:[],events:[])
    }
    func reconcile(){if !rows.contains(where:{$0.id==selected}){pick(rows.first?.id ?? "")}}
    func start() async {
        guard child == nil, !Task.isCancelled else { return }
        startFailed=false
        status="正在连接数据源…"
        let process = Process(), input = Pipe(), output = Pipe()
        guard let py=["/opt/homebrew/bin/python3","/usr/local/bin/python3","/usr/bin/python3"].first(where:{FileManager.default.isExecutableFile(atPath:$0)}),let script=Bundle.main.path(forResource:"monitor",ofType:"py") else{status="缺少 Python 3 或采集器";startFailed=true;return}
        process.executableURL=URL(fileURLWithPath:py)
        process.arguments=["-I","-B",script,"--native"]
        var bootstrap: Data?
        if !remote, let origin=UserDefaults.standard.string(forKey:Vault.activeKey),
           let server=Server(origin:origin) {
            let key=await Task.detached {Vault.get(server)}.value
            guard !Task.isCancelled else {return}
            bootstrap=try? JSONEncoder().encode(["url":origin,"token":key ?? ""])
            if bootstrap != nil {process.arguments?.append("--native-reader")}
        }
        process.standardInput=input
        process.standardOutput=output
        do { try process.run() } catch { status=error.localizedDescription; startFailed=true; return }
        child=process
        control=input.fileHandleForWriting
        if let bootstrap {control?.write(bootstrap+Data([10]))}
        collectorStarted=true
        let reader=output.fileHandleForReading
        let bytes=await Task.detached { reader.availableData }.value
        guard child === process else { return }
        guard !Task.isCancelled else {stop();return}
        let address=String(decoding:bytes,as:UTF8.self).trimmingCharacters(in:.whitespacesAndNewlines)
        guard address.hasPrefix("http://127.0.0.1:") else {
            stop()
            status="采集器启动失败，请检查 Python 3"
            startFailed=true
            return
        }
        url=address
    }
    func stop() {
        // The local collector shuts down on EOF, including its SSH pipe.
        try? control?.close()
        control=nil
        child=nil
        collectorStarted=false
        url=""
        releaseSnapshot()
    }
    func releaseSnapshot() {
        arrival=nil
        data=Snapshot(rev:0,rows:[],nodes:[],events:[])
        highlighted=nil
    }
    // Owned by the inspector view. The WebKit canvas already polls for itself.
    func followSelection() async {
        while !Task.isCancelled {
            await refresh()
            do { try await Task.sleep(for:.milliseconds(1100)) } catch { return }
        }
    }
    // Decoding a large task should not block pointer and keyboard events.
    private nonisolated static func decodeSnapshot(_ bytes:Data) async throws -> Snapshot {
        try Task.checkCancellation()
        return try JSONDecoder().decode(Snapshot.self,from:bytes)
    }
    private func refresh() async {
        let key=selected, generation=sourceGeneration
        guard !url.isEmpty,let endpoint=URL(string:url+"?"+key) else{return}
        do {
            var req=URLRequest(url:endpoint,cachePolicy:.reloadIgnoringLocalCacheData,timeoutInterval:6)
            if data.rev>0{req.setValue("\"\(data.rev)\"",forHTTPHeaderField:"If-None-Match")}
            let (bytes,res)=try await URLSession.shared.data(for:req)
            guard !Task.isCancelled, key==selected, generation==sourceGeneration else{return}
            if (res as? HTTPURLResponse)?.statusCode==304{return}
            let snap=try await Self.decodeSnapshot(bytes)
            guard !Task.isCancelled, key==selected, generation==sourceGeneration else {return}
            if !directory.isEmpty && !snap.rows.contains(where:{$0.cwd==directory}){directory=""}
            if let old=current, let updated=snap.rows.first(where:{$0.id==key}),
                !data.nodes.isEmpty, old.stale != true, updated.stale != true,
                updated.count > old.count, status != "查看端连接中断" {
                let known=Set(data.nodes.map(\.path))
                let joined=snap.nodes.filter{!$0.isCLI && !known.contains($0.path) && $0.path != "/root"}
                if let first=joined.first {
                    let name=first.nick.isEmpty ? label(first.path) : first.nick
                    arrival=joined.count == 1 ? name+" 已加入" : name+" 等 \(joined.count) 位 Agent 已加入"
                }
            }
            data=snap
            if let sync=snap.sync {status=(sync.mode=="hybrid" ? "本机 + 服务器":"服务器")+" · "+sync.state}
            else {status=remote ? "SSH 已连接":"本地已连接"}
            reconcile()
        }catch{if Task.isCancelled || key != selected || generation != sourceGeneration{return};status="查看端连接中断"}
    }
}
// Prepare positions and event summaries once for a graph update, never in a frame.
struct InspectorLayout {
    struct Activity {
        var last=""
        var tools=0
        var result:String?
    }
    let size:CGSize
    let positions:[String:CGPoint]
    let edges:[(CGPoint,CGPoint)]
    let activity:[String:Activity]

    init(nodes:[Agent],events:[Event]) {
        let levels=Dictionary(grouping:nodes){max(0,$0.path.split(separator:"/").count-1)}
        let height=CGFloat(levels.values.map(\.count).max() ?? 1)*132+20
        size=CGSize(width:CGFloat((levels.keys.max() ?? 0)+1)*282-46,height:height)
        var points=[String:CGPoint]()
        for (depth,column) in levels {
            for (i,node) in column.enumerated() {
                points[node.path]=CGPoint(x:118+CGFloat(depth)*282,y:height/2+CGFloat(2*i-column.count+1)*66)
            }
        }
        positions=points
        edges=nodes.compactMap { n -> (CGPoint,CGPoint)? in
            guard let split=n.path.lastIndex(of:"/"), let a=points[String(n.path[..<split])],
                  let b=points[n.path] else {return nil}
            return (a,b)
        }
        var stats=[String:Activity]()
        for event in events {
            if !event.dst.isEmpty {
                if event.kind=="调用失败" || event.kind=="调用中断" || event.kind=="返回" {
                    stats[event.src,default:Activity()].result = event.kind=="返回" ? "已返回" : event.kind=="调用中断" ? "中断" : "失败"
                }
                continue
            }
            stats[event.src,default:Activity()].last=event.kind
            if event.kind=="工具" {stats[event.src,default:Activity()].tools += 1}
        }
        activity=stats
    }
}

struct Graph:View {
    @ObservedObject var m:Monitor
    let events:[Event]
    let playing:Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var began=Date.distantPast
    @State private var finished=Date.distantPast
    @State private var frozen:TimeInterval=0
    var body:some View {
        let requests = m.cursor == nil ? Set<String>() : Set(events.lazy.filter{$0.kind=="调用"}.map(\.dst))
        let nodes=m.data.nodes.filter{m.cursor==nil || ($0.isCLI ? requests.contains($0.path) : $0.start <= (events.last?.time ?? ""))}
        let layout=InspectorLayout(nodes:nodes,events:events)
        let link=m.highlighted ?? events.last
        let moving=playing || m.cursor==nil
        let settled=reduceMotion || finished==began
        let staleTask=m.current?.stale==true
        GeometryReader{box in
            ScrollView([.horizontal,.vertical]){
                ZStack(alignment:.topLeading){
                    TimelineView(.animation(minimumInterval:1.0/30,paused:settled || !moving)){ timeline in
                    let phase=settled && moving ? 1.0 : min(1.0,max(0.0,(moving ? timeline.date.timeIntervalSince(began):frozen)/0.72))
                    Canvas { context,size in
                        func draw(_ a:CGPoint,_ b:CGPoint,_ color:Color,_ active:Bool){
                            let dir:CGFloat=b.x>a.x ? 1 : -1
                            let p=CGPoint(x:a.x+dir*96,y:a.y+(active ? 13:0))
                            let q=CGPoint(x:b.x+(a.x==b.x ? -96 : -dir*96),y:b.y+(active ? 13:0))
                            let x=a.x==b.x ? p.x-54 : (p.x+q.x)/2
                            var path=Path();path.move(to:p);path.addCurve(to:q,control1:CGPoint(x:x,y:p.y),control2:CGPoint(x:x,y:q.y))
                            context.stroke(path,with:.color(color),style:StrokeStyle(lineWidth:active ? 2.6:1.7,dash:active ? [6,4]:[],dashPhase:active && !reduceMotion ? -phase*100:0))
                            let d:CGFloat=a.x==b.x ? 1:dir
                            var tip=Path();tip.move(to:q);tip.addLine(to:CGPoint(x:q.x-d*9,y:q.y-5));tip.addLine(to:CGPoint(x:q.x-d*9,y:q.y+5));tip.closeSubpath();context.fill(tip,with:.color(color))
                        }
                        for (a,b) in layout.edges {draw(a,b,teal.opacity(0.68),false)}
                        if let e=link,let a=layout.positions[e.src],let b=layout.positions[e.dst]{draw(a,b,.orange,true)}
                        if !reduceMotion, phase<1,let e=link,let p=layout.positions[e.src]{
                            let rect=CGRect(x:p.x-99,y:p.y-54,width:198,height:108).insetBy(dx:-8*phase,dy:-8*phase)
                            context.stroke(Path(roundedRect:rect,cornerRadius:18),with:.color(Color.orange.opacity(1-phase)),lineWidth:3)
                        }
                    }}
                    .task(id:began) {
                        guard finished != began, moving else {return}
                        let start=began
                        let left=max(0,0.72-Date().timeIntervalSince(start))
                        do {try await Task.sleep(for:.seconds(left))} catch {return}
                        if !Task.isCancelled, began==start {finished=start}
                    }
                    .onChange(of:events.last?.id){_,_ in began=Date();frozen=0}
                    .onChange(of:moving){_,running in
                        if running {began=Date().addingTimeInterval(-frozen)} else {frozen=min(0.72,Date().timeIntervalSince(began))}
                    }
                    ForEach(nodes){ n in
                        let root=n.path=="/root"
                        let own=layout.activity[n.path] ?? InspectorLayout.Activity()
                        let last=own.last
                        let quiet=n.state=="运行中" && Date().timeIntervalSince(iso.date(from:n.last) ?? Date())>300
                        let stale=staleTask && n.state=="运行中"
                        let state=m.cursor==nil ? (stale ? "待同步":quiet ? "静默":n.state) : n.isCLI ? (own.result ?? "已请求") : (["完成","中断","失败"].contains(last) ? last:"运行中")
                        Button {
                            m.focus=m.focus==n.path ? "":n.path;m.highlighted=nil
                        }label:{
                            VStack(alignment:.leading,spacing:8){
                                HStack{Text(n.kindLabel).font(.caption).lineLimit(1).opacity(0.8);Spacer();Text("● "+state).font(.caption).foregroundStyle(state=="运行中" ? Color.orange:(root ? .mint:teal))}
                                Text(n.nick.isEmpty ? label(n.path) : n.nick).font(.headline).lineLimit(1).minimumScaleFactor(0.7)
                                Text(n.isCLI ? "来自 " + m.agentLabel((n.path as NSString).deletingLastPathComponent) : "\(n.model)  ·  \(own.tools) 工具").font(.caption).opacity(0.8)
                            }.padding(14).frame(width:192,height:102).foregroundStyle(root ? Color.white:Color.primary).background(root ? ink:Color(nsColor:.controlBackgroundColor),in:RoundedRectangle(cornerRadius:14)).overlay(RoundedRectangle(cornerRadius:14).stroke(m.focus==n.path ? Color.mint:Color.secondary.opacity(0.2),lineWidth:m.focus==n.path ? 3:1)).shadow(color:.black.opacity(0.06),radius:5,y:3)
                        }.buttonStyle(.plain).position(layout.positions[n.path] ?? .zero).help(n.path)
                    }
                }.frame(width:layout.size.width,height:layout.size.height).frame(minWidth:box.size.width,minHeight:box.size.height)
            }
        }.background(Canvas{ctx,size in
            for x in stride(from:8.0,to:size.width,by:17){for y in stride(from:8.0,to:size.height,by:17){ctx.fill(Path(ellipseIn:CGRect(x:x,y:y,width:1.6,height:1.6)),with:.color(.secondary.opacity(0.23)))}}
        })
    }
}
struct Feed:View {
    @ObservedObject var m:Monitor
    @State private var filter="通信"
    @State private var expanded=Set<String>()
    let events:[Event]
    var body:some View{
        let entries=events.filter{(m.focus.isEmpty || $0.src==m.focus || $0.dst==m.focus) && (filter=="全部" || (filter=="通信" ? !$0.dst.isEmpty : $0.kind=="工具"))}
        VStack(alignment:.leading,spacing:12){
            HStack{Text("活动记录").font(.headline);Spacer();Button("全部节点"){m.focus="";m.highlighted=nil}}
            Picker("",selection:$filter){ForEach(["通信","工具","全部"],id:\.self){Text($0)}}.labelsHidden().pickerStyle(.segmented)
            Text((m.focus.isEmpty ? "所有节点":m.agentLabel(m.focus))+" · \(entries.count) 条").font(.caption).foregroundStyle(.secondary)
            Divider()
            if entries.isEmpty{Text("暂无这类记录").foregroundStyle(.secondary)}
            ScrollView{
                LazyVStack(alignment:.leading,spacing:12){
                    ForEach(entries.reversed()){e in
                        Button{
                            if expanded.remove(e.id)==nil{expanded.insert(e.id);if !e.dst.isEmpty{m.highlighted=e}}
                            else if m.highlighted?.id==e.id{m.highlighted=nil}
                        }label:{
                            VStack(alignment:.leading,spacing:7){
                                HStack{Text(e.kind).foregroundStyle(teal).bold();Text(stamp(e.time)).monospacedDigit().foregroundStyle(.secondary);Spacer();Image(systemName:expanded.contains(e.id) ? "chevron.up":"chevron.down")}.font(.caption)
                                Text(m.agentLabel(e.src)+(e.dst.isEmpty ? "":" → "+m.agentLabel(e.dst))).bold().multilineTextAlignment(.leading)
                                if !expanded.contains(e.id){Text(e.text).lineLimit(2).foregroundStyle(.secondary).multilineTextAlignment(.leading)}
                            }.contentShape(Rectangle())
                        }.buttonStyle(.plain)
                        if expanded.contains(e.id){Text(e.text).textSelection(.enabled).fixedSize(horizontal:false,vertical:true)}
                        Divider()
                    }
                }
            }.id(filter+m.selected+m.focus)
            Spacer(minLength:0)
        }.padding(16)
    }
}
struct Dashboard:View {
    @ObservedObject var m:Monitor
    @State var playing=false
    private var sources: [String] {
        var keys = Set(m.data.rows.map(\.runtime))
        keys.insert(m.runtime)
        keys.remove("")
        return keys.sorted()
    }

    private var directories: [String] {
        var directories = Set(m.data.rows.map(\.cwd))
        directories.remove("")
        return directories.sorted()
    }

    @ViewBuilder private var filters: some View {
        Picker("来源", selection: $m.runtime) {
            Text("全部").tag("")
            ForEach(sources, id: \.self) { key in
                Text(harnessTitles[key] ?? "Custom").tag(key)
            }
        }.labelsHidden().pickerStyle(.menu)
        Picker("项目", selection: $m.directory) {
            Text("全部项目").tag("")
            ForEach(directories, id: \.self) { dir in Text(dir).tag(dir) }
        }.labelsHidden()
        TextField("搜索会话或任务", text: $m.query).textFieldStyle(.roundedBorder)
        HStack {
            Text("任务 · \(m.rows.count)").bold()
            Spacer()
            Toggle("仅多节点", isOn: $m.multi).toggleStyle(.checkbox)
        }
    }

    private func taskCell(_ row: TaskRow) -> some View {
        let label = harnessTitles[row.runtime] ?? "Custom"
        let project = row.deviceLabel ?? row.project
        let suffix = row.stale == true ? " · 上次快照" : ""
        return VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 5) {
                if row.runtime == "codex" || row.runtime == "claude" {
                    Image(row.runtime).resizable().frame(width: 16, height: 16).accessibilityHidden(true)
                } else {
                    Image(systemName: "terminal").accessibilityHidden(true)
                }
                Text("\(label) · \(project)\(suffix)")
                    .font(.caption.bold()).foregroundStyle(.secondary).lineLimit(1)
            }
            Text(row.title).lineLimit(2)
            Text("\(stamp(row.start, true))　·　\(row.count) 节点")
                .font(.caption).foregroundStyle(.secondary)
        }
        .padding(.vertical, 5).tag(row.id).help(row.cwd + "\n" + row.title)
    }

    private var taskList: some View {
        let selection = Binding<String?>(
            get: { m.selected.isEmpty ? nil : m.selected },
            set: { if let key = $0 { m.pick(key) } }
        )
        return List(m.rows, selection: selection) { row in taskCell(row) }
            .listStyle(.sidebar)
            .scrollContentBackground(.hidden)
            .padding(.horizontal, -10)
            .accessibilityLabel("对话列表")
    }

    var sidebar: some View {
        VStack(alignment: .leading, spacing: 12) {
            filters
            taskList
        }
        .padding(14)
        .onChange(of: m.runtime) { _,_ in m.reconcile() }
        .onChange(of: m.directory) { _,_ in m.reconcile() }
        .onChange(of: m.query) { _,_ in m.reconcile() }
        .onChange(of: m.multi) { _,_ in m.reconcile() }
    }
    var body:some View {
        let ev=m.events
        HStack(spacing:0){
            sidebar.frame(width:230)
            Divider()
            VStack(alignment:.leading,spacing:0){
                if let r=m.current{
                    VStack(alignment:.leading,spacing:10){
                        Text((r.deviceLabel.map{$0+" · "} ?? "")+r.project+"   /   "+stamp(r.start,true)).foregroundStyle(.secondary)
                        Text(r.title).font(.title3.bold()).lineLimit(2).help(r.title)
                        Text("\(r.count) 节点     ·     \(ev.filter{!$0.dst.isEmpty}.count) 通信     ·     \(ev.filter{$0.kind=="工具"}.count) 工具调用").monospacedDigit()
                    }.padding(18)
                    Divider()
                    HStack{Text("协作拓扑").bold();Spacer();Text("━ 委派").foregroundStyle(teal);Text("➜ 选中或最近通信").foregroundStyle(.orange)}.padding(14)
                    Graph(m:m,events:ev,playing:playing)
                    Divider()
                    HStack{
                        Button(playing ? "暂停":"回放"){if !playing && (m.cursor ?? Int.max)>=m.data.events.count-1{m.cursor=0};m.highlighted=nil;playing.toggle()}
                        Text(ev.last.map{stamp($0.time)} ?? "—").monospacedDigit()
                        Slider(value:Binding(get:{Double(m.cursor ?? max(0,m.data.events.count-1))},set:{playing=false;m.highlighted=nil;m.cursor=Int($0)}),in:0...Double(max(1,m.data.events.count-1)),step:1)
                        Button("实时"){playing=false;m.highlighted=nil;m.cursor=nil}.tint(m.cursor==nil ? teal:.secondary).buttonStyle(.borderedProminent)
                    }.disabled(m.data.events.isEmpty).padding(14)
                }else{ContentUnavailableView("暂无匹配任务",systemImage:"point.3.connected.trianglepath.dotted",description:Text(m.status+" · 可切换到全部项目"))}
            }.frame(minWidth:480,maxWidth:.infinity,maxHeight:.infinity).background(Color(nsColor:.textBackgroundColor).opacity(0.58))
            Divider()
            Feed(m:m,events:ev).id(m.selected).frame(width:306)
        }.frame(minHeight:580)
        .overlay(alignment:.top) {
            if let arrival=m.arrival {
                HStack {
                    Label(arrival,systemImage:"person.badge.plus")
                    Button("关闭",systemImage:"xmark.circle.fill"){m.arrival=nil}.labelStyle(.iconOnly).buttonStyle(.plain)
                }.padding(.horizontal,16).padding(.vertical,10).background(.ultraThinMaterial,in:Capsule())
                    .overlay(Capsule().stroke(.primary.opacity(0.10),lineWidth:0.5))
                    .shadow(color:.black.opacity(0.08),radius:8,y:3).padding(.top,12)
                    .task(id:arrival) {
                        do {try await Task.sleep(for:.seconds(5))} catch {return}
                        if m.arrival==arrival {m.arrival=nil}
                    }
            }
        }
        .task(id:m.selected) { await m.followSelection() }
        .onDisappear { m.releaseSnapshot() }
        .onChange(of:m.selected){_,_ in playing=false}
        .task(id:playing) {
            while playing {
                do {try await Task.sleep(for:.milliseconds(420))} catch {return}
                guard !Task.isCancelled, playing else {return}
                let next=(m.cursor ?? 0)+1
                if next<m.data.events.count {m.cursor=next} else {playing=false}
            }
        }
    }
}
// The menu reads the same bounded overview as the canvas. Its model does not
// decode event bodies, paths to files, prompts, or tool output.
enum DesktopRoute {
    case window, follow, task(String), notice(String,String), tab(String)
}

private struct MenuSnapshot: Decodable {
    struct Row: Decodable {
        struct Operations: Decodable {
            struct Build: Decodable { let ci, deployment: String? }
            struct Automation: Decodable {
                struct Checks: Decodable {
                    let ci, tests, build, deployment: String?
                    var failed: Bool { [ci, tests, build, deployment].contains("failure") }
                }
                let unmerged: Int?
                let checks, actions: Checks?
                var failed: Bool { (unmerged ?? 0) > 0 || checks?.failed == true || actions?.failed == true }
            }
            let automation: Automation?
            let conflicts, retries: Int?
            let waiting: Bool?
            let github: Build?
        }
        let id, title: String
        let active: Bool
        let stale: Bool?
        let ops: Operations?
        let signals: [String:[String]]?
    }
    struct Node: Decodable {
        let cluster, path, state: String
    }
    struct Cluster: Decodable { let key, id: String }
    struct Source: Decodable { let state: String; let usage: [MenuUsage]? }
    let rev: Int
    let rows: [Row]
    let clusters: [Cluster]
    let nodes: [Node]
    let sync: Source?
}

private struct MenuUsage: Decodable {
    struct Local: Decodable { let items: [MenuUsage] }
    let provider, unit, label: String
    let slot: Int?
    let remaining, asOf: Double
    let resetAt: Double?
    let deviceLabel: String?

    func display(at now: TimeInterval) -> String? {
        guard let tool = harnessTitles[provider], ["%", "USD", "CNY"].contains(unit),
              asOf <= now + 300, now - asOf < 900, (resetAt ?? .infinity) > now,
              remaining >= 0, remaining <= (unit == "%" ? 100 : 1e12) else { return nil }
        let percent = unit == "%"
        let minimum = percent ? 0.1 : 0.01
        let tiny = remaining > 0 && remaining < minimum
        let amount = (tiny ? minimum : remaining).formatted(.number.precision(.fractionLength(percent ? 0...1 : 2...2)))
        let value = (tiny ? "< " : "") + (unit == "USD" ? "US$" : unit == "CNY" ? "¥" : "") + amount + (percent ? "%" : "")
        let device = deviceLabel.map { " · " + $0.prefix(12) } ?? ""
        let account = slot.map { " · 账户 \($0)" } ?? ""
        return "\(tool)\(account) · \(label)    \(value)\(device)"
    }
}

private struct MenuPulse {
    struct Entry {
        let id, title: String
        let active, issue, done: Bool
    }
    let rev, active, stale, running: Int
    let recent: [Entry]
    let observed: Set<String>
    let paths: [String:Set<String>]
    let issues: Set<String>
    let source: String?
    let usage: [MenuUsage]

    init(_ snapshot: MenuSnapshot) {
        var active = 0, stale = 0, running = 0
        var issues = Set<String>()
        var entries = [Entry]()
        var current = [String:MenuSnapshot.Row]()
        let ids = Set(snapshot.clusters.map(\.id))
        for row in snapshot.rows {
            if row.stale == true { stale += 1; continue }
            if row.active { active += 1 }
            if ids.contains(row.id) { current[row.id] = row }
            if row.signals?.isEmpty == false { issues.insert(row.id) }
            if let op = row.ops, op.waiting == true || (op.conflicts ?? 0) > 0 ||
                (op.retries ?? 0) >= 5 || op.github?.ci == "failure" || op.github?.deployment == "failure" ||
                op.automation?.failed == true {
                issues.insert(row.id)
            }
        }
        let grouped = Dictionary(grouping: snapshot.nodes, by: \.cluster)
        for cluster in snapshot.clusters {
            guard let row = current[cluster.id] else { continue }
            var done = false
            for node in grouped[cluster.key] ?? [] {
                if node.state == "运行中" { running += 1 }
                if ["中断", "失败", "等待确认"].contains(node.state) { issues.insert(row.id) }
                if node.path == cluster.key + "/root" && node.state == "完成" { done = true }
            }
            let title = row.title.isEmpty ? "未命名任务" : String(row.title.prefix(48))
            entries.append(Entry(id: row.id, title: title, active: row.active,
                                 issue: issues.contains(row.id), done: done && !row.active))
        }
        self.active = active
        self.running = running
        self.issues = issues
        self.stale = stale
        self.recent = entries
        self.observed = Set(snapshot.rows.lazy.filter { $0.stale != true }.map(\.id))
        var paths = [String:Set<String>]()
        for row in snapshot.rows where row.stale != true {
            if let signals = row.signals { paths[row.id] = Set(signals.values.flatMap { $0 }) }
        }
        self.paths = paths
        self.rev = snapshot.rev
        self.source = snapshot.sync?.state
        self.usage = snapshot.sync?.usage ?? []
    }

    // No first-load, reconnected, stale, newly visible or replayed alerts.
    // A task disappearing from the top four is never evidence of completion.
    func notification(since previous: MenuPulse) -> (String,DesktopRoute)? {
        guard source == previous.source, source == nil || source == "已同步" else { return nil }
        var problems = issues.subtracting(previous.issues).intersection(previous.observed)
        for (id,nodes) in paths where previous.observed.contains(id) {
            if !nodes.isSubset(of: previous.paths[id] ?? []) { problems.insert(id) }
        }
        var done = 0
        for entry in recent {
            guard let old = previous.recent.first(where: { $0.id == entry.id }) else { continue }
            if entry.done && old.active && !entry.issue { done += 1 }
        }
        var parts = [String]()
        if !problems.isEmpty { parts.append("\(problems.count) 个任务需要关注") }
        if done > 0 { parts.append("\(done) 个任务已完成") }
        guard !parts.isEmpty else { return nil }
        var route = DesktopRoute.tab("attention")
        if problems.count == 1, done == 0, let task = problems.first {
            let changed = (paths[task] ?? []).subtracting(previous.paths[task] ?? [])
            if changed.count == 1, let node = changed.first, node.utf8.count <= 512 {
                route = .notice(task,node)
            } else { route = .task(task) }
        }
        return (parts.joined(separator: " · "),route)
    }
}

@MainActor final class ActivityMenu: NSObject, NSMenuDelegate, UNUserNotificationCenterDelegate {
    static let keepKey = "RelayComb.keepMenu." + Vault.scope
    private static let notifyKey = "RelayComb.notify." + Vault.scope
    var stays: Bool { UserDefaults.standard.bool(forKey: Self.keepKey) }
    private var alerts: Bool { UserDefaults.standard.bool(forKey: Self.notifyKey) }
    var open: ((DesktopRoute) -> Void)?
    private var item: NSStatusItem?
    private var pulse: MenuPulse?
    private var lastRoute: (UUID, DesktopRoute)?
    private var localUsage = [MenuUsage]()
    private var task: Task<Void,Never>?
    private var offline = false
    private var permissionNote = ""
    private var requesting = false

    func install() {
        guard item == nil else { return }
        let status = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        status.button?.imagePosition = .imageLeading
        status.button?.font = .monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        let menu = NSMenu()
        menu.delegate = self
        status.menu = menu
        item = status
        UNUserNotificationCenter.current().delegate = self
        render()
    }

    func remove() {
        task?.cancel()
        if let item { NSStatusBar.system.removeStatusItem(item) }
        item = nil
        open = nil
    }

    private func render() {
        let count = pulse?.active ?? 0
        let attention = pulse?.issues.count ?? 0
        let warning = offline || attention > 0 || (pulse?.stale ?? 0) > 0
        let icon = warning ? "exclamationmark.triangle" : "hexagon.fill"
        item?.button?.image = NSImage(systemSymbolName: icon, accessibilityDescription: "RelayComb")
        item?.button?.title = offline ? " —" : pulse == nil ? " …" :
            attention > 0 ? " \(count) · \(attention)" : " \(count)"
        item?.button?.toolTip = caption
    }

    private var caption: String {
        if offline { return "连接中断 · 等待同步" }
        guard let pulse else { return "正在读取任务…" }
        if let source = pulse.source, source != "已同步" { return "服务器 · " + source }
        return "\(pulse.active) 个活跃任务 · \(pulse.issues.count) 个需要关注"
    }

    func watch(_ address: String, ssh: Bool) {
        #if TEAM_PREVIEW
        // The standalone viewer remains the sole owner of the status item and notifications.
        guard item != nil else { return }
        #endif
        task?.cancel()
        lastRoute = nil
        pulse = nil
        localUsage = []
        offline = false
        render()
        guard let base = URL(string: address), base.scheme == "http", base.host == "127.0.0.1",
              let url = URL(string: address + "?@all:") else { return }
        task = Task { [weak self] in
            // Yield to the initial interactive canvas read.
            try? await Task.sleep(for: .seconds(1))
            var usageDue = Date.distantPast
            while !Task.isCancelled {
                guard let self else { return }
                await self.read(url)
                if !Task.isCancelled, !ssh, !self.offline, self.pulse != nil,
                   self.pulse?.source == nil, Date() >= usageDue {
                    usageDue = Date().addingTimeInterval(60)
                    await self.readUsage(base.appendingPathComponent("usage"))
                }
                do { try await Task.sleep(for: .seconds(5)) } catch { return }
            }
        }
    }

    private nonisolated static func fetch(_ request: URLRequest) async throws -> MenuPulse? {
        let (data, response) = try await URLSession.shared.data(for: request)
        try Task.checkCancellation()
        guard let http = response as? HTTPURLResponse, http.url == request.url else { throw URLError(.badServerResponse) }
        if http.statusCode == 304 { return nil }
        guard http.statusCode == 200 else { throw URLError(.badServerResponse) }
        return MenuPulse(try JSONDecoder().decode(MenuSnapshot.self, from: data))
    }

    private func read(_ url: URL) async {
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 6)
        if let pulse { request.setValue("\"\(pulse.rev)\"", forHTTPHeaderField: "If-None-Match") }
        do {
            guard let next = try await Self.fetch(request), !Task.isCancelled else { return }
            let previous = pulse
            pulse = next
            offline = false
            if next.source != nil { localUsage = [] }
            render()
            if alerts, let previous, let (text,route) = next.notification(since: previous) {
                let note = UNMutableNotificationContent()
                note.title = "RelayComb · 任务总览"
                note.body = text
                // Only aggregate counts may reach the lock screen.
                let ref = UUID()
                lastRoute = (ref,route)
                note.userInfo = ["route": ref.uuidString]
                let request = UNNotificationRequest(identifier: "RelayComb.overview", content: note, trigger: nil)
                do { try await UNUserNotificationCenter.current().add(request) }
                catch { permissionNote = "通知不可用，请检查系统设置。" }
            }
        } catch {
            guard !Task.isCancelled else { return }
            offline = true
            lastRoute = nil
            pulse = nil
            localUsage = []
            render()
        }
    }

    private func readUsage(_ url: URL) async {
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8)
        request.setValue("usage", forHTTPHeaderField: "X-RelayComb")
        let result = try? await PairAPI.send(request)
        guard !Task.isCancelled else { return }
        if let (data, response) = result, response.statusCode == 200,
           let local = try? JSONDecoder().decode(MenuUsage.Local.self, from: data) {
            localUsage = local.items
        } else { localUsage = [] }
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        func row(_ title: String, _ icon: String? = nil, _ route: DesktopRoute? = nil) {
            let entry = NSMenuItem(title: title, action: route == nil ? nil : #selector(navigate(_:)), keyEquivalent: "")
            if let icon { entry.image = NSImage(systemSymbolName: icon, accessibilityDescription: nil) }
            entry.target = self
            entry.representedObject = route
            menu.addItem(entry)
        }
        row("RelayComb", "hexagon.fill", .window)
        row(caption)
        if let pulse {
            if pulse.stale > 0 { row("\(pulse.stale) 个任务等待同步") }
            if !pulse.recent.isEmpty {
                menu.addItem(.separator())
                row("总览 · \(pulse.recent.count) 个任务 · \(pulse.running) 个运行中节点")
                for entry in pulse.recent {
                    row(entry.title, entry.issue ? "exclamationmark.circle" : entry.active ? "waveform" :
                            entry.done ? "checkmark.circle" : "circle", .task(entry.id))
                }
            }
            let now = Date().timeIntervalSince1970
            let usage = (pulse.source == nil ? localUsage : pulse.usage).compactMap { $0.display(at: now) }
            if !usage.isEmpty {
                menu.addItem(.separator())
                row("剩余额度")
                for line in usage.prefix(4) { row(line) }
            }
        }
        menu.addItem(.separator())
        row("切换活动跟随", "location.viewfinder", .follow)
        row("注意力中心", "bell.badge", .tab("attention"))
        row("效能与成本", "chart.xyaxis.line", .tab("insights"))
        row("历史与关键路径", "clock.arrow.circlepath", .tab("history"))
        row("工程交付", "shippingbox", .tab("delivery"))
        row("设备健康", "desktopcomputer", .tab("devices"))
        row("跨设备接力", "arrow.triangle.2.circlepath", .tab("continuity"))
        menu.addItem(.separator())
        let keep = menu.addItem(withTitle: "关闭窗口后驻留菜单栏", action: #selector(toggleKeep), keyEquivalent: "")
        keep.target = self
        keep.state = stays ? .on : .off
        let notify = menu.addItem(withTitle: requesting ? "正在申请通知权限…" : "总览异常与完成通知",
                                  action: requesting ? nil : #selector(toggleAlerts), keyEquivalent: "")
        notify.target = self
        notify.state = alerts ? .on : .off
        if !permissionNote.isEmpty { row(permissionNote) }
        menu.addItem(.separator())
        menu.addItem(withTitle: "退出 RelayComb", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
    }

    @objc private func navigate(_ sender: NSMenuItem) {
        if let route = sender.representedObject as? DesktopRoute { open?(route) }
    }
    @objc private func toggleKeep() {
        UserDefaults.standard.set(!stays, forKey: Self.keepKey)
        if !stays { open?(.window) }
    }
    @objc private func toggleAlerts() {
        guard !requesting else { return }
        permissionNote = ""
        if alerts {
            UserDefaults.standard.set(false, forKey: Self.notifyKey)
            UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: ["RelayComb.overview"])
            return
        }
        requesting = true
        Task {
            defer { requesting = false }
            let allowed = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert])
            UserDefaults.standard.set(allowed == true, forKey: Self.notifyKey)
            if allowed != true { permissionNote = "请在系统设置中允许 RelayComb 通知。" }
        }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
                                             willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list]
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                             withCompletionHandler completionHandler: @escaping () -> Void) {
        if response.actionIdentifier == UNNotificationDefaultActionIdentifier {
            let ref = response.notification.request.content.userInfo["route"] as? String
            Task { @MainActor [weak self] in
                guard let self else { return }
                if let (key,route) = lastRoute, key.uuidString == ref { open?(route) }
                else { open?(.tab("attention")) }
            }
        }
        completionHandler()
    }
}

enum StudioMode:String {
    case overview, task, inspector
}

// WKUserContentController retains its handler. Keep only a weak link back to WebKit.
@MainActor final class CanvasBridge:NSObject,ObservableObject,WKScriptMessageHandler {
    enum Action:String { case task, center, finish, toggle, recapOpen, multiTrack }
    @Published private(set) var headline = "RelayComb"
    @Published private(set) var subtitle = "连接中"
    @Published private(set) var hasAlert = false
    @Published private(set) var darkCanvas = false
    @Published private(set) var mode:StudioMode = .overview
    @Published private(set) var ready=false
    weak var view:CanvasWebView?
    private var requested:StudioMode?
    private var pending:DesktopRoute?

    func detach() {
        view = nil
        ready = false
        darkCanvas = false
    }

    func route(_ destination: DesktopRoute) {
        if case .window = destination { return }
        pending = destination
        if mode == .inspector { select(.overview) }
        dispatchPending()
    }

    private func dispatchPending() {
        guard ready, let view, let pending else { return }
        self.pending = nil
        switch pending {
        case .window: break
        case .follow:
            view.evaluateJavaScript("window.flowFollowLive?.(!window.flowIsFollowing?.())")
        case .task(let id):
            view.callAsyncJavaScript("window.flowFocusTask?.(id)", arguments: ["id": id], in: nil, in: .page, completionHandler: nil)
        case .notice(let id, let node):
            view.callAsyncJavaScript("window.flowFocusNotice?.(id,node)", arguments: ["id": id, "node": node], in: nil, in: .page, completionHandler: nil)
        case .tab(let tab):
            view.callAsyncJavaScript("window.flowOperationsOpen?.(tab)", arguments: ["tab": tab], in: nil, in: .page, completionHandler: nil)
        }
    }

    func select(_ value:StudioMode) {
        guard mode != value else {return}
        mode=value
        if value == .inspector {
            ready=false
            requested=nil
        } else if ready {
            show(value)
        } else {
            // A picker change can arrive during the first navigation.
            requested=value
        }
    }

    private func show(_ value:StudioMode) {
        view?.evaluateJavaScript("window.flowShowMode?.('\(value.rawValue)')")
    }

    func click(_ action:Action) {
        guard ready, mode != .inspector, let view else {return}
        if action == .task {view.window?.makeFirstResponder(view)}
        view.evaluateJavaScript("document.getElementById('\(action.rawValue)')?.click()")
    }

    func userContentController(_ controller:WKUserContentController, didReceive message:WKScriptMessage) {
        guard let view, message.webView === view, message.frameInfo.isMainFrame,
              message.name=="flowMode", mode != .inspector else {return}
        if let item=message.body as? [String:Any], let name=item["title"] as? String,
           let detail=item["detail"] as? String, let alert=item["alert"] as? Bool {
            let title=String(name.prefix(128)), note=String(detail.prefix(160))
            if headline != title {headline=title}
            if subtitle != note {subtitle=note}
            if hasAlert != alert {hasAlert=alert}
            if let dark = item["darkCanvas"] as? Bool, darkCanvas != dark { darkCanvas = dark }
            dispatchPending()
            return
        }
        guard let key=message.body as? String, let value=StudioMode(rawValue:key),
              value != .inspector else {return}
        if !ready {
            view.canvasReady()
            ready=true
        }
        if let requested {
            self.requested=nil
            if value != requested {show(requested)}
        } else if value != mode {
            mode=value
        }
    }
}

// Start an empty, non-persistent document while Python is preparing the URL.
// A given view takes exactly one real navigation, including across mode changes.
final class CanvasWebView: WKWebView {
    private var started = false
    private var lastInset: Int?
    var minimumTopInset: CGFloat = 0 {
        didSet { if minimumTopInset != oldValue { updateInset() } }
    }

    // WebKit reports a zero CSS safe-area on macOS, even under a native
    // toolbar. Send the measured inset once per change, including fullscreen.
    func canvasReady() {
        lastInset = -1
        updateInset()
    }
    override func layout() {
        super.layout()
        updateInset()
    }
    private func updateInset() {
        let inset = Int(max(safeAreaInsets.top, minimumTopInset).rounded())
        guard let lastInset, inset != lastInset else {return}
        self.lastInset = inset
        evaluateJavaScript("document.documentElement.style.setProperty('--mac-top','\(inset)px')")
    }
    func prepare() {
        guard !started else { return }
        loadHTMLString("<meta name='color-scheme' content='light dark'>",baseURL:nil)
    }
    func openIfReady(_ url:URL?) {
        guard !started, let url else {return}
        started = true
        load(URLRequest(url:url))
    }
}

struct RelayCombCanvas:NSViewRepresentable {
    let minimumTopInset: CGFloat
    let url:URL?
    let bridge:CanvasBridge
    func makeCoordinator()->CanvasBridge {bridge}
    func makeNSView(context:Context)->CanvasWebView {
        let config=WKWebViewConfiguration()
        config.applicationNameForUserAgent="RelayCombMac"
        config.websiteDataStore = .nonPersistent()
        config.userContentController.add(bridge,name:"flowMode")
        let view=CanvasWebView(frame:.zero,configuration:config)
        view.minimumTopInset = minimumTopInset
        view.allowsMagnification=false
        view.underPageBackgroundColor = .windowBackgroundColor
        bridge.view=view
        if url == nil {view.prepare()}
        view.openIfReady(url)
        return view
    }
    func updateNSView(_ view:CanvasWebView,context:Context) {
        view.minimumTopInset = minimumTopInset
        view.openIfReady(url)
    }
    static func dismantleNSView(_ view:CanvasWebView, coordinator:CanvasBridge) {
        view.configuration.userContentController.removeScriptMessageHandler(forName:"flowMode")
        if coordinator.view === view {coordinator.detach()}
        view.stopLoading()
        // Discard the document and its animation timers even during a transition.
        view.loadHTMLString("", baseURL:nil)
    }
}

private struct ServerInfo: Decodable {
    let host, transport, sync: String
    let port: Int
    let reporter, saved: Bool
}

private struct ServerForm: View {
    @ObservedObject var monitor: Monitor
    @Environment(\.dismiss) private var dismiss
    @State private var info: ServerInfo?
    @State private var problem = ""

    var body: some View {
        VStack(spacing:0) {
            HStack {
                Text("设备配对与同步").font(.headline)
                Spacer()
                Button("完成") {dismiss()}.keyboardShortcut(.cancelAction)
            }.padding(.horizontal,24).padding(.top,18)
            ScrollView {
                if let info {
                    ConnectionPanel(host:info.host,port:info.port,saved:info.saved,status:info.sync,
                                    reporter:info.reporter,transport:info.transport,connect:apply)
                        .padding(.horizontal,32).padding(.vertical,14)
                } else if !problem.isEmpty {
                    Text(problem).padding(26)
                } else { ProgressView().padding(36) }
            }
        }.frame(width:424,height:506)
        .presentationBackground(.ultraThinMaterial)
        .task {
            do {info=try JSONDecoder().decode(ServerInfo.self,from:try await request(nil))}
            catch {problem="当前采集器不可用，请重新打开 RelayComb。"}
        }
    }

    private func request(_ body: Data?) async throws -> Data {
        guard !monitor.url.isEmpty,let url=URL(string:monitor.url+"connection") else {throw URLError(.badURL)}
        var req=URLRequest(url:url,cachePolicy:.reloadIgnoringLocalCacheData,timeoutInterval:10)
        req.setValue("settings",forHTTPHeaderField:"X-RelayComb")
        if let body {
            req.httpMethod="POST"
            req.setValue("application/json",forHTTPHeaderField:"Content-Type")
            req.httpBody=body
        }
        return try await PairAPI.send(req).0
    }

    private func apply(_ server:Server, _ input:String) async throws {
        let same = info?.host==server.host && info?.port==server.port
        let ssh = same && info?.transport=="SSH"
        var key = input
        if key.isEmpty && !ssh {
            key = await Task.detached { Vault.localViewer(server) }.value ?? ""
        }
        try Task.checkCancellation()
        guard !key.isEmpty || (ssh && info?.saved==true) else {
            throw PairFailure("此地址还没有查看权限，请配对或导入查看文件。")
        }
        let session = !ssh
        let body=try JSONSerialization.data(withJSONObject:["host":server.host,"port":server.port,
                                               "token":key,"save":true,"sessionOnly":session])
        let data=try await request(body)
        let result=try JSONSerialization.jsonObject(with:data) as? [String:Any]
        guard result?["devices"] is Int else {
            throw PairFailure(result?["error"] as? String ?? "无法验证此服务器。")
        }
        monitor.pick("");monitor.releaseSnapshot();monitor.sourceGeneration += 1
        monitor.status="正在同步服务器…";monitor.directory="";monitor.query=""
        if session {
            do {try Vault.put(key,for:server)}
            catch {throw PairFailure("当前连接已生效，钥匙串未保存。请解锁并再次连接。")}
            UserDefaults.standard.set(server.origin,forKey:Vault.activeKey)
        } else {UserDefaults.standard.removeObject(forKey:Vault.activeKey)}
        dismiss()
    }
}

private struct WindowModeReader: NSViewRepresentable {
    @Binding var fullScreen: Bool

    final class Reader: NSView {
        var changed: ((Bool) -> Void)?

        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            let center = NotificationCenter.default
            for name in [NSWindow.didEnterFullScreenNotification, NSWindow.didExitFullScreenNotification] {
                center.removeObserver(self, name: name, object: nil)
                if let window {
                    center.addObserver(self, selector: #selector(refresh), name: name, object: window)
                }
            }
            // State restoration can attach the view to an already full-screen window.
            DispatchQueue.main.async { [weak self] in self?.refresh() }
        }

        @objc private func refresh() {
            if let window { changed?(window.styleMask.contains(.fullScreen)) }
        }
    }
    func makeNSView(context: Context) -> Reader {
        let reader = Reader()
        reader.changed = { fullScreen = $0 }
        return reader
    }
    func updateNSView(_ view: Reader, context: Context) {}
}

#if TEAM_PREVIEW
extension View {
    func trackTeamFullscreen(_ value: Binding<Bool>) -> some View {
        background { WindowModeReader(fullScreen: value) }
    }

    @ViewBuilder func teamBarButtons() -> some View {
        #if compiler(>=6.2)
        if #available(macOS 26, *) {
            buttonStyle(.glass).buttonBorderShape(.capsule)
        } else {
            buttonStyle(.bordered).buttonBorderShape(.capsule)
        }
        #else
        buttonStyle(.bordered).buttonBorderShape(.capsule)
        #endif
    }
}
#endif

struct Studio:View {
    #if TEAM_PREVIEW
    let returnToTeam: () -> Void
    private var workbenchButton: some View {
        Button("工作台", systemImage: "rectangle.3.group", action: returnToTeam)
            .labelStyle(.titleAndIcon)
            .keyboardShortcut("1")
            .help("返回团队工作台 (⌘1)")
    }
    #endif
    @State private var fullScreen = false
    private var canvasBar: Bool { fullScreen && !inspector && !solidBar }
    private let barHeight: CGFloat = 52
    @State private var showServer = false
    @State private var startupAttempt = 0
    @ObservedObject var m: Monitor
    @ObservedObject var bridge: CanvasBridge
    @Environment(\.openWindow) private var openWindow
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.colorSchemeContrast) private var contrast
    private var solidBar: Bool { reduceTransparency || contrast == .increased }
    private var inspector:Bool {bridge.mode == .inspector}
    private var surface:some View {
        ZStack {
            if inspector && !m.url.isEmpty {
                Dashboard(m:m)
            } else if m.collectorStarted {
                let url = m.url.isEmpty ? nil : URL(string:m.url+(bridge.mode == .task ? "#task":""))
                RelayCombCanvas(minimumTopInset:canvasBar ? barHeight : 0,url:url,bridge:bridge).id(m.sourceGeneration)
                    .ignoresSafeArea(.container, edges: .top)
                    .opacity(m.url.isEmpty ? 0 : 1)
                    .accessibilityHidden(m.url.isEmpty)
                    .allowsHitTesting(!m.url.isEmpty)
            }
            if m.url.isEmpty {
                VStack(spacing:16) {
                    if !m.startFailed {ProgressView()}
                    Text(m.status)
                    if m.startFailed {Button("重试"){startupAttempt += 1}}
                }.frame(maxWidth:.infinity,maxHeight:.infinity)
            }
        }
        .frame(minWidth:1040,minHeight:680)
    }
    @ViewBuilder private func barIcon(_ symbol: String) -> some View {
        if canvasBar {
            let icon = Image(systemName: symbol).font(.system(size: 15, weight: .medium))
                .frame(width: 36, height: 36)
                .contentShape(Circle())
            #if compiler(>=6.2)
            if #available(macOS 26, *) {
                icon.glassEffect(.regular.interactive(), in: Circle())
            } else {
                icon.background(.thinMaterial, in: Circle())
            }
            #else
            icon.background(.thinMaterial, in: Circle())
            #endif
        } else {
            Image(systemName: symbol)
        }
    }

    @ViewBuilder private var navigationButton: some View {
        if bridge.mode == .task {
            Button { bridge.select(.overview) } label: { barIcon("chevron.left") }
                .accessibilityLabel("返回总览").help("返回总览")
        } else {
            Button { bridge.click(.task) } label: { barIcon("line.3.horizontal") }
                .accessibilityLabel("选择对话")
                .keyboardShortcut("k").help("搜索或选择对话 (⌘K)")
                .disabled(!bridge.ready)
        }
    }

    private var modePicker: some View {
        Picker("视图",selection:Binding(get:{bridge.mode},set:bridge.select)) {
            Text("总览").tag(StudioMode.overview)
            Text("对话").tag(StudioMode.task)
            Text("检查器").tag(StudioMode.inspector)
        }
        .pickerStyle(.segmented).labelsHidden().frame(minWidth:230)
        .disabled(m.url.isEmpty)
    }

    private var recapButton: some View {
        Button(action:{bridge.click(.recapOpen)}) {
            barIcon("waveform").overlay(alignment:.topTrailing) {
                if bridge.hasAlert {
                    Circle().fill(.red).frame(width:6,height:6)
                        .offset(x: canvasBar ? -3 : 4, y: canvasBar ? 3 : -2)
                }
            }
        }
        .help("任务回顾与交付核对").accessibilityLabel("任务回顾")
        .disabled(!bridge.ready)
    }

    private var moreMenu: some View {
        Menu {
            if !inspector {
                if bridge.mode == .task {
                    Button("选择对话",systemImage:"text.magnifyingglass"){bridge.click(.task)}
                        .keyboardShortcut("k")
                }
                Button("切换活动跟随",systemImage:"location.viewfinder"){bridge.route(.follow)}
                Button("多轨回放",systemImage:"timeline.selection"){bridge.click(.multiTrack)}
                Button("回到主节点",systemImage:"scope"){bridge.click(.center)}
                Button("切换画布外观",systemImage:"circle.lefthalf.filled"){bridge.click(.finish)}
                Button("活动侧栏",systemImage:"sidebar.right"){bridge.click(.toggle)}
                    .keyboardShortcut("i",modifiers:[.command,.option])
                Divider()
            }
            Button("注意力中心",systemImage:"bell.badge"){bridge.route(.tab("attention"))}
                .keyboardShortcut("a",modifiers:[.option,.command])
                .disabled(m.url.isEmpty)
            Button("设备配对与同步",systemImage:"server.rack"){showServer=true}
                .keyboardShortcut(",",modifiers:.command)
                .disabled(m.url.isEmpty || m.remote)
            Button("打开 Web",systemImage:"safari"){
                if let url=URL(string:m.url) {NSWorkspace.shared.open(url)}
            }.disabled(m.url.isEmpty).help("在浏览器中打开")
        } label: { barIcon("ellipsis") }
        .menuIndicator(.hidden).help("更多操作").accessibilityLabel("更多操作")
    }

    // In full screen AppKit draws a separate opaque toolbar above the canvas,
    // even when the window's own title bar is transparent. Reuse its controls
    // in the content layer so the material can sample the live WebKit view.
    private var fullScreenBar: some View {
        HStack(spacing: 12) {
            HStack(spacing: 10) {
                navigationButton
                VStack(alignment: .leading, spacing: 1) {
                    Text(bridge.headline).font(.headline)
                    Text(bridge.subtitle).font(.caption).foregroundStyle(.secondary)
                }
                .lineLimit(1)
                .truncationMode(.tail)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            modePicker.fixedSize().tint(.secondary)
            HStack(spacing: 8) {
                #if TEAM_PREVIEW
                workbenchButton.teamBarButtons()
                #endif
                recapButton
                moreMenu.menuStyle(.button)
            }
            .frame(maxWidth: .infinity, alignment: .trailing)
        }
        .buttonStyle(.plain)
        .controlSize(.large)
        .padding(.horizontal, 12)
        .frame(height: barHeight)
    }

    private var windowContent:some View {
        surface
            .background { WindowModeReader(fullScreen: $fullScreen) }
            .overlay {
                GeometryReader { proxy in
                    let inset = proxy.safeAreaInsets.top
                    let top = canvasBar ? max(inset, barHeight) : inset
                    let tint = Color(nsColor: .windowBackgroundColor)
                    let matched = inspector || !bridge.ready || bridge.darkCanvas == (scheme == .dark)
                    if top > 0 {
                        if solidBar {
                            tint.frame(height: top).offset(y: -inset)
                        } else if !inspector {
                            // Only the canvas is blurred. Both toolbar layouts
                            // keep the controls above this noninteractive layer.
                            Rectangle().fill(.ultraThinMaterial)
                                .overlay(tint.opacity(matched ? 0.08 : 0.66))
                                .mask(LinearGradient(stops: [
                                    .init(color: .black, location: 0),
                                    .init(color: .black.opacity(matched ? 0.76 : 1), location: 0.60),
                                    .init(color: .clear, location: 1)
                                ], startPoint: .top, endPoint: .bottom))
                                .frame(height: top + 6).offset(y: -inset)
                        }
                    }
                }
                .allowsHitTesting(false)
                .accessibilityHidden(true)
            }
            .overlay(alignment: .top) {
                if canvasBar {
                    VStack(spacing: 0) {
                        fullScreenBar
                        Spacer(minLength: 0)
                    }
                    .ignoresSafeArea(.container, edges: .top)
                }
            }
            .toolbarBackground(inspector && !solidBar ? .automatic : .hidden, for: .windowToolbar)
    }
    var body:some View {
        windowContent
            .navigationTitle(inspector ? "RelayComb" : bridge.headline)
            .navigationSubtitle(inspector ? "检查器" : bridge.subtitle)
            .animation(reduceMotion ? nil : .easeOut(duration:0.16),value:inspector)
            .toolbar(canvasBar ? .hidden : .automatic, for: .windowToolbar)
            .toolbar {
                if !inspector {
                    ToolbarItem(placement:.navigation) { navigationButton }
                }
                ToolbarItem(placement:.principal) { modePicker }
                #if TEAM_PREVIEW
                ToolbarItem(placement:.primaryAction) { workbenchButton }
                #endif
                ToolbarItemGroup(placement:.primaryAction) {
                    if !inspector { recapButton }
                    moreMenu
                }
            }
            .sheet(isPresented:$showServer) { ServerForm(monitor:m) }
            .task(id:startupAttempt) { await m.start() }
            #if TEAM_PREVIEW
            .onDisappear { m.stop() }
            #else
            .onAppear {
                m.menu.open = { [openWindow, bridge] route in
                    NSApp.activate(ignoringOtherApps: true)
                    openWindow(id: "main")
                    bridge.route(route)
                }
            }
            .onDisappear {
                if !m.menu.stays { m.stop() }
            }
            #endif
    }
}

@MainActor final class Delegate: NSObject, NSApplicationDelegate {
    let monitor = Monitor()
    let bridge = CanvasBridge()
    func applicationDidFinishLaunching(_ notification: Notification) {
        monitor.menu.install()
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        !monitor.menu.stays
    }
    func applicationWillTerminate(_ notification: Notification) {
        monitor.stop()
        monitor.menu.remove()
    }
}

#if RELAYCOMB_UPDATES
@MainActor final class AppUpdates: ObservableObject {
    private let controller = SPUStandardUpdaterController(
        startingUpdater: true, updaterDelegate: nil, userDriverDelegate: nil
    )
    @Published private(set) var canCheck = false
    @Published private(set) var automatic = false
    @Published private(set) var downloads = false

    init() {
        let updater = controller.updater
        updater.publisher(for: \.canCheckForUpdates).assign(to: &$canCheck)
        updater.publisher(for: \.automaticallyChecksForUpdates).assign(to: &$automatic)
        updater.publisher(for: \.automaticallyDownloadsUpdates).assign(to: &$downloads)
    }

    func check() { controller.checkForUpdates(nil) }
    func setChecks(_ enabled: Bool) { controller.updater.automaticallyChecksForUpdates = enabled }
    func setDownloads(_ enabled: Bool) { controller.updater.automaticallyDownloadsUpdates = enabled }
}
#endif

#if !TEAM_PREVIEW
@main struct RelayComb: App {
    @NSApplicationDelegateAdaptor(Delegate.self) var delegate
    #if RELAYCOMB_UPDATES
    @StateObject private var updates = AppUpdates()
    #endif
    var body: some Scene {
        Window("RelayComb", id: "main") {
            Studio(m: delegate.monitor, bridge: delegate.bridge)
        }.windowToolbarStyle(.unified).defaultSize(width:1320,height:850)
        #if RELAYCOMB_UPDATES
        .commands {
            CommandGroup(after: .appInfo) {
                Button("检查更新…", action: updates.check).disabled(!updates.canCheck)
                Menu("自动更新") {
                    Toggle("自动检查更新", isOn: Binding(get: {updates.automatic}, set: updates.setChecks))
                    Toggle("自动下载并在退出时安装", isOn: Binding(get: {updates.downloads}, set: updates.setDownloads))
                        .disabled(!updates.automatic)
                }
            }
        }
        #endif
    }
}
#endif
