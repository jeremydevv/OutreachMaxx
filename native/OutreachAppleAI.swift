import Foundation
#if canImport(FoundationModels)
import FoundationModels
#endif

// One local model session per message. Only the selected fields arrive on stdin.
// Never include the prompt, model response or framework diagnostics in an error.
private struct Request: Decodable {
    let instructions: String
    let prompt: String
    let question: Bool?
}

private struct Answer: Encodable {
    let status: String
    let subject: String?
    let body: String?

    init(_ status: String, subject: String? = nil, body: String? = nil) {
        self.status = status
        self.subject = subject
        self.body = body
    }
}

@main
struct OutreachAppleAI {
    static func main() async {
        let result = await run()
        guard let data = try? JSONEncoder().encode(result) else { exit(1) }
        FileHandle.standardOutput.write(data)
    }

    private static func run() async -> Answer {
        #if canImport(FoundationModels)
        guard #available(macOS 26.0, *) else { return Answer("unsupported") }
        let model = SystemLanguageModel.default
        switch model.availability {
        case .available: break
        case .unavailable(.deviceNotEligible): return Answer("unsupported")
        case .unavailable(.appleIntelligenceNotEnabled): return Answer("disabled")
        case .unavailable(.modelNotReady): return Answer("preparing")
        case .unavailable: return Answer("unavailable")
        @unknown default: return Answer("unavailable")
        }
        if CommandLine.arguments == [CommandLine.arguments[0], "status"] {
            return Answer("available")
        }
        guard CommandLine.arguments.dropFirst() == ["draft"] else { return Answer("invalid") }
        do {
            let input = FileHandle.standardInput.readData(ofLength: 32769)
            guard !input.isEmpty, input.count <= 32768 else { return Answer("invalid") }
            let request = try JSONDecoder().decode(Request.self, from: input)
            let schema = try GenerationSchema(root: DynamicGenerationSchema(
                name: "OutreachEmail", properties: [
                    .init(name: "subject", description: "A short email subject about the specific topic",
                          schema: .init(type: String.self)),
                    .init(name: "body", description: request.question == true
                          ? "One concise question ending in a question mark. No other sentences."
                          : "Two short paragraphs with one question. Omit the greeting and signature.",
                          schema: .init(type: String.self))
                ]
            ), dependencies: [])
            let session = LanguageModelSession(model: model, instructions: request.instructions)
            #if compiler(>=6.4)
            let options = GenerationOptions(samplingMode: .greedy, maximumResponseTokens: 450)
            #else
            let options = GenerationOptions(sampling: .greedy, maximumResponseTokens: 450)
            #endif
            let result = try await session.respond(to: request.prompt, schema: schema, options: options).content
            return Answer("available",
                          subject: try result.value(String.self, forProperty: "subject"),
                          body: try result.value(String.self, forProperty: "body"))
        } catch let failure as LanguageModelSession.GenerationError {
            switch failure {
            case .exceededContextWindowSize: return Answer("tooLong")
            case .guardrailViolation, .refusal: return Answer("declined")
            case .unsupportedLanguageOrLocale: return Answer("language")
            case .assetsUnavailable: return Answer("preparing")
            case .rateLimited: return Answer("busy")
            default: return Answer("failed")
            }
        } catch {
            return Answer("failed")
        }
        #else
        return Answer("unsupported")
        #endif
    }
}
