import type { MatchInput, MatchValue } from '../../src/main/matching-contract'
import { readFileSync } from 'node:fs'
export function cancelAi(): void {
  /* Test requests complete locally. */
}
export async function askAi(prompt: string): Promise<string> {
  const state = JSON.parse(readFileSync(process.env.OUTREACH_TEST_STATE!, 'utf8'))
  if (process.env.OUTREACH_AI_DELAY) await new Promise((resolve) => setTimeout(resolve, 400))
  if (prompt.startsWith('Classify'))
    return JSON.stringify({
      stage: state.replyStage || 'In progress',
      reason: 'Fixture classification',
      evidence: state.replyBody
    })
  if (prompt.startsWith('Write'))
    return JSON.stringify({
      subject: 'Personalized research inquiry',
      body: 'Hello Test Professor,\n\nMy documented Python water-model project overlaps with your research.\n\nThank you,\nAlex'
    })
  if (prompt.startsWith('Extract profile records')) {
    const materials = JSON.parse(prompt.split('Documents: ')[1])
    return JSON.stringify([
      {
        kind: 'project',
        title: 'Water model',
        summary: 'Built a water model in Python.',
        materialId: materials[0].id,
        quote: 'Water model\nBuilt a water model in Python.',
        details: { skills: 'Python' }
      }
    ])
  }
  if (prompt.startsWith('Extract factual')) {
    const materials = JSON.parse(prompt.split('Materials: ')[1])
    return JSON.stringify([
      {
        category: 'projects',
        text: 'Built a water model in Python.',
        materialId: materials[0].id,
        quote: 'Built a water model in Python.'
      }
    ])
  }
  if (prompt.startsWith('Rank these cached')) {
    const people = JSON.parse(prompt.split('People: ')[1].split(' The previous response')[0])
    return JSON.stringify(
      people.map((p) => ({
        id: p.id,
        score: p.name === 'Test Professor' ? 95 : 30,
        reason: 'Fits the source-backed Python water-model project.',
        selected: p.name === 'Test Professor'
      }))
    )
  }
  if (prompt.startsWith('Resolve these')) return '[]'
  return 'Fixture research conversation'
}

export async function matchWithEvidence(input: MatchInput): Promise<MatchValue[]> {
  if (process.env.OUTREACH_AI_DELAY) await new Promise((resolve) => setTimeout(resolve, 400))
  return input.candidates.map((c) => ({
    id: c.person.id,
    score: c.person.origin === 'test' ? 95 : 30,
    reason: 'Fixture source-backed matching for native service verification.',
    selected: c.person.origin === 'test'
  }))
}
