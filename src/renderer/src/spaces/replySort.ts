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
// Look for the role being offered, rather than a mention of the application
// somewhere after "offer you". Scheduling, advice and administrative help
// often mention the position without deciding anything about it.
const placement =
  /^(?:(?:an?|the|our|this|any) )?(?:(?!(?:advice|guidance|feedback|help|tips|information|support|interview|funding|reimbursement|time|slot|call|meeting|for|with|about|on|to|in|at|regarding|another)\b)[\w-]+ ){0,5}(?:internship|position|role|job|fellowship|placement)\b(?! (?:interview|meeting|call|application|description|advice|fair|information|orientation|training|process|posting|search|workshop|update|details)\b)/i
const explicitNo =
  /\b(?:not (?:currently )?(?:accepting|taking on|hiring) (?:any |new )*(?:students|interns|applicants|researchers)|(?:not|unable to|cannot|can't|won't|will not) (?:be )?(?:able to )?(?:moving|move|proceed) (?:forward )?with (?:your (?:application|candidacy|proposal)|you(?=$| for (?:the|this) (?:position|role)))|(?:unable to|cannot|can't|will not|won't) accept your application|no (?:current )?(?:openings|positions|vacancies) (?:in|at|for)|(?:position|role) has been filled|(?:application was|you were|you have) not (?:been )?selected|decided to (?:move forward|proceed) with (?:another|other) candidates?)\b/i
const directAcceptance =
  /\b(?:(?:you have been|you've been|we have) accepted (?:you )?(?:into|for|to) (?:the |our |my |a )?(?:[\w-]+ ){0,5}(?:lab|internship|role|program|group|team)|(?:we|i)(?:'d| would) (?:love|like) (?:for )?you to join (?:our|my|the) (?:lab|team|research group))(?=$|[,;]| as | starting | (?:this|next) (?:spring|summer|fall|winter|semester|year)\b)/i

export function outcome(m: Message): 'Accepted' | 'Declined' | undefined {
  const body = content(m)
  if (
    !body ||
    /\b(?:out of (?:the )?office|automatic reply|auto-reply|on vacation)\b/i.test(
      m.subject + ' ' + body
    )
  )
    return
  let yes = false
  let no = false
  for (const part of body.split(/[.!?](?:\s|$)|[,;]\s+(?:but|however)\s+/i)) {
    if (
      /\b(?:if|unless|would you|whether|might|could|pending approval|subject to|contingent on)\b/i.test(
        part
      )
    )
      continue
    const refuse = part.match(
      /\b(?:unable to|cannot|can't|will not|won't|not able to) offer you (.+)/i
    )
    if (explicitNo.test(part) || (refuse && placement.test(refuse[1]))) no = true
    if (
      /\b(?:interview|invite you to apply|not|unable|can't|cannot|regret|consider|may be|meeting|call|orientation|webinar|seminar)\b/i.test(
        part
      )
    )
      continue
    const offer = part.match(
      /\b(?:we|i) (?:are |am |can |would be |would like to |want to )?(?:pleased to |happy to |delighted to |excited to )?offer(?:ing)? you (.+)/i
    )
    if ((offer && placement.test(offer[1])) || directAcceptance.test(part)) yes = true
  }
  if (no === yes) return
  return no ? 'Declined' : 'Accepted'
}
