// @ts-nocheck
import { test, expect } from '@jest/globals';
import {
  hasSection,
  replaceSection,
  removeAllSections,
  hasDuplicateVersion,
  insertSection,
} from '@/lib/changelog.js';

test('hasSection detects presence by version heading', () => {
  const content = `# Changelog\n\n## [Unreleased]\n\n## [v1.0.0]\n- init`;

  expect(hasSection(content, '1.0.0')).toBe(true);
  expect(hasSection(content, '2.0.0')).toBe(false);
});

test('replaceSection swaps only the matching version block', () => {
  const before = [
    '# Changelog',
    '',
    '## [Unreleased]',
    '',
    '## [v1.0.0]',
    '- old line',
    '',
    '## [v0.9.0]',
    '- keep this',
    '',
  ].join('\n');

  const after = replaceSection(before, '1.0.0', '## [v1.0.0]\n- new line');

  expect(after.includes('## [v1.0.0]\n- new line')).toBe(true);
  expect(after.includes('## [v0.9.0]\n- keep this')).toBe(true);
  expect(after.includes('- old line')).toBe(false);
});

test('hasDuplicateVersion ignores the compare-link definition of a single release', () => {
  const content = [
    '## [v1.1.0] - 2026-12-01',
    '',
    '### Added',
    '- Handwritten feature',
    '',
    '[v1.1.0]: https://github.com/owner/repo/compare/v1.0.0...v1.1.0',
  ].join('\n');

  expect(hasDuplicateVersion(content, '1.1.0')).toBe(false);
});

test('hasDuplicateVersion detects two headings for the same version', () => {
  const content = [
    '## [v1.1.0] - 2026-12-01',
    '- first',
    '',
    '## [v1.1.0] - 2026-12-02',
    '- second',
  ].join('\n');

  expect(hasDuplicateVersion(content, '1.1.0')).toBe(true);
});

test('hasDuplicateVersion ignores version labels outside headings', () => {
  const content = [
    '## [v1.1.0]',
    '- follow-up to [v1.1.0] notes',
    '',
    '## [v1.1.0-rc.1]',
    '- prerelease',
  ].join('\n');

  expect(hasDuplicateVersion(content, '1.1.0')).toBe(false);
});

test('hasDuplicateVersion detects duplicate headings with CRLF line endings', () => {
  const content = '## [v1.1.0]\r\n- first\r\n\r\n## [v1.1.0]\r\n- second\r\n';

  expect(hasDuplicateVersion(content, '1.1.0')).toBe(true);
});

test.each([
  '## [v1.1.0] - 2026-12-01',
  '## [v1.1.0](https://example.com/v1.1.0) - 2026-12-01',
  '## v1.1.0 - 2026-12-01',
])(
  'uses %s as a version heading and insertion anchor outside fenced code',
  (heading) => {
    const section = `${heading}\n\n- existing entry`;
    const example = `\`\`\`md\n${heading}\n\`\`\``;
    const older = '## v1.0.0\n\n- previous entry';
    const current = `${example}\n\n${section}\n\n${older}\n`;
    const generated = '## v1.0.1\n\n- new entry';

    expect(hasSection(current, '1.1.0')).toBe(true);
    expect(hasDuplicateVersion(current, '1.1.0')).toBe(false);
    expect(hasDuplicateVersion(`${current}\n## [v1.1.0]`, '1.1.0')).toBe(true);
    expect(insertSection(current, heading, generated)).toBe(
      `${example}\n\n${section}\n\n${generated}\n\n${older}\n`,
    );
  },
);

test('removeAllSections deletes duplicates and normalizes spacing', () => {
  const v = '2.0.0';
  const section = `## [v${v}]\n- a`;
  const content = [
    '# Changelog',
    '',
    '## [Unreleased]',
    '',
    section,
    '',
    section,
    '',
    '## [v1.0.0]',
    '- keep',
  ].join('\n');

  const out = removeAllSections(content, v);

  expect(hasDuplicateVersion(out, v)).toBe(false);
  expect(out.includes(section)).toBe(false);
  // Unrelated sections remain
  expect(out.includes('## [v1.0.0]')).toBe(true);
});

test('replaceSection keeps the blank line before the next version heading', () => {
  const before = [
    '# Changelog',
    '',
    '## [v1.0.0]',
    '- old line',
    '',
    '## [v0.9.0]',
    '- keep this',
    '',
  ].join('\n');

  const after = replaceSection(before, '1.0.0', '## [v1.0.0]\n- new line\n');

  expect(after).toBe(
    [
      '# Changelog',
      '',
      '## [v1.0.0]',
      '- new line',
      '',
      '## [v0.9.0]',
      '- keep this',
      '',
    ].join('\n'),
  );
});

test('replaceSection keeps the trailing newline of the last section', () => {
  const before = ['# Changelog', '', '## [v1.0.0]', '- old line', ''].join(
    '\n',
  );

  const after = replaceSection(before, '1.0.0', '## [v1.0.0]\n- new line');

  expect(after).toBe(
    ['# Changelog', '', '## [v1.0.0]', '- new line', ''].join('\n'),
  );
});
