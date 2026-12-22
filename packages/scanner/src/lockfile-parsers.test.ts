import { describe, expect, it } from "vitest";
import {
  extractDependenciesFromManifests,
  parseGoMod,
  parsePackageJsonDeps,
  parsePackageLockJson,
  parsePnpmLockYaml,
  parsePyprojectToml,
  parseRequirementsTxtDeps,
  parseTomlPackageBlocks,
  parseYarnLock,
} from "./lockfile-parsers";

describe("npm lockfile parsers", () => {
  it("parses package-lock.json v2/v3 packages and skips links/root", () => {
    const content = JSON.stringify({
      lockfileVersion: 3,
      packages: {
        "": { name: "app", version: "1.0.0" },
        "packages/web": { link: true },
        "node_modules/lodash": { version: "4.17.20" },
        "node_modules/foo/node_modules/@babel/core": { version: "7.24.0" },
      },
    });

    const deps = parsePackageLockJson(content, "apps/web/package-lock.json");
    expect(deps).toEqual([
      {
        name: "lodash",
        version: "4.17.20",
        ecosystem: "npm",
        findingEcosystem: "npm",
        manifestPath: "apps/web/package-lock.json",
      },
      {
        name: "@babel/core",
        version: "7.24.0",
        ecosystem: "npm",
        findingEcosystem: "npm",
        manifestPath: "apps/web/package-lock.json",
      },
    ]);
  });

  it("parses package-lock.json v1 nested dependencies and handles invalid JSON", () => {
    const content = JSON.stringify({
      lockfileVersion: 1,
      dependencies: {
        express: {
          version: "4.18.2",
          dependencies: { ms: { version: "2.1.2" } },
        },
      },
    });

    const deps = parsePackageLockJson(content);
    expect(deps.map((d) => `${d.name}@${d.version}`)).toEqual([
      "express@4.18.2",
      "ms@2.1.2",
    ]);
    expect(parsePackageLockJson("{broken")).toEqual([]);
    expect(parsePackageLockJson("{}")).toEqual([]);
  });

  it("parses pnpm-lock.yaml v6 and v9 entries including scoped packages", () => {
    const yaml = `
lockfileVersion: '9.0'
# comment
importers:
  .: {}

packages:
  'lodash@4.17.21':
    resolution: {integrity: sha512-abc}
  /@babel/core@7.24.0(typescript@5.4.0):
    resolution: {integrity: sha512-def}
    transitivePeerDependencies:
      - supports-color
  /zod@3.22.4:
    resolution: {integrity: sha512-ghi}

snapshots:
  lodash@4.17.21: {}
`;
    const deps = parsePnpmLockYaml(yaml);
    expect(deps.map((d) => `${d.name}@${d.version}`)).toEqual([
      "lodash@4.17.21",
      "@babel/core@7.24.0",
      "zod@3.22.4",
    ]);
  });

  it("parses yarn.lock v1 and Berry blocks", () => {
    const yarn = `
# yarn lockfile v1
__metadata:
  version: 8

"@babel/core@^7.24.0":
  version "7.24.3"
  resolved "https://registry.yarnpkg.com/..."

lodash@^4.17.21, lodash@~4.17.20:
  version: 4.17.21
`;
    const deps = parseYarnLock(yarn);
    expect(deps.map((d) => `${d.name}@${d.version}`)).toEqual([
      "@babel/core@7.24.3",
      "lodash@4.17.21",
    ]);
  });

  it("skips non-semver specs in package.json", () => {
    const content = JSON.stringify({
      dependencies: {
        local: "file:../pkg",
        gitdep: "git+https://github.com/org/repo#v1.2.3",
        lodash: "^4.17.21",
      },
    });
    expect(parsePackageJsonDeps(content).map((d) => d.name)).toEqual([
      "lodash",
    ]);
  });
});

