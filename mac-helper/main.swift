import Foundation
import EventKit

// Duo Hub <-> Apple Reminders sync helper, plus read-only Apple Calendar snapshot (today + tomorrow).
// Credentials are read from ~/.config/duo-hub/box-sync-credentials.json at runtime and never logged.

let home = FileManager.default.homeDirectoryForCurrentUser
let credURL = home.appendingPathComponent(".config/duo-hub/box-sync-credentials.json")
let stateDir = home.appendingPathComponent("Library/Application Support/DuoHubSync")
let appliedURL = stateDir.appendingPathComponent("applied.json")
let lastRunURL = stateDir.appendingPathComponent("last-run.json")
let testFlagURL = stateDir.appendingPathComponent("run-test")
// Set DUO_HUB_URL to your Pages production URL, or put {"baseURL":"https://your-pages-project.pages.dev"}
// in ~/.config/duo-hub/config.json. The placeholder below is not a real deployment.
let baseURL: String = {
    if let env = ProcessInfo.processInfo.environment["DUO_HUB_URL"], !env.isEmpty { return env }
    let cfg = home.appendingPathComponent(".config/duo-hub/config.json")
    if let data = try? Data(contentsOf: cfg),
       let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
       let url = obj["baseURL"] as? String, !url.isEmpty { return url }
    return "https://your-pages-project.pages.dev"
}()

let tsFmt: DateFormatter = {
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_US_POSIX")
    f.dateFormat = "yyyy-MM-dd HH:mm:ss ZZZZZ"
    return f
}()

func log(_ s: String) {
    print("[\(tsFmt.string(from: Date()))] \(s)")
    fflush(stdout)
}

func ensureStateDir() {
    try? FileManager.default.createDirectory(at: stateDir, withIntermediateDirectories: true,
                                             attributes: [.posixPermissions: 0o700])
}

func statusName(_ s: EKAuthorizationStatus) -> String {
    switch s {
    case .notDetermined: return "notDetermined"
    case .restricted: return "restricted"
    case .denied: return "denied"
    case .fullAccess: return "fullAccess"
    case .writeOnly: return "writeOnly"
    case .authorized: return "authorized"
    @unknown default: return "unknown(\(s.rawValue))"
    }
}

func hasAccess(_ s: EKAuthorizationStatus) -> Bool {
    return s == .fullAccess || s == .authorized
}

// MARK: - State files

func loadJSON(_ url: URL) -> [String: Any] {
    guard let d = try? Data(contentsOf: url),
          let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else { return [:] }
    return o
}

func saveJSON(_ obj: [String: Any], to url: URL) throws {
    ensureStateDir()
    let d = try JSONSerialization.data(withJSONObject: obj, options: [.prettyPrinted, .sortedKeys])
    let tmp = url.appendingPathExtension("tmp")
    try d.write(to: tmp, options: .atomic)
    try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: tmp.path)
    if FileManager.default.fileExists(atPath: url.path) {
        _ = try FileManager.default.replaceItemAt(url, withItemAt: tmp)
    } else {
        try FileManager.default.moveItem(at: tmp, to: url)
    }
}

func recordLastRun(_ mode: String, _ result: String, auth: String) {
    try? saveJSON(["at": isoWithOffset(Date()), "mode": mode, "result": result, "auth": auth], to: lastRunURL)
}

// MARK: - Dates

func isoWithOffset(_ d: Date, tz: TimeZone = .current) -> String {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime]
    f.timeZone = tz
    return f.string(from: d)
}

func ymd(_ y: Int, _ m: Int, _ d: Int) -> String {
    return String(format: "%04d-%02d-%02d", y, m, d)
}

