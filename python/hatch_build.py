import shutil
from pathlib import Path

from hatchling.builders.hooks.plugin.interface import BuildHookInterface

REGISTRY_NAME = "providers.json"


class RegistryBuildHook(BuildHookInterface):
    def initialize(self, version, build_data):
        project_root = Path(self.root)
        canonical = project_root.parent / REGISTRY_NAME
        bundled = project_root / "src" / "tollfree" / REGISTRY_NAME
        if canonical.is_file():
            shutil.copyfile(canonical, bundled)
        if not bundled.is_file():
            raise FileNotFoundError(f"{REGISTRY_NAME} not found at {canonical} or {bundled}")
