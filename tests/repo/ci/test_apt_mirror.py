"""Exercise the runner correction without touching system apt state."""
import importlib.util
from pathlib import Path
import tempfile
import unittest
import http.server
import threading
import subprocess
import shutil
import os
import time

SPEC = importlib.util.spec_from_file_location("ci_apt_mirror", Path(__file__).resolve().parents[3] / "tools/ci/apt_mirror.py")
mirror = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(mirror)
SOURCE = """Types: deb
URIs: mirror+file:/etc/apt/apt-mirrors.txt
Suites: noble noble-updates noble-backports noble-security
Components: main universe restricted multiverse
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg
"""
FALLBACKS = "https://archive.ubuntu.com/ubuntu/\tpriority:2\nhttps://security.ubuntu.com/ubuntu/\tpriority:3\n"
ORIGINAL = "http://azure.archive.ubuntu.com/ubuntu/\tpriority:1\n" + FALLBACKS
CORRECTED = ORIGINAL.replace(mirror.AZURE, mirror.PREFERRED)
# Observed verbatim URI/priority order in full job 131436221538, 2026-11-12.
OBSERVED_EC2 = "http://us-east-2.ec2.archive.ubuntu.com/ubuntu/\tpriority:1\n" + FALLBACKS
# Each observed EC2 region, verbatim URI/priority order from the job named beside it in apt_mirror.EC2S.
OBSERVED_EC2_REGIONS = {region: OBSERVED_EC2.replace("us-east-2", region)
                        for region in ("us-east-2", "us-west-2", "us-east-1")}
# Real AWS regions no hosted job has handed out yet: the pattern accepts them without a new list entry (#942).
UNOBSERVED_EC2_REGIONS = {region: OBSERVED_EC2.replace("us-east-2", region) for region in (
    "eu-west-1", "eu-central-1", "ap-southeast-2", "ap-northeast-1", "sa-east-1", "ca-central-1",
    "me-south-1", "af-south-1", "il-central-1", "mx-central-1", "us-gov-west-1", "ap-south-2")}
# Fields captured by the bounded diagnostic in full job 131567345145.
# Comments/blank lines are not a reconstruction of its original source bytes.
OBSERVED_SPLIT_SECURITY = SOURCE.replace(" noble-security", "") + "\n" + SOURCE.replace(
    mirror.MIRROR, "http://security.ubuntu.com/ubuntu").replace(
    "noble noble-updates noble-backports noble-security", "noble-security")


class MirrorTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.path = Path(self.directory.name) / "apt-mirrors.txt"
        self.source = Path(self.directory.name) / "ubuntu.sources"
        self.path.write_text(ORIGINAL)
        self.source.write_text(SOURCE)

    def test_hosted_runner_failover_and_idempotence_preserve_sources(self):
        mirror.configure(self.path, self.source)
        self.assertEqual(self.path.read_text(), CORRECTED)
        mirror.configure(self.path, self.source)
        self.assertEqual(self.path.read_text(), CORRECTED)
        self.assertEqual(self.source.read_text(), SOURCE)

    def test_observed_ec2_profile_preserves_sources_and_is_idempotent(self):
        import contextlib
        import io
        self.path.write_text(OBSERVED_EC2)
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            mirror.configure(self.path, self.source)
        expected = "https://mirror.pilotfiber.com/ubuntu/\tpriority:1\n" + FALLBACKS
        self.assertEqual(self.path.read_text(), expected)
        self.assertEqual(self.source.read_text(), SOURCE)
        self.assertIn("input primary: http://us-east-2.ec2.archive.ubuntu.com/ubuntu/", output.getvalue())
        mirror.configure(self.path, self.source)
        self.assertEqual(self.path.read_text(), expected)
        self.assertEqual(self.source.read_text(), SOURCE)

    def test_observed_ec2_comments_and_spacing_are_preserved(self):
        original = "# hosted mirrors\n\n  " + OBSERVED_EC2.replace("\t", "   ")
        expected = original.replace("http://us-east-2.ec2.archive.ubuntu.com/ubuntu/",
                                    "https://mirror.pilotfiber.com/ubuntu/")
        self.path.write_text(original)
        mirror.configure(self.path, self.source)
        self.assertEqual(self.path.read_text(), expected)
        self.assertEqual(self.source.read_text(), SOURCE)

    def test_observed_split_security_preserves_source_and_is_idempotent(self):
        for original in (ORIGINAL, OBSERVED_EC2, CORRECTED):
            with self.subTest(primary=original.splitlines()[0]):
                self.path.write_text(original)
                self.source.write_text(OBSERVED_SPLIT_SECURITY)
                mirror.configure(self.path, self.source)
                self.assertEqual(self.path.read_text(), CORRECTED)
                self.assertEqual(self.source.read_text(), OBSERVED_SPLIT_SECURITY)
                mirror.configure(self.path, self.source)
                self.assertEqual(self.path.read_text(), CORRECTED)
                self.assertEqual(self.source.read_text(), OBSERVED_SPLIT_SECURITY)

    def test_split_security_rejects_changed_uri_and_incomplete_or_unsigned_profiles(self):
        uri = "http://security.ubuntu.com/ubuntu"
        source = OBSERVED_SPLIT_SECURITY
        mutants = [source.replace(uri, alternative) for alternative in (
            uri + "/", uri.replace("http:", "https:"), uri + "?x=1", uri + "#fragment",
            uri.replace("security.ubuntu.com", "security.ubuntu.com.evil.example"),
            uri.replace("http://", "http://user@"), uri.replace("/ubuntu", "/other"),
            uri + " " + mirror.MIRROR)]
        mutants += [source.replace("noble-security", "noble-proposed"),
                    source.replace("noble noble-updates noble-backports", "noble noble-updates"),
                    source.replace("noble noble-updates noble-backports", "noble noble-updates noble-backports noble-security"),
                    source.replace("Types: deb", "Types: deb-src"),
                    source.replace("/usr/share/keyrings/ubuntu-archive-keyring.gpg", "/tmp/key.gpg"),
                    source.replace("main universe", "main main"),
                    source + "Trusted: yes\n", source + "Enabled: no\n",
                    source + "\n" + source.split("\n\n")[1],
                    source.replace(mirror.MIRROR, uri),
                    source.replace("noble noble-updates noble-backports", "noble") +
                    "\n" + SOURCE.replace("noble noble-updates noble-backports noble-security", "noble-updates noble-backports")]
        for mutant in mutants:
            with self.subTest(source=mutant):
                self.path.write_text(ORIGINAL)
                self.source.write_text(mutant)
                with self.assertRaises(ValueError):
                    mirror.configure(self.path, self.source)
                self.assertEqual(self.path.read_text(), ORIGINAL)
                self.assertEqual(self.source.read_text(), mutant)

    def test_ec2_pattern_is_strict_and_refuses_mixed_profiles(self):
        uri = "http://us-east-2.ec2.archive.ubuntu.com/ubuntu/"
        # Lookalike regions and hosts: the pattern admits only a whole AWS region name.
        mutants = [OBSERVED_EC2.replace("us-east-2", region) for region in (
                       "us-east-1x", "xus-east-1", "us-east", "US-EAST-1", "Us-east-1", "us_east_1",
                       "us--east-1", "-us-east-1", "us-east-1-", "us-east-", "us-1", "u-east-1", "us-east-123",
                       "us-east-\uff11", "us-\u0435ast-1", "us-east-1.evil", "evil.us-east-1", "us-east-1-x",
                       "us-east1-1", "us-2-1", "us-east.evil-1", "us-" + "a" * 17 + "-1")]
        mutants += [OBSERVED_EC2.replace(uri, lookalike) for lookalike in (
                       "http://us-east-1.ec2.archive.ubuntu.com.evil.example/ubuntu/",
                       "http://us-east-1.ec2.archive.ubuntu.comx/ubuntu/",
                       "http://us-east-1xec2.archive.ubuntu.com/ubuntu/",
                       "http://us-east-1.ec2xarchive.ubuntu.com/ubuntu/",
                       "http://us-east-1.ec2.archive.ubuntuxcom/ubuntu/",
                       "http://us-east-1.ec2.archivexubuntu.com/ubuntu/",
                       "http://us-east-1.ec2.archive.ubuntu.com:80/ubuntu/",
                       "http://us-east-1.ec2.archive.ubuntu.com/ubuntu/#fragment",
                       "http://us-east-1.ec2.archive.ubuntu.com/ubuntu",
                       "http://us-east-1.ec2.archive.ubuntu.com/ubuntu//",
                       "http://us-east-1.ec2.archive.ubuntu.com/other/",
                       "http://us-east-1.ec2.archive.ubuntu.com//ubuntu/",
                       "https://us-east-1.ec2.archive.ubuntu.com/ubuntu/",
                       "HTTP://us-east-1.ec2.archive.ubuntu.com/ubuntu/",
                       "ftp://us-east-1.ec2.archive.ubuntu.com/ubuntu/",
                       "http://user@us-east-1.ec2.archive.ubuntu.com/ubuntu/",
                       "http://ec2.archive.ubuntu.com/ubuntu/",
                       "http://us-east-1.ec2.ec2.archive.ubuntu.com/ubuntu/",
                       "http://us-east-1.archive.ubuntu.com/ubuntu/")]
        ec2_line = OBSERVED_EC2.splitlines(keepends=True)[0]
        mutants += [
                   # Two EC2 primaries, EC2 beside Azure or the preferred mirror, and an EC2 URI at a fallback priority.
                   OBSERVED_EC2 + UNOBSERVED_EC2_REGIONS["eu-west-1"].splitlines(keepends=True)[0],
                   UNOBSERVED_EC2_REGIONS["eu-west-1"] + ec2_line,
                   UNOBSERVED_EC2_REGIONS["ap-southeast-2"] + ORIGINAL.splitlines(keepends=True)[0],
                   # A second primary standing in for one fallback, with every priority valid.
                   ec2_line + ORIGINAL.splitlines(keepends=True)[0] + FALLBACKS.splitlines(keepends=True)[0],
                   ec2_line + ec2_line.replace("us-east-2", "eu-west-1") + FALLBACKS.splitlines(keepends=True)[1],
                   ec2_line.replace("priority:1", "priority:2") + FALLBACKS,
                   OBSERVED_EC2.replace("https://archive.ubuntu.com/ubuntu/", "http://eu-west-1.ec2.archive.ubuntu.com/ubuntu/"),
                   ec2_line + ec2_line.replace("us-east-2", "eu-west-1").replace("priority:1", "priority:2")
                   + FALLBACKS.splitlines(keepends=True)[1],
                   ec2_line.replace("\tpriority:1", "\tpriority:1\textra"),
                   OBSERVED_EC2.replace(".ubuntu.com/", ".ubuntu.com.evil.example/"),
                   OBSERVED_EC2.replace(uri, uri.replace("http://", "http://user@")),
                   OBSERVED_EC2.replace(uri, uri + "?extra=1"),
                   OBSERVED_EC2.replace(uri, uri.replace("http:", "https:")),
                   OBSERVED_EC2.replace(uri, uri.rstrip("/")),
                   OBSERVED_EC2.replace("priority:1", "priority:99"),
                   OBSERVED_EC2 + ORIGINAL.splitlines(keepends=True)[0],
                   OBSERVED_EC2 + CORRECTED.splitlines(keepends=True)[0],
                   OBSERVED_EC2 + OBSERVED_EC2.splitlines(keepends=True)[0],
                   OBSERVED_EC2.replace(FALLBACKS, "")]
        for mutant in mutants:
            with self.subTest(mutant=mutant):
                self.path.write_text(mutant)
                with self.assertRaises(ValueError):
                    mirror.configure(self.path, self.source)
                self.assertEqual(self.path.read_text(), mutant)
                self.assertEqual(self.source.read_text(), SOURCE)

    def test_every_observed_ec2_region_is_preferred_and_idempotent(self):
        self.assertEqual(sorted(mirror.EC2S), sorted(
            "http://%s.ec2.archive.ubuntu.com/ubuntu/" % region for region in OBSERVED_EC2_REGIONS))
        self.assert_ec2_regions_preferred(OBSERVED_EC2_REGIONS)

    def test_any_aws_region_ec2_mirror_is_preferred_and_idempotent(self):
        # Fails on the exact three-region list: the next region GitHub hands out would stop full CI at setup.
        self.assert_ec2_regions_preferred(UNOBSERVED_EC2_REGIONS)

    def test_ec2_pattern_is_anchored_and_admits_every_observed_region(self):
        for uri in mirror.EC2S:
            with self.subTest(uri=uri):
                self.assertTrue(mirror.EC2_MIRROR.fullmatch(uri))
                # Anchored in the pattern itself, not only by fullmatch at the call site.
                self.assertIsNone(mirror.EC2_MIRROR.search("x" + uri))
                self.assertIsNone(mirror.EC2_MIRROR.match(uri + "x"))
                self.assertIsNone(mirror.EC2_MIRROR.fullmatch(uri + "\n"))

    def test_unobserved_region_keeps_comments_spacing_and_split_security(self):
        original = "# hosted mirrors\n\n  " + UNOBSERVED_EC2_REGIONS["il-central-1"].replace("\t", "   ")
        expected = original.replace("http://il-central-1.ec2.archive.ubuntu.com/ubuntu/", mirror.PREFERRED)
        self.path.write_text(original)
        self.source.write_text(OBSERVED_SPLIT_SECURITY)
        mirror.configure(self.path, self.source)
        self.assertEqual(self.path.read_text(), expected)
        self.assertEqual(self.source.read_text(), OBSERVED_SPLIT_SECURITY)
        mirror.configure(self.path, self.source)
        self.assertEqual(self.path.read_text(), expected)

    def assert_ec2_regions_preferred(self, profiles):
        import contextlib
        import io
        expected = "https://mirror.pilotfiber.com/ubuntu/\tpriority:1\n" + FALLBACKS
        for region, original in profiles.items():
            with self.subTest(region=region):
                self.path.write_text(original)
                self.source.write_text(SOURCE)
                output = io.StringIO()
                with contextlib.redirect_stdout(output):
                    mirror.configure(self.path, self.source)
                self.assertEqual(self.path.read_text(), expected)
                self.assertEqual(self.source.read_text(), SOURCE)
                self.assertIn("input primary: http://%s.ec2.archive.ubuntu.com/ubuntu/" % region, output.getvalue())
                mirror.configure(self.path, self.source)
                self.assertEqual(self.path.read_text(), expected)

    def test_two_observed_ec2_regions_together_are_refused(self):
        regions = list(OBSERVED_EC2_REGIONS)
        for first, second in zip(regions, regions[1:] + regions[:1]):
            mutant = OBSERVED_EC2_REGIONS[first] + OBSERVED_EC2_REGIONS[second].splitlines(keepends=True)[0]
            with self.subTest(pair=(first, second)):
                self.path.write_text(mutant)
                with self.assertRaises(ValueError):
                    mirror.configure(self.path, self.source)
                self.assertEqual(self.path.read_text(), mutant)

    def test_observed_ec2_still_requires_complete_signed_active_sources(self):
        for mutant in [SOURCE.replace("noble-security", ""), SOURCE + "Trusted: yes\n",
                       SOURCE.replace("/usr/share/keyrings/ubuntu-archive-keyring.gpg", "/tmp/other.gpg"),
                       SOURCE.replace(mirror.MIRROR, "https://archive.ubuntu.com/ubuntu/")]:
            with self.subTest(source=mutant):
                self.path.write_text(OBSERVED_EC2)
                self.source.write_text(mutant)
                with self.assertRaises(ValueError):
                    mirror.configure(self.path, self.source)
                self.assertEqual(self.path.read_text(), OBSERVED_EC2)
                self.assertEqual(self.source.read_text(), mutant)

    def test_unknown_mirror_entries_fail_without_mutation(self):
        mutants = [ORIGINAL.replace("priority:1", "priority:99"),
                   ORIGINAL.replace("priority:2", "priority:garbage"),
                   ORIGINAL.replace("priority:3", "priority:2"),
                   ORIGINAL.replace("https://archive.ubuntu.com", "https://other.example"),
                   ORIGINAL + FALLBACKS, ORIGINAL.replace(FALLBACKS, ""),
                   CORRECTED.replace("priority:1", "priority:99"),
                   CORRECTED + ORIGINAL.splitlines(keepends=True)[0]]
        for mutant in mutants:
            with self.subTest(mutant=mutant):
                self.path.write_text(mutant)
                with self.assertRaises(ValueError):
                    mirror.configure(self.path, self.source)
                self.assertEqual(self.path.read_text(), mutant)
                self.assertEqual(self.source.read_text(), SOURCE)

    def test_inactive_or_unknown_source_fails_before_mirror_mutation(self):
        mutants = [SOURCE.replace(mirror.MIRROR, mirror.AZURE),
                   SOURCE.replace(mirror.MIRROR, "https://archive.ubuntu.com/ubuntu/"),
                   SOURCE + "Enabled: no\n", "# " + SOURCE.replace("\n", "\n# "),
                   SOURCE.replace("Signed-By:", "Unknown:"),
                   SOURCE.replace("Types: deb", "Types: deb-src"),
                   SOURCE.replace("noble", "jammy"),
                   SOURCE.replace("/usr/share/keyrings/ubuntu-archive-keyring.gpg", "/tmp/other.gpg"),
                   SOURCE + "Enabled: maybe\n",
                   SOURCE.replace("noble-security", "noble-proposed"),
                   SOURCE.replace("main universe", "main main"),
                   SOURCE.replace("noble-security", ""),
                   SOURCE + "Trusted: yes\n"]
        for mutant in mutants:
            with self.subTest(mutant=mutant):
                self.source.write_text(mutant)
                with self.assertRaises(ValueError):
                    mirror.configure(self.path, self.source)
                self.assertEqual(self.path.read_text(), ORIGINAL)
                self.assertEqual(self.source.read_text(), mutant)

    def test_direct_retries_copy_only_the_verified_ubuntu_source(self):
        other = self.source.parent / "other.list"
        other.write_text("deb https://example.invalid noble main\n")
        for text in (SOURCE, OBSERVED_SPLIT_SECURITY):
            self.source.write_text(text)
            for origin in (mirror.ARCHIVE, mirror.SECURITY):
                with self.subTest(text=text, origin=origin), tempfile.TemporaryDirectory() as scratch:
                    direct = mirror.canonical_source(self.path, self.source, Path(scratch), "noble", origin)
                    expected = text.replace(mirror.MIRROR, origin).replace(mirror.SPLIT_SECURITY, origin)
                    self.assertEqual(direct.read_text(), expected)
                    self.assertEqual(list(Path(scratch).iterdir()), [direct])
                    self.assertEqual(other.read_text(), "deb https://example.invalid noble main\n")
                    self.assertEqual(self.source.read_text(), text)
                    self.assertEqual(self.path.read_text(), ORIGINAL)

    def test_direct_retry_rejects_an_unverified_source_mirror_or_origin(self):
        for source, mirrors, origin in ((SOURCE + "Trusted: yes\n", ORIGINAL, mirror.ARCHIVE),
                                        (SOURCE, ORIGINAL.replace("priority:2", "priority:99"), mirror.ARCHIVE),
                                        (SOURCE, ORIGINAL, "https://example.invalid/")):
            self.source.write_text(source)
            self.path.write_text(mirrors)
            with self.subTest(origin=origin), tempfile.TemporaryDirectory() as scratch:
                with self.assertRaises(ValueError):
                    mirror.canonical_source(self.path, self.source, Path(scratch), "noble", origin)
                self.assertEqual(list(Path(scratch).iterdir()), [])

    def test_install_retries_use_isolated_lists_then_clean_up_on_success_or_failure(self):
        from unittest.mock import patch
        for success_at in (1, 2, 3, None):
            with self.subTest(success_at=success_at):
                seen = []
                installs = []
                directories = []
                repairs = []

                def run(command):
                    if "dpkg" in command:
                        repairs.append(command)
                    else:
                        self.assertEqual(command[:3], ["timeout", "90", "apt-get"])
                        sources = [item.split("=", 1)[1] for item in command if item.startswith("Dir::Etc::sourcelist=")]
                        origin = None
                        if sources:
                            direct = Path(sources[0])
                            origin = next(line.split()[1] for line in direct.read_text().splitlines()
                                          if line.startswith("URIs:"))
                            self.assertIn(f"Dir::State::lists={direct.parent / 'lists'}", command)
                            directories.append(direct.parent)
                        self.assertEqual("Dir::Etc::sourceparts=-" in command, bool(origin))
                        if "update" in command:
                            self.assertEqual("--error-on=any" in command, bool(origin))
                            seen.append(origin)
                        else:
                            self.assertEqual(command[-len(mirror.LIBRARIES):], list(mirror.LIBRARIES))
                            installs.append(origin)
                            return subprocess.CompletedProcess(command, 0 if len(installs) == success_at else 100)
                    return subprocess.CompletedProcess(command, 0)

                with patch.object(mirror, "report_transport"), patch.object(mirror.time, "sleep"), \
                        patch.object(mirror.subprocess, "run", side_effect=run):
                    result = mirror.install_libraries(self.path, self.source, "noble")
                self.assertEqual(result, 1 if success_at is None else 0)
                self.assertEqual(seen, [None, mirror.ARCHIVE, mirror.SECURITY][:success_at])
                self.assertEqual(installs, seen)
                self.assertEqual(repairs, [["timeout", "60", "dpkg", "--configure", "-a"]] *
                                 (3 if success_at is None else success_at - 1))
                self.assertFalse(any(directory.exists() for directory in directories))

    def test_rejection_reports_actual_profile_without_mutation(self):
        unknown = ORIGINAL.replace("priority:1", "priority:99")
        self.path.write_text(unknown)
        with self.assertRaises(ValueError) as caught:
            mirror.configure(self.path, self.source)
        detail = str(caught.exception)
        self.assertIn('"uri": "http://azure.archive.ubuntu.com/ubuntu/"', detail)
        self.assertIn('"priority": "priority:99"', detail)
        self.assertIn('"line": 3', detail)
        self.assertEqual(self.path.read_text(), unknown)
        self.assertEqual(self.source.read_text(), SOURCE)

    def test_rejection_omits_credentials_queries_paths_and_extra_fields(self):
        unknown = "https://alice:private-password@mirror.example/private-path?private-query#private-fragment private-priority private-extra\n" + FALLBACKS
        self.path.write_text(unknown)
        with self.assertRaises(ValueError) as caught:
            mirror.configure(self.path, self.source)
        detail = str(caught.exception)
        for secret in ("alice", "private-password", "private-path", "private-query", "private-fragment", "private-priority", "private-extra"):
            self.assertNotIn(secret, detail)
        self.assertIn('"uri": "https://mirror.example<other-path>"', detail)
        self.assertIn('"fields": 3', detail)
        self.assertEqual(self.path.read_text(), unknown)
        self.assertEqual(self.source.read_text(), SOURCE)

    def test_rejection_diagnostics_are_bounded_and_handle_malformed_uris(self):
        self.assertIn("<malformed-uri>", mirror.mirror_profile("https://[bad priority:1\n"))
        import json
        records = json.loads(mirror.mirror_profile("# note\n\n" + ORIGINAL * 20))
        self.assertEqual(len(records), 12)
        self.assertEqual(records[0]["line"], 3)

    def test_source_rejection_records_the_input_without_mutation_or_success(self):
        import contextlib
        import io
        import json
        # Synthetic source, not a claim about the unretained #649 runner file.
        rejected = SOURCE.replace(mirror.MIRROR, "https://archive.ubuntu.com/ubuntu/")
        self.source.write_text(rejected)
        error, output = io.StringIO(), io.StringIO()
        with contextlib.redirect_stderr(error), contextlib.redirect_stdout(output):
            with self.assertRaises(ValueError) as caught:
                mirror.configure(self.path, self.source)
        self.assertEqual(str(caught.exception), "active Ubuntu source must use the expected mirror file")
        record = json.loads(error.getvalue().split("observed=", 1)[1])
        self.assertEqual(next(x for x in record["fields"] if x["field"] == "uris")["values"],
                         ["https://archive.ubuntu.com/ubuntu/"])
        self.assertEqual(self.path.read_text(), ORIGINAL)
        self.assertEqual(self.source.read_text(), rejected)
        self.assertEqual(output.getvalue(), "")

    def test_source_visibility_does_not_admit_another_mirror_file(self):
        import contextlib
        import io
        rejected = SOURCE.replace(mirror.MIRROR, "mirror+file:/etc/apt/mirrors/ubuntu.list")
        self.source.write_text(rejected)
        error = io.StringIO()
        with contextlib.redirect_stderr(error), self.assertRaises(ValueError):
            mirror.configure(self.path, self.source)
        self.assertIn("mirror+file:/etc/apt/mirrors/ubuntu.list", error.getvalue())
        self.assertEqual(self.path.read_text(), ORIGINAL)
        self.assertEqual(self.source.read_text(), rejected)

    def test_source_diagnostic_redacts_credentials_queries_unknown_values_and_paths(self):
        text = SOURCE.replace(mirror.MIRROR,
                              "https://alice:private-password@mirror.example/private-path?private-query#private-fragment")
        text += "Private-field: private-extra\nSigned-By: /tmp/private-keyring\n"
        detail = mirror.source_profile(text)
        for secret in ("alice", "private-password", "private-path", "private-query", "private-fragment",
                       "Private-field", "private-extra", "private-keyring"):
            self.assertNotIn(secret, detail)
        self.assertIn("https://mirror.example<other-path>", detail)
        self.assertIn("<other-field>", detail)
        self.assertNotIn("private-home", mirror.source_profile("URIs: mirror+file:/home/private-home/list\n"))

    def test_source_diagnostic_is_bounded_and_preserves_continuation_shape(self):
        import json
        record = json.loads(mirror.source_profile("URIs: mirror+file:/etc/apt/apt-mirrors.txt\n https://[bad #private\n"))
        self.assertTrue(record["fields"][1]["continuation"])
        self.assertEqual(record["fields"][1]["values"], ["<malformed-uri>", "<malformed-uri>"])
        detail = mirror.source_profile(SOURCE * 100)
        self.assertLessEqual(len(detail), 8000)
        self.assertTrue(json.loads(detail)["truncated"])
        self.assertLessEqual(len(json.loads(detail)["fields"]), 24)

    def test_valid_source_does_not_emit_rejection_evidence(self):
        import contextlib
        import io
        error = io.StringIO()
        with contextlib.redirect_stderr(error):
            mirror.configure(self.path, self.source)
        self.assertEqual(error.getvalue(), "")

    # Canonical cloud-init template at 179c69886be4c8e7e93bf22c34e97bf03e142b22,
    # specialized to noble and the runner-images mirror URI transformation.
    def test_split_producer_stanzas_and_explicit_enabled_are_accepted(self):
        first = SOURCE.replace(" noble-security", "")
        second = SOURCE.replace("noble noble-updates noble-backports noble-security", "noble-security")
        producer = first + "Enabled: yes\n\n" + second
        self.source.write_text(producer)
        mirror.configure(self.path, self.source)
        self.assertEqual(self.path.read_text(), CORRECTED)
        self.assertEqual(self.source.read_text(), producer)

    def test_runner_release_profile_is_derived_and_rejects_other_images(self):
        release = {"ID": "ubuntu", "VERSION_ID": "24.04", "VERSION_CODENAME": "noble"}
        self.assertEqual(mirror.runner_codename(release), "noble")
        for key, value in [("ID", "debian"), ("VERSION_ID", "22.04"), ("VERSION_CODENAME", "jammy")]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                mirror.runner_codename({**release, key: value})

    def test_comments_and_whitespace_preserved(self):
        original = "# mirror note\n\n" + ORIGINAL
        self.path.write_text(original)
        mirror.configure(self.path, self.source)
        self.assertEqual(self.path.read_text(), "# mirror note\n\n" + CORRECTED)


