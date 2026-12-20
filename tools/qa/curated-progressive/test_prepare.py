"""Offline staging preflight regressions. No APK, Android SDK, or device required."""
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import warnings
from zipfile import ZipFile
from xml.etree import ElementTree as ET

import prepare


class PreparePreflightTests(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.baseline = self.root / 'ordinary-stage'
        self.android = self.baseline / 'android'
        self.output = self.root / 'curated-stage'
        self.assets = self.android / 'assets'
        self.assets.mkdir(parents=True)
        (self.android / 'res').mkdir()
        self.manifest = self.android / 'AndroidManifest.xml'
        self.manifest.write_text(
            f'<manifest xmlns:android="http://schemas.android.com/apk/res/android"\n'
            f'  package="{prepare.PACKAGE}" android:versionCode="20772" '
            'android:versionName="fixture-r2"><application android:label="QA"/></manifest>',
            encoding='utf-8',
        )
        self.impl = self.android / 'src' / 'MainActivity.java'
        self.impl.parent.mkdir()
        self.impl.write_text(
            f'package {prepare.PACKAGE};\n'
            'private boolean qa;\n'
            '        qa = getIntent().getBooleanExtra("liteflix_qa", false);\n'
            '                if (OFFLINE_HOST.equals(uri.getHost())) return serveOffline(uri);\n'
            '                if (HOST.equals(uri.getHost())) return false;\n'
            '        web.addJavascriptInterface(new Bridge(), "LiteFlixNative");\n'
            '        web.loadUrl("https://" + HOST + (qa ? "/qa.html" : "/index.html"));\n',
            encoding='utf-8',
        )
        self.fixture_files = {'app.js': b'owned ordinary app fixture',
                              'index.html': b'owned ordinary index fixture'}
        self.fixture_files.update({f'bundle/file-{n}.txt': bytes([n]) for n in range(15)})
        for name, data in self.fixture_files.items():
            file = self.assets / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(data)
        self.receipt = self.root / 'synthetic-ordinary-assets.zip'
        self.make_archive(self.fixture_files.items())

    def make_archive(self, entries):
        with ZipFile(self.receipt, 'w') as archive:
            for name, data in entries:
                archive.writestr(f'assets/{name}', data)
            archive.writestr('not-an-asset.txt', 'synthetic non-assets are ignored')
        self.fixture_digest = sha256(self.receipt.read_bytes()).hexdigest()

    def stage(self):
        with patch.object(prepare, 'BASELINE_APK_SHA256', self.fixture_digest):
            prepare.stage(self.baseline, self.output, baseline_apk=self.receipt)

    def reject(self, reason):
        with self.assertRaisesRegex(ValueError, reason):
            self.stage()
        self.assertFalse(self.output.exists(), 'preflight failure must not emit a candidate')

    def change_manifest(self, original, replacement):
        text = self.manifest.read_text(encoding='utf-8')
        self.assertIn(original, text)
        self.manifest.write_text(text.replace(original, replacement), encoding='utf-8')

    def test_real_digest_constant_matches_repository_receipt(self):
        path = Path(__file__).parents[3] / 'docs/debug/2026-12-19-phone-a27-live-start.md'
        self.assertIn(
            f'installed APK read back with SHA-256 {prepare.BASELINE_APK_SHA256}.',
            path.read_text(encoding='utf-8'),
        )

    def test_identical_17_assets_receive_exactly_two_qa_assets(self):
        ordinary_java = self.impl.read_bytes()
        ordinary_manifest = self.manifest.read_bytes()
        self.stage()
        output_tree = ET.parse(self.output / 'AndroidManifest.xml').getroot()
        self.assertEqual(output_tree.attrib['package'], prepare.PACKAGE)
        self.assertEqual(output_tree.get(prepare.ANDROID + 'versionCode'), '20774')
        self.assertEqual(output_tree.get(prepare.ANDROID + 'versionName'), '2.7.2-a27-curated-qa')
        self.assertEqual(output_tree.find('application').get(prepare.ANDROID + 'label'), 'QA')
        files = {p.relative_to(self.output / 'assets').as_posix(): p.read_bytes()
                 for p in (self.output / 'assets').rglob('*') if p.is_file()}
        self.assertEqual(set(files) - set(self.fixture_files), set(prepare.QA_ASSETS))
        self.assertEqual({n: files[n] for n in self.fixture_files}, self.fixture_files)
        self.assertEqual(self.impl.read_bytes(), ordinary_java)
        self.assertEqual(self.manifest.read_bytes(), ordinary_manifest)
        for name in prepare.QA_ASSETS:
            self.assertFalse((self.assets / name).exists())

    def test_same_package_stale_version_rejected(self):
        self.change_manifest('20772', '20770')
        self.reject('versionCode 20772')

    def test_missing_version_code_rejected(self):
        self.change_manifest('android:versionCode="20772"', '')
        self.reject('versionCode 20772')

    def test_missing_version_name_rejected(self):
        self.change_manifest('android:versionName="fixture-r2"', '')
        self.reject('must have a versionName')

    def test_duplicate_version_field_rejected(self):
        self.change_manifest('android:versionCode="20772"',
                             'android:versionCode="20772" android:versionCode="20772"')
        self.reject('invalid Android manifest')

    def test_wrong_package_rejected(self):
        self.change_manifest(prepare.PACKAGE, 'test.other.package')
        self.reject('not the established same-package QA build')

    def test_replaced_asset_rejected(self):
        (self.assets / 'app.js').write_bytes(b'an older same-name file')
        self.reject(r'asset bytes differ:.*app\.js')

    def test_missing_asset_rejected(self):
        (self.assets / 'bundle/file-10.txt').unlink()
        self.reject(r'missing=.*bundle/file-10\.txt')

    def test_extra_asset_rejected(self):
        (self.assets / 'bundle/extra.txt').write_bytes(b'stale checkout extra')
        self.reject(r'extra=.*bundle/extra\.txt')

    def test_digest_mismatch_stops_before_opening_archive(self):
        self.receipt.write_bytes(b'not the verified artifact, do not parse it')
        with patch.object(prepare, 'ZipFile', side_effect=AssertionError('must not parse')):
            self.reject('APK SHA-256 does not match')

    def test_archive_repeated_path_rejected(self):
        with warnings.catch_warnings():
            warnings.simplefilter('ignore', UserWarning)
            self.make_archive([*self.fixture_files.items(), ('app.js', b'duplicate')])
        self.reject('duplicate asset path')

    def test_archive_incomplete_receipt_rejected(self):
        self.make_archive([('app.js', b'incomplete synthetic manifest')])
        self.reject('expected 17 ordinary assets')

    def test_output_directory_is_not_overwritten(self):
        self.output.mkdir()
        existing = self.output / 'keep.txt'
        existing.write_bytes(b'keep')
        with self.assertRaisesRegex(ValueError, 'choose a new staging directory'):
            self.stage()
        self.assertEqual(list(self.output.iterdir()), [existing])
        self.assertEqual(existing.read_bytes(), b'keep')

    def test_verify_copied_bytes_and_remove_partial_output(self):
        copytree = prepare.shutil.copytree
        def mutate_after_copy(source, destination, *args, **kwargs):
            copied = copytree(source, destination, *args, **kwargs)
            if Path(source).resolve() == self.assets.resolve():
                (destination / 'app.js').write_bytes(b'changed between preflight and copy')
            return copied

        with patch.object(prepare.shutil, 'copytree', side_effect=mutate_after_copy):
            self.reject(r'asset bytes differ:.*app\.js')


if __name__ == '__main__':
    unittest.main()