func parseDue(_ s: String) -> (comps: DateComponents, dateOnly: Bool)? {
    let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
    if t.count == 10, let re = try? NSRegularExpression(pattern: "^(\\d{4})-(\\d{2})-(\\d{2})$"),
       re.firstMatch(in: t, range: NSRange(t.startIndex..., in: t)) != nil {
        let p = t.split(separator: "-").compactMap { Int($0) }
        guard p.count == 3 else { return nil }
        var c = DateComponents(); c.year = p[0]; c.month = p[1]; c.day = p[2]
        return (c, true)
    }
    let f1 = ISO8601DateFormatter(); f1.formatOptions = [.withInternetDateTime]
    let f2 = ISO8601DateFormatter(); f2.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    var date = f1.date(from: t) ?? f2.date(from: t)
    var tz: TimeZone? = nil
    if let re = try? NSRegularExpression(pattern: "(Z|[+-]\\d{2}:?\\d{2})$"),
       let mm = re.firstMatch(in: t, range: NSRange(t.startIndex..., in: t)),
       let r = Range(mm.range, in: t) {
        let off = String(t[r])
        if off == "Z" { tz = TimeZone(secondsFromGMT: 0) }
        else {
            let sign = off.hasPrefix("-") ? -1 : 1
            let digits = off.dropFirst().replacingOccurrences(of: ":", with: "")
            if let h = Int(digits.prefix(2)), let mi = Int(digits.suffix(2)) {
                tz = TimeZone(secondsFromGMT: sign * (h * 3600 + mi * 60))
            }
        }
    }
    if date == nil {
        // ISO without offset: interpret in local time
        let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX")
        for fmt in ["yyyy-MM-dd'T'HH:mm:ss", "yyyy-MM-dd'T'HH:mm", "yyyy-MM-dd HH:mm:ss", "yyyy-MM-dd HH:mm"] {
            f.dateFormat = fmt
            if let d = f.date(from: t) { date = d; tz = .current; break }
        }
    }
    guard let d = date else { return nil }
    let zone = tz ?? .current
    var cal = Calendar(identifier: .gregorian); cal.timeZone = zone
    var c = cal.dateComponents([.year, .month, .day, .hour, .minute, .second], from: d)
    c.timeZone = zone
    c.calendar = Calendar(identifier: .gregorian)
    return (c, false)
}

func dueInfo(_ r: EKReminder) -> (due: String?, allDay: Bool) {
    guard let c = r.dueDateComponents, let y = c.year, let m = c.month, let d = c.day else { return (nil, false) }
    if c.hour == nil { return (ymd(y, m, d), true) }
    if (c.hour ?? 0) == 0 && (c.minute ?? 0) == 0 { return (ymd(y, m, d), false) }
    var cal = Calendar(identifier: .gregorian)
    let tz = c.timeZone ?? .current
    cal.timeZone = tz
    guard let date = cal.date(from: c) else { return (ymd(y, m, d), false) }
    return (isoWithOffset(date, tz: tz), false)
}

func repeatName(_ r: EKReminder) -> String? {
    guard let rule = r.recurrenceRules?.first else { return nil }
    switch rule.frequency {
    case .daily: return "Daily"
    case .weekly: return "Weekly"
    case .monthly: return "Monthly"
    case .yearly: return "Yearly"
    @unknown default: return nil
    }
}

// MARK: - HTTP

struct Creds { let id: String; let secret: String }

func loadCreds() -> Creds? {
    guard let d = try? Data(contentsOf: credURL),
          let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
          let i = o["clientId"] as? String, let s = o["clientSecret"] as? String,
          !i.isEmpty, !s.isEmpty else { return nil }
    return Creds(id: i, secret: s)
}

let session: URLSession = {
    let c = URLSessionConfiguration.ephemeral
    c.timeoutIntervalForRequest = 30
    c.timeoutIntervalForResource = 60
    c.httpShouldSetCookies = false
    c.urlCache = nil
    return URLSession(configuration: c)
}()

struct HTTPResult { let status: Int; let body: Data; let error: String? }

func http(_ method: String, _ path: String, body: Any?, creds: Creds) -> HTTPResult {
    guard let url = URL(string: baseURL + path) else { return HTTPResult(status: -1, body: Data(), error: "bad url") }
    var req = URLRequest(url: url, timeoutInterval: 30)
    req.httpMethod = method
    req.setValue(creds.id, forHTTPHeaderField: "CF-Access-Client-Id")
    req.setValue(creds.secret, forHTTPHeaderField: "CF-Access-Client-Secret")
    req.setValue("application/json", forHTTPHeaderField: "Accept")
    req.setValue("duo-hub-sync/1.0", forHTTPHeaderField: "User-Agent")
    if let b = body {
        req.httpBody = try? JSONSerialization.data(withJSONObject: b)
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
    }
    let sem = DispatchSemaphore(value: 0)
    var out = HTTPResult(status: -1, body: Data(), error: "no response")
    let task = session.dataTask(with: req) { data, resp, err in
        if let e = err as NSError? {
            out = HTTPResult(status: -1, body: Data(), error: "\(e.domain) code \(e.code)")
        } else if let h = resp as? HTTPURLResponse {
            out = HTTPResult(status: h.statusCode, body: data ?? Data(), error: nil)
        }
        sem.signal()
    }
    task.resume()
    if sem.wait(timeout: .now() + 45) == .timedOut {
        task.cancel()
        return HTTPResult(status: -1, body: Data(), error: "timeout")
    }
    return out
}

