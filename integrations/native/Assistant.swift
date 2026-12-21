import Cocoa

func fail(_ reason: String) -> Never {
    FileHandle.standardError.write(Data((reason+"\n").utf8))
    exit(1)
}
func read(_ e: AXUIElement, _ field: String) -> AnyObject? {
    var value: CFTypeRef?
    AXUIElementCopyAttributeValue(e,field as CFString,&value)
    return value
}
func string(_ e: AXUIElement, _ field: String) -> String {
    (read(e,field) as? String ?? "").trimmingCharacters(in:.whitespacesAndNewlines)
}
func descendants(_ element: AXUIElement, depth: Int = 0, visit: (AXUIElement,String)->Void) {
    guard depth < 65 else {return}
    let role=string(element,"AXRole")
    visit(element,role)
    if ["AXButton","AXTextArea","AXStaticText","AXTextField"].contains(role) {return}
    for child in read(element,"AXChildren") as? [AXUIElement] ?? [] {
        descendants(child,depth:depth+1,visit:visit)
    }
}
let ids=["muse":"com.meta.endo","duet":"com.anthropic.aibo.macOS","dots":"com.openai.codex"]
let args=CommandLine.arguments
guard args.count>=3,let id=ids[args[1]] else {fail("앱 이름과 동작 필요")}
let agent=args[1], mode=args[2]
guard AXIsProcessTrusted() else {fail("손쉬운 사용 권한 필요")}
guard let app=NSRunningApplication.runningApplications(withBundleIdentifier:id).first else {fail("앱 실행 필요")}
if mode=="running" {print("running"); exit(0)}
let root=AXUIElementCreateApplication(app.processIdentifier)
AXUIElementSetAttributeValue(root,"AXEnhancedUserInterface" as CFString,kCFBooleanTrue)
let dotName=ProcessInfo.processInfo.environment["BOTTALK_DOT_NAME"] ?? "내 비서"
func allWindows() -> [AXUIElement] {
    read(root,"AXWindows") as? [AXUIElement] ?? []
}
let original = allWindows()
if agent=="dots" && (mode=="send" || mode=="prepare") && !original.contains(where:{string($0,"AXTitle")==dotName}) {
    let attempt = FileManager.default.temporaryDirectory.appendingPathComponent("bottalk-dot-window-\(getppid())")
    guard !FileManager.default.fileExists(atPath:attempt.path) else {fail("내 비서 전용 창을 다시 열어 주세요")}
    guard let menu=read(root,"AXMenuBar") else {fail("닷츠 메뉴 확인 필요")}
    var actions=[AXUIElement]()
    descendants(menu as! AXUIElement){ e,role in
        if role=="AXMenuItem" && ["새 창","New Window"].contains(string(e,"AXTitle")) {actions.append(e)}
    }
    try Data().write(to:attempt,options:.withoutOverwriting)
    guard actions.count==1, AXUIElementPerformAction(actions[0],"AXPress" as CFString) == .success else {fail("닷츠 새 창 확인 필요")}
    for _ in 0..<14 {
        usleep(250000)
        let added=allWindows().filter { w in string(w,"AXTitle")=="ChatGPT" && !original.contains(where:{CFEqual(w,$0)}) }
        if added.count != 1 {continue}
        var choices=[AXUIElement]()
        descendants(added[0]){ e,role in
            if role=="AXButton" && ["AXTitle","AXDescription"].contains(where:{string(e,$0).components(separatedBy:.whitespacesAndNewlines).first==dotName}) {choices.append(e)}
        }
        if choices.count==1 && AXUIElementPerformAction(choices[0],"AXPress" as CFString) == .success {
            usleep(1500000)
            break
        }
    }
}
let windows=allWindows().filter { w in
    if agent == "dots" { return string(w,"AXTitle") == dotName }
    if agent == "muse" {
        // Muse can expose both the main and compact windows at once.
        if string(w,"AXIdentifier") == "hatch-full" { return true }
        var isFull = false
        descendants(w) { element, _ in
            if string(element,"AXIdentifier") == "full-app-web-shell" { isFull = true }
        }
        return isFull
    }
    return true
}
guard windows.count==1 else {fail("대상 앱의 전용 대화 창 하나를 확인해 주세요.")}
let window=windows[0]
if mode=="send" && agent != "dots" {
    AXUIElementSetAttributeValue(window,"AXMinimized" as CFString,kCFBooleanFalse)
    AXUIElementPerformAction(window,"AXRaise" as CFString)
    usleep(400000)
}
func controls() -> ([AXUIElement],[AXUIElement]) {
    var fields=[AXUIElement](), buttons=[AXUIElement]()
    descendants(window){ e,role in
        if role=="AXTextArea" {
            let desc=string(e,"AXDescription")
            if (agent=="duet" && string(e,"AXIdentifier")=="chat-input") ||
                (agent=="dots" && ["메시지","Message"].contains(desc)) ||
                (agent=="muse" && ["메시지 보내기","Send a message"].contains(desc)) {fields.append(e)}
        }
        if role=="AXButton" && ["보내기","Send","Send message"].contains(where:{ v in string(e,"AXTitle")==v || string(e,"AXDescription")==v }) && read(e,"AXEnabled") as? Bool == true {buttons.append(e)}
    }
    return (fields,buttons)
}
if mode=="reply" && args.count==4 {
    let marker=args[3]
    var parts=[String]()
    descendants(window){e,role in
        if role=="AXStaticText" || role=="AXHeading" {
            let v=string(e,"AXValue")
            parts.append(v.isEmpty ? string(e,"AXDescription") : v)
        } else if ["AXButton","AXGroup","AXRow"].contains(role) {
            let desc=string(e,"AXDescription")
            if desc.contains(marker){parts.append(desc)}
        }
    }
    let joined=parts.joined(separator:"\n")
    if let start=joined.range(of:"BEGIN"+marker),let end=joined[start.upperBound...].range(of:"END"+marker) {
        print(joined[start.upperBound..<end.lowerBound].trimmingCharacters(in:.whitespacesAndNewlines))
    }
    exit(0)
}
// Muse can expose its main window before the message field is ready.
// Only poll before touching the composer. Never retry a send.
var (fields,buttons)=controls()
if agent=="muse" {
    for _ in 0..<10 {
        if fields.count > 1 || !buttons.isEmpty { break }
        if let candidate=fields.first, read(candidate,"AXValue") is String { break }
        usleep(250000)
        (fields,buttons)=controls()
    }
}
guard fields.count==1,let field=fields.first, read(field,"AXValue") is String else {fail("대화 입력란 확인 필요")}
let value=string(field,"AXValue")
guard buttons.isEmpty && (value.isEmpty || (agent=="dots" && ["메시지 보내기","Send message"].contains(value))) else {fail("작성 중인 내용이 있어 중지")}
if mode=="check" || mode=="prepare" {print("ready");exit(0)}
guard mode=="send",let text=String(data:FileHandle.standardInput.readDataToEndOfFile(),encoding:.utf8), !text.isEmpty else {fail("전송할 내용 필요")}
if agent != "dots" { AXUIElementSetAttributeValue(field,"AXFocused" as CFString,kCFBooleanTrue) }
usleep(200000)
guard string(field,"AXValue")==value else {fail("입력란이 바뀌었습니다")}
guard AXUIElementSetAttributeValue(field,"AXValue" as CFString,text as CFString) == .success else {fail("입력 실패")}
for _ in 0..<12 {
    usleep(350000)
    let (inputs,send)=controls()
    if send.isEmpty {continue}
    guard inputs.count==1, CFEqual(inputs[0],field),string(field,"AXValue")==text,send.count==1 else {fail("보낼 문구 또는 입력창 변경으로 중지")}
    guard AXUIElementPerformAction(send[0],"AXPress" as CFString) == .success else {fail("전송 확인 필요")}
    print("sent"); exit(0)
}
fail("전송 버튼 확인 필요 (입력 유지 \(string(field,"AXValue")==text))")
