"""Checks that the app's configuration files agree with each other."""

import re
from pathlib import Path
from typing import Any

import pytest
import yaml

APP = Path(__file__).parents[2] / "claude_terminal_plus"


def load(name: str) -> Any:
    return yaml.safe_load((APP / name).read_text(encoding="utf-8"))


def test_every_option_has_a_default_a_type_and_a_translation() -> None:
    config = load("config.yaml")
    translated = load("translations/en.yaml")["configuration"]
    assert config["options"].keys() == config["schema"].keys() == translated.keys()


def test_every_option_is_documented() -> None:
    documented = set(re.findall(r"^\| `(\w+)`", (APP / "DOCS.md").read_text("utf-8"), re.MULTILINE))
    assert load("config.yaml")["options"].keys() <= documented


def test_every_option_read_by_the_scripts_exists() -> None:
    scripts = [APP / "run.sh", *(APP / "scripts").glob("*.sh")]
    text = "\n".join(script.read_text("utf-8") for script in scripts)
    used = set(re.findall(r"bashio::config(?:\.has_value)? '(\w+)'", text))
    assert used == load("config.yaml")["options"].keys()


def test_current_version_is_in_the_changelog() -> None:
    assert f"## {load('config.yaml')['version']}\n" in (APP / "CHANGELOG.md").read_text("utf-8")


@pytest.mark.parametrize("script", sorted(APP.rglob("*.sh")), ids=lambda path: path.name)
def test_scripts_have_unix_line_endings(script: Path) -> None:
    assert b"\r" not in script.read_bytes()
