"""Conformance checks for the offline draft authoring kit."""

import unittest
from copy import deepcopy
from pathlib import Path

from jsonschema import Draft202012Validator

from validate_manifest import authoring_errors, load_json, unique_object


ROOT = Path(__file__).resolve().parent
SCHEMA = load_json(ROOT / "manifest.schema.json")
EXAMPLE = load_json(ROOT / "file-version.manifest.json")


class AuthoringTests(unittest.TestCase):
    def setUp(self):
        self.manifest = deepcopy(EXAMPLE)
        self.action = self.manifest["actions"]["inspect-version"]

    def errors(self):
        return list(authoring_errors(self.manifest, SCHEMA))

    def test_dialect_and_example(self):
        Draft202012Validator.check_schema(SCHEMA)
        self.assertEqual(self.errors(), [])

    def test_placements_and_declared_authority(self):
        place = self.manifest["placements"]["file-menu"]
        place["selection"]["bind"]["unknownInput"] = "id"
        self.action["uses"].append("files.content.read")
        errors = "\n".join(self.errors())
        self.assertIn("unknownInput", errors)
        self.assertIn("undeclared permission", errors)
        place["action"] = "missing"
        self.assertIn("unknown action", "\n".join(self.errors()))

    def test_publication_rejects_unrecognized_manifest_keys_and_duplicate_json_names(self):
        self.manifest["componentSource"] = "unrecognized"
        self.assertTrue(self.errors())
        with self.assertRaisesRegex(ValueError, "Duplicate JSON key"):
            unique_object([("version", "0.1.0"), ("version", "0.2.0")])

    def test_remote_projection_and_connection(self):
        self.manifest["connections"] = {"processor": {
            "origin": "https://processor.example", "identity": "installation", "purpose": "Process selected metadata."
        }}
        self.action["binding"] = {"kind": "https", "connection": "processor", "operation": "inspect", "sendFields": ["version"]}
        self.assertEqual(self.errors(), [])
        self.action["binding"]["sendFields"].append("undeclaredField")
        self.action["binding"]["connection"] = "unknown"
        self.manifest["connections"]["processor"]["origin"] = "https://processor.example/other"
        errors = "\n".join(self.errors())
        for part in ["sendFields", "unknown connection", ".origin"]:
            self.assertIn(part, errors)

    def test_record_reader_and_event_trigger(self):
        self.manifest["recordTypes"] = {"file-revision": {
            "title": "Revision", "authority": "econara", "readAction": "inspect-version",
            "idField": "fileId", "versionField": "version", "labelField": "contentSha256",
        }}
        self.manifest["triggers"] = {"inspect-saved-revision": {
            "eventType": "core.file-version.created", "action": "inspect-version",
            "bind": {"fileId": "subjectId", "version": "subjectVersion"},
        }}
        self.assertEqual(self.errors(), [])
        self.action["effect"] = "write"
        del self.manifest["triggers"]["inspect-saved-revision"]["bind"]["version"]
        errors = "\n".join(self.errors())
        self.assertIn("declared read action", errors)
        self.assertIn("supply all required", errors)

    def test_invalid_or_external_schema(self):
        prop = self.action["inputSchema"]["properties"]["fileId"]
        prop["$ref"] = "https://schemas.example/file-id"
        self.assertIn("inline the schema", "\n".join(self.errors()))
        self.action["inputSchema"]["required"] = ["missing"]
        self.assertIn("missing from properties", "\n".join(self.errors()))
        self.action["inputSchema"]["required"] = [{}]
        self.assertIn("inputSchema", "\n".join(self.errors()))

    def test_worker_interfaces_share_one_release_and_can_ship_independently(self):
        self.manifest["manifestVersion"] = "pilot-draft-2"
        embedded = {"entry": "ui/index.html"}
        web = {"clientId": "web", "launchUrl": "https://publisher.example/open"}
        native = {"macos": {"clientId": "mac", "setupUrl": "https://publisher.example/setup"}}
        for interfaces in ({"embedded": embedded}, {"web": web}, {"native": native},
                           {"embedded": embedded, "web": web, "native": native}):
            with self.subTest(interfaces=list(interfaces)):
                self.manifest["interfaces"] = interfaces
                self.assertEqual(self.errors(), [])
        self.manifest["manifestVersion"] = "pilot-draft-1"
        self.assertTrue(self.errors())

    def test_launch_declarations_are_static_and_specific_to_the_interface(self):
        self.manifest["manifestVersion"] = "pilot-draft-2"
        for interfaces in (
            {"embedded": {"entry": "../index.html"}},
            {"embedded": {"entry": "https://publisher.example/index.html"}},
            {"web": {"clientId": "web", "launchUrl": "https://publisher.example/open?key=value"}},
            {"web": {"clientId": "web", "launchUrl": "https://user@publisher.example/open"}},
            {"native": {"windows": {"clientId": "win", "appLink": "https://publisher.example/open"}}},
            {"native": {"unknown": {"clientId": "native", "setupUrl": "https://publisher.example/install"}}},
        ):
            with self.subTest(interfaces=interfaces):
                self.manifest["interfaces"] = interfaces
                self.assertTrue(self.errors())


if __name__ == "__main__":
    unittest.main()
