import { appendFileSync } from 'node:fs';
import type { FullConfig, Reporter, Suite, TestCase } from '@playwright/test/reporter';

/** Appends one block per Playwright run to the GitHub job summary, with failed and skipped counted apart. */
export default class CiSummary implements Reporter {
  private root?: Suite;

  onBegin(_config: FullConfig, suite: Suite) {
    this.root = suite;
  }

  onEnd() {
    const file = process.env.GITHUB_STEP_SUMMARY;
    const tests = this.root?.allTests() ?? [];
    if (!file) return;
    const by = (outcome: ReturnType<TestCase['outcome']>) => tests.filter((test) => test.outcome() === outcome);
    const projects = [...new Set(tests.map((test) => test.parent.project()?.name))].join(', ');
    const failed = by('unexpected');
    const skipped = by('skipped');
    const names = (list: TestCase[]) => list.map((test) => `  - ${test.titlePath().slice(1).join(' > ')}`);
    appendFileSync(
      file,
      [
        `### ${projects || 'no tests'}`,
        `passed ${by('expected').length} · failed ${failed.length} · flaky ${by('flaky').length} · skipped ${skipped.length}`,
        ...(failed.length ? ['', 'Failed:', ...names(failed)] : []),
        ...(skipped.length ? ['', 'Skipped:', ...names(skipped)] : []),
        '',
        '',
      ].join('\n'),
    );
  }
}
