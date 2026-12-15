import { describe, expect, jest, test } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { postprocessSection } from '@/utils/section-postprocess.js';

function extractSection(md: string, heading: string): string {
  const pattern = new RegExp(`###\\s+${heading}[\\s\\S]*?(?=###\\s+|$)`, 'i');
  const match = md.match(pattern);
  return match ? match[0] : '';
}

describe('postprocessSection', () => {
  test('moves dependency update bullets from Changed to Chore', () => {
    const markdown = [
      '## [v1.2.3] - 2025-01-01',
      '',
      '### Changed',
      '',
      '- chore(deps): Update dependency prettier to v3.8.0',
      '- Refactor core pipeline',
      '',
      '### Fixed',
      '',
      '- Fix bug',
      '',
    ].join('\n');

    const out = postprocessSection(markdown, {});
    const changedSection = extractSection(out, 'Changed');
    const choreSection = extractSection(out, 'Chore');

    expect(changedSection).toContain('- Refactor core pipeline');
    expect(changedSection).not.toContain(
      'chore(deps): Update dependency prettier to v3.8.0',
    );
    expect(choreSection).toContain(
      '- chore(deps): Update dependency prettier to v3.8.0',
    );
  });

  test('reuses an existing Chore section instead of creating a duplicate', () => {
    const markdown = [
      '## [v1.2.3] - 2025-01-01',
      '',
      '### Changed',
      '',
      '- chore(deps): Update dependency prettier to v3.8.0',
      '- Refactor core pipeline',
      '',
      '### Fixed',
      '',
      '- Fix bug',
      '',
      '### Chore',
      '',
      '- Adjust release scripts',
      '',
    ].join('\n');

    const expected = [
      '## [v1.2.3] - 2025-01-01',
      '',
      '### Changed',
      '',
      '- Refactor core pipeline',
      '',
      '### Fixed',
      '',
      '- Fix bug',
      '',
      '### Chore',
      '',
      '- Adjust release scripts',
      '- chore(deps): Update dependency prettier to v3.8.0',
      '',
    ].join('\n');

    const out = postprocessSection(markdown, {});

    expect(out).toBe(expected);
  });

  test('avoids duplicating an identical dependency entry already in Chore', () => {
    const markdown = [
      '## [v1.2.3] - 2025-01-01',
      '',
      '### Changed',
      '',
      '- chore(deps): Update dependency prettier to v3.8.0',
      '- Refactor core pipeline',
      '',
      '### Chore',
      '',
      '- Adjust release scripts',
      '- chore(deps): Update dependency prettier to v3.8.0',
      '',
    ].join('\n');

    const expected = [
      '## [v1.2.3] - 2025-01-01',
      '',
      '### Changed',
      '',
      '- Refactor core pipeline',
      '',
      '### Chore',
      '',
      '- Adjust release scripts',
      '- chore(deps): Update dependency prettier to v3.8.0',
      '',
    ].join('\n');

    const out = postprocessSection(markdown, {});

    expect(out).toBe(expected);
  });

  test('removes the Changed section when all entries are relocated', () => {
    const markdown = [
      '## [v1.2.3] - 2025-01-01',
      '',
      '### Changed',
      '',
      '- chore(deps): Update dependency prettier to v3.8.0',
      '',
      '### Fixed',
      '',
      '- Fix bug',
      '',
    ].join('\n');

    const expected = [
      '## [v1.2.3] - 2025-01-01',
      '',
      '### Fixed',
      '',
      '- Fix bug',
      '',
      '### Chore',
      '',
      '- chore(deps): Update dependency prettier to v3.8.0',
      '',
    ].join('\n');

    const out = postprocessSection(markdown, {});

    expect(out).toBe(expected);
  });

  test('preserves original markdown when no dependency updates are present', () => {
    const markdown = [
      '## [v1.2.3] - 2025-01-01',
      '',
      '### Added',
      '',
      '- Add feature A',
      '',
      '### Changed',
      '',
      '- Refactor core pipeline',
      '',
      '### Fixed',
      '',
      '- Fix bug',
      '',
      '### Chore',
      '',
      '- Adjust release scripts',
      '',
    ].join('\n');

    const out = postprocessSection(markdown, {});

    expect(out).toBe(markdown);
  });

  test('is idempotent when postprocessSection is run twice', () => {
    const markdown = [
      '## [v1.2.3] - 2025-01-01',
      '',
      '### Changed',
      '',
      '- chore(deps): Update dependency prettier to v3.8.0',
      '- Refactor core pipeline',
      '',
      '### Fixed',
      '',
      '- Fix bug',
      '',
    ].join('\n');

    const expected = [
      '## [v1.2.3] - 2025-01-01',
      '',
      '### Changed',
      '',
      '- Refactor core pipeline',
      '',
      '### Fixed',
      '',
      '- Fix bug',
      '',
      '### Chore',
      '',
      '- chore(deps): Update dependency prettier to v3.8.0',
      '',
    ].join('\n');

    const firstPass = postprocessSection(markdown, {});
    const secondPass = postprocessSection(firstPass, {});

    expect(firstPass).toBe(expected);
    expect(secondPass).toBe(firstPass);
  });

  test('does not modify when Breaking Changes is already at the top', () => {
    const markdown = [
      '## [v1.2.3] - 2025-01-01',
      '',
      '### Breaking Changes',
      '',
      '- Remove legacy flag',
      '',
      '### Added',
      '',
      '- Add feature A',
      '',
    ].join('\n');

    const out = postprocessSection(markdown, {});

    expect(out).toBe(markdown);
  });

  test('moves Breaking Changes in the middle to the top', () => {
    const markdown = [
      '## [v1.2.3] - 2025-01-01',
      '',
      '### Added',
      '',
      '- Add feature A',
      '',
      '### Breaking Changes',
      '',
      '- Remove legacy flag',
      '',
      '### Fixed',
      '',
      '- Fix bug',
      '',
    ].join('\n');

    const expected = [
      '## [v1.2.3] - 2025-01-01',
      '',
      '### Breaking Changes',
      '',
      '- Remove legacy flag',
      '',
      '### Added',
      '',
      '- Add feature A',
      '',
      '### Fixed',
      '',
      '- Fix bug',
      '',
    ].join('\n');

    const out = postprocessSection(markdown, {});

    expect(out).toBe(expected);
  });

  test('moves Breaking Changes at the end to the top', () => {
    const markdown = [
      '## [v1.2.3] - 2025-01-01',
      '',
      '### Added',
      '',
      '- Add feature A',
      '',
      '### Fixed',
      '',
      '- Fix bug',
      '',
      '### Breaking Changes',
      '',
      '- Remove legacy flag',
      '',
    ].join('\n');

    const expected = [
      '## [v1.2.3] - 2025-01-01',
      '',
      '### Breaking Changes',
      '',
      '- Remove legacy flag',
      '',
      '### Added',
      '',
      '- Add feature A',
      '',
      '### Fixed',
      '',
      '- Fix bug',
      '',
    ].join('\n');

    const out = postprocessSection(markdown, {});

    expect(out).toBe(expected);
  });

  test('consolidates multiple Breaking Changes sections at the top', () => {
    const markdown = [
      '## [v1.2.3] - 2025-01-01',
      '',
      '### Added',
      '',
      '- Add feature A',
      '',
      '### Breaking Changes',
      '',
      '- Remove legacy flag',
      '',
      '### Fixed',
      '',
      '- Fix bug',
      '',
      '### Breaking Changes',
      '',
      '- Drop old config format',
      '',
      '### Chore',
      '',
      '- Adjust scripts',
      '',
    ].join('\n');

    const expected = [
      '## [v1.2.3] - 2025-01-01',
      '',
      '### Breaking Changes',
      '',
      '- Remove legacy flag',
      '',
      '- Drop old config format',
      '',
      '### Added',
      '',
      '- Add feature A',
      '',
      '### Fixed',
      '',
      '- Fix bug',
      '',
      '### Chore',
      '',
      '- Adjust scripts',
      '',
    ].join('\n');

    const out = postprocessSection(markdown, {});

    expect(out).toBe(expected);
  });

  test('does not move an empty Breaking Changes section', () => {
    const markdown = [
      '## [v1.2.3] - 2025-01-01',
      '',
      '### Added',
      '',
      '- Add feature A',
      '',
      '### Breaking Changes',
      '',
      '',
      '### Fixed',
      '',
      '- Fix bug',
      '',
    ].join('\n');

    const out = postprocessSection(markdown, {});

    expect(out.indexOf('### Added')).toBeLessThan(
      out.indexOf('### Breaking Changes'),
    );
    expect(out.indexOf('### Breaking Changes')).toBeLessThan(
      out.indexOf('### Fixed'),
    );
    const breakingSection = extractSection(out, 'Breaking Changes');
    expect(breakingSection).not.toMatch(/^\s*-\s+/m);
  });

  test('does not modify when Breaking Changes is absent', () => {
    const markdown = [
      '## [v1.2.3] - 2025-01-01',
      '',
      '### Added',
      '',
      '- Add feature A',
      '',
      '### Fixed',
      '',
      '- Fix bug',
      '',
    ].join('\n');

    const out = postprocessSection(markdown, {});

    expect(out).toBe(markdown);
  });

  test('consolidates multiple Breaking Changes sections already at the top', () => {
    const markdown = [
      '## [v1.2.3] - 2025-01-01',
      '',
      '### Breaking Changes',
      '',
      '- Remove legacy flag',
      '',
      '### Breaking Changes',
      '',
      '- Drop old config format',
      '',
      '### Added',
      '',
      '- Add feature A',
      '',
    ].join('\n');

    const expected = [
      '## [v1.2.3] - 2025-01-01',
      '',
      '### Breaking Changes',
      '',
      '- Remove legacy flag',
      '',
      '- Drop old config format',
      '',
      '### Added',
      '',
      '- Add feature A',
      '',
    ].join('\n');

    const out = postprocessSection(markdown, {});

    expect(out).toBe(expected);
  });

  test('collapses a duplicated link wrapper in the v0.14.0 release notes and keeps fenced code and valid links', () => {
    const changelog = readFileSync(
      resolve(process.cwd(), 'CHANGELOG.md'),
      'utf8',
    );
    const startIndex = changelog.indexOf('## [v0.14.0]');
    const endIndex = changelog.indexOf('## [v0.13.1]', startIndex);
    const releaseSection = changelog.slice(startIndex, endIndex);
    const trackerNested =
      '[[v1 release tracker](https://github.com/necoz-oss/changelog-bot/issues/409)](https://github.com/necoz-oss/changelog-bot/issues/409)';
    const trackerExpected =
      '[v1 release tracker](https://github.com/necoz-oss/changelog-bot/issues/409)';
    const markdown = [
      releaseSection,
      '### Extra',
      '',
      '- See [the docs](https://example.com/docs)',
      '',
      '```md',
      '[[v1 release tracker](https://example.com/x)](https://example.com/x)',
      '```',
      '',
    ].join('\n');

    const out = postprocessSection(markdown, {});

    expect(out).toContain(`Follow our progress in the ${trackerExpected}`);
    expect(out).not.toContain(trackerNested);
    expect(out).toContain('[the docs](https://example.com/docs)');
    expect(out).toContain(
      '```md\n[[v1 release tracker](https://example.com/x)](https://example.com/x)\n```',
    );
    expect(postprocessSection(out, {})).toBe(out);
  });

  test('keeps a nested link pattern inside inline code spans unchanged', () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const literal = '`[[label](https://example.com/x)](https://example.com/x)`';
    const markdown = [
      '## [v1.0.0] - 2026-01-01',
      '',
      '### Documentation',
      '',
      `- Use ${literal} to nest links`,
      `- Fix [[label](https://example.com/y)](https://example.com/y) and ${literal}`,
      '',
    ].join('\n');

    try {
      const out = postprocessSection(markdown, {});

      expect(out).toContain(`- Use ${literal} to nest links`);
      expect(out).toContain(
        `- Fix [label](https://example.com/y) and ${literal}`,
      );
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  test('warns and leaves a nested link with differing destinations unchanged', () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const ambiguous =
      '- Read [[guide](https://example.com/guide)](https://example.com/other)';
    const markdown = [
      '## [v1.0.0] - 2026-01-01',
      '',
      '### Changed',
      '',
      ambiguous,
      '',
    ].join('\n');

    try {
      const out = postprocessSection(markdown, {});

      expect(out).toContain(ambiguous);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining(
          '[[guide](https://example.com/guide)](https://example.com/other)',
        ),
      );
    } finally {
      warnSpy.mockRestore();
    }
  });
});
