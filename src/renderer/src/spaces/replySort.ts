import type { Message } from './model'

// Keep incoming correspondence out of the drafting provider. Limit decisions
// to explicit responses and leave the rest available to read and label.
function content(m: Message): string {
  if (!m.incoming || m.automatic) return ''
  const quote =
    /^(?:\s*>|\s*on .{1,400}wrote:\s*$|from:|--+ ?(?:original|forwarded) message|--\s*$)/i
  const lines = m.body.slice(0, 6000).split(/\r?\n/)
  const index = lines.findIndex((line) => quote.test(line))
  return (index < 0 ? lines : lines.slice(0, index))
    .join(' ')
    .replace(/\s+/g, ' ')
    .replace(/[’]/g, "'")
    .trim()
}
export function interview(m: Message): boolean {
  const body = content(m)
  if (
    !body ||
    /\b(?:will not|cannot|not able to|unable to) (?:offer|schedule|arrange|invite)\b/i.test(body)
  )
    return false
  return /\b(?:interview invitation|invitation to interview|schedule (?:an |your )?interview|invite you (?:to|for) (?:an |a )?(?:interview|phone screen)|(?:internship|research|job) interview)\b/i.test(
    m.subject + ' ' + body
  )
}
export function outcome(m: Message): 'Accepted' | 'Declined' | undefined {
  const body = content(m)
  if (!body || /\b(?:out of (?:the )?office|automatic reply|auto-reply|on vacation)\b/i.test(body))
    return
  const no =
    /\b(?:not (?:currently )?(?:accepting|taking on|hiring) (?:any |new )*(?:students|interns|applicants|researchers)|(?:not|unable to|cannot|can't|won't|will not) (?:be )?(?:able to )?(?:moving|move|proceed) (?:forward )?with (?:your|you)\b|(?:unable to|cannot|can't|will not|won't) (?:offer you|accept your application)|no (?:current )?(?:openings|positions|vacancies) (?:in|at|for)|(?:position|role) has been filled|(?:application was|you were|you have) not (?:been )?selected|decided to (?:move forward|proceed) with (?:another|other) candidates?)\b/i.test(
      body
    )
  const yes = body.split(/[.!?](?:\s|$)/).some((part) => {
    if (
      /\b(?:if|would you|interview|invite you to apply|not|unable|can't|cannot|regret|consider|may be|might|could)\b/i.test(
        part
      )
    )
      return false
    return /\b(?:(?:we|i) (?:are |am |would be |would like to |want to )?(?:pleased to |happy to |delighted to |excited to )?offer(?:ing)? you (?:an? |the |our )?(?:[\w-]+ ){0,5}(?:internship|position|role|job|fellowship|placement)|(?:you have been|you've been|we have) accepted (?:you )?(?:into|for|to) (?:the |our |my |a )?(?:[\w-]+ ){0,5}(?:lab|internship|role|program|group|team)|(?:we|i)(?:'d| would) (?:love|like) (?:for )?you to join (?:our|my|the) (?:lab|team|research group))\b/i.test(
      part
    )
  })
  if (no === yes) return
  return no ? 'Declined' : 'Accepted'
}