describe("python, go, and rust parsers", () => {
  it("parses requirements.txt with extras", () => {
    const deps = parseRequirementsTxtDeps(
      "# comment\n-r dev.txt\nuvicorn[standard]>=0.27.0\n"
    );
    expect(deps.map((d) => `${d.name}@${d.version}`)).toEqual([
      "uvicorn@0.27.0",
    ]);
  });

  it("parses pyproject.toml [project] dependencies (single-line and multi-line)", () => {
    const toml = `
[build-system]
requires = ["hatchling"]

[project]
name = "app"
dependencies = [
  "fastapi>=0.110.0",
  "pydantic[email]==2.6.1",
]

[tool.ruff]
line-length = 88
`;
    const single = `
[project]
dependencies = ["httpx~=0.27.0", "unversioned"]
`;
    expect(
      parsePyprojectToml(toml).map((d) => `${d.name}@${d.version}`)
    ).toEqual(["fastapi@0.110.0", "pydantic@2.6.1"]);
    expect(
      parsePyprojectToml(single).map((d) => `${d.name}@${d.version}`)
    ).toEqual(["httpx@0.27.0"]);
  });

  it("parses uv.lock / poetry.lock / Cargo.lock [[package]] blocks", () => {
    const lock = `
version = 1

[[package]]
name = "requests"
version = "2.31.0"

[[package]]
name = "urllib3"
version = "2.2.1"

[metadata]
lock-version = "1.0"
`;
    const pyDeps = parseTomlPackageBlocks(lock, "PyPI", "python", "uv.lock");
    expect(pyDeps.map((d) => `${d.name}@${d.version}`)).toEqual([
      "requests@2.31.0",
      "urllib3@2.2.1",
    ]);
  });

  it("parses go.mod single and block require statements", () => {
    const goMod = `
module github.com/acme/api

go 1.22

require github.com/gin-gonic/gin v1.9.1

require (
  golang.org/x/crypto v0.19.0 // indirect
  github.com/google/uuid v1.6.0
)
`;
    const deps = parseGoMod(goMod, "services/go.mod");
    expect(deps).toEqual([
      {
        name: "github.com/gin-gonic/gin",
        version: "v1.9.1",
        ecosystem: "Go",
        findingEcosystem: "go",
        manifestPath: "services/go.mod",
      },
      {
        name: "golang.org/x/crypto",
        version: "v0.19.0",
        ecosystem: "Go",
        findingEcosystem: "go",
        manifestPath: "services/go.mod",
      },
      {
        name: "github.com/google/uuid",
        version: "v1.6.0",
        ecosystem: "Go",
        findingEcosystem: "go",
        manifestPath: "services/go.mod",
      },
    ]);
  });
});

describe("extractDependenciesFromManifests", () => {
  it("prefers lockfiles over loose manifests in the same dir and deduplicates", () => {
    const deps = extractDependenciesFromManifests([
      {
        type: "npm",
        path: "package.json",
        content: JSON.stringify({ dependencies: { lodash: "^4.17.0" } }),
      },
      {
        type: "npm",
        path: "pnpm-lock.yaml",
        content: "packages:\n  /lodash@4.17.21:\n    resolution: {}\n",
      },
      {
        type: "npm",
        path: "apps/web/package.json",
        content: JSON.stringify({
          dependencies: { lodash: "4.17.21", zod: "3.22.0" },
        }),
      },
      {
        type: "python",
        path: "services/api/pyproject.toml",
        content: '[project]\ndependencies = ["flask==2.0.0"]',
      },
      {
        type: "python",
        path: "services/api/uv.lock",
        content: '[[package]]\nname = "flask"\nversion = "3.0.2"\n',
      },
      {
        type: "python",
        path: "services/worker/poetry.lock",
        content: '[[package]]\nname = "celery"\nversion = "5.3.6"\n',
      },
      {
        type: "cargo",
        path: "Cargo.lock",
        content: '[[package]]\nname = "serde"\nversion = "1.0.197"\n',
      },
      {
        type: "composer",
        path: "composer.json",
        content: "{}",
      },
    ]);

    expect(deps.map((d) => `${d.ecosystem}:${d.name}@${d.version}`)).toEqual([
      "npm:lodash@4.17.21",
      "PyPI:flask@3.0.2",
      "PyPI:celery@5.3.6",
      "crates.io:serde@1.0.197",
    ]);
    expect(deps.find((d) => d.name === "lodash")?.manifestPath).toBe(
      "pnpm-lock.yaml"
    );
  });

  it("suppresses nested workspace package.json manifests when an ancestor lockfile exists", () => {
    const deps = extractDependenciesFromManifests([
      {
        type: "npm",
        path: "pnpm-lock.yaml",
        content: "lockfileVersion: '9.0'\npackages:\n  hono@4.13.16:\n",
      },
      {
        type: "npm",
        path: "apps/server/package.json",
        content: JSON.stringify({ dependencies: { hono: "^4.8.2" } }),
      },
      {
        type: "npm",
        path: "standalone/app/package.json",
        content: JSON.stringify({ dependencies: { express: "^4.19.2" } }),
      },
    ]);

    expect(deps.map((d) => `${d.name}@${d.version}`)).toEqual(["hono@4.13.16"]);
    expect(
      extractDependenciesFromManifests([
        {
          type: "npm",
          path: "standalone/app/package.json",
          content: JSON.stringify({ dependencies: { express: "^4.19.2" } }),
        },
      ]).map((d) => `${d.name}@${d.version}`)
    ).toEqual(["express@4.19.2"]);
  });
});
