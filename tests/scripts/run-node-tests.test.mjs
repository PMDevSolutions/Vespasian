// Tests for scripts/run-node-tests.mjs, the wrapper every `node --test` script
// in this repo goes through.
//
// The reason it exists: `node --test` with a glob that matches nothing prints
// "tests 0" and exits 0, so a renamed folder would leave a suite green with no
// tests run (issue #51). The first test pins that behaviour of Node itself, so
// that if Node ever changes it this file says the wrapper can go.

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WRAPPER = resolve(dirname(fileURLToPath(import.meta.url)), '../../scripts/run-node-tests.mjs');

const PASSING = `import { test } from 'node:test';\ntest('passes', () => {});\n`;
const FAILING = `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('fails', () => { assert.equal(1, 2); });\n`;

let dir;

// A child `node --test` must not inherit the parent runner's context, or it
// reports to the parent instead of running on its own.
function cleanEnv() {
	const env = { ...process.env };
	delete env.NODE_TEST_CONTEXT;
	return env;
}

function run(args, cwd = dir) {
	const r = spawnSync(process.execPath, [WRAPPER, ...args], { cwd, encoding: 'utf8', env: cleanEnv() });
	return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

function write(rel, content) {
	const file = join(dir, rel);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, content);
}

before(() => {
	dir = realpathSync(mkdtempSync(join(tmpdir(), 'vespasian-run-node-tests-')));
	write('pass/a.test.mjs', PASSING);
	write('pass/nested/b.test.mjs', PASSING);
	write('fail/c.test.mjs', FAILING);
	write('vendored/node_modules/dep/d.test.mjs', FAILING);
	write('only/one.test.mjs', `import { test } from 'node:test';\ntest('alpha', () => {});\ntest('beta', () => {});\n`);
});

after(() => {
	rmSync(dir, { recursive: true, force: true });
});

describe('node --test on its own', () => {
	test('exits 0 with "tests 0" when the glob matches nothing', () => {
		const r = spawnSync(process.execPath, ['--test', 'missing/**/*.test.mjs'], {
			cwd: dir,
			encoding: 'utf8',
			env: cleanEnv(),
		});
		assert.equal(r.status, 0);
		assert.match(r.stdout, /tests 0/);
	});
});

describe('run-node-tests.mjs', () => {
	test('exits 1 and names the pattern when the glob matches nothing', () => {
		const r = run(['missing/**/*.test.mjs']);
		assert.equal(r.code, 1);
		assert.match(r.out, /no test files match missing\/\*\*\/\*\.test\.mjs/);
		assert.doesNotMatch(r.out, /tests 0/);
	});

	test('exits 1 when several patterns are given and none of them matches', () => {
		const r = run(['missing/*.test.mjs', 'also-missing/*.test.mjs']);
		assert.equal(r.code, 1);
		assert.match(r.out, /no test files match missing\/\*\.test\.mjs, also-missing\/\*\.test\.mjs/);
	});

	test('runs every matching file and exits 0 when they pass', () => {
		const r = run(['pass/**/*.test.mjs']);
		assert.equal(r.code, 0, r.out);
		assert.match(r.out, /run-node-tests: 2 test file\(s\)/);
		assert.match(r.out, /tests 2/);
		assert.match(r.out, /pass 2/);
	});

	test('exits non-zero when a test fails', () => {
		const r = run(['fail/*.test.mjs']);
		assert.notEqual(r.code, 0);
		assert.match(r.out, /fail 1/);
	});

	test('accepts several patterns and runs their union once', () => {
		const r = run(['pass/*.test.mjs', 'pass/**/*.test.mjs']);
		assert.equal(r.code, 0, r.out);
		assert.match(r.out, /run-node-tests: 2 test file\(s\)/);
	});

	test('never picks up test files inside node_modules', () => {
		const r = run(['vendored/**/*.test.mjs']);
		assert.equal(r.code, 1);
		assert.match(r.out, /no test files match/);
	});

	test('passes everything after -- to node --test', () => {
		const r = run(['only/*.test.mjs', '--', '--test-name-pattern=alpha']);
		assert.equal(r.code, 0, r.out);
		assert.match(r.out, /pass 1/);
	});

	test('exits 2 with a usage line when no pattern is given', () => {
		const r = run([]);
		assert.equal(r.code, 2);
		assert.match(r.out, /usage: run-node-tests\.mjs/);
	});
});
