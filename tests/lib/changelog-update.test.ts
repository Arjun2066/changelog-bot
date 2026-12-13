// @ts-nocheck
import { test, expect } from '@jest/globals';
import { finalizeChangelogUpdate } from '@/lib/changelog-update.js';
import { parseReleaseNotes, buildSectionFromRelease } from '@/utils/release.js';

test('normalizes a release-note compare URL to the actual range', () => {
  const url =
    'https://github.com/necoz-oss/changelog-bot/compare/v0.12.0...v0.13.0';
  const parsed = parseReleaseNotes(`**Full Changelog:** ${url}`, {
    owner: 'necoz-oss',
    repo: 'changelog-bot',
  });
  const section = buildSectionFromRelease({
    version: '0.13.0',
    date: '2026-01-01',
    changes: [],
    assignments: {},
    fullChangelog: parsed.fullChangelog,
  });
  const result = finalizeChangelogUpdate({
    owner: 'necoz-oss',
    repo: 'changelog-bot',
    version: '0.13.0',
    prevRef: 'v0',
    releaseRef: 'v0.13.0',
    existing: '# Changelog\n\n## [Unreleased]\n',
    titleToPr: {},
    llm: {
      new_section_markdown: section,
      insert_after_anchor: '## [Unreleased]',
      pr_title: 'release',
      pr_body: 'body',
    },
  });
  expect(result.updated.match(/\*\*Full Changelog\*\*:/g)).toHaveLength(1);
  expect(result.updated).toContain(
    '**Full Changelog**: https://github.com/necoz-oss/changelog-bot/compare/v0...v0.13.0',
  );
});

test('replaces stale provider links and preserves unrelated links and fenced examples', () => {
  const result = finalizeChangelogUpdate({
    owner: 'octo',
    repo: 'repo',
    version: '1.1.0',
    prevRef: 'v1.0.0',
    releaseRef: 'abc1234',
    titleToPr: {},
    existing:
      '# Changelog\n\n## [Unreleased]\n\n[v1.0.0]: https://example.com/old\n[Unreleased]: https://example.com/old...HEAD\n',
    llm: {
      new_section_markdown:
        '## [v1.1.0]\n\n[v1.1.0]: https://github.com/octo/repo/compare/v1.0.0...HEAD\n**Full Changelog**: https://github.com/octo/repo/compare/v1.0.0...HEAD\n```md\n[v1.1.0]: example\n```',
      compare_link_line: '[v1.1.0]: https://example.com/stale',
      unreleased_compare_update: '[Unreleased]: https://example.com/stale',
      insert_after_anchor: '## [Unreleased]',
      pr_title: 'release',
      pr_body: '',
    },
  });
  expect(result.updated).toContain(
    '[v1.1.0]: https://github.com/octo/repo/compare/v1.0.0...abc1234',
  );
  expect(result.updated).toContain(
    '**Full Changelog**: https://github.com/octo/repo/compare/v1.0.0...abc1234',
  );
  expect(result.updated).toContain(
    '[Unreleased]: https://github.com/octo/repo/compare/abc1234...HEAD',
  );
  expect(result.updated).toContain('[v1.0.0]: https://example.com/old');
  expect(result.updated).toContain('```md\n[v1.1.0]: example\n```');
  expect(result.updated).not.toContain('...HEAD\n**Full Changelog**');
});

test('finalizes a generated section with compare links and full changelog url', () => {
  const result = finalizeChangelogUpdate({
    owner: 'octo',
    repo: 'repo',
    version: '1.1.0',
    prevRef: 'v1.0.0',
    releaseRef: 'v1.1.0',
    existing: ['# Changelog', '', '## [Unreleased]', ''].join('\n'),
    llm: {
      new_section_markdown: [
        '## [v1.1.0] - 2026-04-10',
        '',
        '### Added',
        '- feature',
      ].join('\n'),
      insert_after_anchor: '## [Unreleased]',
      pr_title: 'docs(changelog): v1.1.0',
      pr_body: 'body',
    },
    titleToPr: {},
  });

  expect(result.llm.new_section_markdown).toContain(
    '[v1.1.0]: https://github.com/octo/repo/compare/v1.0.0...v1.1.0',
  );
  expect(result.llm.new_section_markdown).toContain(
    '**Full Changelog**: https://github.com/octo/repo/compare/v1.0.0...v1.1.0',
  );
  expect(result.updated).toContain('## [v1.1.0] - 2026-04-10');
  expect(result.updated).toContain('- feature\n\n[v1.1.0]:');
});