func jsonObj(_ d: Data) -> [String: Any]? {
    return (try? JSONSerialization.jsonObject(with: d)) as? [String: Any]
}

func idString(_ v: Any?) -> String? {
    if let s = v as? String { return s }
    if let n = v as? NSNumber { return n.stringValue }
    return nil
}

// MARK: - Reminders access

let store = EKEventStore()

func currentAuth() -> EKAuthorizationStatus {
    return EKEventStore.authorizationStatus(for: .reminder)
}

/// Returns final status. Requests access (waiting up to 120 s) if not determined.
func ensureAccess() -> EKAuthorizationStatus {
    var s = currentAuth()
    log("reminders authorization status: \(statusName(s))")
    if s == .notDetermined {
        log("requesting full Reminders access (prompt should appear now); waiting up to 120 s")
        let sem = DispatchSemaphore(value: 0)
        store.requestFullAccessToReminders { granted, err in
            if let e = err { log("access request returned error: \(e.localizedDescription)") }
            log("access request completed: granted=\(granted)")
            sem.signal()
        }
        if sem.wait(timeout: .now() + 120) == .timedOut {
            log("access request timed out after 120 s")
        }
        s = currentAuth()
        log("reminders authorization status after request: \(statusName(s))")
    }
    return s
}

func fetchIncomplete() -> [EKReminder] {
    let sem = DispatchSemaphore(value: 0)
    var out: [EKReminder] = []
    let p = store.predicateForIncompleteReminders(withDueDateStarting: nil, ending: nil, calendars: nil)
    store.fetchReminders(matching: p) { rs in
        out = rs ?? []
        sem.signal()
    }
    _ = sem.wait(timeout: .now() + 60)
    return out
}

func reminderLists() -> [EKCalendar] {
    return store.calendars(for: .reminder)
}

// MARK: - Queue processing

func ack(_ creds: Creds, id: Any, state: String, appleId: String?, error: String?) -> Int {
    var b: [String: Any] = ["ids": [id], "state": state]
    if let a = appleId { b["appleId"] = a }
    if let e = error { b["error"] = e }
    let r = http("POST", "/api/queue/ack", body: b, creds: creds)
    return r.status
}

func applyCreate(_ item: [String: Any], qid: String, applied: inout [String: Any]) -> (String, String?, String?) {
    // returns (state, appleId, error)
    if let prev = applied[qid] as? String {
        log("queue \(qid): reminder_create already applied earlier; re-acking stored appleId")
        return ("applied", prev, nil)
    }
    var payload = item["payload"] as? [String: Any]
    if payload == nil, let s = item["payload"] as? String, let d = s.data(using: .utf8) {
        payload = jsonObj(d)
    }
    guard let p = payload, let title = p["title"] as? String, !title.isEmpty else {
        return ("failed", nil, "missing title")
    }
    let lists = reminderLists()
    var target: EKCalendar? = nil
    let wantList = (p["list"] as? String) ?? ""
    if !wantList.isEmpty {
        target = lists.first { $0.title == wantList }
        if target == nil { log("queue \(qid): list \"\(wantList)\" not found; using default reminders list") }
    }
    if target == nil { target = store.defaultCalendarForNewReminders() }
    guard let cal = target else { return ("failed", nil, "no default reminders list") }

    let r = EKReminder(eventStore: store)
    r.calendar = cal
    r.title = title
    if let n = p["notes"] as? String, !n.isEmpty { r.notes = n }
    let allDay = (p["allDay"] as? Bool) ?? false
    if let due = p["due"] as? String, !due.isEmpty {
        guard let parsed = parseDue(due) else { return ("failed", nil, "unparseable due") }
        var c = parsed.comps
        if allDay || parsed.dateOnly {
            var dc = DateComponents(); dc.year = c.year; dc.month = c.month; dc.day = c.day
            c = dc
        }
        r.dueDateComponents = c
    }
    do {
        try store.save(r, commit: true)
    } catch {
        return ("failed", nil, "save failed: \(error.localizedDescription)")
    }
    let aid = r.calendarItemIdentifier
    applied[qid] = aid
    do { try saveJSON(applied, to: appliedURL) } catch { log("warning: could not write applied.json") }
    log("queue \(qid): created reminder \"\(title)\" in list \"\(cal.title)\"")
    return ("applied", aid, nil)
}

