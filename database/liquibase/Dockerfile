# The official Liquibase image ships without the MySQL JDBC driver, so add it once at build time.
# Pinned so every machine runs the same Liquibase and the same driver.
FROM liquibase/liquibase:4.31.1

# Not `lpm add mysql`: it takes whatever version lpm's list names, does not retry, and on a CI runner a bad
# download ended the whole job with only "Checksum validation failed". The image has no curl retry wrapper of its
# own, so retry here and verify the file against a fixed checksum.
ARG MYSQL_DRIVER_VERSION=8.0.30
ARG MYSQL_DRIVER_SHA256=b5bf2f0987197c30adf74a9e419b89cda4c257da2d1142871f508416d5f2227a
RUN curl -fsSL --retry 5 --retry-delay 3 --retry-all-errors \
      -o /liquibase/lib/mysql-connector-java.jar \
      "https://repo1.maven.org/maven2/mysql/mysql-connector-java/${MYSQL_DRIVER_VERSION}/mysql-connector-java-${MYSQL_DRIVER_VERSION}.jar" \
 && echo "${MYSQL_DRIVER_SHA256}  /liquibase/lib/mysql-connector-java.jar" | sha256sum -c -
