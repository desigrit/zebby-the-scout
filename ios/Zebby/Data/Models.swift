import Foundation

enum JobStatus: String, CaseIterable, Hashable, Sendable {
    case applied = "Applied"
    case heardBack = "Heard back"
    case interview = "Interview scheduled"
    case rejected = "Rejected"
    case declined = "Declined"
    case offer = "Offer received"
}

struct Recommendation: Hashable, Sendable {
    var text: String
    var importance: Int? = nil
}

struct Job: Identifiable, Hashable, Sendable {
    static let interviewTypes = ["Recruiter screen", "Pre-loop", "Assignment", "Full loop"]
    static let rejectionStages = [
        "After application", "After recruiter screen", "After pre-loop", "After full loop"
    ]

    var id = UUID().uuidString.lowercased()
    var plan = true
    var company = ""
    var title = ""
    var team = ""
    var locations: [String] = []
    var url = ""
    var description = ""
    var notes = ""
    var appliedDate: Date? = Date()
    var status: JobStatus = .applied
    var rejectionStage = ""
    var interviewType = ""
    var customInterviewType = ""
    var declinedFrom = ""
    var resumeID: String?
    var score: Int?
    var explanation = ""
    var currentOverview = ""
    var overview = ""
    var rationale = ""
    var keywords: [Recommendation] = []
    var themes: [Recommendation] = []
    var createdAt = Date()
    var updatedAt = Date()
}

struct Resume: Identifiable, Hashable, Sendable {
    var id = UUID().uuidString.lowercased()
    var name = ""
    var size = 0
    var mime = ""
}

struct Posting: Identifiable, Hashable, Sendable {
    var url = ""
    var title = ""
    var department = ""
    var location = ""
    var matches = true
    var fresh = false

    var id: String { url }
}

struct Board: Identifiable, Hashable, Sendable {
    var id = UUID().uuidString.lowercased()
    var company = ""
    var url = ""
    var instructions = ""
    var revision = 1
    var checked: Date?
    var error = ""
    var postings: [Posting] = []
    var known: [String: Bool] = [:]

    var added: Int { postings.filter(\.fresh).count }
}