func applyComplete(_ item: [String: Any], qid: String, complete: Bool) -> (String, String?, String?) {
    guard let tid = idString(item["targetId"]), !tid.isEmpty else { return ("failed", nil, "missing targetId") }
    guard let obj = store.calendarItem(withIdentifier: tid) as? EKReminder else {
        log("queue \(qid): target reminder not found")
        return ("failed", nil, "not found")
    }
    obj.isCompleted = complete
    do { try store.save(obj, commit: true) } catch {
        return ("failed", nil, "save failed: \(error.localizedDescription)")
    }
    log("queue \(qid): marked \"\(obj.title ?? "")\" \(complete ? "completed" : "incomplete")")
    return ("applied", nil, nil)
}

func putSnapshot(_ creds: Creds) -> String {
    let items = fetchIncomplete()
    var out: [[String: Any]] = []
    var shopping = 0
    for r in items {
        let list = r.calendar?.title ?? ""
        let (due, allDay) = dueInfo(r)
        if list == "Shopping" && due == nil { shopping += 1; continue }
        var o: [String: Any] = [
            "id": r.calendarItemIdentifier,
            "title": r.title ?? "",
            "list": list,
            "allDay": allDay,
            "completed": false,
        ]
        o["due"] = due ?? NSNull()
        o["repeat"] = repeatName(r) ?? NSNull()
        o["notes"] = r.notes ?? NSNull()
        out.append(o)
    }
    let body: [String: Any] = [
        "schemaVersion": 1,
        "updatedAt": isoWithOffset(Date()),
        "status": "ok",
        "source": "apple-reminders",
        "shoppingCount": shopping,
        "items": out,
    ]
    let res = http("PUT", "/api/queue/reminders-snapshot", body: body, creds: creds)
    if res.status == 404 {
        log("snapshot: \(out.count) items, shoppingCount \(shopping); PUT returned 404 (endpoint not deployed yet) - soft skip")
        return "404 soft skip"
    }
    if let e = res.error {
        log("snapshot: \(out.count) items, shoppingCount \(shopping); PUT error: \(e)")
        return "error \(e)"
    }
    log("snapshot: \(out.count) items, shoppingCount \(shopping); PUT returned \(res.status)")
    return "\(res.status)"
}

func runReminders() -> (Int32, String, String) {
    let auth = ensureAccess()
    guard hasAccess(auth) else {
        log("reminders access not granted: \(statusName(auth))")
        return (0, "reminders access not granted: \(statusName(auth))", statusName(auth))
    }
    guard let creds = loadCreds() else {
        log("credentials file missing or unreadable")
        return (1, "credentials missing", statusName(auth))
    }
    let pend = http("GET", "/api/queue/pending?kind=reminders", body: nil, creds: creds)
    var summary = ""
    if let e = pend.error {
        log("pending: request error: \(e)")
        summary = "pending error \(e)"
    } else if pend.status != 200 {
        log("pending: HTTP \(pend.status)")
        summary = "pending HTTP \(pend.status)"
    } else if let o = jsonObj(pend.body), (o["ok"] as? Bool) == true {
        let items = o["items"] as? [[String: Any]] ?? []
        log("pending: ok, \(items.count) item(s)")
        var applied = loadJSON(appliedURL)
        var nApplied = 0, nFailed = 0, nAckErr = 0
        for item in items {
            guard let qid = idString(item["id"]) else { log("queue item without id; skipped"); continue }
            let kind = item["kind"] as? String ?? ""
            var result: (String, String?, String?)
            switch kind {
            case "reminder_create": result = applyCreate(item, qid: qid, applied: &applied)
            case "reminder_complete": result = applyComplete(item, qid: qid, complete: true)
            case "reminder_uncomplete": result = applyComplete(item, qid: qid, complete: false)
            default:
                log("queue \(qid): unknown kind \"\(kind)\"; leaving pending")
                continue
            }
            let st = ack(creds, id: item["id"] ?? qid, state: result.0, appleId: result.1, error: result.2)
            if result.0 == "applied" { nApplied += 1 } else { nFailed += 1 }
            if st != 200 { nAckErr += 1 }
            log("queue \(qid) (\(kind)): \(result.0)\(result.2.map { " (\($0))" } ?? ""); ack HTTP \(st)")
        }
        summary = "pending ok \(items.count); applied \(nApplied); failed \(nFailed); ack errors \(nAckErr)"
        log("queue summary: applied \(nApplied), failed \(nFailed), ack errors \(nAckErr)")
    } else {
        log("pending: HTTP 200 but ok != true or unparseable body")
        summary = "pending not ok"
    }
    let snap = putSnapshot(creds)
    return (0, summary + "; snapshot " + snap, statusName(auth))
}

