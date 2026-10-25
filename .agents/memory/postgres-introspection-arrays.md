---
name: PostgreSQL introspection array decoding
description: Catalog name arrays do not necessarily decode as JavaScript arrays in node-postgres.
---

Do not assume a PostgreSQL catalog array arrives as a JavaScript array. Cast arrays of catalog identifiers to `text[]` before inspecting their length or iterating them.

**Why:** With this project's node-postgres setup, an array of `pg_attribute.attname` (`name[]`) arrives as an unparsed string, whereas `text[]` is decoded. Treating the string length as a column count misclassifies ordinary foreign keys as composite keys.

**How to apply:** Normalize catalog types in the introspection query rather than adding string parsing at each consumer. When transferring records, distinguish SQL arrays from JSON columns; they are not interchangeable encodings.