const comparison = 'https://github.com/octo/repo/compare/v1.0.0...v1.1.0';
const olderRelease = '## [v1.0.0](https://example.com/v1.0.0)\n\n- older';
const fencedExample = [
  '```md',
  '## [v1.1.0] - example',
  '[v1.1.0]: example',
  '',
  '',
  '### Merged PRs',
  '**Full Changelog**: example',
  '```',
].join('\n');
const sourceSection = [
  '## [v1.1.0](https://example.com/stale "Wrong comparison") - 2026-04-10',
  '',
  '### Added',
  '',
  '- feature in [#42](https://github.com/octo/repo/pull/42)',
  '',
  fencedExample,
  '',
  '[docs]: https://example.com/docs',
  '[v1.1.0]: https://example.com/stale',
  '**Full Changelog**: [stale comparison](https://example.com/stale)',
].join('\n');

function renderRelease(
  presentation,
  existing = `# Changelog\n\n${olderRelease}\n`,
  releaseRef = 'v1.1.0',
  newSection = sourceSection,
) {
  return finalizeChangelogUpdate({
    owner: 'octo',
    repo: 'repo',
    version: '1.1.0',
    prevRef: 'v1.0.0',
    releaseRef,
    existing,
    presentation,
    titleToPr: {},
    llm: { new_section_markdown: newSection, pr_title: 'release' },
  });
}

test.each([
  ['reference', '## [v1.1.0] - 2026-04-10', true],
  ['reference', '## [v1.1.0] - 2026-04-10', false],
  ['inline', `## [v1.1.0](${comparison}) - 2026-04-10`, true],
  ['inline', `## [v1.1.0](${comparison}) - 2026-04-10`, false],
  ['plain', '## v1.1.0 - 2026-04-10', true],
  ['plain', '## v1.1.0 - 2026-04-10', false],
])(
  'renders %s with heading %s and Full Changelog %s',
  (headingLinkStyle, heading, fullChangelog) => {
    const result = renderRelease({ headingLinkStyle, fullChangelog });
    expect(result.updated).toContain(heading);
    expect(result.updated).toContain(olderRelease);
    expect(result.updated).toContain(fencedExample);
    const prose = result.llm.new_section_markdown.replace(fencedExample, '');
    expect(prose).toContain('[docs]: https://example.com/docs');
    expect(prose).toContain('[#42](https://github.com/octo/repo/pull/42)');
    expect(prose).not.toContain('example.com/stale');
    expect(prose.includes(`[v1.1.0]: ${comparison}`)).toBe(
      headingLinkStyle === 'reference',
    );
    expect(prose.includes(`**Full Changelog**: ${comparison}`)).toBe(
      fullChangelog,
    );
    expect(
      renderRelease({ headingLinkStyle, fullChangelog }, result.updated),
    ).toMatchObject({
      updated: result.updated,
      status: 'unchanged',
    });
  },
);

