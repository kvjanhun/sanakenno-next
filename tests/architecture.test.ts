import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '..');
const MAX_LINES_PER_FILE = 500;

function walkFiles(dir: string, exts: string[]): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

describe('Architectural Fitness Guardrails', () => {
  it('keeps every source, script, and test file under the 500-line monolith ceiling', () => {
    const files = [
      ...walkFiles(path.join(ROOT, 'packages'), ['.ts', '.tsx']),
      ...walkFiles(path.join(ROOT, 'tests'), ['.ts', '.tsx']),
      ...walkFiles(path.join(ROOT, 'scripts'), ['.ts', '.tsx']),
    ];
    const oversized = files
      .map((file) => ({
        file: path.relative(ROOT, file).replaceAll('\\', '/'),
        lines: fs.readFileSync(file, 'utf8').split('\n').length,
      }))
      .filter((item) => item.lines > MAX_LINES_PER_FILE);

    expect(oversized).toEqual([]);
  });

  it('forbids direct fetch() calls anywhere in @sanakenno/web and @sanakenno/admin (use typed RPC client)', () => {
    const frontendFiles = [
      ...walkFiles(path.join(ROOT, 'packages/web/src'), ['.ts', '.tsx']),
      ...walkFiles(path.join(ROOT, 'packages/admin/src'), ['.ts', '.tsx']),
    ];
    const violations: string[] = [];

    for (const file of frontendFiles) {
      const rel = path.relative(ROOT, file).replaceAll('\\', '/');
      const content = fs.readFileSync(file, 'utf8');
      if (/\bfetch\s*\(/.test(content)) {
        violations.push(rel);
      }
    }

    expect(violations).toEqual([]);
  });

  it('enforces type-only imports from @sanakenno/server inside @sanakenno/web and @sanakenno/admin, and zero @sanakenno/web imports inside @sanakenno/admin', () => {
    const webFiles = walkFiles(path.join(ROOT, 'packages/web/src'), ['.ts', '.tsx']);
    const adminFiles = walkFiles(path.join(ROOT, 'packages/admin/src'), ['.ts', '.tsx']);
    const violations: string[] = [];

    for (const file of [...webFiles, ...adminFiles]) {
      const rel = path.relative(ROOT, file).replaceAll('\\', '/');
      const content = fs.readFileSync(file, 'utf8');
      if (/import\s+(?!type\b)[^;]*from\s+['"]@sanakenno\/server/.test(content)) {
        violations.push(rel);
      }
    }

    for (const file of adminFiles) {
      const rel = path.relative(ROOT, file).replaceAll('\\', '/');
      const content = fs.readFileSync(file, 'utf8');
      if (/from\s+['"](@sanakenno\/web|(\.\.\/)+web)/.test(content)) {
        violations.push(rel);
      }
    }

    expect(violations).toEqual([]);
  });

  it('confines Kysely SQL queries, better-sqlite3, and @libsql/client to *.queries.ts and src/db/', () => {
    const serverFiles = walkFiles(path.join(ROOT, 'packages/server/src'), ['.ts']);
    const queryViolations: string[] = [];
    const sqliteImportViolations: string[] = [];
    const libsqlImportViolations: string[] = [];

    for (const file of serverFiles) {
      const rel = path.relative(ROOT, file).replaceAll('\\', '/');
      const content = fs.readFileSync(file, 'utf8');
      const isDbLayer = rel.startsWith('packages/server/src/db/');
      const isQueriesFile = rel.endsWith('.queries.ts');

      if (!isDbLayer && !isQueriesFile) {
        if (/\.(selectFrom|insertInto|updateTable|deleteFrom)\s*\(|\bsql`/.test(content)) {
          queryViolations.push(rel);
        }
      }

      if (!isDbLayer && /from\s+['"]better-sqlite3['"]/.test(content)) {
        sqliteImportViolations.push(rel);
      }

      if (!isDbLayer && /from\s+['"]@libsql\/client['"]/.test(content)) {
        libsqlImportViolations.push(rel);
      }
    }

    expect(queryViolations).toEqual([]);
    expect(sqliteImportViolations).toEqual([]);
    expect(libsqlImportViolations).toEqual([]);
  });

  it('requires method-chained Hono routes in *.routes.ts so AppType RPC inference stays intact', () => {
    const routeFiles = walkFiles(path.join(ROOT, 'packages/server/src/features'), ['.routes.ts']);
    const violations: string[] = [];

    for (const file of routeFiles) {
      const rel = path.relative(ROOT, file).replaceAll('\\', '/');
      const content = fs.readFileSync(file, 'utf8');
      if (/^\s*(?!return\b)[a-zA-Z_$][\w$]*\.(get|post|put|delete|patch)\s*\(/m.test(content)) {
        violations.push(rel);
      }
    }

    expect(violations).toEqual([]);
  });

  it('requires @hono/zod-validator and @sanakenno/shared schemas across server route slices', () => {
    const validatedRoutes = [
      'packages/server/src/features/puzzle/puzzle.routes.ts',
      'packages/server/src/features/puzzle/archive.routes.ts',
      'packages/server/src/features/player-auth/player-auth.routes.ts',
      'packages/server/src/features/player-sync/player-sync.routes.ts',
      'packages/server/src/features/telemetry/telemetry.routes.ts',
      'packages/server/src/features/admin-auth/admin-auth.routes.ts',
      'packages/server/src/features/admin-puzzles/admin-puzzles.routes.ts',
      'packages/server/src/features/admin-suggestions/admin-suggestions.routes.ts',
      'packages/server/src/features/admin-analytics/admin-analytics.routes.ts',
      'packages/server/src/features/admin-word-review/admin-word-review.routes.ts',
    ];
    const violations: string[] = [];

    for (const rel of validatedRoutes) {
      const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      if (
        !content.includes("from '@hono/zod-validator'") ||
        !content.includes('zValidator(') ||
        !content.includes("from '@sanakenno/shared'")
      ) {
        violations.push(rel);
      }
    }

    expect(violations).toEqual([]);
  });

  it('forbids hardcoded hex colours in React components (.tsx) — use CSS custom properties', () => {
    const tsxFiles = [
      ...walkFiles(path.join(ROOT, 'packages/web/src'), ['.tsx']),
      ...walkFiles(path.join(ROOT, 'packages/admin/src'), ['.tsx']),
    ];
    const violations: string[] = [];

    for (const file of tsxFiles) {
      const rel = path.relative(ROOT, file).replaceAll('\\', '/');
      const content = fs.readFileSync(file, 'utf8');
      if (/#[0-9a-fA-F]{3,8}\b/.test(content)) {
        violations.push(rel);
      }
    }

    expect(violations).toEqual([]);
  });

  it('requires every var(--color-*) referenced in @sanakenno/web and @sanakenno/admin to be defined in tokens.css', () => {
    const tokensCss = fs.readFileSync(
      path.join(ROOT, 'packages/web/src/styles/tokens.css'),
      'utf8',
    );
    const definedTokens = new Set<string>();
    for (const match of tokensCss.matchAll(/(--color-[a-z0-9-]+)\s*:/g)) {
      definedTokens.add(match[1]!);
    }

    const frontendFiles = [
      ...walkFiles(path.join(ROOT, 'packages/web/src'), ['.ts', '.tsx', '.css']),
      ...walkFiles(path.join(ROOT, 'packages/admin/src'), ['.ts', '.tsx', '.css']),
    ];
    const missing: string[] = [];

    for (const file of frontendFiles) {
      const rel = path.relative(ROOT, file).replaceAll('\\', '/');
      const content = fs.readFileSync(file, 'utf8');
      for (const match of content.matchAll(/var\(\s*(--color-[a-z0-9-]+)\s*[,)]/g)) {
        const token = match[1]!;
        if (!definedTokens.has(token)) {
          missing.push(`${rel}: ${token}`);
        }
      }
    }

    expect(missing).toEqual([]);
  });

  it('keeps pinch-to-zoom enabled in packages/web/index.html viewport meta tag', () => {
    const html = fs.readFileSync(path.join(ROOT, 'packages/web/index.html'), 'utf8');
    const viewportMatch = html.match(/<meta\s+name="viewport"\s+content="([^"]+)"/i);
    expect(viewportMatch).not.toBeNull();
    const content = viewportMatch![1]!;
    expect(content).not.toContain('user-scalable=no');
    expect(content).not.toContain('maximum-scale=1.0');
    expect(content).toContain('width=device-width');
    expect(content).toContain('initial-scale=1.0');
  });

  it('keeps @sanakenno/shared pure (no server/web imports, no Node/DOM/storage I/O)', () => {
    const sharedFiles = walkFiles(path.join(ROOT, 'packages/shared/src'), ['.ts']);
    const violations: string[] = [];

    for (const file of sharedFiles) {
      const rel = path.relative(ROOT, file).replaceAll('\\', '/');
      const content = fs.readFileSync(file, 'utf8');
      const codeOnly = content.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
      const hasForbiddenImport =
        /from\s+['"](@sanakenno\/(server|web)|@libsql\/client|better-sqlite3|kysely|hono|react|node:|fs|path|crypto)/.test(
          codeOnly,
        );
      const hasForbiddenGlobal =
        /\b(window|document|localStorage|sessionStorage|fetch)\b|\bprocess\.env\b/.test(codeOnly);

      if (hasForbiddenImport || hasForbiddenGlobal) {
        violations.push(rel);
      }
    }

    expect(violations).toEqual([]);
  });

  it('enforces documentation single-ownership symlinks and forbids changelog prose', () => {
    for (const linkName of ['CLAUDE.md', 'GEMINI.md']) {
      const fullPath = path.join(ROOT, linkName);
      expect(fs.lstatSync(fullPath).isSymbolicLink()).toBe(true);
      expect(fs.readlinkSync(fullPath)).toBe('AGENTS.md');
    }

    for (const docName of ['PROJECT_MAP.md', 'README.md']) {
      const content = fs.readFileSync(path.join(ROOT, docName), 'utf8');
      expect(content).not.toMatch(/\b(used to|no longer|previously|was moved|was renamed)\b/i);
    }

    for (const file of [
      'OPEN_SOURCE_LICENSES.md',
      'packages/web/src/features/modals/licenses.ts',
    ]) {
      const content = fs.readFileSync(path.join(ROOT, file), 'utf8');
      expect(content).toMatch(/\bLucide\b/i);
    }

    for (const file of [
      'PROJECT_MAP.md',
      'README.md',
      'OPEN_SOURCE_LICENSES.md',
      'packages/web/src/features/modals/licenses.ts',
    ]) {
      const content = fs.readFileSync(path.join(ROOT, file), 'utf8');
      expect(content).not.toMatch(/\bLitestream\b/i);
    }

    for (const pkgRel of ['packages/web/package.json', 'packages/admin/package.json']) {
      const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, pkgRel), 'utf8')) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      expect(pkg.dependencies?.['@sanakenno/server']).toBeUndefined();
      expect(pkg.devDependencies?.['@sanakenno/server']).toBe('workspace:*');
    }

    const serverPkg = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'packages/server/package.json'), 'utf8'),
    ) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    expect(serverPkg.dependencies?.['tsx']).toBeUndefined();
    expect(serverPkg.devDependencies?.['tsx']).toBeDefined();
  });

  it('keeps specs/NN-*.md files structurally valid and synchronized with specs/00-backlog.md', () => {
    const backlogContent = fs.readFileSync(path.join(ROOT, 'specs/00-backlog.md'), 'utf8');
    const specDirs = [
      { dir: path.join(ROOT, 'specs'), relPrefix: '' },
      { dir: path.join(ROOT, 'specs/archive'), relPrefix: 'archive/' },
    ];

    for (const { dir, relPrefix } of specDirs) {
      if (!fs.existsSync(dir)) continue;
      const specFiles = fs
        .readdirSync(dir)
        .filter((name) => /^\d{2}-.*\.md$/.test(name) && name !== '00-backlog.md');

      for (const specFile of specFiles) {
        const content = fs.readFileSync(path.join(dir, specFile), 'utf8');
        const statusRegex =
          /^Status:\s*(draft|pending|approved|in-progress|ready-for-curation|shipped)$/m;
        const statusMatch = statusRegex.exec(content);
        expect(statusMatch, `${specFile} must have a valid Status header`).not.toBeNull();
        expect(content, `${specFile} must have a Branch header`).toMatch(
          /^Branch:\s*spec\/\d{2}-/m,
        );

        for (const requiredHeading of [
          '## 1. Objective',
          '## 2. Invariants & Non-Goals',
          '## 3. Contract & Architecture',
          '## 4. Acceptance Criteria',
        ]) {
          expect(content, `${specFile} missing ${requiredHeading}`).toContain(requiredHeading);
        }

        const status = statusMatch?.[1];
        if (relPrefix === 'archive/') {
          expect(status, `Archived spec ${specFile} must be shipped`).toBe('shipped');
        } else {
          expect(content, `${specFile} must have Execution: isolated or sequential header`).toMatch(
            /^Execution:\s*(isolated|sequential)$/m,
          );
        }

        const escapedFile = `${relPrefix}${specFile}`.replaceAll('.', '\\.');
        const backlogRowRegex = new RegExp(`\\(${escapedFile}\\)\\s*\\|\\s*\`${status}\``);
        expect(
          backlogContent,
          `specs/00-backlog.md status for ${relPrefix}${specFile} must match Status: ${status}`,
        ).toMatch(backlogRowRegex);
      }
    }
  });

  it('validates .agents/skills/*/SKILL.md, .agents/environment.json, and absence of legacy .agent/skills or hardcoded /Users/ paths', () => {
    expect(
      fs.existsSync(path.join(ROOT, '.agent/skills')),
      'Legacy .agent/skills must not exist — migrate to .agents/skills',
    ).toBe(false);

    const skillsDir = path.join(ROOT, '.agents/skills');
    const entries = fs
      .readdirSync(skillsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory());
    const skillNames = entries.map((entry) => entry.name);
    for (const requiredSkill of [
      'spec-next',
      'execute-spec',
      'critic-audit',
      'curate-accept',
      'autonomous-loop',
    ]) {
      expect(skillNames, `Missing required skill: ${requiredSkill}`).toContain(requiredSkill);
    }

    for (const entry of entries) {
      const skillFile = path.join(skillsDir, entry.name, 'SKILL.md');
      expect(fs.existsSync(skillFile), `${entry.name}/SKILL.md must exist`).toBe(true);
      const content = fs.readFileSync(skillFile, 'utf8');
      expect(content, `${entry.name}/SKILL.md must have valid YAML frontmatter`).toMatch(
        /^---\n[\s\S]*?name:\s*\S+[\s\S]*?description:\s*.+[\s\S]*?\n---/m,
      );
      expect(content, `${entry.name}/SKILL.md must not reference retired test:e2e`).not.toContain(
        'test:e2e',
      );
      expect(content, `${entry.name}/SKILL.md must not hardcode /Users/ macOS paths`).not.toContain(
        '/Users/',
      );
    }

    const template = fs.readFileSync(path.join(ROOT, 'specs/TEMPLATE.md'), 'utf8');
    expect(template, 'specs/TEMPLATE.md must not hardcode /Users/ macOS paths').not.toContain(
      '/Users/',
    );

    const loopSkill = fs.readFileSync(path.join(skillsDir, 'autonomous-loop', 'SKILL.md'), 'utf8');
    expect(loopSkill).toContain('Models: balanced');
    expect(loopSkill).toContain('gemini-helium-high');
    expect(loopSkill).toContain('builder-r<k>');
    expect(loopSkill).toContain('verifier-r<k>');
    expect(loopSkill).toContain('check:round');
    expect(loopSkill).toContain('How to Verify on Staging');
    expect(loopSkill).toMatch(/Never route any loop role.*\*flash\*.*-\s*low/is);

    const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
      scripts?: Record<string, string>;
    };
    expect(rootPkg.scripts?.['check:round']).toContain('test:arch');

    const vitestConfig = fs.readFileSync(path.join(ROOT, 'vitest.config.ts'), 'utf8');
    expect(vitestConfig).toContain("name: 'node'");
    expect(vitestConfig).toContain("environment: 'node'");
    expect(vitestConfig).toContain("name: 'jsdom'");
    expect(vitestConfig).toContain("environment: 'jsdom'");
    expect(typeof window).toBe('undefined');

    const envJsonPath = path.join(ROOT, '.agents/environment.json');
    expect(fs.existsSync(envJsonPath), '.agents/environment.json must exist').toBe(true);
    const envConfig = JSON.parse(fs.readFileSync(envJsonPath, 'utf8')) as { install?: unknown };
    expect(typeof envConfig.install).toBe('string');
    expect(String(envConfig.install).trim().length).toBeGreaterThan(0);
  });

  it('forbids retired legacy next service and host names in active repo files', () => {
    const legacyService = ['sanakenno', 'next'].join('-');
    const legacyHost = ['next', 'sanakenno.fi'].join('.');
    const files = [
      path.join(ROOT, 'package.json'),
      path.join(ROOT, 'PROJECT_MAP.md'),
      path.join(ROOT, 'README.md'),
      path.join(ROOT, '.github/workflows/ci-web.yml'),
      ...walkFiles(path.join(ROOT, 'scripts'), ['.ts', '.tsx', '.js', '.sh']),
      ...walkFiles(path.join(ROOT, 'packages'), ['.ts', '.tsx', '.json', '.html', '.css']),
      ...walkFiles(path.join(ROOT, '.agents'), ['.md', '.json']),
      ...walkFiles(path.join(ROOT, 'tests/integration'), ['.ts', '.tsx']),
    ];

    const violations: string[] = [];
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      if (content.includes(legacyService) || content.includes(legacyHost)) {
        violations.push(path.relative(ROOT, file).replaceAll('\\', '/'));
      }
    }

    expect(violations).toEqual([]);
  });

  it('enforces workspace-safe production dependency install in Dockerfile and ignores temporary GHA credentials', () => {
    const dockerfile = fs.readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8');
    expect(dockerfile).not.toMatch(/\bpnpm\s+prune\b/);
    expect(dockerfile).toContain('pnpm install --prod --frozen-lockfile');
    expect(dockerfile).toContain('COPY --from=build /app/node_modules ./node_modules');
    expect(dockerfile).toContain(
      'COPY --from=build /app/packages/shared/node_modules ./packages/shared/node_modules',
    );
    expect(dockerfile).toContain(
      'COPY --from=build /app/packages/server/node_modules ./packages/server/node_modules',
    );

    for (const ignoreFile of ['.gcloudignore', '.dockerignore']) {
      const lines = fs
        .readFileSync(path.join(ROOT, ignoreFile), 'utf8')
        .split(/\r?\n/)
        .map((line) => line.trim());
      expect(lines, `${ignoreFile} must exclude temporary GHA credential files`).toContain(
        'gha-creds-*.json',
      );
    }
  });
});