@unittest.skipUnless(shutil.which("apt-get"), "requires the existing apt transport; never installs packages")
class TransportTests(unittest.TestCase):
    def test_workflow_transport_reaches_fallback_and_still_rejects_unsigned_metadata(self):
        import pwd  # this test is skipped on platforms without apt
        requests = []

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                requests.append((self.server.stall, self.path))
                if self.server.stall:
                    time.sleep(20)
                    return
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b"not-signed-metadata\n")

            def log_message(self, *args):
                pass

        servers = []
        try:
            for stall in (True, False):
                server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
                server.stall = stall
                threading.Thread(target=server.serve_forever, daemon=True).start()
                servers.append(server)
            with tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                (root / "lists/partial").mkdir(parents=True)
                (root / "cache").mkdir()
                mirrors = root / "mirrors.txt"
                mirrors.write_text("".join(f"http://127.0.0.1:{server.server_port}/\tpriority:{i + 1}\n"
                                           for i, server in enumerate(servers)))
                source = root / "source.list"
                source.write_text(f"deb [signed-by=/usr/share/keyrings/ubuntu-archive-keyring.gpg] mirror+file:{mirrors} control main\n")
                # All state/cache/source paths are temporary; this only downloads loopback index metadata.
                command = ["apt-get", "-o", f"Dir::Etc::sourcelist={source}", "-o", "Dir::Etc::sourceparts=-",
                           "-o", f"Dir::State::lists={root}/lists", "-o", f"Dir::Cache={root}/cache",
                           "-o", f"APT::Sandbox::User={pwd.getpwuid(os.getuid()).pw_name}",
                           "-o", "Acquire::http::Proxy::127.0.0.1=DIRECT",
                           *mirror.APT_OPTIONS, "update"]
                result = subprocess.run(command, text=True, capture_output=True, timeout=25)
                self.assertTrue(any(not stalled for stalled, _ in requests), result.stdout + result.stderr)
                self.assertEqual(result.returncode, 100, result.stdout + result.stderr)
                self.assertIn("not signed", result.stderr)
        finally:
            for server in servers:
                server.shutdown()
                server.server_close()

    @staticmethod
    def signed_package(root, cleanup):
        from datetime import datetime, timezone
        from email.utils import format_datetime
        import hashlib

        def build(*args):
            return subprocess.run(args, cwd=root, check=True, capture_output=True, timeout=20).stdout

        control = ("Package: cad-apt-control\nVersion: 1\nArchitecture: all\n"
                   "Maintainer: Test <ci@example.invalid>\nDescription: local fixture\n")
        (root / "pkg/DEBIAN").mkdir(parents=True)
        (root / "pkg/DEBIAN").chmod(0o755)
        (root / "pkg/DEBIAN/control").write_text(control)
        build("dpkg-deb", "--build", "pkg", "control.deb")
        package = (root / "control.deb").read_bytes()
        index = (control + f"Filename: control.deb\nSize: {len(package)}\n"
                 f"SHA256: {hashlib.sha256(package).hexdigest()}\n\n").encode()
        release = (f"Date: {format_datetime(datetime.now(timezone.utc), usegmt=True)}\n"
                   f"SHA256:\n {hashlib.sha256(index).hexdigest()} {len(index)} Packages\n")
        (root / "Release").write_text(release)
        keys = root / "gnupg"
        keys.mkdir(mode=0o700)
        gpg = ("gpg", "--homedir", str(keys), "--batch", "--pinentry-mode", "loopback", "--passphrase", "")
        cleanup.callback(subprocess.run, ["gpgconf", "--homedir", str(keys), "--kill", "gpg-agent"],
                         capture_output=True, timeout=10)
        build(*gpg, "--quick-gen-key", "APT fixture <ci@example.invalid>", "ed25519", "sign", "1d")
        (root / "fixture.gpg").write_bytes(build(*gpg, "--export"))
        build(*gpg, "--output", "InRelease", "--clearsign", "Release")
        files = {"InRelease": (root / "InRelease").read_bytes(), "Packages": index}
        return package, files

    @staticmethod
    def serve_archive(root, cleanup, files):
        import ssl

        subprocess.run(["openssl", "req", "-x509", "-nodes", "-newkey", "rsa:2048", "-days", "1", "-subj", "/CN=localhost",
              "-addext", "subjectAltName=IP:127.0.0.1", "-keyout", "tls.key", "-out", "tls.crt"],
                       cwd=root, check=True, capture_output=True, timeout=20)
        package_requests = []

        class Handler(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def do_GET(self):
                endpoint, filename = self.path.strip("/").split("/", 1)
                filename = filename.removeprefix("./")
                if filename == "control.deb":
                    package_requests.append(endpoint)
                    if endpoint != "archive" or filename not in files:
                        self.send_error(503)
                        return
                if filename not in files:
                    self.send_error(404)
                    return
                self.send_response(200)
                self.send_header("Content-Length", str(len(files[filename])))
                self.end_headers()
                self.wfile.write(files[filename])

            def log_message(self, *args):
                pass

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.load_cert_chain(root / "tls.crt", root / "tls.key")
        server.socket = tls.wrap_socket(server.socket, server_side=True)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        cleanup.callback(server.server_close)
        cleanup.callback(server.shutdown)
        base = f"https://127.0.0.1:{server.server_port}/"
        return base, package_requests

    @unittest.skipUnless(all(shutil.which(tool) for tool in ("dpkg-deb", "gpg", "gpgconf", "openssl")),
                         "requires the Debian package and signing tools")
    def test_signed_package_recovery_and_hash_rejection(self):
        from contextlib import ExitStack
        import pwd
        import socket

        with tempfile.TemporaryDirectory() as directory, ExitStack() as cleanup:
            root = Path(directory)
            package, files = self.signed_package(root, cleanup)
            base, package_requests = self.serve_archive(root, cleanup, files)
            mirrors = root / "mirrors.txt"
            source = root / "fixture.list"
            source.write_text(f"deb [signed-by={root}/fixture.gpg] mirror+file:{mirrors} ./\n")

            # A bound, non-listening port gives a real connection refusal without contacting another machine.
            offline = cleanup.enter_context(socket.socket())
            offline.bind(("127.0.0.2", 0))
            unrelated_url = f"https://127.0.0.2:{offline.getsockname()[1]}/unrelated/"
            parts = root / "sources.list.d"
            parts.mkdir()
            unrelated = parts / "vendor.list"
            unrelated.write_text(f"deb [signed-by={root}/fixture.gpg] {unrelated_url} ./\n")
            for subdir in ("empty", "lists/partial", "cache/archives/partial", "log"):
                (root / subdir).mkdir(parents=True)
            (root / "status").touch()
            config = root / "apt.conf"
            config.write_text(f'Dir::Etc::parts "{root}/empty";\nDir::Etc::main "{root}/unused";\n')

            def apt(*args, sourcelist=source, sourceparts=parts, lists=root / "lists"):
                command = ["/usr/bin/apt-get", "-o", f"Dir::Etc::sourcelist={sourcelist}", "-o", f"Dir::Etc::sourceparts={sourceparts}",
                           "-o", f"Dir::State={root}", "-o", f"Dir::State::status={root}/status",
                           "-o", f"Dir::State::lists={lists}", "-o", f"Dir::Cache={root}/cache",
                           "-o", f"Dir::Log={root}/log", "-o", f"APT::Sandbox::User={pwd.getpwuid(os.getuid()).pw_name}",
                           "-o", "Acquire::https::Proxy::127.0.0.1=DIRECT", "-o", "Acquire::https::Proxy::127.0.0.2=DIRECT",
                           "-o", f"Acquire::https::CaInfo={root}/tls.crt",
                           *mirror.APT_OPTIONS, *args]
                return subprocess.run(command, cwd=root, env={**os.environ, "APT_CONFIG": str(config), "LC_ALL": "C"},
                                      text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=25)

            def loopback(profile):
                return profile.replace(mirror.PREFERRED, base + "preferred/").replace(
                    mirror.ARCHIVE, base + "archive/").replace(mirror.SECURITY, base + "security/")

            mirrors.write_text(loopback(CORRECTED))
            update = apt("update", "-q")
            self.assertEqual(update.returncode, 0, update.stdout)
            self.assertIn("Failed to fetch " + unrelated_url, update.stdout)
            install = ("install", "--download-only", "--no-install-recommends", "-yq", "cad-apt-control")
            files["control.deb"] = package
            ordinary = apt(*install)
            self.assertEqual(ordinary.returncode, 0, update.stdout + ordinary.stdout)
            downloaded, = (root / "cache/archives").glob("*.deb")
            self.assertEqual(downloaded.read_bytes(), package)
            downloaded.unlink()
            del files["control.deb"]
            package_requests.clear()
            failed = apt(*install)
            self.assertEqual(failed.returncode, 100, failed.stdout)
            self.assertEqual(set(package_requests), {"preferred", "archive", "security"}, failed.stdout)

            source_parts = root / "host/sources.list.d"
            source_parts.mkdir(parents=True)
            hosted_source = source_parts / "ubuntu.sources"
            hosted_source.write_text(SOURCE)
            hosted_mirrors = root / "host/apt-mirrors.txt"
            hosted_mirrors.write_text(CORRECTED)
            vendor = source_parts / unrelated.name
            vendor.symlink_to(unrelated)
            originals = {p: p.read_bytes() for p in (hosted_source, hosted_mirrors, source, mirrors, unrelated, vendor)}

            def direct_source(origin):
                role = {mirror.ARCHIVE: "archive", mirror.SECURITY: "security"}[origin]
                recovery = root / role
                recovery.mkdir()
                ubuntu = mirror.canonical_source(hosted_mirrors, hosted_source, recovery, "noble", origin)
                stanzas = ubuntu.read_text()
                uris = {tuple(line.split()[1:]) for line in stanzas.splitlines() if line.lower().startswith("uris:")}
                self.assertEqual(uris, {(origin,)})
                # Adapt only the location, signing key and flat layout to our ephemeral repository.
                local = loopback(stanzas).replace("/usr/share/keyrings/ubuntu-archive-keyring.gpg", str(root / "fixture.gpg"))
                local = local.replace("Suites: noble noble-updates noble-backports noble-security", "Suites: ./")
                fixture = recovery / "fixture.sources"
                fixture.write_text(local.replace("Components: main universe restricted multiverse\n", ""))
                lists = recovery / "lists"
                lists.mkdir()
                if origin == mirror.ARCHIVE:
                    # The same signed direct archive fails a strict update when the vendor feed is included.
                    strict = apt("update", "--error-on=any", "-q", sourcelist=fixture)
                    self.assertEqual(strict.returncode, 100, strict.stdout)
                    self.assertIn("Failed to fetch " + unrelated_url, strict.stdout)
                options = {"sourcelist": fixture, "sourceparts": "-", "lists": lists}
                result = apt("update", "--error-on=any", "-q", **options)
                self.assertEqual(result.returncode, 0, result.stdout)
                self.assertNotIn(unrelated_url, result.stdout)
                package_requests.clear()
                return options

            security = direct_source(mirror.SECURITY)
            unavailable = apt(*install, **security)
            self.assertEqual(unavailable.returncode, 100, unavailable.stdout)
            self.assertEqual(set(package_requests), {"security"}, unavailable.stdout)
            archive = direct_source(mirror.ARCHIVE)
            files["control.deb"] = package
            recovered = apt(*install, **archive)
            self.assertEqual(recovered.returncode, 0, recovered.stdout)
            self.assertEqual(package_requests, ["archive"])
            downloaded, = (root / "cache/archives").glob("*.deb")
            self.assertEqual(downloaded.read_bytes(), package)
            downloaded.unlink()
            files["control.deb"] = package[:-1] + bytes([package[-1] ^ 1])
            tampered = apt(*install, **archive)
            self.assertEqual(tampered.returncode, 100, tampered.stdout)
            self.assertIn("Hash Sum mismatch", tampered.stdout)
            self.assertFalse(list((root / "cache/archives").glob("*.deb")))
            del files["InRelease"]
            files["Release"] = (root / "Release").read_bytes()
            unsigned = apt("update", "--error-on=any", "-q", **archive)
            self.assertEqual(unsigned.returncode, 100, unsigned.stdout)
            self.assertRegex(unsigned.stdout, r"(?:is no longer|is not) signed")
            self.assertEqual({p: p.read_bytes() for p in originals}, originals)


if __name__ == "__main__":
    unittest.main()