test('switches an existing release between reference, inline and plain headings on reruns', () => {
  const legacy = renderRelease({}).updated.replace(
    comparison,
    comparison.replace('...v1.1.0', '...HEAD'),
  );
  const inline = renderRelease(
    { headingLinkStyle: 'inline', fullChangelog: false },
    legacy,
  );
  expect(inline.status).toBe('unchanged');
  expect(inline.updated).toContain(`## [v1.1.0](${comparison})`);
  expect(inline.updated).not.toContain('...HEAD');
  expect(inline.updated).not.toContain(`**Full Changelog**: ${comparison}`);

  const plain = renderRelease({ headingLinkStyle: 'plain' }, inline.updated);
  expect(plain.status).toBe('unchanged');
  expect(plain.updated).toContain('## v1.1.0 - 2026-04-10');
  expect(plain.updated).toContain(`**Full Changelog**: ${comparison}`);
  expect(plain.updated).not.toContain(`[v1.1.0]: ${comparison}`);
  expect(renderRelease({}, plain.updated)).toMatchObject({
    status: 'unchanged',
    updated: renderRelease({}).updated,
  });
});

test('protects handwritten links occupying the target heading or reference label', () => {
  const existing = renderRelease({
    headingLinkStyle: 'inline',
  }).updated.replace(comparison, 'https://example.com/handwritten');
  expect(renderRelease({ headingLinkStyle: 'plain' }, existing)).toMatchObject({
    status: 'conflict',
    updated: existing,
  });

  const customDefinition = '[v1.1.0]: https://example.com/handwritten';
  const changelog = `# Changelog\n\n${customDefinition}\n\n${olderRelease}\n`;
  expect(renderRelease({}, changelog)).toMatchObject({
    status: 'conflict',
    updated: changelog,
  });
  expect(
    renderRelease({ headingLinkStyle: 'inline' }, changelog).updated,
  ).toContain(customDefinition);
});

test.each([
  '## [v1.1.0][release-url] - 2026-04-10',
  '## [v1.1.0](https://example.com/nested(link(info))) - 2026-04-10',
  '## [1.1.0] - 2026-04-10',
])(
  'preserves a hand-linked heading and avoids inserting a duplicate %s',
  (heading) => {
    const updated = renderRelease({}).updated.replace(
      '## [v1.1.0] - 2026-04-10',
      heading,
    );
    const existing = `${updated}\n[release-url]: https://example.com/handwritten\n[1.1.0]: https://example.com/old-release\n`;
    expect(
      renderRelease({ headingLinkStyle: 'plain' }, existing),
    ).toMatchObject({
      status: 'conflict',
      updated: existing,
    });
  },
);

test.each(['[]', '[V1.1.0]'])(
  'refreshes an equivalent explicit version reference %s',
  (reference) => {
    const existing = renderRelease({}).updated.replace(
      '## [v1.1.0] - 2026-04-10',
      `## [v1.1.0]${reference} - 2026-04-10`,
    );
    expect(
      renderRelease({ headingLinkStyle: 'inline' }, existing),
    ).toMatchObject({
      status: 'unchanged',
      updated: renderRelease({ headingLinkStyle: 'inline' }).updated,
    });
  },
);

test('encodes ref characters consistently and reruns the default presentation', () => {
  const releaseRef = 'release/v1.1.0#rc)';
  const url = comparison.replace('...v1.1.0', '...release%2Fv1.1.0%23rc%29');
  const { updated } = renderRelease({}, undefined, releaseRef);
  expect(updated).toContain(`[v1.1.0]: ${url}\n**Full Changelog**: ${url}`);
  expect(renderRelease({}, updated, releaseRef)).toMatchObject({
    status: 'unchanged',
    updated,
  });
  expect(
    renderRelease({ headingLinkStyle: 'inline' }, updated, releaseRef).updated,
  ).toContain(`## [v1.1.0](${url})`);
});

test.each(['inline', 'plain'])(
  'preserves older release links to a %s heading',
  (headingLinkStyle) => {
    const historical = `${olderRelease}\n- See [the next release][v1.1.0].\n`;
    const original = renderRelease({}, `# Changelog\n\n${historical}`).updated;
    const existing = original.replace(
      comparison,
      comparison.replace('...v1.1.0', '...HEAD'),
    );
    const settings = { headingLinkStyle, fullChangelog: false };
    const result = renderRelease(settings, existing);

    expect(result.status).toBe('unchanged');
    expect(result.updated).toContain(historical);
    expect(result.updated).toContain(`\n[v1.1.0]: ${comparison}\n`);
    expect(result.updated).not.toContain('...HEAD');
    expect(result.llm.new_section_markdown).not.toContain(
      `\n[v1.1.0]: ${comparison}\n`,
    );
    expect(renderRelease(settings, result.updated).updated).toBe(
      result.updated,
    );
  },
);

