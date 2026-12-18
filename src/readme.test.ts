import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

test('README documents Requirements and Verification status before Installation', async () => {
  const readme = (await readFile(new URL('../README.md', import.meta.url), 'utf8')).replace(/\r\n/g, '\n')
  const requirementsAt = readme.indexOf('\n## Requirements\n')
  const verificationAt = readme.indexOf('\n## Verification status\n')
  const installationAt = readme.indexOf('\n## Installation\n')
  assert.ok(requirementsAt > 0, 'missing ## Requirements section')
  assert.ok(verificationAt > 0, 'missing ## Verification status section')
  assert.ok(installationAt > 0, 'missing ## Installation section')
  assert.ok(requirementsAt < installationAt, 'Requirements must precede Installation')
  assert.ok(verificationAt < installationAt, 'Verification status must precede Installation')

  const requirements = readme.slice(requirementsAt, verificationAt)
  assert.match(requirements, /DSH >= 0\.2\.2-rc\.1/)
  assert.match(requirements, /Node \^22\.19 or >=24/)
  assert.match(requirements, /@deepseek-ai\/dsh-web-app/)
  assert.match(requirements, /webServer/)
  assert.match(requirements, /pending/)
  assert.match(requirements, /waiting for service: webServer/)
  assert.match(requirements, /dsh\.profile\.bundles/)
  assert.match(requirements, /@deepseek-ai\/dsh-base/)
  assert.match(requirements, /desktop/)

  const verification = readme.slice(verificationAt, installationAt)
  assert.match(verification, /docs\/install-check\.md/)
  const [verifiedPart = '', notVerifiedPart = ''] = verification.split('Not verified live')
  assert.match(verifiedPart, /0\.2\.2-rc\.1/)
  assert.match(verifiedPart, /guardian_init/)
  assert.match(verifiedPart, /guardian_blind_accept/)
  assert.match(verifiedPart, /schopfloor-auditor/)
  assert.match(verifiedPart, /models\.task/)
  assert.match(verifiedPart, /models\.auditor/)
  assert.match(verifiedPart, /0\.2\.3-alpha\.4/)
  assert.match(verifiedPart, /SSE/)

  assert.match(notVerifiedPart, /cancellation dialog/)
  assert.match(notVerifiedPart, /task subagent run that completes successfully end-to-end/)
  assert.match(notVerifiedPart, /`dsh plugin add`/)
  assert.match(notVerifiedPart, /Skill/)
  assert.match(notVerifiedPart, /SSE updates in the renamed/)

  for (const section of ['## What it does', '## Installation', '## Detailed usage guide', '## MVP limitations', '## License']) {
    assert.ok(readme.includes(`\n${section}\n`), `missing section ${section}`)
  }
  assert.doesNotMatch(readme, /if you need the web UI there/)
})

test('README documents parallel batches and the updated sidebar', async () => {
  const readme = (await readFile(new URL('../README.md', import.meta.url), 'utf8')).replace(/\r\n/g, '\n')
  assert.match(readme, /guardian_add_tasks/)
  assert.match(readme, /limits\.maxConcurrentTasks/)
  assert.match(readme, /Batch finished \(2 task\(s\)\)/)
  assert.match(readme, /Run independent tasks in parallel/)
  assert.doesNotMatch(readme, /Tasks run one at a time per call/)
  assert.match(readme, /compact and detailed views/)
  assert.match(readme, /POST \/guardian\/api\/init/)
  assert.match(readme, /POST \/guardian\/api\/requirement-done/)
  assert.match(readme, /Parse requirements/)
  assert.match(readme, /Confirm done/)
  assert.match(readme, /no Blind button/)
  assert.doesNotMatch(readme, /The tab is read-only/)
  assert.doesNotMatch(readme, /Add requirement\/Confirm done\/Blind buttons are not implemented/)
})
