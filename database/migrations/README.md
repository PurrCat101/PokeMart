# Incremental migrations

Start v2 with 002_feature_name.sql. Append one changeset per SQL file to the [master changelog](../liquibase/db.changelog-master.yaml).

~~~yaml
  - changeSet:
      id: v2-002-feature-name
      author: pokemart
      context: schema
      changes:
        - sqlFile: { path: ../migrations/002_feature_name.sql, relativeToChangelogFile: true, splitStatements: true, endDelimiter: ";" }
~~~

Run `npm run test:unit` to verify the mapping. Never edit applied SQL. Submit new seed data separately.
