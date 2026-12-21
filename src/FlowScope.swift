import WebKit
import Combine
import SwiftUI
import AppKit
import UniformTypeIdentifiers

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
    @Published var url=""
    @Published var sourceGeneration=0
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
        let dir=URL(fileURLWithPath:env["FLOWSCOPE_CONFIG_DIR"] ?? NSHomeDirectory()+"/.config/flowscope")
        if FileManager.default.fileExists(atPath:dir.appendingPathComponent("reporter.json").path) {return false}
        if !(env["FLOWSCOPE_SSH"] ?? "").isEmpty {return true}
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
        let process = Process(), input = Pipe(), output = Pipe()
        guard let py=["/opt/homebrew/bin/python3","/usr/local/bin/python3","/usr/bin/python3"].first(where:{FileManager.default.isExecutableFile(atPath:$0)}),let script=Bundle.main.path(forResource:"monitor",ofType:"py") else{status="缺少 Python 3 或采集器";return}
        process.executableURL=URL(fileURLWithPath:py)
        process.arguments=["-I","-B",script,"--native"]
        process.standardInput=input
        process.standardOutput=output
        do { try process.run() } catch { status=error.localizedDescription; return }
        child=process
        control=input.fileHandleForWriting
        let reader=output.fileHandleForReading
        let bytes=await Task.detached { reader.availableData }.value
        guard child === process, !Task.isCancelled else { return }
        let address=String(decoding:bytes,as:UTF8.self).trimmingCharacters(in:.whitespacesAndNewlines)
        guard address.hasPrefix("http://127.0.0.1:") else {
            stop()
            status="采集器启动失败，请检查 Python 3"
            return
        }
        url=address
    }
    func stop() {
        // The local collector shuts down on EOF, including its SSH pipe.
        try? control?.close()
        control=nil
        child=nil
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
    private func refresh() async {
        let key=selected
        guard !url.isEmpty,let endpoint=URL(string:url+"?"+key) else{return}
        do {
            var req=URLRequest(url:endpoint,cachePolicy:.reloadIgnoringLocalCacheData,timeoutInterval:6)
            if data.rev>0{req.setValue("\"\(data.rev)\"",forHTTPHeaderField:"If-None-Match")}
            let (bytes,res)=try await URLSession.shared.data(for:req)
            guard !Task.isCancelled,key==selected else{return}
            if (res as? HTTPURLResponse)?.statusCode==304{return}
            let snap=try JSONDecoder().decode(Snapshot.self,from:bytes)
            if !directory.isEmpty && !snap.rows.contains(where:{$0.cwd==directory}){directory=""}
            if let old=current, let updated=snap.rows.first(where:{$0.id==key}),
                !data.nodes.isEmpty, old.stale != true, updated.stale != true,
                updated.count > old.count, status != "查看端连接中断" {
                let known=Set(data.nodes.map(\.path))
                let joined=snap.nodes.filter{!known.contains($0.path) && $0.path != "/root"}
                if let first=joined.first {
                    let name=first.nick.isEmpty ? label(first.path) : first.nick
                    arrival=joined.count == 1 ? name+" 已加入" : name+" 等 \(joined.count) 位 Agent 已加入"
                }
            }
            data=snap
            if let sync=snap.sync {status=(sync.mode=="hybrid" ? "本机 + 服务器":"服务器")+" · "+sync.state}
            else {status=remote ? "SSH 已连接":"本地已连接"}
            reconcile()
        }catch{if Task.isCancelled{return};status="查看端连接中断"}
    }
}
struct Graph:View {
    @ObservedObject var m:Monitor
    let events:[Event]
    let playing:Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var began=Date.distantPast
    @State private var frozen:TimeInterval=0
    var body:some View {
        let nodes=m.data.nodes.filter{m.cursor==nil || $0.start <= (events.last?.time ?? "")}
        let depth={ (a:Agent) in max(0,a.path.split(separator:"/").count-1) }
        let levels=Dictionary(grouping:nodes,by:depth)
        let height=CGFloat(levels.values.map{$0.count}.max() ?? 1)*132+20
        let width=CGFloat((levels.keys.max() ?? 0)+1)*282-46
        let link=m.highlighted ?? events.last
        let moving=playing || m.cursor==nil
        let point={ (n:Agent) -> CGPoint in
            let column=levels[depth(n)] ?? []
            let i=column.firstIndex{$0.id==n.id} ?? 0
            return CGPoint(x:118+CGFloat(depth(n))*282,y:height/2+CGFloat(2*i-column.count+1)*66)
        }
        GeometryReader{box in
            ScrollView([.horizontal,.vertical]){
                ZStack(alignment:.topLeading){
                    TimelineView(.animation(minimumInterval:1.0/30,paused:reduceMotion || !moving)){ timeline in
                    let phase=min(1.0,max(0.0,(moving ? timeline.date.timeIntervalSince(began):frozen)/0.72))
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
                        for n in nodes {
                            let parent=String(n.path.prefix(upTo:n.path.lastIndex(of:"/") ?? n.path.startIndex))
                            if let a=nodes.first(where:{$0.path==parent}){draw(point(a),point(n),teal.opacity(0.68),false)}
                        }
                        if let e=link,let a=nodes.first(where:{$0.path==e.src}),let b=nodes.first(where:{$0.path==e.dst}){draw(point(a),point(b),.orange,true)}
                        if !reduceMotion, phase<1,let e=link,let a=nodes.first(where:{$0.path==e.src}){
                            let p=point(a)
                            let rect=CGRect(x:p.x-99,y:p.y-54,width:198,height:108).insetBy(dx:-8*phase,dy:-8*phase)
                            context.stroke(Path(roundedRect:rect,cornerRadius:18),with:.color(Color.orange.opacity(1-phase)),lineWidth:3)
                        }
                    }}
                    .onChange(of:events.count){_,_ in began=Date();frozen=0}
                    .onChange(of:moving){_,running in
                        if running {began=Date().addingTimeInterval(-frozen)} else {frozen=Date().timeIntervalSince(began)}
                    }
                    ForEach(nodes){ n in
                        let root=n.path=="/root"
                        let own=events.filter{$0.src==n.path && $0.dst.isEmpty}
                        let last=own.last?.kind ?? ""
                        let quiet=n.state=="运行中" && Date().timeIntervalSince(iso.date(from:n.last) ?? Date())>300
                        let stale=m.current?.stale==true && n.state=="运行中"
                        let state=m.cursor==nil ? (stale ? "待同步":quiet ? "静默":n.state) : (["完成","中断","失败"].contains(last) ? last:"运行中")
                        Button {
                            m.focus=m.focus==n.path ? "":n.path;m.highlighted=nil
                        }label:{
                            VStack(alignment:.leading,spacing:8){
                                HStack{Text(n.role?.isEmpty == false ? (n.role ?? "") : (root ? "主控":"子 Agent")).font(.caption).lineLimit(1).opacity(0.8);Spacer();Text("● "+state).font(.caption).foregroundStyle(state=="运行中" ? Color.orange:(root ? .mint:teal))}
                                Text(n.nick.isEmpty ? label(n.path) : n.nick).font(.headline).lineLimit(1).minimumScaleFactor(0.7)
                                Text("\(n.model)  ·  \(own.filter{$0.kind=="工具"}.count) 工具").font(.caption).opacity(0.8)
                            }.padding(14).frame(width:192,height:102).foregroundStyle(root ? Color.white:Color.primary).background(root ? ink:Color(nsColor:.controlBackgroundColor),in:RoundedRectangle(cornerRadius:14)).overlay(RoundedRectangle(cornerRadius:14).stroke(m.focus==n.path ? Color.mint:Color.secondary.opacity(0.2),lineWidth:m.focus==n.path ? 3:1)).shadow(color:.black.opacity(0.06),radius:5,y:3)
                        }.buttonStyle(.plain).position(point(n)).help(n.path)
                    }
                }.frame(width:width,height:height).frame(minWidth:box.size.width,minHeight:box.size.height)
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
    let pulse=Timer.publish(every:0.42,on:.main,in:.common).autoconnect()
    var sidebar:some View {
        VStack(alignment:.leading,spacing:12){
            Picker("来源",selection:$m.runtime){
                Text("全部").tag("")
                Text("Codex").tag("codex")
                Text("Claude").tag("claude")
            }.labelsHidden().pickerStyle(.segmented)
            Picker("项目",selection:$m.directory){
                Text("全部项目").tag("")
                ForEach(Set(m.data.rows.map(\.cwd)).filter{!$0.isEmpty}.sorted(),id:\.self){dir in
                    Text(dir).tag(dir)
                }
            }.labelsHidden()
            TextField("搜索会话或任务",text:$m.query).textFieldStyle(.roundedBorder)
            HStack{Text("任务 · \(m.rows.count)").bold();Spacer();Toggle("仅多 Agent",isOn:$m.multi).toggleStyle(.checkbox)}
            List(m.rows,selection:Binding<String?>(
                get:{m.selected.isEmpty ? nil : m.selected},
                set:{if let key=$0 {m.pick(key)}}
            )){r in
                VStack(alignment:.leading,spacing:5){
                    HStack(spacing:5) {
                        Image(r.runtime=="claude" ? "claude" : "codex").resizable().frame(width:16,height:16).accessibilityHidden(true)
                        Text((r.runtime=="claude" ? "Claude · ":"Codex · ")+(r.deviceLabel ?? r.project)+(r.stale==true ? " · 上次快照":""))
                            .font(.caption.bold()).foregroundStyle(.secondary).lineLimit(1)
                    }
                    Text(r.title).lineLimit(2)
                    Text("\(stamp(r.start,true))　·　\(r.count) Agent")
                        .font(.caption).foregroundStyle(.secondary)
                }
                .padding(.vertical,5).tag(r.id).help(r.cwd+"\n"+r.title)
            }
            .listStyle(.sidebar)
            .scrollContentBackground(.hidden)
            .padding(.horizontal,-10)
            .accessibilityLabel("对话列表")
        }.padding(14).onChange(of:m.runtime){_,_ in m.reconcile()}.onChange(of:m.directory){_,_ in m.reconcile()}.onChange(of:m.query){_,_ in m.reconcile()}.onChange(of:m.multi){_,_ in m.reconcile()}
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
                        Text("\(r.count) Agent     ·     \(ev.filter{!$0.dst.isEmpty}.count) 通信     ·     \(ev.filter{$0.kind=="工具"}.count) 工具调用").monospacedDigit()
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
                }.padding(.horizontal,16).padding(.vertical,10).background(.regularMaterial,in:Capsule()).padding(.top,12)
                    .task(id:arrival) {
                        do {try await Task.sleep(for:.seconds(5))} catch {return}
                        if m.arrival==arrival {m.arrival=nil}
                    }
            }
        }
        .task(id:m.selected) { await m.followSelection() }
        .onDisappear { m.releaseSnapshot() }
        .onChange(of:m.selected){_,_ in playing=false}.onReceive(pulse){_ in
            if playing{let next=(m.cursor ?? 0)+1;if next<m.data.events.count{m.cursor=next}else{playing=false}}
        }
    }
}
enum StudioMode:String {
    case overview, task, inspector
}

