// Compact writers produce one source-based activity. The app owns the direction
// of the request so a small model cannot invert the applicant and the recipient.
export function compactWriter(id: string): boolean {
  return ['qwen35-08b', 'qwen35-2b', 'ministral-3b'].includes(id)
}
