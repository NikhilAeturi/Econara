"""Offline authoring checks for the proposed Econara app manifest."""

import argparse
import json
import sys
from pathlib import Path
from urllib.parse import urlsplit

from jsonschema import Draft202012Validator, FormatChecker
from jsonschema.exceptions import SchemaError


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"Duplicate JSON key {key!r}")
        result[key] = value
    return result


def reject_constant(value):
    raise ValueError(f"{value} is outside the JSON number format")


def load_json(path):
    return json.loads(path.read_bytes(), object_pairs_hook=unique_object, parse_constant=reject_constant)


def schema_errors(schema, path):
    try:
        Draft202012Validator.check_schema(schema)
    except SchemaError as error:
        yield f"{path}{error.json_path[1:]}: {error.message}"
        return
    extra = set(schema.get("required", ())) - schema["properties"].keys()
    if extra:
        yield f"{path}: required fields missing from properties: {sorted(extra)}"

    # The pilot exchanges self-contained schemas. Reserve resolution keywords even in annotations.
    pending = [schema]
    while pending:
        value = pending.pop()
        if isinstance(value, dict):
            reserved = {"$ref", "$dynamicRef", "$id", "$schema", "$vocabulary"} & value.keys()
            if reserved:
                yield f"{path}: inline the schema and remove reserved keys {sorted(reserved)}"
                return
            pending.extend(value.values())
        elif isinstance(value, list):
            pending.extend(value)


def valid_origin(origin):
    try:
        url = urlsplit(origin)
        port = url.port
        return (url.scheme == "https" and bool(url.hostname) and url.username is None
                and url.password is None and origin == f"https://{url.netloc}"
                and "\\" not in origin and "*" not in origin and not any(c.isspace() for c in origin)
                and (port is None or port > 0))
    except ValueError:
        return False


def valid_launch_url(value):
    if any(c.isspace() or ord(c) < 32 for c in value) or any(c in value for c in ("?", "#", "\\")):
        return False
    try:
        url = urlsplit(value)
        return valid_origin(f"{url.scheme}://{url.netloc}")
    except ValueError:
        return False


def binding_errors(path, bindings, properties):
    for field, source in bindings.items():
        prop = properties.get(field)
        types = ("integer", "string") if source in ("version", "subjectVersion") else ("string",)
        if not isinstance(prop, dict) or prop.get("type") not in types:
            yield f"{path}: {source!r} requires a declared {' or '.join(types)} input at {field!r}"


def authoring_errors(manifest, schema):
    validator = Draft202012Validator(schema, format_checker=FormatChecker())
    shape_errors = sorted(validator.iter_errors(manifest), key=lambda error: error.json_path)
    if shape_errors:
        for error in shape_errors:
            yield f"{error.json_path}: {error.message}"
        return

    actions = manifest["actions"]
    problems = []
    for name, action in actions.items():
        for key in ("inputSchema", "outputSchema"):
            problems.extend(schema_errors(action[key], f"actions.{name}.{key}"))
    if problems:
        yield from problems
        return

    connections = manifest.get("connections", {})
    for name, connection in connections.items():
        if not valid_origin(connection["origin"]):
            yield f"connections.{name}.origin: use one HTTPS origin without credentials, wildcards, path, query or fragment"

    interfaces = manifest.get("interfaces", {})
    targets = [("interfaces.web", interfaces["web"])] if "web" in interfaces else []
    targets.extend((f"interfaces.native.{os}", target) for os, target in interfaces.get("native", {}).items())
    for path, target in targets:
        for field in ("launchUrl", "setupUrl", "appLink"):
            if field in target and not valid_launch_url(target[field]):
                yield f"{path}.{field}: use a fixed HTTPS address without credentials, query or fragment"

    for name, action in actions.items():
        path = f"actions.{name}"
        for permission in action["uses"]:
            if permission not in manifest["permissions"]:
                yield f"{path}.uses: undeclared permission {permission!r}"

        binding = action["binding"]
        if binding["kind"] == "https":
            if binding["connection"] not in connections:
                yield f"{path}.binding.connection: unknown connection {binding['connection']!r}"
            for field in binding["sendFields"]:
                prop = action["inputSchema"]["properties"].get(field)
                if not isinstance(prop, dict) or prop.get("type") not in ("string", "integer", "number", "boolean"):
                    yield f"{path}.binding.sendFields: {field!r} must be a declared scalar input"

    for name, record in manifest.get("recordTypes", {}).items():
        path = f"recordTypes.{name}"
        for key in ("readAction", "searchAction"):
            if key in record and actions.get(record[key], {}).get("effect") != "read":
                yield f"{path}.{key}: select a declared read action"
        reader = actions.get(record["readAction"])
        if reader is not None:
            properties = reader["outputSchema"]["properties"]
            required = reader["outputSchema"].get("required", [])
            for key, types in (("idField", ("string",)), ("versionField", ("string", "integer")), ("labelField", ("string",))):
                field = record[key]
                prop = properties.get(field)
                if not isinstance(prop, dict) or prop.get("type") not in types or field not in required:
                    yield f"{path}.{key}: choose a required field with the correct type in the read action output"
            id_field, version_field = record["idField"], record["versionField"]
            if id_field == version_field:
                yield f"{path}.versionField: use a distinct field for the version"
            inputs = reader["inputSchema"]
            yield from binding_errors(f"{path}.readAction", {id_field: "id", version_field: "version"}, inputs["properties"])
            required_inputs = set(inputs.get("required", []))
            if id_field not in required_inputs or required_inputs - {id_field, version_field}:
                yield f"{path}.readAction: require the record ID and accept a reference without other arguments"

    for name, trigger in manifest.get("triggers", {}).items():
        path = f"triggers.{name}"
        action = actions.get(trigger["action"])
        if action is None:
            yield f"{path}.action: unknown action {trigger['action']!r}"
            continue
        inputs = action["inputSchema"]
        yield from binding_errors(f"{path}.bind", trigger["bind"], inputs["properties"])
        missing = set(inputs.get("required", [])) - trigger["bind"].keys()
        if missing:
            yield f"{path}.bind: supply all required action inputs: {sorted(missing)}"

    for name, placement in manifest.get("placements", {}).items():
        path = f"placements.{name}"
        action = actions.get(placement["action"])
        if action is None:
            yield f"{path}.action: unknown action {placement['action']!r}"
            continue
        bindings = placement.get("selection", {}).get("bind", {})
        yield from binding_errors(f"{path}.selection.bind", bindings, action["inputSchema"]["properties"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    args = parser.parse_args()
    try:
        schema = load_json(Path(__file__).with_name("manifest.schema.json"))
        manifest = load_json(args.manifest)
        errors = list(authoring_errors(manifest, schema))
    except (OSError, ValueError, RecursionError) as error:
        errors = [str(error)]
    if errors:
        print("\n".join(errors), file=sys.stderr)
        return 1
    print(f"Valid draft manifest: {manifest['publisherId']}/{manifest['appId']}@{manifest['version']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