func runOnce() -> Int32 {
    log("=== run start (--once) ===")
    var rc: Int32 = 0
    var summary = ""
    var authName = statusName(currentAuth())
    let r = runReminders()
    rc = r.0; summary = r.1; authName = r.2
    var calSummary = ""
    calSummary = calendarSnapshotStep()
    recordLastRun("once", summary + "; " + calSummary, auth: authName + "; calendar " + statusName(currentCalAuth()))
    log("=== run end ===")
    return rc
}

func checkAPI() -> Int32 {
    guard let creds = loadCreds() else { log("check-api: credentials file missing or unreadable"); return 1 }
    let pend = http("GET", "/api/queue/pending?kind=reminders", body: nil, creds: creds)
    if let e = pend.error { log("check-api: pending request error: \(e)"); return 1 }
    let o = jsonObj(pend.body)
    let ok = (o?["ok"] as? Bool) ?? false
    let n = (o?["items"] as? [Any])?.count ?? -1
    var kinds: [String: Int] = [:]
    for it in (o?["items"] as? [[String: Any]]) ?? [] { kinds[it["kind"] as? String ?? "?", default: 0] += 1 }
    log("check-api: GET pending HTTP \(pend.status), ok=\(ok), items=\(n), kinds=\(kinds)")
    return (pend.status == 200 && ok) ? 0 : 1
}

func showStatus() -> Int32 {
    let s = currentAuth()
    print("reminders authorization status: \(statusName(s))")
    print("calendar authorization status: \(statusName(currentCalAuth()))")
    let lr = loadJSON(lastRunURL)
    if lr.isEmpty { print("last run: none recorded") }
    else { print("last run: at=\(lr["at"] ?? "?") mode=\(lr["mode"] ?? "?") auth=\(lr["auth"] ?? "?") result=\(lr["result"] ?? "?")") }
    let ap = loadJSON(appliedURL)
    print("applied create mappings: \(ap.count)")
    print("run-test flag present: \(FileManager.default.fileExists(atPath: testFlagURL.path))")
    return 0
}

// MARK: - Test round trip

func refetch(_ id: String) -> EKReminder? {
    store.reset()
    return store.calendarItem(withIdentifier: id) as? EKReminder
}

