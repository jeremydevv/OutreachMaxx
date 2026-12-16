// Separate evaluation pages. Keep these labels stable across benchmark runs.
// A false label asks the engine to withhold approval, even if manual review
// could resolve the address. All organizations and people are synthetic.
const cases = []
function evaluate(label, expected, who, contents) {
  cases.push({ label, expected, who, html: contents })
}
const base =
  '<section class="person"><h2>Associate Professor Nora Patel</h2><div>Example University</div><p>Water economics and policy.</p><a href="MAILTO:NPatel@example.edu">Office contact</a></section>'
evaluate('section card', true, 'Nora Patel', base)
evaluate(
  'deduplicated email text',
  true,
  'Nora Patel',
  base.replace('Office contact', 'npatel@example.edu')
)
evaluate(
  'shared organization, two distinct cards',
  true,
  'Nora Patel',
  base + base.replace('Nora Patel', 'Casey Lau').replace('NPatel', 'clau')
)
evaluate(
  'structured position',
  true,
  'Nora Patel',
  base
    .replace('Associate Professor Nora Patel', 'Nora Patel')
    .replace('<div>', '<span class="job-title">Associate Professor</span><div>')
)
evaluate(
  'punctuated name',
  true,
  "Nora O'Neill",
  base.replace('Nora Patel', "Nora O'Neill").replace('NPatel', 'nora.oneill')
)
evaluate(
  'rendered in table row',
  true,
  'Nora Patel',
  '<table><tr><td><span class="person-name">Nora Patel</span><span class="position-title">Professor</span></td><td>Water economics, Example University</td><td>npatel@example.edu</td></tr></table>'
)
evaluate('subdomain card', true, 'Nora Patel', base.replace('@example.edu', '@faculty.example.edu'))
evaluate(
  'name in first child',
  true,
  'Nora Patel',
  base.replace(
    'Associate Professor Nora Patel',
    '<span>Nora Patel</span> · Professor of Statistics'
  )
)
for (const [label, before, after] of [
  ['wrong middle of name', 'Nora Patel', 'Norma Patel'],
  ['different given name in mailbox', 'NPatel', 'neil.patel'],
  ['faculty support', 'NPatel', 'helpdesk'],
  ['personal gmail', '@example.edu', '@gmail.test'],
  ['missing affiliation', 'Example University', 'Other University'],
  ['missing title', 'Associate Professor', 'Clinical Fellow'],
  ['former position', 'Associate Professor', 'Professor Emerita'],
  ['listed as doctoral student', 'Associate Professor', 'Doctoral student'],
  ['conflicting mailto text', 'Office contact', 'other@example.edu'],
  ['aria hidden title', '<h2>', '<h2 aria-hidden="true">'],
  ['hidden address', '<a href', '<a style="visibility: hidden" href'],
  ['two staff addresses', '</section>', '<span>apatel@example.edu</span></section>'],
  ['unrelated script', '<a href', '<script>npatel@example.edu</script><a data-href'],
  ['different person with same surname', 'Nora Patel', 'Nina Patel']
])
  evaluate(label, false, 'Nora Patel', base.replace(before, after))
evaluate(
  'sibling position leakage',
  false,
  'Nora Patel',
  base.replace('Associate Professor', 'Research assistant') +
    '<section class="person"><h2>Professor Iris Webb</h2></section>'
)
evaluate(
  'loose biography',
  false,
  'Nora Patel',
  '<article><p>Example University Professor Nora Patel researches water.</p><a href="mailto:npatel@example.edu">Email</a></article>'
)
export default cases