// WKUserContentController retains its handler. Keep only a weak link back to WebKit.
@MainActor final class CanvasBridge:NSObject,ObservableObject,WKScriptMessageHandler {
    enum Action:String { case task, center, finish, toggle }
    @Published private(set) var mode:StudioMode = .overview
    @Published private(set) var ready=false
    weak var view:WKWebView?
    private var requested:StudioMode?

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
              message.name=="flowMode", mode != .inspector,
              let key=message.body as? String, let value=StudioMode(rawValue:key),
              value != .inspector else {return}
        if !ready {ready=true}
        if let requested {
            self.requested=nil
            if value != requested {show(requested)}
        } else if value != mode {
            mode=value
        }
    }
}

struct FlowCanvas:NSViewRepresentable {
    let url:URL
    let bridge:CanvasBridge
    func makeCoordinator()->CanvasBridge {bridge}
    func makeNSView(context:Context)->WKWebView {
        let config=WKWebViewConfiguration()
        config.applicationNameForUserAgent="FlowScopeMac"
        config.websiteDataStore = .nonPersistent()
        config.userContentController.add(bridge,name:"flowMode")
        let view=WKWebView(frame:.zero,configuration:config)
        view.allowsMagnification=false
        view.underPageBackgroundColor = .windowBackgroundColor
        bridge.view=view
        view.load(URLRequest(url:url))
        return view
    }
    func updateNSView(_ view:WKWebView,context:Context){}
    static func dismantleNSView(_ view:WKWebView, coordinator:CanvasBridge) {
        view.configuration.userContentController.removeScriptMessageHandler(forName:"flowMode")
        if coordinator.view === view {coordinator.view=nil}
        view.stopLoading()
        // Discard the document and its animation timers even during a transition.
        view.loadHTMLString("", baseURL:nil)
    }
}

