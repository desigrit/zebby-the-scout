import CoreText
import PDFKit
import UIKit
import ZIPFoundation

enum ResumeDocument {
    private static let unreadable = AnalysisProblem("Choose a text-based PDF, Word document (.docx) or plain text resume.")
    private static let tooLarge = AnalysisProblem("Choose a resume up to 10 MB with up to 60,000 characters and 30 pages.")

    static func text(data: Data, name: String) async throws -> String {
        guard data.count <= 10 * 1_024 * 1_024 else { throw tooLarge }
        try Task.checkCancellation()
        let raw: String
        switch (name as NSString).pathExtension.lowercased() {
        case "pdf":
            guard let file = PDFDocument(data: data), !file.isLocked else { throw unreadable }
            guard file.pageCount <= 30 else { throw tooLarge }
            raw = try (0..<file.pageCount).map { index in
                try Task.checkCancellation()
                return file.page(at: index)?.string ?? ""
            }.joined(separator: "\n")
        case "docx":
            raw = try wordText(data: data)
        case "txt", "md":
            let encoding: String.Encoding = data.starts(with: [0xff, 0xfe]) || data.starts(with: [0xfe, 0xff]) ? .utf16 : .utf8
            guard let text = String(data: data, encoding: encoding) else { throw unreadable }
            raw = text
        default:
            throw unreadable
        }
        let result = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !result.isEmpty, !result.contains("\0") else { throw unreadable }
        guard result.count <= 60_000 else { throw tooLarge }
        return result
    }

    private static func wordText(data: Data) throws -> String {
        let archive = try Archive(data: data, accessMode: .read)
        var budget = 8 * 1_024 * 1_024
        func parse(_ key: String) throws -> WordReader {
            guard let entry = archive[key], entry.type == .file else { throw unreadable }
            guard entry.uncompressedSize <= UInt64(budget) else { throw tooLarge }
            var xml = Data()
            let checksum = try archive.extract(entry) { chunk in
                guard chunk.count <= budget else { throw tooLarge }
                budget -= chunk.count
                xml.append(chunk)
            }
            guard checksum == entry.checksum, let source = String(data: xml, encoding: .utf8), !source.contains("\0"),
                  !source.contains("<!DOCTYPE"), !source.contains("<!ENTITY") else { throw unreadable }
            let reader = WordReader()
            let parser = XMLParser(data: xml)
            parser.shouldResolveExternalEntities = false
            parser.delegate = reader
            guard parser.parse() else { throw unreadable }
            return reader
        }
        let body = try parse("word/document.xml")
        var header = "", footer = ""
        if body.header != nil || body.footer != nil {
            let relations = try parse("word/_rels/document.xml.rels").relations
            func part(_ id: String?, prefix: String) throws -> String {
                guard let id else { return "" }
                guard let path = relations[id], path.hasPrefix(prefix), path.hasSuffix(".xml"),
                      !path.contains("/"), !path.contains("\\") else { throw unreadable }
                return try parse("word/" + path).text
            }
            header = try part(body.header, prefix: "header")
            footer = try part(body.footer, prefix: "footer")
        }
        return [header, body.text, footer].joined(separator: "\n")
    }

