import { stripVTControlCharacters } from 'node:util';
import { Type, type Static } from 'typebox';

const count = Type.Integer({ minimum: 0, maximum: 99999999 });
export const testReport = Type.Object({
  passed: count, failed: count, skipped: count, cancelled: count, todo: count,
  skip: Type.Optional(Type.Enum(['poppler', 'dependency', 'platform'])),
  failure: Type.Optional(Type.Enum(['assertion', 'timeout', 'module'])),
}, { additionalProperties: false });
type Report = Static<typeof testReport>;

// Recognize complete Node spec/TAP totals only. Never persist arbitrary test names,
// paths, messages or command text. Parse before jobs.read's smaller tail cut.
export function nodeReport(output: string): Report | undefined {
  const text = stripVTControlCharacters(output).replace(/\r\n?/g, '\n');
  const start = /^(?:ℹ|#) tests \d+$/gm;
  const header = start.exec(text);
  if (!header || start.test(text)) return;
  const match = /^(ℹ|#) tests (\d{1,8})\n\1 suites \d+\n\1 pass (\d{1,8})\n\1 fail (\d{1,8})\n\1 cancelled (\d{1,8})\n\1 skipped (\d{1,8})\n\1 todo (\d{1,8})(?:\n|$)/.exec(text.slice(header.index));
  if (!match) return;
  const [total, passed, failed, cancelled, skipped, todo] = match.slice(2).map(Number);
  if (passed + failed + cancelled + skipped + todo !== total) return;

  const report: Report = { passed, failed, cancelled, skipped, todo };
  const skips = text.split('\n').filter(s => /^\s*(?:﹣|↓|ok \d+ )/u.test(s) && / # /.test(s));
  if (skipped === 1 && skips.length === 1) {
    const reason = skips[0].split(' # ').at(-1)!.replace(/^skip\s+/i, '');
    if (/\bPDF\b/i.test(skips[0]) && /^Poppler (?:unavailable|missing|not installed)$/i.test(reason))
      report.skip = 'poppler';
    else if (/^(?:missing dependency|requires .+ installed$)/i.test(reason)) report.skip = 'dependency';
    else if (/^unsupported platform\b/i.test(reason)) report.skip = 'platform';
  }
  if (failed === 1) {
    // Only use failure diagnostics, not incidental matches in stdout or test names.
    const details = match[1] === 'ℹ' ? text.split('✖ failing tests:').at(1) : text.split(/^\s*not ok \d+ /m).at(1);
    if (details && /AssertionError \[ERR_ASSERTION\]|code: ['"]ERR_ASSERTION['"]/.test(details)) report.failure = 'assertion';
    else if (details && /code: ['"](?:ERR_)?MODULE_NOT_FOUND['"]/.test(details)) report.failure = 'module';
    else if (details && /failureType: ['"]testTimeoutFailure['"]/.test(details)) report.failure = 'timeout';
  }
  return report;
}

export function describeTests(r: Report) {
  let line = r.passed + ' passed, ' + r.failed + ' failed';
  if (r.failed === 1 && r.failure)
    line += ': ' + { assertion: 'assertion failed', timeout: 'test timed out', module: 'module not found' }[r.failure];
  if (r.cancelled) line += ', ' + r.cancelled + ' cancelled';
  if (r.todo) line += ', ' + r.todo + ' todo';
  if (r.skipped === 1 && r.skip === 'poppler') return line + '. One PDF test skipped: Poppler was missing.';
  if (r.skipped) {
    line += '. ' + r.skipped + ' skipped';
    if (r.skipped === 1 && r.skip === 'dependency') line += ': missing dependency';
    if (r.skipped === 1 && r.skip === 'platform') line += ': unsupported platform';
  }
  return line + '.';
}