private struct ServerInfo: Decodable {
    let host, transport: String
    let port: Int
    let reporter, saved: Bool
}

private struct ServerForm: View {
    @ObservedObject var monitor: Monitor
    @Environment(\.dismiss) private var dismiss
    @State private var address = ""
    @State private var port = "443"
    @State private var key = ""
    @State private var message = ""
    @State private var success = false
    @State private var working = false
    @State private var cloudBusy = false
    @State private var current: ServerInfo?
    @State private var operation: Task<Void, Never>?
    private var same: Bool {
        current?.saved == true && current?.host == address.lowercased() && current?.port == Int(port)
    }
    private var transport: String {
        if same { return current?.transport ?? "HTTPS" }
        return ["127.0.0.1", "::1"].contains(address) ? "本机回环" : "HTTPS"
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 17) {
            HStack(spacing: 12) {
                Image(systemName:"server.rack").font(.title).foregroundStyle(.tint)
                VStack(alignment: .leading, spacing: 3) {
                    Text("服务器连接").font(.title2.bold())
                    Text(current?.reporter == true ? "本机已配置上报，仅显示服务器收到的快照。" : "使用查看密钥连接 FlowScope 服务器。")
                        .font(.callout).foregroundStyle(.secondary)
                }
                Spacer()
            }
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 12) {
                    VStack(alignment: .leading) {
                        Text("服务器地址")
                        TextField("域名或 IP", text:$address)
                    }
                    VStack(alignment: .leading) {
                        Text("服务端口")
                        TextField("443", text:$port).monospacedDigit()
                    }.frame(width:92)
                }
                Label(transport == "SSH" ? "通过本机 SSH 隧道访问此地址" : "连接方式 · " + transport,
                      systemImage:transport == "SSH" ? "lock.shield" : "network")
                    .font(.caption).foregroundStyle(.secondary)
                Divider()
                Text("查看密钥")
                HStack {
                    SecureField(same ? "留空使用已保存的密钥" : "reader.json 中的 token", text:$key)
                    Button("导入文件…") { importKey() }
                }
            }.textFieldStyle(.roundedBorder).controlSize(.large).disabled(working || cloudBusy)
            if current != nil {
                CloudControls(host:$address,port:$port,busy:$cloudBusy,onImport:{key=""})
                    .disabled(working)
            }
            HStack {
                if working { ProgressView().controlSize(.small) }
                if !message.isEmpty {
                    Label(message, systemImage:success ? "checkmark.circle.fill":"exclamationmark.circle")
                        .foregroundStyle(success ? Color.green : Color.orange).font(.callout).fixedSize(horizontal:false,vertical:true)
                } else {
                    Text("更改查看地址不会修改上报目的地。").font(.callout).foregroundStyle(.secondary)
                }
            }.frame(minHeight:22)
            HStack {
                Button("测试连接") { connect(false) }.disabled(working || cloudBusy)
                Spacer()
                Button("取消") { dismiss() }.keyboardShortcut(.cancelAction).disabled(working)
                Button("连接并保存") { connect(true) }.keyboardShortcut(.defaultAction).disabled(working || cloudBusy)
            }
        }
        .padding(25).frame(width:470)
        .interactiveDismissDisabled(working)
        .task {
            working=true
            defer { working=false }
            do {
                let data = try await request(nil)
                let info = try JSONDecoder().decode(ServerInfo.self, from:data)
                current=info
                address=info.host
                port=String(info.port)
            } catch { message="当前连接不支持配置，请检查采集器。" }
        }
        .onChange(of:address) { _,_ in message="" }
        .onChange(of:port) { _,_ in message="" }
        .onChange(of:key) { _,_ in message="" }
        .onDisappear { operation?.cancel(); key="" }
    }
    private func importKey() {
        let panel=NSOpenPanel()
        panel.allowedContentTypes=[.json]
        panel.canChooseDirectories=false
        guard panel.runModal() == .OK, let url=panel.url else {return}
        guard let size=try? url.resourceValues(forKeys:[.fileSizeKey]).fileSize, size<=8192,
              let data=try? Data(contentsOf:url),
              let json=try? JSONSerialization.jsonObject(with:data) as? [String:Any],
              json["device"] == nil, let token=json["token"] as? String, token.count==43
        else { success=false; message="请选择查看端 reader.json，无需上报密钥。";return }
        key=token
    }
    private func request(_ body: Data?) async throws -> Data {
        guard !monitor.url.isEmpty, let url=URL(string:monitor.url+"connection") else {throw URLError(.badURL)}
        var request=URLRequest(url:url,cachePolicy:.reloadIgnoringLocalCacheData,timeoutInterval:10)
        request.setValue("settings",forHTTPHeaderField:"X-FlowScope")
        if let body {
            request.httpMethod="POST"
            request.setValue("application/json",forHTTPHeaderField:"Content-Type")
            request.httpBody=body
        }
        let (data, _)=try await URLSession.shared.data(for:request)
        return data
    }
    private func connect(_ save:Bool) {
        guard !cloudBusy, !working else {return}
        guard let number=Int(port), (1...65535).contains(number), !address.isEmpty else {
            success=false; message="请输入服务器地址和有效端口。";return
        }
        working=true; success=false; message=""
        operation = Task {
            defer { working=false }
            do {
                let body=try JSONSerialization.data(withJSONObject:["host":address,"port":number,"token":key,"save":save])
                let data=try await request(body)
                let result=try JSONSerialization.jsonObject(with:data) as? [String:Any]
                if Task.isCancelled {return}
                guard let count=result?["devices"] as? Int else {
                    message=result?["error"] as? String ?? "连接失败，原配置未变。"; return
                }
                success=true;message="已连接，收到 \(count) 台设备的快照。"
                if save {
                    monitor.pick("")
                    monitor.releaseSnapshot()
                    monitor.sourceGeneration += 1
                    monitor.status="正在同步服务器…"
                    monitor.directory="";monitor.query=""
                    dismiss()
                }
            } catch { message="无法连接，请检查服务器或 SSH 隧道。" }
        }
    }
}