    static func export(resume: String, currentSummary: String, overview: String, role: String) async throws -> [URL] {
        try Task.checkCancellation()
        let lines = try tailoredLines(resume: resume, currentSummary: currentSummary, overview: overview)
        let safeRole = role.components(separatedBy: CharacterSet.alphanumerics.inverted)
            .filter { !$0.isEmpty }.joined(separator: " ")
        let base = safeRole.isEmpty ? "Resume" : "Resume - " + String(safeRole.unicodeScalars.prefix(48))
        let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false,
                                                attributes: [.protectionKey: FileProtectionType.complete])
        let word = folder.appendingPathComponent(base + ".docx")
        let pdf = folder.appendingPathComponent(base + ".pdf")
        do {
            try writeWord(lines, to: word)
            try Task.checkCancellation()
            try renderPDF(lines).write(to: pdf, options: [.atomic, .completeFileProtection])
            return [word, pdf]
        } catch {
            try? FileManager.default.removeItem(at: folder)
            throw error
        }
    }

    // Replace only the passage the user supplied. Ignore PDF line wrapping when locating it.
    static func tailoredLines(resume: String, currentSummary: String, overview: String) throws -> [String] {
        let replacement = overview.trimmingCharacters(in: .whitespacesAndNewlines)
        let original = currentSummary.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !replacement.isEmpty, !resume.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw AnalysisProblem("Add a resume and a suggested summary first.")
        }
        guard replacement.count <= 16_000, resume.count <= 60_000, original.count <= 16_000 else { throw tooLarge }
        var copy = resume
        if !original.isEmpty {
            let pattern = original.split(whereSeparator: \.isWhitespace)
                .map { NSRegularExpression.escapedPattern(for: String($0)) }.joined(separator: #"\s+"#)
            guard let range = copy.range(of: pattern, options: .regularExpression) else {
                throw AnalysisProblem("The current summary does not match your resume. Copy the original summary into the plan, then export again.")
            }
            copy.replaceSubrange(range, with: replacement)
        }
        var lines = copy.split(whereSeparator: \.isNewline).map {
            $0.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "\u{2014}", with: "-")
        }.filter { !$0.isEmpty }
        guard !lines.isEmpty else { throw unreadable }
        if original.isEmpty && !resume.contains(replacement) {
            let summaryHeading = #"(?i)^(?:(?:professional|career|personal|executive) )?(?:summary|profile|overview):?$"#
            if lines.contains(where: { $0.range(of: summaryHeading, options: .regularExpression) != nil }) {
                throw AnalysisProblem("Your resume already has a summary. Paste it into the current summary field to replace it.")
            }
            var index = 1
            while index < lines.count, lines[index].range(
                of: #"(?i)@|https?://|www\.|linkedin\.|github\.|\+?\d[\d ().-]{7,}\d"#,
                options: .regularExpression) != nil {
                index += 1
            }
            lines.insert(contentsOf: ["Summary", replacement.replacingOccurrences(of: "\u{2014}", with: "-")], at: index)
        }
        return lines
    }

    private static func pointSize(_ text: String, index: Int) -> CGFloat {
        if index == 0 && text.count < 70 { return 20 }
        let heading = #"(?i)^(?:(?:professional|relevant|core|work|technical|selected) )?(?:summary|profile|experience|education|skills|projects|certifications|qualifications|awards|languages|publications|employment history):?$"#
        return text.range(of: heading, options: .regularExpression) == nil ? 11 : 14
    }

    private static func renderPDF(_ lines: [String]) throws -> Data {
        let content = NSMutableAttributedString(string: "")
        for (index, line) in lines.enumerated() {
            let size = pointSize(line, index: index)
            let style = NSMutableParagraphStyle()
            style.paragraphSpacing = 5
            style.paragraphSpacingBefore = size == 14 ? 8 : 0
            style.lineSpacing = 1.5
            content.append(NSAttributedString(string: line + "\n", attributes: [
                .font: UIFont.systemFont(ofSize: size, weight: size > 11 ? .semibold : .regular),
                .foregroundColor: UIColor.black, .paragraphStyle: style
            ]))
        }
        let bounds = CGRect(x: 0, y: 0, width: 612, height: 792)
        let path = CGPath(rect: bounds.insetBy(dx: 46, dy: 44), transform: nil)
        let framesetter = CTFramesetterCreateWithAttributedString(content)
        var offset = 0
        let pdf = UIGraphicsPDFRenderer(bounds: bounds).pdfData { renderer in
            for _ in 0..<30 where offset < content.length {
                renderer.beginPage()
                let frame = CTFramesetterCreateFrame(framesetter, CFRangeMake(offset, 0), path, nil)
                let amount = CTFrameGetVisibleStringRange(frame).length
                if amount == 0 { break }
                let context = renderer.cgContext
                context.saveGState()
                context.textMatrix = .identity
                context.translateBy(x: 0, y: bounds.height)
                context.scaleBy(x: 1, y: -1)
                CTFrameDraw(frame, context)
                context.restoreGState()
                offset += amount
            }
        }
        guard offset == content.length else { throw tooLarge }
        return pdf
    }

    private static func writeWord(_ lines: [String], to url: URL) throws {
        let archive = try Archive(url: url, accessMode: .create)
        func write(_ path: String, _ xml: String) throws {
            let bytes = Data(xml.utf8)
            try archive.addEntry(with: path, type: .file, uncompressedSize: Int64(bytes.count),
                                 compressionMethod: .deflate) { offset, size in
                bytes.subdata(in: Int(offset)..<min(bytes.count, Int(offset) + size))
            }
        }
        try write("[Content_Types].xml", """
        <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
        <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
        <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
        </Types>
        """)
        try write("_rels/.rels", """
        <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
        </Relationships>
        """)
        let paragraphs = lines.enumerated().map { index, text -> String in
            let size = pointSize(text, index: index)
            let bold = size > 11 ? "<w:b/>" : ""
            let escaped = text.replacingOccurrences(of: #"[\x00-\x08\x0B\x0C\x0E-\x1F]"#, with: "", options: .regularExpression)
                .replacingOccurrences(of: "&", with: "&amp;")
                .replacingOccurrences(of: "<", with: "&lt;")
                .replacingOccurrences(of: ">", with: "&gt;")
            return """
            <w:p><w:pPr><w:spacing w:before="\(size == 14 ? 160 : 0)" w:after="100"/></w:pPr>
            <w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>\(bold)<w:sz w:val="\(Int(size * 2))"/></w:rPr>
            <w:t xml:space="preserve">\(escaped)</w:t></w:r></w:p>
            """
        }.joined()
        try write("word/document.xml", """
        <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
        \(paragraphs)
        <w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="880" w:bottom="880" w:left="920" w:right="920"/></w:sectPr>
        </w:body></w:document>
        """)
    }
}

private final class WordReader: NSObject, XMLParserDelegate {
    private var reading = false
    var text = ""
    var header: String?
    var footer: String?
    var relations: [String: String] = [:]

    func parser(_ parser: XMLParser, didStartElement elementName: String, namespaceURI: String?,
                qualifiedName qName: String?, attributes attrs: [String: String]) {
        switch elementName {
        case "w:t": reading = true
        case "w:tab": text += "\t"
        case "w:br": text += "\n"
        case "w:numPr": text += "• "
        case "w:headerReference": header = header ?? attrs["r:id"]
        case "w:footerReference": footer = footer ?? attrs["r:id"]
        case "Relationship":
            if let id = attrs["Id"], attrs["TargetMode"] != "External" { relations[id] = attrs["Target"] }
        default: break
        }
    }

    func parser(_ parser: XMLParser, foundCharacters string: String) {
        if reading { text += string }
    }

    func parser(_ parser: XMLParser, didEndElement elementName: String, namespaceURI: String?, qualifiedName qName: String?) {
        if elementName == "w:t" { reading = false }
        if elementName == "w:p" { text += "\n" }
    }
}
