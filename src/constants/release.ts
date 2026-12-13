/**
 * Matches a standalone Full Changelog label and captures its value.
 */
export const FULL_CHANGELOG_RE =
  /^ {0,3}(?:\*\*Full Changelog:\*\*|\*\*Full Changelog\*\*:|Full Changelog:)[ \t]*(\[[^\]\r\n]*\]\([^\r\n]*\)|\S+)?[ \t]*\r?$/im;