struct Studio:View {
    @State private var showServer = false
    @StateObject private var m=Monitor()
    @StateObject private var bridge=CanvasBridge()
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var scheme
    private var inspector:Bool {bridge.mode == .inspector}
    private var surface:some View {
        ZStack {
            if inspector && !m.url.isEmpty {
                Dashboard(m:m)
            } else if !m.url.isEmpty, let url=URL(string:m.url+(bridge.mode == .task ? "#task":"")) {
                FlowCanvas(url:url,bridge:bridge).id(m.sourceGeneration)
            } else {
                VStack(spacing:16){ProgressView();Text(m.status)}
                    .frame(maxWidth:.infinity,maxHeight:.infinity)
            }
        }
        .frame(minWidth:1040,minHeight:680)
    }
    @ViewBuilder private var windowContent:some View {
        if #available(macOS 26.0, *) {
            // Let the system toolbar provide its own glass, contrast and appearance.
            surface
        } else {
            let chrome = scheme == .dark
                ? Color(.sRGB, red:32/255, green:35/255, blue:42/255)
                : Color(.sRGB, red:1, green:254/255, blue:250/255)
            surface.background(chrome.ignoresSafeArea())
                .toolbarBackground(.hidden, for:.windowToolbar)
        }
    }
    var body:some View {
        windowContent
            .animation(reduceMotion ? nil : .easeOut(duration:0.16),value:inspector)
            .toolbar {
                if !inspector {
                    ToolbarItem(placement:.navigation) {
                        Button("选择对话",systemImage:"text.magnifyingglass"){bridge.click(.task)}
                            .keyboardShortcut("k").help("搜索或选择对话 (⌘K)")
                            .disabled(!bridge.ready)
                    }
                }
                ToolbarItem(placement:.principal) {
                    Picker("视图",selection:Binding(get:{bridge.mode},set:bridge.select)) {
                        Text("总览").tag(StudioMode.overview)
                        Text("对话").tag(StudioMode.task)
                        Text("检查器").tag(StudioMode.inspector)
                    }
                    .pickerStyle(.segmented).labelsHidden().frame(minWidth:230)
                    .disabled(m.url.isEmpty)
                }
                if inspector {
                    ToolbarItem(placement:.primaryAction) {
                        Label(m.status,systemImage:"antenna.radiowaves.left.and.right")
                            .labelStyle(.titleAndIcon).font(.callout).foregroundStyle(.secondary)
                    }
                } else {
                    ToolbarItemGroup(placement:.primaryAction) {
                        Button("回到主节点",systemImage:"scope"){bridge.click(.center)}
                            .help("回到主节点").disabled(!bridge.ready)
                        Button("切换画布外观",systemImage:"circle.lefthalf.filled"){bridge.click(.finish)}
                            .help("切换瓷白和夜色").disabled(!bridge.ready)
                        Button("活动侧栏",systemImage:"sidebar.right"){bridge.click(.toggle)}
                            .keyboardShortcut("i",modifiers:[.command,.option])
                            .help("显示或隐藏活动侧栏 (⌥⌘I)").disabled(!bridge.ready)
                    }
                }
                #if compiler(>=6.2)
                if #available(macOS 26.0, *) {
                    ToolbarSpacer(.fixed,placement:.primaryAction)
                }
                #endif
                ToolbarItem(placement:.primaryAction) {
                    Button("服务器连接",systemImage:"server.rack") {showServer=true}
                        .keyboardShortcut(",",modifiers:.command)
                        .disabled(m.url.isEmpty || m.remote)
                        .help("服务器地址、端口和查看密钥 (⌘,)")
                }
                ToolbarItem(placement:.primaryAction) {
                    Button("打开 Web",systemImage:"safari") {
                        if let url=URL(string:m.url) {NSWorkspace.shared.open(url)}
                    }.disabled(m.url.isEmpty).help("在浏览器中打开")
                }
            }
            .sheet(isPresented:$showServer) { ServerForm(monitor:m) }
            .task { await m.start() }
            .onDisappear { m.stop() }
    }
}
class Delegate:NSObject,NSApplicationDelegate {
    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication)->Bool{true}
}
@main struct FlowScope:App {
    @NSApplicationDelegateAdaptor(Delegate.self) var delegate
    var body:some Scene{Window("FlowScope",id:"main"){Studio()}.windowToolbarStyle(.unified).defaultSize(width:1320,height:850)}
}