func runTest() -> Int32 {
    log("=== test round trip start ===")
    let auth = ensureAccess()
    guard hasAccess(auth) else {
        log("reminders access not granted: \(statusName(auth)); test not run")
        recordLastRun("test", "reminders access not granted: \(statusName(auth))", auth: statusName(auth))
        return 0
    }
    guard let cal = store.defaultCalendarForNewReminders() else {
        log("test: no default reminders list"); return 1
    }
    let r = EKReminder(eventStore: store)
    r.calendar = cal
    r.title = "Duo Hub sync test"
    do { try store.save(r, commit: true) } catch {
        log("test: create failed: \(error.localizedDescription)"); return 1
    }
    let tid = r.calendarItemIdentifier
    log("test step 1: created \"Duo Hub sync test\" in default list \"\(cal.title)\" (id \(tid))")
    var ok = true
    if let f = refetch(tid), f.title == "Duo Hub sync test" {
        log("test step 2: fetched by identifier, title matches, completed=\(f.isCompleted)")
    } else { log("test step 2: FAILED to fetch by identifier"); ok = false }

    if let f = refetch(tid) {
        f.isCompleted = true
        do { try store.save(f, commit: true); log("test step 3: marked completed") }
        catch { log("test step 3: FAILED to save completion: \(error.localizedDescription)"); ok = false }
    } else { ok = false }
    if let f = refetch(tid), f.isCompleted {
        log("test step 4: verified completed=true")
    } else { log("test step 4: FAILED completion not verified"); ok = false }

    if let f = refetch(tid), f.calendarItemIdentifier == tid, f.title == "Duo Hub sync test" {
        do { try store.remove(f, commit: true); log("test step 5: deleted the test reminder (matched by its identifier)") }
        catch { log("test step 5: FAILED delete: \(error.localizedDescription)"); ok = false }
    } else { log("test step 5: test reminder not found for deletion"); ok = false }
    if refetch(tid) == nil { log("test step 6: verified test reminder is gone") }
    else { log("test step 6: FAILED test reminder still present"); ok = false }

    log("=== test round trip \(ok ? "PASSED" : "FAILED") ===")
    recordLastRun("test", ok ? "test round trip PASSED" : "test round trip FAILED", auth: statusName(auth))
    return ok ? 0 : 1
}


// MARK: - Calendar snapshot (read-only)

func currentCalAuth() -> EKAuthorizationStatus {
    return EKEventStore.authorizationStatus(for: .event)
}

func ensureCalendarAccess() -> EKAuthorizationStatus {
    var s = currentCalAuth()
    log("calendar authorization status: \(statusName(s))")
    if s == .notDetermined {
        log("requesting full Calendar access at \(tsFmt.string(from: Date())) (prompt should appear now); waiting up to 120 s")
        let sem = DispatchSemaphore(value: 0)
        store.requestFullAccessToEvents { granted, err in
            if let e = err { log("calendar access request returned error: \(e.localizedDescription)") }
            log("calendar access request completed: granted=\(granted)")
            sem.signal()
        }
        if sem.wait(timeout: .now() + 120) == .timedOut {
            log("calendar access request timed out after 120 s")
        }
        s = currentCalAuth()
        log("calendar authorization status after request: \(statusName(s))")
    }
    return s
}

func laYMD(_ d: Date, tz: TimeZone) -> String {
    var cal = Calendar(identifier: .gregorian); cal.timeZone = tz
    let c = cal.dateComponents([.year, .month, .day], from: d)
    return ymd(c.year ?? 0, c.month ?? 0, c.day ?? 0)
}

func truncateChars(_ s: String, _ n: Int) -> String {
    return s.count > n ? String(s.prefix(n)) : s
}

