import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { load } from 'js-yaml';

type ChangeSet = {
  id: string;
  context: string;
  changes: { sqlFile: { path: string; relativeToChangelogFile: boolean } }[];
};

test('each incremental schema changeset runs one matching migration in order', () => {
  const source = readFileSync('database/liquibase/db.changelog-master.yaml', 'utf8');
  const { databaseChangeLog } = load(source) as { databaseChangeLog: { changeSet?: ChangeSet }[] };
  const migrations = readdirSync('database/migrations')
    .filter((name) => name.endsWith('.sql'))
    .sort();
  const applied: string[] = [];
  for (const { changeSet } of databaseChangeLog) {
    if (!changeSet || changeSet.id === 'v2-001-schema' || changeSet.context === 'seed') continue;
    assert.equal(changeSet.context, 'schema');
    assert.equal(changeSet.changes.length, 1);
    const { sqlFile } = changeSet.changes[0];
    assert.equal(sqlFile.relativeToChangelogFile, true);
    assert.match(sqlFile.path, /^\.\.\/migrations\/\d{3}_[a-z0-9_]+\.sql$/);
    const name = sqlFile.path.split('/').pop()!;
    assert.equal(changeSet.id, 'v2-' + name.slice(0, -4).replaceAll('_', '-'));
    applied.push(name);
  }
  assert.deepEqual(applied, migrations);
});
