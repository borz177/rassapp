import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('wuzapi_update', Path(__file__).with_name('update.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class FakePreparer(module.Preparer):
    def __init__(self, root, fail=None, user='wuzapi', same=False):
        super().__init__(root / 'source', root / 'app', root / 'state')
        self.source.mkdir()
        self.app.mkdir()
        (self.app / 'wuzapi-local.patch').write_text('synthetic patch')
        (self.app / '.env').write_text('synthetic secret: must never be read or changed')
        self.calls, self.fail, self.user, self.same = [], fail, user, same

    def run(self, args, capture=False, timeout=900):
        self.calls.append(args)
        if self.fail and self.fail(args):
            raise RuntimeError('synthetic failure')
        if 'rev-parse' in args:
            return 'a' * 40 if args[-1] == 'HEAD' or self.same else 'b' * 40
        if 'inspect' in args:
            return self.user if args[-2] == '{{.Config.User}}' else 'sha256:synthetic'
        if args[:2] == ['git', '-C'] and 'remove' in args:
            Path(args[-1]).rmdir()
        return '' if capture else None


class PreparationTests(unittest.TestCase):
    def exercise(self, **kwargs):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        prep = FakePreparer(Path(temporary.name), **kwargs)
        before = (prep.app / '.env').read_bytes()
        status = prep.prepare()
        self.assertEqual((prep.app / '.env').read_bytes(), before)
        # This allowlist rules out service restarts, live DB access and session APIs.
        for args in prep.calls:
            if args[0] == 'docker':
                self.assertIn(args[1], ('build', 'run', 'image'))
                if args[1] == 'run':
                    self.assertIn('--network=none', args)
                    self.assertNotIn('--env-file', args)
                    self.assertNotIn('-v', args)
                    self.assertNotIn('--mount', args)
            else:
                self.assertEqual(args[0], 'git')
                self.assertNotIn('reset', args)
                self.assertNotIn('clean', args)
        return prep, status, json.loads((prep.state / 'status.json').read_text())

    def test_same_revision_does_not_build_or_restart(self):
        prep, status, result = self.exercise(same=True)
        self.assertEqual(status, 0)
        self.assertTrue(result['ok'])
        self.assertFalse(any(args[0] == 'docker' for args in prep.calls))

    def test_patch_conflict_leaves_live_service_untouched(self):
        prep, status, result = self.exercise(fail=lambda a: 'apply' in a)
        self.assertEqual(status, 1)
        self.assertFalse(result['ok'])
        self.assertFalse(any(args[0] == 'docker' for args in prep.calls))
        self.assertTrue(any('remove' in args for args in prep.calls))

    def test_fetch_failure_never_changes_sources(self):
        prep, status, _ = self.exercise(fail=lambda a: 'fetch' in a)
        self.assertEqual(status, 1)
        self.assertFalse(any('worktree' in args for args in prep.calls))

    def test_build_failure_produces_no_ready_manifest(self):
        prep, status, _ = self.exercise(fail=lambda a: a[:2] == ['docker', 'build'])
        self.assertEqual(status, 1)
        self.assertFalse((prep.state / 'prepared' / 'ready.json').exists())

    def test_root_image_is_rejected(self):
        prep, status, _ = self.exercise(user='root')
        self.assertEqual(status, 1)
        self.assertFalse(any(args[:2] == ['docker', 'run'] for args in prep.calls))

    def test_failed_tests_do_not_prepare_a_release(self):
        prep, status, _ = self.exercise(fail=lambda a: a[:2] == ['docker', 'run'])
        self.assertEqual(status, 1)
        self.assertFalse((prep.state / 'prepared' / 'ready.json').exists())

    def test_success_only_prepares_an_isolated_candidate(self):
        prep, status, result = self.exercise()
        self.assertEqual(status, 0)
        self.assertTrue(result['ok'])
        self.assertFalse(result['applied'])
        self.assertEqual(result['preparedCommit'], 'bbbbbbb')
        manifest = json.loads((prep.state / 'prepared' / 'ready.json').read_text())
        self.assertEqual(manifest['source'], 'b' * 40)
        self.assertEqual((prep.state / 'prepared' / 'ready.json').stat().st_mode & 0o777, 0o600)


if __name__ == '__main__':
    unittest.main()