test('preserves custom footer links and the paragraph breaks that keep them valid', () => {
  const unrelatedCompare =
    'https://github.com/octo/repo/compare/v1.4.0...v1.5.0';
  const customFooter = [
    `**Full Changelog**: ${unrelatedCompare}`,
    '',
    '[guide]: https://example.com/guide',
    `[ v1.1.0 ]: ${unrelatedCompare}`,
  ].join('\n');
  const existing = `${renderRelease({}, '# Changelog\n').updated}\n${customFooter}\n`;
  const settings = { headingLinkStyle: 'plain', fullChangelog: false };
  const result = renderRelease(settings, existing);

  expect(result.status).toBe('unchanged');
  expect(result.updated).toContain(`\n\n${customFooter}\n`);
  expect(result.updated).not.toContain(comparison);
  expect(renderRelease(settings, result.updated).updated).toBe(result.updated);
});

test.each(['reference', 'plain'])(
  'closes an unterminated imported fence before appending %s output',
  (headingLinkStyle) => {
    const section = '## [v1.1.0] - 2026-04-10\n\n~~~~md\n### Example\n~~~\n';
    const settings = { headingLinkStyle, fullChangelog: false };
    const result = renderRelease(settings, undefined, 'v1.1.0', section);

    expect(result.updated).toContain('~~~~md\n### Example\n~~~\n~~~~\n\n');
    expect(result.updated).toContain(olderRelease);
    if (headingLinkStyle === 'reference') {
      expect(result.updated).toContain(`~~~~\n\n[v1.1.0]: ${comparison}`);
    }
    expect(
      renderRelease(settings, result.updated, 'v1.1.0', section).updated,
    ).toBe(result.updated);
  },
);

test('adds a full changelog link when the only label is in a code example', () => {
  const result = finalizeChangelogUpdate({
    owner: 'octo',
    repo: 'repo',
    version: '1.1.0',
    prevRef: 'v1.0.0',
    releaseRef: 'v1.1.0',
    existing: '# Changelog\n\n## [Unreleased]\n',
    titleToPr: {},
    llm: {
      new_section_markdown:
        '## [v1.1.0] - 2026-04-10\n\n```md\nFull Changelog: https://example.com\n```',
      insert_after_anchor: '## [Unreleased]',
      pr_title: 'release',
      pr_body: 'body',
    },
  });
  expect(result.updated).toContain(
    '**Full Changelog**: https://github.com/octo/repo/compare/v1.0.0...v1.1.0',
  );
});

test.each([
  '**Full Changelog**: https://github.com/octo/repo/compare/**',
  '**Full Changelog:**',
  'Full Changelog: javascript:alert(1)',
])('replaces an invalid generated full changelog line: %s', (invalidLine) => {
  const result = finalizeChangelogUpdate({
    owner: 'octo',
    repo: 'repo',
    version: '1.1.0',
    prevRef: 'v1.0.0',
    releaseRef: 'v1.1.0',
    existing: '# Changelog\n\n## [Unreleased]\n',
    titleToPr: {},
    llm: {
      new_section_markdown: `## [v1.1.0] - 2026-04-10\n\n${invalidLine}`,
      insert_after_anchor: '## [Unreleased]',
      pr_title: 'release',
      pr_body: 'body',
    },
  });
  expect(result.updated).not.toContain(invalidLine);
  expect(result.updated).toContain(
    '**Full Changelog**: https://github.com/octo/repo/compare/v1.0.0...v1.1.0',
  );
});
