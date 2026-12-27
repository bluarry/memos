# Store tests

Run from the repository root. `go test` uses an isolated temporary SQLite database for each store test by default and needs no Docker daemon.

```bash
go test -v ./store/...
```

## Database compatibility integration tests

Run these commands with Docker for changes affecting shared database behavior.

```bash
DRIVER=mysql MYSQL_VARIANT=mysql go test -v ./store/test/... # MySQL 8.4
DRIVER=mysql MYSQL_VARIANT=mariadb go test -v ./store/test/... # MariaDB 11.4.13
DRIVER=postgres go test -v ./store/test/... # PostgreSQL 18
```

MariaDB uses the application's `mysql` driver, dialect, and migrations. The MariaDB container enables `ONLY_FULL_GROUP_BY`
alongside its strict SQL mode so shared queries are checked under strict grouping rules.

MariaDB 11.4.13 is the tested compatibility target. Deployments need InnoDB and utf8mb4. Other MariaDB versions, database conversion
between MySQL and MariaDB, and replication between them are outside this coverage. Text ordering and regex behavior can differ;
timestamp accessors use the database session timezone. Exact tag and content-guard comparisons retain explicit binary semantics.

## Upgrade coverage

```bash
go test -v -count=1 -timeout 30m -run 'TestMigration|TestUpgrade|TestFreshInstall' ./store/test/...
```

`TestUpgradeFromCalendarRelease` uses store fixtures for month changes, point releases, RC promotion, and year changes. It
checks data preservation, post-upgrade writes, and restart behavior. Upgrade Smoke runs the migration selection for all four
database targets and separately checks fresh install and upgrade from the previous stable release image via
[`scripts/release_smoke_test.sh`](../../scripts/release_smoke_test.sh).
