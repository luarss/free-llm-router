"""Load the canonical provider registry bundled with the package.

The registry is copied from the repo root's providers.json by the hatch build
hook (hatch_build.py), so the root file stays the single source of truth.
"""

import json
from importlib.resources import files


def load_providers():
    """Return the provider list from the bundled providers.json."""
    raw = files(__package__).joinpath("providers.json").read_text(encoding="utf-8")
    return json.loads(raw)["providers"]


PROVIDERS = load_providers()


def find_entry(name):
    return next((entry for entry in PROVIDERS if entry["name"] == name), None)