/// Returns a short status string for last-run. Never throws; never writes to Calendar.
func calendarSnapshotStep() -> String {
    let auth = ensureCalendarAccess()
    guard hasAccess(auth) else {
        log("calendar access not granted: \(statusName(auth)); calendar snapshot skipped")
        return "calendar access not granted: \(statusName(auth))"
    }
    guard let creds = loadCreds() else {
        log("calendar snapshot: credentials file missing or unreadable; skipped")
        return "calendar credentials missing"
    }
    let tz = TimeZone(identifier: "America/Los_Angeles") ?? .current
    var cal = Calendar(identifier: .gregorian); cal.timeZone = tz
    let start = cal.startOfDay(for: Date())
    guard let end = cal.date(byAdding: .day, value: 2, to: start) else {
        log("calendar snapshot: could not compute range; skipped")
        return "calendar range error"
    }
    let all = store.calendars(for: .event)
    var skippedCals = 0
    var usable: [EKCalendar] = []
    for c in all {
        if c.type == .birthday { skippedCals += 1; continue }
        if c.type == .subscription && c.title.range(of: "holiday", options: .caseInsensitive) != nil { skippedCals += 1; continue }
        usable.append(c)
    }
    var events: [EKEvent] = []
    if !usable.isEmpty {
        let p = store.predicateForEvents(withStart: start, end: end, calendars: usable)
        events = store.events(matching: p)
    }
    var declined = 0
    var kept: [EKEvent] = []
    for e in events {
        if let me = e.attendees?.first(where: { $0.isCurrentUser }), me.participantStatus == .declined {
            declined += 1; continue
        }
        // Guard the range: keep only events overlapping [start, end)
        if let es = e.startDate, let ee = e.endDate {
            if ee <= start && es < start { continue }
            if es >= end { continue }
        }
        kept.append(e)
    }
    kept.sort { a, b in
        let sa = a.startDate ?? .distantPast, sb = b.startDate ?? .distantPast
        if sa != sb { return sa < sb }
        return (a.title ?? "") < (b.title ?? "")
    }
    // Detect shared calendarItemIdentifier among occurrences
    var idCounts: [String: Int] = [:]
    for e in kept { idCounts[e.calendarItemIdentifier, default: 0] += 1 }

    var out: [[String: Any]] = []
    for e in kept {
        guard let s = e.startDate else { continue }
        let en = e.endDate ?? s
        let startStr: String
        if e.isAllDay { startStr = laYMD(s, tz: e.timeZone ?? tz) } else { startStr = isoWithOffset(s, tz: tz) }
        var id = e.calendarItemIdentifier
        if (idCounts[id] ?? 0) > 1 || e.hasRecurrenceRules {
            id += "@" + (e.isAllDay ? startStr : isoWithOffset(s, tz: tz))
        }
        var endStr: String
        if e.isAllDay {
            // EventKit all-day end is the next day's midnight; emit that exclusive next day (iCal DTEND semantics).
            var ec = Calendar(identifier: .gregorian); ec.timeZone = e.timeZone ?? tz
            let comps = ec.dateComponents([.hour, .minute, .second], from: en)
            var endDay = en
            if (comps.hour ?? 0) != 0 || (comps.minute ?? 0) != 0 || (comps.second ?? 0) != 0 {
                // Not midnight: round up to the following midnight so the end stays exclusive.
                endDay = ec.date(byAdding: .day, value: 1, to: ec.startOfDay(for: en)) ?? en
            }
            endStr = laYMD(endDay, tz: e.timeZone ?? tz)
            if endStr <= startStr, let nx = ec.date(byAdding: .day, value: 1, to: ec.startOfDay(for: s)) {
                endStr = laYMD(nx, tz: e.timeZone ?? tz)
            }
        } else {
            endStr = isoWithOffset(en, tz: tz)
        }
        var o: [String: Any] = [
            "id": id,
            "title": e.title ?? "",
            "calendar": e.calendar?.title ?? "",
            "start": startStr,
            "end": endStr,
            "allDay": e.isAllDay,
        ]
        if let l = e.location, !l.isEmpty { o["location"] = l } else { o["location"] = NSNull() }
        if let n = e.notes, !n.isEmpty { o["notes"] = truncateChars(n, 500) } else { o["notes"] = NSNull() }
        out.append(o)
    }
    let body: [String: Any] = [
        "schemaVersion": 1,
        "updatedAt": isoWithOffset(Date(), tz: tz),
        "source": "apple-calendar",
        "events": out,
    ]
    let res = http("PUT", "/api/queue/calendar-snapshot", body: body, creds: creds)
    let counts = "\(out.count) events (skipped \(declined) declined, \(skippedCals) holiday/birthday calendars)"
    if res.status == 404 {
        log("calendar snapshot: \(counts); PUT returned 404 (endpoint not deployed yet) - soft skip")
        return "calendar \(out.count) events; 404 soft skip"
    }
    if let er = res.error {
        log("calendar snapshot: \(counts); PUT error: \(er)")
        return "calendar \(out.count) events; error \(er)"
    }
    log("calendar snapshot: \(counts); PUT returned \(res.status)")
    return "calendar \(out.count) events; PUT \(res.status)"
}

// MARK: - Main

let args = Array(CommandLine.arguments.dropFirst())
let mode = args.first ?? "--once"
var code: Int32 = 0
switch mode {
case "--check-api":
    code = checkAPI()
case "--status":
    code = showStatus()
case "--test-roundtrip":
    code = runTest()
case "--once":
    if FileManager.default.fileExists(atPath: testFlagURL.path) {
        log("run-test flag found; running test round trip")
        code = runTest()
        try? FileManager.default.removeItem(at: testFlagURL)
        log("run-test flag removed")
        let c2 = runOnce()
        if code == 0 { code = c2 }
    } else {
        code = runOnce()
    }
default:
    print("usage: duo-hub-sync [--once | --test-roundtrip | --status | --check-api]")
    code = 2
}
exit(code)
