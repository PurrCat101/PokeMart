const fs = require('node:fs');
const path = require('node:path');
const allure = require('allure-commandline');

process.chdir(path.resolve(__dirname, '..'));
const results = 'allure-results';
const history = 'allure-history';
if (!fs.existsSync(results) || !fs.readdirSync(results).some(file => file.endsWith('-result.json'))) {
  throw new Error('No Allure results. Run the suites with QA_ALLURE=1 first.');
}
if (fs.existsSync(history)) fs.cpSync(history, results + '/history', { recursive: true });
const ci = process.env.GITHUB_RUN_NUMBER;
if (ci) {
  fs.writeFileSync(results + '/executor.json', JSON.stringify({
    name: 'GitHub Actions', type: 'github', buildOrder: Number(ci), buildName: 'Integration #' + ci,
    buildUrl: process.env.GITHUB_SERVER_URL + '/' + process.env.GITHUB_REPOSITORY + '/actions/runs/' + process.env.GITHUB_RUN_ID,
  }));
}
const child = allure(['generate', results, '--clean', '-o', 'allure-report']);
child.on('exit', code => {
  if (code !== 0) process.exit(code ?? 1);
  fs.cpSync('allure-report/history', history, { recursive: true });
  const trends = JSON.parse(fs.readFileSync(history + '/history.json', 'utf8'));
  const mixed = [];
  for (const { items } of Object.values(trends)) {
    const current = items[0];
    const file = current && 'allure-report/data/test-cases/' + current.uid + '.json';
    if (!file || !fs.existsSync(file)) continue;
    const result = JSON.parse(fs.readFileSync(file, 'utf8'));
    const statuses = items.map(item => item.status);
    const changed = statuses.includes('passed') && statuses.some(s => s === 'failed' || s === 'broken');
    if (changed || result.flaky || result.retriesStatusChange) {
      mixed.push({ test: result.fullName, statuses, retryChanged: result.retriesStatusChange });
    }
  }
  fs.writeFileSync('allure-report/mixed-results.json', JSON.stringify(mixed, null, 2));
  console.log('Tests with mixed outcomes (review before classifying as flaky):', mixed.length);
  // Consume this batch only after generation succeeds so the next run isn't counted as retries.
  fs.rmSync(results, { recursive: true });
});
